import { z, type ZodRawShape } from "zod";
import * as THREE from "three";
import { compile, describeChange, find, freeName, scene } from "./scene.js";
import { usedPictures } from "./pictures.js";
import { measurePieces, methodNames, reportPiece, unwrapPieces, warnPieces, type Work } from "./unwrap.js";
import { addDecal } from "./decal.js";
import { setTextureSize } from "./texture-size.js";
import { passDetail } from "./detail.js";
import { clearImage, imageLabels, imageUses, readImage, setImage } from "./images.js";

// Ferramentas de imagem, encaixe (UV) e detalhe passado de uma peça pra outra.

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export type Define = <S extends ZodRawShape>(name: string, kind: "read" | "change" | "history", description: string, input: S, run: (args: z.infer<z.ZodObject<S>>) => string | Content[] | Promise<string | Content[]>) => void;

const vec2 = z.tuple([z.number(), z.number()]);
const vec3 = z.tuple([z.number(), z.number(), z.number()]);

export function textureTools(define: Define, hooks: { work: Work }) {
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

  define(
    "unwrap_uv",
    "change",
    "Abre a peça no plano (UV): escolhe em que lugar da imagem cai cada face, sem mudar a forma. Use antes de imagem que precisa encaixar (rótulo, detalhe assado, textura pintada fora). " +
      "auto = corta pelas quinas, estica pouco e aproveita bem a imagem (melhor pra quase tudo); seams = corta só nas arestas de seams; box = pelos 6 lados; plane = de um lado só (quadro, placa); cylinder = rótulo em volta; sphere = bola; none = volta ao normal. " +
      "A resposta traz as medidas: pedaços, esticamento, aproveitamento, sobreposição. Num grupo, cada peça é aberta separada. Confira com check_textures ou render_view checker true.",
    {
      name: z.string().describe("Peça ou grupo"),
      method: z.enum(["auto", "seams", "box", "plane", "cylinder", "sphere", "none"]).optional().describe("Padrão: auto (ou o que a peça já usa)"),
      layout: z.enum(["pack", "fit"]).default("pack").describe("pack = pedaços lado a lado, na mesma proporção; fit = cada pedaço ocupa a imagem inteira, um por cima do outro"),
      axis: z.enum(["x", "y", "z"]).optional().describe("Eixo da peça pra plane (de onde olha), cylinder e sphere (em volta de qual); sem ele, o app escolhe"),
      angle: z.number().min(5).max(85).optional().describe("Só auto: quanto a superfície pode virar dentro de um pedaço, em graus (padrão 60; menor = mais pedaços e menos esticamento)"),
      margin: z.number().min(0).max(0.05).optional().describe("Folga entre pedaços, em fração do lado da imagem (padrão 0.006)"),
      seams: z.array(z.tuple([z.number().int().min(0), z.number().int().min(0)])).max(20000).optional().describe("Costuras: arestas [vértice, vértice] com os números do get_mesh, onde a peça é cortada pra abrir"),
      seam_mode: z.enum(["set", "add", "remove"]).default("set").describe("Troca as costuras da peça, junta às que já tem, ou tira estas"),
    },
    async ({ name, method, layout, axis, angle, margin, seams, seam_mode }) => {
      const { names, notes } = await unwrapPieces(find(name), { method, layout, axis, angle, margin, seams, seamMode: seam_mode }, hooks.work);
      if (method === "none") return `"${name}" voltou ao encaixe normal (${names.length} peça(s)).`;
      const { pieces, skipped } = measurePieces(name, 12);
      const used = find(names[0]).userData.uv.method as keyof typeof methodNames;
      return [`"${name}" aberta (${methodNames[used]}), ${names.length} peça(s):`, ...pieces.map(reportPiece), ...(skipped ? [`e mais ${skipped} peça(s)`] : []), ...warnPieces(pieces).map((w) => `Atenção: ${w}.`), ...notes.map((w) => `Atenção: ${w}.`)].join("\n");
    },
  );

  define(
    "check_textures",
    "read",
    "Mede como as imagens caem nas peças: pedaços, esticamento, aproveitamento, sobreposição, pixels por metro, tamanho e memória, e avisa quando uma peça vai ficar mais borrada que as outras. " +
      "Com picture true e uma peça, devolve também o desenho dela aberta no plano, em cima da imagem (vermelho = faces sobrepostas).",
    {
      name: z.string().optional().describe("Peça ou grupo (padrão: a cena toda)"),
      picture: z.boolean().default(false),
      checker: z.boolean().default(false).describe("No desenho, usa o xadrez no lugar da imagem"),
    },
    async ({ name, picture, checker }) => {
      if (name) find(name);
      const { pieces, skipped, bare } = measurePieces(name);
      if (!pieces.length && !picture) return "Nenhuma peça usa imagem ou foi aberta com unwrap_uv.";
      const lines = pieces.slice(0, 30).map(reportPiece);
      if (pieces.length > 30) lines.push(`e mais ${pieces.length - 30} peça(s)`);
      if (skipped) lines.push(`${skipped} peça(s) não medidas: peça por nome`);
      if (bare) lines.push(`${bare} peça(s) só com cor`);
      const memory = pieces.reduce((s, p) => s + p.memory, 0);
      if (memory) lines.push(`Imagens: até ${(memory / 1048576).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB na placa de vídeo, sem compressão.`);
      const warns = warnPieces(pieces);
      lines.push(...(warns.length ? warns.map((w) => `Atenção: ${w}.`) : ["Nenhum problema encontrado."]));
      if (!picture) return lines.join("\n");
      const piece = name && compile().getObjectByName(name);
      if (!(piece instanceof THREE.Mesh)) throw new Error("picture precisa do nome de uma peça, não de um grupo nem da cena");
      const alone = new THREE.Mesh(piece.geometry, piece.material);
      alone.name = piece.name;
      alone.userData = piece.userData;
      const data = await hooks.work<string>("uvmap", { scene: { ...alone.toJSON(), pictures: usedPictures(alone) }, name: piece.name, size: 768, checker });
      return [{ type: "text", text: lines.join("\n") }, { type: "image", data, mimeType: "image/png" }];
    },
  );

  define(
    "bake_detail",
    "change",
    "Passa o detalhe de uma peça ou grupo pesado (escamas, parafusos, rachaduras, relevo, cores, materiais) pra imagens de uma peça leve: ela fica com a cara da pesada e poucos triângulos, pronta pra jogo. " +
      "Com triangles, o app faz a versão leve sozinho (uma malha só), abre no plano e assa. Com to, usa uma peça leve sua, com a mesma forma, no mesmo lugar ou ao lado. " +
      "O relevo sai no padrão da Godot e do glTF (verde pra cima). A versão nova fica ao lado da pesada, ou no lugar dela com replace true. Compare as duas com render_view.",
    {
      from: z.string().describe("Peça ou grupo pesado"),
      triangles: z.number().int().min(20).max(200000).optional().describe("Triângulos da versão leve (objeto pequeno 500 a 2000, principal 3000 a 10000)"),
      to: z.string().optional().describe("Peça leve que já existe, em vez de triangles"),
      size: z.union([z.literal(256), z.literal(512), z.literal(1024), z.literal(2048), z.literal(4096)]).default(1024).describe("Lado das imagens em pixels"),
      maps: z.array(z.enum(["normal", "ao", "color", "surface"])).min(1).default(["normal", "ao", "color", "surface"]).describe("normal = relevo, ao = sombra nos cantos, color = cor e brilho, surface = aspereza e metal"),
      distance: z.number().positive().optional().describe("Até quantos metros da leve procurar a pesada (padrão: medido). Aumente se faltar detalhe, diminua se pegar detalhe da parte vizinha"),
      replace: z.boolean().default(false).describe("Só com triangles: apaga a pesada e põe a leve no lugar, com o mesmo nome"),
      name: z.string().optional().describe("Nome da versão leve (padrão: o da pesada com _leve)"),
    },
    async ({ from, triangles, to, size, maps, distance, replace, name }) => {
      const r = await passDetail({ from, triangles, to, size, maps, distance, replace, name }, hooks.work);
      const n = (v: number) => v.toLocaleString("pt-BR", { maximumSignificantDigits: 3 });
      const notes = [...r.notes];
      if (r.missed > 0.03) notes.push(`${Math.round(r.missed * 100)}% da superfície não achou a pesada na distância de ${n(r.distance)} m: aumente distance ou os triângulos`);
      return [
        `${to ? "" : "Criado "}"${r.name}" ${to ? "recebeu" : "com"} o detalhe de "${from}": ${r.before.toLocaleString("pt-BR")} triângulos viraram ${r.after.toLocaleString("pt-BR")} (${n(r.before / r.after)} vezes menos), imagens de ${size} px somando ${n(r.bytes / 1048576)} MB.`,
        `Procurou até ${n(r.distance)} m; a superfície difere ${n(r.bend)}° em média, que agora estão no relevo.${r.dropped ? ` ${r.dropped} pedaço(s) miúdo(s) viraram só imagem.` : ""}${r.aside ? " Está ao lado da original." : ""}`,
        ...notes.map((w) => `Atenção: ${w}.`),
        describeChange(r.name),
      ].join("\n");
    },
  );

  define(
    "set_texture_size",
    "change",
    "Escolhe o lado das imagens de uma peça ou grupo, de 256 a 4096 pixels: menor pesa menos no jogo. Vale pra imagem própria, importada, detalhe assado, material inteligente e pintura, na janela e no .glb. " +
      "Com density, o app escolhe o tamanho de cada peça pra todas ficarem com a mesma nitidez (jogo em terceira pessoa: 512 pixels por metro; primeira pessoa: 1024). Confira com check_textures.",
    {
      name: z.string().optional().describe("Peça ou grupo (padrão: a cena toda)"),
      size: z.union([z.literal(256), z.literal(512), z.literal(1024), z.literal(2048), z.literal(4096), z.literal("original")]).optional().describe("Lado em pixels; original volta ao tamanho de antes"),
      density: z.number().positive().max(20000).optional().describe("Pixels por metro, em vez de size"),
    },
    ({ name, size, density }) => setTextureSize(name ? find(name) : scene, { size, density }).join("\n"),
  );
}
