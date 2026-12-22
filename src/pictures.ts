import { createHash } from "node:crypto";
import * as THREE from "three";
import type { Picture, PictureSet } from "./picture-types.js";

export type { Picture, PictureSet, PictureUse } from "./picture-types.js";

export const pictureSlots = ["map", "normal", "orm", "emissive", "ao", "rough", "metal"] as const;
export const MAX_SIDE = 8192;

const store = new Map<string, Picture>();
const encoded = new WeakMap<Picture, string>();

// Tipo e tamanho lidos dos próprios bytes: o que o arquivo diz de si mesmo não é confiável.
export function sniff(b: Uint8Array): { mime: string; width: number; height: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const text = (at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
  if (b.length > 24 && v.getUint32(0) === 0x89504e47 && text(12, 4) === "IHDR") return { mime: "image/png", width: v.getUint32(16), height: v.getUint32(20) };
  if (b.length > 30 && text(0, 4) === "RIFF" && text(8, 4) === "WEBP") {
    const kind = text(12, 4);
    if (kind === "VP8X") return { mime: "image/webp", width: 1 + (v.getUint32(24, true) & 0xffffff), height: 1 + (v.getUint16(27, true) | (b[29] << 16)) };
    if (kind === "VP8L") {
      const bits = v.getUint32(21, true);
      return { mime: "image/webp", width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
    return { mime: "image/webp", width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length; ) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) {
        i++;
        continue;
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { mime: "image/jpeg", width: v.getUint16(i + 7), height: v.getUint16(i + 5) };
      i += 2 + v.getUint16(i + 2);
    }
  }
  return null;
}

// Guarda a imagem e devolve o código dela; a mesma imagem duas vezes ocupa um lugar só.
export function addPicture(bytes: Uint8Array): string {
  const info = sniff(bytes);
  if (!info) throw new Error("formato de imagem não suportado (use PNG, JPEG ou WebP)");
  if (!info.width || !info.height || info.width > MAX_SIDE || info.height > MAX_SIDE) throw new Error(`imagem de ${info.width}x${info.height}; o limite é ${MAX_SIDE} pixels de lado`);
  const id = createHash("sha1").update(bytes).digest("hex");
  if (!store.has(id)) store.set(id, { ...info, data: new Uint8Array(bytes) });
  return id;
}

export const getPicture = (id: string) => store.get(id);

export function picturesOf(o: THREE.Object3D): PictureSet | undefined {
  if (!(o instanceof THREE.Mesh)) return undefined;
  const m = (Array.isArray(o.material) ? o.material[0] : o.material) as THREE.Material | undefined;
  return m?.userData?.pictures as PictureSet | undefined;
}

// As imagens que as peças de uma cena usam.
export function usedPictures(root: THREE.Object3D): Record<string, Picture> {
  const out: Record<string, Picture> = {};
  root.traverse((o) => {
    const set = picturesOf(o);
    if (!set) return;
    for (const slot of pictureSlots) {
      const id = set[slot]?.id;
      const p = id && store.get(id);
      if (id && p) out[id] = p;
    }
  });
  return out;
}

export function savePictures(root: THREE.Object3D): Record<string, string> {
  return Object.fromEntries(
    Object.entries(usedPictures(root)).map(([id, p]) => {
      let text = encoded.get(p);
      if (text === undefined) encoded.set(p, (text = Buffer.from(p.data).toString("base64")));
      return [id, text!];
    }),
  );
}

// O código sai de novo dos bytes; imagem estragada fica de fora e a peça aparece só com a cor.
export function loadPictures(saved: unknown) {
  if (!saved || typeof saved !== "object") return;
  for (const text of Object.values(saved)) {
    if (typeof text !== "string") continue;
    try {
      addPicture(Buffer.from(text, "base64"));
    } catch {
      // Projeto mexido por fora.
    }
  }
}
