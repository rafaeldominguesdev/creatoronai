import * as THREE from "three";
import type { MaterialDef, Model, Prim } from "./model.js";

// Imagens de cada material no jeito que .obj e .fbx entendem: cor já multiplicada, relevo com o verde pra cima,
// aspereza e metal separados em cinza. Imagem que já serve vai com os bytes originais.
export interface Pic {
  name: string;
  bytes: Uint8Array<ArrayBuffer>;
  mime: string;
}

export interface MaterialPics {
  color?: Pic;
  normal?: Pic;
  rough?: Pic;
  metal?: Pic;
  emissive?: Pic;
  // Valor único quando a imagem inteira tem um valor só.
  roughValue: number;
  metalValue: number;
}

type Edit = (p: Uint8ClampedArray) => void;

const extension = (mime: string) => (mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png");

async function pixels(bytes: Uint8Array<ArrayBuffer>, mime: string): Promise<ImageData> {
  const bmp = await createImageBitmap(new Blob([bytes], { type: mime }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

async function encode(img: ImageData, mime: string): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(img.width, img.height);
  canvas.getContext("2d")!.putImageData(img, 0, 0);
  return new Uint8Array(await (await canvas.convertToBlob({ type: mime, quality: 0.92 })).arrayBuffer());
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const toSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

function tint(f: number[]): Edit {
  const lut = [0, 1, 2].map((c) => Uint8ClampedArray.from({ length: 256 }, (_, i) => Math.round(toSrgb(Math.min(1, toLinear(i / 255) * f[c])) * 255)));
  return (p) => {
    for (let i = 0; i < p.length; i += 4) for (let c = 0; c < 3; c++) p[i + c] = lut[c][p[i + c]];
  };
}

function relief(down: boolean, scale: number): Edit {
  return (p) => {
    for (let i = 0; i < p.length; i += 4) {
      let x = (p[i] / 255) * 2 - 1;
      let y = (p[i + 1] / 255) * 2 - 1;
      let z = (p[i + 2] / 255) * 2 - 1;
      x *= scale;
      y *= down ? -scale : scale;
      const l = Math.hypot(x, y, z) || 1;
      z /= l;
      p[i] = (x / l + 1) * 127.5;
      p[i + 1] = (y / l + 1) * 127.5;
      p[i + 2] = (z + 1) * 127.5;
    }
  };
}

// As tangentes do .glb contam pra que lado o verde do relevo aponta.
function greenDown(p: Prim): boolean {
  if (!p.tangent || !p.uv || !p.normal) return false;
  let vote = 0;
  const [n, t, b] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const step = Math.max(1, Math.floor(p.index.length / 3 / 200)) * 3;
  for (let f = 0; f + 2 < p.index.length; f += step) {
    const [i, j, k] = [p.index[f], p.index[f + 1], p.index[f + 2]];
    const [du1, dv1, du2, dv2] = [p.uv[j * 2] - p.uv[i * 2], p.uv[j * 2 + 1] - p.uv[i * 2 + 1], p.uv[k * 2] - p.uv[i * 2], p.uv[k * 2 + 1] - p.uv[i * 2 + 1]];
    const det = du1 * dv2 - du2 * dv1;
    if (!det) continue;
    const e = (c: number) => ((p.position[k * 3 + c] - p.position[i * 3 + c]) * du1 - (p.position[j * 3 + c] - p.position[i * 3 + c]) * du2) / det;
    b.crossVectors(n.fromArray(p.normal, i * 3), t.fromArray(p.tangent, i * 4)).multiplyScalar(p.tangent[i * 4 + 3]);
    vote += Math.sign(b.x * e(0) + b.y * e(1) + b.z * e(2));
  }
  return vote > 0;
}

// Vidro no .fbx: com imagem na cor, a Godot tira a transparência do alfa dela e esquece a opacidade do material;
// sem imagem, nem fica transparente. Por isso o alfa certo vai na imagem (uma lisa, se a peça não tem).
const fade = (alpha: number): Edit => (p) => {
  for (let i = 3; i < p.length; i += 4) p[i] = Math.round(p[i] * alpha);
};

export async function materialPics(model: Model, glass = false): Promise<MaterialPics[]> {
  const users = new Map<number, Prim>();
  for (const m of model.meshes) for (const p of m.prims) if (!users.has(p.material)) users.set(p.material, p);
  const done = new Map<string, Promise<{ pic?: Pic; flat?: number }>>();
  let seq = 0;
  const make = (image: number, key: string, label: string, edit?: Edit, gray?: { channel: number; factor: number }, as?: string) => {
    const id = `${image}|${key}`;
    let hit = done.get(id);
    if (!hit) {
      const name = `${label}_${++seq}`;
      hit = (async () => {
        const src = model.images[image];
        if (!edit && !gray) return { pic: { name: `${name}.${extension(src.mime)}`, bytes: src.bytes, mime: src.mime } };
        const img = await pixels(src.bytes, src.mime);
        if (gray) {
          const d = img.data;
          let [lo, hi] = [255, 0];
          for (let i = 0; i < d.length; i += 4) {
            const v = d[i + gray.channel] * gray.factor;
            d[i] = d[i + 1] = d[i + 2] = v;
            d[i + 3] = 255;
            if (d[i] < lo) lo = d[i];
            if (d[i] > hi) hi = d[i];
          }
          // JPEG treme um pouco mesmo num valor só.
          if (hi - lo <= 3) return { flat: (lo + hi) / 510 };
        } else edit!(img.data);
        const mime = as ?? src.mime;
        return { pic: { name: `${name}.${extension(mime)}`, bytes: await encode(img, mime), mime } };
      })();
      done.set(id, hit);
    }
    return hit;
  };

  return Promise.all(
    model.materials.map(async (m: MaterialDef, i): Promise<MaterialPics> => {
      const p = users.get(i);
      const out: MaterialPics = { roughValue: m.rough, metalValue: m.metal };
      const see = glass && m.alpha === "BLEND";
      if (see && !(m.map && p?.uv)) {
        const img = new ImageData(4, 4);
        const rgb = m.color.slice(0, 3).map((c) => Math.round(toSrgb(c) * 255));
        for (let k = 0; k < img.data.length; k += 4) img.data.set([...rgb, Math.round(m.color[3] * 255)], k);
        out.color = { name: `vidro_${i}_${rgb.map((c) => c.toString(16).padStart(2, "0")).join("")}.png`, bytes: await encode(img, "image/png"), mime: "image/png" };
      }
      if (!p?.uv) return out;
      const white = m.color.slice(0, 3).every((c) => c > 0.999);
      if (m.map && see) out.color = (await make(m.map.image, `vidro${m.color}`, "corvidro", (d) => (tint(m.color)(d), fade(m.color[3])(d)), undefined, "image/png")).pic;
      else if (m.map) out.color = (await make(m.map.image, white ? "" : `cor${m.color}`, "cor", white ? undefined : tint(m.color))).pic;
      if (m.normal) {
        const down = greenDown(p);
        const same = !down && Math.abs(m.normalScale - 1) < 0.001;
        out.normal = (await make(m.normal.image, same ? "" : `relevo${down}${m.normalScale}`, "relevo", same ? undefined : relief(down, m.normalScale))).pic;
      }
      if (m.orm) {
        const [r, k] = await Promise.all([
          make(m.orm.image, `aspereza${m.rough}`, "aspereza", undefined, { channel: 1, factor: m.rough }),
          make(m.orm.image, `metal${m.metal}`, "metal", undefined, { channel: 2, factor: m.metal }),
        ]);
        out.rough = r.pic;
        out.metal = k.pic;
        out.roughValue = r.flat ?? 1;
        out.metalValue = k.flat ?? 1;
      }
      if (m.emissiveMap) {
        const full = m.emissive.every((c) => c > 0.999);
        out.emissive = (await make(m.emissiveMap.image, full ? "" : `brilho${m.emissive}`, "brilho", full ? undefined : tint(m.emissive))).pic;
      }
      return out;
    }),
  );
}
