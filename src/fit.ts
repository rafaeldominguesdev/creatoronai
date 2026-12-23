// Conta de encaixe entre duas malhas paradas: se uma entra na outra, quanto, onde e pra que lado sai.
// Só números aqui: quem é quem na cena e o que é de propósito fica em fit-scene.ts.
import * as THREE from "three";
import { Bvh } from "./bvh.js";

export type V3 = [number, number, number];

interface Welded {
  pos: Float32Array;
  tris: Uint32Array;
  closed: boolean;
}

// Junta os pontos no mesmo lugar (a malha repete vértice em toda quina) e diz se a malha é fechada.
export function weld(pos: ArrayLike<number>, index: ArrayLike<number> | null): Welded {
  const count = pos.length / 3;
  let size = 1e-9;
  const lo = [Infinity, Infinity, Infinity];
  for (let c = 0; c < 3; c++) {
    let hi = -Infinity;
    for (let i = c; i < pos.length; i += 3) {
      if (pos[i] < lo[c]) lo[c] = pos[i];
      if (pos[i] > hi) hi = pos[i];
    }
    size = Math.max(size, hi - lo[c]);
  }
  const unit = size * 2e-6;
  let slots = 16;
  while (slots < count * 2) slots *= 2;
  const table = new Int32Array(slots).fill(-1);
  const out = new Float32Array(count * 3);
  const cell = new Int32Array(count * 3);
  const to = new Uint32Array(count);
  let used = 0;
  for (let i = 0; i < count; i++) {
    const x = Math.round((pos[i * 3] - lo[0]) / unit), y = Math.round((pos[i * 3 + 1] - lo[1]) / unit), z = Math.round((pos[i * 3 + 2] - lo[2]) / unit);
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (slots - 1);
    for (;;) {
      const k = table[h];
      if (k < 0) {
        table[h] = used;
        cell.set([x, y, z], used * 3);
        out[used * 3] = pos[i * 3];
        out[used * 3 + 1] = pos[i * 3 + 1];
        out[used * 3 + 2] = pos[i * 3 + 2];
        to[i] = used++;
        break;
      }
      if (cell[k * 3] === x && cell[k * 3 + 1] === y && cell[k * 3 + 2] === z) {
        to[i] = k;
        break;
      }
      h = (h + 1) & (slots - 1);
    }
  }
  const n = index ? index.length : count;
  const tris = new Uint32Array(n);
  let t = 0;
  for (let i = 0; i + 2 < n; i += 3) {
    const a = to[index ? index[i] : i], b = to[index ? index[i + 1] : i + 1], c = to[index ? index[i + 2] : i + 2];
    if (a === b || b === c || a === c) continue;
    tris[t++] = a;
    tris[t++] = b;
    tris[t++] = c;
  }
  const cut = tris.slice(0, t);
  return { pos: out.slice(0, used * 3), tris: cut, closed: isClosed(cut, used) };
}

// Fechada: cada aresta é usada o mesmo tanto de vezes nos dois sentidos.
function isClosed(tris: Uint32Array, count: number): boolean {
  if (!tris.length) return false;
  const one = new Float64Array(tris.length);
  const two = new Float64Array(tris.length);
  for (let i = 0; i < tris.length; i += 3)
    for (let e = 0; e < 3; e++) {
      const a = tris[i + e], b = tris[i + ((e + 1) % 3)];
      one[i + e] = a * count + b;
      two[i + e] = b * count + a;
    }
  one.sort();
  two.sort();
  for (let i = 0; i < one.length; i++) if (one[i] !== two[i]) return false;
  return true;
}

const known = new WeakMap<THREE.BufferGeometry, Welded>();
export function weldGeometry(geo: THREE.BufferGeometry): Welded {
  let hit = known.get(geo);
  if (!hit) known.set(geo, (hit = weld(geo.getAttribute("position").array, geo.index?.array ?? null)));
  return hit;
}

