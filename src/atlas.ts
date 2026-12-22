import * as THREE from "three";

// Desembrulha a peça numa imagem só, sem dois pedaços no mesmo lugar (UV única, como a do Substance):
// junta faces vizinhas em ilhas quase planas, projeta cada ilha no seu plano e arruma tudo num quadrado.

export interface Atlas {
  // Lado da imagem, em pixels.
  size: number;
  // Metros cobertos por um pixel.
  texel: number;
  // Por canto de triângulo (6 números por triângulo): lugar na imagem, de 0 a 1.
  uv: Float32Array;
  // Por canto de triângulo: coordenada em metros da textura de detalhe, contínua dentro da ilha.
  detail: Float32Array;
  // Ilha de cada triângulo.
  island: Int32Array;
  islands: number;
}

export const atlasSizes = [512, 1024, 2048];

// Pixels livres entre ilhas (metade pra cada uma).
const GAP = 8;
// Sem tamanho pedido, usa a menor imagem em que o pixel cobre no máximo isto.
const TEXEL = 0.003;

interface Island {
  n: THREE.Vector3;
  t: THREE.Vector3;
  b: THREE.Vector3;
  tris: number[];
  area: number;
  // Grade de busca: célula -> triângulos que passam por ela.
  cells: Map<number, number[]>;
}

