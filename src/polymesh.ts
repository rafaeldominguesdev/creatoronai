import * as THREE from "three";

// Malha em faces de 3 ou 4 lados com vértices soldados: o formato em que os modificadores trabalham.
export interface Poly {
  pos: number[];
  f: number[]; // 4 vértices por face, em sentido anti-horário; o último é -1 no triângulo
  uv?: number[]; // 8 por face, só quando a peça usa imagem de fora
}

export const faceCount = (p: Poly) => p.f.length / 4;
export const sides = (p: Poly, f: number) => (p.f[f * 4 + 3] < 0 ? 3 : 4);
export function polyTriangles(p: Poly): number {
  let n = 0;
  for (let i = 3; i < p.f.length; i += 4) n += p.f[i] < 0 ? 1 : 2;
  return n;
}

// Chave de uma aresta num número só (até 67 milhões de vértices).
export const edgeKey = (a: number, b: number) => (a < b ? a * 67108864 + b : b * 67108864 + a);
export const sideKey = (a: number, b: number) => a * 67108864 + b;

// Vértices na mesma posição viram um só.
function weldMap(p: ArrayLike<number>, count: number): { map: Int32Array; pos: number[] } {
  let size = 16;
  while (size < count * 2) size *= 2;
  const table = new Int32Array(size).fill(-1);
  const q = new Float64Array(count * 3);
  for (let i = 0; i < q.length; i++) q[i] = Math.round(p[i] * 1e5);
  const map = new Int32Array(count);
  const first: number[] = [];
  const pos: number[] = [];
  for (let i = 0; i < count; i++) {
    const [x, y, z] = [q[i * 3], q[i * 3 + 1], q[i * 3 + 2]];
    let h = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(z | 0, 83492791)) & (size - 1);
    for (;;) {
      const id = table[h];
      if (id < 0) {
        table[h] = map[i] = first.length;
        first.push(i);
        pos.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
        break;
      }
      const j = first[id] * 3;
      if (q[j] === x && q[j + 1] === y && q[j + 2] === z) {
        map[i] = id;
        break;
      }
      h = (h + 1) & (size - 1);
    }
  }
  return { map, pos };
}

// Lê a geometria do three. crease: a partir de quantos graus ela mostra quina viva (180 = lisa por inteiro).
export function readPoly(geo: THREE.BufferGeometry, keepUv: boolean): { poly: Poly; crease: number } {
  const src = geo.getAttribute("position");
  const flat = src instanceof THREE.BufferAttribute && src.array.length === src.count * 3 ? src.array : Float64Array.from({ length: src.count * 3 }, (_, i) => src.getComponent(Math.floor(i / 3), i % 3));
  const { map, pos } = weldMap(flat, src.count);
  const n = geo.index ? geo.index.count : src.count;
  const raw = (i: number) => (geo.index ? geo.index.getX(i) : i);
  const uvs = keepUv ? geo.getAttribute("uv") : undefined;
  const nor = geo.getAttribute("normal");
  const t: number[] = [];
  const at: number[] = [];
  for (let i = 0; i + 2 < n; i += 3) {
    const [ra, rb, rc] = [raw(i), raw(i + 1), raw(i + 2)];
    const [a, b, c] = [map[ra], map[rb], map[rc]];
    if (a === b || b === c || a === c) continue;
    t.push(a, b, c);
    at.push(ra, rb, rc);
  }
  const nt = t.length / 3;
  const fn = new Float64Array(t.length);
  for (let i = 0; i < nt; i++) triNormal(pos, t[i * 3], t[i * 3 + 1], t[i * 3 + 2], fn, i * 3);

  let [soft, hard] = [0, 180];
  if (nor) {
    const half = new Map<number, number>();
    const same = (i: number, j: number) => nor.getX(i) * nor.getX(j) + nor.getY(i) * nor.getY(j) + nor.getZ(i) * nor.getZ(j) > 0.999;
    for (let i = 0; i < nt; i++)
      for (let e = 0; e < 3; e++) {
        const c = i * 3 + e;
        const d = i * 3 + ((e + 1) % 3);
        const o = half.get(sideKey(t[d], t[c]));
        if (o === undefined) {
          half.set(sideKey(t[c], t[d]), c);
          continue;
        }
        const u = o - (o % 3);
        const angle = THREE.MathUtils.radToDeg(Math.acos(Math.min(1, Math.max(-1, fn[i * 3] * fn[u] + fn[i * 3 + 1] * fn[u + 1] + fn[i * 3 + 2] * fn[u + 2]))));
        if (angle < 1) continue;
        // o vai de d pra c no triângulo vizinho.
        const p = u + ((o + 1) % 3);
        if (same(at[o], at[d]) && same(at[p], at[c])) soft = Math.max(soft, angle);
        else hard = Math.min(hard, angle);
      }
  }
  const crease = hard === 180 ? 180 : soft < hard ? Math.max((soft + hard) / 2, Math.min(35, hard - 0.5)) : soft + 0.5;

  // Formas e operações gravam o quadrado como dois triângulos seguidos.
  const f: number[] = [];
  const uv: number[] | undefined = uvs ? [] : undefined;
  const put = (corners: number[]) => {
    for (const c of corners) f.push(t[c]);
    if (corners.length === 3) f.push(-1);
    if (uv) {
      for (const c of corners) uv.push(uvs!.getX(at[c]), uvs!.getY(at[c]));
      if (corners.length === 3) uv.push(0, 0);
    }
  };
  for (let i = 0; i < nt; i++) {
    const quad = i + 1 < nt ? pair(pos, t, fn, i) : null;
    // Na imagem de fora, os dois triângulos podem usar pedaços diferentes dela.
    if (quad && (!uvs || quad.shared.every(([a, b]) => Math.abs(uvs.getX(at[a]) - uvs.getX(at[b])) + Math.abs(uvs.getY(at[a]) - uvs.getY(at[b])) < 1e-6))) {
      put(quad.corners);
      i++;
    } else put([i * 3, i * 3 + 1, i * 3 + 2]);
  }
  return { poly: { pos, f, uv }, crease };
}

