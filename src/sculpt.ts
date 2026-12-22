import * as THREE from "three";
import { Bvh } from "./bvh.js";

// Escultura com pincel. A janela e a IA usam este mesmo código: a janela vê ao vivo, e o app refaz o mesmo traço pra gravar.

export const brushes = ["draw", "inflate", "smooth", "flatten", "crease", "grab"] as const;
export type Brush = (typeof brushes)[number];
export interface SculptStroke {
  brush: Brush;
  // Pontos no mundo, em metros. No "grab": de onde pega e até onde leva.
  points: [number, number, number][];
  size: number;
  strength: number;
  invert?: boolean;
  mirror?: "x" | "y" | "z" | null;
}

type P3 = [number, number, number];
const TOL = 1e-5;
export const round5 = (n: number) => Math.round(n * 1e5) / 1e5 || 0;

// Junta os vértices que estão no mesmo lugar. Devolve o número do ponto de cada vértice da malha.
function weld(pos: ArrayLike<number>, n: number): { of: Uint32Array; count: number } {
  const of = new Uint32Array(n);
  const g = TOL * 4;
  let bits = 4;
  while (1 << bits < n * 2) bits++;
  const table = new Int32Array(1 << bits).fill(-1);
  const next = new Int32Array(n).fill(-1);
  const mask = (1 << bits) - 1;
  const hash = (x: number, y: number, z: number) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & mask;
  const first = new Uint32Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    const [x0, x1] = [Math.floor((x - TOL) / g), Math.floor((x + TOL) / g)];
    const [y0, y1] = [Math.floor((y - TOL) / g), Math.floor((y + TOL) / g)];
    const [z0, z1] = [Math.floor((z - TOL) / g), Math.floor((z + TOL) / g)];
    let found = -1;
    for (let a = x0; a <= x1 && found < 0; a++)
      for (let b = y0; b <= y1 && found < 0; b++)
        for (let c = z0; c <= z1 && found < 0; c++)
          for (let k = table[hash(a, b, c)]; k >= 0; k = next[k]) {
            const r = first[k] * 3;
            if (Math.abs(pos[r] - x) <= TOL && Math.abs(pos[r + 1] - y) <= TOL && Math.abs(pos[r + 2] - z) <= TOL) {
              found = k;
              break;
            }
          }
    if (found < 0) {
      found = count++;
      first[found] = i;
      const h = hash(Math.floor(x / g), Math.floor(y / g), Math.floor(z / g));
      next[found] = table[h];
      table[h] = found;
    }
    of[i] = found;
  }
  return { of, count };
}

// Listas de tamanhos diferentes guardadas numa fila só: from[i]..from[i+1] são os itens de i.
function lists(of: ArrayLike<number>, count: number): { from: Uint32Array; items: Uint32Array } {
  const from = new Uint32Array(count + 1);
  for (let i = 0; i < of.length; i++) from[of[i] + 1]++;
  for (let i = 0; i < count; i++) from[i + 1] += from[i];
  const at = from.slice();
  const items = new Uint32Array(of.length);
  for (let i = 0; i < of.length; i++) items[at[of[i]]++] = i;
  return { from, items };
}

export class SculptMesh {
  readonly count: number;
  // Posição no mundo de cada ponto já sem repetição.
  readonly pos: Float64Array;
  private normal: Float32Array;
  private tris: Uint32Array;
  private raw: { from: Uint32Array; items: Uint32Array };
  private corners: { from: Uint32Array; items: Uint32Array };
  // Vértices do mesmo ponto que dividem a mesma normal: quina viva continua viva, face reta continua reta.
  private side: Uint32Array;
  private sideCorners: { from: Uint32Array; items: Uint32Array };
  private open: Uint8Array;
  private bvh: Bvh;
  private mark: Uint32Array;
  private stamp = 0;
  private triMark: Uint32Array;
  private inverse = new THREE.Matrix4();
  private toLocalNormal = new THREE.Matrix3();
  // Pontos mexidos que ainda não foram escritos na malha.
  private pending: number[] = [];
  private pendingMark: Uint8Array;

