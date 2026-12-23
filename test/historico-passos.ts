// Os passos de test/historico.ts.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import * as THREE from "three";
import { receiveScene } from "../src/changes.js";
import { onlyNew } from "../src/geomcache.js";
import { onProjectStatus, openProject, projectData, projectStatus, saveProject, writeRecovery } from "../src/project.js";
import * as sc from "../src/scene.js";
import { createToolbox } from "../src/tools.js";

const dir = process.argv[2];
const box = createToolbox({ changed() {}, activity() {} } as any);
async function call(tool: string, args: object = {}) {
  const r = await box.invoke(tool, args, "ia");
  assert.ok(!r.isError, `${tool}: ${(r.content[0] as { text: string }).text}`);
}
// A cena de origem em texto, sem a hora.
const state = () => JSON.stringify({ ...projectData(), savedAt: "" });

const plain = (v: any) => JSON.parse(JSON.stringify(v, (_k, x) => (ArrayBuffer.isView(x) ? Array.from(x as Uint8Array) : x)));

// Como a janela vê: com a cena inteira, e recebendo só as mudanças. As malhas conhecidas saem da lista dela.
let sent = new Map<string, unknown>();
let meshes = new Map<string, any>();
let bytes = 0;
async function check(label: string) {
  await sc.smartReady();
  const now = sc.snapshot() as any;
  const light = onlyNew(now, sent);
  sent = light.sent;
  const data = structuredClone(light.data);
  bytes = JSON.stringify(data).length;
  const got = receiveScene(data);
  meshes = new Map((got.geometries ?? []).map((g: any) => [g.uuid, g.known ? meshes.get(g.uuid) : g]));
  const { pictures: _a, geometries: ga = [], ...a } = now;
  const { pictures: _b, geometries: _g, ...b } = got;
  assert.deepEqual(plain(b), plain(a), `${label}: a janela tem que ter a mesma cena`);
  assert.deepEqual(plain([...meshes.values()]), plain(ga), `${label}: e as mesmas malhas`);
}

// Cada passo guarda como a cena ficou; desfazer e refazer têm que voltar exatamente pra lá.
const steps: [string, object][] = [
  ["add_group", { name: "mesa" }],
  ["add_shape", { name: "tampo", parent: "mesa", shape: { type: "box", width: 1.2, height: 0.05, depth: 0.7 }, position: [0, 0.75, 0], rotation: [0, 20, 0], color: "#8a5a33" }],
  ["add_shape", { name: "vaso", parent: "mesa", shape: { type: "sphere", radius: 0.15 }, position: [0, 0.95, 0] }],
  ["subdivide", { name: "vaso" }],
  ["deform_mesh", { name: "vaso", center: [0, 1.1, 0], radius: 0.2, offset: [0, 0.05, 0] }],
  ["set_texture", { name: "tampo", kind: "wood" }],
  ["set_smart_material", { name: "vaso", preset: "rusty_iron" }],
  ["update_object", { name: "tampo", position: [0, 0.8, 0] }],
  ["duplicate_object", { name: "mesa", newName: "mesa_2", position: [2, 0, 0] }],
  ["smooth_mesh", { name: "vaso", iterations: 1 }],
  ["add_bone", { name: "raiz", position: [0, 0, 0] }],
  ["bind_to_bone", { target: "tampo", bone: "raiz" }],
  ["add_animation", { name: "girar", duration: 1, tracks: [{ bone: "raiz", keyframes: [{ time: 0, rotation: [0, 0, 0] }, { time: 1, rotation: [0, 90, 0] }] }] }],
  ["set_modifiers", { name: "tampo", modifiers: [{ type: "bevel", width: 0.01, segments: 2 }] }],
  ["delete_object", { name: "vaso" }],
];
const at = [state()];
await check("vazia");
for (const [tool, args] of steps) {
  await call(tool, args);
  at.push(state());
  await check(tool);
}
for (let i = steps.length - 1; i >= 0; i--) {
  await call("undo");
  assert.equal(state(), at[i], `desfazer ${steps[i][0]}`);
  await check(`desfazer ${steps[i][0]}`);
}
for (let i = 1; i <= steps.length; i++) {
  await call("redo");
  assert.equal(state(), at[i], `refazer ${steps[i - 1][0]}`);
}
await check("refazer tudo");
await check("nada mudou");
assert.ok(bytes < 2000, `sem mudança não vai quase nada pra janela: ${bytes}`);

