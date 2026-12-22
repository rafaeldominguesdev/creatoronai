// Expressões e formas: rosto da Pessoa, formas criadas à mão, animação, projeto e exportação.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { connect, validate } from "./helpers.js";

const { client, must, mustFail, shoot } = await connect();
await must("add_prefab", { kind: "person" });
// Só a cabeça, pra foto de perto (as formas aguentam o corte da malha).
const head = resolve("out/rosto.creator");
await must("save_project", { path: head });
const data = JSON.parse(await readFile(head, "utf8"));
const find = (o: any): any => (o.name === "pessoa_pele" ? o : (o.children ?? []).map(find).find(Boolean));
const geo = data.scene.geometries.find((g: any) => g.uuid === find(data.scene.object).geometry);
const xyz = geo.data.attributes.position.array;
const ids: number[] = geo.data.index.array;
geo.data.index.array = ids.filter((_, k) => [0, 1, 2].every((c) => xyz[ids[k - (k % 3) + c] * 3 + 1] > 1.47));
await writeFile(head, JSON.stringify(data));
await must("open_project", { path: head });
for (const n of ["camisa", "calca", "sapatos", "solas"]) await must("delete_object", { name: `pessoa_${n}` });
const list = ["piscar", "sorrir", "triste", "bravo", "surpreso", "boca_aberta"];
for (const key of list) {
  await must("shape_key", { name: "pessoa", key, value: 1 });
  await shoot(`rosto-${key}`, { views: ["front"], target: "pessoa", width: 1024, height: 1024 });
  if (key === "boca_aberta" || key === "sorrir" || key === "piscar") await shoot(`rosto-${key}`, { views: ["iso"], target: "pessoa", width: 1024, height: 1024 });
  await must("shape_key", { name: "pessoa", key, value: 0 });
}
await shoot("rosto-parado", { views: ["front"], target: "pessoa", width: 1024, height: 1024 });

// De volta com a pessoa inteira: animar expressão, desfazer, salvar, abrir e exportar.
await must("new_project");
await must("add_prefab", { kind: "person" });
assert.match(await must("get_animation", { name: "idle", bones: ["pessoa_palpebra_e"] }), /piscar/, "parado, a pessoa pisca");
await must("edit_animation", { name: "alegre", op: "set_key", target: "pessoa", time: 0, keys: [{ bone: "pessoa", shapes: { sorrir: 0 } }] });
await must("edit_animation", { name: "alegre", op: "set_key", time: 1, keys: [{ bone: "pessoa", shapes: { sorrir: 1 } }, { bone: "pessoa_head", rotation: [0, 0, 8] }] });
await mustFail("shape_key", { name: "pessoa", key: "gargalhar", value: 1 }, "Tem: .*piscar");
await must("duplicate_object", { name: "pessoa", newName: "irma", position: [1, 0, 0] });
await must("shape_key", { name: "irma", key: "bravo", value: 1 });
await must("shape_key", { name: "irma", key: "bravo", op: "rename", newName: "furioso" });
await mustFail("shape_key", { name: "irma", key: "bravo", value: 1 }, "furioso");
assert.match(await must("describe_scene", { target: "pessoa_boca" }), /bravo/, "a outra pessoa não muda");

// Forma feita por puxão e forma tirada de uma cópia mexida.
await must("add_shape", { name: "bola", shape: { type: "sphere", radius: 0.3, segments: 24 }, position: [-1, 0.3, 0] });
await must("shape_key", { name: "bola", op: "add", key: "bico", moves: [{ center: [-1, 0.6, 0], radius: 0.25, offset: [0, 0.3, 0] }], value: 1 });
await must("duplicate_object", { name: "bola", newName: "bola2" });
await must("edit_mesh", { name: "bola2", op: "move", vertices: [0], offset: [0, 0.2, 0], falloff: 0.2 });
await must("shape_key", { name: "bola", op: "add", key: "ponta", from: "bola2", drop: true });
await mustFail("describe_scene", { target: "bola2" }, "bola2");
await must("edit_animation", { name: "alegre", op: "loop", loop: true });
await must("add_animation", { name: "pula", duration: 1, tracks: [{ bone: "bola", keyframes: [{ time: 0, shapes: { bico: 0 } }, { time: 0.5, shapes: { bico: 1 } }, { time: 1, shapes: { bico: 0 } }] }] });
await shoot("formas", { views: ["front"], animation: "alegre", time: 1, width: 1024, height: 1024 });

const file = resolve("out/formas.creator");
await must("save_project", { path: file });
await must("new_project");
await must("open_project", { path: file });
assert.match(await must("describe_scene", { target: "irma" }), /furioso/);
await must("export_glb", { path: resolve("out/formas.glb") });
const { json } = await validate(resolve("out/formas.glb"));
const names = json.meshes.flatMap((m: any) => m.extras?.targetNames ?? []);
for (const n of ["piscar", "sorrir", "furioso", "bico", "ponta"]) assert.ok(names.includes(n), `${n} em ${names}`);
const clip = (n: string) => json.animations.find((a: any) => a.name.replace("-loop", "") === n).channels.map((c: any) => c.target.path);
assert.ok(clip("alegre").includes("weights") && clip("alegre").includes("rotation"));
assert.ok(clip("pula").includes("weights"));
await must("delete_object", { name: "irma" });
await must("delete_object", { name: "bola" });
await must("export_glb", { path: resolve("out/rosto.glb") });
const one = await validate(resolve("out/rosto.glb"));
await client.close();
const kb = (n: string) => Math.round(statSync(resolve(n)).size / 1024);
console.log(`ok: expressões e formas (pessoa com seis expressões: ${kb("out/rosto.glb")} KB, ${one.info.totalTriangleCount} triângulos, ${one.json.meshes.length} malhas)`);
