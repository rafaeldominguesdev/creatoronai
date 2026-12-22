import * as THREE from "three";
import { overlap, tightAngle } from "./atlas.js";

// Abrir a peça (UV): diz em que lugar da imagem cai cada triângulo. Roda no app e na janela escondida.
// O v cresce pra cima, como na textura do app; a imagem tem a primeira linha em v = 1.

export type UvMethod = "auto" | "seams" | "box" | "plane" | "cylinder" | "sphere";
// pack = pedaços lado a lado numa imagem só, sem um em cima do outro; fit = cada lado usa a imagem inteira.
export type UvLayout = "pack" | "fit";
export type Axis = "x" | "y" | "z";
// Costura guardada pelos dois pontos dela, no espaço da peça: a numeração muda quando a malha é editada.
export type Seam = [number, number, number, number, number, number];

export interface UvRecipe {
  method: UvMethod;
  layout: UvLayout;
  axis?: Axis;
  // Quanto a superfície pode virar dentro de um pedaço, em graus.
  angle?: number;
  // Folga entre os pedaços, em fração do lado da imagem.
  margin?: number;
  seams?: Seam[];
  // Metros que cabem no lado inteiro da imagem.
  metres?: number;
  islands?: number;
  // Escolhido pelo app pra encaixar uma imagem: sai junto com ela.
  auto?: boolean;
}

export const defaultMargin = 6 / 1024;

interface Prep {
  count: number;
  vert: (c: number) => number;
  pts: Float64Array;
  weld: Int32Array;
  welds: number;
  normal: Float64Array;
  area: Float64Array;
  total: number;
  // Canto vizinho por aresta (a aresta e vai do canto e ao próximo): aresta do outro lado, ou -1.
  link: Int32Array;
}