  constructor(public geometry: THREE.BufferGeometry, readonly matrix: THREE.Matrix4) {
    const p = geometry.getAttribute("position");
    const n = p.count;
    const { of, count } = weld(p.array, n);
    this.count = count;
    this.raw = lists(of, count);
    const corners = geometry.index ? geometry.index.count : n;
    this.tris = new Uint32Array(corners);
    const rawTri = new Uint32Array(corners);
    for (let i = 0; i < corners; i++) this.tris[i] = of[(rawTri[i] = geometry.index ? geometry.index.getX(i) : i)];
    this.corners = lists(this.tris, count);
    this.pos = new Float64Array(count * 3);
    this.normal = new Float32Array(count * 3);
    this.mark = new Uint32Array(count);
    this.triMark = new Uint32Array(corners / 3);
    this.pendingMark = new Uint8Array(count);
    this.inverse.copy(matrix).invert();
    // Normal volta pro espaço da peça pela transposta da matriz.
    this.toLocalNormal.setFromMatrix4(matrix).transpose();
    this.read();

    // Normais iguais no mesmo ponto formam um lado só.
    const nor = geometry.getAttribute("normal").array;
    this.side = new Uint32Array(n);
    let sides = 0;
    for (let v = 0; v < count; v++) {
      const [a, b] = [this.raw.from[v], this.raw.from[v + 1]];
      for (let i = a; i < b; i++) {
        const r = this.raw.items[i];
        let twin = -1;
        for (let j = a; j < i && twin < 0; j++) {
          const q = this.raw.items[j];
          if (nor[r * 3] * nor[q * 3] + nor[r * 3 + 1] * nor[q * 3 + 1] + nor[r * 3 + 2] * nor[q * 3 + 2] > 0.9995) twin = q;
        }
        this.side[r] = twin < 0 ? sides++ : this.side[twin];
      }
    }
    const sideCorner = new Uint32Array(corners);
    for (let i = 0; i < corners; i++) sideCorner[i] = this.side[rawTri[i]];
    this.sideCorners = lists(sideCorner, sides);

    // Borda aberta: vizinho que aparece num triângulo só.
    this.open = new Uint8Array(count);
    const seen = new Uint32Array(count);
    const times = new Uint8Array(count);
    for (let v = 0; v < count; v++) {
      const near: number[] = [];
      for (let i = this.corners.from[v]; i < this.corners.from[v + 1]; i++) {
        const c = this.corners.items[i];
        const t = c - (c % 3);
        for (let k = 0; k < 3; k++) {
          const u = this.tris[t + k];
          if (u === v) continue;
          if (seen[u] !== v + 1) {
            seen[u] = v + 1;
            times[u] = 0;
            near.push(u);
          }
          times[u]++;
        }
      }
      if (near.some((u) => times[u] === 1)) this.open[v] = 1;
    }
    for (let v = 0; v < count; v++) this.normalOf(v);
    this.bvh = new Bvh(this.pos, this.tris);
  }

  // Lê as posições da malha pro mundo.
  private read() {
    const p = this.geometry.getAttribute("position").array;
    const e = this.matrix.elements;
    for (let v = 0; v < this.count; v++) {
      const r = this.raw.items[this.raw.from[v]] * 3;
      const [x, y, z] = [p[r], p[r + 1], p[r + 2]];
      for (let c = 0; c < 3; c++) this.pos[v * 3 + c] = e[c] * x + e[4 + c] * y + e[8 + c] * z + e[12 + c];
    }
  }

