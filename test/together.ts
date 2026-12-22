// Funções feitas em separado usadas na mesma peça.
import assert from "node:assert/strict";
import { connect, validate } from "./helpers.js";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const { client, must } = await connect();

// Peça com modificador: colisão, versões de longe e raio-x olham o resultado, não a malha original.
await must("add_shape", { name: "tabua", shape: { type: "box", width: 0.2, height: 1, depth: 0.05 } });
await must("set_modifiers", { name: "tabua", modifiers: [{ type: "bevel" }, { type: "array", count: 10, offset: [0.3, 0, 0] }] });
const text = await must("describe_scene");
const tris = Number(/- tabua .*?([\d.]+) triângulos/.exec(text)![1].replace(".", ""));
assert.ok(tris > 120, text);
const weight = JSON.parse(await must("check_weight", { json: true }));
assert.equal(weight.numbers?.triangles ?? weight.triangles, tris);
assert.match(await must("set_collision", { names: ["tabua"], shape: "box" }), /Colisão pronta/);
await must("export_glb", { path: "out/juntos.glb" });
const buf = await readFile("out/juntos.glb");
const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString());
const col = json.nodes.find((n: { name?: string }) => /col/i.test(n.name ?? ""));
assert.ok(col, "sem colisão no arquivo");
const box = json.accessors[json.meshes[col.mesh].primitives[0].attributes.POSITION];
assert.ok(box.max[0] - box.min[0] > 2.8, `colisão só da peça original: ${box.min} ${box.max}`);
await validate("out/juntos.glb");

// Colisão e versões de longe só vão nos formatos de engine, e a contagem não soma as duas.
await must("add_prefab", { kind: "house", name: "casa", position: [6, 0, 0] });
await must("set_lod", { name: "casa", levels: 2 });
const out = (f: string) => must("export_model", { path: resolve(`out/juntos.${f}`) });
const parts = (t: string) => /([\d.]+) malhas?, ([\d.]+) triângulos/.exec(t)!.slice(1).join();
const glb = await out("glb");
assert.match(glb, /Na Godot, use .*juntos\.tscn/);
assert.equal(parts(await out("fbx")), parts(glb));
assert.equal(parts(await out("obj")), parts(glb));
assert.match(await must("export_model", { path: resolve("out/juntos-leve.glb"), light: true, textures: "webp", texture_size: 256 }), /Versão leve/);
await validate("out/juntos-leve.glb");

await client.close();
console.log("ok: funções juntas na mesma peça");
