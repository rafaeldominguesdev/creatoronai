import * as THREE from "three";

// Mapas tirados da própria malha, como o "bake" do Substance Painter:
// curvatura (quina convexa > 0, canto côncavo < 0) e oclusão de ambiente (1 = aberto, 0 = fechado).
// São medidos nos vértices de uma cópia refinada perto das quinas, que serve só de fonte pras imagens
// (src/smart.ts) e nunca vai pra cena nem pro .glb.

export interface BakeOptions {
  // Raio da curvatura (largura da faixa de desgaste) e do canto (faixa de sujeira), em metros.
  edgeRadius: number;
  cavityRadius: number;
  // Distância máxima dos raios de oclusão, em metros.
  aoDistance: number;
  aoRays: number;
  maxTriangles: number;
}

export interface Baked {
  // Lugar no atlas de cada canto dos triângulos refinados (2 números por canto).
  atlas: Float32Array;
  // Vértice soldado de cada canto.
  weld: Uint32Array;
  // Por vértice soldado, no espaço do mundo.
  points: Float32Array;
  normals: Float32Array;
  // Posição no mundo menos a origem da peça: base do ruído, que não muda quando a peça anda.
  local: Float32Array;
  edge: Float32Array;
  cavity: Float32Array;
  ao: Float32Array;
  // Vizinhos de cada vértice soldado (formato CSR: adjStart[i]..adjStart[i+1] em adj).
  adjStart: Uint32Array;
  adj: Uint32Array;
  // Limites no mundo, pra sujeira que junta embaixo.
  minY: number;
  maxY: number;
}

const tmp = new THREE.Vector3();

// Triângulos no mundo de uma peça (pra oclusão com as vizinhas).
export const worldTriangles = (mesh: THREE.Mesh) => trianglesOf(mesh.geometry as THREE.BufferGeometry, mesh.matrixWorld);

function trianglesOf(geo: THREE.BufferGeometry, matrix: THREE.Matrix4): Float32Array {
  const pos = geo.getAttribute("position");
  const idx = geo.index;
  const count = idx ? idx.count : pos.count;
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    tmp.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(matrix);
    out[i * 3] = tmp.x;
    out[i * 3 + 1] = tmp.y;
    out[i * 3 + 2] = tmp.z;
  }
  return out;
}