const RAY: V3 = [0.7311, 0.5127, 0.4501];
const RAY2: V3 = [-0.3907, 0.6143, -0.6857];

export class Body {
  readonly lo: V3 = [Infinity, Infinity, Infinity];
  readonly hi: V3 = [-Infinity, -Infinity, -Infinity];
  private tree: Bvh | null = null;
  private dots: Float32Array | null = null;
  // axes: lados da própria peça no mundo, pra medir a grossura mesmo girada.
  constructor(readonly pos: Float32Array, readonly tris: Uint32Array, readonly closed: boolean, readonly axes: V3[] = []) {
    this.measure();
  }
  // Os pontos andaram (pose): mede de novo sem refazer a árvore.
  moved() {
    this.measure();
    this.tree?.refitAll();
    this.dots = null;
  }
  private measure() {
    for (let c = 0; c < 3; c++) {
      let [a, b] = [Infinity, -Infinity];
      for (let i = c; i < this.pos.length; i += 3) {
        const v = this.pos[i];
        if (v < a) a = v;
        if (v > b) b = v;
      }
      this.lo[c] = a;
      this.hi[c] = b;
    }
  }
  get bvh() {
    return (this.tree ??= new Bvh(this.pos, this.tris));
  }
  inside(x: number, y: number, z: number): boolean {
    const { lo, hi } = this;
    if (!this.closed || x <= lo[0] || x >= hi[0] || y <= lo[1] || y >= hi[1] || z <= lo[2] || z >= hi[2]) return false;
    return this.bvh.turns(x, y, z, RAY) !== 0 && this.bvh.turns(x, y, z, RAY2) !== 0;
  }
  span(d: V3): [number, number] {
    let [a, b] = [Infinity, -Infinity];
    for (let i = 0; i < this.pos.length; i += 3) {
      const v = this.pos[i] * d[0] + this.pos[i + 1] * d[1] + this.pos[i + 2] * d[2];
      if (v < a) a = v;
      if (v > b) b = v;
    }
    return [a, b];
  }
  // Pontos espalhados por igual na superfície.
  get samples(): Float32Array {
    if (this.dots) return this.dots;
    const { pos, tris } = this;
    const n = tris.length / 3;
    const sum = new Float64Array(n + 1);
    for (let t = 0; t < n; t++) {
      const [a, b, c] = [tris[t * 3] * 3, tris[t * 3 + 1] * 3, tris[t * 3 + 2] * 3];
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      sum[t + 1] = sum[t] + Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    }
    const out = new Float32Array(SAMPLES * 3);
    let t = 0;
    for (let i = 0; i < SAMPLES; i++) {
      const goal = ((i + 0.5) / SAMPLES) * sum[n];
      while (t < n - 1 && sum[t + 1] < goal) t++;
      let [u, v] = [(i * 0.754877) % 1, (i * 0.56984) % 1];
      if (u + v > 1) [u, v] = [1 - u, 1 - v];
      for (let c = 0; c < 3; c++) out[i * 3 + c] = pos[tris[t * 3] * 3 + c] * (1 - u - v) + pos[tris[t * 3 + 1] * 3 + c] * u + pos[tris[t * 3 + 2] * 3 + c] * v;
    }
    return (this.dots = out);
  }
  get size() {
    return Math.hypot(this.hi[0] - this.lo[0], this.hi[1] - this.lo[1], this.hi[2] - this.lo[2]);
  }
}
const SAMPLES = 72;

export const boxesTouch = (a: Body, b: Body, gap = 0) =>
  a.lo[0] <= b.hi[0] + gap && a.hi[0] >= b.lo[0] - gap && a.lo[1] <= b.hi[1] + gap && a.hi[1] >= b.lo[1] - gap && a.lo[2] <= b.hi[2] + gap && a.hi[2] >= b.lo[2] - gap;