// Recebe a geometria e a escala da peça no mundo: o pixel mede o mesmo em todas as faces.
export function unwrap(geo: THREE.BufferGeometry, scale: THREE.Vector3, resolution?: number): Atlas {
  const pos = geo.getAttribute("position");
  const index = geo.index;
  const corners = index ? index.count : pos.count;
  const count = Math.floor(corners / 3);
  const vert = (c: number) => (index ? index.getX(c) : c);

  const pts = new Float64Array(pos.count * 3);
  const weld = new Int32Array(pos.count);
  const seen = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const x = (pts[i * 3] = pos.getX(i) * scale.x);
    const y = (pts[i * 3 + 1] = pos.getY(i) * scale.y);
    const z = (pts[i * 3 + 2] = pos.getZ(i) * scale.z);
    const k = `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;
    let id = seen.get(k);
    if (id === undefined) seen.set(k, (id = seen.size));
    weld[i] = id;
  }

  const normal = new Float64Array(count * 3);
  const area = new Float64Array(count);
  let total = 0;
  let edgeSum = 0;
  for (let t = 0; t < count; t++) {
    const a = vert(t * 3) * 3, b = vert(t * 3 + 1) * 3, c = vert(t * 3 + 2) * 3;
    const ux = pts[b] - pts[a], uy = pts[b + 1] - pts[a + 1], uz = pts[b + 2] - pts[a + 2];
    const vx = pts[c] - pts[a], vy = pts[c + 1] - pts[a + 1], vz = pts[c + 2] - pts[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    const longest = Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz));
    edgeSum += longest;
    // Triângulo sem área (ponto ou linha) não tem plano: fica pro fim, na ilha de um vizinho.
    if (l <= longest * longest * 1e-7 || l === 0) continue;
    area[t] = l / 2;
    total += l / 2;
    normal.set([nx / l, ny / l, nz / l], t * 3);
  }

  // Vizinho por cada aresta. Aresta com mais de duas faces liga aos pares. Triângulo sem área não conta:
  // no bico de um cone ele fica no meio de duas faces que são vizinhas de verdade.
  const edgeKey = (e: number) => {
    const a = weld[vert(e)], b = weld[vert(Math.floor(e / 3) * 3 + ((e + 1) % 3))];
    return a === b ? -1 : Math.min(a, b) * seen.size + Math.max(a, b);
  };
  const link = new Int32Array(count * 3).fill(-1);
  const open = new Map<number, number>();
  for (let e = 0; e < count * 3; e++) {
    const t = Math.floor(e / 3);
    const k = edgeKey(e);
    if (area[t] === 0 || k < 0) continue;
    const other = open.get(k);
    if (other === undefined) open.set(k, e);
    else {
      link[e] = Math.floor(other / 3);
      link[other] = t;
      open.delete(k);
    }
  }

  const island = new Int32Array(count).fill(-1);
  const list: Island[] = [];
  const cell = Math.max((edgeSum / Math.max(count, 1)) * 0.7, Math.sqrt(total) / 200, 1e-6);
  const eps = Math.sqrt(total) * 1e-5;
  const flat = new Float64Array(count * 6);

  const project = (is: Island, t: number) => {
    for (let k = 0; k < 3; k++) {
      const v = vert(t * 3 + k) * 3;
      flat[t * 6 + k * 2] = pts[v] * is.t.x + pts[v + 1] * is.t.y + pts[v + 2] * is.t.z;
      flat[t * 6 + k * 2 + 1] = pts[v] * is.b.x + pts[v + 1] * is.b.y + pts[v + 2] * is.b.z;
    }
  };
  // Põe o triângulo na ilha se a face olha pro mesmo lado e não cai em cima de nenhum que já está lá.
  const place = (id: number, t: number, limit: number): boolean => {
    const is = list[id];
    if (normal[t * 3] * is.n.x + normal[t * 3 + 1] * is.n.y + normal[t * 3 + 2] * is.n.z < limit) return false;
    project(is, t);
    const p = t * 6;
    const x0 = Math.floor(Math.min(flat[p], flat[p + 2], flat[p + 4]) / cell), x1 = Math.floor(Math.max(flat[p], flat[p + 2], flat[p + 4]) / cell);
    const y0 = Math.floor(Math.min(flat[p + 1], flat[p + 3], flat[p + 5]) / cell), y1 = Math.floor(Math.max(flat[p + 1], flat[p + 3], flat[p + 5]) / cell);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const near = is.cells.get(x * 67108864 + y);
        if (near) for (const u of near) if (overlap(flat, p, u * 6, eps)) return false;
      }
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const k = x * 67108864 + y;
        const near = is.cells.get(k);
        if (near) near.push(t);
        else is.cells.set(k, [t]);
      }
    island[t] = id;
    is.tris.push(t);
    is.area += area[t];
    return true;
  };
  const grow = (seed: number, limit: number) => {
    const n = new THREE.Vector3().fromArray(normal, seed * 3);
    const t = new THREE.Vector3(Math.abs(n.x) < 0.9 ? 1 : 0, Math.abs(n.x) < 0.9 ? 0 : 1, 0);
    t.addScaledVector(n, -t.dot(n)).normalize();
    const id = list.length;
    list.push({ n, t, b: new THREE.Vector3().crossVectors(n, t), tris: [], area: 0, cells: new Map() });
    place(id, seed, limit);
    const tris = list[id].tris;
    for (let i = 0; i < tris.length; i++)
      for (let e = 0; e < 3; e++) {
        const o = link[tris[i] * 3 + e];
        if (o >= 0 && island[o] < 0 && area[o] > 0) place(id, o, limit);
      }
    return id;
  };

  const wide = Math.cos(THREE.MathUtils.degToRad(50));
  const order = Array.from({ length: count }, (_, t) => t).filter((t) => area[t] > 0).sort((a, b) => area[b] - area[a]);
  for (const t of order) if (island[t] < 0) grow(t, wide);
  // Migalhas (ilhas minúsculas) tentam entrar nas vizinhas com um ângulo mais folgado: menos emendas.
  const crumb = total * 0.006;
  const loose: number[] = [];
  for (const is of list) {
    if (is.area >= crumb) continue;
    for (const t of is.tris) {
      island[t] = -1;
      loose.push(t);
    }
    is.tris = [];
    is.cells.clear();
    is.area = 0;
  }
  const relaxed = Math.cos(THREE.MathUtils.degToRad(66));
  for (let moved = true; moved; ) {
    moved = false;
    for (const t of loose) {
      if (island[t] >= 0) continue;
      for (let e = 0; e < 3; e++) {
        const o = link[t * 3 + e];
        if (o >= 0 && island[o] >= 0 && place(island[o], t, relaxed)) {
          moved = true;
          break;
        }
      }
    }
  }
  for (const t of loose) if (island[t] < 0) grow(t, wide);
  // Os sem área vão pra ilha de quem divide uma aresta com eles.
  const flats = Array.from({ length: count }, (_, t) => t).filter((t) => area[t] === 0);
  const beside = new Map<number, number>();
  for (const t of flats) for (let e = t * 3; e < t * 3 + 3; e++) beside.set(edgeKey(e), -1);
  if (flats.length) for (let e = 0; e < count * 3; e++) if (island[Math.floor(e / 3)] >= 0 && beside.has(edgeKey(e))) beside.set(edgeKey(e), island[Math.floor(e / 3)]);
  for (const t of flats) {
    const near = [0, 1, 2].map((e) => (edgeKey(t * 3 + e) < 0 ? -1 : beside.get(edgeKey(t * 3 + e))!)).find((id) => id >= 0);
    if (near === undefined) continue;
    island[t] = near;
    project(list[near], t);
    list[near].tris.push(t);
  }

  // Gira cada ilha pro menor retângulo e guarda a posição dentro dele.
  const used = list.map((is, id) => ({ is, id, w: 0, h: 0, x: 0, y: 0 })).filter((r) => r.is.tris.length > 0);
  for (const r of used) {
    const [cx, sx] = tightAngle(flat, r.is.tris);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const t of r.is.tris)
      for (let k = 0; k < 6; k += 2) {
        const x = flat[t * 6 + k], y = flat[t * 6 + k + 1];
        const rx = x * cx + y * sx, ry = -x * sx + y * cx;
        flat[t * 6 + k] = rx;
        flat[t * 6 + k + 1] = ry;
        minX = Math.min(minX, rx); maxX = Math.max(maxX, rx);
        minY = Math.min(minY, ry); maxY = Math.max(maxY, ry);
      }
    for (const t of r.is.tris)
      for (let k = 0; k < 6; k += 2) {
        flat[t * 6 + k] -= minX;
        flat[t * 6 + k + 1] -= minY;
      }
    r.w = maxX - minX;
    r.h = maxY - minY;
  }

  let size = resolution ?? atlasSizes[0];
  let fit = pack(used, size);
  if (!resolution)
    for (const s of atlasSizes.slice(1)) {
      if (1 / fit.density <= TEXEL) break;
      size = s;
      fit = pack(used, s);
    }

  const uv = new Float32Array(count * 6);
  const detail = new Float32Array(count * 6);
  for (const r of used) {
    const { u, v } = detailFrame(r.is.n);
    for (const t of r.is.tris)
      for (let k = 0; k < 3; k++) {
        const o = t * 6 + k * 2;
        uv[o] = Math.min(1, Math.max(0, (r.x + fit.gap / 2 + flat[o] * fit.density) / size));
        uv[o + 1] = Math.min(1, Math.max(0, (r.y + fit.gap / 2 + flat[o + 1] * fit.density) / size));
        const p = vert(t * 3 + k) * 3;
        detail[o] = pts[p] * u.x + pts[p + 1] * u.y + pts[p + 2] * u.z;
        detail[o + 1] = pts[p] * v.x + pts[p + 1] * v.y + pts[p + 2] * v.z;
      }
  }
  alignDetail(detail, link, island, list.map((is) => ({ area: is.area, u: detailFrame(is.n).u })));
  return { size, texel: 1 / fit.density, uv, detail, island, islands: used.length };
}

// Dois triângulos no plano se sobrepõem se nenhum lado de nenhum deles separa os dois.
export function overlap(f: Float64Array, a: number, b: number, eps: number): boolean {
  for (const [p, q] of [[a, b], [b, a]])
    for (let e = 0; e < 6; e += 2) {
      const n = (e + 2) % 6;
      const dx = f[p + n] - f[p + e], dy = f[p + n + 1] - f[p + e + 1];
      const l = Math.hypot(dx, dy);
      if (l === 0) continue;
      // O interior de p fica à esquerda (todas as faces da ilha têm a mesma orientação).
      let far = -Infinity;
      for (let k = 0; k < 6; k += 2) far = Math.max(far, (dx * (f[q + k + 1] - f[p + e + 1]) - dy * (f[q + k] - f[p + e])) / l);
      if (far <= eps) return false;
    }
  return true;
}

// Ângulo (cosseno e seno) do menor retângulo em volta dos pontos, deitado: sempre encosta num lado do contorno convexo.
export function tightAngle(f: Float64Array, tris: number[]): [number, number] {
  const p: [number, number][] = [];
  for (const t of tris) for (let k = 0; k < 6; k += 2) p.push([f[t * 6 + k], f[t * 6 + k + 1]]);
  p.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (src: [number, number][]) => {
    const h: [number, number][] = [];
    for (const q of src) {
      while (h.length > 1) {
        const a = h[h.length - 2], b = h[h.length - 1];
        if ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) > 0) break;
        h.pop();
      }
      h.push(q);
    }
    h.pop();
    return h;
  };
  const hull = [...half(p), ...half(p.reverse())];
  let best = Infinity;
  let out: [number, number] = [1, 0];
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-9) continue;
    const c = (b[0] - a[0]) / l, s = (b[1] - a[1]) / l;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const q of hull) {
      const x = q[0] * c + q[1] * s, y = -q[0] * s + q[1] * c;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const w = x1 - x0, h = y1 - y0;
    if (w * h < best * (1 - 1e-6)) {
      best = w * h;
      out = w >= h ? [c, s] : [-s, c];
    }
  }
  return out;
}

// Arruma os retângulos em prateleiras (os mais altos primeiro) com a maior densidade que cabe, em pixels por metro.
function pack(rects: { w: number; h: number; x: number; y: number }[], size: number): { density: number; gap: number } {
  const sorted = [...rects].sort((a, b) => b.h - a.h);
  const tryFit = (d: number, gap: number): boolean => {
    const shelves: { y: number; h: number; x: number }[] = [];
    let top = 0;
    for (const r of sorted) {
      const w = r.w * d + gap, h = r.h * d + gap;
      if (w > size) return false;
      let s = shelves.find((k) => k.x + w <= size && h <= k.h);
      if (!s) {
        if (top + h > size) return false;
        s = { y: top, h, x: 0 };
        shelves.push(s);
        top += h;
      }
      r.x = s.x;
      r.y = s.y;
      s.x += w;
    }
    return true;
  };
  for (const gap of [GAP, 4, 2, 0.5]) {
    let lo = 0;
    let hi = size / Math.max(1e-6, ...sorted.slice(0, 1).map((r) => r.h));
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (tryFit(mid, gap)) lo = mid;
      else hi = mid;
    }
    // Ilhas demais pro tamanho: aperta a margem em vez de encolher tudo até sumir.
    if (lo === 0) continue;
    tryFit(lo, gap);
    return { density: lo, gap };
  }
  throw new Error("A peça tem pedaços soltos demais pra um material inteligente nesta resolução. Use resolution maior ou simplifique a malha.");
}

// Desloca o detalhe de cada ilha pra continuar o da vizinha onde as duas se encostam: o veio dá a volta num
// cilindro sem degrau (se preciso, espelhado). Começa pela maior ilha; sempre sobra uma emenda onde a volta fecha.
function alignDetail(detail: Float32Array, link: Int32Array, island: Int32Array, info: { area: number; u: THREE.Vector3 }[]) {
  const seams = new Map<number, { au: number; bu: number; dv: number; n: number; flip: number }>();
  const next: Set<number>[] = info.map(() => new Set());
  for (let e = 0; e < link.length; e++) {
    const o = link[e];
    if (o < 0) continue;
    const t = Math.floor(e / 3);
    const a = island[t], b = island[o];
    if (a < 0 || b < 0 || a === b) continue;
    const back = [0, 1, 2].findIndex((k) => link[o * 3 + k] === t);
    // Direções diferentes (tampa e lateral) não têm como continuar uma na outra.
    const turn = info[a].u.dot(info[b].u);
    if (back < 0 || Math.abs(turn) < 0.3) continue;
    const key = a * info.length + b;
    const s = seams.get(key) ?? { au: 0, bu: 0, dv: 0, n: 0, flip: Math.sign(turn) };
    const p = t * 6, q = o * 6;
    const e0 = (e % 3) * 2, e1 = ((e % 3) + 1) % 3 * 2, b0 = back * 2, b1 = ((back + 1) % 3) * 2;
    s.au += detail[p + e0] + detail[p + e1];
    s.bu += detail[q + b0] + detail[q + b1];
    s.dv += detail[p + e0 + 1] + detail[p + e1 + 1] - detail[q + b0 + 1] - detail[q + b1 + 1];
    s.n += 2;
    seams.set(key, s);
    next[a].add(b);
  }
  const shift: ([number, number, number] | undefined)[] = info.map(() => undefined);
  for (const start of info.map((_, i) => i).sort((a, b) => info[b].area - info[a].area)) {
    if (shift[start]) continue;
    shift[start] = [0, 0, 1];
    const queue = [start];
    for (const a of queue)
      for (const b of [...next[a]].sort((x, y) => info[y].area - info[x].area)) {
        if (shift[b]) continue;
        const s = seams.get(a * info.length + b)!;
        const [u, v, side] = shift[a]!;
        const flip = side * s.flip;
        shift[b] = [u + (side * s.au - flip * s.bu) / s.n, v + s.dv / s.n, flip];
        queue.push(b);
      }
  }
  for (let t = 0; t < island.length; t++) {
    const s = island[t] >= 0 ? shift[island[t]] : undefined;
    if (s) for (let k = 0; k < 6; k += 2) {
      detail[t * 6 + k] = detail[t * 6 + k] * s[2] + s[0];
      detail[t * 6 + k + 1] += s[1];
    }
  }
}

// Direções da textura de detalhe no plano da ilha: as mesmas da projeção em caixa (veio deitado nas laterais).
function detailFrame(n: THREE.Vector3): { u: THREE.Vector3; v: THREE.Vector3 } {
  const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
  const along = (d: THREE.Vector3, ...off: THREE.Vector3[]) => {
    for (const o of off) d.addScaledVector(o, -d.dot(o));
    return d.normalize();
  };
  if (ay > ax + 1e-6 && ay >= az - 1e-6) {
    const u = along(new THREE.Vector3(1, 0, 0), n);
    return { u, v: along(new THREE.Vector3(0, 0, 1), n, u) };
  }
  const v = along(new THREE.Vector3(0, 1, 0), n);
  return { u: along(ax >= az - 1e-6 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0), n, v), v };
}