const next = (e: number) => (e % 3 === 2 ? e - 2 : e + 1);
const spot = (x: number, y: number, z: number) => `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;

function prepare(geo: THREE.BufferGeometry, scale: THREE.Vector3, seams: Seam[] = []): Prep {
  const pos = geo.getAttribute("position");
  const index = geo.index;
  const count = Math.floor((index ? index.count : pos.count) / 3);
  const vert = (c: number) => (index ? index.getX(c) : c);
  const pts = new Float64Array(pos.count * 3);
  const weld = new Int32Array(pos.count);
  const ids = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    pts.set([x * scale.x, y * scale.y, z * scale.z], i * 3);
    const k = spot(x, y, z);
    let id = ids.get(k);
    if (id === undefined) ids.set(k, (id = ids.size));
    weld[i] = id;
  }
  const normal = new Float64Array(count * 3);
  const area = new Float64Array(count);
  let total = 0;
  for (let t = 0; t < count; t++) {
    const a = vert(t * 3) * 3, b = vert(t * 3 + 1) * 3, c = vert(t * 3 + 2) * 3;
    const ux = pts[b] - pts[a], uy = pts[b + 1] - pts[a + 1], uz = pts[b + 2] - pts[a + 2];
    const vx = pts[c] - pts[a], vy = pts[c + 1] - pts[a + 1], vz = pts[c + 2] - pts[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    const longest = Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz);
    // Triângulo sem área não tem plano: fica fora dos pedaços e no fim copia o lugar do vizinho.
    if (l <= longest * 1e-6) continue;
    area[t] = l / 2;
    total += l / 2;
    normal.set([nx / l, ny / l, nz / l], t * 3);
  }
  const key = (a: number, b: number) => (a < b ? a * ids.size + b : b * ids.size + a);
  const cut = new Set<number>();
  for (const s of seams) {
    const [a, b] = [ids.get(spot(s[0], s[1], s[2])), ids.get(spot(s[3], s[4], s[5]))];
    if (a !== undefined && b !== undefined) cut.add(key(a, b));
  }
  const link = new Int32Array(count * 3).fill(-1);
  const open = new Map<number, number>();
  for (let e = 0; e < count * 3; e++) {
    const [a, b] = [weld[vert(e)], weld[vert(next(e))]];
    if (!area[(e / 3) | 0] || a === b) continue;
    const k = key(a, b);
    if (cut.has(k)) continue;
    const o = open.get(k);
    if (o === undefined) open.set(k, e);
    else {
      // Faces viradas uma contra a outra não se abrem juntas.
      if (weld[vert(o)] !== a) {
        link[e] = o;
        link[o] = e;
      }
      open.delete(k);
    }
  }
  return { count, vert, pts, weld, welds: ids.size, normal, area, total, link };
}

// Fila de prioridade simples: menor número primeiro.
class Heap {
  private k: number[] = [];
  private v: number[] = [];
  get size() {
    return this.k.length;
  }
  push(key: number, value: number) {
    const { k, v } = this;
    let i = k.length;
    k.push(key);
    v.push(value);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p];
      v[i] = v[p];
      i = p;
    }
    k[i] = key;
    v[i] = value;
  }
  top() {
    return this.k[0];
  }
  pop(): number {
    const { k, v } = this;
    const out = v[0];
    const key = k.pop()!, value = v.pop()!;
    const n = k.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= key) break;
        k[i] = k[c];
        v[i] = v[c];
        i = c;
      }
      k[i] = key;
      v[i] = value;
    }
    return out;
  }
}
export { Heap };

// Junta faces vizinhas enquanto a superfície não vira mais que o limite em relação à média do pedaço.
function charts(p: Prep, tris: number[], degrees: number): number[][] {
  const limit = Math.cos(THREE.MathUtils.degToRad(degrees));
  const owner = new Map<number, number>();
  const inside = new Set(tris);
  const out: number[][] = [];
  const sums: THREE.Vector3[] = [];
  const order = tris.filter((t) => p.area[t] > 0).sort((a, b) => p.area[b] - p.area[a]);
  const face = new THREE.Vector3();
  const grow = (seed: number) => {
    const id = out.length;
    const mine: number[] = [];
    const sum = new THREE.Vector3();
    const heap = new Heap();
    heap.push(0, seed);
    while (heap.size) {
      const t = heap.pop();
      if (owner.has(t)) continue;
      face.fromArray(p.normal, t * 3);
      if (mine.length && face.dot(sum) < limit * sum.length()) continue;
      owner.set(t, id);
      mine.push(t);
      sum.addScaledVector(face, p.area[t]);
      const l = sum.length() || 1;
      for (let e = t * 3; e < t * 3 + 3; e++) {
        const o = p.link[e] < 0 ? -1 : (p.link[e] / 3) | 0;
        if (o < 0 || owner.has(o) || !inside.has(o)) continue;
        const turn = (p.normal[o * 3] * sum.x + p.normal[o * 3 + 1] * sum.y + p.normal[o * 3 + 2] * sum.z) / l;
        if (turn >= limit) heap.push(1 - turn, o);
      }
    }
    out.push(mine);
    sums.push(sum);
  };
  for (const t of order) if (!owner.has(t)) grow(t);

  // Pedaço que cabe inteiro no limite do vizinho entra nele, começando pelos menores: menos emendas.
  const fits = (list: number[], sum: THREE.Vector3, room: number) => list.every((t) => p.normal[t * 3] * sum.x + p.normal[t * 3 + 1] * sum.y + p.normal[t * 3 + 2] * sum.z >= room);
  const areaOf = out.map((c) => c.reduce((s, t) => s + p.area[t], 0));
  const all = areaOf.reduce((s, a) => s + a, 0);
  for (const i of out.map((_, k) => k).sort((a, b) => areaOf[a] - areaOf[b])) {
    if (!out[i].length) continue;
    // Migalha aceita um ângulo mais folgado.
    const wide = Math.cos(THREE.MathUtils.degToRad(Math.min(84, areaOf[i] < all * 0.004 ? degrees + 24 : degrees + 4)));
    const touch = new Map<number, number>();
    for (const t of out[i])
      for (let e = t * 3; e < t * 3 + 3; e++) {
        const o = p.link[e] < 0 ? undefined : owner.get((p.link[e] / 3) | 0);
        if (o === undefined || o === i) continue;
        const [a, b] = [p.vert(e) * 3, p.vert(next(e)) * 3];
        touch.set(o, (touch.get(o) ?? 0) + Math.hypot(p.pts[a] - p.pts[b], p.pts[a + 1] - p.pts[b + 1], p.pts[a + 2] - p.pts[b + 2]));
      }
    for (const [o] of [...touch].sort((a, b) => b[1] - a[1])) {
      const sum = sums[i].clone().add(sums[o]).normalize();
      if (!fits(out[i], sum, wide) || !fits(out[o], sum, wide)) continue;
      for (const t of out[i]) {
        owner.set(t, o);
        out[o].push(t);
      }
      sums[o].add(sums[i]);
      areaOf[o] += areaOf[i];
      out[i] = [];
      break;
    }
  }
  return out.filter((c) => c.length);
}

// Pedaços ligados sem passar por costura.
function connected(p: Prep): number[][] {
  const seen = new Uint8Array(p.count);
  const out: number[][] = [];
  for (let s = 0; s < p.count; s++) {
    if (seen[s] || !p.area[s]) continue;
    const list = [s];
    seen[s] = 1;
    for (const t of list)
      for (let e = t * 3; e < t * 3 + 3; e++) {
        const o = p.link[e] < 0 ? -1 : (p.link[e] / 3) | 0;
        if (o >= 0 && !seen[o]) {
          seen[o] = 1;
          list.push(o);
        }
      }
    out.push(list);
  }
  return out;
}

// Pontos próprios do pedaço: cantos que se encontram sem atravessar borda nem corte são o mesmo ponto.
interface Local {
  tris: number[];
  // Ponto de cada canto, na ordem de tris.
  ids: Int32Array;
  n: number;
  // Aresta interna ligada, pela posição do canto em ids (-1 = borda).
  link: Int32Array;
  boundary: Map<number, number[]>;
}

function localize(p: Prep, tris: number[], cut?: Set<number>): Local {
  const at = new Map<number, number>();
  tris.forEach((t, i) => at.set(t, i));
  const link = new Int32Array(tris.length * 3).fill(-1);
  const parent = Int32Array.from({ length: tris.length * 3 }, (_, i) => i);
  const root = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  tris.forEach((t, i) => {
    for (let k = 0; k < 3; k++) {
      const o = p.link[t * 3 + k];
      if (o < 0 || cut?.has(t * 3 + k)) continue;
      const j = at.get((o / 3) | 0);
      if (j === undefined) continue;
      const [e, f] = [i * 3 + k, j * 3 + (o % 3)];
      link[e] = f;
      parent[root(e)] = root(next(f));
      parent[root(next(e))] = root(f);
    }
  });
  const ids = new Int32Array(tris.length * 3);
  const names = new Map<number, number>();
  for (let i = 0; i < ids.length; i++) {
    const r = root(i);
    let id = names.get(r);
    if (id === undefined) names.set(r, (id = names.size));
    ids[i] = id;
  }
  const boundary = new Map<number, number[]>();
  for (let e = 0; e < link.length; e++) if (link[e] < 0) boundary.set(ids[e], [...(boundary.get(ids[e]) ?? []), ids[next(e)]]);
  return { tris, ids, n: names.size, link, boundary };
}

function loops(l: Local): number[][] {
  const left = new Map([...l.boundary].map(([k, v]) => [k, [...v]]));
  const out: number[][] = [];
  for (const [start, to] of left)
    while (to.length) {
      const loop = [start];
      let v = to.pop()!;
      while (v !== start && loop.length <= l.link.length) {
        loop.push(v);
        const more = left.get(v);
        if (!more?.length) break;
        v = more.pop()!;
      }
      out.push(loop);
    }
  return out;
}

// Tubo aberto nas pontas não deita no plano: corta pelo caminho mais curto entre uma boca e a outra.
function openTube(p: Prep, tris: number[]): Local | null {
  const cut = new Set<number>();
  for (let turn = 0; turn < 24; turn++) {
    const l = localize(p, tris, cut);
    const rims = loops(l);
    if (!rims.length) return null;
    if (rims.length === 1) {
      const edges = l.link.length - l.link.filter((o) => o >= 0).length / 2;
      return l.n - edges + tris.length === 1 ? l : null;
    }
    const first = new Set(rims[0]);
    const goal = new Set(rims.slice(1).flat().filter((v) => !first.has(v)));
    if (!goal.size) return null;
    const around = new Map<number, [number, number][]>();
    const add = (a: number, b: number, e: number) => (around.get(a) ?? around.set(a, []).get(a)!).push([b, e]);
    for (let e = 0; e < l.link.length; e++) {
      if (l.link[e] < 0) continue;
      add(l.ids[e], l.ids[next(e)], e);
      add(l.ids[next(e)], l.ids[e], e);
    }
    const corner = (i: number) => p.vert(tris[(i / 3) | 0] * 3 + (i % 3)) * 3;
    const long = (e: number) => {
      const [a, b] = [corner(e), corner(next(e))];
      return Math.hypot(p.pts[a] - p.pts[b], p.pts[a + 1] - p.pts[b + 1], p.pts[a + 2] - p.pts[b + 2]);
    };
    const dist = new Map<number, number>();
    const from = new Map<number, [number, number]>();
    const heap = new Heap();
    for (const v of first) {
      dist.set(v, 0);
      heap.push(0, v);
    }
    let end = -1;
    while (heap.size) {
      const d = heap.top();
      const v = heap.pop();
      if (d > dist.get(v)!) continue;
      if (goal.has(v)) {
        end = v;
        break;
      }
      for (const [o, e] of around.get(v) ?? []) {
        // Pequeno desconto pra linha reta: caminho com menos arestas ganha o empate.
        const n = d + long(e) * 1.0001 + 1e-9;
        if (n >= (dist.get(o) ?? Infinity)) continue;
        dist.set(o, n);
        from.set(o, [v, e]);
        heap.push(n, o);
      }
    }
    if (end < 0) return null;
    for (let v = end; from.has(v); ) {
      const [back, e] = from.get(v)!;
      const [f, g] = [e, l.link[e]].map((i) => tris[(i / 3) | 0] * 3 + (i % 3));
      cut.add(f).add(g);
      v = back;
    }
  }
  return null;
}

// Estica o pedaço no plano mantendo o tamanho de cada triângulo o mais perto possível do real (ARAP).
function relax(l: Local, flat: Float64Array, start: Float64Array, rounds: number): Float64Array {
  const { ids, n } = l;
  const m = ids.length;
  const cot = new Float64Array(m);
  for (let i = 0; i < m; i += 3)
    for (let k = 0; k < 3; k++) {
      // Aresta k: ângulo no canto oposto.
      const [a, b, c] = [i + k, i + ((k + 1) % 3), i + ((k + 2) % 3)];
      const ux = flat[a * 2] - flat[c * 2], uy = flat[a * 2 + 1] - flat[c * 2 + 1], vx = flat[b * 2] - flat[c * 2], vy = flat[b * 2 + 1] - flat[c * 2 + 1];
      cot[a] = Math.min(20, Math.max(0.02, (ux * vx + uy * vy) / Math.max(Math.abs(ux * vy - uy * vx), 1e-18))) / 2;
    }
  // Matriz esparsa em linhas.
  const deg = new Int32Array(n + 1);
  for (let e = 0; e < m; e++) {
    deg[ids[e] + 1]++;
    deg[ids[next(e)] + 1]++;
  }
  for (let i = 0; i < n; i++) deg[i + 1] += deg[i];
  const col = new Int32Array(m * 2), val = new Float64Array(m * 2), fill = deg.slice(0, n), diag = new Float64Array(n);
  for (let e = 0; e < m; e++) {
    const [a, b, w] = [ids[e], ids[next(e)], cot[e]];
    col[fill[a]] = b;
    val[fill[a]++] = w;
    col[fill[b]] = a;
    val[fill[b]++] = w;
    diag[a] += w;
    diag[b] += w;
  }
  // Um ponto preso: sem ele o pedaço pode escorregar pra qualquer lugar.
  diag[0] *= 1.0001;
  const x = start.slice();
  const rhs = new Float64Array(n * 2);
  const r = new Float64Array(n), q = new Float64Array(n), d = new Float64Array(n), s = new Float64Array(n);
  // Pedaço enorme já chega quase plano: poucas voltas bastam e a conta não trava o app.
  const steps = Math.max(24, Math.min(200, 4e5 / n));
  rounds = Math.min(rounds, Math.max(3, Math.round(6e4 / n)));
  let last = Infinity;
  for (let round = 0; round < rounds; round++) {
    rhs.fill(0);
    let energy = 0;
    for (let i = 0; i < m; i += 3) {
      let A = 0, B = 0;
      for (let k = 0; k < 3; k++) {
        const [e, f] = [i + k, i + ((k + 1) % 3)];
        const fx = flat[e * 2] - flat[f * 2], fy = flat[e * 2 + 1] - flat[f * 2 + 1];
        const gx = x[ids[e] * 2] - x[ids[f] * 2], gy = x[ids[e] * 2 + 1] - x[ids[f] * 2 + 1];
        A += cot[e] * (gx * fx + gy * fy);
        B += cot[e] * (gy * fx - gx * fy);
      }
      const h = Math.hypot(A, B) || 1;
      const [c, z] = [A / h, B / h];
      for (let k = 0; k < 3; k++) {
        const [e, f] = [i + k, i + ((k + 1) % 3)];
        const fx = flat[e * 2] - flat[f * 2], fy = flat[e * 2 + 1] - flat[f * 2 + 1];
        const rx = c * fx - z * fy, ry = z * fx + c * fy;
        const [a, b, w] = [ids[e], ids[f], cot[e]];
        rhs[a * 2] += w * rx;
        rhs[a * 2 + 1] += w * ry;
        rhs[b * 2] -= w * rx;
        rhs[b * 2 + 1] -= w * ry;
        const gx = x[a * 2] - x[b * 2] - rx, gy = x[a * 2 + 1] - x[b * 2 + 1] - ry;
        energy += w * (gx * gx + gy * gy);
      }
    }
    if (energy > last * 0.999) break;
    last = energy;
    for (let axis = 0; axis < 2; axis++) {
      rhs[axis] += diag[0] * (1 - 1 / 1.0001) * x[axis];
      let rz = 0, r0 = 0;
      for (let i = 0; i < n; i++) {
        let sum = diag[i] * x[i * 2 + axis];
        for (let k = deg[i]; k < deg[i + 1]; k++) sum -= val[k] * x[col[k] * 2 + axis];
        r[i] = rhs[i * 2 + axis] - sum;
        d[i] = s[i] = r[i] / diag[i];
        rz += r[i] * s[i];
      }
      r0 = rz;
      for (let it = 0; it < steps && rz > r0 * 1e-6 && rz > 1e-24; it++) {
        let dq = 0;
        for (let i = 0; i < n; i++) {
          let sum = diag[i] * d[i];
          for (let k = deg[i]; k < deg[i + 1]; k++) sum -= val[k] * d[col[k]];
          q[i] = sum;
          dq += d[i] * sum;
        }
        const a = rz / dq;
        let rn = 0;
        for (let i = 0; i < n; i++) {
          x[i * 2 + axis] += a * d[i];
          r[i] -= a * q[i];
          s[i] = r[i] / diag[i];
          rn += r[i] * s[i];
        }
        const b = rn / rz;
        rz = rn;
        for (let i = 0; i < n; i++) d[i] = s[i] + b * d[i];
      }
    }
  }
  return x;
}

// Triângulos deitados um a um, sem deformar: 2 números por canto.
function flatten(p: Prep, tris: number[]): Float64Array {
  const out = new Float64Array(tris.length * 6);
  tris.forEach((t, i) => {
    const [a, b, c] = [0, 1, 2].map((k) => p.vert(t * 3 + k) * 3);
    const ux = p.pts[b] - p.pts[a], uy = p.pts[b + 1] - p.pts[a + 1], uz = p.pts[b + 2] - p.pts[a + 2];
    const vx = p.pts[c] - p.pts[a], vy = p.pts[c + 1] - p.pts[a + 1], vz = p.pts[c + 2] - p.pts[a + 2];
    const l = Math.hypot(ux, uy, uz) || 1;
    const x = (ux * vx + uy * vy + uz * vz) / l;
    out.set([0, 0, l, 0, x, (2 * p.area[t]) / l], i * 6);
  });
  return out;
}

// Desenrola triângulo por triângulo, cada um encostado no anterior: exato em cilindro, cone e caixa.
function unroll(l: Local, flat: Float64Array): Float64Array {
  const x = new Float64Array(l.n * 2);
  const known = new Uint8Array(l.n);
  const seen = new Uint8Array(l.tris.length);
  for (let s = 0; s < l.tris.length; s++) {
    if (seen[s]) continue;
    seen[s] = 1;
    for (let k = 0; k < 3; k++) {
      known[l.ids[s * 3 + k]] = 1;
      x.set([flat[(s * 3 + k) * 2], flat[(s * 3 + k) * 2 + 1]], l.ids[s * 3 + k] * 2);
    }
    const queue = [s];
    for (const t of queue)
      for (let e = t * 3; e < t * 3 + 3; e++) {
        const o = l.link[e];
        if (o < 0 || seen[(o / 3) | 0]) continue;
        const u = (o / 3) | 0;
        seen[u] = 1;
        queue.push(u);
        const [b, c] = [next(o), next(next(o))];
        const id = l.ids[c];
        if (known[id]) continue;
        // Encaixa a aresta comum e leva o terceiro canto junto.
        const [p0, p1] = [l.ids[o] * 2, l.ids[b] * 2];
        const ex = flat[b * 2] - flat[o * 2], ey = flat[b * 2 + 1] - flat[o * 2 + 1], fx = flat[c * 2] - flat[o * 2], fy = flat[c * 2 + 1] - flat[o * 2 + 1];
        const l2 = ex * ex + ey * ey || 1;
        const along = (fx * ex + fy * ey) / l2, side = (ex * fy - ey * fx) / l2;
        const gx = x[p1] - x[p0], gy = x[p1 + 1] - x[p0 + 1];
        x[id * 2] = x[p0] + gx * along - gy * side;
        x[id * 2 + 1] = x[p0 + 1] + gy * along + gx * side;
        known[id] = 1;
      }
  }
  return x;
}

function onPlane(p: Prep, l: Local): Float64Array | null {
  const n = new THREE.Vector3();
  for (const t of l.tris) n.addScaledVector(new THREE.Vector3().fromArray(p.normal, t * 3), p.area[t]);
  n.normalize();
  for (const t of l.tris) if (p.normal[t * 3] * n.x + p.normal[t * 3 + 1] * n.y + p.normal[t * 3 + 2] * n.z < 0.05) return null;
  const u = new THREE.Vector3(Math.abs(n.x) < 0.9 ? 1 : 0, Math.abs(n.x) < 0.9 ? 0 : 1, 0);
  u.addScaledVector(n, -u.dot(n)).normalize();
  const v = new THREE.Vector3().crossVectors(n, u);
  const x = new Float64Array(l.n * 2);
  l.tris.forEach((t, i) => {
    for (let k = 0; k < 3; k++) {
      const a = p.vert(t * 3 + k) * 3;
      const id = l.ids[i * 3 + k] * 2;
      x[id] = p.pts[a] * u.x + p.pts[a + 1] * u.y + p.pts[a + 2] * u.z;
      x[id + 1] = p.pts[a] * v.x + p.pts[a + 1] * v.y + p.pts[a + 2] * v.z;
    }
  });
  return x;
}

// Algum triângulo do pedaço cai em cima de outro ou virou do avesso?
function crosses(uv: Float64Array): boolean {
  const count = uv.length / 6;
  let edge = 0, size = 0;
  for (let i = 0; i < count; i++) {
    const o = i * 6;
    const det = (uv[o + 2] - uv[o]) * (uv[o + 5] - uv[o + 1]) - (uv[o + 4] - uv[o]) * (uv[o + 3] - uv[o + 1]);
    if (det <= 0) return true;
    size += Math.abs(det) / 2;
    edge += Math.max(Math.hypot(uv[o + 2] - uv[o], uv[o + 3] - uv[o + 1]), Math.hypot(uv[o + 4] - uv[o], uv[o + 5] - uv[o + 1]));
  }
  const cell = Math.max((edge / count) * 0.8, Math.sqrt(size) / 300, 1e-9);
  const eps = Math.sqrt(size) * 1e-4;
  const cells = new Map<number, number[]>();
  for (let i = 0; i < count; i++) {
    const o = i * 6;
    const x0 = Math.floor(Math.min(uv[o], uv[o + 2], uv[o + 4]) / cell), x1 = Math.floor(Math.max(uv[o], uv[o + 2], uv[o + 4]) / cell);
    const y0 = Math.floor(Math.min(uv[o + 1], uv[o + 3], uv[o + 5]) / cell), y1 = Math.floor(Math.max(uv[o + 1], uv[o + 3], uv[o + 5]) / cell);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const k = x * 67108864 + y;
        const near = cells.get(k);
        if (near) {
          for (const j of near) if (overlap(uv, o, j * 6, eps)) return true;
          near.push(i);
        } else cells.set(k, [i]);
      }
  }
  return false;
}

interface Island {
  tris: number[];
  // Lugar de cada canto, em metros.
  uv: Float64Array;
}

const spread = (l: Local, x: Float64Array) => {
  const out = new Float64Array(l.ids.length * 2);
  for (let i = 0; i < l.ids.length; i++) out.set([x[l.ids[i] * 2], x[l.ids[i] * 2 + 1]], i * 2);
  return out;
};

// Deita um pedaço no plano. Se não der sem dobrar, divide em pedaços menores.
function lay(p: Prep, tris: number[], degrees: number, seamed: boolean): Island[] {
  const l = openTube(p, tris) ?? (seamed ? null : localize(p, tris));
  if (l) {
    const flat = flatten(p, tris);
    const plane = seamed ? null : onPlane(p, l);
    const plain = tris.length > 1 && plane && tris.every((t) => p.normal[t * 3] * p.normal[tris[0] * 3] + p.normal[t * 3 + 1] * p.normal[tris[0] * 3 + 1] + p.normal[t * 3 + 2] * p.normal[tris[0] * 3 + 2] > 0.99999);
    if (plain) {
      const uv = spread(l, plane);
      if (!crosses(uv)) return [{ tris, uv }];
    } else {
      for (const make of seamed ? [() => unroll(l, flat), () => onPlane(p, l)] : [() => plane, () => unroll(l, flat)]) {
        const x = make();
        const uv = x && spread(l, relax(l, flat, x, seamed ? 80 : 12));
        if (uv && !crosses(uv)) return [{ tris, uv }];
      }
      if (plane) {
        const uv = spread(l, plane);
        if (degrees < 45 && !crosses(uv)) return [{ tris, uv }];
      }
    }
  }
  if (tris.length === 1 || degrees < 4) return tris.map((t) => ({ tris: [t], uv: flatten(p, [t]) }));
  const smaller = charts(p, tris, degrees);
  if (smaller.length === 1) return lay(p, tris, degrees * 0.6, false);
  return smaller.flatMap((c) => lay(p, c, degrees * 0.8, false));
}

// Contorno do pedaço: só as arestas sem vizinho dentro dele. É o que basta pra arrumar.
function outline(p: Prep, is: Island): Float64Array {
  const at = new Map<number, number>();
  is.tris.forEach((t, i) => at.set(t, i));
  const same = (a: number, b: number) => Math.abs(is.uv[a * 2] - is.uv[b * 2]) + Math.abs(is.uv[a * 2 + 1] - is.uv[b * 2 + 1]) < 1e-7;
  const side = (i: number) => (is.uv[i * 6 + 2] - is.uv[i * 6]) * (is.uv[i * 6 + 5] - is.uv[i * 6 + 1]) > (is.uv[i * 6 + 4] - is.uv[i * 6]) * (is.uv[i * 6 + 3] - is.uv[i * 6 + 1]);
  const out: number[] = [];
  is.tris.forEach((t, i) => {
    for (let k = 0; k < 3; k++) {
      const o = p.link[t * 3 + k];
      const j = o < 0 ? undefined : at.get((o / 3) | 0);
      const e = i * 3 + k;
      if (j !== undefined) {
        const f = j * 3 + (o % 3);
        // Frente e costas projetadas juntas se encontram na silhueta.
        if (same(e, next(f)) && same(next(e), f) && side(i) === side(j)) continue;
      }
      out.push(is.uv[e * 2], is.uv[e * 2 + 1], is.uv[next(e) * 2], is.uv[next(e) * 2 + 1]);
    }
  });
  return Float64Array.from(out);
}

interface Shape {
  // Trechos ocupados por linha da grade: [linha, início, fim, ...].
  runs: number[];
  w: number;
  h: number;
}

// Casas da grade que o contorno toca ou cerca, com a folga em volta.
function cellsOf(line: Float64Array, k: number, w: number, h: number, gap: number): Shape {
  const W = Math.ceil(w * k + gap * 2) + 1, H = Math.ceil(h * k + gap * 2) + 1;
  const grid = new Uint8Array(W * H);
  const cross: number[][] = Array.from({ length: H }, () => []);
  for (let i = 0; i < line.length; i += 4) {
    let ax = line[i] * k + gap, ay = line[i + 1] * k + gap, bx = line[i + 2] * k + gap, by = line[i + 3] * k + gap;
    if (ay > by) [ax, ay, bx, by] = [bx, by, ax, ay];
    const dx = by - ay > 1e-12 ? (bx - ax) / (by - ay) : 0;
    for (let r = Math.max(0, Math.floor(ay - gap)); r <= Math.min(H - 1, Math.floor(by + gap)); r++) {
      const lo = Math.min(by, Math.max(ay, r - gap)), hi = Math.min(by, Math.max(ay, r + 1 + gap));
      const [p, q] = by - ay > 1e-12 ? [ax + dx * (lo - ay), ax + dx * (hi - ay)] : [ax, bx];
      grid.fill(1, r * W + Math.max(0, Math.floor(Math.min(p, q) - gap)), r * W + Math.min(W - 1, Math.floor(Math.max(p, q) + gap)) + 1);
      if (r + 0.5 >= ay && r + 0.5 < by) cross[r].push(ax + dx * (r + 0.5 - ay));
    }
  }
  const runs: number[] = [];
  let [right, top] = [0, 0];
  for (let r = 0; r < H; r++) {
    const x = cross[r].sort((a, b) => a - b);
    for (let i = 0; i + 1 < x.length; i += 2) grid.fill(1, r * W + Math.floor(x[i]), r * W + Math.min(W - 1, Math.floor(x[i + 1])) + 1);
    for (let c = 0; c < W; c++) {
      if (!grid[r * W + c]) continue;
      const from = c;
      while (c < W && grid[r * W + c]) c++;
      runs.push(r, from, c);
      right = Math.max(right, c);
      top = r + 1;
    }
  }
  return { runs, w: right, h: top };
}

// Arruma os pedaços num quadrado: do maior pro menor, cada um no lugar livre mais baixo, no giro que cabe melhor.
// Os pequenos entram nos vãos dos grandes.
function pack(p: Prep, islands: Island[], margin: number): { side: number } {
  const boxes = islands.map((is) => {
    const line = outline(p, is);
    // Contorno como triângulos sem área, só pra achar o giro do menor retângulo.
    const ends = new Float64Array((line.length / 4) * 6);
    for (let i = 0; i < line.length / 4; i++) ends.set([line[i * 4], line[i * 4 + 1], line[i * 4 + 2], line[i * 4 + 3], line[i * 4], line[i * 4 + 1]], i * 6);
    const [c, s] = tightAngle(ends, Array.from({ length: line.length / 4 }, (_, i) => i));
    const spin = (u: Float64Array) => {
      for (let i = 0; i < u.length; i += 2) [u[i], u[i + 1]] = [u[i] * c + u[i + 1] * s, -u[i] * s + u[i + 1] * c];
    };
    spin(line);
    spin(is.uv);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < line.length; i += 2) {
      x0 = Math.min(x0, line[i]); x1 = Math.max(x1, line[i]);
      y0 = Math.min(y0, line[i + 1]); y1 = Math.max(y1, line[i + 1]);
    }
    for (const u of [line, is.uv]) for (let i = 0; i < u.length; i += 2) {
      u[i] -= x0;
      u[i + 1] -= y0;
    }
    return { is, line, w: x1 - x0, h: y1 - y0, turn: 0, x: 0, y: 0 };
  });
  type Box = (typeof boxes)[0];
  const order = [...boxes].sort((a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.w * b.h - a.w * a.h);
  let total = 0;
  for (const { is } of boxes) for (let i = 0, u = is.uv; i < u.length; i += 6) total += Math.abs((u[i + 2] - u[i]) * (u[i + 5] - u[i + 1]) - (u[i + 4] - u[i]) * (u[i + 3] - u[i + 1])) / 2;
  const G = boxes.length <= 80 ? 512 : boxes.length <= 400 ? 384 : 256;
  const words = G / 32;
  const gap = (margin * G) / 2;
  const turned = (b: Box, x: number, y: number, turn: number): [number, number] => (turn === 0 ? [x, y] : turn === 1 ? [b.h - y, x] : turn === 2 ? [b.w - x, b.h - y] : [y, b.w - x]);
  const lines = new Map<Box, Float64Array[]>();
  for (const b of boxes)
    lines.set(b, [0, 1, 2, 3].map((turn) => {
      const out = new Float64Array(b.line.length);
      for (let i = 0; i < out.length; i += 2) out.set(turned(b, b.line[i], b.line[i + 1], turn), i);
      return out;
    }));

  const attempt = (side: number): boolean => {
    const k = G / side;
    const occ = new Uint32Array(G * words);
    const busy = new Uint32Array(words), row = new Uint32Array(words);
    // Linha mais baixa que ainda tem vaga pra pedaço deste tamanho: os menores não procuram onde já não cabe.
    for (const b of order) {
      const tiny = b.w * k < 2 && b.h * k < 2;
      let best: { x: number; y: number; turn: number; shape: Shape; cost: number } | null = null;
      for (let turn = 0; turn < (tiny ? 1 : 4); turn++) {
        const [w, h] = turn % 2 ? [b.h, b.w] : [b.w, b.h];
        if (w * k > G || h * k > G) continue;
        const shape = cellsOf(lines.get(b)![turn], k, w, h, gap);
        if (shape.w > G || shape.h > G) continue;
        const { runs } = shape;
        for (let y = 0; y + shape.h <= G; y++) {
          if (best && y + shape.h * 0.5 >= best.cost) break;
          busy.fill(0);
          let open = true;
          for (let i = 0; i < runs.length && open; i += 3) {
            const from = (y + runs[i]) * words;
            const start = runs[i + 1], len = runs[i + 2] - start;
            // Posições x em que o trecho [x+start, x+start+len) bate em algo: a linha borrada pra esquerda.
            let any = 0;
            const [q, z] = [start >> 5, start & 31];
            for (let c = 0; c < words; c++) {
              const lo = c + q < words ? occ[from + c + q] : 0xffffffff, hi = c + q + 1 < words ? occ[from + c + q + 1] : 0xffffffff;
              row[c] = z ? (lo >>> z) | (hi << (32 - z)) : lo;
              any |= row[c];
            }
            if (any) {
              for (let done = 1; done < len; ) {
                const step = Math.min(done, len - done);
                const [sq, sz] = [step >> 5, step & 31];
                for (let c = 0; c < words; c++) {
                  const lo = c + sq < words ? row[c + sq] : 0xffffffff, hi = c + sq + 1 < words ? row[c + sq + 1] : 0xffffffff;
                  row[c] |= sz ? (lo >>> sz) | (hi << (32 - sz)) : lo;
                }
                done += step;
              }
              open = false;
              for (let c = 0; c < words; c++) {
                busy[c] |= row[c];
                if (busy[c] !== 0xffffffff) open = true;
              }
            }
          }
          if (!open) continue;
          let x = -1;
          for (let c = 0; c < words && x < 0; c++) if (busy[c] !== 0xffffffff) x = c * 32 + (31 - Math.clz32(~busy[c] & (busy[c] + 1)));
          if (x < 0 || x + shape.w > G) continue;
          best = { x, y, turn, shape, cost: y + shape.h * 0.5 };
          break;
        }
      }
      if (!best) return false;
      Object.assign(b, { x: best.x, y: best.y, turn: best.turn });
      const { runs } = best.shape;
      for (let i = 0; i < runs.length; i += 3) for (let c = best.x + runs[i + 1]; c < best.x + runs[i + 2]; c++) occ[(best.y + runs[i]) * words + (c >> 5)] |= 1 << (c & 31);
    }
    return true;
  };

  const from = Math.sqrt(total) || 1e-9;
  let lo = from * 1.04, hi = from * 1.25;
  while (!attempt(hi)) {
    lo = hi;
    hi *= 1.18;
    if (hi > from * 1e3) throw new Error("A peça tem pedaços soltos demais pra caber numa imagem. Simplifique a malha antes.");
  }
  let kept = boxes.map(({ x, y, turn }) => ({ x, y, turn }));
  for (let i = 0; i < 5; i++) {
    const mid = (lo + hi) / 2;
    if (attempt(mid)) {
      hi = mid;
      kept = boxes.map(({ x, y, turn }) => ({ x, y, turn }));
    } else lo = mid;
  }
  boxes.forEach((b, i) => {
    Object.assign(b, kept[i]);
    for (let j = 0; j < b.is.uv.length; j += 2) {
      const [x, y] = turned(b, b.is.uv[j], b.is.uv[j + 1], b.turn);
      b.is.uv[j] = (b.x + gap) / G + x / hi;
      b.is.uv[j + 1] = (b.y + gap) / G + y / hi;
    }
  });
  return { side: hi };
}

// Projeções simples. Devolve os pedaços em metros; cada pedaço é um lado (caixa), a volta ou uma tampa (cilindro).
function project(p: Prep, recipe: UvRecipe): Island[] {
  const box = new THREE.Box3();
  for (let c = 0; c < p.count * 3; c++) box.expandByPoint(new THREE.Vector3().fromArray(p.pts, p.vert(c) * 3));
  const mid = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const groups = new Map<string, Island>();
  const put = (name: string, t: number, uv: number[]) => {
    const g = groups.get(name) ?? groups.set(name, { tris: [], uv: [] as unknown as Float64Array }).get(name)!;
    g.tris.push(t);
    (g.uv as unknown as number[]).push(...uv);
  };
  const at = (t: number, k: number) => new THREE.Vector3().fromArray(p.pts, p.vert(t * 3 + k) * 3).sub(mid);
  // Vista de cada lado, sem espelhar: a imagem se lê certa olhando de fora.
  const sideUV = (v: THREE.Vector3, a: number, sign: number): number[] => (a === 0 ? [-v.z * sign, v.y] : a === 1 ? [v.x, -v.z * sign] : [v.x * sign, v.y]);
  const axis = recipe.axis ? "xyz".indexOf(recipe.axis) : -1;
  const main = (t: number) => {
    const n = [0, 1, 2].map((k) => p.normal[t * 3 + k]);
    const a = [0, 1, 2].reduce((best, k) => (Math.abs(n[k]) > Math.abs(n[best]) + 1e-6 ? k : best), 0);
    return [a, n[a] < 0 ? -1 : 1];
  };
  if (recipe.method === "box") {
    // Lados do mesmo rumo mas separados na peça viram pedaços diferentes.
    const part = new Int32Array(p.count).fill(-1);
    let parts = 0;
    for (let s = 0; s < p.count; s++) {
      if (!p.area[s] || part[s] >= 0) continue;
      const [a, sign] = main(s);
      const list = [s];
      part[s] = parts;
      for (const t of recipe.layout === "pack" ? list : [])
        for (let e = t * 3; e < t * 3 + 3; e++) {
          const o = p.link[e] < 0 ? -1 : (p.link[e] / 3) | 0;
          if (o < 0 || part[o] >= 0) continue;
          const [b, z] = main(o);
          if (b !== a || z !== sign) continue;
          part[o] = parts;
          list.push(o);
        }
      const name = recipe.layout === "pack" ? String(parts) : `${a}${sign}`;
      for (const t of list) put(name, t, [0, 1, 2].flatMap((k) => sideUV(at(t, k), a, sign)));
      parts++;
    }
  } else if (recipe.method === "plane") {
    // Sem eixo, olha pelo lado mais fino da peça.
    const a = axis >= 0 ? axis : [2, 1, 0].reduce((best, k) => (size.getComponent(k) < size.getComponent(best) - 1e-6 ? k : best), 2);
    for (let t = 0; t < p.count; t++) if (p.area[t]) put("plano", t, [0, 1, 2].flatMap((k) => sideUV(at(t, k), a, 1)));
  } else {
    const a = axis >= 0 ? axis : recipe.method === "sphere" ? 1 : [1, 0, 2].reduce((best, k) => {
      // O eixo do cilindro é o que deixa a seção mais redonda.
      const round = (q: number) => {
        const [m, n] = [size.getComponent((q + 1) % 3), size.getComponent((q + 2) % 3)];
        return Math.min(m, n) / Math.max(m, n, 1e-9);
      };
      return round(k) > round(best) + 0.02 ? k : best;
    }, 1);
    const [b, c] = [(a + 1) % 3, (a + 2) % 3];
    let radius = 0;
    for (let i = 0; i < p.count * 3; i++) {
      const v = new THREE.Vector3().fromArray(p.pts, p.vert(i) * 3).sub(mid);
      radius = Math.max(radius, recipe.method === "sphere" ? v.length() : Math.hypot(v.getComponent(b), v.getComponent(c)));
    }
    for (let t = 0; t < p.count; t++) {
      if (!p.area[t]) continue;
      const v = [0, 1, 2].map((k) => at(t, k));
      const up = p.normal[t * 3 + a];
      if (recipe.method === "cylinder" && Math.abs(up) > 0.8) {
        put(up > 0 ? "tampa" : "fundo", t, v.flatMap((q) => sideUV(q, a, up > 0 ? 1 : -1)));
        continue;
      }
      const flatR = v.map((q) => Math.hypot(q.getComponent(b), q.getComponent(c)));
      // Ângulo em volta do eixo, com a emenda atrás; quem está em cima do eixo pega o ângulo dos outros cantos.
      const turn = v.map((q, k) => (flatR[k] < radius * 1e-5 ? NaN : a === 1 ? Math.atan2(q.x, q.z) : a === 0 ? Math.atan2(-q.z, q.y) : Math.atan2(q.x, q.y)));
      const known = turn.filter((x) => !Number.isNaN(x));
      const lead = Math.max(...known);
      // Triângulo em cima da emenda fica todo do mesmo lado dela.
      const same = known.map((x) => (lead - x > Math.PI ? x + Math.PI * 2 : x));
      const mean = same.reduce((s, x) => s + x, 0) / same.length;
      const back = mean > Math.PI + 1e-9 ? Math.PI * 2 : 0;
      put("volta", t, v.flatMap((q, k) => {
        const x = Number.isNaN(turn[k]) ? mean : lead - turn[k] > Math.PI ? turn[k] + Math.PI * 2 : turn[k];
        const h = q.getComponent(a);
        return [(x - back) * radius, recipe.method === "sphere" ? Math.asin(Math.min(1, Math.max(-1, h / (q.length() || 1)))) * radius : h];
      }));
    }
  }
  return [...groups.values()].map((g) => ({ tris: g.tris, uv: Float64Array.from(g.uv) }));
}

// Cada pedaço ocupa a imagem inteira.
function fill(islands: Island[]) {
  for (const is of islands) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < is.uv.length; i += 2) {
      x0 = Math.min(x0, is.uv[i]); x1 = Math.max(x1, is.uv[i]);
      y0 = Math.min(y0, is.uv[i + 1]); y1 = Math.max(y1, is.uv[i + 1]);
    }
    const [w, h] = [x1 - x0 || 1, y1 - y0 || 1];
    for (let i = 0; i < is.uv.length; i += 2) {
      is.uv[i] = (is.uv[i] - x0) / w;
      is.uv[i + 1] = (is.uv[i + 1] - y0) / h;
    }
  }
}

// Abre a peça e devolve a mesma malha (mesma ordem de triângulos) com o lugar novo na imagem.
export function unwrapGeometry(geo: THREE.BufferGeometry, scale: THREE.Vector3, recipe: UvRecipe): { geometry: THREE.BufferGeometry; metres: number; islands: number } {
  const { uv, ...rest } = unwrapCorners(geo, scale, recipe);
  return { geometry: withCorners(geo, uv), ...rest };
}

// O lugar na imagem de cada canto de triângulo: dois números por canto.
export function unwrapCorners(geo: THREE.BufferGeometry, scale: THREE.Vector3, recipe: UvRecipe): { uv: Float32Array; metres: number; islands: number } {
  const p = prepare(geo, scale, recipe.seams);
  if (!p.total) throw new Error("A peça não tem nenhuma face com área");
  let islands: Island[];
  if (recipe.method === "auto") {
    const all = Array.from({ length: p.count }, (_, t) => t).filter((t) => p.area[t] > 0);
    const degrees = recipe.angle ?? 60;
    islands = charts(p, all, degrees).flatMap((c) => lay(p, c, degrees * 0.8, false));
  } else if (recipe.method === "seams") islands = connected(p).flatMap((c) => lay(p, c, recipe.angle ?? 60, true));
  else islands = project(p, recipe);
  let metres: number;
  if (recipe.layout === "fit") {
    fill(islands);
    metres = 0;
  } else metres = pack(p, islands, recipe.margin ?? defaultMargin).side;

  const uv = new Float32Array(p.count * 6).fill(NaN);
  for (const is of islands) is.tris.forEach((t, i) => uv.set(is.uv.subarray(i * 6, i * 6 + 6), t * 6));
  // Triângulo sem área copia o lugar de um canto vizinho.
  const byWeld = new Map<number, [number, number]>();
  for (let c = 0; c < p.count * 3; c++) if (!Number.isNaN(uv[c * 2])) byWeld.set(p.weld[p.vert(c)], [uv[c * 2], uv[c * 2 + 1]]);
  for (let c = 0; c < p.count * 3; c++) if (Number.isNaN(uv[c * 2])) uv.set(byWeld.get(p.weld[p.vert(c)]) ?? [0, 0], c * 2);
  if (!metres) {
    let flat = 0;
    for (let t = 0; t < p.count; t++) flat += Math.abs((uv[t * 6 + 2] - uv[t * 6]) * (uv[t * 6 + 5] - uv[t * 6 + 1]) - (uv[t * 6 + 4] - uv[t * 6]) * (uv[t * 6 + 3] - uv[t * 6 + 1])) / 2;
    metres = Math.sqrt(p.total / (flat || 1));
  }
  return { uv, metres, islands: islands.length };
}

// A mesma malha com um lugar na imagem por canto. Os pontos originais ficam na mesma ordem e os repetidos nas emendas vão pro fim:
// a numeração do modo de edição não muda.
export function withCorners(src: THREE.BufferGeometry, uv: Float32Array): THREE.BufferGeometry {
  const pos = src.getAttribute("position");
  if (!src.getAttribute("normal")) src.computeVertexNormals();
  const corners = uv.length / 2;
  const from = Array.from({ length: pos.count }, (_, i) => i);
  const put: number[] = new Array(pos.count * 2).fill(0);
  const first = new Uint8Array(pos.count);
  const copies = new Map<string, number>();
  const index = new Uint32Array(corners);
  for (let c = 0; c < corners; c++) {
    const v = src.index ? src.index.getX(c) : c;
    const [x, y] = [uv[c * 2], uv[c * 2 + 1]];
    let at = v;
    if (!first[v]) {
      first[v] = 1;
      put[v * 2] = x;
      put[v * 2 + 1] = y;
    } else if (Math.abs(put[v * 2] - x) + Math.abs(put[v * 2 + 1] - y) > 1e-6) {
      const k = `${v},${Math.round(x * 1e6)},${Math.round(y * 1e6)}`;
      const hit = copies.get(k);
      if (hit === undefined) {
        at = from.length;
        copies.set(k, at);
        from.push(v);
        put.push(x, y);
      } else at = hit;
    }
    index[c] = at;
  }
  const out = new THREE.BufferGeometry();
  for (const name of ["position", "normal"]) {
    const a = src.getAttribute(name);
    const data = new Float32Array(from.length * 3);
    from.forEach((v, i) => data.set([a.getX(v), a.getY(v), a.getZ(v)], i * 3));
    out.setAttribute(name, new THREE.BufferAttribute(data, 3));
  }
  out.setAttribute("uv", new THREE.Float32BufferAttribute(put, 2));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

export interface UvReport {
  islands: number;
  // Parte do quadrado da imagem coberta, e parte da peça que divide o lugar com outra face (0 a 1).
  used: number;
  shared: number;
  // Passa do quadrado: a imagem se repete.
  tiled: boolean;
  // Quanto a imagem estica: 1 = nada. Média e o pior caso (95% da área está abaixo dele).
  stretch: number;
  worst: number;
  // Lados da imagem por metro, na média e nos 5% mais pobres e mais ricos.
  density: number;
  low: number;
  high: number;
  mirrored: number;
}

export function measureUV(geo: THREE.BufferGeometry, scale: THREE.Vector3): UvReport | null {
  const uv = geo.getAttribute("uv");
  if (!uv) return null;
  const p = prepare(geo, scale);
  const parent = new Map<string, string>();
  const root = (k: string) => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    while (parent.get(k) !== r) {
      const up = parent.get(k)!;
      parent.set(k, r);
      k = up;
    }
    return r;
  };
  const N = 1024;
  const cover = new Uint8Array(N * N);
  const values: { area: number; stretch: number; density: number }[] = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, flat = 0, back = 0;
  const uvAt = (c: number) => [uv.getX(p.vert(c)), uv.getY(p.vert(c))];
  for (let t = 0; t < p.count; t++) {
    if (!p.area[t]) continue;
    const q = [0, 1, 2].map((k) => uvAt(t * 3 + k));
    const names = q.map(([x, y], k) => `${p.weld[p.vert(t * 3 + k)]}|${Math.round(x * 2e4)},${Math.round(y * 2e4)}`);
    for (const n of names) if (!parent.has(n)) parent.set(n, n);
    parent.set(root(names[1]), root(names[0]));
    parent.set(root(names[2]), root(names[0]));
    for (const [x, y] of q) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    // Deforma o triângulo real no da imagem: os dois esticões principais.
    const [a, b, c] = [0, 1, 2].map((k) => p.vert(t * 3 + k) * 3);
    const ux = p.pts[b] - p.pts[a], uy = p.pts[b + 1] - p.pts[a + 1], uz = p.pts[b + 2] - p.pts[a + 2];
    const vx = p.pts[c] - p.pts[a], vy = p.pts[c + 1] - p.pts[a + 1], vz = p.pts[c + 2] - p.pts[a + 2];
    const l = Math.hypot(ux, uy, uz), h = (2 * p.area[t]) / l, w = (ux * vx + uy * vy + uz * vz) / l;
    const jx = (q[1][0] - q[0][0]) / l, jy = (q[1][1] - q[0][1]) / l;
    const kx = (q[2][0] - q[0][0] - jx * w) / h, ky = (q[2][1] - q[0][1] - jy * w) / h;
    const det = jx * ky - jy * kx, sum = jx * jx + jy * jy + kx * kx + ky * ky;
    const root2 = Math.sqrt(Math.max(0, sum * sum - 4 * det * det));
    const [big, small] = [Math.sqrt((sum + root2) / 2), Math.sqrt(Math.max(0, (sum - root2) / 2))];
    flat += Math.abs(det) * p.area[t];
    if (det < 0) back += p.area[t];
    values.push({ area: p.area[t], stretch: small > 1e-9 ? big / small : 100, density: Math.sqrt(Math.abs(det)) });
  }
  const tiled = x0 < -0.001 || y0 < -0.001 || x1 > 1.001 || y1 > 1.001;
  let shared = 0;
  if (!tiled) {
    const each = (visit: (i: number, t: number) => void) => {
      for (let t = 0; t < p.count; t++) {
        if (!p.area[t]) continue;
        const q = [0, 1, 2].map((k) => uvAt(t * 3 + k).map((n) => n * N - 0.5));
        const det = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (q[1][1] - q[0][1]);
        if (Math.abs(det) < 1e-9) continue;
        for (let y = Math.max(0, Math.ceil(Math.min(q[0][1], q[1][1], q[2][1]))); y <= Math.min(N - 1, Math.max(q[0][1], q[1][1], q[2][1])); y++)
          for (let x = Math.max(0, Math.ceil(Math.min(q[0][0], q[1][0], q[2][0]))); x <= Math.min(N - 1, Math.max(q[0][0], q[1][0], q[2][0])); x++) {
            const w1 = ((x - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (y - q[0][1])) / det;
            const w2 = ((q[1][0] - q[0][0]) * (y - q[0][1]) - (x - q[0][0]) * (q[1][1] - q[0][1])) / det;
            // Só o miolo: pixel em cima da aresta comum não é sobreposição.
            if (w1 > 1e-4 && w2 > 1e-4 && w1 + w2 < 1 - 1e-4) visit(y * N + x, t);
          }
      }
    };
    each((i) => (cover[i] = Math.min(255, cover[i] + 1)));
    let twice = 0, all = 0;
    each((i) => {
      all++;
      if (cover[i] > 1) twice++;
    });
    shared = all ? twice / all : 0;
  }
  const used = cover.reduce((s, c) => s + (c ? 1 : 0), 0) / (N * N);
  const quantile = (key: "stretch" | "density", f: number) => {
    const sorted = [...values].sort((a, b) => a[key] - b[key]);
    let sum = 0;
    for (const v of sorted) if ((sum += v.area) >= p.total * f) return v[key];
    return sorted.at(-1)?.[key] ?? 0;
  };
  return {
    islands: [...parent.keys()].filter((k) => parent.get(k) === k).length,
    used,
    shared,
    tiled,
    stretch: values.reduce((s, v) => s + v.stretch * v.area, 0) / (p.total || 1),
    worst: quantile("stretch", 0.95),
    density: Math.sqrt(flat / (p.total || 1)),
    low: quantile("density", 0.05),
    high: quantile("density", 0.95),
    mirrored: back / (p.total || 1),
  };
}
