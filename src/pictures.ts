import { createHash } from "node:crypto";
import * as THREE from "three";
import type { Picture, PictureSet } from "./picture-types.js";
import { sniff } from "./sniff.js";

export type { Picture, PictureSet, PictureUse } from "./picture-types.js";
export { sniff };

export const pictureSlots = ["map", "normal", "orm", "emissive", "ao", "rough", "metal"] as const;
export const MAX_SIDE = 8192;

const store = new Map<string, Picture>();
const encoded = new WeakMap<Picture, string>();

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