// Aresta p-q contra o triângulo: em que fração dela fura (ou -1).
function cut(P: ArrayLike<number>, p: number, q: number, T: ArrayLike<number>, a: number, b: number, c: number, sx: number, sy: number, sz: number): number {
  const dx = P[q] - P[p], dy = P[q + 1] - P[p + 1], dz = P[q + 2] - P[p + 2];
  const e1x = T[b] - T[a], e1y = T[b + 1] - T[a + 1], e1z = T[b + 2] - T[a + 2];
  const e2x = T[c] - T[a], e2y = T[c + 1] - T[a + 1], e2z = T[c + 2] - T[a + 2];
  const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-18) return -1;
  const ox = P[p] + sx - T[a], oy = P[p + 1] + sy - T[a + 1], oz = P[p + 2] + sz - T[a + 2];
  const u = (ox * px + oy * py + oz * pz) / det;
  if (u < 0 || u > 1) return -1;
  const qx = oy * e1z - oz * e1y, qy = oz * e1x - ox * e1z, qz = ox * e1y - oy * e1x;
  const v = (dx * qx + dy * qy + dz * qz) / det;
  if (v < 0 || u + v > 1) return -1;
  const k = (e2x * qx + e2y * qy + e2z * qz) / det;
  return k >= 0 && k <= 1 ? k : -1;
}

// Pontos onde a superfície de uma fura a da outra (a anda s). Com stop, para no primeiro.
function crossings(a: Body, b: Body, s: V3, limit: number): number[] {
  const out: number[] = [];
  const [A, B] = [a.pos, b.pos];
  b.bvh.pairs(a.bvh, s[0], s[1], s[2], (tb, ta) => {
    const i = [a.tris[ta * 3] * 3, a.tris[ta * 3 + 1] * 3, a.tris[ta * 3 + 2] * 3];
    const j = [b.tris[tb * 3] * 3, b.tris[tb * 3 + 1] * 3, b.tris[tb * 3 + 2] * 3];
    for (let e = 0; e < 3; e++) {
      const [p, q] = [i[e], i[(e + 1) % 3]];
      let k = cut(A, p, q, B, j[0], j[1], j[2], s[0], s[1], s[2]);
      if (k >= 0) for (let c = 0; c < 3; c++) out.push(A[p + c] + (A[q + c] - A[p + c]) * k + s[c]);
      const [m, n] = [j[e], j[(e + 1) % 3]];
      k = cut(B, m, n, A, i[0], i[1], i[2], -s[0], -s[1], -s[2]);
      if (k >= 0) for (let c = 0; c < 3; c++) out.push(B[m + c] + (B[n + c] - B[m + c]) * k);
    }
    return out.length >= limit * 3;
  });
  return out;
}

const MAX_POINTS = 6000;
const MAX_TESTS = 1200;

// Cantos do pedaço que as duas ocupam: onde as superfícies se furam e os vértices de uma dentro da outra.
export function shared(a: Body, b: Body): number[] | null {
  if (!boxesTouch(a, b)) return null;
  const pts = crossings(a, b, [0, 0, 0], MAX_POINTS);
  const crossed = pts.length > 0;
  for (const [m, o] of [[a, b], [b, a]]) {
    if (!o.closed) continue;
    const near: number[] = [];
    const { lo, hi } = o;
    for (let i = 0; i < m.pos.length; i += 3) if (m.pos[i] > lo[0] && m.pos[i] < hi[0] && m.pos[i + 1] > lo[1] && m.pos[i + 1] < hi[1] && m.pos[i + 2] > lo[2] && m.pos[i + 2] < hi[2]) near.push(i);
    // Sem furo nenhum, ou está toda dentro ou toda fora: um ponto basta.
    if (!crossed && (near.length * 3 < m.pos.length || !o.inside(m.pos[0], m.pos[1], m.pos[2]))) continue;
    const step = Math.max(1, near.length / MAX_TESTS);
    for (let k = 0; k < near.length; k += step) {
      const i = near[Math.floor(k)];
      if (!crossed || o.inside(m.pos[i], m.pos[i + 1], m.pos[i + 2])) pts.push(m.pos[i], m.pos[i + 1], m.pos[i + 2]);
    }
  }
  return pts.length >= 9 ? pts : null;
}

