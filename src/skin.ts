// Pele que dobra: calcula quanto cada vértice segue cada osso (até 4 ossos por vértice, somando 1).
// 1) cada vértice escolhe o osso mais perto, contando a grossura do membro e o lado de dentro da pele;
// 2) a divisa entre dois ossos é espalhada andando pela superfície, então o braço nunca puxa o tronco pelo ar.
import * as THREE from "three";

// Fica guardado na peça: o osso de cima do esqueleto e a maciez das dobras. Os pesos saem daqui a cada mudança.
export interface SkinRef {
  root: string;
  soft: number;
  // Pesos que vieram prontos num modelo de fora: o nome de cada osso, na ordem dos números da malha.
  bones?: string[];
}

export interface SkinPart {
  geo: THREE.BufferGeometry;
  // Leva a peça pro mesmo espaço das posições dos ossos.
  matrix: THREE.Matrix4;
}
export interface SkinBone {
  at: THREE.Vector3;
  parent: number;
  // Só estes podem puxar a pele.
  active: boolean;
}
export interface SkinWeights {
  index: Uint16Array;
  weight: Float32Array;
}

const cache = new Map<string, SkinWeights[]>();
const KEEP = 24;

function hash(data: ArrayLike<number>, seed: number): number {
  const f = data instanceof Float32Array ? new Uint32Array(data.buffer, data.byteOffset, data.length) : data;
  let h = seed;
  for (let i = 0; i < f.length; i++) h = Math.imul(h ^ f[i], 16777619);
  return h >>> 0;
}

export function skinWeights(parts: SkinPart[], bones: SkinBone[], soft: number): SkinWeights[] {
  const r = (n: number) => Math.round(n * 1e5);
  const key = [
    soft,
    ...bones.map((b) => `${b.at.toArray().map(r)},${b.parent},${b.active ? 1 : 0}`),
    ...parts.map((p) => {
      const pos = p.geo.getAttribute("position").array;
      const h = hash(pos, 2166136261);
      return `${pos.length}:${h}:${p.geo.index ? hash(p.geo.index.array, h) : 0}:${p.matrix.elements.map(r)}`;
    }),
  ].join("|");
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const out = compute(parts, bones, soft);
  cache.set(key, out);
  if (cache.size > KEEP) cache.delete(cache.keys().next().value!);
  return out;
}

// Junta os vértices no mesmo lugar, mesmo de peças diferentes: assim a emenda da roupa com a pele nunca abre.
function weld(parts: SkinPart[]) {
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  const world: Float64Array[] = parts.map(({ geo, matrix }) => {
    const p = geo.getAttribute("position");
    const out = new Float64Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(matrix).toArray(out, i * 3);
      box.expandByPoint(v);
    }
    return out;
  });
  const step = Math.max(box.getSize(v).length() * 2e-5, 1e-9);
  const ids = new Map<string, number>();
  const pos: number[] = [];
  const map = world.map((w) => {
    const m = new Uint32Array(w.length / 3);
    for (let i = 0; i < m.length; i++) {
      const k = `${Math.round(w[i * 3] / step)},${Math.round(w[i * 3 + 1] / step)},${Math.round(w[i * 3 + 2] / step)}`;
      let id = ids.get(k);
      if (id === undefined) {
        ids.set(k, (id = pos.length / 3));
        pos.push(w[i * 3], w[i * 3 + 1], w[i * 3 + 2]);
      }
      m[i] = id;
    }
    return m;
  });
  const tris: number[] = [];
  parts.forEach(({ geo, matrix }, k) => {
    const n = geo.index ? geo.index.count : map[k].length;
    const mirrored = matrix.determinant() < 0;
    for (let i = 0; i + 2 < n; i += 3) {
      const [a, b, c] = [0, 1, 2].map((o) => map[k][geo.index ? geo.index.getX(i + o) : i + o]);
      if (a !== b && b !== c && a !== c) mirrored ? tris.push(a, c, b) : tris.push(a, b, c);
    }
  });
  return { pos: Float64Array.from(pos), map, tris };
}

