import * as THREE from "three";
import { redraw } from "./idle.js";
import { addTangents } from "./tangents.js";
import type { Picture, PictureSet, PictureUse } from "../picture-types.js";

// Imagens dos modelos importados: chegam junto com a cena, uma vez cada, e viram texturas aqui.
const bitmaps = new Map<string, ImageBitmap>();
const mimes = new Map<string, string>();
const loading = new Map<string, Promise<void>>();
const textures = new Map<string, THREE.Texture>();
const KEEP = 96;

export function receivePictures(data: unknown): Promise<unknown> {
  const pictures = ((data as { pictures?: Record<string, Picture> })?.pictures ?? {}) as Record<string, Picture>;
  for (const [id, p] of Object.entries(pictures)) {
    if (bitmaps.has(id) || loading.has(id)) continue;
    mimes.set(id, p.mime);
    loading.set(
      id,
      createImageBitmap(new Blob([p.data as Uint8Array<ArrayBuffer>], { type: p.mime }), { premultiplyAlpha: "none", colorSpaceConversion: "none" })
        .then((b) => void bitmaps.set(id, b))
        // Imagem estragada: a peça fica só com a cor.
        .catch(() => console.warn(`imagem ${id.slice(0, 8)} não abriu`))
        .finally(() => loading.delete(id)),
    );
  }
  return Promise.all(loading.values());
}

// Imagem maior que o limite escolhido é desenhada menor.
function shrink(bitmap: ImageBitmap, max?: number): ImageBitmap | OffscreenCanvas {
  const k = max ? max / Math.max(bitmap.width, bitmap.height) : 1;
  if (k >= 1) return bitmap;
  let from: ImageBitmap | OffscreenCanvas = bitmap;
  const [w, h] = [Math.max(1, Math.round(bitmap.width * k)), Math.max(1, Math.round(bitmap.height * k))];
  // De metade em metade: reduzir muito de uma vez deixa a imagem serrilhada.
  while (from.width > w) {
    const c: OffscreenCanvas = new OffscreenCanvas(Math.max(w, Math.ceil(from.width / 2)), Math.max(h, Math.ceil(from.height / 2)));
    const g = c.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(from, 0, 0, c.width, c.height);
    from = c;
  }
  return from;
}

function textureOf(use: PictureUse, color: boolean, bitmap: ImageBitmap, max?: number): THREE.Texture {
  const key = JSON.stringify([use, color, max]);
  let t = textures.get(key);
  if (!t) {
    t = new THREE.Texture(shrink(bitmap, max));
    t.flipY = false;
    t.wrapS = use.wrapS as THREE.Wrapping;
    t.wrapT = use.wrapT as THREE.Wrapping;
    t.repeat.set(...use.repeat);
    t.offset.set(...use.offset);
    t.rotation = use.rotation;
    t.anisotropy = 8;
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    // O exportador só escreve JPEG sem perguntar nada; WebP sai como PNG, que toda engine lê.
    t.userData.mimeType = mimes.get(use.id) === "image/jpeg" ? "image/jpeg" : "image/png";
    t.needsUpdate = true;
  }
  textures.delete(key);
  textures.set(key, t);
  return t;
}

export function applyPictures(root: THREE.Object3D) {
  const inUse = new Set<THREE.Texture>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const m of (Array.isArray(o.material) ? o.material : [o.material]) as THREE.MeshStandardMaterial[]) {
      const set = m.userData?.pictures as PictureSet | undefined;
      if (!set) continue;
      const put = (use: PictureUse | undefined, color: boolean, assign: (t: THREE.Texture) => void) => {
        if (!use) return;
        const go = () => {
          const b = bitmaps.get(use.id);
          if (!b) return;
          const t = textureOf(use, color, b, set.max);
          inUse.add(t);
          assign(t);
          m.needsUpdate = true;
          redraw();
        };
        const wait = loading.get(use.id);
        if (wait) void wait.then(go);
        else go();
      };
      put(set.map, true, (t) => (m.map = t));
      put(set.normal, false, (t) => (m.normalMap = t));
      put(set.orm, false, (t) => (m.roughnessMap = m.metalnessMap = t));
      put(set.rough, false, (t) => (m.roughnessMap = t));
      put(set.metal, false, (t) => (m.metalnessMap = t));
      put(set.emissive, true, (t) => (m.emissiveMap = t));
      put(set.ao, false, (t) => (m.aoMap = t));
      const bump = set.normalScale ?? 1;
      // Detalhe assado foi medido com estas tangentes: sem elas o relevo sairia com emendas.
      if (set.baked && set.normal && o.geometry.getAttribute("uv")) {
        if (!o.geometry.getAttribute("tangent")) addTangents(o.geometry, "all");
        m.normalScale.set(bump, set.greenDown ? -bump : bump);
      } else if (set.normal) m.normalScale.set(bump, set.greenDown ? bump : -bump);
    }
  });
  for (const [key, t] of textures) {
    if (textures.size <= KEEP) break;
    if (inUse.has(t)) continue;
    t.dispose();
    textures.delete(key);
  }
}
