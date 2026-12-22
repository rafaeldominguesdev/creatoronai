import * as THREE from "three";
import type { PaintBase, PaintMaps, PaintStroke } from "../paint-types.js";
import { rasterize } from "./smart-maps.js";
import { paintPixels, SIZE, type TextureSpec } from "./textures.js";

// Transforma os traços do pincel em imagem, por cima da cor, da textura ou do material inteligente da peça.
interface Pixels {
  n: number;
  color: Uint8Array;
  orm: Uint8Array;
  normal: Uint8Array;
}
interface Base extends Pixels {
  owner: Int32Array;
}
const bases = new Map<string, Base>();
const ready = new Map<string, { map: THREE.Texture; orm: THREE.Texture; normal: THREE.Texture }>();

// Cor, aspereza, metal e inclinação do relevo da textura comum, em tamanhos cada vez menores.
const CH = 7;
const mipCache = new Map<string, { n: number; data: Float32Array }[]>();
function mipsOf(spec: TextureSpec) {
  const key = [spec.kind, spec.color, spec.color2, spec.seed].join();
  const hit = mipCache.get(key);
  if (hit) return hit;
  const { color, orm, height } = paintPixels(spec, true);
  const data = new Float32Array(SIZE * SIZE * CH);
  const last = SIZE - 1;
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      data.set(
        [
          color[i * 4],
          color[i * 4 + 1],
          color[i * 4 + 2],
          orm[i * 4 + 1],
          orm[i * 4 + 2],
          (height[y * SIZE + ((x + 1) & last)] - height[y * SIZE + ((x - 1) & last)]) * 4,
          (height[((y - 1) & last) * SIZE + x] - height[((y + 1) & last) * SIZE + x]) * 4,
        ],
        i * CH,
      );
    }
  const mips = [{ n: SIZE, data }];
  for (let n = SIZE / 2; n >= 4; n /= 2) {
    const up = mips[mips.length - 1];
    const out = new Float32Array(n * n * CH);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++)
        for (let c = 0; c < CH; c++) {
          const a = (y * 2 * up.n + x * 2) * CH + c;
          out[(y * n + x) * CH + c] = (up.data[a] + up.data[a + CH] + up.data[a + up.n * CH] + up.data[a + up.n * CH + CH]) / 4;
        }
    mips.push({ n, data: out });
  }
  if (mipCache.size >= 12) mipCache.delete(mipCache.keys().next().value!);
  mipCache.set(key, mips);
  return mips;
}