export function width(pts: ArrayLike<number>, d: V3): number {
  let [a, b] = [Infinity, -Infinity];
  for (let i = 0; i < pts.length; i += 3) {
    const v = pts[i] * d[0] + pts[i + 1] * d[1] + pts[i + 2] * d[2];
    if (v < a) a = v;
    if (v > b) b = v;
  }
  return b - a;
}

const WORLD: V3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v: V3): V3 => {
  const l = Math.hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

// Lados pra onde vale tentar tirar: os do mundo, os das duas peças e o que liga os meios.
function directions(a: Body, b: Body, pts: number[]): V3[] {
  const list: V3[] = [...WORLD];
  const add = (v: V3) => {
    const u = unit(v);
    if (Math.hypot(...v) > 1e-9 && list.every((o) => Math.abs(dot(o, u)) < 0.9998)) list.push(u);
  };
  [...a.axes, ...b.axes].forEach(add);
  const mid = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) mid[i % 3] += pts[i] / (pts.length / 3);
  for (const m of [a, b]) add([(m.lo[0] + m.hi[0]) / 2 - mid[0], (m.lo[1] + m.hi[1]) / 2 - mid[1], (m.lo[2] + m.hi[2]) / 2 - mid[2]]);
  add([a.lo[0] + a.hi[0] - b.lo[0] - b.hi[0], a.lo[1] + a.hi[1] - b.lo[1] - b.hi[1], a.lo[2] + a.hi[2] - b.lo[2] - b.hi[2]]);
  // Pra onde as faces atravessadas olham.
  for (const m of [a, b]) {
    const n: V3 = [0, 0, 0];
    for (let i = 0; i < pts.length; i += 3 * Math.max(1, Math.floor(pts.length / 60))) {
      const hit = m.bvh.nearest([pts[i], pts[i + 1], pts[i + 2]]);
      if (!hit) continue;
      const f = faceNormal(m, hit.tri);
      for (let c = 0; c < 3; c++) n[c] += f[c];
    }
    add(n);
  }
  return list;
}

export function faceNormal(m: Body, t: number): V3 {
  const [a, b, c] = [m.tris[t * 3] * 3, m.tris[t * 3 + 1] * 3, m.tris[t * 3 + 2] * 3];
  const p = m.pos;
  const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
  const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
  return unit([uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]);
}

// Depois de andar s, ainda se atravessam? Folga: encostar não conta.
export function clear(a: Body, b: Body, s: V3): boolean {
  if (crossings(a, b, s, 1).length) return false;
  const [p, q] = [a.pos, b.pos];
  return !b.inside(p[0] + s[0], p[1] + s[1], p[2] + s[2]) && !a.inside(q[0] - s[0], q[1] - s[1], q[2] - s[2]);
}

export interface Exit {
  dir: V3;
  far: number;
  // Quanto entrou: o menor caminho pra sair, ou a grossura do pedaço comum quando atravessa de lado a lado.
  depth: number;
  through: boolean;
  // Lado mais fino do pedaço comum: barato, serve pra escolher o pior instante de uma animação.
  thin: number;
}

const EASE = 2e-4;

