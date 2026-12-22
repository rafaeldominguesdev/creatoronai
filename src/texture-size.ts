import * as THREE from "three";
import { meshesOf } from "./images.js";
import { getPicture, picturesOf, type PictureSet } from "./pictures.js";
import { measurePieces } from "./unwrap.js";

// Tamanho das imagens de cada peça. A imagem original fica guardada no projeto: diminuir tem volta.
export const SIZES = [256, 512, 1024, 2048, 4096] as const;
const fit = (px: number) => SIZES.reduce((a, b) => (Math.abs(Math.log2(b / px)) < Math.abs(Math.log2(a / px)) ? b : a));
const biggest = (set: PictureSet) => {
  let max = 0;
  for (const u of [set.map, set.normal, set.orm, set.rough, set.metal, set.emissive, set.ao]) {
    const p = getPicture(u?.id ?? "");
    if (p) max = Math.max(max, p.width, p.height);
  }
  return max;
};

export function setTextureSize(root: THREE.Object3D, o: { size?: number | "original"; density?: number }): string[] {
  if ((o.size === undefined) === (o.density === undefined)) throw new Error("Mande size (tamanho certo) ou density (pixels por metro, e o app escolhe o tamanho de cada peça), um dos dois");
  // Densidade sai da medida de agora: dobrar os pixels por metro é dobrar o lado da imagem.
  const now = o.density ? new Map(measurePieces(root.name || undefined, Infinity).pieces.map((p) => [p.name, p])) : null;
  const lines = new Map<string, string[]>();
  const say = (what: string, name: string) => lines.set(what, [...(lines.get(what) ?? []), name]);
  let done = 0;
  for (const mesh of meshesOf(root)) {
    if (mesh.userData.decal && !root.userData.decal && now) continue;
    const m = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
    let want = o.size;
    if (now) {
      const p = now.get(mesh.name);
      if (!p?.perMetre) continue;
      want = fit((p.pixels * o.density!) / p.perMetre);
    }
    const set = picturesOf(mesh);
    const mats = [mesh.material].flat() as THREE.Material[];
    if (set) {
      const top = biggest(set);
      const back = want === "original" || (want as number) >= top;
      // Material novo: o desfazer guarda o antigo por referência.
      const next = mats.map((x) => {
        const old = x.userData?.pictures as PictureSet | undefined;
        if (!old) return x;
        const c = x.clone();
        const { max: _m, ...rest } = old;
        c.userData = { ...x.userData, pictures: back ? rest : { ...rest, max: want as number } };
        return c;
      });
      mesh.material = Array.isArray(mesh.material) ? next : next[0];
      if (want !== "original" && (want as number) > top) say(`a imagem original só tem ${top} px, e aumentar não cria detalhe: ficou em ${top}`, mesh.name);
      else say(`imagens de ${back ? top : want} px`, mesh.name);
      done++;
    } else if (m.userData?.smart || (mesh.userData.paint as unknown[] | undefined)?.length) {
      // Estas imagens são desenhadas pelo app a cada mudança: acima de 2048 travaria.
      const side = want === "original" ? undefined : Math.min(2048, Math.max(512, want as number));
      if (m.userData?.smart) {
        const c = m.clone();
        const { resolution: _r, ...rest } = m.userData.smart;
        c.userData = { ...m.userData, smart: side ? { ...rest, resolution: side } : rest };
        mesh.material = c;
      } else if (side) mesh.userData.texSize = side;
      else delete mesh.userData.texSize;
      say(side ? `imagens de ${side} px${side !== want ? " (material inteligente e pintura vão de 512 a 2048)" : ""}` : "tamanho automático", mesh.name);
      done++;
    } else if (m.userData?.texture) say("textura que se repete, sempre de 512 px: mude a nitidez com o scale do set_texture", mesh.name);
  }
  if (!done && !lines.size) throw new Error(`"${root.name}" não tem imagem nenhuma. Ponha com set_image, set_smart_material ou bake_detail`);
  return [...lines].map(([what, names]) => `${names.slice(0, 8).join(", ")}${names.length > 8 ? ` e mais ${names.length - 8}` : ""}: ${what}`);
}
