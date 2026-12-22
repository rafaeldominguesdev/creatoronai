import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RayTree } from "../raytree.js";
import { unwrapGeometry, type UvRecipe } from "../uv.js";
import { addTangents } from "./tangents.js";

// Passa o detalhe da peça pesada pra imagens da leve: de cada ponto da leve sai um raio até a superfície pesada,
// e o que ele encontra (inclinação, cor, aspereza, sombra) vai pro lugar daquele ponto na imagem.
export interface BakeJob {
  high: THREE.Object3D;
  low: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
  // Leva a peça pesada pra cima da leve, quando estão lado a lado.
  shift: THREE.Vector3;
  recipe: UvRecipe | null;
  size: number;
  maps: { normal: boolean; ao: boolean; color: boolean; surface: boolean };
  distance: number | null;
}

export interface BakeResult {
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  index: Uint32Array;
  images: { normal?: ArrayBuffer; orm?: ArrayBuffer; color?: ArrayBuffer; emissive?: ArrayBuffer };
  // Média de cada coisa: o que a peça mostra se as imagens saírem.
  mean: { color: string; roughness: number; metalness: number; emissive: string };
  look: { color: string; roughness: number; metalness: number; emissive: string; glow: number };
  islands: number;
  distance: number;
  missed: number;
  bend: number;
  highTriangles: number;
}

type Sample = (u: number, v: number, out: Float64Array) => void;
const linear = new Float64Array(256);
for (let i = 0; i < 256; i++) linear[i] = i <= 10 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4;
const toByte = (x: number) => Math.min(255, Math.max(0, Math.round(255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055))));

// Lê a textura como a placa de vídeo leria: giro, repetição e interpolação.
const pixels = new WeakMap<object, { data: ArrayLike<number>; w: number; h: number }>();
function sampler(t: THREE.Texture | null): Sample | null {
  const img = t?.image as any;
  if (!t || !img?.width) return null;
  let px = pixels.get(img);
  if (!px) {
    if (img.data) px = { data: img.data, w: img.width, h: img.height };
    else {
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext("2d", { willReadFrequently: true })!;
      g.drawImage(img, 0, 0);
      px = { data: g.getImageData(0, 0, img.width, img.height).data, w: img.width, h: img.height };
    }
    pixels.set(img, px);
  }
  if (t.matrixAutoUpdate) t.updateMatrix();
  const m = t.matrix.elements;
  const { data, w, h } = px;
  const wrap = (i: number, n: number, mode: number) => {
    if (mode === THREE.ClampToEdgeWrapping) return i < 0 ? 0 : i >= n ? n - 1 : i;
    const k = ((i % n) + n) % n;
    return mode === THREE.MirroredRepeatWrapping && Math.floor(i / n) & 1 ? n - 1 - k : k;
  };
  return (u, v, out) => {
    const x = (m[0] * u + m[3] * v + m[6]) * w - 0.5;
    const y = (t.flipY ? 1 - (m[1] * u + m[4] * v + m[7]) : m[1] * u + m[4] * v + m[7]) * h - 0.5;
    const [ix, iy] = [Math.floor(x), Math.floor(y)];
    const [fx, fy] = [x - ix, y - iy];
    const [x0, x1, y0, y1] = [wrap(ix, w, t.wrapS), wrap(ix + 1, w, t.wrapS), wrap(iy, h, t.wrapT), wrap(iy + 1, h, t.wrapT)];
    const [a, b, c, d] = [(y0 * w + x0) * 4, (y0 * w + x1) * 4, (y1 * w + x0) * 4, (y1 * w + x1) * 4];
    for (let k = 0; k < 4; k++) out[k] = (data[a + k] * (1 - fx) + data[b + k] * fx) * (1 - fy) + (data[c + k] * (1 - fx) + data[d + k] * fx) * fy;
  };
}

