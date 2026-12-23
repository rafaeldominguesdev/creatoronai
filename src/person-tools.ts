import { z, type ZodRawShape } from "zod";
import { detailLabels, personDetails } from "./person-detail.js";
import { setPersonDetail } from "./person-swap.js";

type Define = <S extends ZodRawShape>(name: string, kind: "read" | "change", description: string, input: S, run: (args: z.infer<z.ZodObject<S>>) => string | Promise<string>) => void;

export function registerPerson(define: Define) {
  define(
    "set_person_detail",
    "change",
    "Troca quantos triângulos tem uma pessoa da biblioteca (add_prefab kind person) que já está na cena: mobile (uns 3,5 mil), normal (uns 8 mil) ou high (uns 16 mil). " +
      "Lugar, cores, ossos, animações e expressões ficam iguais. Use em vez de simplify_mesh, que não conhece o rosto. Peça que você editou à mão fica como está.",
    { name: z.string().describe("O grupo da pessoa, ou uma peça dela"), detail: z.enum(personDetails) },
    ({ name, detail }) => {
      const r = setPersonDetail(name, detail);
      const n = (v: number) => Math.round(v).toLocaleString("pt-BR");
      if (r.from === detail) return `"${r.name}" já está no detalhe ${detail} (${detailLabels[detail]}), com ${n(r.before)} triângulos.`;
      const kept = r.kept.length ? ` Ficaram como estavam, porque foram editadas: ${r.kept.join(", ")}.` : "";
      return `"${r.name}" no detalhe ${detail} (${detailLabels[detail]}): de ${n(r.before)} pra ${n(r.after)} triângulos.${kept}`;
    },
  );
}
