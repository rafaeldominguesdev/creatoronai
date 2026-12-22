/// <reference path="./meshopt.d.ts" />
import * as THREE from "three";
import { carryWeights } from "./weights.js";
import { MeshoptSimplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";
import { MAX_TRIANGLES } from "./meshops.js";
import { bevelRound } from "./bevel-round.js";
import { activeMods, autoCuts, defaultsFor, modLabels, type Extent, type ModAxis, type Modifier } from "./mod-specs.js";
import { bounds, edgeKey, faceCount, faceNormals, polyTriangles, readPoly, sideKey, sides, tidy, writePoly, type Poly, type UvMode } from "./polymesh.js";
import { keepUV } from "./uvkeep.js";

// Modificadores: a peça guarda a malha de origem (geometry) e a lista (userData.modifiers).
// O resultado sai daqui na hora de desenhar, medir e exportar, e fica guardado até a malha ou a lista mudar.

const AX = { x: 0, y: 1, z: 2 };
const pt = (n: number) => Math.round(n).toLocaleString("pt-BR");
const deg = THREE.MathUtils.degToRad;

// A biblioteca de simplificar carrega sozinha; na janela ela é bloqueada, e ali a prévia desse tipo não aparece.
let canSimplify = false;
export const modifiersReady: Promise<boolean> = Promise.resolve(MeshoptSimplifier.ready).then(() => (canSimplify = true), () => false);

function assertRoom(triangles: number) {
  if (triangles > MAX_TRIANGLES) throw new Error(`ficaria com uns ${pt(triangles)} triângulos, e o limite é ${pt(MAX_TRIANGLES)}`);
}

// Corta um contorno pelo plano. Devolve os pedaços de cada lado; o ponto novo é o mesmo pra face vizinha.
class Cutter {
  private made = new Map<number, number>();
  readonly side: Int8Array;
  constructor(private p: Poly, private axis: number, private at: number, eps: number) {
    const n = p.pos.length / 3;
    this.side = new Int8Array(n);
    for (let i = 0; i < n; i++) {
      const d = p.pos[i * 3 + axis] - at;
      this.side[i] = Math.abs(d) <= eps ? 0 : d > 0 ? 1 : -1;
    }
  }
  of(v: number) {
    return v < this.side.length ? this.side[v] : 0;
  }
  split(f: number): { over: Ring; under: Ring } {
    const { p } = this;
    const k = sides(p, f);
    const over: Ring = { v: [], uv: [] };
    const under: Ring = { v: [], uv: [] };
    const uvAt = (c: number) => (p.uv ? [p.uv[(f * 4 + c) * 2], p.uv[(f * 4 + c) * 2 + 1]] : [0, 0]);
    const put = (r: Ring, v: number, uv: number[]) => (r.v.push(v), r.uv.push(uv));
    for (let c = 0; c < k; c++) {
      const d = (c + 1) % k;
      const [a, b] = [p.f[f * 4 + c], p.f[f * 4 + d]];
      const [sa, sb] = [this.of(a), this.of(b)];
      if (sa >= 0) put(over, a, uvAt(c));
      if (sa <= 0) put(under, a, uvAt(c));
      if (sa * sb >= 0) continue;
      const [pa, pb] = [p.pos[a * 3 + this.axis], p.pos[b * 3 + this.axis]];
      const t = (this.at - pa) / (pb - pa);
      const key = edgeKey(a, b);
      let v = this.made.get(key);
      if (v === undefined) {
        v = p.pos.length / 3;
        for (let x = 0; x < 3; x++) p.pos.push(x === this.axis ? this.at : p.pos[a * 3 + x] + (p.pos[b * 3 + x] - p.pos[a * 3 + x]) * t);
        this.made.set(key, v);
      }
      const [ua, ub] = [uvAt(c), uvAt(d)];
      const uv = [ua[0] + (ub[0] - ua[0]) * t, ua[1] + (ub[1] - ua[1]) * t];
      put(over, v, uv);
      put(under, v, uv);
    }
    return { over, under };
  }
}
interface Ring {
  v: number[];
  uv: number[][];
}

function emit(out: Poly, r: Ring) {
  // Contorno convexo de até 6 lados: quadrados e no máximo um triângulo.
  for (let i = 1; i < r.v.length - 1; i += 2) {
    const c = i + 2 < r.v.length ? [0, i, i + 1, i + 2] : [0, i, i + 1];
    for (let k = 0; k < 4; k++) {
      out.f.push(k < c.length ? r.v[c[k]] : -1);
      out.uv?.push(...(k < c.length ? r.uv[c[k]] : [0, 0]));
    }
  }
}

const copyFace = (from: Poly, to: Poly, f: number) => {
  for (let c = f * 4; c < f * 4 + 4; c++) {
    to.f.push(from.f[c]);
    if (to.uv) to.uv.push(from.uv![c * 2], from.uv![c * 2 + 1]);
  }
};

const size = (e: Extent) => Math.max(e.max[0] - e.min[0], e.max[1] - e.min[1], e.max[2] - e.min[2]);

function mirror(p: Poly, m: Extract<Modifier, { type: "mirror" }>): Poly {
  const axis = AX[m.axis];
  const sign = m.keep === "+" ? 1 : -1;
  const src: Poly = { pos: p.pos.slice(), f: p.f, uv: p.uv };
  const cut = new Cutter(src, axis, m.at, Math.min(1e-4, size(bounds(p)) * 1e-3));
  const n = p.pos.length / 3;
  for (let i = 0; i < n; i++) if (!cut.side[i]) src.pos[i * 3 + axis] = m.at;
  const half: Poly = { pos: src.pos, f: [], uv: p.uv && [] };
  for (let f = 0; f < faceCount(p); f++) {
    let [plus, minus] = [false, false];
    for (let c = 0; c < sides(p, f); c++) {
      const s = cut.of(p.f[f * 4 + c]) * sign;
      if (s > 0) plus = true;
      if (s < 0) minus = true;
    }
    // Face em cima do plano ficaria presa dentro da peça.
    if (!plus) continue;
    if (!minus) copyFace(src, half, f);
    else emit(half, sign > 0 ? cut.split(f).over : cut.split(f).under);
  }
  if (!half.f.length) throw new Error(`não sobra nada do lado ${m.keep} do eixo ${m.axis}: troque keep pra "${m.keep === "+" ? "-" : "+"}" ou mude at`);
  const twin = new Map<number, number>();
  const other = (v: number) => {
    if (Math.abs(half.pos[v * 3 + axis] - m.at) < 1e-9) return v;
    let id = twin.get(v);
    if (id === undefined) {
      id = half.pos.length / 3;
      for (let c = 0; c < 3; c++) half.pos.push(c === axis ? 2 * m.at - half.pos[v * 3 + c] : half.pos[v * 3 + c]);
      twin.set(v, id);
    }
    return id;
  };
  const count = faceCount(half);
  for (let f = 0; f < count; f++) {
    const k = sides(half, f);
    for (let c = 0; c < 4; c++) {
      const from = c < k ? f * 4 + ((k - c) % k) : f * 4 + c;
      half.f.push(half.f[from] < 0 ? -1 : other(half.f[from]));
      half.uv?.push(half.uv[from * 2], half.uv[from * 2 + 1]);
    }
  }
  return tidy(half);
}

function copies(p: Poly, count: number, place: (i: number) => THREE.Matrix4): Poly {
  assertRoom(polyTriangles(p) * count);
  const n = p.pos.length / 3;
  const out: Poly = { pos: [], f: [], uv: p.uv && [] };
  for (let i = 0; i < count; i++) {
    const e = place(i).elements;
    for (let v = 0; v < n * 3; v += 3) {
      const [x, y, z] = [p.pos[v], p.pos[v + 1], p.pos[v + 2]];
      out.pos.push(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
    }
    for (const v of p.f) out.f.push(v < 0 ? -1 : v + n * i);
    if (p.uv) for (const u of p.uv) out.uv!.push(u);
  }
  return out;
}

function radial(p: Poly, m: Extract<Modifier, { type: "radial" }>): Poly {
  const axis = new THREE.Vector3(m.axis === "x" ? 1 : 0, m.axis === "y" ? 1 : 0, m.axis === "z" ? 1 : 0);
  // A frente da peça (+Z) olha pra fora; na roda em pé, é o lado de cima.
  const push = m.axis === "y" ? new THREE.Vector3(0, 0, m.radius) : new THREE.Vector3(0, m.radius, 0);
  const full = Math.abs(Math.abs(m.angle) - 360) < 1e-6;
  const step = deg(m.angle) / Math.max(1, full ? m.count : m.count - 1);
  const start = full ? 0 : -deg(m.angle) / 2;
  const move = new THREE.Matrix4().makeTranslation(push);
  return copies(p, m.count, (i) => new THREE.Matrix4().makeRotationAxis(axis, start + step * i).multiply(move));
}

function solidify(p: Poly, m: Extract<Modifier, { type: "solidify" }>): Poly {
  const n = p.pos.length / 3;
  const fn = faceNormals(p);
  const count = faceCount(p);
  const dir = new Float64Array(n * 3);
  const each = (run: (v: number, f: number, angle: number) => void) => {
    const [u, w] = [new THREE.Vector3(), new THREE.Vector3()];
    for (let f = 0; f < count; f++) {
      const k = sides(p, f);
      for (let c = 0; c < k; c++) {
        const [a, b, d] = [p.f[f * 4 + c] * 3, p.f[f * 4 + ((c + 1) % k)] * 3, p.f[f * 4 + ((c + k - 1) % k)] * 3];
        u.set(p.pos[b] - p.pos[a], p.pos[b + 1] - p.pos[a + 1], p.pos[b + 2] - p.pos[a + 2]);
        w.set(p.pos[d] - p.pos[a], p.pos[d + 1] - p.pos[a + 1], p.pos[d + 2] - p.pos[a + 2]);
        run(a / 3, f, u.lengthSq() && w.lengthSq() ? u.angleTo(w) : 0);
      }
    }
  };
  for (let f = 0; f < count; f++) {
    const l = Math.hypot(fn[f * 3], fn[f * 3 + 1], fn[f * 3 + 2]) || 1;
    for (let c = 0; c < 3; c++) fn[f * 3 + c] /= l;
  }
  each((v, f, a) => {
    for (let c = 0; c < 3; c++) dir[v * 3 + c] += fn[f * 3 + c] * a;
  });
  const [even, total] = [new Float64Array(n), new Float64Array(n)];
  for (let v = 0; v < n; v++) {
    const l = Math.hypot(dir[v * 3], dir[v * 3 + 1], dir[v * 3 + 2]) || 1;
    for (let c = 0; c < 3; c++) dir[v * 3 + c] /= l;
  }
  // Na quina o vértice anda mais, pra parede ficar com a mesma espessura dos dois lados.
  each((v, f, a) => {
    even[v] += a * (dir[v * 3] * fn[f * 3] + dir[v * 3 + 1] * fn[f * 3 + 1] + dir[v * 3 + 2] * fn[f * 3 + 2]);
    total[v] += a;
  });
  const [outer, inner] = m.side === "in" ? [0, -m.thickness] : m.side === "out" ? [m.thickness, 0] : [m.thickness / 2, -m.thickness / 2];
  const out: Poly = { pos: [], f: p.f.slice(), uv: p.uv?.slice() };
  for (const by of [outer, inner])
    for (let v = 0; v < n; v++) {
      const k = by / Math.max(total[v] ? even[v] / total[v] : 1, 0.3);
      for (let c = 0; c < 3; c++) out.pos.push(p.pos[v * 3 + c] + dir[v * 3 + c] * k);
    }
  const known = new Set<number>();
  for (let f = 0; f < count; f++) for (let c = 0, k = sides(p, f); c < k; c++) known.add(sideKey(p.f[f * 4 + c], p.f[f * 4 + ((c + 1) % k)]));
  let closed = true;
  for (let f = 0; f < count; f++) {
    const k = sides(p, f);
    for (let c = 0; c < 4; c++) {
      const from = c < k ? f * 4 + ((k - c) % k) : f * 4 + c;
      out.f.push(p.f[from] < 0 ? -1 : p.f[from] + n);
      out.uv?.push(p.uv![from * 2], p.uv![from * 2 + 1]);
    }
  }
  // Borda aberta ganha uma parede entre os dois lados.
  for (let f = 0; f < count; f++) {
    const k = sides(p, f);
    for (let c = 0; c < k; c++) {
      const [ca, cb] = [f * 4 + c, f * 4 + ((c + 1) % k)];
      const [a, b] = [p.f[ca], p.f[cb]];
      if (known.has(sideKey(b, a))) continue;
      closed = false;
      out.f.push(b, a, a + n, b + n);
      if (out.uv) for (const x of [cb, ca, ca, cb]) out.uv.push(p.uv![x * 2], p.uv![x * 2 + 1]);
    }
  }
  if (closed) {
    const vol = (from: number) => {
      let sum = 0;
      const q = out.pos;
      for (let f = 0; f < count; f++)
        for (let t = 1; t < sides(p, f) - 1; t++) {
          const [a, b, c] = [p.f[f * 4] + from, p.f[f * 4 + t] + from, p.f[f * 4 + t + 1] + from].map((v) => v * 3);
          sum += q[a] * (q[b + 1] * q[c + 2] - q[b + 2] * q[c + 1]) + q[a + 1] * (q[b + 2] * q[c] - q[b] * q[c + 2]) + q[a + 2] * (q[b] * q[c + 1] - q[b + 1] * q[c]);
        }
      return sum;
    };
    const box = bounds(p);
    const thin = Math.min(...box.max.map((v, i) => v - box.min[i]));
    if (vol(0) * vol(n) <= 0 || (m.side !== "out" && -inner * 2 >= thin)) throw new Error(`a espessura não cabe: a peça tem ${Number(thin.toFixed(3))} m no lado mais fino, e a parede precisa ser menor que metade disso`);
  }
  return out;
}

function subdivide(p: Poly, levels: number, smooth: boolean): Poly {
  assertRoom(polyTriangles(p) * 4 ** levels);
  let cur = p;
  for (let i = 0; i < levels; i++) cur = splitOnce(cur, smooth);
  return cur;
}

// Um nível de Catmull-Clark (ou só a divisão, sem arredondar).
function splitOnce(p: Poly, smooth: boolean): Poly {
  const n = p.pos.length / 3;
  const count = faceCount(p);
  const pos = p.pos.slice();
  const out: Poly = { pos, f: [], uv: p.uv && [] };
  // Pontos do meio das faces. Sem arredondar, o triângulo se divide em quatro triângulos e não precisa dele.
  const middle = new Int32Array(count).fill(-1);
  const put = (x: number, y: number, z: number) => (pos.push(x, y, z), pos.length / 3 - 1);
  for (let f = 0; f < count; f++) {
    const k = sides(p, f);
    if (!smooth && k === 3) continue;
    let [x, y, z] = [0, 0, 0];
    for (let c = 0; c < k; c++) {
      const v = p.f[f * 4 + c] * 3;
      x += p.pos[v];
      y += p.pos[v + 1];
      z += p.pos[v + 2];
    }
    middle[f] = put(x / k, y / k, z / k);
  }
  const edges = new Map<number, number>();
  const ea: number[] = [];
  const eb: number[] = [];
  const uses: number[] = [];
  const fsum: number[] = [];
  const edgeOf = new Int32Array(count * 4).fill(-1);
  for (let f = 0; f < count; f++)
    for (let c = 0, k = sides(p, f); c < k; c++) {
      const [a, b] = [p.f[f * 4 + c], p.f[f * 4 + ((c + 1) % k)]];
      const key = edgeKey(a, b);
      let e = edges.get(key);
      if (e === undefined) {
        e = ea.length;
        edges.set(key, e);
        ea.push(a);
        eb.push(b);
        uses.push(0);
        fsum.push(0, 0, 0);
      }
      edgeOf[f * 4 + c] = e;
      uses[e]++;
      if (smooth) for (let x = 0; x < 3; x++) fsum[e * 3 + x] += pos[middle[f] * 3 + x];
    }
  const first = pos.length / 3;
  for (let e = 0; e < ea.length; e++)
    for (let x = 0; x < 3; x++) {
      const s = p.pos[ea[e] * 3 + x] + p.pos[eb[e] * 3 + x];
      pos.push(smooth && uses[e] === 2 ? (s + fsum[e * 3 + x]) / 4 : s / 2);
    }
  if (smooth) {
    const [faces, near, rim] = [new Float64Array(n * 3), new Float64Array(n * 3), new Float64Array(n * 3)];
    const [nf, ne, nr] = [new Int32Array(n), new Int32Array(n), new Int32Array(n)];
    for (let f = 0; f < count; f++)
      for (let c = 0; c < sides(p, f); c++) {
        const v = p.f[f * 4 + c];
        nf[v]++;
        for (let x = 0; x < 3; x++) faces[v * 3 + x] += pos[middle[f] * 3 + x];
      }
    for (let e = 0; e < ea.length; e++)
      for (const [v, o] of [[ea[e], eb[e]], [eb[e], ea[e]]]) {
        ne[v]++;
        if (uses[e] !== 2) nr[v]++;
        for (let x = 0; x < 3; x++) {
          near[v * 3 + x] += p.pos[o * 3 + x];
          if (uses[e] !== 2) rim[v * 3 + x] += p.pos[o * 3 + x];
        }
      }
    for (let v = 0; v < n; v++)
      for (let x = 0; x < 3; x++) {
        const i = v * 3 + x;
        const o = p.pos[i];
        if (nr[v]) pos[i] = nr[v] === 2 ? o * 0.75 + rim[i] / 8 : o;
        else if (nf[v]) {
          const k = nf[v];
          // Média das faces, mais duas vezes a do meio das arestas, mais o próprio ponto.
          pos[i] = (faces[i] / k + (o + near[i] / ne[v]) + (k - 3) * o) / k;
        }
      }
  }
  for (let f = 0; f < count; f++) {
    const k = sides(p, f);
    const uv = (c: number) => [p.uv![(f * 4 + c) * 2], p.uv![(f * 4 + c) * 2 + 1]];
    const half = (c: number) => uv(c).map((u, i) => (u + uv((c + 1) % k)[i]) / 2);
    const mid = p.uv ? Array.from({ length: k }, (_, c) => uv(c)).reduce((s, u) => [s[0] + u[0] / k, s[1] + u[1] / k], [0, 0]) : null;
    if (middle[f] < 0) {
      const e = [0, 1, 2].map((c) => first + edgeOf[f * 4 + c]);
      for (let c = 0; c < 3; c++) {
        out.f.push(p.f[f * 4 + c], e[c], e[(c + 2) % 3], -1);
        out.uv?.push(...uv(c), ...half(c), ...half((c + 2) % 3), 0, 0);
      }
      out.f.push(e[0], e[1], e[2], -1);
      out.uv?.push(...half(0), ...half(1), ...half(2), 0, 0);
      continue;
    }
    for (let c = 0; c < k; c++) {
      const back = (c + k - 1) % k;
      out.f.push(p.f[f * 4 + c], first + edgeOf[f * 4 + c], middle[f], first + edgeOf[f * 4 + back]);
      out.uv?.push(...uv(c), ...half(c), ...mid!, ...half(back));
    }
  }
  return out;
}

// Fatias no comprimento, pra curva ter onde dobrar. Malha que já tem pontos de sobra fica como está.
function slice(p: Poly, axis: number, box: Extent, cuts: number): Poly {
  const [lo, hi] = [box.min[axis], box.max[axis]];
  const gap = (hi - lo) / (cuts + 1);
  let longest = 0;
  for (let f = 0; f < faceCount(p); f++)
    for (let c = 0, k = sides(p, f); c < k; c++) longest = Math.max(longest, Math.abs(p.pos[p.f[f * 4 + c] * 3 + axis] - p.pos[p.f[f * 4 + ((c + 1) % k)] * 3 + axis]));
  if (longest <= gap * 1.5) return p;
  let cur: Poly = { pos: p.pos.slice(), f: p.f, uv: p.uv };
  for (let i = 1; i <= cuts; i++) {
    const cut = new Cutter(cur, axis, lo + gap * i, gap * 1e-3);
    const next: Poly = { pos: cur.pos, f: [], uv: cur.uv && [] };
    for (let f = 0; f < faceCount(cur); f++) {
      let [plus, minus] = [false, false];
      for (let c = 0; c < sides(cur, f); c++) {
        const s = cut.of(cur.f[f * 4 + c]);
        if (s > 0) plus = true;
        if (s < 0) minus = true;
      }
      if (!plus || !minus) copyFace(cur, next, f);
      else {
        const { over, under } = cut.split(f);
        emit(next, under);
        emit(next, over);
      }
    }
    cur = next;
    assertRoom(polyTriangles(cur));
  }
  return cur;
}

function warp(p: Poly, run: (q: number[]) => void): Poly {
  const pos = p.pos.slice();
  const q = [0, 0, 0];
  for (let i = 0; i < pos.length; i += 3) {
    q[0] = pos[i];
    q[1] = pos[i + 1];
    q[2] = pos[i + 2];
    run(q);
    pos[i] = q[0];
    pos[i + 1] = q[1];
    pos[i + 2] = q[2];
  }
  return { ...p, pos };
}

function lengthOf(box: Extent, axis: ModAxis): number {
  const l = box.max[AX[axis]] - box.min[AX[axis]];
  if (l < 1e-6) throw new Error(`a peça não tem comprimento no eixo ${axis}: escolha outro em along`);
  return l;
}

function bend(p: Poly, m: Extract<Modifier, { type: "bend" }>): Poly {
  if (m.along === m.toward) throw new Error("along e toward precisam ser eixos diferentes");
  const box = bounds(p);
  const [a, b] = [AX[m.along], AX[m.toward]];
  const l = lengthOf(box, m.along);
  const angle = deg(m.angle);
  if (Math.abs(angle) < 1e-4) return p;
  const r = l / angle;
  const s0 = box.min[a] + m.pivot * l;
  const b0 = (box.min[b] + box.max[b]) / 2;
  return warp(slice(p, a, box, m.cuts ?? autoCuts(m.angle)), (q) => {
    const t = (q[a] - s0) / r;
    const v = r - (q[b] - b0);
    q[a] = s0 + v * Math.sin(t);
    q[b] = b0 + r - v * Math.cos(t);
  });
}

function twist(p: Poly, m: Extract<Modifier, { type: "twist" }>): Poly {
  const box = bounds(p);
  const a = AX[m.along];
  const l = lengthOf(box, m.along);
  const [u, v] = [(a + 1) % 3, (a + 2) % 3];
  const [cu, cv] = [(box.min[u] + box.max[u]) / 2, (box.min[v] + box.max[v]) / 2];
  const s0 = box.min[a] + m.pivot * l;
  if (Math.abs(m.angle) < 1e-3) return p;
  return warp(slice(p, a, box, m.cuts ?? autoCuts(m.angle)), (q) => {
    const t = (deg(m.angle) * (q[a] - s0)) / l;
    const [x, y] = [q[u] - cu, q[v] - cv];
    q[u] = cu + x * Math.cos(t) - y * Math.sin(t);
    q[v] = cv + x * Math.sin(t) + y * Math.cos(t);
  });
}

function taper(p: Poly, m: Extract<Modifier, { type: "taper" }>): Poly {
  const box = bounds(p);
  const a = AX[m.along];
  const l = lengthOf(box, m.along);
  const [u, v] = [(a + 1) % 3, (a + 2) % 3];
  const [cu, cv] = [(box.min[u] + box.max[u]) / 2, (box.min[v] + box.max[v]) / 2];
  return warp(p, (q) => {
    const t = m.flip ? (box.max[a] - q[a]) / l : (q[a] - box.min[a]) / l;
    const s = 1 + (m.factor - 1) * t;
    q[u] = cu + (q[u] - cu) * s;
    q[v] = cv + (q[v] - cv) * s;
  });
}

function decimate(p: Poly, ratio: number): Poly {
  if (!canSimplify) throw new Error("simplificar ainda está carregando: tente de novo");
  const t: number[] = [];
  for (let f = 0; f < faceCount(p); f++) {
    const [a, b, c, d] = p.f.slice(f * 4, f * 4 + 4);
    t.push(a, b, c);
    if (d >= 0) t.push(a, c, d);
  }
  const goal = Math.max(12, Math.floor((t.length / 3) * ratio) * 3);
  if (goal >= t.length) return p;
  const [index] = MeshoptSimplifier.simplify(new Uint32Array(t), new Float32Array(p.pos), 3, goal, 1);
  const f: number[] = [];
  for (let i = 0; i < index.length; i += 3) f.push(index[i], index[i + 1], index[i + 2], -1);
  return tidy({ pos: p.pos, f });
}

function step(p: Poly, m: Modifier): { poly: Poly; note?: string } {
  switch (m.type) {
    case "mirror":
      return { poly: mirror(p, m) };
    case "array":
      return { poly: copies(p, m.count, (i) => new THREE.Matrix4().makeTranslation(m.offset[0] * i, m.offset[1] * i, m.offset[2] * i)) };
    case "radial":
      return { poly: radial(p, m) };
    case "bevel": {
      const r = bevelRound(p, m.width, m.segments, m.angle);
      if (!r.edges) return { poly: p, note: r.width ? `nenhuma quina passa de ${m.angle} graus` : "não há espaço pra arredondar" };
      return { poly: r.poly, note: r.width < m.width * 0.999 ? `coube só ${Number(r.width.toPrecision(2))} m de largura` : undefined };
    }
    case "solidify":
      return { poly: solidify(p, m) };
    case "subdivide":
      return { poly: subdivide(p, m.levels, m.smooth) };
    case "bend":
      return { poly: bend(p, m) };
    case "twist":
      return { poly: twist(p, m) };
    case "taper":
      return { poly: taper(p, m) };
    case "decimate":
      return { poly: decimate(p, m.ratio) };
  }
}

// Quem não leva a imagem junto pega ela de volta da malha de antes, pelo lugar.
function restoreUv(before: Poly, after: Poly): Poly {
  if (!before.uv || after.uv) return after;
  const kept = keepUV(writePoly(before, false, 180, "image"), writePoly(after, false, 180, "box"));
  return readPoly(kept, true).poly;
}

export interface ModResult {
  geometry: THREE.BufferGeometry;
  notes: { index: number; text: string; failed: boolean }[]; // número na lista, contando os desligados
}

interface Stage {
  poly: Poly;
  crease: number;
  notes: ModResult["notes"];
}

// Guardados: o resultado pronto e as etapas do caminho (mexer no último modificador não refaz os de cima).
const results = new Map<string, ModResult & { weight: number }>();
const stages = new Map<string, Stage & { weight: number }>();
const inUse = new Set<string>(); // o que a cena mostra agora nunca sai da memória
const finished = new WeakSet<THREE.BufferGeometry>();

function trim(map: Map<string, { weight: number }>, limit: number, keep?: Set<string>) {
  let total = 0;
  for (const v of map.values()) total += v.weight;
  for (const [k, v] of map) {
    if (total <= limit) return;
    if (keep?.has(k)) continue;
    map.delete(k);
    total -= v.weight;
  }
}

export interface ModSource {
  geometry: THREE.BufferGeometry;
  modifiers: Modifier[];
  flat: boolean;
  crease?: number;
  uv: UvMode;
}

const stageKey = (s: ModSource, n: number) => `${s.geometry.uuid}|${s.uv === "image" ? 1 : 0}|${s.crease ?? ""}|${JSON.stringify(s.modifiers.slice(0, n))}`;
const resultKey = (s: ModSource) => `${stageKey(s, s.modifiers.length)}|${s.flat ? 1 : 0}|${s.uv}`;

export function stageAt(s: ModSource, n: number): Stage {
  const key = stageKey(s, n);
  const hit = stages.get(key);
  if (hit) {
    stages.delete(key);
    stages.set(key, hit);
    return hit;
  }
  let made: Stage;
  if (!n) {
    const { poly, crease } = readPoly(s.geometry, s.uv === "image");
    made = { poly, crease: s.crease ?? crease, notes: [] };
  } else {
    const before = stageAt(s, n - 1);
    const m = s.modifiers[n - 1];
    made = before;
    if (!m.off)
      try {
        const { poly, note } = step(before.poly, m);
        assertRoom(polyTriangles(poly));
        let crease = before.crease;
        if (m.type === "subdivide" && m.smooth) crease = Math.max(crease, 75);
        if (m.type === "bevel") crease = m.segments > 1 ? Math.max(Math.min(crease, 120), 50) : Math.min(crease, 44);
        // Peça toda lisa que ganha parede ou emenda: a borda nova é quina viva.
        else if (m.type !== "subdivide" && crease > 80) crease = 80;
        made = { poly: restoreUv(before.poly, poly), crease, notes: note ? [...before.notes, { index: n, text: note, failed: false }] : before.notes };
      } catch (err) {
        made = { ...before, notes: [...before.notes, { index: n, text: err instanceof Error ? err.message : String(err), failed: true }] };
      }
  }
  stages.set(key, { ...made, weight: made.poly.f.length / 4 });
  trim(stages, 1_000_000, new Set([key]));
  return made;
}

export function evaluate(s: ModSource): ModResult {
  const key = resultKey(s);
  const hit = results.get(key);
  if (hit) {
    results.delete(key);
    results.set(key, hit);
    return hit;
  }
  const end = stageAt(s, s.modifiers.length);
  const geometry = writePoly(end.poly, s.flat, end.crease, s.uv);
  finished.add(geometry);
  const made = { geometry, notes: end.notes, weight: polyTriangles(end.poly) };
  // "Ainda carregando" não pode ficar guardado como resposta.
  if (canSimplify || !s.modifiers.some((m) => m.type === "decimate" && !m.off)) {
    results.set(key, made);
    trim(results, 2_000_000, new Set([key, ...inUse]));
  } else for (let n = 1; n <= s.modifiers.length; n++) stages.delete(stageKey(s, n));
  return made;
}

export const modsOf = (o: THREE.Object3D) => (o.userData.modifiers as Modifier[] | undefined) ?? [];
export const hasMods = (o: THREE.Object3D) => o instanceof THREE.Mesh && activeMods(modsOf(o)).length > 0 && !finished.has(o.geometry);

export function sourceOf(mesh: THREE.Mesh, modifiers = modsOf(mesh)): ModSource {
  const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.Material[];
  const look = mats[0]?.userData ?? {};
  return { geometry: mesh.geometry, modifiers, flat: Boolean(mesh.userData.flat), crease: mesh.userData.crease, uv: look.pictures || mesh.userData.uv ? "image" : look.texture ? "face" : "box" };
}

export const resultOf = (mesh: THREE.Mesh): ModResult => evaluate(sourceOf(mesh));

// A malha que aparece: a de origem, ou o resultado dos modificadores.
export const shownGeometry = (mesh: THREE.Mesh): THREE.BufferGeometry => (hasMods(mesh) ? resultOf(mesh).geometry : mesh.geometry);

// Faz uma conta (medir, apoiar, achar a superfície) com as peças do jeito que aparecem, e devolve tudo como estava.
export function asShown<T>(roots: THREE.Object3D | THREE.Object3D[], run: () => T): T {
  const swapped: [THREE.Mesh, THREE.BufferGeometry][] = [];
  for (const root of [roots].flat())
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !hasMods(o)) return;
      const src = o.geometry;
      o.geometry = shownGeometry(o);
      swapped.push([o, src]);
    });
  try {
    return run();
  } finally {
    for (const [o, src] of swapped) o.geometry = src;
  }
}

