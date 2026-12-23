import * as THREE from "three";
import { z, type ZodRawShape } from "zod";
import { buildCollider, collisionLabels, collisionShapes, MESH_TRIANGLES, type CollisionSpec } from "./collision.js";
import { distances, levelsOf, MAX_LEVELS, radiusOf, triCount, type LodSpec } from "./lod.js";
import { compile, find } from "./scene.js";
import { asShown } from "./modifiers.js";
import { simplifyReady } from "./simplify.js";
import { weigh, weightText } from "./weight.js";

type Define = <S extends ZodRawShape>(name: string, kind: "read" | "change", description: string, input: S, run: (args: z.infer<z.ZodObject<S>>) => string | Promise<string>) => void;

const pt = (n: number) => Math.round(n).toLocaleString("pt-BR");

function setData(o: THREE.Object3D, key: string, value: unknown) {
  // Objeto novo: o histórico de desfazer guarda o antigo.
  const { [key]: _old, ...rest } = o.userData;
  o.userData = value === undefined ? rest : { ...rest, [key]: value };
}

function inBone(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p instanceof THREE.Bone) return true;
  return false;
}

export function registerOptimize(define: Define) {
  define(
    "check_weight",
    "read",
    "Diz se a cena ou um objeto está leve pro jogo: nota de 0 a 10 pra celular e PC, o que mais pesa e os consertos por ordem de ganho, com a ferramenta e os argumentos prontos. Use antes de exportar.",
    {
      target: z.string().optional().describe("Padrão: a cena inteira"),
      device: z.enum(["mobile", "pc"]).default("mobile").describe("Pra qual escolher os consertos"),
      json: z.boolean().default(false).describe("Usado pela janela"),
    },
    async ({ target, device, json }) => {
      await simplifyReady;
      const w = weigh(target, device);
      return json ? JSON.stringify(w) : weightText(w);
    },
  );

  define(
    "set_lod",
    "change",
    "Versões leves pra longe (LOD): cada nível é o objeto inteiro numa malha só, com a mesma aparência. " +
      "Use em objeto com muitas peças que se repete ou aparece longe (casa, árvore) ou em personagem com esqueleto (passe o grupo): de longe dobra igual, só o rosto fica parado. Não precisa pra peça única: a Godot já simplifica sozinha. " +
      "export_glb grava junto um .tscn com as distâncias ligadas: na Godot, use o .tscn. Confira com render_view lod.",
    {
      name: z.string().describe("Objeto ou grupo"),
      levels: z.number().int().min(0).max(MAX_LEVELS).default(2).describe("Quantas versões; 0 tira"),
      distance: z.number().positive().optional().describe("Metros até a primeira troca (padrão: pelo tamanho do objeto)"),
      hide_at: z.number().positive().optional().describe("Metros em que o objeto some (grama, pedrinha)"),
    },
    async ({ name, levels, distance, hide_at }) => {
      const o = find(name);
      if (!levels) {
        setData(o, "lod", undefined);
        return `Versões de longe tiradas de "${name}".`;
      }
      if (inBone(o)) throw new Error(`"${name}" está dentro de um osso. Num personagem, passe o grupo dele inteiro.`);
      o.traverse((c) => {
        const bone = (c.userData.bone ?? c.userData.skin?.root) as string | undefined;
        if (bone && !o.getObjectByName(bone)) throw new Error(`"${c.name}" segue um esqueleto que está fora de "${name}". Passe o grupo do personagem inteiro, com os ossos dentro.`);
      });
      const spec: LodSpec = { levels, ...(distance ? { distance } : {}), ...(hide_at ? { hide: hide_at } : {}) };
      const ready = compile().getObjectByName(name)!;
      const radius = radiusOf(ready);
      if (!radius) throw new Error(`"${name}" não tem peças com malha.`);
      const at = distances(spec, radius);
      if (hide_at && hide_at <= at[at.length - 1]) throw new Error(`hide_at (${hide_at} m) precisa ser maior que a última troca (${at[at.length - 1]} m). Aumente hide_at, diminua distance ou use menos levels.`);
      for (let p = o.parent; p; p = p.parent) if (p.userData.lod) throw new Error(`"${p.name}", que contém "${name}", já tem versões de longe e vale pelos de dentro. Tire de lá antes (levels 0).`);
      await simplifyReady;
      setData(o, "lod", spec);
      let [tris, draws] = [0, 0];
      ready.traverse((m) => {
        if (!(m instanceof THREE.Mesh)) return;
        tris += triCount(m);
        draws += [m.material].flat().length;
      });
      const found = levelsOf(ready, spec);
      const lines = [...new Set(found.map((l) => l.level))].sort().map((level) => {
        const all = found.filter((l) => l.level === level);
        return `nível ${level} a partir de ${all[0].begin} m: ${pt(all.reduce((n, l) => n + triCount(l.mesh), 0))} triângulos, ${all.reduce((n, l) => n + [l.mesh.material].flat().length, 0)} desenho(s)`;
      });
      if (!lines.length) throw new Error(`"${name}" já é leve: a versão de longe não aliviaria nada. Não precisa de set_lod.`);
      return `"${name}" com versões de longe. De perto: ${pt(tris)} triângulos, ${draws} desenho(s); ${lines.join("; ")}${hide_at ? `; some a ${hide_at} m` : ""}.`;
    },
  );

  define(
    "set_collision",
    "change",
    "Forma de colisão pro jogo: na Godot, o .glb já chega com o corpo e a forma prontos. Uma forma envolve o objeto e tudo que está dentro. " +
      "auto escolhe a mais leve que serve; convex é uma casca sem vãos; " +
      `mesh segue a forma, com os vãos (casa em que se entra, arco, terreno), e só serve pra coisa parada; ignore tira a peça da colisão do grupo (folha, grama); none apaga. ` +
      "Não aparece nas fotos: confira com render_view collision true.",
    {
      names: z.array(z.string()).min(1).describe("Objetos ou grupos"),
      shape: z.enum([...collisionShapes, "ignore", "none"]).default("auto"),
      each: z.boolean().default(false).describe("Uma forma por peça, em vez de uma só pro grupo"),
      triangles: z.number().int().min(4).max(50000).optional().describe(`Só em mesh: limite (padrão ${MESH_TRIANGLES})`),
    },
    async ({ names, shape, each, triangles }) => {
      await simplifyReady;
      const targets: THREE.Object3D[] = [];
      for (const n of names) {
        const o = find(n);
        if (!each) targets.push(o);
        else {
          setData(o, "collision", undefined);
          o.traverse((c) => c instanceof THREE.Mesh && targets.push(c));
        }
      }
      if (!targets.length) throw new Error("Não há peças dentro do que você escolheu");
      if (shape === "none") {
        for (const n of names) find(n).traverse((o) => o.userData.collision && setData(o, "collision", undefined));
        return `Colisão tirada de ${names.join(", ")}.`;
      }
      const spec: CollisionSpec = { shape, ...(triangles && shape === "mesh" ? { triangles } : {}) };
      const lines: string[] = [];
      for (const o of targets) {
        setData(o, "collision", spec);
        if (shape === "ignore") continue;
        const c = asShown(o, () => buildCollider(o));
        if (!c) throw new Error(`"${o.name}" não tem malha pra fazer a colisão`);
        lines.push(`${o.name}: ${collisionLabels[c.shape]}, ${pt(c.triangles)} triângulos`);
      }
      if (shape === "ignore") return `Fora da colisão do grupo: ${targets.map((o) => o.name).join(", ")}.`;
      return `Colisão pronta. ${lines.slice(0, 20).join("; ")}${lines.length > 20 ? ` e mais ${lines.length - 20}` : ""}.`;
    },
  );
}