interface Skin {
  color: number[];
  opacity: number;
  roughness: number;
  metalness: number;
  emissive: number[];
  bump: THREE.Vector2;
  map: Sample | null;
  normal: Sample | null;
  rough: Sample | null;
  metal: Sample | null;
  glow: Sample | null;
  // Imagem que muda a direção do relevo: tangentes tiradas do encaixe já com giro e repetição.
  turn: number[];
}

function skinOf(m: THREE.MeshStandardMaterial): Skin {
  if (m.normalMap?.matrixAutoUpdate) m.normalMap.updateMatrix();
  return {
    color: m.color.toArray(),
    opacity: m.transparent || m.alphaTest ? m.opacity : 1,
    roughness: m.roughness,
    metalness: m.metalness,
    emissive: m.emissive.clone().multiplyScalar(m.emissiveIntensity).toArray(),
    bump: m.normalScale,
    map: sampler(m.map),
    normal: sampler(m.normalMap),
    rough: sampler(m.roughnessMap),
    metal: sampler(m.metalnessMap),
    glow: sampler(m.emissiveMap),
    turn: m.normalMap?.matrix.elements ?? [1, 0, 0, 0, 1, 0, 0, 0, 1],
  };
}

export async function bakeDetail(job: BakeJob): Promise<BakeResult> {
  // Peça pesada: triângulos soltos no mundo, com normal e lugar na imagem em cada canto.
  job.high.updateMatrixWorld(true);
  const parts: { mesh: THREE.Mesh; geo: THREE.BufferGeometry; count: number }[] = [];
  let total = 0;
  job.high.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const geo = o.geometry as THREE.BufferGeometry;
    if (!geo.getAttribute("normal")) geo.computeVertexNormals();
    const count = Math.floor((geo.index ? geo.index.count : geo.getAttribute("position").count) / 3);
    parts.push({ mesh: o, geo, count });
    total += count;
  });
  const tri = new Float32Array(total * 9), nor = new Float32Array(total * 9), tex = new Float32Array(total * 6), owner = new Uint16Array(total);
  const skins: Skin[] = [];
  const [v, nm] = [new THREE.Vector3(), new THREE.Matrix3()];
  let at = 0;
  for (const { mesh, geo, count } of parts) {
    const mats = [mesh.material].flat() as THREE.MeshStandardMaterial[];
    const first = skins.length;
    skins.push(...mats.map(skinOf));
    const [pos, normal, uv, index] = [geo.getAttribute("position"), geo.getAttribute("normal"), geo.getAttribute("uv"), geo.index];
    nm.getNormalMatrix(mesh.matrixWorld);
    const back = mesh.matrixWorld.determinant() < 0;
    for (let t = 0; t < count; t++, at++) {
      const g = geo.groups.length ? geo.groups.find((g) => t * 3 >= g.start && t * 3 < g.start + g.count) : null;
      owner[at] = first + Math.min(mats.length - 1, g?.materialIndex ?? 0);
      for (let c = 0; c < 3; c++) {
        const i = t * 3 + (back && c ? 3 - c : c);
        const k = index ? index.getX(i) : i;
        v.fromBufferAttribute(pos, k).applyMatrix4(mesh.matrixWorld).add(job.shift).toArray(tri, at * 9 + c * 3);
        v.fromBufferAttribute(normal, k).applyMatrix3(nm).normalize().toArray(nor, at * 9 + c * 3);
        if (uv) tex.set([uv.getX(k), uv.getY(k)], at * 6 + c * 2);
      }
    }
  }
  const tree = new RayTree(tri);

  // Peça leve: aberta no plano, com as mesmas tangentes que a engine vai usar.
  let islands = 0;
  let low = job.low;
  if (job.recipe) {
    const scale = new THREE.Vector3().setFromMatrixScale(job.matrix);
    const r = unwrapGeometry(low, scale, job.recipe);
    low = r.geometry;
    islands = r.islands;
    const uv = low.getAttribute("uv") as THREE.BufferAttribute;
    // Daqui pra frente vale o jeito do glTF: a primeira linha da imagem em v = 0.
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
  }
  low = mergeVertices(low, 1e-7);
  addTangents(low, "all");
  const idx = low.index!;
  const lowCount = idx.count / 3;
  const verts = low.getAttribute("position").count;
  const P = new Float32Array(verts * 3), N = new Float32Array(verts * 3), T = new Float32Array(verts * 3), B = new Float32Array(verts * 3);
  nm.getNormalMatrix(job.matrix);
  const [n, t3, b3] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const tan = low.getAttribute("tangent");
  for (let i = 0; i < verts; i++) {
    v.fromBufferAttribute(low.getAttribute("position"), i).applyMatrix4(job.matrix).toArray(P, i * 3);
    n.fromBufferAttribute(low.getAttribute("normal"), i).applyMatrix3(nm).normalize().toArray(N, i * 3);
    t3.fromBufferAttribute(tan, i).transformDirection(job.matrix).toArray(T, i * 3);
    b3.crossVectors(n, t3).multiplyScalar(tan.getW(i)).normalize().toArray(B, i * 3);
  }
  // Direção do raio: média das faces em volta do ponto, mesmo onde a quina é viva; sem isso sobraria fresta.
  const places = new Map<string, number>();
  const place = new Uint32Array(verts);
  for (let i = 0; i < verts; i++) {
    const k = `${P[i * 3].toFixed(6)},${P[i * 3 + 1].toFixed(6)},${P[i * 3 + 2].toFixed(6)}`;
    if (!places.has(k)) places.set(k, places.size);
    place[i] = places.get(k)!;
  }
  const out3 = new Float64Array(places.size * 3);
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), box = new THREE.Box3().setFromArray(P);
  const back = job.matrix.determinant() < 0;
  for (let t = 0; t < lowCount; t++) {
    const c = [0, 1, 2].map((k) => idx.getX(t * 3 + k));
    e1.fromArray(P, c[1] * 3).sub(v.fromArray(P, c[0] * 3));
    e2.fromArray(P, c[2] * 3).sub(v).cross(e1).multiplyScalar(back ? 1 : -1);
    if (e2.lengthSq() === 0) continue;
    e2.normalize();
    for (let k = 0; k < 3; k++) {
      const [a, b, d] = [c[k], c[(k + 1) % 3], c[(k + 2) % 3]];
      const angle = e1.fromArray(P, b * 3).sub(v.fromArray(P, a * 3)).angleTo(t3.fromArray(P, d * 3).sub(v)) || 0;
      for (let q = 0; q < 3; q++) out3[place[a] * 3 + q] += e2.getComponent(q) * angle;
    }
  }
  const D = new Float32Array(verts * 3);
  for (let i = 0; i < verts; i++) v.fromArray(out3, place[i] * 3).normalize().toArray(D, i * 3);

  const span = box.getSize(new THREE.Vector3()).length() || 1;
  const reach = job.distance ?? estimate();
  // Até onde os raios vão: o quanto a leve se afasta da pesada, dos dois lados.
  function estimate() {
    const near: number[] = [], far: number[] = [];
    const step = Math.max(1, Math.floor(lowCount / 1500));
    for (let t = 0; t < lowCount; t += step) {
      const c = [0, 1, 2].map((k) => idx.getX(t * 3 + k) * 3);
      if (tree.closest(...([0, 1, 2].map((a) => (P[c[0] + a] + P[c[1] + a] + P[c[2] + a]) / 3) as [number, number, number])) >= 0) near.push(tree.distance);
    }
    const soup = new Float32Array(idx.count * 3);
    for (let i = 0; i < idx.count; i++) for (let a = 0; a < 3; a++) soup[i * 3 + a] = P[idx.getX(i) * 3 + a];
    const lowTree = new RayTree(soup);
    const jump = Math.max(1, Math.floor(total / 4000));
    for (let t = 0; t < total; t += jump) if (lowTree.closest(tri[t * 9], tri[t * 9 + 1], tri[t * 9 + 2]) >= 0) far.push(lowTree.distance);
    const q = (list: number[], f: number) => list.sort((a, b) => a - b)[Math.floor((list.length - 1) * f)] ?? 0;
    return Math.min(span * 0.06, Math.max(q(near, 0.97), q(far, 0.85)) * 1.4 + span * 0.003);
  }

  // Imagem pequena ganha quatro amostras por ponto, pra borda de detalhe sair lisa.
  const S = job.size, ss = S <= 1024 ? 2 : 1, R = S * ss;
  const uv = low.getAttribute("uv");
  const face = new Int32Array(R * R).fill(-1);
  const each = (t: number, grow: number, visit: (i: number, w0: number, w1: number, w2: number) => void) => {
    const [a, b, c] = [idx.getX(t * 3), idx.getX(t * 3 + 1), idx.getX(t * 3 + 2)];
    const [ax, ay, bx, by, cx, cy] = [uv.getX(a) * R - 0.5, uv.getY(a) * R - 0.5, uv.getX(b) * R - 0.5, uv.getY(b) * R - 0.5, uv.getX(c) * R - 0.5, uv.getY(c) * R - 0.5];
    const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(det) < 1e-9) return;
    const [x0, x1, y0, y1] = [Math.max(0, Math.floor(Math.min(ax, bx, cx) - grow)), Math.min(R - 1, Math.ceil(Math.max(ax, bx, cx) + grow)), Math.max(0, Math.floor(Math.min(ay, by, cy) - grow)), Math.min(R - 1, Math.ceil(Math.max(ay, by, cy) + grow))];
    // Quanto um ponto da imagem anda em cada peso: a borda entra um pouco pra fora.
    const slack = [Math.hypot(by - cy, cx - bx), Math.hypot(cy - ay, ax - cx), Math.hypot(ay - by, bx - ax)].map((l) => (l / Math.abs(det)) * grow + 1e-6);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const w1 = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / det, w2 = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / det, w0 = 1 - w1 - w2;
        if (w0 >= -slack[0] && w1 >= -slack[1] && w2 >= -slack[2]) visit(y * R + x, w0, w1, w2);
      }
  };
  for (let t = 0; t < lowCount; t++) each(t, 0, (i) => (face[i] = t));
  // Borda: quem ficou de fora por meio ponto pega o triângulo vizinho.
  for (let t = 0; t < lowCount; t++) each(t, 0.75, (i) => face[i] < 0 && (face[i] = t));

  const cells = S * S;
  const sum = { normal: new Float32Array(cells * 3), color: new Float32Array(cells * 3), rough: new Float32Array(cells), metal: new Float32Array(cells), glow: new Float32Array(cells * 3), hits: new Uint8Array(cells) };
  let covered = 0, missed = 0, bend = 0;
  for (let i = 0; i < face.length; i++) if (face[i] >= 0) covered++;
  // Sombra: raios demais travariam; ela é suave e pode ser medida em menos pontos.
  const RAYS = 32;
  let coarse = 1;
  while ((covered / (coarse * coarse)) * RAYS > 7e6) coarse *= 2;
  const A = Math.ceil(R / coarse);
  const ao = new Float32Array(A * A), aoHits = new Uint8Array(A * A);
  const aoReach = span * 0.12;
  const dirs = Array.from({ length: RAYS }, (_, i) => {
    const r = Math.sqrt((i + 0.5) / RAYS), a = i * 2.399963;
    return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)];
  });
  const px = new Float64Array(4), hn = new THREE.Vector3(), hp = new THREE.Vector3(), dir = new THREE.Vector3(), g1 = new THREE.Vector3(), g2 = new THREE.Vector3(), origin = new THREE.Vector3();
  const basis = new THREE.Matrix3();
  let glows = false;

  for (let t = 0; t < lowCount; t++) {
    const [a, b, c] = [idx.getX(t * 3), idx.getX(t * 3 + 1), idx.getX(t * 3 + 2)];
    const mix = (src: Float32Array, w0: number, w1: number, w2: number, to: THREE.Vector3) =>
      to.set(src[a * 3] * w0 + src[b * 3] * w1 + src[c * 3] * w2, src[a * 3 + 1] * w0 + src[b * 3 + 1] * w1 + src[c * 3 + 1] * w2, src[a * 3 + 2] * w0 + src[b * 3 + 2] * w1 + src[c * 3 + 2] * w2);
    each(t, 0.75, (i, w0, w1, w2) => {
      if (face[i] !== t) return;
      mix(P, w0, w1, w2, origin);
      mix(D, w0, w1, w2, dir).normalize();
      const [ox, oy, oz] = [origin.x + dir.x * reach, origin.y + dir.y * reach, origin.z + dir.z * reach];
      let k = tree.cast(ox, oy, oz, -dir.x, -dir.y, -dir.z, 0, reach * 2, 1);
      let [u1, u2] = [tree.u, tree.v];
      let far = tree.t;
      let lost = false;
      if (k < 0) {
        k = tree.closest(origin.x, origin.y, origin.z, reach * 4);
        [u1, u2] = [tree.u, tree.v];
        far = Infinity;
        lost = true;
        missed++;
        if (k < 0) return;
      }
      const cell = Math.floor(Math.floor(i / R) / ss) * S + Math.floor((i % R) / ss);
      let left = 1, solidDone = false;
      const rgb = [0, 0, 0], lit = [0, 0, 0];
      let rough = 0, metal = 0;
      // Vidro e adesivo deixam ver o que está embaixo: segue o raio até algo opaco.
      for (let layer = 0; layer < 4 && k >= 0; layer++) {
        const s = skins[owner[k]];
        const u0 = 1 - u1 - u2;
        const [tu, tv] = [0, 1].map((q) => tex[k * 6 + q] * u0 + tex[k * 6 + 2 + q] * u1 + tex[k * 6 + 4 + q] * u2);
        let alpha = s.opacity;
        const base = [...s.color];
        if (s.map) {
          s.map(tu, tv, px);
          for (let q = 0; q < 3; q++) base[q] *= linear[Math.round(px[q])];
          if (s.opacity < 1 || skins.length) alpha *= px[3] / 255;
        }
        let [r, m] = [s.roughness, s.metalness];
        if (s.rough) (s.rough(tu, tv, px), (r *= px[1] / 255));
        if (s.metal) (s.metal(tu, tv, px), (m *= px[2] / 255));
        const e = [...s.emissive];
        if (s.glow) (s.glow(tu, tv, px), e.forEach((_, q) => (e[q] *= linear[Math.round(px[q])])));
        const w = left * alpha;
        for (let q = 0; q < 3; q++) (rgb[q] += base[q] * w), (lit[q] += e[q] * w);
        rough += r * w;
        metal += m * w;
        left -= w;
        if (!solidDone && alpha > 0.5) {
          solidDone = true;
          for (let q = 0; q < 3; q++) hn.setComponent(q, nor[k * 9 + q] * u0 + nor[k * 9 + 3 + q] * u1 + nor[k * 9 + 6 + q] * u2);
          hn.normalize();
          for (let q = 0; q < 3; q++) hp.setComponent(q, tri[k * 9 + q] * u0 + tri[k * 9 + 3 + q] * u1 + tri[k * 9 + 6 + q] * u2);
          if (s.normal) tilt(k, s, tu, tv);
        }
        if (left < 0.02 || far === Infinity) break;
        k = tree.cast(ox, oy, oz, -dir.x, -dir.y, -dir.z, far + 1e-6 * span, reach * 3, 1);
        [u1, u2, far] = [tree.u, tree.v, tree.t];
      }
      if (!solidDone) return;
      const solid = 1 - left || 1;
      mix(N, w0, w1, w2, n).normalize();
      // Superfície achada do outro lado não serve de inclinação.
      if (lost && hn.dot(n) < 0) hn.copy(n);
      bend += n.angleTo(hn);
      mix(T, w0, w1, w2, t3).normalize();
      mix(B, w0, w1, w2, b3).normalize();
      // O contrário do que a engine faz: acha os três números que, com estas tangentes, dão a inclinação da pesada.
      basis.set(t3.x, b3.x, n.x, t3.y, b3.y, n.y, t3.z, b3.z, n.z).invert();
      v.copy(hn).applyMatrix3(basis).normalize();
      if (v.z < 0.05) v.setZ(0.05).normalize();
      sum.normal[cell * 3] += v.x;
      sum.normal[cell * 3 + 1] += v.y;
      sum.normal[cell * 3 + 2] += v.z;
      for (let q = 0; q < 3; q++) {
        sum.color[cell * 3 + q] += rgb[q] / solid;
        sum.glow[cell * 3 + q] += lit[q] / solid;
        if (lit[q] > 0.002) glows = true;
      }
      sum.rough[cell] += rough / solid;
      sum.metal[cell] += metal / solid;
      sum.hits[cell]++;

      const [x, y] = [i % R, Math.floor(i / R)];
      if (!job.maps.ao || x % coarse !== coarse >> 1 || y % coarse !== coarse >> 1) return;
      // Sombra de cavidade em volta do ponto achado.
      g1.set(Math.abs(hn.x) < 0.9 ? 1 : 0, Math.abs(hn.x) < 0.9 ? 0 : 1, 0).cross(hn).normalize();
      g2.crossVectors(hn, g1);
      const spin = ((x * 12.9898 + y * 78.233) * 43758.5453) % 6.2832;
      const [cs, sn] = [Math.cos(spin), Math.sin(spin)];
      hp.addScaledVector(hn, span * 0.0008);
      let shut = 0;
      for (const [q, r, z] of dirs) {
        const [qx, qy] = [q * cs - r * sn, q * sn + r * cs];
        if (tree.cast(hp.x, hp.y, hp.z, g1.x * qx + g2.x * qy + hn.x * z, g1.y * qx + g2.y * qy + hn.y * z, g1.z * qx + g2.z * qy + hn.z * z, 0, aoReach, 0) >= 0) shut += 1 - (tree.t / aoReach) ** 0.7;
      }
      const spot = Math.floor(y / coarse) * A + Math.floor(x / coarse);
      ao[spot] = 1 - shut / RAYS;
      aoHits[spot] = 1;
    });
  }

  // Relevo que a pesada já tem em imagem entra junto.
  function tilt(k: number, s: Skin, tu: number, tv: number) {
    s.normal!(tu, tv, px);
    const m = s.turn;
    const q = (c: number) => {
      const [x, y] = [tex[k * 6 + c * 2], tex[k * 6 + c * 2 + 1]];
      return [m[0] * x + m[3] * y, m[1] * x + m[4] * y];
    };
    const [p0, p1, p2] = [q(0), q(1), q(2)];
    const [du1, dv1, du2, dv2] = [p1[0] - p0[0], p1[1] - p0[1], p2[0] - p0[0], p2[1] - p0[1]];
    const det = du1 * dv2 - du2 * dv1;
    if (Math.abs(det) < 1e-14) return;
    const o = k * 9;
    e1.set(tri[o + 3] - tri[o], tri[o + 4] - tri[o + 1], tri[o + 5] - tri[o + 2]);
    e2.set(tri[o + 6] - tri[o], tri[o + 7] - tri[o + 1], tri[o + 8] - tri[o + 2]);
    g1.copy(e1).multiplyScalar(dv2 / det).addScaledVector(e2, -dv1 / det);
    g2.copy(e2).multiplyScalar(du1 / det).addScaledVector(e1, -du2 / det);
    g1.addScaledVector(hn, -g1.dot(hn)).normalize();
    g2.addScaledVector(hn, -g2.dot(hn)).normalize();
    hn.multiplyScalar(px[2] / 127.5 - 1).addScaledVector(g1, (px[0] / 127.5 - 1) * s.bump.x).addScaledVector(g2, (px[1] / 127.5 - 1) * s.bump.y).normalize();
  }

  // A sombra medida em menos pontos é espalhada pros vizinhos do mesmo pedaço.
  const shade = new Float32Array(cells).fill(1);
  if (job.maps.ao) {
    const soft = new Float32Array(A * A);
    for (let y = 0; y < A; y++)
      for (let x = 0; x < A; x++) {
        let [s, w] = [0, 0];
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const [p, q] = [x + dx, y + dy];
          if (p < 0 || q < 0 || p >= A || q >= A || !aoHits[q * A + p]) continue;
          const k = dx || dy ? (dx && dy ? 1 : 2) : 4;
          s += ao[q * A + p] * k;
          w += k;
        }
        soft[y * A + x] = w ? s / w : -1;
      }
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const [fx, fy] = [((x + 0.5) * A) / S - 0.5, ((y + 0.5) * A) / S - 0.5];
        let [s, w] = [0, 0];
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
          const [p, q] = [Math.floor(fx) + dx, Math.floor(fy) + dy];
          if (p < 0 || q < 0 || p >= A || q >= A || soft[q * A + p] < 0) continue;
          const k = (dx ? fx - Math.floor(fx) : 1 - (fx - Math.floor(fx))) * (dy ? fy - Math.floor(fy) : 1 - (fy - Math.floor(fy))) + 1e-4;
          s += soft[q * A + p] * k;
          w += k;
        }
        if (w) shade[y * S + x] = s / w;
      }
  }

  const image = (fill: (i: number, to: Uint8ClampedArray, o: number) => void, empty: number[]) => {
    const data = new Uint8ClampedArray(cells * 4);
    const has = new Uint8Array(cells);
    for (let i = 0; i < cells; i++) {
      data[i * 4 + 3] = 255;
      if (sum.hits[i]) {
        fill(i, data, i * 4);
        has[i] = 1;
      }
    }
    // A borda cresce pra fora: vista de longe, a imagem não puxa a cor do vazio.
    let edge: number[] = [];
    for (let i = 0; i < cells; i++) if (has[i] && ((i % S && !has[i - 1]) || ((i + 1) % S && !has[i + 1]) || !has[i - S] || !has[i + S])) edge.push(i);
    for (let step = 0; step < Math.max(8, S / 64) && edge.length; step++) {
      const next: number[] = [];
      for (const i of edge) {
        const x = i % S;
        for (const j of [x ? i - 1 : -1, x < S - 1 ? i + 1 : -1, i - S, i + S]) {
          if (j < 0 || j >= cells || has[j]) continue;
          has[j] = 1;
          data.copyWithin(j * 4, i * 4, i * 4 + 4);
          next.push(j);
        }
      }
      edge = next;
    }
    for (let i = 0; i < cells; i++) if (!has[i]) data.set(empty, i * 4);
    return data;
  };
  const pack = async (data: Uint8ClampedArray, type = "image/png") => {
    const c = new OffscreenCanvas(S, S);
    c.getContext("2d")!.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, S, S), 0, 0);
    return (await c.convertToBlob({ type, quality: 0.92 })).arrayBuffer();
  };
  // Cor ou valor igual na peça toda não precisa de imagem.
  const mean = (list: Float32Array, wide: number) => {
    const [lo, hi, s] = [new Array(wide).fill(Infinity), new Array(wide).fill(-Infinity), new Array(wide).fill(0)];
    let used = 0;
    for (let i = 0; i < cells; i++) {
      if (!sum.hits[i]) continue;
      used++;
      for (let q = 0; q < wide; q++) {
        const x = list[i * wide + q] / sum.hits[i];
        lo[q] = Math.min(lo[q], x);
        hi[q] = Math.max(hi[q], x);
        s[q] += x;
      }
    }
    return { value: s.map((x) => x / (used || 1)), same: hi.every((h, q) => h - lo[q] < 0.012) };
  };
  if (!covered || missed === covered) throw new Error("Nenhum raio encontrou a peça pesada. As duas precisam ter a mesma forma e estar no mesmo lugar ou lado a lado");
  const color = mean(sum.color, 3), rough = mean(sum.rough, 1), metal = mean(sum.metal, 1), glow = mean(sum.glow, 3);
  const images: BakeResult["images"] = {};
  const hex = (c: number[]) => `#${c.map((x) => toByte(x).toString(16).padStart(2, "0")).join("")}`;
  const look: BakeResult["look"] = { color: hex(color.value), roughness: rough.value[0], metalness: metal.value[0], emissive: "#000000", glow: 1 };
  const plain = { color: look.color, roughness: look.roughness, metalness: look.metalness, emissive: hex(glow.value) };
  if (job.maps.normal)
    images.normal = await pack(
      image((i, to, o) => {
        const l = 127.5 / (Math.hypot(sum.normal[i * 3], sum.normal[i * 3 + 1], sum.normal[i * 3 + 2]) || 1);
        for (let q = 0; q < 3; q++) to[o + q] = Math.round(127.5 + sum.normal[i * 3 + q] * l);
      }, [128, 128, 255, 255]),
    );
  if (job.maps.color && !color.same) {
    look.color = "#ffffff";
    images.color = await pack(image((i, to, o) => { for (let q = 0; q < 3; q++) to[o + q] = toByte(sum.color[i * 3 + q] / sum.hits[i]); }, [...color.value.map(toByte), 255]), "image/jpeg");
  }
  const surface = job.maps.surface && !(rough.same && metal.same);
  if (surface || job.maps.ao) {
    images.orm = await pack(image((i, to, o) => {
      to[o] = shade[i] * 255;
      to[o + 1] = surface ? (sum.rough[i] / sum.hits[i]) * 255 : 255;
      to[o + 2] = surface ? (sum.metal[i] / sum.hits[i]) * 255 : 255;
    }, [255, surface ? rough.value[0] * 255 : 255, surface ? metal.value[0] * 255 : 255, 255]));
    if (surface) look.roughness = look.metalness = 1;
  }
  if (job.maps.color && glows) {
    // Brilho acima de 1 não cabe na imagem: a força vai pro material.
    let top = 1;
    for (let i = 0; i < cells; i++) if (sum.hits[i]) for (let q = 0; q < 3; q++) top = Math.max(top, sum.glow[i * 3 + q] / sum.hits[i]);
    look.glow = top;
    if (glow.same) look.emissive = hex(glow.value.map((x) => x / top));
    else {
      look.emissive = "#ffffff";
      images.emissive = await pack(image((i, to, o) => { for (let q = 0; q < 3; q++) to[o + q] = toByte(sum.glow[i * 3 + q] / sum.hits[i] / top); }, [0, 0, 0, 255]), "image/jpeg");
    }
  }
  return {
    position: low.getAttribute("position").array as Float32Array,
    normal: low.getAttribute("normal").array as Float32Array,
    uv: low.getAttribute("uv").array as Float32Array,
    index: Uint32Array.from(idx.array),
    images,
    look,
    mean: plain,
    islands,
    distance: reach,
    missed: missed / covered,
    bend: THREE.MathUtils.radToDeg(bend / covered),
    highTriangles: total,
  };
}
