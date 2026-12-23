// Árvore de caixas em volta dos triângulos: acha rápido o que um raio, uma bola ou um ponto encosta.
// Quando a malha se mexe, só as caixas dos triângulos mexidos são refeitas (refit).

const LEAF = 8;

export class Bvh {
  private box: Float32Array;
  private right: Int32Array; // filho da direita; o da esquerda é sempre o próximo. -1 = folha
  private parent: Int32Array;
  private start: Uint32Array;
  private count: Uint32Array;
  private order: Uint32Array;
  private leafOf: Uint32Array;
  private mark: Uint32Array;
  private stamp = 0;
  private used = 0;
  private stack = new Int32Array(128);

  constructor(private pos: ArrayLike<number>, private tris: ArrayLike<number>) {
    const n = Math.floor(tris.length / 3);
    const center = new Float32Array(n * 3);
    this.order = new Uint32Array(n);
    for (let t = 0; t < n; t++) {
      this.order[t] = t;
      for (let c = 0; c < 3; c++) center[t * 3 + c] = (pos[tris[t * 3] * 3 + c] + pos[tris[t * 3 + 1] * 3 + c] + pos[tris[t * 3 + 2] * 3 + c]) / 3;
    }
    const max = Math.max(1, Math.ceil(n / (LEAF / 2)) * 2 + 1);
    this.box = new Float32Array(max * 6);
    this.right = new Int32Array(max).fill(-1);
    this.parent = new Int32Array(max).fill(-1);
    this.start = new Uint32Array(max);
    this.count = new Uint32Array(max);
    this.leafOf = new Uint32Array(n);
    this.mark = new Uint32Array(max);
    let used = 0;
    const build = (from: number, size: number, up: number): number => {
      const id = used++;
      this.parent[id] = up;
      this.start[id] = from;
      this.count[id] = size;
      if (size > LEAF) {
        const lo = [Infinity, Infinity, Infinity];
        const hi = [-Infinity, -Infinity, -Infinity];
        for (let i = from; i < from + size; i++)
          for (let c = 0; c < 3; c++) {
            const v = center[this.order[i] * 3 + c];
            if (v < lo[c]) lo[c] = v;
            if (v > hi[c]) hi[c] = v;
          }
        const span = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
        const axis = span[0] >= span[1] && span[0] >= span[2] ? 0 : span[1] >= span[2] ? 1 : 2;
        const half = size >> 1;
        select(this.order, from, from + size - 1, from + half, center, axis);
        build(from, half, id);
        this.right[id] = build(from + half, size - half, id);
        this.join(id);
      } else {
        for (let i = from; i < from + size; i++) this.leafOf[this.order[i]] = id;
        this.fit(id);
      }
      return id;
    };
    build(0, n, -1);
    this.used = used;
  }