function plainBase(geo: THREE.BufferGeometry, N: number, look: PaintBase, tex?: TextureSpec): Base {
  const corners = geo.index!.count;
  const old = geo.userData.detail as number[] | undefined;
  const { owner, coord, slope, texel } = rasterize(geo, old ? Float32Array.from(old) : new Float32Array(corners * 2), N);
  const color = new Uint8Array(N * N * 4).fill(255);
  const orm = new Uint8Array(N * N * 4).fill(255);
  const normal = new Uint8Array(N * N * 4).fill(255);
  const c = new THREE.Color(look.color);
  const hex = c.getHex(THREE.SRGBColorSpace);
  const flat = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
  for (let i = 0; i < N * N; i++) {
    color.set(flat, i * 4);
    orm[i * 4 + 1] = Math.max(5, look.roughness * 255);
    orm[i * 4 + 2] = look.metalness * 255;
    normal[i * 4] = normal[i * 4 + 1] = 128;
  }
  if (tex && old) {
    const mips = mipsOf(tex);
    const scale = Math.max(tex.scale, 0.01);
    const { n, data } = mips[Math.min(mips.length - 1, Math.max(0, Math.floor(Math.log2((texel / scale) * SIZE) + 0.35)))];
    const mask = n - 1;
    const k = n / scale;
    const s = new Float32Array(CH);
    const mean = new Float64Array(CH);
    let used = 0;
    for (let i = 0; i < N * N; i++) {
      const t = owner[i];
      if (t < 0) continue;
      const fx = coord[i * 2] * k - 0.5, fy = -coord[i * 2 + 1] * k - 0.5;
      const ix = Math.floor(fx), iy = Math.floor(fy);
      const ax = fx - ix, ay = fy - iy;
      const at = (x: number, y: number) => ((y & mask) * n + (x & mask)) * CH;
      const [p, q, r, u] = [at(ix, iy), at(ix + 1, iy), at(ix, iy + 1), at(ix + 1, iy + 1)];
      for (let j = 0; j < CH; j++) {
        s[j] = (data[p + j] * (1 - ax) + data[q + j] * ax) * (1 - ay) + (data[r + j] * (1 - ax) + data[u + j] * ax) * ay;
        mean[j] += s[j];
      }
      used++;
      color.set([s[0], s[1], s[2]], i * 4);
      orm[i * 4 + 1] = Math.max(5, s[3] * look.roughness);
      orm[i * 4 + 2] = s[4] * look.metalness;
      const j = t * 4;
      const z = tex.bump / (Math.sqrt(Math.abs(slope[j] * slope[j + 3] - slope[j + 1] * slope[j + 2])) || 1);
      const sx = (slope[j] * s[5] + slope[j + 2] * s[6]) * z, sy = (slope[j + 1] * s[5] + slope[j + 3] * s[6]) * z;
      const inv = 127.5 / Math.sqrt(sx * sx + sy * sy + 1);
      normal.set([127.5 - sx * inv + 0.5, 127.5 - sy * inv + 0.5, 127.5 + inv + 0.5], i * 4);
    }
    // O vazio entre os pedaços fica com a média, pra não puxar outra cor pras bordas.
    for (let i = 0; i < N * N; i++) if (owner[i] < 0) color.set([mean[0] / used, mean[1] / used, mean[2] / used], i * 4);
  }
  return { n: N, color, orm, normal, owner };
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function brush(geo: THREE.BufferGeometry, base: Base, strokes: PaintStroke[]): Pixels {
  const N = base.n;
  const color = base.color.slice();
  const orm = base.orm.slice();
  const pos = geo.getAttribute("position");
  const uv = geo.getAttribute("uv");
  const index = geo.index!;
  const tint = new Float32Array(N * N * 4);
  const cover = new Float32Array(N * N);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), nor = new THREE.Vector3(), e = new THREE.Vector3();
  const box = new THREE.Box3();
  for (const s of strokes) {
    const scale = new THREE.Vector3(...s.scale);
    const dabs = s.points.length / 3;
    const p = new Float32Array(s.points);
    for (let i = 0; i < dabs; i++) for (let k = 0; k < 3; k++) p[i * 3 + k] *= s.scale[k];
    const all = new THREE.Box3().setFromArray(p).expandByScalar(s.size);
    const touched: number[] = [];
    for (let t = 0; t < index.count / 3; t++) {
      const v = [index.getX(t * 3), index.getX(t * 3 + 1), index.getX(t * 3 + 2)];
      a.fromBufferAttribute(pos, v[0]).multiply(scale);
      b.fromBufferAttribute(pos, v[1]).multiply(scale);
      c.fromBufferAttribute(pos, v[2]).multiply(scale);
      box.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c);
      if (!box.intersectsBox(all)) continue;
      nor.copy(b).sub(a).cross(e.copy(c).sub(a)).normalize();
      box.expandByScalar(s.size);
      const near: number[] = [];
      for (let i = 0; i < dabs; i++) {
        const [x, y, z] = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
        if (x < box.min.x || x > box.max.x || y < box.min.y || y > box.max.y || z < box.min.z || z > box.max.z) continue;
        // O outro lado de uma peça fina não recebe tinta.
        const facing = smooth(0, 0.35, nor.x * s.normals[i * 3] + nor.y * s.normals[i * 3 + 1] + nor.z * s.normals[i * 3 + 2]);
        if (facing > 0) near.push(x, y, z, facing);
      }
      if (!near.length) continue;
      const x0 = uv.getX(v[0]) * N - 0.5, y0 = uv.getY(v[0]) * N - 0.5;
      const x1 = uv.getX(v[1]) * N - 0.5, y1 = uv.getY(v[1]) * N - 0.5;
      const x2 = uv.getX(v[2]) * N - 0.5, y2 = uv.getY(v[2]) * N - 0.5;
      const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (Math.abs(det) < 1e-6) continue;
      const texel = Math.sqrt(e.copy(b).sub(a).cross(c.clone().sub(a)).length() / Math.abs(det));
      const inner = Math.min(s.size * (1 - s.soft), s.size - texel);
      const [xa, xb] = [Math.max(0, Math.floor(Math.min(x0, x1, x2)) - 5), Math.min(N - 1, Math.ceil(Math.max(x0, x1, x2)) + 5)];
      const [ya, yb] = [Math.max(0, Math.floor(Math.min(y0, y1, y2)) - 5), Math.min(N - 1, Math.ceil(Math.max(y0, y1, y2)) + 5)];
      for (let y = ya; y <= yb; y++)
        for (let x = xa; x <= xb; x++) {
          const i = y * N + x;
          if (base.owner[i] !== t) continue;
          const w1 = ((x - x0) * (y2 - y0) - (x2 - x0) * (y - y0)) / det;
          const w2 = ((x1 - x0) * (y - y0) - (x - x0) * (y1 - y0)) / det;
          const w0 = 1 - w1 - w2;
          const px = a.x * w0 + b.x * w1 + c.x * w2, py = a.y * w0 + b.y * w1 + c.y * w2, pz = a.z * w0 + b.z * w1 + c.z * w2;
          let best = cover[i];
          for (let k = 0; k < near.length && best < 1; k += 4) {
            const d = Math.hypot(px - near[k], py - near[k + 1], pz - near[k + 2]);
            if (d < s.size) best = Math.max(best, (1 - smooth(inner, s.size, d)) * near[k + 3]);
          }
          if (best > 0) {
            if (cover[i] === 0) touched.push(i);
            cover[i] = best;
          }
        }
    }
    const hex = new THREE.Color(s.color).getHex(THREE.SRGBColorSpace);
    const rgb = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
    for (const i of touched) {
      const k = cover[i];
      cover[i] = 0;
      const o = i * 4;
      if (s.erase) {
        tint[o + 3] *= 1 - k;
        continue;
      }
      const alpha = k + tint[o + 3] * (1 - k);
      for (let j = 0; j < 3; j++) tint[o + j] = (rgb[j] * k + tint[o + j] * tint[o + 3] * (1 - k)) / alpha;
      tint[o + 3] = alpha;
    }
  }
  for (let i = 0; i < N * N; i++) {
    const o = i * 4;
    const k = tint[o + 3];
    if (k <= 0) continue;
    for (let j = 0; j < 3; j++) color[o + j] = color[o + j] * (1 - k) + tint[o + j] * k;
    orm[o + 1] = orm[o + 1] * (1 - k) + 150 * k;
    orm[o + 2] = orm[o + 2] * (1 - k);
  }
  return { n: N, color, orm, normal: base.normal };
}