function closest(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, out: THREE.Vector3) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const len = dx * dx + dy * dy + dz * dz;
  const t = len < 1e-12 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy + (p.z - a.z) * dz) / len));
  return out.set(a.x + dx * t, a.y + dy * t, a.z + dz * t);
}

function compute(parts: SkinPart[], bones: SkinBone[], soft: number): SkinWeights[] {
  const { pos, map, tris } = weld(parts);
  const n = pos.length / 3;
  const active = bones.flatMap((b, i) => (b.active ? [i] : []));

  // Vizinhança com o peso de cada aresta (cotangente), área e normal de cada vértice.
  const area = new Float64Array(n);
  const normal = new Float64Array(n * 3);
  const edges = new Map<number, number>();
  const [A, B, C, e1, e2, N] = Array.from({ length: 6 }, () => new THREE.Vector3());
  for (let t = 0; t < tris.length; t += 3) {
    const f = [tris[t], tris[t + 1], tris[t + 2]];
    A.fromArray(pos, f[0] * 3);
    B.fromArray(pos, f[1] * 3);
    C.fromArray(pos, f[2] * 3);
    N.crossVectors(e1.subVectors(B, A), e2.subVectors(C, A));
    const twice = N.length();
    const P = [A, B, C];
    for (let k = 0; k < 3; k++) {
      area[f[k]] += twice / 6;
      normal[f[k] * 3] += N.x;
      normal[f[k] * 3 + 1] += N.y;
      normal[f[k] * 3 + 2] += N.z;
      const i = f[(k + 1) % 3], j = f[(k + 2) % 3];
      const cot = e1.subVectors(P[(k + 1) % 3], P[k]).dot(e2.subVectors(P[(k + 2) % 3], P[k])) / Math.max(twice, 1e-14);
      // Cotangente nunca negativa: os pesos ficam sempre entre 0 e 1.
      const w = Math.min(10, Math.max(0.05, cot)) / 2;
      const id = Math.min(i, j) * n + Math.max(i, j);
      edges.set(id, (edges.get(id) ?? 0) + w);
    }
  }
  const degree = new Uint32Array(n + 1);
  for (const id of edges.keys()) {
    degree[Math.floor(id / n) + 1]++;
    degree[(id % n) + 1]++;
  }
  for (let i = 0; i < n; i++) degree[i + 1] += degree[i];
  const fill = degree.slice();
  const near = new Uint32Array(edges.size * 2);
  const link = new Float64Array(edges.size * 2);
  for (const [id, w] of edges) {
    const a = Math.floor(id / n), b = id % n;
    near[fill[a]] = b;
    link[fill[a]++] = w;
    near[fill[b]] = a;
    link[fill[b]++] = w;
  }

  // Cada osso vale pelos trechos até os filhos; o da ponta (mão, cabeça) cresce até o meio da pele que é dele.
  const children = bones.map((_, i) => bones.flatMap((b, j) => (b.parent === i ? [j] : [])));
  const segments = bones.map((b, i) => {
    if (children[i].length) return children[i].map((c) => [b.at, bones[c].at] as [THREE.Vector3, THREE.Vector3]);
    const dir = b.parent >= 0 ? b.at.clone().sub(bones[b.parent].at).multiplyScalar(0.4) : new THREE.Vector3();
    return [[b.at, b.at.clone().add(dir)] as [THREE.Vector3, THREE.Vector3]];
  });
  const radius = new Float64Array(bones.length).fill(Infinity);
  const owner = new Int32Array(n);
  const second = new Int32Array(n);
  const share = new Float64Array(n);
  const dist = new Float64Array(n);
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const assign = () => {
    for (let i = 0; i < n; i++) {
      p.fromArray(pos, i * 3);
      N.fromArray(normal, i * 3).normalize();
      let best = Infinity;
      let next = Infinity;
      for (const b of active) {
        let mine = Infinity;
        let away = 0;
        for (const [from, to] of segments[b]) {
          closest(p, from, to, q);
          const d = p.distanceTo(q);
          // Osso do lado de fora da pele (o braço visto do tronco, a outra perna) quase nunca é o dono.
          const inside = d > 1e-9 ? q.subVectors(p, q).dot(N) / d : 1;
          const over = Number.isFinite(radius[b]) ? Math.max(0, d - radius[b]) * 2 : 0;
          const cost = (d + over) * (1 + 4 * Math.max(0, 0.2 - inside));
          if (cost < mine) {
            mine = cost;
            away = d;
          }
        }
        if (mine < best) {
          next = best;
          second[i] = owner[i];
          best = mine;
          owner[i] = b;
          dist[i] = away;
        } else if (mine < next) {
          next = mine;
          second[i] = b;
        }
      }
      // Bem em cima da junta os dois ossos dividem o vértice, metade pra cada.
      share[i] = Number.isFinite(next) ? 0.5 * Math.max(0, 1 - (next - best) / (0.5 * soft * Math.max(best, 1e-9))) : 0;
    }
  };
  for (let pass = 0; pass < 4; pass++) {
    assign();
    const lists: number[][] = bones.map(() => []);
    for (let i = 0; i < n; i++) lists[owner[i]].push(i);
    for (const b of active) {
      const mine = lists[b];
      if (mine.length < 3) continue;
      const ds = mine.map((i) => dist[i]).sort((x, y) => x - y);
      radius[b] = ds[Math.floor(ds.length * 0.7)];
      if (!children[b].length) {
        const mid = new THREE.Vector3();
        for (const i of mine) mid.add(p.fromArray(pos, i * 3));
        mid.divideScalar(mine.length);
        segments[b] = [[bones[b].at, bones[b].at.clone().lerp(mid, 1.4)]];
      }
    }
  }
  assign();
  const first = owner.slice();
  tidy(owner, degree, near, bones.length);
  for (let i = 0; i < n; i++) {
    const [a, b] = [owner[i], second[i]];
    const linked = a !== b && (bones[a].parent === b || bones[b].parent === a || bones[a].parent === bones[b].parent);
    if (first[i] !== a || !linked) share[i] = 0;
  }

  // Espalha a divisa pela superfície: resolve (área/s²)(w - dono) = difusão, um osso por vez.
  const known = active.map((b) => radius[b]).filter(Number.isFinite).sort((x, y) => x - y);
  const usual = known[Math.floor(known.length / 2)] ?? 0.05;
  const pin = new Float64Array(n);
  const diag = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r = Number.isFinite(radius[owner[i]]) ? radius[owner[i]] : usual;
    const s = Math.max(1e-6, 0.7 * soft * Math.min(r, usual * 1.6));
    pin[i] = Math.max(area[i], 1e-14) / (s * s);
    diag[i] = pin[i];
    for (let k = degree[i]; k < degree[i + 1]; k++) diag[i] += link[k];
  }
  const top = new Int32Array(n * 4).fill(-1);
  const topW = new Float64Array(n * 4);
  for (const b of active) {
    const start = Float64Array.from(owner, (o, i) => (o === b ? 1 - share[i] : second[i] === b ? share[i] : 0));
    if (!start.some((v) => v > 0)) continue;
    const w = spread(start, pin, diag, degree, near, link);
    for (let i = 0; i < n; i++) {
      if (w[i] < 0.004) continue;
      let low = 0;
      for (let k = 1; k < 4; k++) if (topW[i * 4 + k] < topW[i * 4 + low]) low = k;
      if (w[i] > topW[i * 4 + low]) {
        topW[i * 4 + low] = w[i];
        top[i * 4 + low] = b;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = 0; k < 4; k++) sum += topW[i * 4 + k];
    if (sum <= 0) {
      top[i * 4] = owner[i];
      topW[i * 4] = sum = 1;
    }
    for (let k = 0; k < 4; k++) topW[i * 4 + k] /= sum;
  }
  return map.map((m) => {
    const index = new Uint16Array(m.length * 4);
    const weight = new Float32Array(m.length * 4);
    for (let i = 0; i < m.length; i++)
      for (let k = 0; k < 4; k++) {
        const w = topW[m[i] * 4 + k];
        if (w <= 0) continue;
        index[i * 4 + k] = top[m[i] * 4 + k];
        weight[i * 4 + k] = w;
      }
    return { index, weight };
  });
}