  // Passa a trabalhar noutra malha de mesmo desenho (a que voltou do app). false = é outra malha, tem que começar de novo.
  adopt(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4): boolean {
    const [a, b] = [this.geometry, geometry];
    if (!matrix.equals(this.matrix) || a.getAttribute("position").count !== b.getAttribute("position").count || Boolean(a.index) !== Boolean(b.index)) return false;
    if (a.index && b.index && a.index !== b.index) {
      const [x, y] = [a.index.array, b.index.array];
      if (x.length !== y.length) return false;
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    }
    const [x, y] = [a.getAttribute("position").array, b.getAttribute("position").array];
    let far = 0;
    for (let i = 0; i < x.length; i++) far = Math.max(far, Math.abs(x[i] - y[i]));
    this.geometry = geometry;
    if (far > 1e-6) {
      // Mesma malha noutra forma (desfazer): só as posições mudam. Pontos que se separaram pedem recomeço.
      for (let v = 0; v < this.count; v++) {
        const r = this.raw.items[this.raw.from[v]] * 3;
        for (let i = this.raw.from[v] + 1; i < this.raw.from[v + 1]; i++) {
          const q = this.raw.items[i] * 3;
          if (Math.abs(y[r] - y[q]) + Math.abs(y[r + 1] - y[q + 1]) + Math.abs(y[r + 2] - y[q + 2]) > TOL * 3) return false;
        }
      }
      this.read();
      for (let v = 0; v < this.count; v++) this.normalOf(v);
      this.bvh = new Bvh(this.pos, this.tris);
    }
    return true;
  }