// Na cópia da cena que vai ser desenhada ou exportada.
export function applyModifiers(out: THREE.Object3D) {
  inUse.clear();
  out.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !hasMods(o)) return;
    const source = o.geometry.uuid;
    inUse.add(resultKey(sourceOf(o)));
    const r = resultOf(o);
    o.geometry = r.geometry;
    o.userData = { ...o.userData, modSource: source, ...(r.notes.length ? { modNotes: r.notes } : {}) };
  });
}

// Aplica os primeiros "upTo" modificadores ligados na malha de verdade. Os desligados e os de baixo continuam na lista.
export function bakeModifiers(mesh: THREE.Mesh, upTo = Infinity): boolean {
  const all = modsOf(mesh);
  const now = all.slice(0, upTo);
  if (!activeMods(now).length) return false;
  const src = sourceOf(mesh, now);
  const { geometry, notes } = evaluate(src);
  const failed = notes.find((n) => n.failed);
  if (failed) throw new Error(`O modificador ${failed.index} (${modLabels[now[failed.index - 1].type][0]}) não funcionou: ${failed.text}. Mude, desligue ou apague ele antes de aplicar`);
  const crease = stageAt(src, now.length).crease;
  const before = mesh.geometry;
  mesh.geometry = geometry.clone();
  carryWeights(before, mesh.geometry);
  if (mesh.userData.spec) mesh.userData.base = mesh.userData.spec.type;
  delete mesh.userData.spec;
  delete mesh.userData.polys;
  mesh.userData.shape = "mesh";
  if (crease < 180) mesh.userData.crease = crease;
  const rest = upTo === Infinity ? [] : [...now.filter((m) => m.off), ...all.slice(now.length)];
  if (rest.length) mesh.userData.modifiers = rest;
  else delete mesh.userData.modifiers;
  return true;
}

