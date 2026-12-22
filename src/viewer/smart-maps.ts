import * as THREE from "three";
import { layerOf, smartPresets, type SmartLayer, type SmartMaps, type SmartSpec } from "../smart-presets.js";
import { paintPixels, SIZE } from "./textures.js";

// Junta as camadas de um material inteligente em três imagens da peça: cor, rugosidade/metal e relevo.
// As máscaras vêm prontas do app (src/smart.ts); o detalhe de cada camada é desenhado aqui.

type Maps = { map: THREE.Texture; orm: THREE.Texture; normal: THREE.Texture };

const ready = new Map<number, Maps>();
const KEEP = 24;

// Números por pixel do detalhe: tom, rugosidade, metal e inclinação do relevo em u e v.
const CH = 5;
type Mip = { n: number; data: Float32Array };
const details = new Map<string, Mip[]>();

const toLinear = (b: number) => (b <= 0.04045 ? b / 12.92 : Math.pow((b + 0.055) / 1.055, 2.4));
const encode = new Uint8Array(4097).map((_, i) => {
  const v = i / 4096;
  return Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255);
});

// Textura de detalhe com versões cada vez menores, pra ler a que combina com o tamanho do pixel da peça.
function detailMips(spec: SmartLayer["detail"], seed: number): Mip[] {
  const key = [spec.kind, spec.color, spec.color2, seed].join();
  const hit = details.get(key);
  if (hit) return hit;
  const { color, orm, height } = paintPixels({ ...spec, seed });
  const data = new Float32Array(SIZE * SIZE * CH);
  const last = SIZE - 1;
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      // A imagem do detalhe tem a primeira linha em cima (v = 1): v cresce quando y diminui.
      data.set(
        [
          toLinear(color[i * 4] / 255),
          orm[i * 4 + 1] / 255,
          orm[i * 4 + 2] / 255,
          (height[y * SIZE + ((x + 1) & last)] - height[y * SIZE + ((x - 1) & last)]) * 4,
          (height[((y - 1) & last) * SIZE + x] - height[((y + 1) & last) * SIZE + x]) * 4,
        ],
        i * CH,
      );
    }
  const mips: Mip[] = [{ n: SIZE, data }];
  for (let n = SIZE / 2; n >= 1; n /= 2) {
    const up = mips[mips.length - 1];
    const out = new Float32Array(n * n * CH);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const a = (y * 2 * up.n + x * 2) * CH;
        const b = a + up.n * CH;
        for (let c = 0; c < CH; c++) out[(y * n + x) * CH + c] = (up.data[a + c] + up.data[a + CH + c] + up.data[b + c] + up.data[b + CH + c]) / 4;
      }
    mips.push({ n, data: out });
  }
  if (details.size >= 40) details.delete(details.keys().next().value!);
  details.set(key, mips);
  return mips;
}