  private normalOf(v: number) {
    const { pos, tris } = this;
    let [x, y, z] = [0, 0, 0];
    for (let i = this.corners.from[v]; i < this.corners.from[v + 1]; i++) {
      const c = this.corners.items[i];
      const t = c - (c % 3);
      const [a, b, d] = [tris[t] * 3, tris[t + 1] * 3, tris[t + 2] * 3];
      const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2];
      const e2x = pos[d] - pos[a], e2y = pos[d + 1] - pos[a + 1], e2z = pos[d + 2] - pos[a + 2];
      x += e1y * e2z - e1z * e2y;
      y += e1z * e2x - e1x * e2z;
      z += e1x * e2y - e1y * e2x;
    }
    const l = Math.hypot(x, y, z) || 1;
    this.normal[v * 3] = x / l;
    this.normal[v * 3 + 1] = y / l;
    this.normal[v * 3 + 2] = z / l;
  }

  raycast(o: THREE.Vector3, d: THREE.Vector3): THREE.Vector3 | null {
    const h = this.bvh.raycast([o.x, o.y, o.z], [d.x, d.y, d.z], Infinity, (t) => this.facing(t, d) < 0);
    return h && o.clone().addScaledVector(d, h.t);
  }
  private facing(t: number, d: THREE.Vector3): number {
    const n = this.faceNormal(t);
    return n[0] * d.x + n[1] * d.y + n[2] * d.z;
  }
  private faceNormal(t: number): P3 {
    const { pos, tris } = this;
    const [a, b, d] = [tris[t * 3] * 3, tris[t * 3 + 1] * 3, tris[t * 3 + 2] * 3];
    const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2];
    const e2x = pos[d] - pos[a], e2y = pos[d + 1] - pos[a + 1], e2z = pos[d + 2] - pos[a + 2];
    const [x, y, z] = [e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x];
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  }
  nearest(p: P3) {
    const h = this.bvh.nearest(p);
    return h && { point: h.point, distance: h.distance, normal: this.faceNormal(h.tri) };
  }

  // Pontos dentro da bola.
  ball(c: P3, r: number): number[] {
    const s = ++this.stamp;
    const out: number[] = [];
    this.bvh.sphere(c[0], c[1], c[2], r, (t) => {
      for (let k = 0; k < 3; k++) {
        const v = this.tris[t * 3 + k];
        if (this.mark[v] === s) continue;
        this.mark[v] = s;
        const [x, y, z] = [this.pos[v * 3] - c[0], this.pos[v * 3 + 1] - c[1], this.pos[v * 3 + 2] - c[2]];
        if (x * x + y * y + z * z < r * r) out.push(v);
      }
    });
    return out;
  }
  normalAt(v: number): P3 {
    return [this.normal[v * 3], this.normal[v * 3 + 1], this.normal[v * 3 + 2]];
  }
  // Média dos vizinhos. Ponto da borda aberta só olha pra borda, senão ela encolheria.
  around(v: number, out: Float64Array, at: number) {
    let [x, y, z, n] = [0, 0, 0, 0];
    const edge = this.open[v];
    for (let i = this.corners.from[v]; i < this.corners.from[v + 1]; i++) {
      const c = this.corners.items[i];
      const t = c - (c % 3);
      for (let k = 0; k < 3; k++) {
        const u = this.tris[t + k];
        if (u === v || (edge && !this.open[u])) continue;
        x += this.pos[u * 3];
        y += this.pos[u * 3 + 1];
        z += this.pos[u * 3 + 2];
        n++;
      }
    }
    if (!n) return void out.set([this.pos[v * 3], this.pos[v * 3 + 1], this.pos[v * 3 + 2]], at);
    out[at] = x / n;
    out[at + 1] = y / n;
    out[at + 2] = z / n;
  }

  // Depois de mexer em pos: refaz normais e caixas só do que mudou.
  moved(verts: number[]) {
    const s = ++this.stamp;
    const tris: number[] = [];
    const ring: number[] = [];
    for (const v of verts)
      for (let i = this.corners.from[v]; i < this.corners.from[v + 1]; i++) {
        const t = (this.corners.items[i] / 3) | 0;
        if (this.triMark[t] === s) continue;
        this.triMark[t] = s;
        tris.push(t);
        for (let k = 0; k < 3; k++) {
          const u = this.tris[t * 3 + k];
          if (this.mark[u] === s) continue;
          this.mark[u] = s;
          ring.push(u);
        }
      }
    this.bvh.refit(tris);
    for (const v of ring) {
      this.normalOf(v);
      if (!this.pendingMark[v]) {
        this.pendingMark[v] = 1;
        this.pending.push(v);
      }
    }
  }

  // Escreve na malha o que mudou. Devolve os vértices escritos, pra mandar só eles pra placa de vídeo.
  flush(): number[] {
    const p = this.geometry.getAttribute("position").array as Float32Array;
    const n = this.geometry.getAttribute("normal").array as Float32Array;
    const e = this.inverse.elements;
    const m = this.toLocalNormal.elements;
    const flip = this.matrix.determinant() < 0 ? -1 : 1;
    const out: number[] = [];
    for (const v of this.pending) {
      this.pendingMark[v] = 0;
      const [x, y, z] = [this.pos[v * 3], this.pos[v * 3 + 1], this.pos[v * 3 + 2]];
      const [lx, ly, lz] = [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]];
      const [a, b] = [this.raw.from[v], this.raw.from[v + 1]];
      for (let i = a; i < b; i++) {
        const r = this.raw.items[i];
        out.push(r);
        p[r * 3] = lx;
        p[r * 3 + 1] = ly;
        p[r * 3 + 2] = lz;
        const s = this.side[r];
        // O mesmo lado já feito por um vértice anterior deste ponto.
        let twin = -1;
        for (let j = a; j < i && twin < 0; j++) if (this.side[this.raw.items[j]] === s) twin = this.raw.items[j];
        if (twin >= 0) {
          n[r * 3] = n[twin * 3];
          n[r * 3 + 1] = n[twin * 3 + 1];
          n[r * 3 + 2] = n[twin * 3 + 2];
          continue;
        }
        const w = this.sideNormal(s);
        const [nx, ny, nz] = [m[0] * w[0] + m[3] * w[1] + m[6] * w[2], m[1] * w[0] + m[4] * w[1] + m[7] * w[2], m[2] * w[0] + m[5] * w[1] + m[8] * w[2]];
        const l = (Math.hypot(nx, ny, nz) || 1) * flip;
        n[r * 3] = nx / l;
        n[r * 3 + 1] = ny / l;
        n[r * 3 + 2] = nz / l;
      }
    }
    this.pending.length = 0;
    return out;
  }
  private sideNormal(s: number): P3 {
    const { pos, tris } = this;
    let [x, y, z] = [0, 0, 0];
    for (let i = this.sideCorners.from[s]; i < this.sideCorners.from[s + 1]; i++) {
      const c = this.sideCorners.items[i];
      const t = c - (c % 3);
      const [a, b, d] = [tris[t] * 3, tris[t + 1] * 3, tris[t + 2] * 3];
      const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2];
      const e2x = pos[d] - pos[a], e2y = pos[d + 1] - pos[a + 1], e2z = pos[d + 2] - pos[a + 2];
      x += e1y * e2z - e1z * e2y;
      y += e1z * e2x - e1x * e2z;
      z += e1x * e2y - e1y * e2x;
    }
    return [x, y, z];
  }
}

