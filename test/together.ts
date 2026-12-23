// Funções feitas em separado usadas na mesma peça.
import assert from "node:assert/strict";
import { connect, validate } from "./helpers.js";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { png } from "./png.js";

const app = await connect();
const { client, must } = app;
const clip = async (part: string) => new RegExp(`[\\w.|-]*${part}[\\w.|-]*`).exec(await must("describe_scene", { levels: 99 }))![0];

// Peça com modificador: colisão, versões de longe e raio-x olham o resultado, não a malha original.
await must("add_shape", { name: "tabua", shape: { type: "box", width: 0.2, height: 1, depth: 0.05 } });
await must("set_modifiers", { name: "tabua", modifiers: [{ type: "bevel" }, { type: "array", count: 10, offset: [0.3, 0, 0] }] });
const text = await must("describe_scene", { levels: 99 });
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
const seen = /- haste .*? de \[([^\]]+)\] a \[([^\]]+)\]/.exec(await must("describe_scene", { levels: 99 }))!;
const [low, high] = [seen[1], seen[2]].map((t) => t.split(",").map(Number));
await must("add_decal", { target: "haste", path: resolve("out/juntos.png"), at: [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, high[2]], size: 0.2, name: "selo" });
assert.match(await must("describe_scene", { levels: 99 }), /selo/);
assert.match(await must("bake_detail", { from: "haste", triangles: 100, size: 256, name: "haste_leve" }), /haste_leve/);
await app.mustFail("bake_detail", { from: "haste_leve", to: "haste", size: 256 }, "tem modificadores");
await app.shoot("juntos", { views: ["iso", "front"], width: 700, height: 600 });
await must("export_glb", { path: "out/juntos-imagem.glb" });
await validate("out/juntos-imagem.glb");