function triNormal(p: ArrayLike<number>, a: number, b: number, c: number, out: Float64Array, at: number) {
  const [ax, ay, az] = [p[a * 3], p[a * 3 + 1], p[a * 3 + 2]];
  const [ux, uy, uz] = [p[b * 3] - ax, p[b * 3 + 1] - ay, p[b * 3 + 2] - az];
  const [vx, vy, vz] = [p[c * 3] - ax, p[c * 3 + 1] - ay, p[c * 3 + 2] - az];
  const x = uy * vz - uz * vy;
  const y = uz * vx - ux * vz;
  const z = ux * vy - uy * vx;
  const l = Math.sqrt(x * x + y * y + z * z) || 1;
  out[at] = x / l;
  out[at + 1] = y / l;
  out[at + 2] = z / l;
}

// O triângulo i e o seguinte formam um quadrado plano e convexo?
function pair(p: number[], t: number[], fn: Float64Array, i: number): { corners: number[]; shared: [number, number][] } | null {
  const j = i + 1;
  if (fn[i * 3] * fn[j * 3] + fn[i * 3 + 1] * fn[j * 3 + 1] + fn[i * 3 + 2] * fn[j * 3 + 2] < 0.9995) return null;
  for (let e = 0; e < 3; e++) {
    const a = i * 3 + e;
    const b = i * 3 + ((e + 1) % 3);
    for (let k = 0; k < 3; k++) {
      const u = j * 3 + k;
      const w = j * 3 + ((k + 1) % 3);
      if (t[u] !== t[b] || t[w] !== t[a]) continue;
      const d = j * 3 + ((k + 2) % 3);
      const c = i * 3 + ((e + 2) % 3);
      // Sempre começa pelo canto da diagonal, pra ela continuar a mesma na volta.
      const corners = [b, c, a, d];
      for (let s = 0; s < 4; s++) {
        const [o, m, q] = [t[corners[s]], t[corners[(s + 1) % 4]], t[corners[(s + 2) % 4]]];
        const n = new Float64Array(3);
        triNormal(p, o, m, q, n, 0);
        if (n[0] * fn[i * 3] + n[1] * fn[i * 3 + 1] + n[2] * fn[i * 3 + 2] < 0.5) return null;
      }
      return { corners, shared: [[a, w], [b, u]] };
    }
  }
  return null;
}

