import * as THREE from "three";
import { atOnce } from "./slices.js";

// Acha as faces que ninguém vê: as que encostam em outra peça sólida ou ficam enterradas nela.
// Pra cada face, pontos logo na frente dela precisam estar todos dentro de uma mesma peça fechada e opaca.
export interface Piece {
  geo: THREE.BufferGeometry;
  solid: boolean;
  // Esconde as outras, mas fica inteira.
  keep?: boolean;
}

function triangles(geo: THREE.BufferGeometry): Float64Array {
  const pos = geo.getAttribute("position");
  const n = geo.index ? geo.index.count : pos.count;
  const out = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = geo.index ? geo.index.getX(i) : i;
    out[i * 3] = pos.getX(v);
    out[i * 3 + 1] = pos.getY(v);
    out[i * 3 + 2] = pos.getZ(v);
  }
  return out;
}

// Tabela de números compacta: três inteiros por entrada, guardando um valor. Um Map com texto custa muito mais.
class Table {
  private slot: Int32Array;
  private keys: Float64Array;
  private mask: number;
  readonly value: Int32Array;
  size = 0;
  constructor(max: number) {
    let n = 16;
    while (n < max * 2) n *= 2;
    this.mask = n - 1;
    this.slot = new Int32Array(n).fill(-1);
    this.keys = new Float64Array(max * 3);
    this.value = new Int32Array(max);
  }
  // Número da entrada, criada se ainda não existe.
  at(a: number, b: number, c: number): number {
    const k = this.keys;
    let h = Math.imul(a | 0, 73856093) ^ Math.imul(b | 0, 19349663) ^ Math.imul(c | 0, 83492791);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = (h ^ (h >>> 13)) & this.mask;
    for (let e = this.slot[h]; e >= 0; e = this.slot[(h = (h + 1) & this.mask)]) if (k[e * 3] === a && k[e * 3 + 1] === b && k[e * 3 + 2] === c) return e;
    const e = (this.slot[h] = this.size++);
    k[e * 3] = a;
    k[e * 3 + 1] = b;
    k[e * 3 + 2] = c;
    return e;
  }
}

// Malha fechada e virada pra fora: toda aresta é usada nos dois sentidos. Plano, casca aberta e peça do avesso não escondem nada.
function closed(t: Float64Array, unit: number): boolean {
  const corners = t.length / 3;
  const points = new Table(corners);
  const ids = new Int32Array(corners);
  for (let i = 0; i < corners; i++) ids[i] = points.at(Math.round(t[i * 3] / unit), Math.round(t[i * 3 + 1] / unit), Math.round(t[i * 3 + 2] / unit));
  const edges = new Table(corners);
  for (let i = 0; i < corners; i += 3) {
    const v0 = ids[i], v1 = ids[i + 1], v2 = ids[i + 2];
    if (v0 === v1 || v1 === v2 || v0 === v2) continue;
    edges.value[edges.at(Math.min(v0, v1), Math.max(v0, v1), 0)] += v0 < v1 ? 1 : -1;
    edges.value[edges.at(Math.min(v1, v2), Math.max(v1, v2), 0)] += v1 < v2 ? 1 : -1;
    edges.value[edges.at(Math.min(v2, v0), Math.max(v2, v0), 0)] += v2 < v0 ? 1 : -1;
  }
  for (let i = 0; i < edges.size; i++) if (edges.value[i] !== 0) return false;
  let volume = 0;
  for (let i = 0; i < t.length; i += 9)
    volume += t[i] * (t[i + 4] * t[i + 8] - t[i + 5] * t[i + 7]) + t[i + 1] * (t[i + 5] * t[i + 6] - t[i + 3] * t[i + 8]) + t[i + 2] * (t[i + 3] * t[i + 7] - t[i + 4] * t[i + 6]);
  return volume > 0;
}

class Solid {
  // Triângulos de cada quadradinho (visto de lado), do que vai mais longe em +X pro mais perto.
  private start: Int32Array;
  private list: Int32Array;
  private far: Float64Array;
  private n: number;
  private sy: number;
  private sz: number;
  constructor(private t: Float64Array, readonly box: THREE.Box3) {
    const n = (this.n = Math.min(384, Math.max(1, Math.ceil(Math.sqrt(t.length / 2.25)))));
    const size = box.getSize(new THREE.Vector3());
    this.sy = n / (size.y || 1);
    this.sz = n / (size.z || 1);
    const count = t.length / 9;
    const reach = new Float64Array(count);
    const order = new Uint32Array(count);
    for (let k = 0; k < count; k++) {
      // Folga pro arredondamento da conta do ponto de encontro.
      const [a, b, c] = [t[k * 9], t[k * 9 + 3], t[k * 9 + 6]];
      reach[k] = Math.max(a, b, c) + (Math.abs(a) + Math.abs(b) + Math.abs(c)) * 1e-9;
      order[k] = k;
    }
    order.sort((a, b) => reach[b] - reach[a]);
    this.start = new Int32Array(n * n + 1);
    const each = (visit: (cell: number, k: number) => void) => {
      for (const k of order) {
        const i = k * 9;
        const y0 = this.cy(Math.min(t[i + 1], t[i + 4], t[i + 7])), y1 = this.cy(Math.max(t[i + 1], t[i + 4], t[i + 7]));
        const z0 = this.cz(Math.min(t[i + 2], t[i + 5], t[i + 8])), z1 = this.cz(Math.max(t[i + 2], t[i + 5], t[i + 8]));
        for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) visit(y * n + z, k);
      }
    };
    each((cell) => this.start[cell + 1]++);
    for (let c = 0; c < n * n; c++) this.start[c + 1] += this.start[c];
    const fill = this.start.slice();
    this.list = new Int32Array(this.start[n * n]);
    this.far = new Float64Array(this.list.length);
    each((cell, k) => {
      this.far[fill[cell]] = reach[k];
      this.list[fill[cell]++] = k * 9;
    });
  }
  private cy(y: number) {
    return Math.min(this.n - 1, Math.max(0, Math.floor((y - this.box.min.y) * this.sy)));
  }
  private cz(z: number) {
    return Math.min(this.n - 1, Math.max(0, Math.floor((z - this.box.min.z) * this.sz)));
  }
  // Conta quantas voltas a superfície dá em torno do ponto, com um raio na direção +X.
  contains(x: number, y: number, z: number): boolean {
    const { min, max } = this.box;
    if (x <= min.x || x >= max.x || y <= min.y || y >= max.y || z <= min.z || z >= max.z) return false;
    const t = this.t;
    const cell = this.cy(y) * this.n + this.cz(z);
    let turns = 0;
    for (let k = this.start[cell], end = this.start[cell + 1]; k < end && this.far[k] >= x; k++) {
      const i = this.list[k];
      const ay = t[i + 1] - y, az = t[i + 2] - z, by = t[i + 4] - y, bz = t[i + 5] - z, cy = t[i + 7] - y, cz = t[i + 8] - z;
      const u = by * cz - bz * cy, v = cy * az - cz * ay, w = ay * bz - az * by;
      const all = u + v + w;
      if (all === 0 || !((u >= 0 && v >= 0 && w >= 0) || (u <= 0 && v <= 0 && w <= 0))) continue;
      if ((u * t[i] + v * t[i + 3] + w * t[i + 6]) / all > x) turns += all > 0 ? 1 : -1;
    }
    return turns !== 0;
  }
}