  private fit(id: number) {
    const { box, pos, tris, order } = this;
    let [x0, y0, z0, x1, y1, z1] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = this.start[id]; i < this.start[id] + this.count[id]; i++)
      for (let e = 0; e < 3; e++) {
        const v = tris[order[i] * 3 + e] * 3;
        const x = pos[v];
        const y = pos[v + 1];
        const z = pos[v + 2];
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (z < z0) z0 = z;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
        if (z > z1) z1 = z;
      }
    const b = id * 6;
    box[b] = x0;
    box[b + 1] = y0;
    box[b + 2] = z0;
    box[b + 3] = x1;
    box[b + 4] = y1;
    box[b + 5] = z1;
  }

  private join(id: number) {
    const { box } = this;
    const [b, l, r] = [id * 6, (id + 1) * 6, this.right[id] * 6];
    for (let c = 0; c < 3; c++) {
      box[b + c] = Math.min(box[l + c], box[r + c]);
      box[b + 3 + c] = Math.max(box[l + 3 + c], box[r + 3 + c]);
    }
  }

  // Refaz as caixas dos triângulos mexidos e das de cima.
  refit(changed: ArrayLike<number>, size = changed.length) {
    const s = ++this.stamp;
    const nodes: number[] = [];
    for (let i = 0; i < size; i++) {
      const leaf = this.leafOf[changed[i]];
      if (this.mark[leaf] === s) continue;
      this.mark[leaf] = s;
      this.fit(leaf);
      for (let p = this.parent[leaf]; p >= 0 && this.mark[p] !== s; p = this.parent[p]) {
        this.mark[p] = s;
        nodes.push(p);
      }
    }
    // Filho tem sempre número maior que o pai.
    nodes.sort((a, b) => b - a);
    for (const p of nodes) this.join(p);
  }

  // Todos os pontos se mexeram: refaz todas as caixas.
  refitAll() {
    for (let id = this.used - 1; id >= 0; id--) {
      if (this.right[id] < 0) this.fit(id);
      else this.join(id);
    }
  }

  // Primeiro triângulo no caminho do raio (direção de tamanho 1). accept descarta os que não valem.
  raycast(o: [number, number, number], d: [number, number, number], far = Infinity, accept?: (tri: number) => boolean): { tri: number; t: number } | null {
    const { box, stack, pos, tris, order } = this;
    const inv = d.map((v) => 1 / v);
    let best = far;
    let hit = -1;
    let top = 0;
    stack[top++] = 0;
    while (top) {
      const id = stack[--top];
      let near = 0;
      let end = best;
      for (let c = 0; c < 3; c++) {
        const a = (box[id * 6 + c] - o[c]) * inv[c];
        const b = (box[id * 6 + 3 + c] - o[c]) * inv[c];
        // Raio paralelo e em cima da borda dá NaN: não descarta.
        if (a === a && b === b) {
          near = Math.max(near, Math.min(a, b));
          end = Math.min(end, Math.max(a, b));
        }
      }
      if (near > end * (1 + 1e-6) + 1e-9) continue;
      if (this.right[id] >= 0) {
        stack[top++] = this.right[id];
        stack[top++] = id + 1;
        continue;
      }
      for (let i = this.start[id]; i < this.start[id] + this.count[id]; i++) {
        const t = order[i];
        const [a, b, c] = [tris[t * 3] * 3, tris[t * 3 + 1] * 3, tris[t * 3 + 2] * 3];
        const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2];
        const e2x = pos[c] - pos[a], e2y = pos[c + 1] - pos[a + 1], e2z = pos[c + 2] - pos[a + 2];
        const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-20) continue;
        const sx = o[0] - pos[a], sy = o[1] - pos[a + 1], sz = o[2] - pos[a + 2];
        const u = (sx * px + sy * py + sz * pz) / det;
        if (u < -1e-6 || u > 1 + 1e-6) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        const v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
        if (v < -1e-6 || u + v > 1 + 1e-6) continue;
        const k = (e2x * qx + e2y * qy + e2z * qz) / det;
        if (k > 0 && k < best && (!accept || accept(t))) {
          best = k;
          hit = t;
        }
      }
    }
    return hit < 0 ? null : { tri: hit, t: best };
  }

  // Triângulos com a caixa encostando na bola.
  sphere(x: number, y: number, z: number, r: number, each: (tri: number) => void) {
    const { stack } = this;
    let top = 0;
    stack[top++] = 0;
    while (top) {
      const id = stack[--top];
      if (this.gap(id, x, y, z) > r * r) continue;
      if (this.right[id] >= 0) {
        stack[top++] = this.right[id];
        stack[top++] = id + 1;
      } else for (let i = this.start[id]; i < this.start[id] + this.count[id]; i++) each(this.order[i]);
    }
  }

  // Pares de triângulos com as caixas encostadas; a outra malha anda (dx,dy,dz). Devolver true para.
  pairs(o: Bvh, dx: number, dy: number, dz: number, each: (mine: number, other: number) => boolean | void, gap = 0): boolean {
    const todo = [0, 0];
    const move = [dx, dy, dz];
    while (todo.length) {
      const b = todo.pop()!;
      const a = todo.pop()!;
      let apart = false;
      for (let c = 0; c < 3 && !apart; c++) apart = this.box[a * 6 + c] > o.box[b * 6 + 3 + c] + move[c] + gap || this.box[a * 6 + 3 + c] < o.box[b * 6 + c] + move[c] - gap;
      if (apart) continue;
      const [la, lb] = [this.right[a] < 0, o.right[b] < 0];
      if (la && lb) {
        for (let i = this.start[a]; i < this.start[a] + this.count[a]; i++) for (let k = o.start[b]; k < o.start[b] + o.count[b]; k++) if (each(this.order[i], o.order[k])) return true;
      } else if (lb || (!la && this.count[a] >= o.count[b])) todo.push(a + 1, b, this.right[a], b);
      else todo.push(a, b + 1, a, o.right[b]);
    }
    return false;
  }

  // Quantas voltas a superfície dá em torno do ponto, contadas num raio inclinado (0 = fora).
  turns(x: number, y: number, z: number, d: [number, number, number]): number {
    const { box, stack, pos, tris, order } = this;
    let n = 0;
    let top = 0;
    stack[top++] = 0;
    while (top) {
      const id = stack[--top];
      const b = id * 6;
      let near = 0;
      let end = Infinity;
      for (let c = 0; c < 3; c++) {
        const p = c === 0 ? x : c === 1 ? y : z;
        const u = (box[b + c] - p) / d[c];
        const v = (box[b + 3 + c] - p) / d[c];
        near = Math.max(near, Math.min(u, v));
        end = Math.min(end, Math.max(u, v));
      }
      if (near > end) continue;
      if (this.right[id] >= 0) {
        stack[top++] = this.right[id];
        stack[top++] = id + 1;
        continue;
      }
      for (let i = this.start[id]; i < this.start[id] + this.count[id]; i++) {
        const t = order[i] * 3;
        const [i0, i1, i2] = [tris[t] * 3, tris[t + 1] * 3, tris[t + 2] * 3];
        const e1x = pos[i1] - pos[i0], e1y = pos[i1 + 1] - pos[i0 + 1], e1z = pos[i1 + 2] - pos[i0 + 2];
        const e2x = pos[i2] - pos[i0], e2y = pos[i2 + 1] - pos[i0 + 1], e2z = pos[i2 + 2] - pos[i0 + 2];
        const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-20) continue;
        const sx = x - pos[i0], sy = y - pos[i0 + 1], sz = z - pos[i0 + 2];
        const u = (sx * px + sy * py + sz * pz) / det;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
        const v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
        if (v < 0 || u + v > 1) continue;
        if ((e2x * qx + e2y * qy + e2z * qz) / det > 0) n += det > 0 ? 1 : -1;
      }
    }
    return n;
  }

  // Distância ao quadrado de um ponto até a caixa.
  private gap(id: number, x: number, y: number, z: number): number {
    const b = id * 6;
    const { box } = this;
    const dx = Math.max(box[b] - x, 0, x - box[b + 3]);
    const dy = Math.max(box[b + 1] - y, 0, y - box[b + 4]);
    const dz = Math.max(box[b + 2] - z, 0, z - box[b + 5]);
    return dx * dx + dy * dy + dz * dz;
  }

  // Ponto da superfície mais perto.
  nearest(p: [number, number, number]): { tri: number; point: [number, number, number]; distance: number } | null {
    const { stack, order, tris, pos } = this;
    let best = Infinity;
    let hit = -1;
    let point: [number, number, number] = [0, 0, 0];
    const out: [number, number, number] = [0, 0, 0];
    let top = 0;
    stack[top++] = 0;
    while (top) {
      const id = stack[--top];
      if (this.gap(id, p[0], p[1], p[2]) >= best) continue;
      if (this.right[id] >= 0) {
        const [l, r] = [id + 1, this.right[id]];
        const near = this.gap(l, p[0], p[1], p[2]) <= this.gap(r, p[0], p[1], p[2]);
        stack[top++] = near ? r : l;
        stack[top++] = near ? l : r;
        continue;
      }
      for (let i = this.start[id]; i < this.start[id] + this.count[id]; i++) {
        const t = order[i];
        const d = closest(pos, tris[t * 3] * 3, tris[t * 3 + 1] * 3, tris[t * 3 + 2] * 3, p, out);
        if (d < best) {
          best = d;
          hit = t;
          point = [out[0], out[1], out[2]];
        }
      }
    }
    return hit < 0 ? null : { tri: hit, point, distance: Math.sqrt(best) };
  }
}

