// Funções feitas em separado usadas na mesma peça.
import assert from "node:assert/strict";
import { connect, validate } from "./helpers.js";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { png } from "./png.js";

const app = await connect();
const { client, must } = app;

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

// Imagem, encaixe, adesivo e detalhe em peça com modificador.
await writeFile("out/juntos.png", png(64, 64, (u, v) => [255 * u, 255 * v, 80, 255]));
await must("new_project");
await must("add_shape", { name: "haste", shape: { type: "box", width: 0.4, height: 2, depth: 0.4 } });
await must("set_modifiers", { name: "haste", modifiers: [{ type: "bevel" }, { type: "bend", angle: 60 }] });
await must("unwrap_uv", { name: "haste", method: "auto" });
await must("set_image", { name: "haste", path: resolve("out/juntos.png") });
assert.match(await must("check_textures", { name: "haste" }), /haste/);
// Entortada, a ponta sai do lugar da malha original: o adesivo tem que achar a curva.
const seen = /- haste .*? de \[([^\]]+)\] a \[([^\]]+)\]/.exec(await must("describe_scene"))!;
const [low, high] = [seen[1], seen[2]].map((t) => t.split(",").map(Number));
await must("add_decal", { target: "haste", path: resolve("out/juntos.png"), at: [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, high[2]], size: 0.2, name: "selo" });
assert.match(await must("describe_scene"), /selo/);
assert.match(await must("bake_detail", { from: "haste", triangles: 100, size: 256, name: "haste_leve" }), /haste_leve/);
await app.mustFail("bake_detail", { from: "haste_leve", to: "haste", size: 256 }, "tem modificadores");
await app.shoot("juntos", { views: ["iso", "front"], width: 700, height: 600 });
await must("export_glb", { path: "out/juntos-imagem.glb" });
await validate("out/juntos-imagem.glb");

await client.close();
console.log("ok: funções juntas na mesma peça");
