// Modificadores: cada tipo com a malha fechada, a original preservada e a convivência com o resto do app.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import * as THREE from "three";
import { connect, solid, validate } from "./helpers.js";
import { applyModifiers, modifiersReady } from "../src/modifiers.js";

await modifiersReady;
const { client, must, mustFail, shoot } = await connect();
const file = join(process.env.CREATORONAI_USER_DATA!, "modificadores.creator");

// A cena salva, com os modificadores calculados por cima.
async function load() {
  await must("save_project", { path: file });
  const scene = new THREE.ObjectLoader().parse(JSON.parse(await readFile(file, "utf8")).scene) as THREE.Scene;
  scene.updateMatrixWorld(true);
  const source = scene.clone();
  applyModifiers(scene);
  const get = (s: THREE.Object3D) => (name: string) => s.getObjectByName(name) as THREE.Mesh;
  return { shown: get(scene), source: get(source) };
}
const count = (text: string, name: string) => Number(new RegExp(`- ${name.replace(/[()]/g, "\\$&")} .*?([\\d.]+) triângulos`).exec(text)![1].replace(/\./g, ""));
const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a}, esperado ${b}`);
const boxOf = (m: THREE.Mesh) => new THREE.Box3().setFromObject(m, true);
function good(m: THREE.Mesh, what: string) {
  const s = solid(m);
  assert.ok(s.closed, `${what}: malha aberta`);
  assert.ok(s.volume > 0, `${what}: virada do avesso`);
  assert.ok(s.normals, `${what}: normais viradas`);
  return s.volume;
}

// Um de cada, lado a lado.
const box = { type: "box", width: 0.6, height: 1, depth: 0.4 };
const kinds: [string, object, object[]][] = [
  ["espelhado", { type: "extrude", points: [[-0.1, 0], [0.5, 0], [0.3, 0.5], [-0.1, 0.8]], depth: 0.3 }, [{ type: "mirror", axis: "x", at: 0 }]],
  ["fila", { type: "box", width: 0.15, height: 0.8, depth: 0.15 }, [{ type: "array", count: 4 }]],
  ["roda", { type: "box", width: 0.12, height: 0.6, depth: 0.12 }, [{ type: "radial", count: 8 }]],
  ["quinas", box, [{ type: "bevel", width: 0.08, segments: 4 }]],
  ["grosso", { type: "plane", width: 0.9, depth: 0.7 }, [{ type: "bend", along: "x", toward: "y", angle: 150, pivot: 0.5 }, { type: "solidify", thickness: 0.06 }]],
  ["liso", box, [{ type: "subdivide", levels: 3 }]],
  ["torto", { type: "box", width: 0.25, height: 1.4, depth: 0.25 }, [{ type: "bend", angle: 90, toward: "x" }]],
  ["torcido", { type: "box", width: 0.35, height: 1.4, depth: 0.35 }, [{ type: "twist", angle: 180 }]],
  ["afinado", box, [{ type: "taper", factor: 0.3 }]],
  ["simples", { type: "sphere", radius: 0.5 }, [{ type: "decimate", ratio: 0.3 }]],
];
for (const [i, [name, shape, modifiers]] of kinds.entries()) {
  await must("add_shape", { name, shape, position: [(i % 5) * 1.7, 0.9, Math.floor(i / 5) * 2.2], color: "#d08a4a" });
  await must("set_modifiers", { name, modifiers });
}
let scene = await must("describe_scene", { levels: 99 });
let { shown, source } = await load();
for (const [name] of kinds) good(shown(name), name);
near(good(shown("fila"), "fila"), 4 * 0.15 * 0.8 * 0.15, 1e-4, "volume da fila");
near(good(shown("roda"), "roda"), 8 * 0.12 * 0.6 * 0.12, 1e-4, "volume da roda");
near(boxOf(shown("quinas")).getSize(new THREE.Vector3()).x, 0.6, 1e-4, "arredondar não muda o tamanho");
assert.ok(solid(shown("quinas")).volume < 0.24 && solid(shown("quinas")).volume > 0.22);
near(solid(shown("torcido")).volume, 0.35 * 1.4 * 0.35, 0.02, "torcer quase não muda o volume");
near(boxOf(shown("espelhado")).min.x, -boxOf(shown("espelhado")).max.x, 1e-4, "lados iguais");
near(solid(source("quinas")).volume, 0.24, 1e-4, "a original continua a caixa");
assert.equal(source("quinas").geometry.index!.count / 3, 12);
assert.ok(count(scene, "quinas") > 100, "describe_scene conta o resultado");
assert.match(scene, /modificadores: 1\. bevel \(width 0\.08, segments 4, angle 30\)/);
assert.ok(count(scene, "simples") < 0.35 * (source("simples").geometry.index!.count / 3));
await shoot("mods-todos", { views: ["iso", "front"], width: 1024, height: 1024 });
for (const [name] of kinds) await shoot(`mod-${name}`, { views: ["iso"], target: name, width: 800, height: 800 });
await must("export_glb", { path: "out/modificadores.glb" });
const glb = await validate("out/modificadores.glb");
assert.doesNotMatch(JSON.stringify(glb.json), /modifiers|modSource|modNotes/, "nada interno vai pro arquivo");

// A forma muda por baixo e o efeito se refaz; a ordem, o ligado e o apagado valem.
await must("clear_scene");
await must("add_shape", { name: "viga", shape: box, position: [0, 0.5, 0] });
await must("set_modifiers", { name: "viga", modifiers: [{ type: "bevel", width: 0.05 }, { type: "array", count: 3, offset: [1, 0, 0] }] });
await must("update_shape", { name: "viga", changes: { width: 0.9 } });
near(boxOf((await load()).shown("viga")).getSize(new THREE.Vector3()).x, 2.9, 1e-3, "forma nova com modificadores");
const one = count(await must("describe_scene", { levels: 99 }), "viga");
await must("set_modifiers", { name: "viga", modifiers: [{ type: "bevel", width: 0.05, on: false }, { type: "array", count: 3, offset: [1, 0, 0] }] });
scene = await must("describe_scene", { levels: 99 });
assert.equal(count(scene, "viga"), 36);
assert.match(scene, /bevel \([^)]*\) desligado/);
await must("undo");
assert.equal(count(await must("describe_scene", { levels: 99 }), "viga"), one, "desfazer volta a lista");
await must("redo");
await must("undo");

// Edição mexe na original; get_mesh avisa.
assert.match(await must("get_mesh", { name: "viga" }), /malha de origem, sem os 2 modificadores\).*8 vértices/);
await must("edit_mesh", { name: "viga", op: "move", vertices: [0, 1], offset: [0, 0.05, 0] });
good((await load()).shown("viga"), "viga editada com modificadores");
await must("undo");

// Aplicar até um ponto, e tudo.
await must("apply_modifiers", { name: "viga", up_to: 1 });
scene = await must("describe_scene", { levels: 99 });
assert.equal(count(scene, "viga"), one);
assert.match(scene, /modificadores: 1\. array/);
await must("apply_modifiers", { name: "viga" });
scene = await must("describe_scene", { levels: 99 });
assert.equal(count(scene, "viga"), one);
assert.doesNotMatch(scene, /modificadores/);
near(good((await load()).source("viga"), "aplicada"), good((await load()).shown("viga"), "aplicada"), 1e-6, "já é malha");

// Erros que dizem o que fazer, sem mudar a cena.
await must("add_group", { name: "grupo" });
await mustFail("set_modifiers", { name: "grupo", modifiers: [{ type: "bevel" }] }, "é um grupo");
await mustFail("set_modifiers", { name: "viga", modifiers: [{ type: "bend", along: "y", toward: "y" }] }, "eixos diferentes");
await mustFail("set_modifiers", { name: "viga", modifiers: [{ type: "mirror", at: 90 }] }, "não sobra nada");
await mustFail("set_modifiers", { name: "viga", modifiers: [{ type: "subdivide", levels: 5 }, { type: "array", count: 500 }] }, "o limite é");
await mustFail("apply_modifiers", { name: "viga" }, "não tem modificadores");
assert.doesNotMatch(await must("describe_scene", { levels: 99 }), /modificadores/);
await must("add_shape", { name: "tijolo", shape: box, position: [5, 0.5, 0] });
await mustFail("set_modifiers", { name: "tijolo", modifiers: [{ type: "solidify", thickness: 0.3 }] }, "a espessura não cabe");

// Cantos difíceis do arredondar: quina pra dentro (L e furo) e ponta fina, sem buraco nem peça engordando.
await must("clear_scene");
const star = Array.from({ length: 10 }, (_, i) => [Math.cos((i * Math.PI) / 5) * (i % 2 ? 0.4 : 1), Math.sin((i * Math.PI) / 5) * (i % 2 ? 0.4 : 1)]);
await must("add_shape", { name: "ele", shape: { type: "extrude", points: [[0, 0], [1, 0], [1, 0.4], [0.4, 0.4], [0.4, 1], [0, 1]], depth: 0.4 } });
await must("add_shape", { name: "estrela", shape: { type: "extrude", points: star, depth: 0.4 }, position: [3, 0, 0] });
await must("add_shape", { name: "placa", shape: { type: "box", width: 1, height: 1, depth: 0.4 }, position: [6, 0, 0] });
await must("add_shape", { name: "furo", shape: { type: "box", width: 0.4, height: 0.5, depth: 2 }, position: [6, 0, 0] });
await must("combine", { name: "placa", with: ["furo"], op: "subtract" });
for (const name of ["ele", "estrela", "placa"]) {
  await must("set_modifiers", { name, modifiers: [{ type: "bevel", width: 0.06, segments: 4 }] });
  const m = (await load()).shown(name);
  good(m, `${name} arredondada`);
  near(boxOf(m).getSize(new THREE.Vector3()).z, 0.4, 1e-4, `${name} continua do mesmo tamanho`);
}

// Copiar, espelhar o objeto, apoiar, furar, textura, material inteligente, pintura, ossos e Otimizar.
await must("clear_scene");
const chain = [{ type: "bevel", width: 0.03, segments: 2 }, { type: "taper", factor: 0.5, flip: true }, { type: "twist", angle: 70 }, { type: "bend", angle: 60, toward: "x" }, { type: "radial", count: 3, angle: 120, radius: 0.8 }];
await must("add_shape", { name: "chifre_esq", shape: { type: "box", width: 0.2, height: 0.8, depth: 0.3 }, position: [1, 0.5, 0], rotation: [10, 20, 30] });
await must("set_modifiers", { name: "chifre_esq", modifiers: chain });
await must("mirror", { name: "chifre_esq" });
({ shown } = await load());
const [l, r] = [shown("chifre_esq"), shown("chifre_dir")];
const [bl, br] = [boxOf(l), boxOf(r)];
for (const [a, b, what] of [[bl.min.x, -br.max.x, "x"], [bl.max.x, -br.min.x, "x"], [bl.min.y, br.min.y, "y"], [bl.max.y, br.max.y, "y"], [bl.min.z, br.min.z, "z"], [bl.max.z, br.max.z, "z"]] as const) near(b, a, 2e-3, `espelho dos modificadores em ${what}`);
near(good(r, "cópia espelhada"), good(l, "original"), 1e-3, "volume espelhado");
assert.equal((r.userData.modifiers as unknown[]).length, 5, "a cópia continua com os modificadores");

await must("duplicate_object", { name: "chifre_esq", newName: "copia", offset: [0, 0, 3] });
await must("set_modifiers", { name: "copia", modifiers: [] });
({ shown } = await load());
assert.equal(shown("copia").geometry.index!.count / 3, 12, "tirar da cópia");
assert.ok(shown("chifre_esq").geometry.index!.count / 3 > 100, "não mexe na outra");

await must("add_shape", { name: "mesa", shape: { type: "box", width: 0.5, height: 0.1, depth: 0.5 }, position: [0, 0.05, -4], color: "#888888" });
await must("set_modifiers", { name: "mesa", modifiers: [{ type: "array", count: 5, offset: [0, 0.3, 0] }, { type: "bevel", width: 0.01 }] });
await must("add_shape", { name: "vaso", shape: { type: "cylinder", radiusTop: 0.1, radiusBottom: 0.1, height: 0.2 }, rest_on: "mesa", position: [0, 0, -4] });
near(boxOf((await load()).shown("vaso")).min.y, 1.3, 1e-3, "apoia em cima do resultado");
await must("add_shape", { name: "broca", shape: { type: "cylinder", radiusTop: 0.05, radiusBottom: 0.05, height: 3 }, position: [0, 0.7, -4] });
await must("delete_object", { name: "vaso" });
assert.match(await must("combine", { name: "mesa", with: ["broca"], op: "subtract" }), /modificadores de "mesa" foram aplicados/);
({ shown } = await load());
near(good(shown("mesa"), "furada"), 5 * (0.025 - Math.PI * 0.0025 * 0.1), 1.5e-3, "furou as cinco cópias");

await must("set_modifiers", { name: "mesa", modifiers: [{ type: "array", count: 2, offset: [1, 0, 0] }] });
await must("set_texture", { name: "mesa", kind: "wood", color: "#a87a4c", color2: "#6a4526" });
await must("set_smart_material", { name: "chifre_esq", preset: "rusty_iron" });
await must("add_shape", { name: "tela", shape: { type: "box", width: 1, height: 1, depth: 0.1 }, position: [3, 0.6, 0], color: "#eeeeee" });
await must("set_modifiers", { name: "tela", modifiers: [{ type: "bevel", width: 0.03 }, { type: "array", count: 2, offset: [1.2, 0, 0] }] });
await must("paint_strokes", { strokes: [{ name: "tela", points: [[4, 0.3, 0.06], [4.4, 0.9, 0.06]], color: "#c02020", size: 0.15 }] });
await shoot("mods-junto", { views: ["iso"], width: 1024, height: 1024 });
await must("export_glb", { path: "out/mods-junto.glb" });
await validate("out/mods-junto.glb");

await must("clear_scene");
await must("add_bone", { name: "base", position: [0, 0, 0] });
await must("add_bone", { name: "ponta", parent: "base", position: [0, 0.7, 0] });
await must("add_shape", { name: "tentaculo", shape: { type: "box", width: 0.2, height: 1.4, depth: 0.2 }, position: [0, 0.7, 0] });
await must("set_modifiers", { name: "tentaculo", modifiers: [{ type: "taper", factor: 0.3 }, { type: "subdivide", levels: 3, smooth: false }] });
await must("bind_skin", { target: "tentaculo", bone: "base" });
await must("add_animation", { name: "balanco", duration: 1, tracks: [{ bone: "ponta", keyframes: [{ time: 0, rotation: [0, 0, 0] }, { time: 0.5, rotation: [0, 0, 60] }, { time: 1, rotation: [0, 0, 0] }] }] });
await must("add_shape", { name: "a", shape: { type: "box", width: 1, height: 1, depth: 1 }, position: [3, 0.5, 0] });
await must("set_modifiers", { name: "a", modifiers: [{ type: "array", count: 2, offset: [1, 0, 0] }] });
await must("add_shape", { name: "b", shape: { type: "box", width: 0.4, height: 0.4, depth: 0.4 }, position: [4, 0.5, 0] });
await must("remove_hidden_faces", {});
({ shown } = await load());
assert.equal(shown("a").geometry.index!.count / 3, 24, "Otimizar deixa a peça com modificadores inteira");
await must("export_glb", { path: "out/mods-pele.glb" });
const skin = await validate("out/mods-pele.glb");
assert.ok(skin.json.skins?.length && skin.json.animations?.length, "pele e animação no arquivo");
await shoot("mods-pele", { views: ["front"], animation: "balanco", time: 0.5 });

// Salvar, abrir de novo e continuar editável.
await must("save_project", { path: file });
await must("new_project");
await must("open_project", { path: file });
assert.match(await must("describe_scene", { levels: 99 }), /tentaculo.*modificadores: 1\. taper.*2\. subdivide/);

// Peça pesada: 200 mil triângulos.
await must("clear_scene");
await must("add_shape", { name: "pesada", shape: { type: "sphere", radius: 1 } });
await must("subdivide", { name: "pesada", levels: 3 });
await must("subdivide", { name: "pesada", levels: 2 });
const t: string[] = [];
const timed = async (label: string, modifiers: object[]) => {
  const t0 = performance.now();
  await must("set_modifiers", { name: "pesada", modifiers });
  t.push(`${label} ${Math.round(performance.now() - t0)} ms`);
};
const heavy = count(await must("describe_scene", { levels: 99 }), "pesada");
await timed("entortar", [{ type: "bend", angle: 40 }]);
await timed("entortar com outro ângulo", [{ type: "bend", angle: 41 }]);
await timed("espelhar e torcer", [{ type: "mirror", at: 0.1 }, { type: "twist", angle: 90 }]);
await timed("arredondar", [{ type: "bevel" }]);
await timed("simplificar pra 20%", [{ type: "decimate", ratio: 0.2 }]);
const t0 = performance.now();
await must("update_object", { name: "pesada", color: "#ff0000" });
t.push(`mudar a cor ${Math.round(performance.now() - t0)} ms`);
console.log(`ok: tempos com ${heavy} triângulos: ${t.join(", ")}`);
console.log("ok: modificadores");
await client.close();