// Cópia que divide as listas com a original: mexer numa não muda a outra.
const list = (name: string) => JSON.stringify((sc.find(name) as THREE.Mesh).geometry.getAttribute("position").toJSON());
await call("undo");
await call("add_shape", { name: "bola", shape: { type: "sphere", radius: 0.3 } });
await call("subdivide", { name: "bola" });
await call("duplicate_object", { name: "bola", newName: "bola_2", position: [1, 0, 0] });
const [one, two] = ["bola", "bola_2"].map((n) => (sc.find(n) as THREE.Mesh).geometry);
assert.equal(one.getAttribute("position").array, two.getAttribute("position").array, "cópia não gasta memória de novo");
const kept = list("bola");
await call("sculpt_strokes", { strokes: [{ name: "bola_2", points: [[1, 0.3, 0]], size: 0.2, strength: 0.5 }] });
assert.equal(list("bola"), kept, "a original fica como estava");
assert.notEqual(list("bola_2"), kept);

// Em disco, em fatias, o texto é o mesmo de JSON.stringify de uma vez.
const file = join(dir, "a.creator");
const whole = JSON.parse(JSON.stringify(projectData()));
const saved = await saveProject(file);
const text = readFileSync(file, "utf8");
assert.equal(saved.bytes, statSync(file).size);
const same = JSON.parse(text);
assert.equal(text, JSON.stringify(same));
assert.equal(JSON.stringify({ ...same, savedAt: "" }), JSON.stringify({ ...whole, savedAt: "" }));

// Mudança feita no meio da gravação não vai pro arquivo e continua como não salva.
const saving = saveProject();
const { markDirty } = await import("../src/project.js");
await call("update_object", { name: "bola", position: [0, 5, 0] });
markDirty();
await saving;
assert.equal(projectStatus().dirty, true);
assert.equal(JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), savedAt: "" }), JSON.stringify({ ...whole, savedAt: "" }));

// Cópia automática que cresce: depois de cada mudança ela abre com a mesma cena.
const copy = join(dir, "r.creator");
const used = (data: any) => {
  const { geometries, ...scene } = data.scene;
  const ids = new Set<string>();
  const walk = (o: any) => (o.geometry && ids.add(o.geometry), o.children?.forEach(walk));
  walk(scene.object);
  // Malha regravada vale a última.
  const byId = new Map(geometries.map((g: any) => [g.uuid, g]));
  return { scene, geometries: [...ids].sort().map((id) => byId.get(id)), animations: data.animations, shapes: data.shapes, pictures: data.pictures };
};
async function recovery(label: string) {
  await writeRecovery(copy);
  const data = JSON.parse(readFileSync(copy, "utf8"));
  assert.deepEqual(plain(used(data)), plain(used(projectData())), label);
  assert.ok(data.pieces > 0 && data.savedAt);
}
await recovery("primeira");
for (let i = 0; i < 6; i++) {
  await call("deform_mesh", { name: "bola", center: [0, 5.3, 0], radius: 0.3, offset: [0, 0.01, 0] });
  await recovery(`edição ${i}`);
}
await call("undo");
await recovery("depois de desfazer");
await call("delete_object", { name: "bola" });
await recovery("depois de apagar");
await Promise.all([writeRecovery(copy), writeRecovery(copy)]);
await recovery("duas juntas");
const before = state();
await openProject(copy, { recovery: true });
assert.equal(JSON.stringify(JSON.parse(before).scene.object), JSON.stringify(JSON.parse(state()).scene.object), "recuperar volta a mesma cena");

// Abrir e fechar projeto e editar sem parar: a memória chega num teto e fica.
onProjectStatus(() => {});
const memory = () => {
  for (let i = 0; i < 3; i++) (globalThis as any).gc();
  const m = process.memoryUsage();
  return (m.heapUsed + m.arrayBuffers) / 1048576;
};
const cycle = async (n: number) => {
  for (let i = 0; i < n; i++) {
    await call("open_project", { path: file });
    await call("deform_mesh", { name: "bola", center: [0, 0.3, 0], radius: 0.3, offset: [0, 0.01, 0] });
    onlyNew(sc.snapshot(), new Map());
    await call("new_project");
  }
};
await cycle(60);
const early = memory();
await cycle(240);
const late = memory();
assert.ok(late < early * 1.1 + 3, `memória depois de 60 ciclos ${early.toFixed(1)} MB, depois de 300 ${late.toFixed(1)} MB`);
console.log(`memória: ${early.toFixed(1)} MB depois de 60 ciclos, ${late.toFixed(1)} MB depois de 300`);
console.log("ok: desfazer exato, mudanças pra janela, gravação em fatias e memória");
process.exit(0);