// Deixa em k o elemento que ficaria ali se a lista estivesse em ordem.
function select(list: Uint32Array, lo: number, hi: number, k: number, center: Float32Array, axis: number) {
  while (lo < hi) {
    const pivot = center[list[(lo + hi) >> 1] * 3 + axis];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (center[list[i] * 3 + axis] < pivot) i++;
      while (center[list[j] * 3 + axis] > pivot) j--;
      if (i <= j) {
        const x = list[i];
        list[i++] = list[j];
        list[j--] = x;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else return;
  }
}

// Ponto do triângulo mais perto de p (Ericson). Devolve a distância ao quadrado.
function closest(pos: ArrayLike<number>, a: number, b: number, c: number, p: [number, number, number], out: [number, number, number]): number {
  const abx = pos[b] - pos[a], aby = pos[b + 1] - pos[a + 1], abz = pos[b + 2] - pos[a + 2];
  const acx = pos[c] - pos[a], acy = pos[c + 1] - pos[a + 1], acz = pos[c + 2] - pos[a + 2];
  const apx = p[0] - pos[a], apy = p[1] - pos[a + 1], apz = p[2] - pos[a + 2];
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  let v = 0;
  let w = 0;
  if (!(d1 <= 0 && d2 <= 0)) {
    const bpx = p[0] - pos[b], bpy = p[1] - pos[b + 1], bpz = p[2] - pos[b + 2];
    const d3 = abx * bpx + aby * bpy + abz * bpz;
    const d4 = acx * bpx + acy * bpy + acz * bpz;
    const cpx = p[0] - pos[c], cpy = p[1] - pos[c + 1], cpz = p[2] - pos[c + 2];
    const d5 = abx * cpx + aby * cpy + abz * cpz;
    const d6 = acx * cpx + acy * cpy + acz * cpz;
    const vc = d1 * d4 - d3 * d2;
    const vb = d5 * d2 - d1 * d6;
    const va = d3 * d6 - d5 * d4;
    if (d3 >= 0 && d4 <= d3) v = 1;
    else if (d6 >= 0 && d5 <= d6) w = 1;
    else if (vc <= 0 && d1 >= 0 && d3 <= 0) v = d1 / (d1 - d3);
    else if (vb <= 0 && d2 >= 0 && d6 <= 0) w = d2 / (d2 - d6);
    else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      w = (d4 - d3) / (d4 - d3 + (d5 - d6));
      v = 1 - w;
    } else {
      const s = va + vb + vc;
      if (s) {
        v = vb / s;
        w = vc / s;
      }
    }
  }
  out[0] = pos[a] + abx * v + acx * w;
  out[1] = pos[a + 1] + aby * v + acy * w;
  out[2] = pos[a + 2] + abz * v + acz * w;
  return (p[0] - out[0]) ** 2 + (p[1] - out[1]) ** 2 + (p[2] - out[2]) ** 2;
}
