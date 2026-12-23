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
    "Onde estão no mundo as mãos (palma), os pés (sola) e a cabeça de um personagem, até onde alcançam e que ossos usam. Use antes de pose_ik. Com animation e time, naquela pose.",
    { target: z.string().describe("O personagem: grupo, peça ou osso"), animation: z.string().optional(), time: z.number().min(0).default(0) },
    ({ target, animation, time }) => describeRig(target, animation, time),
  );

  define(
    "pose_ik",
    "change",
    "Leva a mão, o pé, a cabeça ou a ponta de uma corrente de ossos até um lugar do mundo num instante da animação, dobrando braço e perna sozinho e gravando os quadros-chave " +
      "(segurar o cabo da porta, pisar num degrau, olhar pro inimigo). Animação que não existe é criada a partir do repouso; numa pronta, o resto do movimento continua. " +
      "As metas são resolvidas em ordem. Avisa se o alvo está longe demais. Confira com render_view (animation e time).",
    {
      target: z.string().optional().describe("O personagem. Dispensável se as metas usam bone"),
      animation: z.string().describe("Nova ou existente"),
      time: z.number().min(0).default(0).describe("Segundos"),
      until: z.number().min(0).optional().describe("Fica preso no alvo até aqui, mesmo com o corpo se mexendo"),
      blend: z.number().min(0).max(5).default(0.25).describe("Segundos de entrada e saída"),
      duration: z.number().positive().optional().describe("Se for criada agora (padrão 1s)"),
      goals: z
        .array(
          z.object({
            limb: z.enum(limbNames).optional().describe("left é a esquerda dele (+X se ele olha pra +Z). head = olhar pro alvo. body = o quadril vai pro ponto (agachar, pular); mande junto os pés com o lugar onde estão, e eles ficam no chão"),
            bone: z.string().optional().describe("No lugar de limb: o osso da ponta (cauda, antena)"),
            chain: z.number().int().min(2).max(60).optional().describe("Com bone: quantos ossos dobram (padrão 3)"),
            at: z.union([vec3, z.string()]).describe("Ponto do mundo, ou nome de um objeto (o meio dele)"),
            bend_to: vec3.optional().describe("Ponto do mundo pra onde o cotovelo ou o joelho aponta"),
            turn: vec3.optional().describe("Giro da mão ou do pé em graus, visto do personagem ([0,0,0] = como no repouso). Sem ele, a mão acompanha o antebraço e o pé mantém o giro"),
            joint: z.boolean().optional().describe("Quem encosta é o punho ou o tornozelo, não a palma ou a sola"),
            look: z.boolean().optional().describe("Com bone: só vira a frente dele (+Z) pro alvo (canhão, olho)"),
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
    "Lê uma animação: duração, instantes com quadro-chave e o que se mexe. Com bones, cada quadro desses ossos ou peças.",
    { name: z.string(), bones: z.array(z.string()).max(100).optional(), from: z.number().min(0).default(0), until: z.number().optional() },
    ({ name, bones, from, until }) => describeAnimation(name, bones, from, until),
  );

  define(
    "edit_animation",
    "change",
    "Edita uma animação que já existe. op diz o quê:\n" +
      "set_key: grava keys em time; sem keys, grava a pose que a animação já tem ali. Num nome novo, cria a animação (com target e sem keys, começa do repouso).\n" +
      "delete_keys, move_keys, copy_keys: apaga, move ou copia os quadros de time (até until) pra to.\n" +
      "set_curve: curve nos quadros de time a until, ou em todos (step = degrau, sem passagem).\n" +
      "duration: muda a duração; stretch false corta em vez de esticar.\n" +
      "loop: loop true repete e emenda o fim no começo em blend segundos (a Godot já importa repetindo); false toca uma vez.\n" +
      "rename, duplicate: newName. reverse: de trás pra frente.\n" +
      "thin: tira os quadros a mais, com curva suave; faça antes de editar as prontas (walk, run...).\n" +
      "mirror: troca esquerda e direita (com newName, vira outra animação).\n" +
      "join: esta e depois a with, com blend segundos de passagem.\n" +
      "mix: esta e a with ao mesmo tempo (weight 0.5 = meio-termo); com bones, a with vale só nesses ossos e no que está dentro (atacar com os braços enquanto anda). join e mix criam outra animação, newName.",
    {
      name: z.string(),
      op: z.enum(ops),
      time: z.number().min(0).optional(),
      until: z.number().min(0).optional(),
      to: z.number().min(0).optional(),
      bones: z.array(z.string()).min(1).max(200).optional().describe("Só nestes ossos ou peças (padrão: todos)"),
      keys: z.array(z.object({ bone: z.string().describe("Osso ou peça; com shapes, também o personagem"), rotation: keyframe.rotation, position: keyframe.position, scale: keyframe.scale, shapes: keyframe.shapes }) as unknown as z.ZodType<import("./animedit.js").KeyInput>).max(200).optional(),
      target: z.string().optional().describe("Em set_key que cria: o personagem"),
      curve: z.enum(["smooth", "linear", "step"]).optional(),
      duration: z.number().positive().max(600).optional(),
      stretch: z.boolean().default(true),
      loop: z.boolean().optional(),
      newName: z.string().min(1).optional(),
      with: z.string().optional().describe("A outra animação"),
      weight: z.number().min(0).max(1).default(0.5),
      blend: z.number().min(0).max(5).default(0.2),
      tolerance: z.number().min(0.1).max(30).default(2).describe("thin: diferença aceita, em graus"),
    },
    (args) => editAnimation(args),
  );

  define(
    "shape_key",
    "change",
    "Formas alternativas de uma malha, de 0 a 1 (morph targets): sorriso, olho fechado, porta amassada. Saem no .glb e dá pra animar. " +
      "A Pessoa da biblioteca já vem com piscar, sorrir, triste, bravo, surpreso e boca_aberta.\n" +
      "add: cria a forma key com moves (puxões no mundo, como deform_mesh) ou from (cópia da peça com os pontos já mexidos; drop apaga a cópia).\n" +
      "set: valor da forma no modelo parado.\n" +
      "name pode ser o personagem inteiro. Pra animar: edit_animation op set_key com keys [{bone: personagem, shapes: {sorrir: 1}}].",
    {
      name: z.string().describe("Peça ou grupo"),
      op: z.enum(["add", "set", "rename", "delete"]).default("set"),
      key: z.string().describe("A forma"),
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
