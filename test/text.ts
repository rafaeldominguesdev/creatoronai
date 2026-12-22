// Texto 3D: todo sinal da fonte vira sólido fechado; acento, quebra de linha, edição depois, gravar numa placa e exportar.
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as THREE from "three";
import { buildText, type TextSpec } from "../src/text3d.js";
import regular from "../src/fonts/letras.json" with { type: "json" };
import { connect, solid, validate } from "./helpers.js";

const spec = (s: Partial<TextSpec>): TextSpec => ({ type: "text", text: "a", size: 0.3, depth: 0.06, bevel: 0, weight: "bold", align: "center", spacing: 0, detail: 3, ...s });
const build = (s: Partial<TextSpec>) => new THREE.Mesh(buildText(spec(s)));
const box = (m: THREE.Mesh) => new THREE.Box3().setFromObject(m);

const wrong: string[] = [];
for (const c of Object.keys(regular.glyphs)) {
  if (!c.trim()) continue;
  for (const weight of ["regular", "bold"] as const)
    for (const bevel of [0, 0.008]) {
      const m = solid(build({ text: c, weight, bevel }));
      if (!m.closed || m.volume <= 0) wrong.push(`${c} ${weight} ${bevel}`);
    }
}
assert.deepEqual(wrong, [], "todo sinal é sólido fechado com as faces pra fora");
const o = box(build({ text: "H" }));
assert.ok(Math.abs(o.max.y - 0.3) < 1e-3 && Math.abs(o.min.y) < 1e-3 && Math.abs(o.max.z - 0.03) < 1e-6, "H tem a altura e a espessura pedidas");
const chamfered = box(build({ text: "H", bevel: 0.01 }));
assert.ok(Math.abs(chamfered.max.y - 0.3) < 1e-3 && Math.abs(chamfered.max.z - 0.03) < 1e-6, "o chanfro não muda o tamanho");
const [left, right] = [box(build({ text: "ABC", align: "left" })), box(build({ text: "ABC", align: "right" }))];
assert.ok(left.min.x > -0.01 && right.max.x < 0.01, "alinhamento");

const { client, must, mustFail, shoot } = await connect();
await must("add_shape", { name: "placa", shape: { type: "box", width: 3, height: 1.5, depth: 0.12 }, color: "#6d4c31", position: [0, 0.75, 0] });
await must("add_shape", { name: "nome", shape: { type: "text", text: "Pão & Maçã\nCafé às 7h", size: 0.28, depth: 0.08, bevel: 0.008 }, color: "#f0c35a", metalness: 0.7, roughness: 0.35, position: [0, 0.48, 0.09] });
await must("add_shape", { name: "fino", shape: { type: "text", text: "ÇÃÕÉÊÍÓÚ çãõéêíóú ªº §", weight: "regular", size: 0.16, depth: 0.03 }, color: "#d8dbe0", position: [0, 0.05, 0.7] });
await mustFail("add_shape", { shape: { type: "text", text: "oi 😀" } }, "Sem desenho pra: 😀");
await mustFail("update_shape", { name: "nome", changes: { bevel: 0.2 } }, "Chanfro");
await mustFail("update_shape", { name: "nome", changes: { text: " " } }, "Escreva");
assert.match(await must("describe_scene", { target: "nome" }), /escrito "Pão & Maçã\\nCafé às 7h"/);
await shoot("texto", { views: ["iso", "front"], width: 1024, height: 700 });

// Editável depois de salvar e abrir; gravado na placa com combine.
const file = join(tmpdir(), `texto-${process.pid}.creator`);
await must("save_project", { path: file });
await must("clear_scene");
await must("open_project", { path: file });
await must("update_shape", { name: "nome", changes: { text: "Avião", align: "left" } });
assert.match(await must("describe_scene", { target: "nome" }), /"Avião"/);
await must("undo");
assert.match(await must("describe_scene", { target: "nome" }), /Pão/);
await must("duplicate_object", { name: "nome", newName: "nome2", position: [0, 0.48, -0.09] });
await must("update_shape", { name: "nome2", changes: { text: "Fundo" } });
await must("update_object", { name: "nome", position: [0, 0.48, 0.05] });
await must("combine", { name: "placa", with: "nome", op: "subtract" });
await shoot("texto-gravado", { views: ["front"], width: 1024, height: 700 });
await must("export_glb", { path: resolve("out/texto.glb") });
const { numWarnings } = await validate(resolve("out/texto.glb"));
console.log(`avisos no validador: ${numWarnings}`);
console.log("ok: texto 3D");
await client.close();