// Medidas da malha que chega no modificador número n (contando do zero).
export const extentAt = (mesh: THREE.Mesh, list: Modifier[], n: number): Extent => bounds(tidy(stageAt(sourceOf(mesh, list), n).poly));

export function fillDefaults(mesh: THREE.Mesh, asked: (Record<string, unknown> & { type: Modifier["type"]; on?: boolean })[]): Modifier[] {
  const list: Modifier[] = [];
  for (const { on, ...a } of asked) {
    const given = Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined));
    const need = Object.keys(defaultsFor(a.type, { min: [0, 0, 0], max: [1, 1, 1] }, given)).some((k) => given[k] === undefined);
    const base = need ? defaultsFor(a.type, extentAt(mesh, list, list.length), given) : {};
    list.push({ ...base, ...given, ...(on === false ? { off: true } : {}) } as Modifier);
  }
  return list;
}

// A mesma lista na peça espelhada. signs = eixos que viraram.
export function mirrorModifiers(list: Modifier[], signs: { x: number; y: number; z: number }): Modifier[] {
  const det = signs.x * signs.y * signs.z;
  return list.map((m): Modifier => {
    switch (m.type) {
      case "mirror":
        return signs[m.axis] < 0 ? { ...m, keep: m.keep === "+" ? "-" : "+", at: -m.at || 0 } : m;
      case "array":
        return { ...m, offset: [m.offset[0] * signs.x || 0, m.offset[1] * signs.y || 0, m.offset[2] * signs.z || 0] };
      case "radial": {
        const out = m.axis === "y" ? signs.z : signs.y;
        return { ...m, radius: m.radius * out, angle: m.angle * det * signs[m.axis] };
      }
      case "bend":
        return { ...m, angle: m.angle * signs[m.toward], pivot: signs[m.along] < 0 ? 1 - m.pivot : m.pivot };
      case "twist":
        return { ...m, angle: m.angle * det, pivot: signs[m.along] < 0 ? 1 - m.pivot : m.pivot };
      case "taper":
        return signs[m.along] < 0 ? { ...m, flip: !m.flip } : m;
      default:
        return m;
    }
  });
}

export function notesText(notes: ModResult["notes"], list: Modifier[]): string {
  return notes.map((n) => `${n.index}. ${modLabels[list[n.index - 1].type][0]}: ${n.failed ? "sem efeito, " : ""}${n.text}`).join("; ");
}
