// Árvore de caixas sobre triângulos soltos (9 números cada): raio e ponto mais perto, rápido o bastante pra milhões de perguntas.
export class RayTree {
  readonly order: Uint32Array;
  private box: Float32Array;
  // Folha: primeiro triângulo e quantidade. Nó: índice do filho da direita e 0 (o da esquerda vem logo depois).
  private node: Uint32Array;
  private stack = new Int32Array(128);
  // Resposta da última pergunta.
  t = 0;
  u = 0;
  v = 0;
  distance = 0;
  readonly near = new Float64Array(3);

  constructor(readonly tri: Float32Array) {
    const n = tri.length / 9;
    this.order = Uint32Array.from({ length: n }, (_, i) => i);
    const mid = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) mid[i * 3 + a] = (tri[i * 9 + a] + tri[i * 9 + 3 + a] + tri[i * 9 + 6 + a]) / 3;
    this.box = new Float32Array(Math.max(1, n * 2) * 6);
    this.node = new Uint32Array(Math.max(1, n * 2) * 2);
    let used = 0;
    const { order, box, node } = this;
    const build = (from: number, to: number): number => {
      const id = used++;
      const o = id * 6;
      box.fill(Infinity, o, o + 3);
      box.fill(-Infinity, o + 3, o + 6);
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = from; i < to; i++) {
        const t = order[i];
        for (let a = 0; a < 3; a++) {
          for (let c = 0; c < 9; c += 3) {
            const x = tri[t * 9 + c + a];
            if (x < box[o + a]) box[o + a] = x;
            if (x > box[o + 3 + a]) box[o + 3 + a] = x;
          }
          lo[a] = Math.min(lo[a], mid[t * 3 + a]);
          hi[a] = Math.max(hi[a], mid[t * 3 + a]);
        }
      }
      if (to - from <= 4) return leaf(id, from, to);
      const a = [0, 1, 2].reduce((b, k) => (hi[k] - lo[k] > hi[b] - lo[b] ? k : b), 0);
      if (!(hi[a] - lo[a] > 0)) return leaf(id, from, to);
      // Corte de menor custo entre 12 faixas.
      const B = 12, k = B / (hi[a] - lo[a]);
      const count = new Float64Array(B), bins = new Float64Array(B * 6);
      for (let b = 0; b < B; b++) for (let c = 0; c < 3; c++) [bins[b * 6 + c], bins[b * 6 + 3 + c]] = [Infinity, -Infinity];
      const binOf = (t: number) => Math.min(B - 1, Math.floor((mid[t * 3 + a] - lo[a]) * k));
      for (let i = from; i < to; i++) {
        const t = order[i], b = binOf(t);
        count[b]++;
        for (let c = 0; c < 9; c++) {
          const x = tri[t * 9 + c], d = b * 6 + (c % 3);
          if (x < bins[d]) bins[d] = x;
          if (x > bins[d + 3]) bins[d + 3] = x;
        }
      }
      const sweep = (dir: 1 | -1) => {
        const out = new Float64Array(B);
        const m = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        let n = 0;
        for (let i = 0; i < B - 1; i++) {
          const b = dir > 0 ? i : B - 1 - i;
          n += count[b];
          for (let c = 0; c < 3; c++) {
            m[c] = Math.min(m[c], bins[b * 6 + c]);
            m[c + 3] = Math.max(m[c + 3], bins[b * 6 + c + 3]);
          }
          const [x, y, z] = [m[3] - m[0], m[4] - m[1], m[5] - m[2]];
          out[dir > 0 ? i : b - 1] = n ? n * (x * y + y * z + z * x) : 0;
        }
        return out;
      };
      const [L, R] = [sweep(1), sweep(-1)];
      let cut = 0, best = Infinity;
      for (let i = 0; i < B - 1; i++) if (L[i] + R[i] < best) [best, cut] = [L[i] + R[i], i];
      let m = from;
      for (let i = from; i < to; i++) if (binOf(order[i]) <= cut) [order[i], order[m++]] = [order[m], order[i]];
      if (m === from || m === to) m = (from + to) >> 1;
      build(from, m);
      node[id * 2] = build(m, to);
      return id;
    };
    const leaf = (id: number, from: number, to: number) => {
      node[id * 2] = from;
      node[id * 2 + 1] = to - from;
      return id;
    };
    if (n) build(0, n);
  }

  // Primeiro triângulo entre min e max; side 1 = só quem está de frente pro raio. any = para no primeiro que achar.
  cast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, min: number, max: number, side: 0 | 1, any = false): number {
    const { tri, box, node, order, stack } = this;
    if (!order.length) return -1;
    const [ix, iy, iz] = [1 / dx, 1 / dy, 1 / dz];
    let hit = -1, best = max, top = 0;
    const enter = (id: number) => {
      const o = id * 6;
      const x0 = (box[o] - ox) * ix, x1 = (box[o + 3] - ox) * ix, y0 = (box[o + 1] - oy) * iy, y1 = (box[o + 4] - oy) * iy, z0 = (box[o + 2] - oz) * iz, z1 = (box[o + 5] - oz) * iz;
      const a = Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1), min), b = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1), best);
      return a <= b ? a : Infinity;
    };
    if (enter(0) === Infinity) return -1;
    stack[top++] = 0;
    while (top) {
      const id = stack[--top];
      const n = node[id * 2 + 1];
      if (!n) {
        const l = id + 1, r = node[id * 2];
        const [dl, dr] = [enter(l), enter(r)];
        if (dl <= dr) {
          if (dr !== Infinity) stack[top++] = r;
          if (dl !== Infinity) stack[top++] = l;
        } else {
          if (dl !== Infinity) stack[top++] = l;
          stack[top++] = r;
        }
        continue;
      }
      for (let i = node[id * 2], e = i + n; i < e; i++) {
        const o = order[i] * 9;
        const ax = tri[o], ay = tri[o + 1], az = tri[o + 2];
        const ex = tri[o + 3] - ax, ey = tri[o + 4] - ay, ez = tri[o + 5] - az, fx = tri[o + 6] - ax, fy = tri[o + 7] - ay, fz = tri[o + 8] - az;
        const px = dy * fz - dz * fy, py = dz * fx - dx * fz, pz = dx * fy - dy * fx;
        const det = ex * px + ey * py + ez * pz;
        if (side ? det <= 1e-20 : Math.abs(det) <= 1e-20) continue;
        const inv = 1 / det, tx = ox - ax, ty = oy - ay, tz = oz - az;
        const u = (tx * px + ty * py + tz * pz) * inv;
        if (u < -1e-6 || u > 1.000001) continue;
        const qx = ty * ez - tz * ey, qy = tz * ex - tx * ez, qz = tx * ey - ty * ex;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < -1e-6 || u + v > 1.000001) continue;
        const t = (fx * qx + fy * qy + fz * qz) * inv;
        if (t < min || t >= best) continue;
        best = t;
        hit = order[i];
        if (any) return hit;
        this.t = t;
        this.u = u;
        this.v = v;
      }
    }
    return hit;
  }

  // Triângulo mais perto do ponto, até max; o ponto fica em near e os pesos em u e v.
  closest(x: number, y: number, z: number, max = Infinity): number {
    const { tri, box, node, order, stack, near } = this;
    if (!order.length) return -1;
    let best = max * max, hit = -1, top = 0;
    const away = (id: number) => {
      const o = id * 6;
      const a = Math.max(box[o] - x, 0, x - box[o + 3]), b = Math.max(box[o + 1] - y, 0, y - box[o + 4]), c = Math.max(box[o + 2] - z, 0, z - box[o + 5]);
      return a * a + b * b + c * c;
    };
    stack[top++] = 0;
    while (top) {
      const id = stack[--top];
      if (away(id) >= best) continue;
      const n = node[id * 2 + 1];
      if (!n) {
        const l = id + 1, r = node[id * 2];
        if (away(l) <= away(r)) (stack[top++] = r), (stack[top++] = l);
        else (stack[top++] = l), (stack[top++] = r);
        continue;
      }
      for (let i = node[id * 2], e = i + n; i < e; i++) {
        const o = order[i] * 9;
        const [u, v] = nearestOn(tri, o, x, y, z);
        const w = 1 - u - v;
        const qx = tri[o] * w + tri[o + 3] * u + tri[o + 6] * v, qy = tri[o + 1] * w + tri[o + 4] * u + tri[o + 7] * v, qz = tri[o + 2] * w + tri[o + 5] * u + tri[o + 8] * v;
        const d = (qx - x) ** 2 + (qy - y) ** 2 + (qz - z) ** 2;
        if (d >= best) continue;
        best = d;
        hit = order[i];
        this.u = u;
        this.v = v;
        near[0] = qx;
        near[1] = qy;
        near[2] = qz;
      }
    }
    this.distance = Math.sqrt(best);
    return hit;
  }
}

// Pesos (do segundo e do terceiro canto) do ponto do triângulo mais perto de p.
const out: [number, number] = [0, 0];
function nearestOn(t: Float32Array, o: number, x: number, y: number, z: number): [number, number] {
  const abx = t[o + 3] - t[o], aby = t[o + 4] - t[o + 1], abz = t[o + 5] - t[o + 2], acx = t[o + 6] - t[o], acy = t[o + 7] - t[o + 1], acz = t[o + 8] - t[o + 2];
  const set = (u: number, v: number) => ((out[0] = u), (out[1] = v), out);
  const apx = x - t[o], apy = y - t[o + 1], apz = z - t[o + 2];
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return set(0, 0);
  const bpx = x - t[o + 3], bpy = y - t[o + 4], bpz = z - t[o + 5];
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return set(1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return set(d1 / (d1 - d3 || 1), 0);
  const cpx = x - t[o + 6], cpy = y - t[o + 7], cpz = z - t[o + 8];
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return set(0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return set(0, d2 / (d2 - d6 || 1));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + d5 - d6 || 1);
    return set(1 - w, w);
  }
  const k = 1 / (va + vb + vc || 1);
  return set(vb * k, vc * k);
}
