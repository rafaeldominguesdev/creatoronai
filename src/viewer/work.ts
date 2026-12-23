import * as THREE from "three";
import { unwrapCorners } from "../uv.js";
import { bakeDetail } from "./detail-bake.js";
import { receivePictures } from "./pictures.js";
import { applyTextures } from "./textures.js";
import { checkerCanvas } from "./checker.js";
import { drawUV, uvPictureOf } from "./uv-draw.js";
import type { CheckJob } from "./check/index.js";

// Contas pesadas feitas na janela escondida, pro app continuar respondendo.
export function toGeometry(g: { position: Float32Array; normal: Float32Array; index: Uint32Array | null; uv?: Float32Array }): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(g.position, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(g.normal, 3));
  if (g.uv) geo.setAttribute("uv", new THREE.BufferAttribute(g.uv, 2));
  if (g.index) geo.setIndex(new THREE.BufferAttribute(g.index, 1));
  return geo;
}

const jobs: Record<string, (data: any) => unknown> = {
  check: async (job: CheckJob) => (await import("./check/index.js")).checkFile(job),

  unwrap: ({ geometry, scale, recipe }) => unwrapCorners(toGeometry(geometry), new THREE.Vector3(...scale), recipe),

  async bake({ high, low, matrix, shift, ...rest }) {
    await receivePictures(high);
    const root = new THREE.ObjectLoader().parse(high);
    applyTextures(root);
    return bakeDetail({ ...rest, high: root, low: toGeometry(low), matrix: new THREE.Matrix4().fromArray(matrix), shift: new THREE.Vector3().fromArray(shift) });
  },

  // Foto da peça aberta no plano, com a imagem dela (ou o xadrez) no fundo.
  async uvmap({ scene, name, size, checker }) {
    await receivePictures(scene);
    const root = new THREE.ObjectLoader().parse(scene);
    applyTextures(root);
    const o = root.getObjectByName(name);
    if (!(o instanceof THREE.Mesh)) throw new Error(`"${name}" não é uma peça com malha`);
    const map = (Array.isArray(o.material) ? o.material[0] : o.material).map as THREE.Texture | null;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    drawUV(canvas, uvPictureOf(o, checker ? checkerCanvas() : drawable(map)));
    return canvas.toDataURL("image/png").split(",")[1];
  },
};

// Textura feita de números (pintura, material inteligente) vira desenho.
export function drawable(t: THREE.Texture | null): (CanvasImageSource & { width: number; height: number }) | undefined {
  const img = t?.image as any;
  if (!img?.width) return undefined;
  if (!img.data) return img;
  const c = new OffscreenCanvas(img.width, img.height);
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.data.buffer.slice(img.data.byteOffset, img.data.byteOffset + img.width * img.height * 4)), img.width, img.height), 0, 0);
  if (!t!.flipY) {
    // Números guardados de baixo pra cima.
    const f = new OffscreenCanvas(img.width, img.height), g = f.getContext("2d")!;
    g.scale(1, -1);
    g.drawImage(c, 0, -img.height);
    return f;
  }
  return c;
}

export function startWork() {
  window.creator.onWork(async ({ id, kind, data }) => {
    try {
      window.creator.worked(id, { ok: await jobs[kind](data) });
    } catch (err) {
      window.creator.worked(id, { error: err instanceof Error ? err.message : String(err) });
    }
  });
}
