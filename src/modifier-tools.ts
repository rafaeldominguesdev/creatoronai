import * as THREE from "three";
import { z } from "zod";
import { refreshDecals } from "./decal.js";
import { MAX_MODIFIERS, modLabels, type Modifier } from "./mod-specs.js";
import { bakeModifiers, fillDefaults, hasMods, modifiersReady, modsOf, notesText, resultOf } from "./modifiers.js";
import { find, triangles } from "./scene.js";

// Ferramentas dos modificadores: uma troca a lista inteira da peça, a outra aplica.

const axis = z.enum(["x", "y", "z"]);
const on = z.boolean().optional().describe("false deixa na lista, mas desligado");
const along = axis.optional().describe("Eixo do comprimento (padrão: o lado mais longo)");
const pivot = z.number().min(0).max(1).optional().describe("Ponto que fica parado no comprimento: 0 começo, 0.5 meio, 1 fim");
const cuts = z.number().int().min(1).max(200).optional().describe("Cortes no comprimento (padrão: conforme o ângulo)");
const entry = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) => z.strictObject({ type: z.literal(type), ...shape, on });

export const modifierList = z
  .array(
    z.discriminatedUnion("type", [
      entry("mirror", { axis: axis.optional(), keep: z.enum(["+", "-"]).optional().describe("Lado que manda"), at: z.number().optional().describe("Lugar do plano no eixo, em metros (0 = origem da peça)") }),
      entry("array", { count: z.number().int().min(1).max(500).optional().describe("Total, contando a original"), offset: z.tuple([z.number(), z.number(), z.number()]).optional().describe("De uma cópia à outra, em metros (padrão: lado a lado em X)") }),
      entry("radial", {
        count: z.number().int().min(1).max(500).optional(),
        axis: axis.optional().describe("Eixo do giro: y = roda deitada, z = roda em pé de frente"),
        radius: z.number().optional().describe("Da origem da peça (o centro da roda) até cada cópia, em metros (padrão: cabe sem se atravessar)"),
        angle: z.number().min(-360).max(360).optional().describe("360 = volta inteira; menos = leque"),
      }),
      entry("bevel", { width: z.number().positive().optional().describe("Metros"), segments: z.number().int().min(1).max(12).optional().describe("1 = chanfro reto, 3 ou mais = redondo"), angle: z.number().min(1).max(179).optional().describe("Só quinas com dobra maior que isto, em graus") }),
      entry("solidify", { thickness: z.number().positive().optional().describe("Metros"), side: z.enum(["in", "out", "center"]).optional() }),
      entry("subdivide", { levels: z.number().int().min(1).max(5).optional(), smooth: z.boolean().optional().describe("false só divide, sem arredondar") }),
      entry("bend", { along, toward: axis.optional().describe("Pra que lado entorta (ângulo negativo = lado oposto)"), angle: z.number().min(-720).max(720).optional(), pivot, cuts }),
      entry("twist", { along, angle: z.number().min(-3600).max(3600).optional(), pivot, cuts }),
      entry("taper", { along, factor: z.number().min(0.01).max(10).optional().describe("Tamanho da ponta: 0.5 = metade, 2 = o dobro"), flip: z.boolean().optional().describe("true afina o começo em vez do fim") }),
      entry("decimate", { ratio: z.number().min(0.01).max(1).optional().describe("Fração dos triângulos que fica") }),
    ]),
  )
  .max(MAX_MODIFIERS);

function piece(name: string): THREE.Mesh {
  const o = find(name);
  if (!(o instanceof THREE.Mesh)) throw new Error(`"${name}" é um grupo, e modificador vai numa peça. Use o nome de uma peça de dentro dele, ou junte tudo numa só com combine (op "union")`);
  if (Array.isArray(o.material)) throw new Error(`"${name}" tem vários materiais na mesma malha, e isso não funciona com modificadores`);
  return o;
}

export async function setModifiers(name: string, asked: z.infer<typeof modifierList>): Promise<string> {
  const mesh = piece(name);
  await modifiersReady;
  if (!asked.length) {
    if (!modsOf(mesh).length) return `"${name}" já estava sem modificadores.`;
    delete mesh.userData.modifiers;
    refreshDecals(mesh);
    return `Modificadores de "${name}" tirados: voltou a malha de origem.`;
  }
  const list = fillDefaults(mesh, asked as Parameters<typeof fillDefaults>[1]);
  // Lista nova, nunca a mesma: o desfazer guarda a antiga por referência.
  mesh.userData.modifiers = list;
  const notes = hasMods(mesh) ? [...resultOf(mesh).notes] : [];
  const failed = notes.find((n) => n.failed);
  if (failed) throw new Error(`O modificador ${failed.index} (${list[failed.index - 1].type}) não funcionou: ${failed.text}.`);
  refreshDecals(mesh);
  if (mesh.userData.shapes?.length && list.some((m) => !m.off && ["bend", "twist", "taper", "mirror", "array", "radial"].includes(m.type)))
    notes.push({ index: 1, failed: false, text: "esta peça tem expressões, e elas não acompanham modificador que dobra ou copia. Aplique o modificador antes de criar as formas" });
  return `"${name}" com ${list.length} ${list.length === 1 ? "modificador" : "modificadores"}.${notes.length ? ` Atenção: ${notesText(notes, list)}.` : ""}`;
}

export async function applyAll(name: string, upTo?: number): Promise<string> {
  await modifiersReady;
  const done: string[] = [];
  let left = 0;
  find(name).traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const list = modsOf(o);
    if (!list.length) return;
    if (upTo !== undefined && upTo > list.length) throw new Error(`"${o.name}" tem ${list.length} ${list.length === 1 ? "modificador" : "modificadores"}: up_to vai de 1 a ${list.length}`);
    const used = list.slice(0, upTo).filter((m) => !m.off);
    if (!bakeModifiers(o, upTo)) {
      if (upTo !== undefined) throw new Error(`Os modificadores até o ${upTo} de "${o.name}" estão desligados: ligue algum antes de aplicar`);
      delete o.userData.modifiers;
      return void done.push(`"${o.name}" (só havia desligados, tirados)`);
    }
    left += modsOf(o).length;
    done.push(`"${o.name}" (${used.map((m: Modifier) => modLabels[m.type][0].toLowerCase()).join(", ")}; ${Math.round(triangles(o.name)).toLocaleString("pt-BR")} triângulos)`);
  });
  if (!done.length) throw new Error(`"${name}" não tem modificadores pra aplicar`);
  return `Aplicado em ${done.join(", ")}. Agora é malha de verdade${left ? `; ${left} ${left === 1 ? "modificador continua" : "modificadores continuam"} na lista` : ""}.`;
}
