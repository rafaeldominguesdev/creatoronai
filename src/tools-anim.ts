// Ferramentas de animação: alvo pra mão e pé, edição de quadros-chave e expressões.
import { z, type ZodRawShape } from "zod";
import { describeAnimation, editAnimation, summary } from "./animedit.js";
import { describeRig, limbNames, poseIk, type Goal } from "./reach.js";
import { addShapeKey, deleteShapeKey, renameShapeKey, setShapeValue } from "./shapekeys.js";

type Define = <S extends ZodRawShape>(name: string, kind: "read" | "change", description: string, input: S, run: (args: z.infer<z.ZodObject<S>>) => string | Promise<string>) => void;

const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const ops = ["set_key", "delete_keys", "move_keys", "copy_keys", "set_curve", "duration", "loop", "rename", "duplicate", "reverse", "thin", "mirror", "join", "mix"] as const;

export function defineAnimationTools(define: Define, keyframe: ZodRawShape) {
  define(
    "get_rig",
    "read",
    "Diz onde estão as mãos (palma), os pés (sola) e a cabeça de um personagem, no mundo, até onde cada um alcança e que ossos usa. Use antes de pose_ik. Com animation e time, mostra a pose naquele instante.",
    { target: z.string().describe("O personagem: o grupo dele, uma peça ou um osso"), animation: z.string().optional(), time: z.number().min(0).default(0) },
    ({ target, animation, time }) => describeRig(target, animation, time),
  );

  define(
    "pose_ik",
    "change",
    "Leva a mão, o pé, a cabeça ou a ponta de uma corrente de ossos até um lugar do mundo num instante da animação: o braço e a perna dobram sozinhos e os giros ficam gravados como quadros-chave. " +
      "Ex.: segurar o cabo de uma porta, pisar num degrau, pôr as duas mãos na espada, olhar pro inimigo. Se a animação não existe, ela é criada a partir do repouso. " +
      "Numa animação pronta (walk, idle), o resto do movimento continua e a mudança entra e sai em blend segundos. Com until, o membro fica preso no alvo de time até until, mesmo com o corpo se mexendo. " +
      "Várias metas de uma vez são resolvidas em ordem. A resposta avisa se o alvo está longe demais. Confira com render_view (animation e time).",
    {
      target: z.string().optional().describe("O personagem (grupo, peça ou osso). Dispensável se as metas usam bone"),
      animation: z.string().describe("Animação que recebe os quadros, nova ou existente"),
      time: z.number().min(0).default(0).describe("Instante, em segundos"),
      until: z.number().min(0).optional().describe("Fica preso no alvo até este instante"),
      blend: z.number().min(0).max(5).default(0.25).describe("Segundos de entrada e saída numa animação pronta"),
      duration: z.number().positive().optional().describe("Duração, se a animação for criada agora (padrão 1s)"),
      goals: z
        .array(
          z.object({
            limb: z.enum(limbNames).optional().describe("Membro do personagem. left é a esquerda dele (lado +X se ele olha pra +Z). head = olhar pro alvo. body = o corpo todo: o quadril vai pro ponto (agachar, inclinar, pular); mande na mesma chamada os pés com o lugar onde estão, e eles ficam no chão"),
            bone: z.string().optional().describe("No lugar de limb: o osso da ponta (cauda, tentáculo, antena)"),
            chain: z.number().int().min(2).max(60).optional().describe("Com bone: quantos ossos dobram, contando o da ponta (padrão 3)"),
            at: z.union([vec3, z.string()]).describe("Ponto do mundo [x,y,z] em metros, ou o nome de um objeto (vale o meio dele)"),
            bend_to: vec3.optional().describe("Ponto do mundo pra onde o cotovelo ou o joelho aponta (sem ele, a dobra natural)"),
            turn: vec3.optional().describe("Giro da mão ou do pé em graus, em relação ao repouso, visto do personagem ([0,0,0] = como no repouso). Sem ele, a mão acompanha o antebraço e o pé mantém o giro que tinha"),
            joint: z.boolean().optional().describe("true = quem encosta é o punho ou o tornozelo, não a palma ou a sola"),
            look: z.boolean().optional().describe("Com bone: em vez de levar o osso, só vira a frente dele (+Z) pro alvo (canhão, olho)"),
          }),
        )
        .min(1)
        .max(12),
    },
    (args) => {
      for (const g of args.goals) if (Boolean(g.limb) === Boolean(g.bone)) throw new Error("Cada meta usa limb ou bone (um dos dois)");
      const r = poseIk({ ...args, goals: args.goals as Goal[] });
      const notes = r.notes.length ? ` Atenção: ${r.notes.join(". ")}.` : "";
      return `Animação "${r.clip.name}" ${r.created ? "criada" : "ajustada"} em ${args.time}s${args.until ? ` até ${args.until}s` : ""}: ${r.bones.join(", ")}.${notes}\n${summary(r.clip)}`;
    },
  );

  define(
    "get_animation",
    "read",
    "Lê uma animação: duração, se repete, instantes com quadro-chave e o que se mexe. Com bones, dá cada quadro desses ossos ou peças (giro em graus, posição em metros, forma de 0 a 1) e a curva.",
    { name: z.string(), bones: z.array(z.string()).max(100).optional(), from: z.number().min(0).default(0), until: z.number().optional() },
    ({ name, bones, from, until }) => describeAnimation(name, bones, from, until),
  );

  define(
    "edit_animation",
    "change",
    "Edita uma animação que já existe. op diz o quê:\n" +
      "set_key: grava quadros em time (keys, com rotation, position, scale ou shapes); sem keys, grava a pose que a animação já tem ali. Num nome novo, cria a animação (com target e sem keys, começa da pose de repouso).\n" +
      "delete_keys, move_keys, copy_keys: apaga, move ou copia os quadros de time (até until) pra to.\n" +
      "set_curve: curve smooth (suave), linear (reta) ou step (degrau, sem passagem), nos quadros de time a until, ou em todos.\n" +
      "duration: muda a duração; stretch false corta em vez de esticar.\n" +
      "loop: loop true repete sem parar e emenda o fim no começo em blend segundos (a Godot já importa repetindo); false toca uma vez.\n" +
      "rename, duplicate: newName. reverse: de trás pra frente.\n" +
      "thin: tira os quadros a mais de uma animação pronta e deixa os que importam, com curva suave; faça antes de editar walk, run e as outras.\n" +
      "mirror: troca esquerda e direita (com newName, vira outra animação).\n" +
      "join: esta e depois a with, com blend segundos de passagem.\n" +
      "mix: esta e a with ao mesmo tempo, weight 0 a 1 (0.5 = meio-termo); com bones, a with vale só nesses ossos e no que está dentro (ex.: atacar com os braços enquanto anda). join e mix criam outra animação, newName.",
    {
      name: z.string(),
      op: z.enum(ops),
      time: z.number().min(0).optional(),
      until: z.number().min(0).optional(),
      to: z.number().min(0).optional(),
      bones: z.array(z.string()).min(1).max(200).optional().describe("Só nestes ossos ou peças (padrão: todos)"),
      keys: z.array(z.object({ bone: z.string().describe("Osso, peça ou, pra shapes, o personagem"), rotation: keyframe.rotation, position: keyframe.position, scale: keyframe.scale, shapes: keyframe.shapes }) as unknown as z.ZodType<import("./animedit.js").KeyInput>).max(200).optional(),
      target: z.string().optional().describe("Só pra criar com set_key: o personagem"),
      curve: z.enum(["smooth", "linear", "step"]).optional(),
      duration: z.number().positive().max(600).optional(),
      stretch: z.boolean().default(true),
      loop: z.boolean().optional(),
      newName: z.string().min(1).optional(),
      with: z.string().optional().describe("A outra animação, em join e mix"),
      weight: z.number().min(0).max(1).default(0.5),
      blend: z.number().min(0).max(5).default(0.2),
      tolerance: z.number().min(0.1).max(30).default(2).describe("Em thin: diferença aceita, em graus"),
    },
    (args) => editAnimation(args),
  );

  define(
    "shape_key",
    "change",
    "Formas alternativas de uma malha, de 0 a 1 (morph targets): sorriso, olho fechado, músculo inchado, porta amassada. Saem no .glb e dá pra animar. " +
      "A Pessoa da biblioteca já vem com piscar, sorrir, triste, bravo, surpreso e boca_aberta.\n" +
      "op add: cria a forma key, com moves (puxões suaves no espaço do mundo, como deform_mesh) ou from (uma cópia da peça com os pontos já mexidos; drop apaga a cópia).\n" +
      "op set: valor da forma no modelo parado. op rename, delete.\n" +
      "name pode ser o personagem inteiro: vale em todas as peças que têm a forma. Pra animar: edit_animation op set_key com keys [{bone: personagem, shapes: {sorrir: 1}}].",
    {
      name: z.string().describe("Peça ou grupo"),
      op: z.enum(["add", "set", "rename", "delete"]).default("set"),
      key: z.string().describe("Nome da forma"),
      value: z.number().min(0).max(1).optional(),
      moves: z.array(z.object({ center: vec3, radius: z.number().positive(), offset: vec3 })).min(1).max(100).optional(),
      from: z.string().optional(),
      drop: z.boolean().default(false),
      newName: z.string().optional(),
    },
    (a) => {
      if (a.op === "add") return `Forma "${a.key}" criada em ${addShapeKey({ ...a, value: a.value ?? 0 }).join(", ")}. Veja com op set, value 1.`;
      if (a.op === "rename") {
        if (!a.newName) throw new Error("Diga o nome novo em newName");
        return `Forma "${a.key}" agora se chama "${a.newName}" em ${renameShapeKey(a.name, a.key, a.newName).join(", ")}.`;
      }
      if (a.op === "delete") return `Forma "${a.key}" apagada de ${deleteShapeKey(a.name, a.key).join(", ")}.`;
      if (a.value === undefined) throw new Error("Diga o valor em value (0 a 1)");
      return `Forma "${a.key}" em ${a.value}: ${setShapeValue(a.name, a.key, a.value).join(", ")}.`;
    },
  );
}