const key3 = (x: number, y: number, z: number) => `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;

// Recebe a geometria sem índice, com "position" e "atlas". Divide os triângulos até as arestas ficarem curtas: finas perto das quinas, grossas no meio das faces.
// As arestas são marcadas pela posição dos pontos, então os vizinhos dividem no mesmo lugar e não abre fresta.
function tessellate(src: THREE.BufferGeometry, matrix: THREE.Matrix4, coarse: number, fine: number, near: number, maxTriangles: number): THREE.BufferGeometry {
  const geo = src;
  // A posição tem que ser a primeira.
  const names = ["position", "atlas"];

  // Quinas da malha original (ângulo entre faces > 20°): onde vale a pena ter vértice fino.
  const feats = featureEdges(geo, matrix);
  const useFeats = feats.length / 6 <= 4000;

  const sizes = names.map((n) => geo.getAttribute(n).itemSize);
  let data = names.map((n) => Array.from(geo.getAttribute(n).array as ArrayLike<number>));
  const world = (arr: number[], v: number) => new THREE.Vector3(arr[v * 3], arr[v * 3 + 1], arr[v * 3 + 2]).applyMatrix4(matrix);

  for (let pass = 0; pass < 12; pass++) {
    const pos = data[0];
    const tris = pos.length / 9;
    const marked = new Set<string>();
    const ekey = (a: number, b: number) => {
      const ka = key3(pos[a * 3], pos[a * 3 + 1], pos[a * 3 + 2]);
      const kb = key3(pos[b * 3], pos[b * 3 + 1], pos[b * 3 + 2]);
      return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    };
    for (let t = 0; t < tris; t++) {
      for (let e = 0; e < 3; e++) {
        const a = t * 3 + e;
        const b = t * 3 + ((e + 1) % 3);
        const pa = world(pos, a);
        const pb = world(pos, b);
        const len = pa.distanceTo(pb);
        let want = len > coarse;
        if (!want && len > fine && useFeats) {
          const mid = pa.add(pb).multiplyScalar(0.5);
          want = distanceToSegments(mid, feats, near + len) < near + len * 0.5;
        }
        if (want) marked.add(ekey(a, b));
      }
    }
    if (marked.size === 0) break;

    const next = names.map(() => [] as number[]);
    const vert = (v: number) => names.map((_, k) => data[k].slice(v * sizes[k], v * sizes[k] + sizes[k]));
    const mid = (a: number[][], b: number[][]) => a.map((arr, k) => arr.map((x, i) => (x + b[k][i]) / 2));
    const push = (...vs: number[][][]) => {
      for (const v of vs) v.forEach((arr, k) => next[k].push(...arr));
    };
    let estimate = 0;
    for (let t = 0; t < tris; t++) {
      const v = [vert(t * 3), vert(t * 3 + 1), vert(t * 3 + 2)];
      const m = [0, 1, 2].map((e) => marked.has(ekey(t * 3 + e, t * 3 + ((e + 1) % 3))));
      const count = m.filter(Boolean).length;
      estimate += count === 0 ? 1 : count + 1;
      if (count === 0) push(v[0], v[1], v[2]);
      else if (count === 3) {
        const ab = mid(v[0], v[1]);
        const bc = mid(v[1], v[2]);
        const ca = mid(v[2], v[0]);
        push(v[0], ab, ca, ab, v[1], bc, ca, bc, v[2], ab, bc, ca);
      } else if (count === 1) {
        const e = m.indexOf(true);
        const a = v[e];
        const b = v[(e + 1) % 3];
        const c = v[(e + 2) % 3];
        const ab = mid(a, b);
        push(a, ab, c, ab, b, c);
      } else {
        // Duas arestas marcadas: a que ficou de fora é a oposta ao vértice comum.
        const free = m.indexOf(false);
        const c = v[free];
        const a = v[(free + 1) % 3];
        const b = v[(free + 2) % 3];
        // Arestas marcadas: a-b e b-c (b é o comum).
        const ab = mid(a, b);
        const bc = mid(b, c);
        push(ab, b, bc);
        push(c, a, ab, c, ab, bc);
      }
    }
    // Passou do limite: fica com a divisão anterior (a peça já estava fina o bastante pra quase tudo).
    if (estimate > maxTriangles && pass > 0) break;
    data = next;
  }

  const out = new THREE.BufferGeometry();
  names.forEach((n, k) => out.setAttribute(n, new THREE.Float32BufferAttribute(data[k], sizes[k])));
  return out;
}

// Arestas onde as faces dobram mais de 20°, como segmentos no mundo (x1 y1 z1 x2 y2 z2).
function featureEdges(geo: THREE.BufferGeometry, matrix: THREE.Matrix4): number[] {
  const pos = geo.getAttribute("position");
  const edges = new Map<string, { a: THREE.Vector3; b: THREE.Vector3; n: THREE.Vector3[] }>();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let t = 0; t < pos.count / 3; t++) {
    a.fromBufferAttribute(pos, t * 3).applyMatrix4(matrix);
    b.fromBufferAttribute(pos, t * 3 + 1).applyMatrix4(matrix);
    c.fromBufferAttribute(pos, t * 3 + 2).applyMatrix4(matrix);
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    if (n.lengthSq() < 1e-16) continue;
    n.normalize();
    const vs = [a.clone(), b.clone(), c.clone()];
    for (let e = 0; e < 3; e++) {
      const p = vs[e];
      const q = vs[(e + 1) % 3];
      const kp = key3(p.x, p.y, p.z);
      const kq = key3(q.x, q.y, q.z);
      const k = kp < kq ? `${kp}|${kq}` : `${kq}|${kp}`;
      const hit = edges.get(k);
      if (hit) hit.n.push(n);
      else edges.set(k, { a: p, b: q, n: [n] });
    }
  }
  const out: number[] = [];
  const cos20 = Math.cos(THREE.MathUtils.degToRad(20));
  for (const e of edges.values()) {
    if (e.n.length !== 2 || e.n[0].dot(e.n[1]) > cos20) continue;
    out.push(e.a.x, e.a.y, e.a.z, e.b.x, e.b.y, e.b.z);
  }
  return out;
}

function distanceToSegments(p: THREE.Vector3, segs: number[], limit: number): number {
  let best = Infinity;
  for (let i = 0; i < segs.length; i += 6) {
    const ax = segs[i], ay = segs[i + 1], az = segs[i + 2];
    const dx = segs[i + 3] - ax, dy = segs[i + 4] - ay, dz = segs[i + 5] - az;
    const px = p.x - ax, py = p.y - ay, pz = p.z - az;
    const len2 = dx * dx + dy * dy + dz * dz;
    const t = len2 > 0 ? Math.min(1, Math.max(0, (px * dx + py * dy + pz * dz) / len2)) : 0;
    const ex = px - dx * t, ey = py - dy * t, ez = pz - dz * t;
    const d = Math.sqrt(ex * ex + ey * ey + ez * ez);
    if (d < best) {
      best = d;
      if (best < limit * 0.25) return best;
    }
  }
  return best;
}

// Grade espacial simples pra achar vizinhos dentro de um raio: pontos agrupados por célula, numa tabela de espalhamento.
class Grid {
  // Pontos e células na ordem da tabela: a busca lê a memória em sequência.
  private sorted: Float32Array;
  private cell: Int32Array;
  private start: Int32Array;
  private items: Int32Array;
  private mask: number;
  constructor(pts: Float32Array, private size: number) {
    const n = pts.length / 3;
    let slots = 1024;
    while (slots < n) slots *= 2;
    this.mask = slots - 1;
    this.cell = new Int32Array(n * 3);
    this.sorted = new Float32Array(n * 3);
    const cell = new Int32Array(n * 3);
    this.start = new Int32Array(slots + 1);
    this.items = new Int32Array(n);
    const slot = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      for (let a = 0; a < 3; a++) cell[i * 3 + a] = Math.floor(pts[i * 3 + a] / size);
      slot[i] = this.slot(cell[i * 3], cell[i * 3 + 1], cell[i * 3 + 2]);
      this.start[slot[i] + 1]++;
    }
    for (let k = 0; k < slots; k++) this.start[k + 1] += this.start[k];
    const at = this.start.slice(0, slots);
    for (let i = 0; i < n; i++) {
      const q = at[slot[i]]++;
      this.items[q] = i;
      for (let a = 0; a < 3; a++) {
        this.cell[q * 3 + a] = cell[i * 3 + a];
        this.sorted[q * 3 + a] = pts[i * 3 + a];
      }
    }
  }
  private slot(x: number, y: number, z: number) {
    const h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
    return (h ^ (h >>> 15)) & this.mask;
  }
  // Preenche "found" com os pontos no raio e devolve quantos são.
  found = new Int32Array(1024);
  near(x: number, y: number, z: number, r: number): number {
    const { size, sorted, cell, start, items } = this;
    const r2 = r * r;
    const x1 = Math.floor((x + r) / size), y1 = Math.floor((y + r) / size), z1 = Math.floor((z + r) / size);
    let count = 0;
    for (let ix = Math.floor((x - r) / size); ix <= x1; ix++)
      for (let iy = Math.floor((y - r) / size); iy <= y1; iy++)
        for (let iz = Math.floor((z - r) / size); iz <= z1; iz++) {
          const k = this.slot(ix, iy, iz);
          for (let q = start[k]; q < start[k + 1]; q++) {
            const dx = sorted[q * 3] - x, dy = sorted[q * 3 + 1] - y, dz = sorted[q * 3 + 2] - z;
            if (dx * dx + dy * dy + dz * dz > r2) continue;
            // Células diferentes podem cair no mesmo lugar da tabela.
            if (cell[q * 3] !== ix || cell[q * 3 + 1] !== iy || cell[q * 3 + 2] !== iz) continue;
            if (count === this.found.length) {
              const more = new Int32Array(count * 2);
              more.set(this.found);
              this.found = more;
            }
            this.found[count++] = items[q];
          }
        }
    return count;
  }
}

// Curvatura num raio: quanto o vértice está acima (ou abaixo) do centro da superfície em volta, na direção da normal.
// Dá ~1 numa quina de 90°, cai a zero a um raio de distância dela e é negativa nos cantos.
function curvature(points: Float32Array, normals: Float32Array, areas: Float32Array, grid: Grid, radius: number): Float32Array {
  const n = points.length / 3;
  const out = new Float32Array(n);
  const r2 = radius * radius;
  for (let i = 0; i < n; i++) {
    const px = points[i * 3], py = points[i * 3 + 1], pz = points[i * 3 + 2];
    const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
    const count = grid.near(px, py, pz, radius);
    const found = grid.found;
    let w = 0, h = 0;
    for (let q = 0; q < count; q++) {
      const j = found[q];
      // O outro lado de uma peça fina não conta.
      if (nx * normals[j * 3] + ny * normals[j * 3 + 1] + nz * normals[j * 3 + 2] < -0.2) continue;
      const dx = px - points[j * 3], dy = py - points[j * 3 + 1], dz = pz - points[j * 3 + 2];
      const k = areas[j] * (1 - (dx * dx + dy * dy + dz * dz) / r2);
      w += k;
      h += (nx * dx + ny * dy + nz * dz) * k;
    }
    if (w > 0) out[i] = h / w / (radius * 0.22);
  }
  return out;
}

// Árvore de caixas: divide ao meio pelo lado mais comprido até sobrar "leaf" itens.
// Nó: [minx miny minz maxx maxy maxz, esquerda (ou -início-1 se folha), direita (ou quantidade)]
class Tree {
  readonly flat: Float64Array;
  readonly order: Uint32Array;
  // Lado em que cada nó foi dividido.
  readonly axis: Uint8Array;
  readonly stack = new Int32Array(128);
  constructor(bounds: Float32Array, leaf: number) {
    const count = bounds.length / 6;
    const order = (this.order = new Uint32Array(count));
    for (let i = 0; i < count; i++) order[i] = i;
    const flat = new Float64Array(Math.max(1, count * 2) * 8);
    const axes = new Uint8Array(flat.length / 8);
    const mid2 = new Float64Array(count);
    let used = 0;
    const build = (start: number, end: number): number => {
      const at = used++;
      const id = at * 8;
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (let i = start; i < end; i++) {
        const t = order[i] * 6;
        if (bounds[t] < x0) x0 = bounds[t];
        if (bounds[t + 1] < y0) y0 = bounds[t + 1];
        if (bounds[t + 2] < z0) z0 = bounds[t + 2];
        if (bounds[t + 3] > x1) x1 = bounds[t + 3];
        if (bounds[t + 4] > y1) y1 = bounds[t + 4];
        if (bounds[t + 5] > z1) z1 = bounds[t + 5];
      }
      flat[id] = x0;
      flat[id + 1] = y0;
      flat[id + 2] = z0;
      flat[id + 3] = x1;
      flat[id + 4] = y1;
      flat[id + 5] = z1;
      if (end - start <= leaf) {
        flat[id + 6] = -start - 1;
        flat[id + 7] = end - start;
        return at;
      }
      const w = [x1 - x0, y1 - y0, z1 - z0];
      const axis = w[1] > w[0] ? (w[2] > w[1] ? 2 : 1) : w[2] > w[0] ? 2 : 0;
      axes[at] = axis;
      for (let i = start; i < end; i++) mid2[order[i]] = bounds[order[i] * 6 + axis] + bounds[order[i] * 6 + 3 + axis];
      const mid = (start + end) >> 1;
      // Separa a metade de menor centro, sem pôr tudo em ordem.
      let lo = start, hi = end - 1;
      while (lo < hi) {
        const pivot = mid2[order[(lo + hi) >> 1]];
        let a = lo, b = hi;
        while (a <= b) {
          while (mid2[order[a]] < pivot) a++;
          while (mid2[order[b]] > pivot) b--;
          if (a <= b) {
            const swap = order[a];
            order[a++] = order[b];
            order[b--] = swap;
          }
        }
        if (mid <= b) hi = b;
        else if (mid >= a) lo = a;
        else break;
      }
      const left = build(start, mid);
      const right = build(mid, end);
      flat[id + 6] = left;
      flat[id + 7] = right;
      return at;
    };
    if (count) build(0, count);
    this.flat = flat.slice(0, used * 8);
    this.axis = axes;
  }
}

// O que os raios de oclusão batem: os triângulos de uma peça, ou várias peças juntas.
interface Target {
  box: ArrayLike<number>;
  hit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, far: number): number;
}

export class BVH implements Target {
  private tree: Tree;
  readonly box: ArrayLike<number>;
  constructor(private tris: Float32Array) {
    const bounds = new Float32Array((tris.length / 9) * 6);
    for (let t = 0, b = 0; t < tris.length; t += 9, b += 6)
      for (let a = 0; a < 3; a++) {
        bounds[b + a] = Math.min(tris[t + a], tris[t + 3 + a], tris[t + 6 + a]);
        bounds[b + 3 + a] = Math.max(tris[t + a], tris[t + 3 + a], tris[t + 6 + a]);
      }
    this.tree = new Tree(bounds, 4);
    this.box = this.tree.flat.slice(0, 6);
  }
  // Distância até o primeiro triângulo na direção, ou far se não houver nenhum antes.
  hit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, far: number): number {
    const { flat: N, order, axis, stack } = this.tree;
    if (N.length === 0) return far;
    const T = this.tris;
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    let best = far;
    stack[0] = 0;
    let depth = 1;
    while (depth) {
      const at = stack[--depth];
      const id = at * 8;
      let t0 = 0, t1 = best;
      let a = (N[id] - ox) * ix, b = (N[id + 3] - ox) * ix;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      a = (N[id + 1] - oy) * iy; b = (N[id + 4] - oy) * iy;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      a = (N[id + 2] - oz) * iz; b = (N[id + 5] - oz) * iz;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      if (t0 > t1) continue;
      const l = N[id + 6];
      if (l < 0) {
        const start = -l - 1;
        for (let i = start; i < start + N[id + 7]; i++) {
          const t = order[i] * 9;
          // Möller–Trumbore.
          const e1x = T[t + 3] - T[t], e1y = T[t + 4] - T[t + 1], e1z = T[t + 5] - T[t + 2];
          const e2x = T[t + 6] - T[t], e2y = T[t + 7] - T[t + 1], e2z = T[t + 8] - T[t + 2];
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
          const det = e1x * px + e1y * py + e1z * pz;
          if (Math.abs(det) < 1e-12) continue;
          const inv = 1 / det;
          const sx = ox - T[t], sy = oy - T[t + 1], sz = oz - T[t + 2];
          const u = (sx * px + sy * py + sz * pz) * inv;
          if (u < 0 || u > 1) continue;
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
          const v = (dx * qx + dy * qy + dz * qz) * inv;
          if (v < 0 || u + v > 1) continue;
          const d = (e2x * qx + e2y * qy + e2z * qz) * inv;
          if (d > 1e-5 && d < best) best = d;
        }
      } else {
        // Por último o lado de onde o raio vem: ele sai primeiro da pilha e encurta o resto da busca.
        const back = (axis[at] === 0 ? dx : axis[at] === 1 ? dy : dz) < 0;
        stack[depth++] = back ? l : N[id + 7];
        stack[depth++] = back ? N[id + 7] : l;
      }
    }
    return best;
  }
}

// Peças vizinhas numa árvore só, com a árvore de cada uma feita uma vez pra todas que a usam.
class Group {
  private tree: Tree;
  constructor(private items: Target[]) {
    const bounds = new Float32Array(items.length * 6);
    items.forEach((t, i) => bounds.set(t.box, i * 6));
    this.tree = new Tree(bounds, 1);
  }
  hit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, far: number): number {
    const { flat: N, order, axis, stack } = this.tree;
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    let best = far;
    stack[0] = 0;
    let depth = 1;
    while (depth) {
      const at = stack[--depth];
      const id = at * 8;
      let t0 = 0, t1 = best;
      let a = (N[id] - ox) * ix, b = (N[id + 3] - ox) * ix;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      a = (N[id + 1] - oy) * iy; b = (N[id + 4] - oy) * iy;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      a = (N[id + 2] - oz) * iz; b = (N[id + 5] - oz) * iz;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      if (t0 > t1) continue;
      const l = N[id + 6];
      if (l < 0) best = this.items[order[-l - 1]].hit(ox, oy, oz, dx, dy, dz, best);
      else {
        const back = (axis[at] === 0 ? dx : axis[at] === 1 ? dy : dz) < 0;
        stack[depth++] = back ? l : N[id + 7];
        stack[depth++] = back ? N[id + 7] : l;
      }
    }
    return best;
  }
}

// Oclusão de ambiente: raios num hemisfério (mais perto da normal pesa mais), contra a peça e as vizinhas.
function occlusion(points: Float32Array, normals: Float32Array, bvh: Group, rays: number, far: number, eps: number, only: Uint8Array): Float32Array {
  const n = points.length / 3;
  const out = new Float32Array(n);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    if (!only[i]) continue;
    const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
    // Base ortonormal em volta da normal.
    let tx = Math.abs(nx) < 0.9 ? 1 : 0, ty = Math.abs(nx) < 0.9 ? 0 : 1, tz = 0;
    const d = tx * nx + ty * ny + tz * nz;
    tx -= nx * d; ty -= ny * d; tz -= nz * d;
    const tl = Math.hypot(tx, ty, tz);
    tx /= tl; ty /= tl; tz /= tl;
    const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
    const ox = points[i * 3] + nx * eps, oy = points[i * 3 + 1] + ny * eps, oz = points[i * 3 + 2] + nz * eps;
    const spin = (i * 0.618034) % 1;
    let open = 0;
    for (let r = 0; r < rays; r++) {
      // Distribuição cosseno em espiral de Fibonacci, girada por vértice pra não formar listras.
      const s = (r + 0.5) / rays;
      const rad = Math.sqrt(s);
      const ang = r * golden + spin * Math.PI * 2;
      const lx = rad * Math.cos(ang), ly = rad * Math.sin(ang), lz = Math.sqrt(1 - s);
      const dx = tx * lx + bx * ly + nx * lz;
      const dy = ty * lx + by * ly + ny * lz;
      const dz = tz * lx + bz * ly + nz * lz;
      const t = bvh.hit(ox, oy, oz, dx, dy, dz, far);
      open += t >= far ? 1 : t / far;
    }
    out[i] = open / rays;
  }
  return out;
}

// Com paradas entre as etapas pesadas (slices.ts).
export function* bake(src: THREE.BufferGeometry, matrix: THREE.Matrix4, neighbors: BVH[], opts: BakeOptions): Generator<void, Baked> {
  src.computeBoundingBox();
  const size = src.boundingBox!.clone().applyMatrix4(matrix).getSize(new THREE.Vector3()).length();
  const coarse = THREE.MathUtils.clamp(size / 24, 0.02, 0.15);
  const fine = THREE.MathUtils.clamp(opts.edgeRadius / 2, 0.003, 0.022);
  const geometry = tessellate(src, matrix, coarse, fine, opts.edgeRadius * 1.1, opts.maxTriangles);
  yield;

  // Solda por posição no mundo; normal de cada ponto = média das faces em volta, pesada pela área.
  const pos = geometry.getAttribute("position");
  const origin = new THREE.Vector3().setFromMatrixPosition(matrix);
  const ids = new Map<string, number>();
  const weld = new Uint32Array(pos.count);
  const pts: number[] = [];
  const loc: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    tmp.fromBufferAttribute(pos, i).applyMatrix4(matrix);
    const k = key3(tmp.x, tmp.y, tmp.z);
    let id = ids.get(k);
    if (id === undefined) {
      id = pts.length / 3;
      ids.set(k, id);
      pts.push(tmp.x, tmp.y, tmp.z);
      loc.push(tmp.x - origin.x, tmp.y - origin.y, tmp.z - origin.z);
    }
    weld[i] = id;
  }
  const points = new Float32Array(pts);
  const n = points.length / 3;
  const normals = new Float32Array(n * 3);
  const areas = new Float32Array(n);
  for (let t = 0; t < pos.count / 3; t++) {
    const [a, b, c] = [weld[t * 3], weld[t * 3 + 1], weld[t * 3 + 2]];
    const ax = points[a * 3], ay = points[a * 3 + 1], az = points[a * 3 + 2];
    const e1x = points[b * 3] - ax, e1y = points[b * 3 + 1] - ay, e1z = points[b * 3 + 2] - az;
    const e2x = points[c * 3] - ax, e2y = points[c * 3 + 1] - ay, e2z = points[c * 3 + 2] - az;
    const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
    const area = Math.hypot(cx, cy, cz) / 2;
    for (const v of [a, b, c]) {
      normals[v * 3] += cx;
      normals[v * 3 + 1] += cy;
      normals[v * 3 + 2] += cz;
      areas[v] += area / 3;
    }
  }
  for (let i = 0; i < n; i++) {
    const l = Math.hypot(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]) || 1;
    normals[i * 3] /= l;
    normals[i * 3 + 1] /= l;
    normals[i * 3 + 2] /= l;
  }

  const sets = Array.from({ length: n }, () => new Set<number>());
  for (let t = 0; t < pos.count / 3; t++) {
    const [a, b, c] = [weld[t * 3], weld[t * 3 + 1], weld[t * 3 + 2]];
    sets[a].add(b).add(c);
    sets[b].add(a).add(c);
    sets[c].add(a).add(b);
  }
  const adjStart = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) adjStart[i + 1] = adjStart[i] + sets[i].size;
  const adj = new Uint32Array(adjStart[n]);
  sets.forEach((set, i) => adj.set([...set], adjStart[i]));
  // Média com os vizinhos: polos e leques de triângulos não viram pico isolado.
  const relax = (v: Float32Array) => {
    const out = new Float32Array(v.length);
    for (let i = 0; i < n; i++) {
      const s0 = adjStart[i], s1 = adjStart[i + 1];
      let sum = 0;
      for (let k = s0; k < s1; k++) sum += v[adj[k]];
      out[i] = s1 > s0 ? v[i] * 0.4 + (sum / (s1 - s0)) * 0.6 : v[i];
    }
    return out;
  };

  // Pontos salteados (nunca dois vizinhos): a oclusão é calculada nos outros e completada neles pela média.
  const cast = new Uint8Array(n).fill(1);
  for (let i = 0; i < n; i++) {
    let skip = adjStart[i + 1] > adjStart[i];
    for (let k = adjStart[i]; skip && k < adjStart[i + 1]; k++) skip = cast[adj[k]] === 1;
    if (skip) cast[i] = 0;
  }
  yield;
  const edgeC = relax(curvature(points, normals, areas, new Grid(points, opts.edgeRadius / 2), opts.edgeRadius));
  yield;
  const cavC = relax(curvature(points, normals, areas, new Grid(points, opts.cavityRadius / 2), opts.cavityRadius));
  yield;
  // Curva larga (esfera, cápsula) não é quina: só a curvatura acima de 0,2 conta.
  const edge = edgeC.map((c) => Math.min(1, Math.max(0, (c - 0.2) / 0.8)));
  const cavity = cavC.map((c) => Math.min(1, Math.max(0, (-c - 0.1) / 0.9)));

  // Raios contra a malha original: é a mesma superfície, com muito menos triângulos.
  const bvh = new Group([new BVH(trianglesOf(src, matrix)), ...neighbors.filter((n) => n.box.length)]);
  const raw = occlusion(points, normals, bvh, opts.aoRays, opts.aoDistance, Math.max(size * 1e-4, 1e-4), cast);
  yield;
  for (let i = 0; i < n; i++) {
    if (cast[i]) continue;
    for (let k = adjStart[i]; k < adjStart[i + 1]; k++) raw[i] += raw[adj[k]] / (adjStart[i + 1] - adjStart[i]);
  }
  // A média com os vizinhos tira o granulado dos poucos raios.
  const ao = relax(relax(raw));

  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    minY = Math.min(minY, points[i * 3 + 1]);
    maxY = Math.max(maxY, points[i * 3 + 1]);
  }
  return { atlas: geometry.getAttribute("atlas").array as Float32Array, weld, points, normals, local: new Float32Array(loc), edge, cavity, ao, adjStart, adj, minY, maxY };
}