// Menor caminho testado pra "a" sair de "b". Com over, desiste se o pedaço comum for mais fino que isso.
export function exit(a: Body, b: Body, pts: number[]): Exit;
export function exit(a: Body, b: Body, pts: number[], over: number): Exit | null;
export function exit(a: Body, b: Body, pts: number[], over = -1): Exit | null {
  const dirs = directions(a, b, pts).map((d) => ({ d, w: width(pts, d) }));
  const thin = Math.min(...dirs.map((x) => x.w));
  if (thin <= over) return null;
  // Folha sem espessura (plano, pano) não tem lado de dentro: vale quanto a peça passou pro lado menor dela.
  const sheet = a.closed && b.closed ? Infinity : a.closed ? passed(a, b) : b.closed ? passed(b, a) : Math.min(passed(a, b), passed(b, a));
  // Quase o mesmo tanto: prefere andar reto num eixo do mundo, que é mais fácil de pedir.
  const tries = dirs.map((x, i) => ({ ...x, cost: x.w * (i < 3 ? 1 : 1.03) })).sort((x, y) => x.cost - y.cost);
  for (const { d, w } of tries.slice(0, 6)) {
    if (w > thin * 6 + 0.01) break;
    for (const s of [1, -1]) {
      const far = w + EASE;
      if (clear(a, b, [d[0] * far * s, d[1] * far * s, d[2] * far * s])) return { dir: [d[0] * s, d[1] * s, d[2] * s], far: w, depth: Math.min(w, sheet), through: false, thin };
    }
  }
  let best: { dir: V3; far: number } | null = null;
  for (const { d } of tries) {
    const [a0, a1] = a.span(d);
    const [b0, b1] = b.span(d);
    for (const [s, far] of [[1, b1 - a0], [-1, a1 - b0]]) if (far > 0 && (!best || far < best.far * 0.97)) best = { dir: [d[0] * s, d[1] * s, d[2] * s], far };
  }
  return { ...best!, depth: sheet < Infinity ? sheet : Math.min(thin, thickness(a, b, pts)), through: true, thin };
}

// Quanto "a" passou pro outro lado da folha "b": o menor dos dois lados.
function passed(a: Body, b: Body): number {
  const step = Math.max(1, Math.floor(a.pos.length / 3 / 300)) * 3;
  const side = [0, 0];
  for (let i = 0; i < a.pos.length; i += step) {
    const p: V3 = [a.pos[i], a.pos[i + 1], a.pos[i + 2]];
    const hit = b.bvh.nearest(p);
    if (!hit) continue;
    const n = faceNormal(b, hit.tri);
    const h = (p[0] - hit.point[0]) * n[0] + (p[1] - hit.point[1]) * n[1] + (p[2] - hit.point[2]) * n[2];
    // Perto da borda da folha a distância é de lado, não de frente.
    if (Math.abs(h) < hit.distance * 0.7) continue;
    side[h > 0 ? 0 : 1] = Math.max(side[h > 0 ? 0 : 1], Math.abs(h));
  }
  return Math.min(side[0], side[1]);
}

// Grossura do pedaço comum: a maior bola que cabe nas duas, procurada entre pares de cantos dele.
function thickness(a: Body, b: Body, pts: number[]): number {
  const n = pts.length / 3;
  let best = 0;
  for (let k = 0; k < 60; k++) {
    const i = Math.floor(((k * 0.7548776662) % 1) * n) * 3;
    const j = Math.floor(((k * 0.5698402910 + 0.31) % 1) * n) * 3;
    const p: V3 = [(pts[i] + pts[j]) / 2, (pts[i + 1] + pts[j + 1]) / 2, (pts[i + 2] + pts[j + 2]) / 2];
    if ((a.closed && !a.inside(...p)) || (b.closed && !b.inside(...p))) continue;
    best = Math.max(best, 2 * Math.min(a.bvh.nearest(p)!.distance, b.bvh.nearest(p)!.distance));
  }
  return best || Infinity;
}

// Que parte da superfície de "a" está dentro de "b".
export function buried(a: Body, b: Body): number {
  if (!b.closed) return 0;
  const s = a.samples;
  let n = 0;
  for (let i = 0; i < s.length; i += 3) if (b.inside(s[i], s[i + 1], s[i + 2])) n++;
  return n / (s.length / 3);
}

export function center(pts: ArrayLike<number>): V3 {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pts.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], pts[i]);
    hi[i % 3] = Math.max(hi[i % 3], pts[i]);
  }
  return [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
}

