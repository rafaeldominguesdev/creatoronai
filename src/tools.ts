import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  addAnimation,
  addBone,
  bindToBone,
  deleteAnimation,
  unbind,
  addGroup,
  addShape,
  animations,
  clearScene,
  deleteObject,
  describeScene,
  describePose,
  duplicateObject,
  exportGlb,
  updateObject,
} from "./scene.js";

const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const vec2 = z.tuple([z.number(), z.number()]);

const transform = {
  position: vec3.optional().describe("Posição em metros, relativa ao pai. Y aponta pra cima."),
  rotation: vec3.optional().describe("Rotação em graus nos eixos X, Y, Z"),
  scale: vec3.optional().describe("Escala em X, Y, Z (1 = tamanho original)"),
};

const segments = (def: number) => z.number().int().min(3).max(128).default(def);

const shape = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("box"),
    width: z.number().positive().default(1),
    height: z.number().positive().default(1),
    depth: z.number().positive().default(1),
  }),
  z.object({ type: z.literal("sphere"), radius: z.number().positive().default(0.5), segments: segments(16) }),
  z.object({
    type: z.literal("cylinder"),
    radiusTop: z.number().min(0).default(0.5),
    radiusBottom: z.number().min(0).default(0.5),
    height: z.number().positive().default(1),
    segments: segments(16),
  }),
  z.object({
    type: z.literal("cone"),
    radius: z.number().positive().default(0.5),
    height: z.number().positive().default(1),
    segments: segments(16),
  }),
  z.object({
    type: z.literal("torus"),
    radius: z.number().positive().default(0.5).describe("Raio do anel até o meio do tubo"),
    tube: z.number().positive().default(0.15).describe("Raio do tubo"),
    radialSegments: segments(8),
    tubularSegments: segments(24),
  }),
  z.object({
    type: z.literal("capsule"),
    radius: z.number().positive().default(0.25),
    length: z.number().min(0).default(0.5).describe("Comprimento da parte reta, sem as pontas"),
    segments: segments(12),
  }),
  z.object({
    type: z.literal("extrude"),
    points: z.array(vec2).min(3).describe("Contorno 2D fechado no plano XY, em metros"),
    depth: z.number().positive().default(0.1).describe("Espessura no eixo Z, centrada em zero"),
    bevel: z.number().min(0).default(0).describe("Chanfro nas bordas (0 = sem)"),
  }),
  z.object({
    type: z.literal("lathe"),
    points: z.array(vec2).min(2).describe("Perfil [raio, altura] girado em volta do eixo Y"),
    segments: segments(16),
  }),
]);

export interface RenderRequest {
  views: string[];
  width: number;
  height: number;
  target?: string;
  animation?: string;
  time?: number;
  bones?: boolean;
}

export interface Hooks {
  // Chamado depois de toda ferramenta que muda a cena, pra janela redesenhar.
  changed(): void;
  // Devolve um PNG em base64 por vista pedida.
  render(req: RenderRequest): Promise<string[]>;
}

