import pkg from "../package.json" with { type: "json" };
import { personDetails } from "./person-detail.js";
import { checked, checkNotes, exportTool, lightNote, sceneNote, type ExportDone, type ExportRequest } from "./export-tool.js";
import { checkOne } from "./check-files.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z, type ZodRawShape } from "zod";
import {
  addAnimation,
  addBone,
  addGroup,
  addShape,
  animations,
  bindToBone,
  bindSkin,
  skeletonFor,
  checkpoint,
  removeHiddenFaces,
  transformMany,
  duplicateMany,
  groupMany,
  paintMany,
  deleteMany,
  clearScene,
  deleteAnimation,
  deleteObject,
  describePose,
  describeChange,
  describeScene,
  dropCheckpoint,
  duplicateObject,
  copiedClips,
  repeatObject,
  restOn,
  faceTo,
  setTexture,
  setSmart,
  freeName,
  redo,
  scene,
  unbind,
  undo,
  updateObject,
  updateShape,
  addDetail,
  deformMesh,
  extrudeFaces,
  find,
  simplifyMesh,
  smoothMesh,
  sculptMesh,
  subdivideMesh,
  triangles,
} from "./scene.js";
import { EXTENSION, countPieces, openProject, projectStatus, resetProject, saveProject } from "./project.js";
import { addPrefab, prefabKinds, prefabLabels } from "./prefabs.js";
import { NIGHT, addLight, describeAmbient, setAmbient, updateLight } from "./lights.js";
import { followCurves, repeatAlong } from "./along.js";
import { scatter, type ScatterRecipe } from "./scatter.js";
import { editTopology, meshTopology } from "./scene.js";
import * as topo from "./topology.js";
import * as fine from "./meshedit.js";
import { addReadyAnimation, readyKinds, readyLabels, type ReadyKind } from "./animations.js";
import { smartKinds, smartPresets } from "./smart-presets.js";
import { makeSymmetric, mirrorCopy } from "./mirror.js";
import { addStroke, strokesOf } from "./paint.js";
import { brushes } from "./sculpt.js";
import { combine } from "./boolean.js";
import { importModel } from "./importer.js";
import { applyAll, modifierList, setModifiers } from "./modifier-tools.js";
import { activeMods } from "./mod-specs.js";
import { modsOf } from "./modifiers.js";
import { registerOptimize } from "./optimize-tools.js";
import { registerPerson } from "./person-tools.js";
import { registerFit } from "./fit-tools.js";
import { textureTools } from "./texture-tools.js";
import { defineAnimationTools } from "./tools-anim.js";
import * as THREE from "three";

// Todas as ações do app moram aqui. A IA chama pelo MCP e a janela chama pelo invoke():
// é o mesmo código, então tudo que a pessoa faz na mão a IA também consegue fazer.

const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const vec2 = z.tuple([z.number(), z.number()]);

const transform = {
  position: vec3.optional().describe("Posição em metros, relativa ao pai. Y aponta pra cima."),
  rotation: vec3.optional().describe("Rotação em graus nos eixos X, Y, Z. Y positivo gira no sentido anti-horário visto de cima: a frente (+Z) vai pra +X"),
  scale: vec3.optional().describe("Escala em X, Y, Z (1 = tamanho original)"),
};

const look = {
  emissive: z.string().optional().describe("Luz própria em hex (fogo, lampião, olho, painel); #000000 = sem"),
  opacity: z.number().min(0).max(1).optional().describe("1 = sólido; menos que isso é transparente (vidro, água, fumaça)"),
};
const restOnField = z
  .string()
  .optional()
  .describe("Nome do objeto (terreno, chão, mesa) onde apoiar: a base encosta na superfície dele naquele x/z, e o y é calculado");

const faceToField = z
  .union([z.string(), vec3])
  .optional()
  .describe("Vira a frente (+Z) pra um objeto (nome) ou ponto do mundo [x,y,z], sem calcular ângulo; gira só na horizontal e substitui rotation");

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
    type: z.literal("plane"),
    width: z.number().positive().default(2),
    depth: z.number().positive().default(2),
    segments: z.number().int().min(1).max(512).default(1).describe("Divisões por lado (mais = mais polígonos pra deformar)"),
  }),
  z.object({
    type: z.literal("lathe"),
    points: z.array(vec2).min(2).describe("Perfil [raio, altura] girado em volta do eixo Y"),
    segments: segments(16),
  }),
  z.object({
    type: z.literal("loft"),
    sections: z
      .array(z.array(z.tuple([z.number(), z.number(), z.number()])).min(3).max(256))
      .min(2)
      .max(400)
      .describe("Cortes em ordem, de uma ponta à outra. Cada corte é um anel de pontos [x,y,z]; todos com a mesma quantidade de pontos, começando do mesmo lado"),
  }),
  z.object({
    type: z.literal("curve"),
    points: z.array(vec3).min(2).max(500).describe("Pontos [x,y,z] por onde a curva passa, em ordem. Em bezier: ponto, alça, alça, ponto..."),
    mode: z.enum(["smooth", "bezier", "straight"]).default("smooth").describe("smooth passa macio por todos os pontos; bezier usa alças; straight liga com retas"),
    radius: z.number().positive().default(0.05).describe("Raio da grossura; com profile, só o taper vale"),
    taper: z.array(z.number().min(0)).min(1).nullish().describe("Grossura ao longo da curva, 1 = normal: um número por ponto, ou menos números esticados no comprimento ([1,0] = chifre que afina até a ponta)"),
    closed: z.boolean().default(false).describe("Liga o fim no começo"),
    profile: z.array(vec2).min(3).max(200).nullish().describe("Corte desenhado [x,y] em metros, em pé (y pra cima, x pra direita de quem anda na curva): trilho, moldura, calha. Sem ele, o corte é redondo"),
    sides: z.number().int().min(3).max(64).default(10).describe("Lados do corte redondo"),
    steps: z.number().int().min(1).max(64).default(10).describe("Divisões por trecho; onde a curva é reta elas somem sozinhas"),
    ends: z.enum(["flat", "round", "open"]).default("flat").describe("Pontas: tampa reta, arredondada ou aberta (cano)"),
    twist: z.number().default(0).describe("Graus de torção do começo ao fim"),
  }),
  z.object({
    type: z.literal("text"),
    text: z.string().min(1).describe("O que está escrito, com acentos; \\n quebra a linha"),
    size: z.number().positive().default(0.3).describe("Altura da letra maiúscula em metros"),
    depth: z.number().positive().default(0.06).describe("Espessura"),
    bevel: z.number().min(0).default(0).describe("Chanfro da borda em metros (até uns 4% de size)"),
    weight: z.enum(["regular", "bold"]).default("bold"),
    align: z.enum(["left", "center", "right"]).default("center"),
    spacing: z.number().default(0).describe("Espaço a mais entre as letras, em metros"),
    detail: z.number().int().min(1).max(12).default(3).describe("Pedaços por curva da letra: mais = mais liso e mais pesado"),
  }),
]);