// Mancha pequena perdida no meio de outro osso passa pro vizinho.
function tidy(owner: Int32Array, degree: Uint32Array, near: Uint32Array, count: number) {
  for (let pass = 0; pass < 3; pass++) {
    const seen = new Uint8Array(owner.length);
    const spots: { b: number; list: number[]; around: Map<number, number> }[] = [];
    const biggest = new Array<number>(count).fill(0);
    for (let s = 0; s < owner.length; s++) {
      if (seen[s]) continue;
      const b = owner[s];
      const list = [s];
      const around = new Map<number, number>();
      seen[s] = 1;
      for (let h = 0; h < list.length; h++)
        for (let k = degree[list[h]]; k < degree[list[h] + 1]; k++) {
          const j = near[k];
          if (owner[j] !== b) around.set(owner[j], (around.get(owner[j]) ?? 0) + 1);
          else if (!seen[j]) {
            seen[j] = 1;
            list.push(j);
          }
        }
      spots.push({ b, list, around });
      biggest[b] = Math.max(biggest[b], list.length);
    }
    let moved = false;
    for (const s of spots) {
      if (!s.around.size || s.list.length >= biggest[s.b] * 0.25) continue;
      const to = [...s.around].sort((x, y) => y[1] - x[1])[0][0];
      for (const i of s.list) owner[i] = to;
      moved = true;
    }
    if (!moved) return;
  }
}

