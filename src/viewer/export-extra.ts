import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";

// O .glb com imagem comprimida, tamanho máximo de imagem e os níveis de longe escondidos.
const QUALITY = 0.92;
const slots = ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "aoMap"] as const;

export async function exportWith(root: THREE.Object3D, opts: { textures?: "png" | "webp"; textureSize?: number }): Promise<ArrayBuffer> {
  if (opts.textures === "webp") {
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      for (const m of [o.material].flat() as THREE.MeshStandardMaterial[])
        for (const s of slots) if (m[s]) m[s]!.userData = { ...m[s]!.userData, mimeType: "image/webp" };
    });
  }
  const exporter = new GLTFExporter();
  exporter.register((writer) => {
    const w = writer as unknown as { extensionsUsed: Record<string, boolean> };
    return {
      writeNode(o: THREE.Object3D, node: { extensions?: Record<string, unknown> }) {
        if (!o.userData.lodLevel) return;
        w.extensionsUsed.KHR_node_visibility = true;
        node.extensions = { ...node.extensions, KHR_node_visibility: { visible: false } };
      },
    } as never;
  });
  // O exportador grava WebP com qualidade 0,8, que borra o relevo.
  const Canvas = OffscreenCanvas.prototype;
  const encode = Canvas.convertToBlob;
  const page = HTMLCanvasElement.prototype;
  const encodePage = page.toBlob;
  Canvas.convertToBlob = function (this: OffscreenCanvas, o) {
    return encode.call(this, o?.type === "image/webp" ? { ...o, quality: QUALITY } : o);
  };
  page.toBlob = function (this: HTMLCanvasElement, done, type, quality) {
    encodePage.call(this, done, type, type === "image/webp" ? QUALITY : quality);
  };
  try {
    return (await exporter.parseAsync(root, { binary: true, animations: root.animations, ...(opts.textureSize ? { maxTextureSize: opts.textureSize } : {}) })) as ArrayBuffer;
  } finally {
    Canvas.convertToBlob = encode;
    page.toBlob = encodePage;
  }
}