// Um traço em andamento. A janela chama add a cada movimento do mouse; a IA manda todos os pontos de uma vez.
export class Stroke {
  moved = new Set<number>();
  missed = 0;
  private last: P3 | null = null;
  private left = 0;
  private flipM: THREE.Matrix4 | null = null;
  private held: { v: number; from: P3; w: number; side: number }[] | null = null;
  private start: P3 = [0, 0, 0];

  constructor(private mesh: SculptMesh, private o: Omit<SculptStroke, "points">) {
    if (o.mirror) {
      const s = new THREE.Vector3(o.mirror === "x" ? -1 : 1, o.mirror === "y" ? -1 : 1, o.mirror === "z" ? -1 : 1);
      this.flipM = mesh.matrix.clone().multiply(new THREE.Matrix4().makeScale(s.x, s.y, s.z)).multiply(mesh.matrix.clone().invert());
    }
  }

  private twin(p: P3): P3 {
    return new THREE.Vector3(...p).applyMatrix4(this.flipM!).toArray();
  }

  add(p: P3) {
    if (this.o.brush === "grab") return this.grab(p);
    const step = this.o.size * 0.25;
    if (!this.last) {
      this.last = p;
      this.left = step;
      return this.dab(p);
    }
    const from = this.last;
    const length = Math.hypot(p[0] - from[0], p[1] - from[1], p[2] - from[2]);
    let at = this.left;
    for (; at <= length; at += step) {
      const k = at / length;
      this.dab([from[0] + (p[0] - from[0]) * k, from[1] + (p[1] - from[1]) * k, from[2] + (p[2] - from[2]) * k]);
    }
    this.left = at - length;
    this.last = p;
  }

  private dab(p: P3) {
    const { mesh, o } = this;
    const R = o.size;
    const spots: { c: P3; n: P3 }[] = [];
    for (const q of this.flipM ? [p, this.twin(p)] : [p]) {
      const hit = mesh.nearest(q);
      if (!hit || hit.distance > R) continue;
      // Peça igual dos dois lados: o centro do outro lado é o espelho exato, sem a diferença de como cada triângulo foi cortado.
      const same = spots.length ? this.twin(spots[0].c) : null;
      const off = same ? Math.hypot(same[0] - hit.point[0], same[1] - hit.point[1], same[2] - hit.point[2]) : Infinity;
      spots.push({ c: same && off < R * 0.03 ? same : hit.point, n: hit.normal });
    }
    if (!spots.length) return void this.missed++;
    const verts: number[] = [];
    const weight: number[] = [];
    const home: number[] = [];
    // Pontos em cima do plano do espelho não podem sair dele.
    const onPlane: number[] = [];
    for (const [i, s] of spots.entries()) {
      const found = mesh.ball(s.c, R);
      // Direção do pincel: a média das normais do lado que ele encosta.
      let n: P3 = [0, 0, 0];
      for (const v of found) {
        const vn = mesh.normalAt(v);
        if (vn[0] * s.n[0] + vn[1] * s.n[1] + vn[2] * s.n[2] <= 0) continue;
        const f = fall(this.far(v, s.c) / R);
        n = [n[0] + vn[0] * f, n[1] + vn[1] * f, n[2] + vn[2] * f];
      }
      const l = Math.hypot(...n);
      if (l > 1e-9) s.n = [n[0] / l, n[1] / l, n[2] / l];
      for (const v of found) {
        const d = this.far(v, s.c);
        // No espelho, cada ponto obedece só ao pincel mais perto: no meio não dobra a força.
        if (spots.length > 1) {
          const other = this.far(v, spots[1 - i].c);
          const middle = Math.abs(other - d) < R * 0.02 && this.onMirror(v);
          if (middle ? i === 1 : other < d) continue;
          if (middle) onPlane.push(v);
        }
        const vn = mesh.normalAt(v);
        // O outro lado de uma peça fina não se mexe.
        if (vn[0] * s.n[0] + vn[1] * s.n[1] + vn[2] * s.n[2] < -0.25) continue;
        verts.push(v);
        weight.push(fall(d / R));
        home.push(i);
      }
    }
    if (!verts.length) return;
    this.apply(spots, verts, weight, home);
    for (const v of onPlane) {
      const at = v * 3;
      const q = this.twin([mesh.pos[at], mesh.pos[at + 1], mesh.pos[at + 2]]);
      for (let c = 0; c < 3; c++) mesh.pos[at + c] = (mesh.pos[at + c] + q[c]) / 2;
    }
    for (const v of verts) this.moved.add(v);
    mesh.moved(verts);
  }