// Gradiente conjugado: a conta para quando o peso já não muda de forma visível.
function spread(start: Float64Array, pin: Float64Array, diag: Float64Array, degree: Uint32Array, near: Uint32Array, link: Float64Array): Float64Array {
  const n = start.length;
  const x = start.slice();
  const r = new Float64Array(n);
  const z = new Float64Array(n);
  const d = new Float64Array(n);
  const Ad = new Float64Array(n);
  const mul = (v: Float64Array, out: Float64Array) => {
    for (let i = 0; i < n; i++) {
      let s = diag[i] * v[i];
      for (let k = degree[i]; k < degree[i + 1]; k++) s -= link[k] * v[near[k]];
      out[i] = s;
    }
  };
  mul(x, Ad);
  let rz = 0;
  for (let i = 0; i < n; i++) {
    r[i] = pin[i] * start[i] - Ad[i];
    z[i] = r[i] / diag[i];
    d[i] = z[i];
    rz += r[i] * z[i];
  }
  for (let it = 0; it < 400 && rz > 0; it++) {
    mul(d, Ad);
    let dAd = 0;
    for (let i = 0; i < n; i++) dAd += d[i] * Ad[i];
    if (!(dAd > 0)) break;
    const a = rz / dAd;
    let next = 0;
    let worst = 0;
    for (let i = 0; i < n; i++) {
      x[i] += a * d[i];
      r[i] -= a * Ad[i];
      z[i] = r[i] / diag[i];
      worst = Math.max(worst, Math.abs(z[i]));
      next += r[i] * z[i];
    }
    if (worst < 2e-4) break;
    const beta = next / rz;
    rz = next;
    for (let i = 0; i < n; i++) d[i] = z[i] + beta * d[i];
  }
  for (let i = 0; i < n; i++) x[i] = Math.min(1, Math.max(0, x[i]));
  return x;
}