// Normal de cada face pela área dela (comprimento = duas vezes a área).
export function faceNormals(p: Poly): Float64Array {
  const n = faceCount(p);
  const out = new Float64Array(n * 3);
  const v = p.pos;
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = [p.f[i * 4] * 3, p.f[i * 4 + 1] * 3, p.f[i * 4 + 2] * 3, p.f[i * 4 + 3] * 3];
    // Quadrado: as duas diagonais. Triângulo: dois lados.
    const [s, e, g, h] = d >= 0 ? [a, c, b, d] : [a, b, a, c];
    const [ux, uy, uz] = [v[e] - v[s], v[e + 1] - v[s + 1], v[e + 2] - v[s + 2]];
    const [wx, wy, wz] = [v[h] - v[g], v[h + 1] - v[g + 1], v[h + 2] - v[g + 2]];
    out[i * 3] = uy * wz - uz * wy;
    out[i * 3 + 1] = uz * wx - ux * wz;
    out[i * 3 + 2] = ux * wy - uy * wx;
  }
  return out;
}

export function bounds(p: Poly): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.pos.length; i++) {
    const c = i % 3;
    const v = p.pos[i];
    if (v < min[c]) min[c] = v;
    if (v > max[c]) max[c] = v;
  }
  return { min, max };
}

// Só os vértices usados, sem faces que viraram ponto ou linha.
export function tidy(p: Poly): Poly {
  const map = new Int32Array(p.pos.length / 3).fill(-1);
  const pos: number[] = [];
  const f: number[] = [];
  const uv: number[] | undefined = p.uv ? [] : undefined;
  for (let i = 0; i < p.f.length; i += 4) {
    const ring: number[] = [];
    for (let c = 0; c < 4; c++) {
      const v = p.f[i + c];
      if (v >= 0 && !ring.some((k) => p.f[i + k] === v)) ring.push(c);
    }
    if (ring.length < 3) continue;
    for (let c = 0; c < 4; c++) {
      const k = ring[c];
      if (k === undefined) f.push(-1);
      else {
        const v = p.f[i + k];
        if (map[v] < 0) {
          map[v] = pos.length / 3;
          pos.push(p.pos[v * 3], p.pos[v * 3 + 1], p.pos[v * 3 + 2]);
        }
        f.push(map[v]);
      }
      uv?.push(k === undefined ? 0 : p.uv![(i + k) * 2], k === undefined ? 0 : p.uv![(i + k) * 2 + 1]);
    }
  }
  return { pos, f, uv };
}

export type UvMode = "box" | "face" | "image";