// Menor distância entre duas malhas que não se tocam, e de onde pra onde.
export function gapTo(a: Body, b: Body, best = Infinity): { gap: number; from: V3; to: V3 } | null {
  let out: { gap: number; from: V3; to: V3 } | null = null;
  for (const [m, o, back] of [[a, b, false], [b, a, true]] as const) {
    const step = Math.max(1, Math.floor(m.pos.length / 3 / 400)) * 3;
    const test = (p: ArrayLike<number>, i: number) => {
      const q: V3 = [p[i], p[i + 1], p[i + 2]];
      const hit = o.bvh.nearest(q);
      if (!hit || hit.distance >= best) return;
      best = hit.distance;
      out = back ? { gap: best, from: hit.point, to: q } : { gap: best, from: q, to: hit.point };
    };
    for (let i = 0; i < m.pos.length; i += step) test(m.pos, i);
    for (let i = 0; i < m.samples.length; i += 3) test(m.samples, i);
  }
  return out;
}

// Área de "a" no mesmo plano de uma face de "b" virada pro mesmo lado: no jogo as duas piscam brigando pra aparecer.
export function samePlane(a: Body, b: Body, gap: number): { area: number; at: V3; normal: V3 } | null {
  let area = 0;
  const at: V3 = [0, 0, 0];
  const normal: V3 = [0, 0, 0];
  a.bvh.pairs(b.bvh, 0, 0, 0, (ta, tb) => {
    const n = faceNormal(a, ta);
    if (dot(n, faceNormal(b, tb)) < 0.9998) return;
    const [i, j] = [a.tris[ta * 3] * 3, b.tris[tb * 3] * 3];
    const h = (a.pos[i] - b.pos[j]) * n[0] + (a.pos[i + 1] - b.pos[j + 1]) * n[1] + (a.pos[i + 2] - b.pos[j + 2]) * n[2];
    if (Math.abs(h) > gap) return;
    const c = overlapArea(a, ta, b, tb, n);
    if (!c) return;
    area += c.area;
    for (let k = 0; k < 3; k++) {
      at[k] += c.at[k] * c.area;
      normal[k] += n[k] * c.area;
    }
  }, gap);
  return area > 0 ? { area, at: [at[0] / area, at[1] / area, at[2] / area], normal: unit(normal) } : null;
}

// Pedaço comum de dois triângulos deitados no mesmo plano.
function overlapArea(a: Body, ta: number, b: Body, tb: number, n: V3): { area: number; at: V3 } | null {
  const corner = (m: Body, t: number, k: number): V3 => {
    const i = m.tris[t * 3 + k] * 3;
    return [m.pos[i], m.pos[i + 1], m.pos[i + 2]];
  };
  let poly = [0, 1, 2].map((k) => corner(a, ta, k));
  for (let e = 0; e < 3 && poly.length > 2; e++) {
    const p = corner(b, tb, e);
    const q = corner(b, tb, (e + 1) % 3);
    const d: V3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const side: V3 = [n[1] * d[2] - n[2] * d[1], n[2] * d[0] - n[0] * d[2], n[0] * d[1] - n[1] * d[0]];
    const level = dot(side, p);
    const next: V3[] = [];
    poly.forEach((v, i) => {
      const w = poly[(i + 1) % poly.length];
      const [x, y] = [dot(side, v) - level, dot(side, w) - level];
      if (x >= 0) next.push(v);
      if (x >= 0 !== y >= 0) {
        const k = x / (x - y);
        next.push([v[0] + (w[0] - v[0]) * k, v[1] + (w[1] - v[1]) * k, v[2] + (w[2] - v[2]) * k]);
      }
    });
    poly = next;
  }
  if (poly.length < 3) return null;
  let area = 0;
  const at: V3 = [0, 0, 0];
  for (let i = 1; i + 1 < poly.length; i++) {
    const [p, q, r] = [poly[0], poly[i], poly[i + 1]];
    const [ux, uy, uz, vx, vy, vz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2], r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  for (const v of poly) for (let c = 0; c < 3; c++) at[c] += v[c] / poly.length;
  return area > 1e-10 ? { area, at } : null;
}
