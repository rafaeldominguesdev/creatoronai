import * as THREE from "three";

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

// Malha fechada e virada pra fora: toda aresta é usada nos dois sentidos. Plano, casca aberta e peça do avesso não escondem nada.
function closed(t: Float64Array, unit: number): boolean {
  const ids = new Map<string, number>();
  const id = (o: number) => {
    const k = `${Math.round(t[o] / unit)},${Math.round(t[o + 1] / unit)},${Math.round(t[o + 2] / unit)}`;
    let v = ids.get(k);
    if (v === undefined) ids.set(k, (v = ids.size));
    return v;
  };
  const edges = new Map<number, number>();
  for (let i = 0; i < t.length; i += 9) {
    const v = [id(i), id(i + 3), id(i + 6)];
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    for (let e = 0; e < 3; e++) {
      const [a, b] = [v[e], v[(e + 1) % 3]];
      const key = Math.min(a, b) * 67108864 + Math.max(a, b);
      edges.set(key, (edges.get(key) ?? 0) + (a < b ? 1 : -1));
    }
  }
  for (const n of edges.values()) if (n !== 0) return false;
  let volume = 0;
  for (let i = 0; i < t.length; i += 9)
    volume += t[i] * (t[i + 4] * t[i + 8] - t[i + 5] * t[i + 7]) + t[i + 1] * (t[i + 5] * t[i + 6] - t[i + 3] * t[i + 8]) + t[i + 2] * (t[i + 3] * t[i + 7] - t[i + 4] * t[i + 6]);
  return volume > 0;
}

class Solid {
  readonly box = new THREE.Box3();
  private cells: number[][];
  private n: number;
  private sy: number;
  private sz: number;
  constructor(private t: Float64Array) {
    for (let i = 0; i < t.length; i += 3) this.box.expandByPoint(new THREE.Vector3(t[i], t[i + 1], t[i + 2]));
    this.n = Math.min(128, Math.max(1, Math.ceil(Math.sqrt(t.length / 18))));
    const size = this.box.getSize(new THREE.Vector3());
    this.sy = this.n / (size.y || 1);
    this.sz = this.n / (size.z || 1);
    this.cells = Array.from({ length: this.n * this.n }, () => []);
    for (let i = 0; i < t.length; i += 9) {
      const [y0, y1] = [this.cy(Math.min(t[i + 1], t[i + 4], t[i + 7])), this.cy(Math.max(t[i + 1], t[i + 4], t[i + 7]))];
      const [z0, z1] = [this.cz(Math.min(t[i + 2], t[i + 5], t[i + 8])), this.cz(Math.max(t[i + 2], t[i + 5], t[i + 8]))];
      for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) this.cells[y * this.n + z].push(i);
    }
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
    let turns = 0;
    for (const i of this.cells[this.cy(y) * this.n + this.cz(z)]) {
      const ay = t[i + 1] - y, az = t[i + 2] - z, by = t[i + 4] - y, bz = t[i + 5] - z, cy = t[i + 7] - y, cz = t[i + 8] - z;
      const u = by * cz - bz * cy, v = cy * az - cz * ay, w = ay * bz - az * by;
      const all = u + v + w;
      if (all === 0 || !((u >= 0 && v >= 0 && w >= 0) || (u <= 0 && v <= 0 && w <= 0))) continue;
      if ((u * t[i] + v * t[i + 3] + w * t[i + 6]) / all > x) turns += all > 0 ? 1 : -1;
    }
    return turns !== 0;
  }
}

const SAMPLES: [number, number, number][] = [];
for (let i = 0; i <= 5; i++) for (let j = 0; j <= 5 - i; j++) SAMPLES.push([i / 5, j / 5, (5 - i - j) / 5]);

// Devolve, por peça, o índice só com as faces que aparecem (null = nada mudou).
export function visibleFaces(pieces: Piece[]): { index: (number[] | null)[]; removed: number } {
  const all = new THREE.Box3();
  const tris = pieces.map((p) => triangles(p.geo));
  const boxes = tris.map((t) => new THREE.Box3().setFromArray(t as unknown as number[]));
  for (const b of boxes) all.union(b);
  const diag = all.getSize(new THREE.Vector3()).length();
  const eps = Math.max(2e-5, diag * 2e-6);
  const solids = pieces.map((p, i) => (p.solid && closed(tris[i], Math.max(1e-6, diag * 1e-7)) ? new Solid(tris[i]) : null));
  let removed = 0;
  const index = pieces.map((p, k) => {
    const near = solids.filter((s, i) => s && i !== k && s.box.clone().expandByScalar(eps).intersectsBox(boxes[k])) as Solid[];
    if (p.keep || !near.length) return null;
    const t = tris[k];
    const keep: number[] = [];
    let cut = 0;
    for (let i = 0; i < t.length; i += 9) {
      const e1 = [t[i + 3] - t[i], t[i + 4] - t[i + 1], t[i + 5] - t[i + 2]];
      const e2 = [t[i + 6] - t[i], t[i + 7] - t[i + 1], t[i + 8] - t[i + 2]];
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const len = Math.hypot(n[0], n[1], n[2]);
      const hidden =
        len > 0 &&
        near.some((s) =>
          SAMPLES.every(([a, b, c]) => {
            // Puxa um nada pro centro da face, pra ponta em cima da borda da outra peça não confundir.
            const m = 0.002;
            const [wa, wb, wc] = [a * (1 - m) + m * 0.3331, b * (1 - m) + m * 0.3337, c * (1 - m) + m * 0.3332];
            return s.contains(
              t[i] * wa + t[i + 3] * wb + t[i + 6] * wc + (n[0] / len) * eps,
              t[i + 1] * wa + t[i + 4] * wb + t[i + 7] * wc + (n[1] / len) * eps,
              t[i + 2] * wa + t[i + 5] * wb + t[i + 8] * wc + (n[2] / len) * eps,
            );
          }),
        );
      if (hidden) cut++;
      else for (let c = 0; c < 3; c++) keep.push(p.geo.index ? p.geo.index.getX(i / 3 + c) : i / 3 + c);
    }
    removed += cut;
    return cut ? keep : null;
  });
  return { index, removed };
}