// Volta pra geometria do three. flat = cada face com a sua normal; senão, quina viva acima de crease graus.
// uv: "box" uma projeção por vértice (leve), "face" uma por face (textura sem borrão), "image" a que veio na malha.
export function writePoly(p: Poly, flat: boolean, crease: number, uvMode: UvMode): THREE.BufferGeometry {
  const n = faceCount(p);
  const fn = faceNormals(p);
  const nv = p.pos.length / 3;
  const v = p.pos;
  const unit = new Float64Array(fn.length);
  for (let i = 0; i < n; i++) {
    const l = Math.hypot(fn[i * 3], fn[i * 3 + 1], fn[i * 3 + 2]) || 1;
    for (let c = 0; c < 3; c++) unit[i * 3 + c] = fn[i * 3 + c] / l;
  }
  // Cantos em volta de cada vértice.
  const start = new Int32Array(nv + 1);
  for (const x of p.f) if (x >= 0) start[x + 1]++;
  for (let i = 0; i < nv; i++) start[i + 1] += start[i];
  const fill = start.slice();
  const around = new Int32Array(start[nv]);
  for (let c = 0; c < p.f.length; c++) if (p.f[c] >= 0) around[fill[p.f[c]]++] = c;
  // Peso = ângulo vezes área (que já está no comprimento de fn): face grande continua plana ao lado de uma quina arredondada.
  const weight = new Float64Array(p.f.length);
  if (!flat)
    for (let i = 0; i < n; i++) {
      const k = sides(p, i);
      for (let c = 0; c < k; c++) {
        const [a, b, d] = [p.f[i * 4 + c] * 3, p.f[i * 4 + ((c + 1) % k)] * 3, p.f[i * 4 + ((c + k - 1) % k)] * 3];
        const [ux, uy, uz] = [v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2]];
        const [wx, wy, wz] = [v[d] - v[a], v[d + 1] - v[a + 1], v[d + 2] - v[a + 2]];
        const cos = (ux * wx + uy * wy + uz * wz) / (Math.sqrt((ux * ux + uy * uy + uz * uz) * (wx * wx + wy * wy + wz * wz)) || 1);
        weight[i * 4 + c] = Math.acos(Math.min(1, Math.max(-1, cos)));
      }
    }
  const limit = crease >= 180 ? -2 : Math.cos(THREE.MathUtils.degToRad(crease));

  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const last = new Int32Array(nv).fill(-1); // última cópia feita de cada vértice
  const older: number[] = [];
  const corner = new Int32Array(4);
  for (let i = 0; i < n; i++) {
    const k = sides(p, i);
    const [ux, uy, uz] = [unit[i * 3], unit[i * 3 + 1], unit[i * 3 + 2]];
    const [ax, ay, az] = [Math.abs(ux), Math.abs(uy), Math.abs(uz)];
    const main = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
    for (let c = 0; c < k; c++) {
      const id = p.f[i * 4 + c];
      let [x, y, z] = [ux, uy, uz];
      if (!flat) {
        [x, y, z] = [0, 0, 0];
        for (let s = start[id]; s < start[id + 1]; s++) {
          const o = around[s];
          const g = (o >> 2) * 3;
          if (o >> 2 !== i && ux * unit[g] + uy * unit[g + 1] + uz * unit[g + 2] < limit) continue;
          x += fn[g] * weight[o];
          y += fn[g + 1] * weight[o];
          z += fn[g + 2] * weight[o];
        }
        const l = Math.sqrt(x * x + y * y + z * z);
        if (l > 1e-20) [x, y, z] = [x / l, y / l, z / l];
        else [x, y, z] = [ux, uy, uz];
      }
      const [px, py, pz] = [v[id * 3], v[id * 3 + 1], v[id * 3 + 2]];
      let axis = main;
      if (uvMode === "box") {
        const [bx, by, bz] = [Math.abs(x), Math.abs(y), Math.abs(z)];
        axis = bx >= by && bx >= bz ? 0 : by >= bz ? 1 : 2;
      }
      const image = uvMode === "image" && p.uv;
      const s = image ? p.uv![(i * 4 + c) * 2] : axis === 0 ? pz : px;
      const t = image ? p.uv![(i * 4 + c) * 2 + 1] : axis === 1 ? pz : py;
      let made = last[id];
      while (made >= 0 && !(Math.abs(nor[made * 3] - x) + Math.abs(nor[made * 3 + 1] - y) + Math.abs(nor[made * 3 + 2] - z) < 3e-4 && Math.abs(uv[made * 2] - s) + Math.abs(uv[made * 2 + 1] - t) < 1e-6)) made = older[made];
      if (made < 0) {
        made = pos.length / 3;
        pos.push(px, py, pz);
        nor.push(x, y, z);
        uv.push(s, t);
        older.push(last[id]);
        last[id] = made;
      }
      corner[c] = made;
    }
    if (k === 3) index.push(corner[0], corner[1], corner[2]);
    else {
      // Quadrado torcido: a diagonal mais curta acompanha melhor a curva.
      const [a, b, c, d] = [p.f[i * 4] * 3, p.f[i * 4 + 1] * 3, p.f[i * 4 + 2] * 3, p.f[i * 4 + 3] * 3];
      const ac = (v[a] - v[c]) ** 2 + (v[a + 1] - v[c + 1]) ** 2 + (v[a + 2] - v[c + 2]) ** 2;
      const bd = (v[b] - v[d]) ** 2 + (v[b + 1] - v[d + 1]) ** 2 + (v[b + 2] - v[d + 2]) ** 2;
      if (ac <= bd * 1.001) index.push(corner[0], corner[1], corner[2], corner[0], corner[2], corner[3]);
      else index.push(corner[1], corner[2], corner[3], corner[1], corner[3], corner[0]);
    }
  }
  let out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(index);
  if (flat) {
    out = out.toNonIndexed();
    out.computeVertexNormals();
  }
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}