// Pra cada pixel, a coordenada de detalhe e o triângulo dono. Passa um pouco da borda das ilhas.
export function rasterize(geo: THREE.BufferGeometry, detail: Float32Array, N: number) {
  const uv = geo.getAttribute("uv");
  const index = geo.index!;
  const count = index.count / 3;
  const margin = 4.5;
  const best = new Float32Array(N * N).fill(-margin);
  const owner = new Int32Array(N * N).fill(-1);
  const coord = new Float32Array(N * N * 2);
  // Quanto a coordenada de detalhe anda por pixel: du/dx, du/dy, dv/dx, dv/dy.
  const slope = new Float32Array(count * 4);
  let area = 0;
  let metres = 0;
  for (let t = 0; t < count; t++) {
    const p = [0, 1, 2].map((k) => index.getX(t * 3 + k));
    const x0 = uv.getX(p[0]) * N - 0.5, y0 = uv.getY(p[0]) * N - 0.5;
    const x1 = uv.getX(p[1]) * N - 0.5, y1 = uv.getY(p[1]) * N - 0.5;
    const x2 = uv.getX(p[2]) * N - 0.5, y2 = uv.getY(p[2]) * N - 0.5;
    const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(det) < 1e-6) continue;
    const u0 = detail[t * 6], v0 = detail[t * 6 + 1];
    const du1 = detail[t * 6 + 2] - u0, dv1 = detail[t * 6 + 3] - v0;
    const du2 = detail[t * 6 + 4] - u0, dv2 = detail[t * 6 + 5] - v0;
    const ux = (du1 * (y2 - y0) - du2 * (y1 - y0)) / det, uy = (du2 * (x1 - x0) - du1 * (x2 - x0)) / det;
    const vx = (dv1 * (y2 - y0) - dv2 * (y1 - y0)) / det, vy = (dv2 * (x1 - x0) - dv1 * (x2 - x0)) / det;
    slope.set([ux, uy, vx, vy], t * 4);
    area += Math.abs(det);
    metres += Math.abs(ux * vy - uy * vx) * Math.abs(det);
    const sign = det > 0 ? 1 : -1;
    const l0 = sign / Math.hypot(x1 - x0, y1 - y0), l1 = sign / Math.hypot(x2 - x1, y2 - y1), l2 = sign / Math.hypot(x0 - x2, y0 - y2);
    const xa = Math.max(0, Math.ceil(Math.min(x0, x1, x2) - margin)), xb = Math.min(N - 1, Math.floor(Math.max(x0, x1, x2) + margin));
    const ya = Math.max(0, Math.ceil(Math.min(y0, y1, y2) - margin)), yb = Math.min(N - 1, Math.floor(Math.max(y0, y1, y2) + margin));
    for (let y = ya; y <= yb; y++)
      for (let x = xa; x <= xb; x++) {
        const d = Math.min(
          ((x1 - x0) * (y - y0) - (y1 - y0) * (x - x0)) * l0,
          ((x2 - x1) * (y - y1) - (y2 - y1) * (x - x1)) * l1,
          ((x0 - x2) * (y - y2) - (y0 - y2) * (x - x2)) * l2,
          0,
        );
        const i = y * N + x;
        if (d <= best[i]) continue;
        best[i] = d;
        owner[i] = t;
        coord[i * 2] = u0 + ux * (x - x0) + uy * (y - y0);
        coord[i * 2 + 1] = v0 + vx * (x - x0) + vy * (y - y0);
      }
  }
  return { owner, coord, slope, texel: area > 0 ? Math.sqrt(metres / area) : 0.003 };
}