const color6 = z.string().regex(/^#[0-9a-fA-F]{6}$/, "cor em hex, ex.: #d9a27c");

const shapeNames: Record<string, string> = {
  box: "caixa",
  sphere: "esfera",
  cylinder: "cilindro",
  cone: "cone",
  torus: "rosca",
  capsule: "capsula",
  extrude: "contorno",
  lathe: "torno",
  loft: "pele",
  plane: "plano",
  curve: "curva",
  text: "texto",
};

export interface RenderRequest {
  views: string[];
  width: number;
  height: number;
  target?: string;
  animation?: string;
  time?: number;
  bones?: boolean;
  lod?: number;
  collision?: boolean;
  checker?: boolean;
  around?: boolean;
  grid?: boolean;
}

export type Source = "ia" | "voce";

export interface Activity {
  source: Source;
  // Nome da IA que agiu, quando várias modelam juntas (cada uma ganha a sua seta na janela).
  agent?: string;
  tool: string;
  summary: string;
  ok: boolean;
  at: number;
}

export interface Hooks {
  // Depois de toda ação que muda a cena, pra janela redesenhar.
  changed(source: Source): void;
  // Devolve um PNG em base64 por vista pedida.
  render(req: RenderRequest): Promise<string[]>;
  // Conta pesada feita na janela escondida, sem travar o app.
  work<T>(kind: string, data: unknown): Promise<T>;
  // Cada ação feita, por quem e com que resultado.
  activity(a: Activity): void;
  // Monta o arquivo na janela escondida (que desenha as texturas) e grava no caminho.
  exportModel(req: ExportRequest): Promise<ExportDone>;
  // Lê .fbx, .stl, .ply e .dae na janela escondida e devolve um .glb.
  convertModel(kind: string, bytes: Uint8Array): Promise<{ glb: Uint8Array; notes: string[] }>;
  // O que a pessoa selecionou na janela, e pedir pra janela selecionar algo.
  getSelection(): string | null;
  setSelection(name: string | null): void;
  // Projeto salvo ou aberto: entra na lista de recentes.
  projectSaved?(path: string): void;
  // Cópia automática da última sessão que ficou sem salvar, se existir.
  recoveryPath?(): string | null;
  recovered?(): Promise<void>;
}

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
type Result = { content: Content[]; isError?: boolean };
type Kind = "read" | "change" | "history";

interface Entry {
  schema: z.ZodObject<ZodRawShape>;
  kind: Kind;
  run: (args: any) => Promise<string | Content[]>;
}

export interface Toolbox {
  server: McpServer;
  invoke(name: string, args: unknown, source: Source): Promise<Result>;
}

export function createToolbox(hooks: Hooks): Toolbox {
  const server = new McpServer(
    { name: "creatoronai", version: pkg.version },
    {
      instructions:
        "Modelador 3D. Unidades em metros, Y pra cima, a frente olha pra +Z. " +
        "Monte objetos com add_shape (formas prontas, extrude pra contornos, lathe pra peças giradas, loft pra forma orgânica) e agrupe com add_group. " +
        "Pra animar: crie ossos com add_bone (cada osso na junta, ex.: ombro), prenda as peças com bind_to_bone (peça rígida) ou bind_skin (pele que dobra) e crie add_animation com quadros-chave por osso, ou use add_ready_animation (andar, correr, pular, atacar...) num personagem com braços e pernas. " +
        "Mão, pé ou cauda num lugar exato: pose_ik (veja antes o alcance com get_rig). Mexer numa animação pronta: edit_animation. Rosto: shape_key e as formas prontas da Pessoa. " +
        "Luzes: add_light, e set_ambient com night pra ver de noite. Muitas árvores ou pedras de uma vez: scatter. " +
        "Sempre confira com render_view (fotos) e describe_scene (medidas). " +
        "Uma pessoa pode estar modelando junto pela janela: releia a cena antes de mudar algo e use get_selection pra saber o que ela selecionou. " +
        "Modelo pronto em arquivo (.glb, .fbx, .obj, .stl e outros) entra com import_model. " +
        "Errou? undo desfaz a última mudança (sua ou da pessoa). Exporte com export_glb pra Godot e Unity, ou export_model pra .fbx, .obj, .stl e outros. " +
        "Pra continuar outro dia, salve o projeto com save_project e abra com open_project.",
    },
  );

  const entries = new Map<string, Entry>();
  const agentField = z
    .string()
    .max(24)
    .optional()
    .describe("Seu nome, só se várias IAs estão modelando juntas (ex.: 'Claude 2'). Cada nome ganha a sua seta na janela.");

  function summarize(name: string, args: any, out?: unknown): string {
    const created = typeof out === "string" ? /^(?:Grupo |Osso |Criado |Fila )?"([^"]+)"/.exec(out)?.[1] : undefined;
    const named = name.startsWith("add_") || ["duplicate_object", "scatter", "import_model", "repeat_on_curve"].includes(name) || (name === "mirror" && args?.mode !== "symmetric");
    const target = (named ? created : undefined) ?? args?.name ?? args?.strokes?.[0]?.name ?? (name === "scatter" ? args?.replace ?? "" : args?.target) ?? args?.newName ?? args?.path ?? (name === "set_collision" ? args?.names?.join(", ") : name === "check_weight" ? "a cena" : "");
    return target ? `${name} ${target}` : name;
  }

  async function invoke(name: string, raw: unknown, source: Source): Promise<Result> {
    const entry = entries.get(name);
    if (!entry) return { content: [{ type: "text", text: `Ação desconhecida: ${name}` }], isError: true };
    let args: any;
    try {
      args = entry.schema.parse(raw ?? {});
    } catch (err) {
      const text = err instanceof z.ZodError ? err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : String(err);
      return { content: [{ type: "text", text: `Argumentos inválidos: ${text}` }], isError: true };
    }
    const point = entry.kind === "change" ? checkpoint(summarize(name, args)) : null;
    try {
      const out = await entry.run(args);
      if (entry.kind === "change") followCurves();
      if (entry.kind !== "read") hooks.changed(source);
      hooks.activity({ source, agent: args.agent, tool: name, summary: summarize(name, args, out), ok: true, at: Date.now() });
      return { content: typeof out === "string" ? [{ type: "text", text: out }] : out };
    } catch (err) {
      if (point) dropCheckpoint(point);
      const text = err instanceof Error ? err.message : String(err);
      hooks.activity({ source, agent: args.agent, tool: name, summary: summarize(name, args), ok: false, at: Date.now() });
      return { content: [{ type: "text", text }], isError: true };
    }
  }

  function define<S extends ZodRawShape>(
    name: string,
    kind: Kind,
    description: string,
    input: S,
    run: (args: z.infer<z.ZodObject<S>>) => string | Content[] | Promise<string | Content[]>,
  ) {
    const withAgent = { ...input, agent: agentField };
    entries.set(name, { schema: z.object(withAgent), kind, run: async (a) => run(a) });
    server.registerTool(name, { description, inputSchema: withAgent }, (async (args: unknown) => invoke(name, args, "ia")) as any);
  }

  define(
    "add_shape",
    "change",
    "Cria um objeto 3D. Tipos: box, sphere, cylinder, cone, torus, capsule, " +
      "extrude (contorno 2D com espessura, bom pra lâminas e placas), lathe (perfil girado, bom pra cabos, vasos, garrafas), loft (pele contínua por cima de vários cortes, bom pra forma orgânica e realista: cabeça, pescoço, membro, chifre, casco) " +
      "curve (tubo que passa por uma lista de pontos, com grossura que varia, pra cabo, cipó, trilho, chifre, moldura) " +
      "text (letras com espessura e acento, viradas pra +Z, base em y=0: placa, título, número de porta) " +
      "e plane (chão deitado com divisões, bom pra terreno e piso). " +
      "Pra peça inclinada ou ligando dois pontos (corda, viga, galho, lenha), use from e to em vez de calcular ângulo. " +
      "Sem name, ganha um nome livre tipo 'caixa.001'.",
    {
      name: z.string().optional().describe("Nome único do objeto"),
      shape,
      color: z.string().default("#cccccc").describe("Cor em hex, ex.: #ff0000"),
      metalness: z.number().min(0).max(1).default(0),
      roughness: z.number().min(0).max(1).default(0.8),
      flat: z.boolean().default(false).describe("Visual facetado (low-poly)"),
      parent: z.string().optional().describe("Nome do grupo ou objeto pai"),
      ...look,
      from: vec3.optional().describe("Ponto da base; com to, a peça (box, cylinder, cone ou capsule) vai de um ponto ao outro, no espaço do pai: o comprimento, a posição e a rotação são calculados"),
      to: vec3.optional().describe("Ponto da ponta"),
      ...transform,
      rest_on: restOnField,
    },
    ({ name, shape, color, metalness, roughness, flat, parent, from, to, position, rotation, scale, emissive, opacity, rest_on }) => {
      const finalName = name ?? freeName(shapeNames[shape.type]);
      if (from || to) {
        if (!from || !to) throw new Error("from e to andam juntos: mande os dois pontos");
        if (position || rotation) throw new Error("Com from e to, não mande position nem rotation: elas são calculadas");
        const a = new THREE.Vector3(...from);
        const dir = new THREE.Vector3(...to).sub(a);
        const length = dir.length();
        if (length < 1e-6) throw new Error("from e to são o mesmo ponto");
        if (shape.type === "box" || shape.type === "cylinder" || shape.type === "cone") shape = { ...shape, height: length };
        else if (shape.type === "capsule") shape = { ...shape, length: Math.max(0, length - shape.radius * 2) };
        else throw new Error("from e to valem pra box, cylinder, cone e capsule");
        const euler = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()));
        const mid = a.addScaledVector(dir, 0.5);
        position = [mid.x, mid.y, mid.z];
        rotation = [euler.x, euler.y, euler.z].map((r) => THREE.MathUtils.radToDeg(r)) as [number, number, number];
      }
      addShape({ name: finalName, shape, material: { color, metalness, roughness, flat, emissive, opacity }, parent, position, rotation, scale });
      if (rest_on) restOn(finalName, rest_on);
      return `"${finalName}" criado.\n${describeChange(finalName)}`;
    },
  );

  define(
    "update_shape",
    "change",
    "Muda as medidas de uma forma já criada (ex.: width, radius, height, segments, points) e o visual facetado. Só os campos enviados mudam.",
    {
      name: z.string(),
      changes: z.record(z.string(), z.unknown()).default({}).describe("Campos da forma, ex.: { \"radius\": 0.3 }"),
      flat: z.boolean().optional(),
    },
    async ({ name, changes, flat }) => {
      await updateShape(name, changes, flat);
      return `Medidas de "${name}" atualizadas.\n${describeChange(name)}`;
    },
  );

  // Edição de malha: depois disso a peça vira "malha editada" e guarda a geometria de verdade.
  const tri = (name: string) => `${Math.round(triangles(name)).toLocaleString("pt-BR")} triângulos`;

  define(
    "extrude_faces",
    "change",
    "Puxa faces pra fora (distance positiva) ou empurra pra dentro (negativa), criando paredes, como o extrudar do Blender. " +
      "Escolha as faces pela direção que elas olham (direction, no espaço da peça, ex.: [0,1,0] = de cima) e/ou por uma caixa (min/max, no espaço da peça). " +
      "inset < 1 encolhe a tampa antes (ex.: 0.6 pra fazer um botão, uma janela ou um buraco). Subdivida antes pra puxar só um pedaço.",
    {
      name: z.string(),
      direction: vec3.optional().describe("Faces que olham pra cá (espaço da peça)"),
      angle: z.number().min(0).max(180).default(30).describe("Tolerância em graus em volta da direção"),
      min: vec3.optional().describe("Canto mínimo da caixa que escolhe faces (espaço da peça)"),
      max: vec3.optional(),
      distance: z.number().describe("Metros; negativo empurra pra dentro"),
      inset: z.number().min(0.01).max(1).default(1),
    },
    async ({ name, direction, angle, min, max, distance, inset }) => {
      if (!direction && !(min && max)) throw new Error("Diga quais faces: direction e/ou min+max");
      const faces = await extrudeFaces(name, { direction, angle, min, max }, distance, inset);
      return `${faces} face(s) de "${name}" ${distance >= 0 ? "puxadas pra fora" : "empurradas pra dentro"} ${Math.abs(distance)} m. Agora com ${tri(name)}.`;
    },
  );

  define(
    "deform_mesh",
    "change",
    "Puxa uma região da peça como argila: os vértices perto de center (no mundo) andam junto com offset, com queda suave até radius. " +
      "Bom pra amassar, fazer barriga, nariz, morro, curvatura. Com poucos polígonos fica grosseiro: subdivida antes.",
    {
      name: z.string(),
      center: vec3.describe("Centro da região, no mundo"),
      radius: z.number().positive(),
      offset: vec3.describe("Deslocamento no mundo, em metros"),
    },
    async ({ name, center, radius, offset }) => {
      const n = await deformMesh(name, center, radius, offset);
      return `${n} vértices de "${name}" puxados.`;
    },
  );

  define(
    "subdivide",
    "change",
    "Divide cada triângulo em 4 por nível (mais polígonos, mais detalhe). smooth=true arredonda as quinas (cubo vira bola); false mantém a forma exata.",
    { name: z.string(), levels: z.number().int().min(1).max(5).default(1), smooth: z.boolean().default(true) },
    async ({ name, levels, smooth }) => {
      await subdivideMesh(name, levels, smooth);
      return `"${name}" subdividido ${levels}x. Agora com ${tri(name)}.`;
    },
  );

  define(
    "add_detail",
    "change",
    "Relevo orgânico por ruído: empurra a superfície pra dentro e pra fora (pedra, rocha, casca de árvore, terreno, metal batido). " +
      "amount = altura do relevo em metros; frequency = ondulações por metro; octaves = camadas de detalhe fino. Precisa de polígonos: subdivida antes.",
    {
      name: z.string(),
      amount: z.number().positive().default(0.05),
      frequency: z.number().positive().default(3),
      octaves: z.number().int().min(1).max(8).default(4),
      seed: z.number().int().default(1),
    },
    async ({ name, amount, frequency, octaves, seed }) => {
      await addDetail(name, amount, frequency, octaves, seed);
      return `Relevo aplicado em "${name}" (${tri(name)}).`;
    },
  );

  define(
    "smooth_mesh",
    "change",
    "Alisa a superfície (tira quinas e ruído). strength de 0 a 1 por passada.",
    { name: z.string(), iterations: z.number().int().min(1).max(50).default(3), strength: z.number().min(0).max(1).default(0.5) },
    async ({ name, iterations, strength }) => {
      await smoothMesh(name, iterations, strength);
      return `"${name}" alisado.`;
    },
  );

  define(
    "simplify_mesh",
    "change",
    "Reduz os polígonos mantendo a forma, a quina viva e o lugar da textura, pra ficar leve no jogo. Num grupo, vale pra cada peça de dentro. " +
      "Diga ratio (fração que fica, 0.5 = metade) ou tolerance (quanto a forma pode mudar, em % do tamanho da peça: 0.3 não se percebe e tira só o que sobra, 1 já aparece de perto).",
    {
      name: z.string().describe("Peça ou grupo"),
      ratio: z.number().min(0.02).max(1).default(0.5),
      tolerance: z.number().positive().max(20).optional().describe("Em vez de ratio"),
    },
    async ({ name, ratio, tolerance }) => {
      const { before, after } = await simplifyMesh(name, ratio, tolerance);
      const n = (v: number) => Math.round(v).toLocaleString("pt-BR");
      return after < before ? `"${name}" simplificado: de ${n(before)} pra ${n(after)} triângulos.` : `"${name}" já está no mínimo pra essa forma (${n(before)} triângulos).`;
    },
  );

  define(
    "remove_hidden_faces",
    "change",
    "Otimiza: tira os polígonos que ninguém vê, onde as peças se encostam ou se atravessam (o fundo do vaso em cima da mesa, a ponta do cano dentro da parede). " +
      "A aparência não muda. Sai só a face toda coberta por uma peça sólida: a coberta em parte fica inteira, porque cortar no meio criaria mais polígonos. " +
      "Peça totalmente enterrada é apagada. Peça transparente ou aberta (plane) não esconde nada, e peça com material inteligente, com modificadores ou presa em osso fica inteira. " +
      "Rode no fim, com tudo no lugar: se mover uma peça depois, aparece o buraco (undo volta).",
    { target: z.string().optional().describe("Só dentro deste grupo; sem ele, a cena inteira") },
    ({ target }) => {
      const r = removeHiddenFaces(target);
      const pt = (n: number) => n.toLocaleString("pt-BR");
      if (!r.removed) return "Nada pra tirar: nenhuma face está escondida.";
      const gone = r.buried.length ? ` Peças enterradas apagadas (${r.buried.length}): ${r.buried.slice(0, 12).join(", ")}${r.buried.length > 12 ? "..." : ""}.` : "";
      return `${pt(r.removed)} faces escondidas tiradas: de ${pt(r.before)} pra ${pt(r.before - r.removed)} triângulos.${gone}`;
    },
  );

  define(
    "set_texture",
    "change",
    "Põe uma textura gerada pelo app (vai junto no .glb, com relevo). Tipos: wood (madeira), planks (tábuas), stone (pedra), brick (tijolo), " +
      "metal, grass (grama), dirt (terra), sand (areia), fabric (tecido), tiles (azulejo), checker (xadrez), noise. " +
      "color e color2 são as duas cores da textura; scale = tamanho de uma repetição em metros; bump = força do relevo. kind 'none' tira a textura. " +
      "Quem colore é a textura: a cor da peça (color do update_object) fica sem efeito enquanto houver textura. " +
      "Num grupo, vale pra todas as peças dentro.",
    {
      name: z.string(),
      kind: z.enum(["wood", "planks", "stone", "brick", "metal", "grass", "dirt", "sand", "fabric", "tiles", "checker", "noise", "none"]),
      color: z.string().optional().describe("Cor clara (hex)"),
      color2: z.string().optional().describe("Cor escura ou do rejunte (hex)"),
      scale: z.number().positive().default(1),
      bump: z.number().min(0).max(5).default(1),
      seed: z.number().int().default(1),
    },
    ({ name, kind, color, color2, scale, bump, seed }) => {
      if (kind === "none") {
        setTexture(name, null);
        return `Textura tirada de "${name}".`;
      }
      const palette: Record<string, [string, string]> = {
        wood: ["#b07a45", "#5e3a1c"],
        planks: ["#a8743f", "#3b2412"],
        stone: ["#9a9a96", "#55565a"],
        brick: ["#a5493a", "#cfc6b6"],
        metal: ["#b9bec6", "#6b7078"],
        grass: ["#6e9a3e", "#3b5e22"],
        dirt: ["#8a6a48", "#4e3a28"],
        sand: ["#e0c992", "#b89d64"],
        fabric: ["#8a3b3b", "#5a2323"],
        tiles: ["#e9e6df", "#8f8a80"],
        checker: ["#e8e8e8", "#2a2a2a"],
        noise: ["#cccccc", "#555555"],
      };
      const [c1, c2] = palette[kind];
      const parts = setTexture(name, { kind, color: color ?? c1, color2: color2 ?? c2, scale, bump, seed });
      return `Textura ${kind} em ${parts.length} peça(s) de "${name}".`;
    },
  );

  const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "cor em hex, ex.: #8a3426");
  define(
    "set_smart_material",
    "change",
    "Material inteligente no estilo dos estúdios (Substance Painter): o app lê a forma da peça (quinas, cantos, oclusão, o que olha pra cima) " +
      "e pinta sozinho desgaste nas quinas, sujeira nos cantos e poeira/musgo em cima, com rugosidade e metal certos em cada camada. A malha não muda (mesmos triângulos): o resultado vai no .glb em três imagens só da peça (cor, rugosidade/metal e relevo). " +
      "Presets: painted_metal (metal pintado gasto: a tinta sai nas quinas e mostra o metal), rusty_iron (ferro enferrujado: ferrugem nos cantos e em cima), " +
      "old_wood (madeira velha: quinas claras gastas, cantos escuros), mossy_stone (pedra com musgo em cima e nos cantos), dirty_gold (ouro polido com sujeira nos cantos), " +
      "scratched_plastic (plástico arranhado nas quinas), dirty_fabric (tecido sujo). preset 'none' tira. " +
      "wear, dirt e top vão de 0 a 1 (desgaste, sujeira, poeira/musgo/ferrugem); sem eles, valem os do preset. color muda a cor de base (tinta, madeira, pedra), accent a da camada de cima. " +
      "Funciona melhor em peça com quinas (caixa, cilindro, extrusão, malha editada); numa esfera lisa só sujeira e poeira aparecem. " +
      "Substitui a textura comum (set_texture). Num grupo, vale pra todas as peças dentro, e a oclusão leva em conta as peças vizinhas. " +
      "resolution é o lado das imagens em pixels; sem ela, sai do tamanho da peça. Chão ou parede de muitos metros fica borrado de perto: ali prefira set_texture, que se repete.",
    {
      name: z.string(),
      preset: z.enum(["none", ...smartKinds] as [string, ...string[]]),
      color: hex.optional().describe("Cor da base (tinta, madeira, pedra, ouro...)"),
      accent: hex.optional().describe("Cor da camada de cima (poeira, musgo, ferrugem)"),
      wear: z.number().min(0).max(1).optional().describe("Desgaste nas quinas, 0 a 1"),
      dirt: z.number().min(0).max(1).optional().describe("Sujeira nos cantos e embaixo, 0 a 1"),
      top: z.number().min(0).max(1).optional().describe("Poeira/musgo/ferrugem no que olha pra cima, 0 a 1"),
      seed: z.number().int().default(1).describe("Muda o desenho das manchas"),
      resolution: z.union([z.literal(512), z.literal(1024), z.literal(2048)]).optional().describe("Lado das imagens da peça: 512 (leve), 1024 ou 2048 (nítido de perto)"),
    },
    ({ name, preset, color, accent, wear, dirt, top, seed, resolution }) => {
      if (preset === "none") {
        setSmart(name, null);
        return `Material inteligente tirado de "${name}".`;
      }
      const p = smartPresets[preset];
      const spec = { preset, ...(color ? { color } : {}), ...(accent ? { accent } : {}), wear: wear ?? p.defaults.wear, dirt: dirt ?? p.defaults.dirt, top: top ?? p.defaults.top, seed, ...(resolution ? { resolution } : {}) };
      const parts = setSmart(name, spec);
      return `${p.label} em ${parts.length} peça(s) de "${name}" (desgaste ${spec.wear}, sujeira ${spec.dirt}, ${p.topLabel.toLowerCase()} ${spec.top}). Confira com render_view.`;
    },
  );

  define(
    "paint_strokes",
    "change",
    "Pinta por cima da peça como um pincel, sem mudar a malha nem o número de triângulos: listra, símbolo, rosto, mancha, detalhe de cor. " +
      "A tinta fica por cima da cor, da textura (set_texture) ou do material inteligente, e vai no .glb como imagem só da peça. " +
      "Cada traço é uma linha de pontos no mundo, em metros, ligados entre si e grudados na superfície mais próxima da peça name (até size de distância); um ponto só faz uma bolinha. " +
      "size é o raio do pincel em metros. Só pinta o lado virado pro ponto: o outro lado de uma peça fina não muda. soft 0 deixa a borda seca, 1 bem macia. " +
      "erase true tira tinta e mostra o que estava embaixo. Os traços são pintados na ordem: o último fica por cima. Confira com render_view; clear_paint recomeça.",
    {
      strokes: z
        .array(
          z.object({
            name: z.string().describe("Peça que recebe a tinta"),
            points: z.array(vec3).min(1).max(5000).describe("Pontos do traço no mundo, em metros"),
            size: z.number().positive().max(50).describe("Raio do pincel em metros"),
            color: hex.default("#ff5b1f"),
            soft: z.number().min(0).max(1).default(0),
            erase: z.boolean().optional(),
          }),
        )
        .min(1)
        .max(200),
    },
    ({ strokes }) => {
      const missed: string[] = [];
      const names = new Set<string>();
      for (const [i, s] of strokes.entries()) {
        const o = find(s.name);
        if (!(o instanceof THREE.Mesh)) throw new Error(`"${s.name}" não é uma peça: escolha uma peça de dentro do grupo.`);
        if (addStroke(o, s.points as [number, number, number][], s)) names.add(o.name);
        else missed.push(`${i + 1} (${s.name})`);
      }
      if (!names.size) throw new Error("Nenhum traço encostou na peça. Os pontos são no mundo, em metros, perto da superfície: confira os limites com describe_scene.");
      return `Pintura em ${[...names].map((n) => `"${n}"`).join(", ")}.${missed.length ? ` Não encostaram na peça os traços ${missed.join(", ")}.` : ""}`;
    },
  );

  define(
    "sculpt_strokes",
    "change",
    "Esculpe a malha com pincel, como quem trabalha argila: rosto, músculo, pedra, dobra de pano, raiz. Só os pontos andam; o número de triângulos não muda, então subdivida antes o que for receber detalhe. " +
      "brush: draw puxa pra fora na direção da superfície; inflate engorda cada ponto pra onde ele olha; smooth alisa; flatten aplaina; crease faz um sulco fino (invert faz uma crista); grab agarra o que está em volta do primeiro ponto e leva até o último. " +
      "Cada traço é uma linha de pontos no mundo, em metros, grudados na superfície mais próxima; size é o raio. invert troca o sentido (draw e inflate afundam). mirror repete do outro lado do eixo da peça. " +
      "Os traços são feitos na ordem. Trabalhe do grande pro pequeno e confira com render_view.",
    {
      strokes: z
        .array(
          z.object({
            name: z.string().describe("Peça a esculpir"),
            brush: z.enum(brushes).default("draw"),
            points: z.array(vec3).min(1).max(5000).describe("Pontos do traço no mundo, em metros. No grab: de onde pega e até onde leva"),
            size: z.number().positive().max(50).describe("Raio do pincel em metros"),
            strength: z.number().min(0.01).max(1).default(0.5).describe("Força; no grab não muda nada"),
            invert: z.boolean().optional(),
            mirror: z.enum(["x", "y", "z"]).nullish().describe("Eixo da peça pra repetir igual do outro lado"),
          }),
        )
        .min(1)
        .max(200),
    },
    ({ strokes }) => {
      const names = [...new Set(strokes.map((s) => s.name))];
      const notes: string[] = [];
      for (const n of names) {
        const mine = strokes.filter((s) => s.name === n);
        if (mine.some((s) => s.brush === "grab" && s.points.length < 2)) throw new Error("grab precisa de pelo menos 2 pontos: de onde pega e até onde leva");
        const r = sculptMesh(n, mine);
        notes.push(`"${n}" esculpida: ${r.moved.toLocaleString("pt-BR")} pontos mexidos.`);
        if (r.missed.length) notes.push(`Não mexeram em nada os traços ${r.missed.map((i) => i + 1).join(", ")} de "${n}".`);
        if (r.coarse) notes.push(`A malha de "${n}" é grossa pra este pincel (menos de 8 pontos por traço): subdivida antes ou use size maior.`);
      }
      return notes.join(" ");
    },
  );

  define("clear_paint", "change", "Tira toda a pintura feita com paint_strokes de uma peça, ou de todas as peças de um grupo.", { name: z.string() }, ({ name }) => {
    let n = 0;
    find(name).traverse((o) => {
      if (!strokesOf(o).length) return;
      delete o.userData.paint;
      n++;
    });
    if (!n) throw new Error(`"${name}" não tem pintura.`);
    return `Pintura tirada de ${n} peça(s).`;
  });

  // Modo de edição: vértices (v), arestas (a-b) e faces (f) numerados, no espaço da peça.
  const fmt3 = (x: number, y: number, z: number) => `(${[x, y, z].map((n) => Math.round(n * 1000) / 1000).join(", ")})`;
  const describeSelection = (t: topo.Topology, sel: topo.Selection, most = 60) => {
    if (sel.faces?.length) return `faces [${sel.faces.slice(0, most).join(", ")}${sel.faces.length > most ? ", ..." : ""}]`;
    if (sel.edges?.length) return `arestas [${sel.edges.slice(0, most).map(([a, b]) => `${a}-${b}`).join(", ")}${sel.edges.length > most ? ", ..." : ""}]`;
    if (sel.vertices?.length) return `vértices [${sel.vertices.slice(0, most).join(", ")}${sel.vertices.length > most ? ", ..." : ""}]`;
    return "nada";
  };

  define(
    "get_mesh",
    "read",
    "Lê a malha de uma peça como no modo de edição do Blender: vértices numerados com posição, faces (quadrados ou triângulos) com os vértices, centro e normal, e arestas. " +
      "Coordenadas no espaço da peça (sem a posição/rotação/escala do objeto). Use os números no edit_mesh. " +
      "Malha grande: filtre com direction (faces que olham pra lá) e/ou min/max (caixa no espaço DA PEÇA, não do mundo; entra a face cujo CENTRO está dentro). " +
      "Lembre: operações que criam ou apagam geometria renumeram tudo; a resposta do edit_mesh traz a seleção nova, e pra outras partes rode get_mesh de novo.",
    {
      name: z.string(),
      direction: vec3.optional(),
      angle: z.number().min(0).max(180).default(30),
      min: vec3.optional(),
      max: vec3.optional(),
      limit: z.number().int().min(1).max(2000).default(400),
      expand: z.enum(fine.expandKinds).optional().describe("Em vez de listar a malha, responde só os números da seleção aumentada a partir de vertices, edges ou faces: loop, ring, face_loop, grow ou shrink"),
      vertices: z.array(z.number().int()).optional(),
      edges: z.array(z.tuple([z.number().int(), z.number().int()])).optional(),
      faces: z.array(z.number().int()).optional(),
    },
    ({ name, direction, angle, min, max, limit, expand, vertices, edges: from, faces: seed }) => {
      const { topology: t, mesh } = meshTopology(name);
      if (expand) {
        const sel = { vertices, edges: from as [number, number][] | undefined, faces: seed };
        topo.checkSelection(t, sel);
        return `"${name}", ${expand}: ${describeSelection(t, fine.expand(t, sel, expand), limit)}.`;
      }
      const mods = activeMods(modsOf(mesh)).length;
      const dir = direction ? new THREE.Vector3(...direction).normalize() : null;
      const cos = Math.cos(THREE.MathUtils.degToRad(angle));
      const box = min && max ? new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max)) : null;
      const faces: number[] = [];
      for (let f = 0; f < t.faces.length; f++) {
        if (dir && topo.faceNormal(t, f).dot(dir) < cos) continue;
        if (box && !box.containsPoint(topo.faceCenter(t, f))) continue;
        faces.push(f);
      }
      const filtered = Boolean(dir || box);
      const verts = filtered ? [...new Set(faces.flatMap((f) => topo.faceRings(t, f).flat()))].sort((a, b) => a - b) : Array.from({ length: t.pos.length / 3 }, (_, i) => i);
      const quads = t.loops.filter((l, f) => l.length === 4 && !t.holes[f]).length;
      const big = t.holes.filter(Boolean).length;
      const head =
        `"${name}"${mods ? ` (malha de origem, sem ${mods === 1 ? "o modificador" : `os ${mods} modificadores`})` : ""}: ${t.pos.length / 3} vértices, ${t.edges.length} arestas, ${t.faces.length} faces (${quads} quadrados, ${t.faces.length - quads - big} triângulos${big ? `, ${big} polígonos` : ""})` +
        (filtered ? `; o filtro pegou ${faces.length} faces e ${verts.length} vértices` : "");
      if (faces.length + verts.length > limit) {
        return `${head}.\nGrande demais pra listar (${faces.length + verts.length} itens, limite ${limit}). Filtre com direction ou min/max, ou aumente limit.`;
      }
      const vset = new Set(verts);
      const edges = t.edges.filter(([a, b]) => vset.has(a) && vset.has(b));
      const lines = [
        head,
        "Vértices:",
        ...verts.map((v) => `v${v} ${fmt3(t.pos[v * 3], t.pos[v * 3 + 1], t.pos[v * 3 + 2])}`),
        "Faces:",
        ...faces.map((f) => {
          const c = topo.faceCenter(t, f);
          const n = topo.faceNormal(t, f);
          const cut = (t.holes[f] ?? []).map((h) => ` furo [${h.join(" ")}]`).join("");
          return `f${f} [${t.loops[f].join(" ")}]${cut} centro ${fmt3(c.x, c.y, c.z)} normal ${fmt3(n.x, n.y, n.z)}`;
        }),
        `Arestas: ${edges.map(([a, b]) => `${a}-${b}`).join(" ")}`,
      ];
      return lines.join("\n");
    },
  );

  define(
    "edit_mesh",
    "change",
    "Edita partes da malha, como no modo de edição do Blender. Escolha com vertices, edges ([a,b]) e/ou faces (números do get_mesh). Operações:\n" +
      "- move: offset [x,y,z] em metros; falloff > 0 leva os vizinhos junto (edição proporcional)\n" +
      "- rotate: rotation [x,y,z] em graus, em volta do centro da seleção; scale: factor [x,y,z]\n" +
      "- extrude: faces saem pela normal (distance; negativo afunda); individual = cada face sai sozinha; along_normals = cada vértice anda pela própria normal (acompanha parede inclinada ou curva, como o Extrude Along Normals do Blender)\n" +
      "- inset: face menor dentro (amount de 0 a 1, fração que encolhe)\n" +
      "- bevel: chanfra as arestas (width em metros); com faces, chanfra a borda delas\n" +
      "- loop_cut: corta o anel de quadrados que passa pela aresta (edges com 1 aresta), cuts = quantos cortes; com 1 corte, position (0 a 1) diz onde, medido a partir do primeiro vértice da aresta\n" +
      "- subdivide: divide só as faces escolhidas\n" +
      "- delete, merge (junta vértices no centro), fill (3 ou 4 vértices viram face), flip (vira a face)\n" +
      "- knife: faca. Com point e normal, corta por um plano que atravessa a peça toda (ou só as faces escolhidas). Com line (dois pontos) e eye (de onde se olha), corta só por onde a linha passa, na frente; through true corta também atrás\n" +
      "- connect: liga 2 vértices com uma aresta (na mesma face, ou em linha reta por cima das faces entre eles)\n" +
      "- slide: as edges deslizam por cima das faces vizinhas; amount de -1 a 1 (o sinal escolhe o lado; 1 encosta na aresta de lá)\n" +
      "- dissolve: some com arestas, vértices ou divisões entre faces, sem abrir buraco (delete abre)\n" +
      "- bridge: ponte de faces entre 2 contornos: duas faces (abre um túnel entre elas) ou as edges de duas bordas abertas\n" +
      "- mirror: fica o lado keep ('+' ou '-') do eixo axis e copia pro outro, soldando no meio (simetria). Não precisa de seleção.\n" +
      "expand aumenta a seleção antes da operação: loop (a linha de arestas inteira), ring (as arestas paralelas em volta), face_loop (a tira de faces que cruza a aresta), grow e shrink (um passo a mais ou a menos). Ex.: chanfrar a volta toda: op bevel, edges [[a,b]], expand loop.\n" +
      "A resposta traz o que fica selecionado depois (ex.: a tampa da extrusão), pra encadear. Os números mudam depois de operações que criam ou apagam geometria: use os da resposta ou rode get_mesh de novo.",
    {
      name: z.string(),
      op: z.enum(["move", "rotate", "scale", "extrude", "inset", "bevel", "loop_cut", "subdivide", "delete", "merge", "fill", "flip", "knife", "connect", "slide", "dissolve", "bridge", "mirror"]),
      vertices: z.array(z.number().int()).optional(),
      edges: z.array(z.tuple([z.number().int(), z.number().int()])).optional(),
      faces: z.array(z.number().int()).optional(),
      offset: vec3.optional(),
      rotation: vec3.optional(),
      factor: vec3.optional(),
      falloff: z.number().min(0).default(0),
      distance: z.number().optional(),
      amount: z.number().min(-1).max(1).optional(),
      expand: z.enum(fine.expandKinds).optional(),
      point: vec3.optional().describe("knife: um ponto do plano, no espaço da peça"),
      normal: vec3.optional().describe("knife: pra onde o plano olha, ex.: [0,1,0] corta deitado"),
      line: z.tuple([vec3, vec3]).optional(),
      eye: vec3.optional(),
      through: z.boolean().default(false),
      width: z.number().positive().optional(),
      cuts: z.number().int().min(1).max(32).default(1),
      individual: z.boolean().default(false),
      along_normals: z.boolean().default(false),
      position: z.number().min(0.01).max(0.99).default(0.5),
      axis: z.enum(["x", "y", "z"]).default("x"),
      keep: z.enum(["+", "-"]).default("+"),
    },
    async (a) => {
      let sel: topo.Selection = { vertices: a.vertices, edges: a.edges as [number, number][] | undefined, faces: a.faces };
      const out = await editTopology(a.name, sel, (t) => {
        if (a.expand) sel = fine.expand(t, sel, a.expand);
        switch (a.op) {
          case "move": {
            if (!a.offset) throw new Error("move precisa de offset");
            const o = new THREE.Vector3(...a.offset);
            return topo.transformVerts(t, sel, (p) => p.add(o), a.falloff);
          }
          case "rotate": {
            if (!a.rotation) throw new Error("rotate precisa de rotation");
            const c = topo.selectionCenter(t, sel);
            const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...a.rotation.map((d) => THREE.MathUtils.degToRad(d)) as [number, number, number]));
            return topo.transformVerts(t, sel, (p) => p.sub(c).applyQuaternion(q).add(c), a.falloff);
          }
          case "scale": {
            if (!a.factor) throw new Error("scale precisa de factor");
            const c = topo.selectionCenter(t, sel);
            const f = new THREE.Vector3(...a.factor);
            return topo.transformVerts(t, sel, (p) => p.sub(c).multiply(f).add(c), a.falloff);
          }
          case "extrude":
            return topo.extrude(t, sel, a.distance ?? 0.1, 1, a.individual, a.along_normals);
          case "inset":
            if (a.amount !== undefined && !(a.amount >= 0.01 && a.amount <= 0.99)) throw new Error("No inset, amount vai de 0.01 a 0.99");
            return topo.inset(t, sel, a.amount ?? 0.25, a.individual);
          case "bevel":
            return topo.bevel(t, sel, a.width ?? 0.05);
          case "loop_cut": {
            const e = a.edges?.[0];
            if (!e) throw new Error("loop_cut precisa de uma aresta em edges");
            return topo.loopCut(t, e as [number, number], a.cuts, a.position);
          }
          case "subdivide":
            return topo.subdivideFaces(t, sel);
          case "delete":
            return topo.deleteFaces(t, sel);
          case "merge":
            return topo.merge(t, sel);
          case "fill":
            return topo.fill(t, sel);
          case "flip":
            return topo.flip(t, sel);
          case "knife": {
            const v = (p: number[]) => new THREE.Vector3(...(p as [number, number, number]));
            if (a.line) {
              if (!a.eye) throw new Error("Com line, mande eye: o ponto de onde se olha, fora da peça");
              return fine.knife(t, sel, null, { a: v(a.line[0]), b: v(a.line[1]), eye: v(a.eye), through: a.through });
            }
            if (!a.point || !a.normal) throw new Error("knife precisa de point e normal (corte por um plano), ou de line e eye (corte por uma linha)");
            return fine.knife(t, sel, { point: v(a.point), normal: v(a.normal) });
          }
          case "connect":
            return fine.connect(t, sel);
          case "slide":
            if (!a.amount) throw new Error("slide precisa de amount, de -1 a 1");
            return fine.slide(t, sel, a.amount);
          case "dissolve":
            return fine.dissolve(t, sel);
          case "bridge":
            return fine.bridge(t, sel);
          case "mirror":
            return topo.mirror(t, a.axis, a.keep);
        }
      });
      const t = out.topology;
      return `${out.info}. "${a.name}" agora tem ${t.pos.length / 3} vértices e ${t.faces.length} faces. Selecionado depois: ${describeSelection(t, out.selection)}.`;
    },
  );

  define(
    "add_prefab",
    "change",
    "Cria um modelo pronto da biblioteca, montado com peças normais (dá pra editar cada peça depois): " +
      prefabKinds.map((k) => `${k} (${prefabLabels[k]})`).join(", ") +
      ". O baú vem com a animação 'open' e o personagem com 'walk' e 'idle'. person é uma pessoa de corpo inteiro com pele que dobra, rosto, mãos, roupa e esqueleto completo, já com 'idle', 'walk' e 'run': escolha altura, corpo, cores e detalhe em look; pra celular, look.detail mobile já nasce leve, sem precisar simplificar (character é o boneco simples de caixas). seed muda a variação (árvores, pedras e terreno ficam diferentes).",
    {
      kind: z.enum(prefabKinds as [string, ...string[]]),
      name: z.string().optional(),
      parent: z.string().optional(),
      position: vec3.optional(),
      rotation: vec3.optional(),
      scale: vec3.optional(),
      seed: z.number().int().default(1),
      light: z.boolean().optional().describe("Só na tocha: true acende, com uma luz de verdade na chama (sem isto, ela só tem a cor de fogo)"),
      look: z
        .object({
          height: z.number().min(0.9).max(2.4).optional().describe("Altura em metros (padrão 1.75)"),
          build: z.enum(["slim", "normal", "strong"]).optional().describe("Corpo: slim (magro), normal ou strong (forte)"),
          skin: color6.optional().describe("Cor da pele"),
          hair: color6.optional().describe("Cor do cabelo"),
          shirt: color6.optional().describe("Cor da camisa"),
          pants: color6.optional().describe("Cor da calça"),
          shoes: color6.optional().describe("Cor do sapato"),
          detail: z.enum(personDetails).optional().describe("Quantos triângulos: mobile (uns 3,5 mil, pra celular ou muita gente na tela), normal (uns 8 mil, o padrão) ou high (uns 16 mil, só pra foto de rosto bem perto). Todos têm rosto, expressões, dobra e animações: escolha aqui em vez de simplificar depois"),
        })
        .optional()
        .describe("Só pra kind person: como a pessoa é"),
      face_to: faceToField,
      rest_on: restOnField,
    },
    async (args) => {
      if (args.light && args.kind !== "torch") throw new Error("light vale só pra tocha (torch). Nos outros, use add_light");
      const name = await addPrefab(args);
      if (args.light) addLight({ type: "point", name: freeName(`${name}_luz`), parent: name, position: [0, 0.82, 0], color: "#ff9a4a", power: 8, range: 9 });
      if (args.face_to) faceTo(name, args.face_to as string | [number, number, number]);
      if (args.rest_on) restOn(name, args.rest_on);
      return `Criado "${name}" (${prefabLabels[args.kind]}).\n${describeChange(name)}`;
    },
  );

  const lightFields = {
    color: hex.optional().describe("Cor da luz. Fogo #ff8a3c, lâmpada #ffb46b, branca #ffffff, lua #9db8ff"),
    power: z.number().min(0).max(10000).optional().describe("Força. Ponto e foco: vela 1, tocha 8, fogueira 25, poste 80, refletor 200. Sol: luar 0.2, dia 2 a 4"),
    range: z.number().min(0).max(4000).optional().describe("Até onde a luz chega, em metros (0 = sem fim). Não vale pro sol"),
    angle: z.number().min(5).max(170).optional().describe("Abertura do foco em graus, de um lado ao outro do cone"),
    shadow: z.boolean().optional().describe("Fazer sombra na janela e nas fotos (até 4 luzes ao mesmo tempo; mais que isso, as últimas ficam sem). No .glb não vai: ligue na engine"),
    point_to: z.union([z.string(), vec3]).optional().describe("Foco e sol: apontar pra um objeto (nome) ou ponto do mundo [x,y,z], em vez de calcular rotation"),
    position: vec3.optional().describe("Posição em metros, relativa ao pai"),
    rotation: vec3.optional().describe("Rotação em graus. A luz sai pelo -Z: [-90,0,0] aponta pra baixo"),
  };
  define(
    "add_light",
    "change",
    "Põe uma luz na cena: point (tocha, fogueira, lâmpada; ilumina pra todo lado), spot (foco, farol, luminária) ou sun (sol ou lua; ilumina tudo igual, só a direção importa). " +
      "É um objeto como os outros: move, duplica, agrupa e apaga pelas mesmas ferramentas, e vai no .glb como luz de verdade na Godot. " +
      "De dia ela quase não aparece: use set_ambient com night true pra ver o efeito nas fotos. Ponha a luz um pouco acima da chama ou da lâmpada, não enterrada numa peça. Use poucas: cada uma pesa no jogo.",
    { type: z.enum(["point", "spot", "sun"]), name: z.string().optional(), parent: z.string().optional().describe("Grupo pai, ex.: a fogueira, pra luz andar junto"), ...lightFields },
    ({ agent: _agent, ...args }: any) => {
      const name = addLight(args);
      return `"${name}" criado.\n${describeChange(name)}`;
    },
  );

  define(
    "update_light",
    "change",
    "Muda uma luz: tipo, cor, força, alcance, abertura, sombra, posição e direção. Só os campos enviados mudam.",
    { name: z.string(), type: z.enum(["point", "spot", "sun"]).optional(), ...lightFields },
    ({ name, agent: _agent, ...args }: any) => {
      updateLight(name, args);
      return `"${name}" atualizado.\n${describeChange(name)}`;
    },
  );

  define(
    "set_ambient",
    "change",
    "Escurece ou clareia o ambiente do app, na janela e nas fotos, pra ver o efeito das luzes. night true = noite; ou level de 0 (breu) a 1 (dia, o normal). Fica salvo no projeto, mas não vai no .glb: na engine, o céu é da própria engine.",
    { night: z.boolean().optional(), level: z.number().min(0).max(1).optional() },
    ({ night, level }) => {
      if (night === undefined && level === undefined) throw new Error("Diga night (true ou false) ou level (0 a 1)");
      setAmbient(level ?? (night ? NIGHT : 1));
      return describeAmbient() || "Ambiente de dia, o normal.";
    },
  );

  define(
    "repeat_on_curve",
    "change",
    "Repete um objeto ao longo de uma curva (add_shape type curve): postes e tábuas de cerca, corrente, dormentes de trilho, lâmpadas num fio. " +
      "Faz um grupo com a fila; o original vira o primeiro e as cópias dividem a mesma malha. Se a curva ou o original mudar, a fila se refaz sozinha. " +
      "Pra mudar a fila, chame de novo com o nome do grupo e só o que muda. A curva pode ser apagada depois.",
    {
      name: z.string().describe("Objeto ou grupo a repetir (o giro dele é trocado pelo da curva), ou uma fila já feita"),
      curve: z.string().optional().describe("Nome da curva a seguir"),
      count: z.number().int().min(1).max(2000).optional().describe("Quantas peças (com between, quantos vãos)"),
      spacing: z.number().positive().optional().describe("Ou a distância entre elas em metros, ajustada pra fechar certinho no fim"),
      axis: z.enum(["x", "y", "z"]).optional().describe("Lado da peça que aponta pra frente da curva (padrão z; com between, o mais comprido)"),
      between: z.boolean().optional().describe("Uma peça em cada vão, esticada de um ponto ao outro: a tábua entre dois postes"),
      upright: z.boolean().optional().describe("true (padrão) fica em pé mesmo em curva inclinada; false acompanha a inclinação (corrente, dormente)"),
      turn: z.number().optional().describe("Graus que cada peça gira a mais que a anterior (elo de corrente: 90 com upright false)"),
      offset: vec2.optional().describe("Desvio da curva em metros [pra direita, pra cima]"),
      newName: z.string().optional().describe("Nome do grupo novo"),
    },
    ({ name, curve, count, spacing, axis, between, upright, turn, offset, newName }) => {
      const r = repeatAlong({ name, curve, count, spacing, axis, between, upright, turn, offset, newName });
      return `Fila "${r.name}" com ${r.count} peça(s) ${r.again ? "refeita" : `ao longo de "${curve}"`}.`;
    },
  );

  define(
    "scatter",
    "change",
    "Espalha modelos pelo cenário: 30 árvores e 20 pedras em cima do terreno, por exemplo. Cada item apoia no relevo de verdade, " +
      "não atravessa outro item nem nasce dentro do que já está na cena (casa, muro, outra leva). Tudo entra num grupo novo. " +
      "Se não couber a quantidade pedida, põe o que coube e diz quantos. Diga em target qual é a superfície: sem ele, vale o chão plano em y=0. " +
      "Pra trocar o resultado, chame com replace (nome do grupo) e outra seed: só replace e seed repetem o mesmo pedido, e o que mais você mandar muda. " +
      "Os itens são peças normais: dá pra mover, apagar e editar cada um. Cópia de modelo com animação (baú, personagem) vem sem a animação.",
    {
      items: z
        .array(z.object({ what: z.string().describe("Modelo da biblioteca (tree, pine, rock, bush, mushroom, house, crate...) ou o nome de um objeto que já está na cena"), count: z.number().int().min(1).max(500) }))
        .min(1)
        .max(12)
        .optional()
        .describe("O que espalhar e quantos de cada. Obrigatório, menos com replace"),
      name: z.string().optional().describe("Nome do grupo, ex.: floresta"),
      target: z.string().optional().describe("Peça ou grupo que serve de superfície (terreno, ilha, mesa); sem ele, o chão em y=0"),
      center: vec2.optional().describe("Centro da área [x, z] no mundo (padrão: o meio da superfície)"),
      radius: z.number().positive().optional().describe("Área redonda: raio em metros"),
      size: vec2.optional().describe("Área retangular: [largura em X, fundo em Z]. Sem radius nem size, a superfície inteira"),
      spacing: z.number().min(0).optional().describe("Espaço livre mínimo entre um item e outro, de borda a borda, em metros (padrão 0: podem quase encostar, e pedra cabe embaixo da copa da árvore)"),
      size_variation: z.number().min(0).max(0.9).optional().describe("Quanto o tamanho varia: 0.2 = de 20% menor a 20% maior (padrão 0.2)"),
      turn: z.number().min(0).max(360).optional().describe("Quanto o giro varia, em graus (padrão 360: cada um pra um lado; 0 = todos iguais)"),
      max_slope: z.number().min(0).max(89).optional().describe("Inclinação máxima do terreno onde nasce algo, em graus (padrão 35)"),
      align: z.boolean().optional().describe("Inclinar junto com o relevo. Sem ele, pedra, arbusto e cogumelo acompanham o chão e o resto fica de pé"),
      clear: z
        .array(z.union([z.object({ around: z.string().describe("Nome do objeto"), margin: z.number().min(0).default(1) }), z.object({ center: vec2, radius: z.number().positive() })]))
        .optional()
        .describe("Áreas pra deixar livres: em volta de um objeto (around e margin em metros) ou um círculo (center [x,z] e radius)"),
      seed: z.number().int().optional().describe("Outra semente, outra distribuição (padrão 1)"),
      replace: z.string().optional().describe("Grupo de um scatter anterior pra trocar por este"),
    },
    async ({ replace, name, seed, agent: _agent, ...asked }: any) => {
      let old: (ScatterRecipe & { seed: number }) | undefined;
      if (replace) {
        old = find(replace).userData.scatter;
        if (!old) throw new Error(`"${replace}" não foi feito com scatter`);
        deleteObject(replace);
      }
      // Área nova no lugar da antiga, senão o raio de antes venceria a largura de agora.
      if (asked.radius && asked.size) throw new Error("Escolha uma área só: radius ou size");
      const { seed: oldSeed, ...base } = old ?? ({ spacing: 0, size_variation: 0.2, turn: 360, max_slope: 35 } as ScatterRecipe & { seed: number });
      if (asked.radius) delete base.size;
      if (asked.size) delete base.radius;
      const recipe: ScatterRecipe = { ...base, ...Object.fromEntries(Object.entries(asked).filter(([, v]) => v !== undefined)) };
      if (!recipe.items?.length) throw new Error("Diga o que espalhar em items, ex.: [{ what: 'tree', count: 30 }]");
      const r = await scatter(name ?? replace ?? freeName("espalhados"), recipe, seed ?? (old ? oldSeed + 1 : 1));
      const total = r.placed.reduce((n, p) => n + p.got, 0);
      const missing = r.placed.some((p) => p.got < p.wanted);
      const tip = missing ? ` Não coube tudo: ${r.why.slope > r.why.busy ? "o relevo é inclinado demais em boa parte da área (max_slope)" : "a área está cheia (aumente a área ou diminua spacing)"}.` : "";
      return `"${r.name}" criado com ${total} ${total === 1 ? "item" : "itens"}: ${r.placed.map((p) => (p.got < p.wanted ? `${p.got} de ${p.wanted} ${p.label}` : `${p.got} ${p.label}`)).join(", ")}.${tip}\n${describeChange(r.name)}`;
    },
  );

  define(
    "import_model",
    "change",
    "Traz um modelo pronto de um arquivo .glb, .gltf, .fbx, .obj, .dae, .stl ou .ply do computador e põe na cena como peças normais, num grupo: malhas, materiais, imagens, esqueleto, pele que dobra com os pesos do arquivo, formas (expressões) e animações. " +
      "Dá pra mover, colorir, editar, duplicar, salvar e exportar de novo. As animações dele se editam com edit_animation; se for humanoide, add_ready_animation e pose_ik funcionam nele. " +
      "Modelo com mais de 100 m ou menos de 1 cm é ajustado pra 1 m, a não ser que size ou keep_size digam outra coisa.",
    {
      path: z.string().describe("Caminho completo do arquivo .glb, .gltf, .fbx, .obj, .dae, .stl ou .ply"),
      name: z.string().optional().describe("Nome do grupo (padrão: o nome do arquivo)"),
      size: z.number().positive().max(10000).optional().describe("Ajusta o maior lado do modelo pra este tamanho, em metros"),
      keep_size: z.boolean().default(false).describe("Mantém o tamanho do arquivo mesmo que seja absurdo"),
      position: vec3.optional().describe("Onde fica o meio da base do modelo (padrão: a posição que veio no arquivo)"),
    },
    async ({ path, name, size, keep_size, position }) => {
      const r = await importModel({ path, name, size, keepSize: keep_size, position, convert: hooks.convertModel });
      const n = (v: number, one: string, many: string) => `${v.toLocaleString("pt-BR")} ${v === 1 ? one : many}`;
      const parts = [n(r.pieces, "peça", "peças"), n(r.triangles, "triângulo", "triângulos")];
      if (r.pictures) parts.push(n(r.pictures, "imagem", "imagens"));
      if (r.bones) parts.push(n(r.bones, "osso", "ossos"));
      if (r.animations.length) parts.push(`animações ${r.animations.join(", ")}`);
      const was = r.original.toArray().map((v) => Number(v.toPrecision(3))).join(" x ");
      const scaled = r.factor !== 1 ? ` O arquivo media ${was} m; o tamanho foi ajustado (x${Number(r.factor.toPrecision(3))}).` : "";
      if (r.shapes.length) parts.push(`formas ${r.shapes.slice(0, 12).join(", ")}${r.shapes.length > 12 ? ` e mais ${r.shapes.length - 12}` : ""}`);
      const notes = r.notes.length ? `\nAtenção: ${r.notes.join(". ")}.` : "";
      return `Criado "${r.name}" (veio de fora): ${parts.join(", ")}.${scaled}${notes}\n${describeChange(r.name)}`;
    },
  );

  define(
    "add_group",
    "change",
    "Cria um grupo vazio pra juntar peças e mover tudo junto (ex.: 'espada' com lâmina, guarda e cabo).",
    { name: z.string().optional(), parent: z.string().optional(), ...transform },
    (args) => {
      const name = args.name ?? freeName("grupo");
      addGroup({ ...args, name });
      return `Grupo "${name}" criado.`;
    },
  );

  define(
    "update_object",
    "change",
    "Muda um objeto ou grupo: posição, rotação, escala, nome, pai ou material. Só os campos enviados mudam. " +
      "parent vazio (\"\") tira o objeto do grupo; trocar de pai mantém a posição no mundo.",
    {
      name: z.string(),
      newName: z.string().optional(),
      parent: z.string().optional(),
      color: z.string().optional(),
      metalness: z.number().min(0).max(1).optional(),
      roughness: z.number().min(0).max(1).optional(),
      ...look,
      ...transform,
      face_to: faceToField,
      rest_on: restOnField,
    },
    (args) => {
      updateObject(args);
      if (args.face_to) faceTo(args.newName ?? args.name, args.face_to as string | [number, number, number]);
      if (args.rest_on) restOn(args.newName ?? args.name, args.rest_on);
      return `"${args.newName ?? args.name}" atualizado.\n${describeChange(args.newName ?? args.name)}`;
    },
  );

  define(
    "duplicate_object",
    "change",
    "Copia um objeto ou grupo (com tudo dentro). A cópia fica no mesmo pai; a transformação enviada substitui a da original. " +
      "Pra repetir em fila ou em círculo, use count com step e/ou turn (ex.: 8 pedras em roda: 1 original com count 7, turn 45 e center no meio da roda; estacas de cerca: count 5, step [0.4,0,0]).",
    {
      name: z.string(),
      newName: z.string().optional().describe("Com count, vira a base: nome_1, nome_2..."),
      ...transform,
      count: z.number().int().min(1).max(200).default(1).describe("Quantas cópias, sem contar o original"),
      step: vec3.optional().describe("Quanto cada cópia anda em relação à anterior, em metros, no espaço do pai"),
      turn: z.number().optional().describe("Graus que cada cópia gira em volta de center, em relação à anterior"),
      center: vec3.optional().describe("Centro do giro, no espaço do pai (padrão [0,0,0])"),
      axis: z.enum(["x", "y", "z"]).default("y").describe("Eixo do giro"),
      rest_on: restOnField,
    },
    (args) => {
      if (args.count > 1 || args.step || args.turn !== undefined) {
        if (!args.step && args.turn === undefined) throw new Error("Com count, diga o espaçamento: step (fila) e/ou turn (círculo)");
        if (args.position || args.rotation || args.scale) throw new Error("Com count, step ou turn, as cópias partem do original: não mande position, rotation nem scale");
        const base = args.newName ?? args.name.replace(/(\.\d{3}|_\d+)$/, "");
        const names: string[] = [];
        for (let i = 1; names.length < args.count; i++) if (!scene.getObjectByName(`${base}_${i}`)) names.push(`${base}_${i}`);
        repeatObject({ ...args, names });
        if (args.rest_on) for (const n of names) restOn(n, args.rest_on);
        const last = names[names.length - 1];
        return `${names.length} cópia(s) de "${args.name}": ${names.join(", ")}. A última:\n${describeChange(last)}`;
      }
      const newName = args.newName ?? freeName(args.name.replace(/\.\d{3}$/, ""));
      duplicateObject({ ...args, newName });
      const moves = copiedClips.list.length ? ` As animações vieram junto: ${copiedClips.list.join(", ")}.` : "";
      if (args.rest_on) restOn(newName, args.rest_on);
      return `"${newName}" criado a partir de "${args.name}".${moves}\n${describeChange(newName)}`;
    },
  );

  define(
    "mirror",
    "change",
    "Espelha, com a malha refeita de verdade (faces pra fora, escala positiva). Dois usos: " +
      "mode 'copy' cria a cópia espelhada de um objeto, grupo ou osso do outro lado de um plano (braço esquerdo vira braço direito). " +
      "Nomes trocam de lado sozinhos (_esq/_dir, _e/_d, _l/_r, left/right, esquerda/direita); sem lado no nome, a cópia ganha _espelhado. " +
      "Ossos e peças presas vão junto: osso copiado leva as peças dele, e peça presa num osso de lado prende no osso do outro lado (criado se faltar). A animação deles vai junto, espelhada. " +
      "mode 'symmetric' deixa uma peça igual dos dois lados: o lado keep manda, o outro é refeito e soldado no meio. " +
      "axis: x = esquerda e direita, y = cima e baixo, z = frente e trás.",
    {
      name: z.string(),
      mode: z.enum(["copy", "symmetric"]).default("copy"),
      axis: z.enum(["x", "y", "z"]).default("x"),
      at: z
        .number()
        .optional()
        .describe("Onde fica o plano no eixo, em metros. Em copy, no espaço do grupo pai (padrão 0, o centro do grupo ou da cena; objeto que já está no meio ganha a cópia ao lado, e em y a cópia fica em cima). Em symmetric, no espaço da peça (padrão: o meio dela)"),
      keep: z.enum(["+", "-"]).default("+").describe("Só em symmetric: lado que manda. Em x, + é a direita da foto de frente; em y, cima; em z, frente"),
      newName: z.string().optional().describe("Só em copy: nome da cópia"),
    },
    async ({ name, mode, axis, at, keep, newName }) => {
      if (mode === "symmetric") {
        const r = await makeSymmetric({ name, axis, keep, at });
        return `"${name}" ficou igual dos dois lados.${r.info}\n${describeChange(name)}`;
      }
      const r = mirrorCopy({ name, axis, at, newName });
      const notes = r.notes.map((n) => `${n}.\n`).join("");
      return `"${r.name}" criado: "${name}" espelhado em ${axis} = ${Math.round(r.at * 1000) / 1000}${r.where}.\n${notes}${describeChange(r.name)}`;
    },
  );

  define(
    "combine",
    "change",
    "Fura, recorta ou junta peças de verdade, com malha fechada e quinas vivas. " +
      "op 'subtract' fura: tira de name o espaço que as peças de with ocupam (porta e janela na parede, cano oco, encaixe). " +
      "op 'union' junta tudo numa malha só, sem faces por dentro. op 'intersect' fica só com a parte em comum. " +
      "A peça que fura precisa entrar na outra; pode acabar rente à face dela ou passar pra fora. Vale peça girada, com escala e em outro grupo; with aceita várias peças ou um grupo inteiro. " +
      "As peças de with somem no fim (keep true deixa). O resultado guarda a cor e o material de name e vira malha editada. " +
      "Só peças fechadas: plane e lathe sem tampa não servem.",
    {
      name: z.string().describe("Peça que muda e continua na cena"),
      with: z.union([z.string(), z.array(z.string()).min(1).max(200)]).describe("Peça, grupo ou lista: o que fura ou o que entra na junção"),
      op: z.enum(["subtract", "union", "intersect"]).default("subtract"),
      keep: z.boolean().default(false).describe("Deixar na cena as peças de with"),
    },
    async ({ name, with: tools, op, keep }) => {
      const r = await combine({ name, tools: Array.isArray(tools) ? tools : [tools], op, keep });
      const list = r.used.map((n) => `"${n}"`).join(", ");
      const done = { subtract: `"${name}" furada com ${list}`, union: `"${name}" juntada com ${list} numa malha só`, intersect: `"${name}" ficou só com a parte em comum com ${list}` }[op];
      const missed = r.missed.length ? ` Não encostam nela e ficaram de fora: ${r.missed.join(", ")}.` : "";
      const split = r.parts > 1 ? ` A peça ficou em ${r.parts} pedaços soltos.` : "";
      const baked = r.baked ? ` Os modificadores de "${name}" foram aplicados antes.` : "";
      return `${done}.${baked}${missed}${split}\n${describeChange(name)}`;
    },
  );

  define(
    "set_modifiers",
    "change",
    "Modificadores, como os do Blender: efeitos em lista por cima da peça, que mudam a qualquer hora sem estragar a malha de origem. " +
      "Manda a lista inteira, na ordem em que valem, e ela troca a anterior; [] tira todos. describe_scene mostra a lista atual. Campo que faltar sai do tamanho da peça. Medidas e eixos no espaço da peça.\n" +
      "- mirror: refaz o outro lado igual, soldado no meio (modele só metade)\n" +
      "- array: repete em fila; radial: repete em roda (raios, pétalas, colunas, dentes de engrenagem)\n" +
      "- bevel: arredonda as quinas vivas; subdivide: mais polígonos e forma lisa\n" +
      "- solidify: dá espessura a um plano ou casca aberta, ou deixa oca uma peça fechada\n" +
      "- bend, twist, taper: entortar, torcer e afinar uma ponta; os cortes necessários entram sozinhos\n" +
      "- decimate: menos triângulos\n" +
      "Ex.: viga torcida em fila: [{type:'bevel',width:0.01},{type:'twist',angle:180},{type:'array',count:5,offset:[0.5,0,0]}]. " +
      "update_shape e edit_mesh continuam mexendo na malha de origem, e o efeito se refaz. Pinte com paint_strokes por último: a tinta fica no lugar onde foi posta.",
    { name: z.string().describe("Peça (não grupo)"), modifiers: modifierList },
    async ({ name, modifiers }) => `${await setModifiers(name, modifiers)}\n${describeChange(name)}`,
  );

  define(
    "apply_modifiers",
    "change",
    "Transforma o resultado dos modificadores em malha de verdade, pra editar as partes novas com edit_mesh. A peça perde as medidas de forma. Não precisa aplicar pra exportar. Num grupo, vale pra todas as peças dentro.",
    { name: z.string(), up_to: z.number().int().min(1).optional().describe("Só até este número da lista; os de baixo continuam como modificadores") },
    async ({ name, up_to }) => `${await applyAll(name, up_to)}\n${describeChange(name)}`,
  );

  define("delete_object", "change", "Apaga um objeto ou grupo, com tudo que estiver dentro.", { name: z.string() }, ({ name }) => {
    const n = deleteObject(name);
    return `"${name}" apagado (${n} objeto${n > 1 ? "s" : ""}).`;
  });

  const namesField = z.array(z.string()).min(1).describe("Nomes dos objetos ou grupos");
  const plural = (n: number) => `${n} ${n === 1 ? "objeto" : "objetos"}`;

  define(
    "transform_objects",
    "change",
    "Move, gira ou muda o tamanho de vários objetos de uma vez, como se fossem uma peça só (animações vão junto). Sem names, a cena inteira. " +
      "Ex.: deixar tudo com metade do tamanho: scale 0.5. O giro e o tamanho são em volta de pivot.",
    {
      names: namesField.optional(),
      move: vec3.optional().describe("Quanto andar em X, Y, Z do mundo, em metros"),
      rotate: vec3.optional().describe("Quanto girar em X, Y, Z, em graus"),
      scale: z.number().min(0.001).max(1000).optional().describe("Vezes o tamanho atual, igual em todos os lados"),
      pivot: vec3.optional().describe("Ponto do mundo que fica parado no giro e no tamanho (padrão: o meio da base deles)"),
    },
    (args) => {
      if (!args.move && !args.rotate && args.scale === undefined) throw new Error("Diga o que mudar: move, rotate ou scale");
      const n = transformMany(args);
      return `${args.names ? plural(n) : "Cena inteira"} no lugar novo.\n${describeScene(undefined, 0)}`;
    },
  );

  define(
    "duplicate_objects",
    "change",
    "Copia vários objetos de uma vez, ou a cena inteira se names não vier. As cópias vêm num grupo novo, ao lado dos originais.",
    {
      names: namesField.optional(),
      newName: z.string().optional().describe("Nome do grupo das cópias"),
      step: vec3.optional().describe("Distância dos originais, em metros (padrão: ao lado, em X)"),
    },
    ({ names, newName, step }) => {
      const copy = duplicateMany(newName ?? freeName("copia"), names, step);
      return `"${copy.name}" criado: cópia de ${names ? plural(copy.children.length) : "toda a cena"}.`;
    },
  );

  define(
    "group_objects",
    "change",
    "Junta vários objetos num grupo novo, sem tirar nada do lugar. A origem do grupo fica no meio da base deles.",
    { names: namesField, newName: z.string().optional().describe("Nome do grupo") },
    ({ names, newName }) => {
      const g = groupMany(names, newName ?? freeName("grupo"));
      return `"${g.name}" criado com ${plural(g.children.length)}.`;
    },
  );

  define(
    "paint_objects",
    "change",
    "Põe a mesma cor ou material em várias peças de uma vez, inclusive todas as de dentro de um grupo. Só os campos enviados mudam.",
    { names: namesField, color: z.string().optional(), metalness: z.number().min(0).max(1).optional(), roughness: z.number().min(0).max(1).optional(), ...look },
    ({ names, color, metalness, roughness, emissive, opacity }) => {
      if ([color, metalness, roughness, emissive, opacity].every((v) => v === undefined)) throw new Error("Diga o que mudar: color, metalness, roughness, emissive ou opacity");
      const n = paintMany(names, { color, metalness, roughness, emissive, opacity });
      return `Material mudado em ${n} ${n === 1 ? "peça" : "peças"}.`;
    },
  );

  define("delete_objects", "change", "Apaga vários objetos ou grupos de uma vez, com tudo que estiver dentro.", { names: namesField }, ({ names }) => {
    return `${plural(deleteMany(names))} apagados.`;
  });

  define("clear_scene", "change", "Apaga tudo e começa uma cena nova.", {}, () => {
    clearScene();
    return "Cena limpa.";
  });

  const statusText = () => {
    const s = projectStatus();
    const state = s.dirty ? "com alterações não salvas" : s.path ? "tudo salvo" : "nada salvo ainda";
    return `Projeto "${s.name}" (${s.path ?? "sem arquivo"}), ${state}.`;
  };

  define(
    "save_project",
    "read",
    `Salva o projeto inteiro (peças, malhas editadas, materiais, ossos e animações) num arquivo .${EXTENSION}, pra continuar depois com open_project. ` +
      "Sem path, grava no arquivo atual do projeto. Diferente de export_model, que gera o arquivo pra engine.",
    { path: z.string().optional().describe(`Caminho absoluto do arquivo .${EXTENSION}; sem ele, usa o arquivo atual`) },
    async ({ path }) => {
      const out = await saveProject(path);
      hooks.projectSaved?.(out.path);
      return `Projeto salvo em ${out.path} (${countPieces()} peças, ${Math.max(1, Math.round(out.bytes / 1024))} KB).`;
    },
  );

  define(
    "open_project",
    "change",
    `Abre um projeto .${EXTENSION} salvo antes, trocando a cena atual (undo volta pra cena anterior).`,
    { path: z.string().describe(`Caminho absoluto do arquivo .${EXTENSION}`) },
    async ({ path }) => {
      await openProject(path);
      hooks.projectSaved?.(projectStatus().path!);
      const anims = animations.size ? `, ${animations.size} animação(ões)` : "";
      return `Projeto aberto: ${projectStatus().path} (${countPieces()} peças${anims}).`;
    },
  );

  define("new_project", "change", "Começa um projeto novo e vazio (undo volta pra cena anterior).", {}, () => {
    clearScene();
    resetProject();
    return "Projeto novo, cena vazia.";
  });

  define(
    "recover_last_scene",
    "change",
    "Recupera a cena da última vez que o app fechou sem salvar (o app guarda uma cópia automática). Ela volta como projeto sem arquivo.",
    {},
    async () => {
      const path = hooks.recoveryPath?.();
      if (!path) throw new Error("Não há cena pra recuperar");
      await openProject(path, { recovery: true });
      await hooks.recovered?.();
      return `Cena recuperada (${countPieces()} peças). Salve com save_project pra não perder.`;
    },
  );

  define("get_project", "read", "Diz qual é o arquivo do projeto e se há alterações não salvas.", {}, () => statusText());

  define(
    "add_bone",
    "change",
    "Cria um osso do esqueleto. Ponha o osso na junta onde a peça gira (ombro, cotovelo, quadril, pescoço). " +
      "O osso raiz costuma ser o quadril ('hips'), dentro de um grupo do personagem; os outros ficam dentro dele em cadeia. " +
      "A posição é relativa ao pai. Nome só com letras sem acento, números, _ e -.",
    {
      name: z.string().optional(),
      parent: z.string().optional().describe("Osso pai, ou o grupo do personagem pro osso raiz"),
      ...transform,
    },
    (args) => {
      const name = args.name ?? freeName("osso").replace(".", "_");
      addBone({ ...args, name });
      return `Osso "${name}" criado.\n${describeChange(name)}`;
    },
  );

  define(
    "bind_to_bone",
    "change",
    "Prende uma peça (ou todas as peças de um grupo) num osso: quando o osso gira, a peça vai junto. A peça não sai do lugar. " +
      "Cada peça segue um osso só (peça rígida, bom pra low-poly). Pra malha contínua que dobra, use bind_skin.",
    { target: z.string().describe("Peça ou grupo"), bone: z.string() },
    ({ target, bone }) => `Presas no osso "${bone}": ${bindToBone(target, bone).join(", ")}`,
  );

  define(
    "bind_skin",
    "change",
    "Pele que dobra: prende uma malha contínua (ex.: feita com loft, com o braço inteiro numa peça só) no esqueleto inteiro. Cada ponto segue até 4 ossos com pesos calculados sozinhos, então cotovelo e joelho dobram sem quebrar. " +
      "Num grupo, as peças soltas são presas juntas (as que se encostam nos mesmos pontos não abrem na emenda), e as já presas num osso só com bind_to_bone (olho, espada na mão) ficam como estão. " +
      "Monte antes o esqueleto na posição de repouso, com os ossos dentro da malha. Os pesos se refazem sozinhos quando você muda a malha ou move um osso. " +
      "A malha precisa de cortes perto das juntas (3 ou mais em volta do cotovelo). Confira com render_view numa pose dobrada.",
    {
      target: z.string().describe("Peça ou grupo"),
      bone: z.string().optional().describe("Osso de cima do esqueleto (ou do pedaço dele que puxa a pele); sem ele, o esqueleto do mesmo grupo"),
      softness: z.number().min(0.05).max(2).default(0.5).describe("Maciez das dobras: menor = dobra mais seca, maior = mais espalhada"),
    },
    ({ target, bone, softness }) => {
      const r = bindSkin(target, bone, softness);
      const kept = r.kept.length ? ` Já presas num osso só, ficaram como estão: ${r.kept.join(", ")}.` : "";
      const weak = r.weak.length ? ` Poucos pontos pra dobrar bem: ${r.weak.join(", ")} (use subdivide com smooth false antes).` : "";
      return `Pele presa no esqueleto "${r.root}": ${r.bound.join(", ")}.${kept}${weak}`;
    },
  );

  define("unbind", "change", "Solta uma peça (ou as peças de um grupo) do osso.", { target: z.string() }, ({ target }) => `${unbind(target)} peça(s) soltas.`);

  const keyframe = z.object({
    time: z.number().min(0).describe("Segundos"),
    rotation: vec3.optional().describe("Rotação local do osso em graus (absoluta, não somada à de repouso)"),
    position: vec3.optional().describe("Posição local do osso"),
    scale: vec3.optional(),
    shapes: z.record(z.string(), z.number().min(0).max(1)).optional().describe("Expressões e formas da peça ou do personagem inteiro, ex.: {\"sorrir\": 1}"),
  });

  define(
    "add_animation",
    "change",
    "Cria uma animação com quadros-chave por osso. Pra repetir em loop sem pulo, o último quadro deve ser igual ao primeiro. " +
      "Ex.: andar de 1s com pernas indo de +30° a -30° em X. Confira as poses com render_view usando animation e time.",
    {
      name: z.string().describe("Ex.: walk, idle, attack"),
      duration: z.number().positive().describe("Duração em segundos"),
      tracks: z.array(z.object({ bone: z.string(), keyframes: z.array(keyframe).min(1) })).min(1),
    },
    (args) => {
      const clip = addAnimation(args);
      return `Animação "${clip.name}" criada: ${clip.duration}s, ${clip.tracks.length} trilha(s).`;
    },
  );

  define(
    "add_ready_animation",
    "change",
    "Põe uma animação pronta num personagem com esqueleto humanoide, de qualquer tamanho e proporção: " +
      readyKinds.map((k) => `${k} (${readyLabels[k].toLowerCase()})`).join(", ") +
      ". Acha os ossos pelo nome, em português ou inglês (hips/quadril, spine/coluna, upper_arm_l/braco_e, forearm_l/antebraco_e, thigh_l/coxa_e, shin_l/canela_e, foot_l/pe_e...), e pela posição, e avisa quais faltaram. " +
      "idle, walk, run, crouch, swim, sit, aim e block já saem repetindo no jogo; as outras tocam uma vez (edit_animation op loop muda). O personagem anda sem sair do lugar: a resposta diz a velocidade pra usar no jogo sem o pé patinar. " +
      "Pedir de novo a mesma no mesmo personagem troca a anterior.",
    {
      target: z.string().describe("O personagem: o grupo dele, uma peça ou um osso"),
      kind: z.enum(readyKinds as unknown as [string, ...string[]]),
      name: z.string().optional().describe("Nome da animação no arquivo (padrão: o próprio tipo, ex.: walk)"),
      speed: z.number().min(0.25).max(4).default(1).describe("1 = normal, 2 = duas vezes mais rápida"),
      intensity: z.number().min(0.2).max(1.5).default(1).describe("Tamanho do movimento: 0.5 = discreto, 1.5 = exagerado"),
    },
    ({ target, kind, name, speed, intensity }) => {
      const r = addReadyAnimation({ root: skeletonFor(target).name, kind: kind as ReadyKind, name, speed, intensity });
      const gone = r.missing.length ? ` Faltaram ossos, e essa parte do corpo fica dura: ${r.missing.join(", ")}.` : "";
      const pace = r.travel ? ` No jogo, mova o personagem a ${r.travel.toFixed(2)} m/s pra o pé não patinar.` : "";
      return `Animação "${r.name}" ${r.replaced ? "trocada" : "criada"} (${readyLabels[kind as ReadyKind]}): ${r.duration}s, ${r.loop ? "repete sem parar" : "toca uma vez"}.${pace}${gone}`;
    },
  );

  define("delete_animation", "change", "Apaga uma animação (use antes de recriar com o mesmo nome).", { name: z.string() }, ({ name }) => {
    deleteAnimation(name);
    return `Animação "${name}" apagada.`;
  });

  defineAnimationTools(define, keyframe.shape);

  define("undo", "history", "Desfaz a última mudança na cena, seja sua ou da pessoa na janela.", {}, () => `Desfeito: ${undo()}\n\n${describeScene()}`);

  define("redo", "history", "Refaz a última mudança desfeita.", {}, () => `Refeito: ${redo()}\n\n${describeScene()}`);

  define("get_selection", "read", "Diz qual objeto a pessoa selecionou na janela (ou nenhum).", {}, () => {
    const sel = hooks.getSelection();
    if (sel === "*") return "Tudo selecionado: a cena inteira (use transform_objects ou duplicate_objects sem names, ou clear_scene).";
    if (sel?.includes("\n")) return `Selecionados (${sel.split("\n").length}): ${sel.split("\n").join(", ")}`;
    return sel ? `Selecionado: ${sel}` : "Nada selecionado.";
  });

  define(
    "select_object",
    "read",
    "Seleciona um objeto na janela pra mostrar à pessoa do que você está falando. name vazio desmarca; \"*\" seleciona a cena inteira.",
    { name: z.string().default(""), names: namesField.optional().describe("Pra selecionar vários de uma vez, no lugar de name") },
    ({ name, names }) => {
      if (names) {
        for (const n of names) if (!scene.getObjectByName(n)) throw new Error(`Não existe objeto chamado "${n}"`);
        hooks.setSelection([...new Set(names)].join("\n"));
        return `${plural(new Set(names).size)} na seleção da janela.`;
      }
      if (name === "*") {
        hooks.setSelection("*");
        return "Cena inteira selecionada na janela.";
      }
      if (name && !scene.getObjectByName(name)) throw new Error(`Não existe objeto chamado "${name}"`);
      hooks.setSelection(name || null);
      return name ? `"${name}" selecionado na janela.` : "Seleção limpa.";
    },
  );

  define(
    "describe_scene",
    "read",
    "Lista a hierarquia da cena com posição, rotação, tamanho real, limites e material de cada objeto. " +
      "Em cena grande, comece com levels 0 (só os grupos do topo, uma linha cada) e abra um deles com target. Com animation e time, dá os limites de cada peça naquela pose (ex.: conferir se o pé encosta no chão em y=0).",
    {
      target: z.string().optional().describe("Listar só este objeto ou grupo, com o que tem dentro"),
      levels: z.number().int().min(0).optional().describe("Quantos níveis abrir: 0 = só o topo; sem ele, tudo"),
      animation: z.string().optional(),
      time: z.number().min(0).default(0),
    },
    ({ target, levels, animation, time }) => (animation ? describePose(animation, time, target) : describeScene(target, levels)),
  );

  define(
    "export_model",
    "read",
    "Grava a cena num arquivo; o formato sai da extensão do path. " +
      ".glb: Godot e Unity (use este na dúvida). .gltf: igual, com imagens soltas. .fbx: Unity, Unreal, Maya e outros, com ossos, animações, luzes e imagens dentro. " +
      ".obj (+ .mtl e imagens): qualquer programa, só malha e material. .stl: impressora 3D, em milímetros, conferindo se a malha está fechada. .ply: malha única com cor nos pontos. .usdz: ver no iPhone. " +
      "names exporta só aqueles objetos. Um arquivo por objeto: ponha * no lugar do nome, ex.: /pasta/*.fbx.",
    {
      path: z.string().describe("Caminho do arquivo com a extensão do formato, ou /pasta/*.glb pra um arquivo por objeto do topo da cena (ou por nome em names)"),
      names: z.array(z.string()).min(1).optional().describe("Só estes objetos ou grupos, com o que têm dentro. Peça presa em osso leva o esqueleto junto"),
      at_origin: z.boolean().optional().describe("Leva o que saiu pra posição zero (padrão: sim com *, não nos outros casos)"),
      light: z.boolean().default(false).describe("Versão leve pro jogo: tira faces que ninguém vê e junta peças de mesmo material (não serve pra .stl)"),
      textures: z.enum(["png", "webp"]).optional().describe("Só .glb e .gltf: webp deixa as imagens muito menores, quase sem perda, e abre na Godot; a Unity não lê"),
      texture_size: z.number().int().min(64).max(4096).optional().describe("Lado máximo das imagens, em pixels (512 pra celular)"),
      size_mm: z.number().positive().max(100000).optional().describe("Só .stl: tamanho do maior lado em milímetros (padrão: tamanho real, 1 m = 1000 mm)"),
    },
    (a) => exportTool({ path: a.path, names: a.names, origin: a.at_origin, light: a.light, sizeMm: a.size_mm, textures: a.textures, textureSize: a.texture_size }, hooks.exportModel),
  );

  define(
    "export_glb",
    "read",
    "Exporta a cena inteira como .glb, que abre na Godot e na Unity. Com light, sai a versão leve pro jogo, com a mesma aparência: tira as faces que ninguém vê (encostadas em outra peça ou enterradas nela) e junta as peças paradas de mesmo material de cada objeto numa malha só. As peças com material inteligente de cada objeto viram uma malha com uma imagem só, bem menor. Use em objeto pronto com muitas peças. Peças presas em osso continuam se mexendo.",
    { path: z.string().describe("Caminho do arquivo .glb a gravar"), light: z.boolean().default(false).describe("Versão leve (perde os nomes das peças no arquivo; a cena no app não muda)"),
      textures: z.enum(["png", "webp"]).default("png").describe("webp deixa as imagens muito menores, quase sem perda, e abre na Godot; a Unity não lê"),
      texture_size: z.number().int().min(64).max(4096).optional().describe("Lado máximo das imagens, em pixels (512 pra celular): é o que diminui a memória de vídeo"),
    },
    async ({ path, light, textures, texture_size }) => {
      const out = await hooks.exportModel({ path, format: "glb", light, textures, textureSize: texture_size });
      return [`Exportado: ${out.files[0].path} (${out.files[0].bytes} bytes). ${checked(out)}${light ? lightNote() : ""}${sceneNote(out)}`, ...checkNotes(out)].join("\n");
    },
  );

  define(
    "check_file",
    "read",
    "Confere um modelo 3D que já está no computador, exportado daqui ou baixado, sem trazer pra cena: diz se abre, o que tem dentro (malhas, triângulos, medidas, ossos, animações com duração, expressões, colisões, imagens), o que está estragado e o que muda na Godot. " +
      "Exportar já confere sozinho; use depois de mexer no arquivo, antes de import_model, ou com photo pra ver como ficou.",
    {
      path: z.string().describe("Caminho completo do arquivo .glb, .gltf, .fbx, .obj, .stl, .ply, .usdz ou .dae"),
      photo: z.boolean().default(false).describe("Manda também fotos do que está no arquivo"),
      views: z.array(z.enum(["front", "back", "left", "right", "top", "bottom", "iso"])).min(1).max(6).default(["iso"]).describe("Vistas das fotos"),
    },
    async ({ path, photo, views }) => {
      const { text, photos } = await checkOne(hooks.work, path, photo ? views : undefined);
      return [{ type: "text", text }, ...photos.map((data) => ({ type: "image" as const, data, mimeType: "image/png" }))];
    },
  );

  define(
    "render_view",
    "read",
    "Tira fotos da cena (ou de um objeto) pra você conferir como ficou. Use depois de montar ou mudar algo. " +
      "Vistas: front (de +Z), back, left, right, top, bottom, iso (diagonal de cima). A câmera enquadra sozinha.",
    {
      views: z.array(z.enum(["front", "back", "left", "right", "top", "bottom", "iso"])).min(1).max(6).default(["iso", "front"]),
      target: z.string().optional().describe("Fotografar só este objeto ou grupo, de perto; o resto da cena some da foto"),
      width: z.number().int().min(64).max(1024).default(512),
      height: z.number().int().min(64).max(1024).default(512),
      animation: z.string().optional().describe("Mostrar a pose desta animação"),
      time: z.number().min(0).default(0).describe("Momento da animação, em segundos"),
      bones: z.boolean().default(false).describe("Desenhar os ossos por cima"),
      lod: z.number().int().min(1).max(3).optional().describe("Mostrar a versão de longe deste nível nos objetos com set_lod"),
      collision: z.boolean().default(false).describe("Desenhar em arame as formas de colisão de set_collision"),
      checker: z.boolean().default(false).describe("Mostra um xadrez no lugar das texturas, pra ver onde a imagem estica ou muda de tamanho"),
      around: z.boolean().default(false).describe("Com target: chega perto dele, mas deixa o resto da cena na foto"),
      grid: z.boolean().default(true).describe("false tira a grade do chão, que cobre o que fica abaixo de y = 0 (água, barranco)"),
    },
    async ({ views, target, width, height, animation, time, bones, lod, collision, checker, around, grid }) => {
      if (animation && !animations.has(animation)) throw new Error(`Não existe animação chamada "${animation}"`);
      const pngs = await hooks.render({ views, target, width, height, animation, time, bones, lod, collision, checker, around, grid });
      const pose = animation ? ` (animação ${animation} em ${time}s)` : "";
      return [
        { type: "text", text: `Vistas: ${views.join(", ")}${pose}` },
        ...pngs.map((data) => ({ type: "image" as const, data, mimeType: "image/png" })),
      ];
    },
  );

  registerOptimize(define);
  registerPerson(define);
  registerFit(define);
  textureTools(define, hooks);

  return { server, invoke };
}
