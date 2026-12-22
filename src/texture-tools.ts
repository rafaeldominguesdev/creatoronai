import { z, type ZodRawShape } from "zod";
import { describeChange, find, freeName } from "./scene.js";
import { addDecal } from "./decal.js";
import { clearImage, imageLabels, imageUses, readImage, setImage } from "./images.js";

// Ferramentas de imagem, encaixe (UV) e detalhe passado de uma peça pra outra.

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export type Define = <S extends ZodRawShape>(name: string, kind: "read" | "change" | "history", description: string, input: S, run: (args: z.infer<z.ZodObject<S>>) => string | Content[] | Promise<string | Content[]>) => void;

const vec2 = z.tuple([z.number(), z.number()]);
const vec3 = z.tuple([z.number(), z.number(), z.number()]);

export function textureTools(define: Define) {
  define(
    "set_image",
    "change",
    "Põe uma imagem do computador (.png, .jpg, .webp) numa peça ou em todas as peças de um grupo: como cor, relevo (normal map), aspereza, metal ou brilho. Fica guardada no projeto e vai no .glb. " +
      "Sem size, a imagem aparece inteira em cada lado da peça (ou no encaixe feito com unwrap_uv); com size, repete a cada tantos metros. " +
      "Sem path, só ajusta a imagem que já está. path 'none' tira a imagem e devolve a cor de antes (use 'all' tira todas).",
    {
      name: z.string().describe("Peça ou grupo"),
      path: z.string().optional().describe("Caminho completo da imagem, ou 'none' pra tirar"),
      use: z.enum([...imageUses, "all"]).default("color").describe("Onde a imagem age; 'all' só com path 'none'"),
      size: z.number().min(0).max(1000).optional().describe("Tamanho de uma repetição em metros; 0 volta a mostrar inteira em cada lado"),
      scale: z.number().positive().max(1000).optional().describe("Aumenta (2) ou diminui (0.5) a imagem"),
      rotation: z.number().optional().describe("Giro em graus, sentido anti-horário"),
      offset: vec2.optional().describe("Desloca a imagem [direita, cima], em fração dela (0.5 = metade)"),
      wrap: z.enum(["repeat", "once", "mirror"]).optional().describe("Fora da imagem: repete, estica a borda (once) ou repete espelhada"),
      strength: z.number().min(0).max(10).optional().describe("Força do relevo ou do brilho"),
      green_down: z.boolean().optional().describe("Relevo feito pro DirectX (o verde aponta pra baixo). Padrão: OpenGL, o da Godot e do glTF"),
      transparency: z.enum(["none", "cut", "blend"]).optional().describe("Partes vazias da imagem: none = opaca, cut = recorta (folha, grade), blend = vidro"),
    },
    async ({ name, path, use, size, scale, rotation, offset, wrap, strength, green_down, transparency }) => {
      const root = find(name);
      if (path?.trim().toLowerCase() === "none") {
        const parts = clearImage(root, use);
        if (!parts.length) throw new Error(`"${name}" não tem ${use === "all" ? "nenhuma imagem" : `imagem de ${imageLabels[use]}`}`);
        return `Imagem tirada de ${parts.length} peça(s) de "${name}".`;
      }
      if (use === "all") throw new Error('use "all" só serve com path "none", pra tirar todas as imagens');
      const pic = path ? await readImage(path) : null;
      const parts = setImage(root, pic?.id ?? null, { use, size, scale, rotation, offset, wrap, strength, greenDown: green_down, transparency });
      const what = pic ? `Imagem ${pic.label} (${pic.width}x${pic.height}) como ${imageLabels[use]}` : `Imagem de ${imageLabels[use]} ajustada`;
      return `${what} em ${parts.length} peça(s) de "${name}".\n${describeChange(name)}`;
    },
  );

  define(
    "add_decal",
    "change",
    "Cola uma imagem num ponto da superfície, como adesivo, logo, número, placa ou rachadura (PNG com fundo transparente). Acompanha a curva da peça, vira uma peça própria presa nela e vai no .glb. " +
      "Pra mudar, apague com delete_object e cole de novo.",
    {
      target: z.string().describe("Peça ou grupo onde colar"),
      path: z.string().describe("Caminho completo da imagem .png, .jpg ou .webp"),
      at: vec3.describe("Ponto do mundo em cima da superfície (o app acha o ponto mais perto dela)"),
      size: z.number().positive().max(1000).describe("Largura em metros; a altura segue a imagem"),
      rotation: z.number().default(0).describe("Giro em graus, sentido anti-horário"),
      direction: vec3.optional().describe("Pra onde a superfície olha, pra fora (padrão: a face mais perto do ponto)"),
      name: z.string().optional(),
    },
    async ({ target, path, at, size, rotation, direction, name }) => {
      const root = find(target);
      if (direction && Math.hypot(...direction) < 1e-6) throw new Error("direction não pode ser [0,0,0]");
      if (name && freeName(name) !== name) throw new Error(`Já existe um objeto chamado "${name}"`);
      const pic = await readImage(path);
      const { mesh, on } = addDecal(root, { name: name ?? freeName("adesivo"), at, direction, width: size, aspect: pic.width / pic.height, rotation, picture: pic.id });
      return `Criado "${mesh.name}" colado em "${on}" (${pic.label}, ${size} x ${Number((size / (pic.width / pic.height)).toPrecision(3))} m).\n${describeChange(mesh.name)}`;
    },
  );
}
