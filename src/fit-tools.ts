// Ferramentas de encaixe: check_fit confere e allow_fit marca o que é de propósito.
import { z, type ZodRawShape } from "zod";
import { allowFit, checkFit, type FitCase, type FitReport } from "./fit-scene.js";

type Define = <S extends ZodRawShape>(name: string, kind: "read" | "change", description: string, input: S, run: (args: z.infer<z.ZodObject<S>>) => string | Promise<string>) => void;

const cm = (n: number) => `${Number(n.toFixed(n < 10 ? 1 : 0))} cm`;
const list = (v: number[]) => `[${v.join(", ")}]`;

export function caseText(c: FitCase): string {
  const at = ` em ${list(c.at)}`;
  const when = c.time === undefined ? "" : ` aos ${Number(c.time.toFixed(2))}s`;
  const parts = c.parts ? ` (${c.parts.join(" x ")}${c.more ? ` e mais ${c.more}` : ""})` : c.more ? ` (e mais ${c.more})` : "";
  const move = c.move && c.move.some(Boolean) ? `: move ${c.body ? "" : `${c.a} `}${list(c.move)}` : "";
  if (c.kind === "cross") return `${c.a} entra ${cm(c.cm)} em ${c.b}${parts}${at}${when}${c.body && move ? `: afaste ${c.a} ${list(c.move!)}` : move}`;
  if (c.kind === "ground") return `${c.a} afunda ${cm(c.cm)} no chão${when}${move}`;
  if (c.kind === "air") return `${c.a}${parts} solta no ar, a ${cm(c.cm)} de ${c.b}${at}${move}`;
  if (c.kind === "twin") return `${c.a} e ${c.b} são iguais no mesmo lugar: apague uma`;
  return `${c.a} e ${c.b} têm faces no mesmo plano (vão piscar)${at}${move}`;
}

export function fitText(r: FitReport, limit: number): string {
  const inside = r.inside.length ? ` Peças dentro do mesmo grupo não foram comparadas entre si; pra isso, target com o grupo (${r.inside.slice(0, 4).join(", ")}${r.inside.length > 4 ? "..." : ""}).` : "";
  const scope = `${r.pieces} ${r.pieces === 1 ? "peça" : "peças"}${r.frames ? `, ${r.frames} ${r.frames === 1 ? "instante" : "instantes"}` : ""}`;
  if (!r.cases.length) return `Nada fora do lugar (${scope}).${inside}`;
  const shown = r.cases.slice(0, limit);
  const lines = shown.map((c, i) => `${i + 1}. ${caseText(c)}`);
  if (r.cases.length > limit) lines.push(`e mais ${r.cases.length - limit}`);
  const how = shown.some((c) => c.body) ? "Em pose, corrija com pose_ik ou edit_animation; o resto, com transform_objects (move em metros)." : "Corrija com transform_objects (move em metros).";
  return `${r.cases.length} ${r.cases.length === 1 ? "caso" : "casos"} (${scope}):\n${lines.join("\n")}\n${how} De propósito? allow_fit.${inside}`;
}

export function registerFit(define: Define) {
  define(
    "check_fit",
    "read",
    "Acha o que a foto esconde: peças que se atravessam, soltas no ar, afundadas no chão e faces no mesmo plano (piscam no jogo), com medida e o move que conserta. Compara objetos diferentes; com target num grupo, as peças dele entre si. Com animation, confere a pose.",
    {
      target: z.string().optional().describe("Grupo (peças dele entre si), peça ou personagem; sem ele, a cena"),
      animation: z.string().optional().describe("Confere a animação inteira"),
      time: z.number().min(0).optional().describe("Só este segundo da animação"),
      limit: z.number().int().min(1).max(100).default(12),
      json: z.boolean().default(false).describe("Resposta em JSON (é a que a janela usa)"),
    },
    async ({ target, animation, time, limit, json }) => {
      const r = await checkFit({ target, animation, time });
      return json ? JSON.stringify({ ...r, cases: r.cases.slice(0, limit).map((c) => ({ ...c, text: caseText(c) })), total: r.cases.length }) : fitText(r, limit);
    },
  );

  define(
    "allow_fit",
    "change",
    "Marca como de propósito uma dupla que check_fit apontou (peças ou grupos); some dos avisos e vale também pras cópias.",
    {
      a: z.string(),
      b: z.string().optional().describe("Sem ele: a pode ficar solta no ar ou enterrada"),
      allow: z.boolean().default(true).describe("false tira a marca"),
    },
    ({ a, b, allow }) => {
      allowFit(a, b, allow);
      return `${allow ? "De propósito" : "Volta a avisar"}: ${a}${b ? ` x ${b}` : ""}.`;
    },
  );
}