function texture(data: Uint8Array, n: number, mime?: string) {
  const t = new THREE.DataTexture(data as Uint8Array<ArrayBuffer>, n, n, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  if (mime) t.userData.mimeType = mime;
  return t;
}

// Roda depois do material inteligente e antes da textura comum.
export function applyPaintMaps(root: THREE.Object3D) {
  const used = new Set<string>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const strokes = o.userData.paint as PaintStroke[] | undefined;
    const maps = o.userData.paintMaps as PaintMaps | undefined;
    delete o.userData.paintMaps;
    if (!strokes?.length || Array.isArray(o.material)) return;
    const m = o.material as THREE.MeshStandardMaterial;
    const smart = m.userData?.smart && m.map && m.roughnessMap && m.normalMap;
    const look = m.userData?.painted as PaintBase | undefined;
    if (!smart && !(maps && look)) return;
    const id = smart ? `s${m.map!.uuid}` : `p${maps!.id}|${JSON.stringify([look, m.userData.texture])}`;
    const key = `${id}|${JSON.stringify(strokes)}`;
    let hit = ready.get(key);
    if (!hit) {
      let base = bases.get(id);
      if (!base) {
        if (smart) {
          const px = (t: THREE.Texture) => t.image as { data: Uint8Array; width: number };
          const n = px(m.map!).width;
          base = { n, color: px(m.map!).data, orm: px(m.roughnessMap!).data, normal: px(m.normalMap!).data, owner: rasterize(o.geometry, new Float32Array(o.geometry.index!.count * 2), n).owner };
        } else base = plainBase(o.geometry, maps!.size, look!, m.userData.texture as TextureSpec | undefined);
      }
      bases.delete(id);
      bases.set(id, base);
      if (bases.size > 6) bases.delete(bases.keys().next().value!);
      const px = brush(o.geometry, base, strokes);
      hit = { map: texture(px.color, px.n, "image/jpeg"), orm: texture(px.orm, px.n, look && look.metalness < 0.05 ? "image/jpeg" : undefined), normal: texture(px.normal, px.n) };
      hit.map.colorSpace = THREE.SRGBColorSpace;
    }
    ready.delete(key);
    ready.set(key, hit);
    used.add(key);
    m.map = hit.map;
    m.roughnessMap = m.metalnessMap = hit.orm;
    m.normalMap = hit.normal;
    m.color.set("#ffffff");
    m.roughness = m.metalness = 1;
    m.needsUpdate = true;
  });
  for (const [key, maps] of ready) {
    if (ready.size <= 16) break;
    if (used.has(key)) continue;
    for (const t of Object.values(maps)) t.dispose();
    ready.delete(key);
  }
}