  private onMirror(v: number): boolean {
    const p = this.mesh.pos;
    const q = this.twin([p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]);
    return Math.hypot(q[0] - p[v * 3], q[1] - p[v * 3 + 1], q[2] - p[v * 3 + 2]) < this.o.size * 2e-3;
  }

  private far(v: number, c: P3) {
    const p = this.mesh.pos;
    return Math.hypot(p[v * 3] - c[0], p[v * 3 + 1] - c[1], p[v * 3 + 2] - c[2]);
  }

  private apply(spots: { c: P3; n: P3 }[], verts: number[], weight: number[], home: number[]) {
    const { mesh, o } = this;
    const p = mesh.pos;
    const sign = o.invert ? -1 : 1;
    const push = o.size * 0.12 * o.strength;
    if (o.brush === "draw" || o.brush === "inflate") {
      const list = o.brush === "inflate" ? verts.map((v) => mesh.normalAt(v)) : null;
      verts.forEach((v, i) => {
        const n = list ? list[i] : spots[home[i]].n;
        for (let c = 0; c < 3; c++) p[v * 3 + c] += n[c] * push * weight[i] * sign;
      });
      return;
    }
    if (o.brush === "smooth") {
      const to = new Float64Array(verts.length * 3);
      for (let round = 0; round < 2; round++) {
        verts.forEach((v, i) => mesh.around(v, to, i * 3));
        verts.forEach((v, i) => {
          for (let c = 0; c < 3; c++) p[v * 3 + c] += (to[i * 3 + c] - p[v * 3 + c]) * weight[i] * o.strength * 0.8;
        });
      }
      return;
    }
    if (o.brush === "flatten") {
      // Plano na altura média do que o pincel alcança.
      const level = spots.map(() => [0, 0]);
      const height = (v: number, i: number) => {
        const s = spots[home[i]];
        return (p[v * 3] - s.c[0]) * s.n[0] + (p[v * 3 + 1] - s.c[1]) * s.n[1] + (p[v * 3 + 2] - s.c[2]) * s.n[2];
      };
      verts.forEach((v, i) => {
        level[home[i]][0] += height(v, i) * weight[i];
        level[home[i]][1] += weight[i];
      });
      verts.forEach((v, i) => {
        const [sum, all] = level[home[i]];
        const d = (height(v, i) - sum / (all || 1)) * weight[i] * o.strength * 0.5 * sign;
        for (let c = 0; c < 3; c++) p[v * 3 + c] -= spots[home[i]].n[c] * d;
      });
      return;
    }
    // Vincar: afunda (ou levanta) e aperta pro meio do traço.
    verts.forEach((v, i) => {
      const { c: m, n } = spots[home[i]];
      const f = weight[i] * weight[i];
      const d = [m[0] - p[v * 3], m[1] - p[v * 3 + 1], m[2] - p[v * 3 + 2]];
      const h = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
      for (let c = 0; c < 3; c++) p[v * 3 + c] += (d[c] - n[c] * h) * f * o.strength * 0.18 - n[c] * push * f * sign;
    });
  }