// Pontos da face, puxados um nada pro centro: a ponta em cima da borda da outra peça não confunde.
const SAMPLES: [number, number, number][] = [];
const PULL = 0.002;
for (let i = 0; i <= 5; i++)
  for (let j = 0; j <= 5 - i; j++) SAMPLES.push([(i / 5) * (1 - PULL) + PULL * 0.3331, (j / 5) * (1 - PULL) + PULL * 0.3337, ((5 - i - j) / 5) * (1 - PULL) + PULL * 0.3332]);

// Um trecho das faces de uma peça: as que aparecem vão pra "keep"; devolve quantas ficaram de fora.
function scan(geo: THREE.BufferGeometry, t: Float64Array, from: number, to: number, near: Solid[], eps: number, keep: number[]): number {
  let cut = 0;
  for (let i = from; i < to; i += 9) {
    const e1 = [t[i + 3] - t[i], t[i + 4] - t[i + 1], t[i + 5] - t[i + 2]];
    const e2 = [t[i + 6] - t[i], t[i + 7] - t[i + 1], t[i + 8] - t[i + 2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const len = Math.hypot(n[0], n[1], n[2]);
    const ox = (n[0] / len) * eps, oy = (n[1] / len) * eps, oz = (n[2] / len) * eps;
    const covers = (s: Solid) => {
      for (const [wa, wb, wc] of SAMPLES)
        if (!s.contains(t[i] * wa + t[i + 3] * wb + t[i + 6] * wc + ox, t[i + 1] * wa + t[i + 4] * wb + t[i + 7] * wc + oy, t[i + 2] * wa + t[i + 5] * wb + t[i + 8] * wc + oz)) return false;
      return true;
    };
    let hidden = false;
    for (let s = 0; len > 0 && s < near.length && !hidden; s++) {
      hidden = covers(near[s]);
      // A face do lado costuma estar dentro da mesma peça: ela vira a primeira da fila.
      if (hidden && s) near.unshift(...near.splice(s, 1));
    }
    if (hidden) cut++;
    else for (let c = 0; c < 3; c++) keep.push(geo.index ? geo.index.getX(i / 3 + c) : i / 3 + c);
  }
  return cut;
}

// Devolve, por peça, o índice só com as faces que aparecem (null = nada mudou).
export interface Seen {
  index: (number[] | null)[];
  removed: number;
}
export const visibleFaces = (pieces: Piece[]): Seen => atOnce(findVisible(pieces));

// A mesma conta, com paradas no caminho (slices.ts).
export function* findVisible(pieces: Piece[]): Generator<void, Seen> {
  const all = new THREE.Box3();
  const tris = pieces.map((p) => triangles(p.geo));
  const boxes = tris.map((t) => new THREE.Box3().setFromArray(t as unknown as number[]));
  for (const b of boxes) all.union(b);
  const diag = all.getSize(new THREE.Vector3()).length();
  const eps = Math.max(2e-5, diag * 2e-6);
  const solids: (Solid | null)[] = [];
  for (const [i, p] of pieces.entries()) {
    solids.push(p.solid && closed(tris[i], Math.max(1e-6, diag * 1e-7)) ? new Solid(tris[i], boxes[i]) : null);
    yield;
  }
  let removed = 0;
  const index: (number[] | null)[] = [];
  for (const [k, p] of pieces.entries()) {
    const near = solids.filter((s, i) => s && i !== k && s.box.clone().expandByScalar(eps).intersectsBox(boxes[k])) as Solid[];
    if (p.keep || !near.length) {
      index.push(null);
      continue;
    }
    const t = tris[k];
    const keep: number[] = [];
    let cut = 0;
    for (let i = 0; i < t.length; i += 18432) {
      cut += scan(p.geo, t, i, Math.min(t.length, i + 18432), near, eps, keep);
      yield;
    }
    removed += cut;
    index.push(cut ? keep : null);
  }
  return { index, removed };
}