const ramp = (a: number, b: number, m: number) => {
  const t = Math.min(1, Math.max(0, (m - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// Película fina de sujeira escurece a cor, mas o brilho ainda é o de baixo; só a crosta grossa troca o acabamento.
const crust = (m: number) => ramp(0.4, 0.85, m);
// Na borda de uma camada dura entre metal e não metal, o pixel do meio com cor de metal e brilho de tinta vira um
// contorno branco. Por isso a cor clara do metal só aparece onde ele já é metal: um dos dois sai na frente.
const early = (m: number) => ramp(0, 0.6, m);
const late = (m: number) => ramp(0.4, 1, m);

function compose(geo: THREE.BufferGeometry, maps: SmartMaps, spec: SmartSpec): Maps {
  const N = maps.size;
  const px = maps.pixels;
  const { owner, coord, slope, texel } = rasterize(geo, maps.detail, N);
  const layers = (["base", "wear", "dirt", "top"] as const).map((which) => {
    const layer = layerOf(spec, which);
    const mips = detailMips(layer.detail, spec.seed);
    // Pixels do detalhe por pixel da peça: escolhe a versão que não pisca nem embaça.
    const ratio = (texel / layer.detail.scale) * SIZE;
    const mip = mips[Math.min(mips.length - 1, Math.max(0, Math.floor(Math.log2(ratio) + 0.35)))];
    const c = new THREE.Color(layer.color);
    return { ...mip, k: mip.n / layer.detail.scale, bump: layer.detail.bump, r: c.r, g: c.g, b: c.b, rough: layer.roughness, metal: layer.metalness, soft: layer.soft };
  });
  const [base, wear, dirt, top] = layers;
  const wearLeads = wear.metal - base.metal > 0.5;
  const dirtLeads = !dirt.soft && base.metal - dirt.metal > 0.5;
  const topLeads = !top.soft && base.metal - top.metal > 0.5;
  const tone = smartPresets[spec.preset].tone;
  // Degrau nas bordas das camadas duras: a tinta tem espessura e a ferrugem e o musgo crescem por cima.
  // Em cima de metal o degrau é bem menor: no brilho, qualquer um vira faísca.
  const step = [-0.35, dirt.soft ? 0 : 0.35, top.soft ? 0 : 0.4].map((v) => (base.metal > 0.5 ? v * 0.2 : v));

  const color = new Uint8Array(N * N * 4);
  const orm = new Uint8Array(N * N * 4);
  const normal = new Uint8Array(N * N * 4);
  const s = new Float32Array(CH);
  const sum = [0, 0, 0, 0, 0];
  let used = 0;

  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const t = owner[i];
      if (t < 0) continue;
      const pWear = px[i * 4] / 255, pDirt = px[i * 4 + 1] / 255, pTop = px[i * 4 + 2] / 255;
      const mWear = wearLeads ? late(pWear) : pWear, mDirt = dirtLeads ? early(pDirt) : pDirt, mTop = topLeads ? early(pTop) : pTop;
      const tn = (px[i * 4 + 3] - 127.5) / 127.5;
      const wTop = mTop, wDirt = mDirt * (1 - wTop), wWear = mWear * (1 - wTop - wDirt);
      const w = [1 - wTop - wDirt - wWear, wWear, wDirt, wTop];
      const fTop = top.soft ? crust(pTop) : topLeads ? late(pTop) : pTop;
      const fDirt = (dirt.soft ? crust(pDirt) : dirtLeads ? late(pDirt) : pDirt) * (1 - fTop);
      const fWear = (wearLeads ? early(pWear) : pWear) * (1 - fTop - fDirt);
      const f = [1 - fTop - fDirt - fWear, fWear, fDirt, fTop];
      const cu = coord[i * 2], cv = coord[i * 2 + 1];
      let r = 0, g = 0, b = 0, rough = 0, metal = 0, hu = 0, hv = 0;
      for (let l = 0; l < 4; l++) {
        const wl = w[l];
        if (wl < 0.003 && f[l] < 0.003) continue;
        const L = layers[l];
        const mask = L.n - 1;
        const fx = cu * L.k - 0.5, fy = -cv * L.k - 0.5;
        const ix = Math.floor(fx), iy = Math.floor(fy);
        const ax = fx - ix, ay = fy - iy;
        const p00 = ((iy & mask) * L.n + (ix & mask)) * CH, p10 = ((iy & mask) * L.n + ((ix + 1) & mask)) * CH;
        const p01 = (((iy + 1) & mask) * L.n + (ix & mask)) * CH, p11 = (((iy + 1) & mask) * L.n + ((ix + 1) & mask)) * CH;
        const k00 = (1 - ax) * (1 - ay), k10 = ax * (1 - ay), k01 = (1 - ax) * ay, k11 = ax * ay;
        const D = L.data;
        for (let c = 0; c < CH; c++) s[c] = D[p00 + c] * k00 + D[p10 + c] * k10 + D[p01 + c] * k01 + D[p11 + c] * k11;
        // Tinta e madeira nunca são de uma cor só, e a camada de cima também varia.
        const shade = s[0] * wl * (l === 0 ? 1 + tn * tone : l === 3 ? 0.8 + tn * 0.5 + 0.2 * mWear : 1);
        r += Math.min(1, L.r * shade);
        g += Math.min(1, L.g * shade);
        b += Math.min(1, L.b * shade);
        rough += L.rough * s[1] * f[l];
        metal += L.metal * s[2] * f[l];
        hu += s[3] * L.bump * f[l];
        hv += s[4] * L.bump * f[l];
      }
      const o = i * 4;
      color[o] = encode[Math.max(0, Math.min(4096, (r * 4096) | 0))];
      color[o + 1] = encode[Math.max(0, Math.min(4096, (g * 4096) | 0))];
      color[o + 2] = encode[Math.max(0, Math.min(4096, (b * 4096) | 0))];
      color[o + 3] = 255;
      orm[o] = 255;
      orm[o + 1] = Math.min(255, Math.max(5, rough * 255 + 0.5));
      orm[o + 2] = Math.min(255, metal * 255 + 0.5);
      orm[o + 3] = 255;

      // O relevo do detalhe gira junto com a ilha.
      const j = t * 4;
      const q = 1 / (Math.sqrt(Math.abs(slope[j] * slope[j + 3] - slope[j + 1] * slope[j + 2])) || 1);
      let sx = (slope[j] * hu + slope[j + 2] * hv) * q;
      let sy = (slope[j + 1] * hu + slope[j + 3] * hv) * q;
      const left = x > 0 && owner[i - 1] >= 0 ? o - 4 : o, right = x < N - 1 && owner[i + 1] >= 0 ? o + 4 : o;
      const down = y > 0 && owner[i - N] >= 0 ? o - N * 4 : o, up = y < N - 1 && owner[i + N] >= 0 ? o + N * 4 : o;
      for (let c = 0; c < 3; c++) {
        if (step[c] === 0) continue;
        sx += ((px[right + c] - px[left + c]) / 255) * step[c];
        sy += ((px[up + c] - px[down + c]) / 255) * step[c];
      }
      const inv = 127.5 / Math.sqrt(sx * sx + sy * sy + 1);
      normal[o] = 127.5 - sx * inv + 0.5;
      normal[o + 1] = 127.5 - sy * inv + 0.5;
      normal[o + 2] = 127.5 + inv + 0.5;
      normal[o + 3] = 255;
      used++;
      sum[0] += color[o]; sum[1] += color[o + 1]; sum[2] += color[o + 2]; sum[3] += orm[o + 1]; sum[4] += orm[o + 2];
    }

  // O vazio entre as ilhas fica com a média: de longe, a textura reduzida não puxa preto pras bordas.
  const mean = sum.map((v) => Math.round(v / Math.max(used, 1)));
  for (let i = 0; i < N * N; i++) {
    if (owner[i] >= 0) continue;
    color.set([mean[0], mean[1], mean[2], 255], i * 4);
    orm.set([255, mean[3], mean[4], 255], i * 4);
    normal.set([128, 128, 255, 255], i * 4);
  }

  const texture = (data: Uint8Array<ArrayBuffer>) => {
    const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  };
  const out = { map: texture(color), orm: texture(orm), normal: texture(normal) };
  out.map.colorSpace = THREE.SRGBColorSpace;
  // No .glb a cor vai em JPEG, e o relevo em PNG, onde a compressão apareceria no brilho. Rugosidade/metal só vai em
  // JPEG se o metal for igual na peça toda: ele borra a troca de metal pra tinta e deixa um contorno claro.
  out.map.userData.mimeType = "image/jpeg";
  if (layers.every((l) => l.metal === base.metal)) out.orm.userData.mimeType = "image/jpeg";
  return out;
}

// Põe as imagens nas peças com material inteligente e tira os dados pesados, que não podem ir pro .glb.
export function applySmartMaps(root: THREE.Object3D) {
  const used = new Set<number>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const maps = o.userData.smartMaps as SmartMaps | undefined;
    if (!maps) return;
    delete o.userData.smartMaps;
    const m = o.material as THREE.MeshStandardMaterial;
    let hit = ready.get(maps.id);
    if (!hit) hit = compose(o.geometry, maps, m.userData.smart as SmartSpec);
    ready.delete(maps.id);
    ready.set(maps.id, hit);
    used.add(maps.id);
    m.map = hit.map;
    m.roughnessMap = m.metalnessMap = hit.orm;
    m.normalMap = hit.normal;
    m.needsUpdate = true;
  });
  for (const [id, maps] of ready) {
    if (ready.size <= KEEP) break;
    if (used.has(id)) continue;
    for (const t of Object.values(maps)) t.dispose();
    ready.delete(id);
  }
}