  // Agarrar: o que estava no pincel quando pegou acompanha a mão até o último ponto.
  private grab(p: P3) {
    const { mesh, o } = this;
    if (!this.held) {
      const hit = mesh.nearest(p);
      this.held = [];
      if (!hit || hit.distance > o.size) return void this.missed++;
      this.start = p;
      const spots = this.flipM ? [p, this.twin(p)] : [p];
      const ds = (v: number) => spots.map((c) => this.far(v, c));
      const seen = new Set<number>();
      for (const c of spots)
        for (const v of mesh.ball(c, o.size)) {
          if (seen.has(v)) continue;
          seen.add(v);
          const d = ds(v);
          // No meio do espelho os dois lados puxam meio a meio, e o ponto não sai do plano.
          const side = d.length < 2 ? 0 : this.onMirror(v) ? 2 : d[0] < d[1] ? 0 : 1;
          this.held.push({ v, from: [mesh.pos[v * 3], mesh.pos[v * 3 + 1], mesh.pos[v * 3 + 2]], w: fall(Math.min(...d) / o.size), side });
          this.moved.add(v);
        }
      return;
    }
    if (!this.held.length) return;
    const go: P3 = [p[0] - this.start[0], p[1] - this.start[1], p[2] - this.start[2]];
    let back = go;
    if (this.flipM) {
      const [a, b] = [this.twin(p), this.twin(this.start)];
      back = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    }
    const half: P3 = [(go[0] + back[0]) / 2, (go[1] + back[1]) / 2, (go[2] + back[2]) / 2];
    for (const h of this.held) {
      const d = h.side === 0 ? go : h.side === 1 ? back : half;
      for (let c = 0; c < 3; c++) mesh.pos[h.v * 3 + c] = h.from[c] + d[c] * h.w;
    }
    mesh.moved(this.held.map((h) => h.v));
  }
}

const fall = (d: number) => (d >= 1 ? 0 : (1 - d * d) * (1 - d * d));

// Traços da IA e da janela na malha de verdade. Devolve quantos pontos se mexeram e quantos traços não encostaram.
let last: SculptMesh | null = null;
export function sculpt(mesh: THREE.Mesh, strokes: SculptStroke[]): { geometry: THREE.BufferGeometry; moved: number; missed: number[]; coarse: boolean } {
  mesh.updateWorldMatrix(true, false);
  const m = mesh.matrixWorld;
  if (Math.abs(m.determinant()) < 1e-15) throw new Error(`"${mesh.name}" está com escala zero`);
  const src = mesh.geometry;
  // Malha nova sempre: o desfazer e as cópias guardam a antiga. O que não muda (índice, uv) é dividido.
  const next = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(src.attributes)) next.setAttribute(k, k === "position" || k === "normal" ? a.clone() : a);
  if (!next.getAttribute("normal")) next.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(next.getAttribute("position").array.length), 3));
  next.setIndex(src.index);
  let work = last;
  last = null;
  // Continua do traço anterior quando a peça é a mesma: montar tudo de novo custa caro em malha grande.
  if (!work || work.geometry !== src || !work.adopt(next, m)) work = new SculptMesh(next, m.clone());
  const all = new Set<number>();
  const missed: number[] = [];
  let coarse = false;
  strokes.forEach((s, i) => {
    const t = new Stroke(work!, s);
    for (const p of s.points) t.add(p.map(round5) as P3);
    if (!t.moved.size) missed.push(i);
    else if (t.moved.size < 8) coarse = true;
    t.moved.forEach((v) => all.add(v));
  });
  if (!all.size) {
    const near = work.nearest(strokes[0].points[0]);
    throw new Error(
      near && near.distance <= strokes[0].size
        ? `O pincel (${strokes[0].size} m) encostou, mas não achou nenhum ponto da malha dentro dele: subdivida "${mesh.name}" antes (subdivide com smooth false) ou use size maior`
        : `Nenhum traço encostou em "${mesh.name}": o primeiro ponto está a ${near ? Math.round(near.distance * 1000) / 1000 : "?"} m da superfície. Os pontos são no mundo, em metros; confira com describe_scene`,
    );
  }
  work.flush();
  next.computeBoundingBox();
  next.computeBoundingSphere();
  last = work;
  return { geometry: next, moved: all.size, missed, coarse };
}