// Expressão convive com modificador, versão de longe, colisão, peça igual e versão leve.
await must("new_project");
const ball = (name: string, x: number) => must("add_shape", { name, shape: { type: "sphere", radius: 0.5, segments: 48 }, position: [x, 1, 0] });
await ball("viva", 0);
await ball("igual", 2);
await must("shape_key", { name: "viva", op: "add", key: "incha", value: 0, moves: [{ center: [0.5, 1, 0], radius: 0.4, offset: [0.4, 0, 0] }] });
await must("group_objects", { newName: "par", names: ["viva", "igual"] });
await must("set_lod", { name: "par", levels: 2 });
await must("set_collision", { names: ["par"] });
for (const light of [false, true]) {
  const file = resolve(`out/juntos-forma${light ? "-leve" : ""}.glb`);
  await must("export_glb", { path: file, light });
  await validate(file);
  const raw = await readFile(file);
  const doc = JSON.parse(raw.subarray(20, 20 + raw.readUInt32LE(12)).toString());
  assert.equal(doc.meshes.filter((m: any) => m.extras?.targetNames?.includes("incha")).length, 1, "a forma sai numa malha só, sem ir pra peça igual");
}
assert.match(await must("set_modifiers", { name: "viva", modifiers: [{ type: "bend", angle: 60 }] }), /expressões/);
await must("set_modifiers", { name: "viva", modifiers: [{ type: "decimate", ratio: 0.5 }] });
await must("apply_modifiers", { name: "viva" });
const width = async () => Number(/- viva .*?tamanho \[([\d.]+)/.exec(await must("describe_scene", { levels: 99 }))![1]);
const calm = await width();
await must("shape_key", { name: "viva", key: "incha", value: 1 });
assert.ok((await width()) > calm + 0.2, "a forma continua valendo na malha simplificada");

// Pessoa em .fbx volta com esqueleto e andando.
await must("new_project");
await must("add_prefab", { kind: "person", name: "ana" });
await must("export_model", { path: resolve("out/ana.fbx") });
await must("new_project");
await must("import_model", { path: resolve("out/ana.fbx"), name: "volta" });
assert.match(await must("describe_scene", { levels: 99 }), /walk/);
await app.shoot("volta-fbx", { views: ["front"], target: "volta", animation: await clip("walk"), time: 0.25, width: 500, height: 600 });

// Curva, texto, fila e escultura com o resto.
await must("new_project");
await must("add_shape", { name: "cabo", shape: { type: "curve", points: [[0, 0, 0], [1, 1, 0], [2, 0, 0]], radius: 0.05 } });
await must("add_shape", { name: "placa", shape: { type: "text", text: "Ação", size: 0.5, depth: 0.1 }, position: [0, 2, 0] });
await must("add_shape", { name: "poste", shape: { type: "box", width: 0.1, height: 0.6, depth: 0.1 }, position: [0, 0, 2] });
await must("set_modifiers", { name: "poste", modifiers: [{ type: "bevel", width: 0.02 }] });
await must("repeat_on_curve", { name: "poste", curve: "cabo", count: 5 });
await must("set_modifiers", { name: "placa", modifiers: [{ type: "bend", angle: 40 }] });
await must("unwrap_uv", { name: "placa", method: "box" });
await must("set_image", { name: "placa", path: resolve("out/juntos.png") });
await must("set_collision", { names: ["cabo", "placa"] });
await app.shoot("juntos-fina", { views: ["iso"], width: 700, height: 500 });
await must("export_glb", { path: resolve("out/juntos-fina.glb") });
await validate("out/juntos-fina.glb");
await must("export_model", { path: resolve("out/juntos-fina.stl") });
await must("add_shape", { name: "barro", shape: { type: "sphere", radius: 0.5, segments: 48 }, position: [0, 0.5, 4] });
const stroke = { name: "barro", brush: "inflate", size: 0.3, strength: 1, points: [[0.5, 0.5, 4], [0.45, 0.7, 4]] };
await must("set_modifiers", { name: "barro", modifiers: [{ type: "taper" }] });
await app.mustFail("sculpt_strokes", { strokes: [stroke] }, "tem modificadores");
await must("apply_modifiers", { name: "barro" });
await must("shape_key", { name: "barro", op: "add", key: "incha", value: 0, moves: [{ center: [0.5, 0.5, 4], radius: 0.4, offset: [0.2, 0, 0] }] });
await must("sculpt_strokes", { strokes: [stroke] });
assert.match(await must("describe_scene", { target: "barro" }), /incha/);

// Foto de perto com o resto em volta, sem grade; cápsula da pessoa não mede os braços.
await must("new_project");
await must("add_prefab", { kind: "person", name: "ana" });
await must("add_shape", { name: "agua", shape: { type: "box", width: 8, height: 0.2, depth: 8 }, position: [0, -0.3, 0], color: "#3a7bd5" });
const photo = async (args: object) => (await app.call("render_view", { views: ["iso"], width: 256, height: 256, ...args })).content[1].data as string;
const shots = await Promise.all([photo({ target: "ana_cabelo" }), photo({ target: "ana_cabelo", around: true }), photo({}), photo({ grid: false })]);
assert.equal(new Set(shots).size, 4);
await must("set_collision", { names: ["ana"], shape: "auto" });
const { buildCollider } = await import("../src/collision.js");
const { default: _, ...THREE } = (await import("three")) as any;
const body = new THREE.Group();
body.add(new THREE.Bone(), new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.7, 0.3)), new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.1, 0.1)));
body.userData.collision = { shape: "auto" };
const pill = buildCollider(body)!;
pill.geometry.computeBoundingBox();
assert.equal(pill.shape, "capsule");
assert.ok(pill.geometry.boundingBox!.max.x < 0.35 && pill.geometry.boundingBox!.max.y > 0.84, "cápsula do corpo, sem os braços");
await app.shoot("pessoa-perto", { views: ["iso"], target: "ana_cabelo", around: true, grid: false, width: 500, height: 500 });

await client.close();
console.log("ok: funções juntas na mesma peça");