export function createServer(hooks: Hooks): McpServer {
const server = new McpServer(
  { name: "creatoronai", version: "0.1.0" },
  {
    instructions:
      "Modelador 3D. Unidades em metros, Y pra cima, a frente olha pra +Z. " +
      "Monte objetos com add_shape (formas prontas, extrude pra contornos, lathe pra peças giradas) e agrupe com add_group. " +
      "Pra animar: crie ossos com add_bone (cada osso na junta, ex.: ombro), prenda as peças com bind_to_bone e crie add_animation com quadros-chave por osso. " +
      "Sempre confira com render_view (fotos) e describe_scene (medidas). A pessoa pode mexer nos objetos pela janela, então releia a cena antes de mudar algo. " +
      "Exporte com export_glb pra Godot e Unity.",
  },
);

function ok(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

function fail(err: unknown) {
  const text = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text" as const, text }], isError: true };
}

function tool<A>(run: (args: A) => string | Promise<string>, mutates = true) {
  return async (args: A) => {
    try {
      const text = await run(args);
      if (mutates) hooks.changed();
      return ok(text);
    } catch (err) {
      return fail(err);
    }
  };
}

server.registerTool(
  "add_shape",
  {
    description:
      "Cria um objeto 3D. Tipos: box, sphere, cylinder, cone, torus, capsule, " +
      "extrude (contorno 2D com espessura, bom pra lâminas e placas) e lathe (perfil girado, bom pra cabos, vasos, garrafas).",
    inputSchema: {
      name: z.string().describe("Nome único do objeto"),
      shape,
      color: z.string().default("#cccccc").describe("Cor em hex, ex.: #ff0000"),
      metalness: z.number().min(0).max(1).default(0),
      roughness: z.number().min(0).max(1).default(0.8),
      flat: z.boolean().default(false).describe("Visual facetado (low-poly)"),
      parent: z.string().optional().describe("Nome do grupo ou objeto pai"),
      ...transform,
    },
  },
  tool(({ name, shape, color, metalness, roughness, flat, parent, position, rotation, scale }) => {
    addShape({ name, shape, material: { color, metalness, roughness, flat }, parent, position, rotation, scale });
    return `"${name}" criado.\n\n${describeScene()}`;
  }),
);

server.registerTool(
  "add_group",
  {
    description: "Cria um grupo vazio pra juntar peças e mover tudo junto (ex.: 'espada' com lâmina, guarda e cabo).",
    inputSchema: {
      name: z.string(),
      parent: z.string().optional(),
      ...transform,
    },
  },
  tool((args) => {
    addGroup(args);
    return `Grupo "${args.name}" criado.`;
  }),
);

server.registerTool(
  "update_object",
  {
    description:
      "Muda um objeto ou grupo: posição, rotação, escala, nome, pai ou material. Só os campos enviados mudam. " +
      "parent vazio (\"\") tira o objeto do grupo; trocar de pai mantém a posição no mundo.",
    inputSchema: {
      name: z.string(),
      newName: z.string().optional(),
      parent: z.string().optional(),
      color: z.string().optional(),
      metalness: z.number().min(0).max(1).optional(),
      roughness: z.number().min(0).max(1).optional(),
      ...transform,
    },
  },
  tool((args) => {
    updateObject(args);
    return `"${args.newName ?? args.name}" atualizado.\n\n${describeScene()}`;
  }),
);

server.registerTool(
  "duplicate_object",
  {
    description: "Copia um objeto ou grupo (com tudo dentro). A cópia fica no mesmo pai; a transformação enviada substitui a da original.",
    inputSchema: {
      name: z.string(),
      newName: z.string(),
      ...transform,
    },
  },
  tool((args) => {
    duplicateObject(args);
    return `"${args.newName}" criado a partir de "${args.name}".\n\n${describeScene()}`;
  }),
);

server.registerTool(
  "delete_object",
  {
    description: "Apaga um objeto ou grupo, com tudo que estiver dentro.",
    inputSchema: { name: z.string() },
  },
  tool(({ name }) => {
    const n = deleteObject(name);
    return `"${name}" apagado (${n} objeto${n > 1 ? "s" : ""}).\n\n${describeScene()}`;
  }),
);

server.registerTool(
  "clear_scene",
  { description: "Apaga tudo e começa uma cena nova." },
  tool(() => {
    clearScene();
    return "Cena limpa.";
  }),
);

server.registerTool(
  "add_bone",
  {
    description:
      "Cria um osso do esqueleto. Ponha o osso na junta onde a peça gira (ombro, cotovelo, quadril, pescoço). " +
      "O osso raiz costuma ser o quadril ('hips'), dentro de um grupo do personagem; os outros ficam dentro dele em cadeia. " +
      "A posição é relativa ao pai. Nome só com letras sem acento, números, _ e -.",
    inputSchema: {
      name: z.string(),
      parent: z.string().optional().describe("Osso pai, ou o grupo do personagem pro osso raiz"),
      ...transform,
    },
  },
  tool((args) => {
    addBone(args);
    return `Osso "${args.name}" criado.\n\n${describeScene()}`;
  }),
);

server.registerTool(
  "bind_to_bone",
  {
    description:
      "Prende uma peça (ou todas as peças de um grupo) num osso: quando o osso gira, a peça vai junto. A peça não sai do lugar. " +
      "Cada peça segue um osso só (peça rígida, bom pra low-poly).",
    inputSchema: { target: z.string().describe("Peça ou grupo"), bone: z.string() },
  },
  tool(({ target, bone }) => {
    const parts = bindToBone(target, bone);
    return `Presas no osso "${bone}": ${parts.join(", ")}`;
  }),
);

server.registerTool(
  "unbind",
  {
    description: "Solta uma peça (ou as peças de um grupo) do osso.",
    inputSchema: { target: z.string() },
  },
  tool(({ target }) => `${unbind(target)} peça(s) soltas.`),
);

const keyframe = z.object({
  time: z.number().min(0).describe("Segundos"),
  rotation: vec3.optional().describe("Rotação local do osso em graus (absoluta, não somada à de repouso)"),
  position: vec3.optional().describe("Posição local do osso"),
  scale: vec3.optional(),
});

server.registerTool(
  "add_animation",
  {
    description:
      "Cria uma animação com quadros-chave por osso. Pra repetir em loop sem pulo, o último quadro deve ser igual ao primeiro. " +
      "Ex.: andar de 1s com pernas indo de +30° a -30° em X. Confira as poses com render_view usando animation e time.",
    inputSchema: {
      name: z.string().describe("Ex.: walk, idle, attack"),
      duration: z.number().positive().describe("Duração em segundos"),
      tracks: z
        .array(z.object({ bone: z.string(), keyframes: z.array(keyframe).min(1) }))
        .min(1),
    },
  },
  tool((args) => {
    const clip = addAnimation(args);
    return `Animação "${clip.name}" criada: ${clip.duration}s, ${clip.tracks.length} trilha(s).`;
  }),
);

server.registerTool(
  "delete_animation",
  {
    description: "Apaga uma animação (use antes de recriar com o mesmo nome).",
    inputSchema: { name: z.string() },
  },
  tool(({ name }) => {
    deleteAnimation(name);
    return `Animação "${name}" apagada.`;
  }),
);

server.registerTool(
  "describe_scene",
  {
    description:
      "Lista a hierarquia da cena com posição, rotação, tamanho real, limites e material de cada objeto. " +
      "Com animation e time, dá os limites de cada peça naquela pose (ex.: conferir se o pé encosta no chão em y=0).",
    inputSchema: {
      animation: z.string().optional(),
      time: z.number().min(0).default(0),
    },
  },
  tool(({ animation, time }) => (animation ? describePose(animation, time) : describeScene()), false),
);

server.registerTool(
  "export_glb",
  {
    description: "Exporta a cena inteira como .glb, que abre na Godot e na Unity.",
    inputSchema: { path: z.string().describe("Caminho do arquivo .glb a gravar") },
  },
  tool(async ({ path }) => {
    const out = await exportGlb(path);
    return `Exportado: ${out.path} (${out.bytes} bytes)`;
  }, false),
);

server.registerTool(
  "render_view",
  {
    description:
      "Tira fotos da cena (ou de um objeto) pra você conferir como ficou. Use depois de montar ou mudar algo. " +
      "Vistas: front (de +Z), back, left, right, top, bottom, iso (diagonal de cima). A câmera enquadra sozinha.",
    inputSchema: {
      views: z
        .array(z.enum(["front", "back", "left", "right", "top", "bottom", "iso"]))
        .min(1)
        .max(6)
        .default(["iso", "front"]),
      target: z.string().optional().describe("Enquadrar só este objeto ou grupo"),
      width: z.number().int().min(64).max(1024).default(512),
      height: z.number().int().min(64).max(1024).default(512),
      animation: z.string().optional().describe("Mostrar a pose desta animação"),
      time: z.number().min(0).default(0).describe("Momento da animação, em segundos"),
      bones: z.boolean().default(false).describe("Desenhar os ossos por cima"),
    },
  },
  async ({ views, target, width, height, animation, time, bones }) => {
    try {
      if (animation && !animations.has(animation)) throw new Error(`Não existe animação chamada "${animation}"`);
      const pngs = await hooks.render({ views, target, width, height, animation, time, bones });
      const pose = animation ? ` (animação ${animation} em ${time}s)` : "";
      return {
        content: [
          { type: "text" as const, text: `Vistas: ${views.join(", ")}${pose}` },
          ...pngs.map((data) => ({ type: "image" as const, data, mimeType: "image/png" })),
        ],
      };
    } catch (err) {
      return fail(err);
    }
  },
);

return server;
}
