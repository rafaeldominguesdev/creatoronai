// Imagem própria e adesivo: na cor, no relevo, na aspereza, no metal e no brilho; salvar, abrir, desfazer, exportar.
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { connect, validate } from "./helpers.js";
import { png } from "./png.js";

const dir = await mkdtemp(join(tmpdir(), "creatoronai-imagens-"));
const save = async (name: string, data: Buffer) => (await writeFile(join(dir, name), data), join(dir, name));
// Letra F: mostra se a imagem virou, espelhou ou deitou.
const F = (u: number, v: number) => (u > 0.25 && u < 0.4 && v > 0.15 && v < 0.85) || (u > 0.25 && u < 0.75 && v > 0.15 && v < 0.3) || (u > 0.25 && u < 0.6 && v > 0.45 && v < 0.58);
const cor = await save("cor.png", png(128, 128, (u, v) => (F(u, v) ? [30, 40, 60, 255] : [240, 200 - v * 120, 80, 255])));
const relevo = await save("relevo.png", png(128, 128, (u, v) => {
  const [x, y] = [u * 2 - 1, 1 - v * 2];
  const r = Math.hypot(x, y);
  if (r > 0.8) return [128, 128, 255, 255];
  // Meia bola saindo da peça, verde pra cima.
  return [128 + x * 127, 128 + y * 127, 128 + Math.sqrt(1 - r * r) * 127, 255];
}));
const listras = await save("listras.png", png(64, 64, (u) => (u < 0.5 ? [30, 30, 30, 255] : [230, 230, 230, 255])));
const logo = await save("logo.png", png(128, 64, (u, v) => (F(u, v) ? [255, 255, 255, 255] : Math.hypot(u - 0.5, v - 0.5) < 0.48 ? [200, 40, 30, 255] : [0, 0, 0, 0])));

const { client, must, mustFail, shoot } = await connect();
await must("add_shape", { name: "caixa", shape: { type: "box" }, color: "#336699", position: [0, 0.5, 0] });
assert.match(await must("set_image", { name: "caixa", path: cor }), /cor\.png \(128x128\) como cor.*1 peça/);
assert.match(await must("describe_scene", { levels: 99 }), /imagem em cor 128x128 \(inteira em cada lado\)/);
await must("add_shape", { name: "chao", shape: { type: "plane", width: 4, depth: 2 }, position: [0, 0, 2] });
await must("set_image", { name: "chao", path: cor, size: 0.5, rotation: 30 });
await must("add_shape", { name: "bola", shape: { type: "box" }, position: [1.5, 0.5, 0] });
await must("set_image", { name: "bola", path: relevo, use: "normal" });
await must("add_shape", { name: "metal", shape: { type: "box" }, position: [-1.5, 0.5, 0], color: "#ccaa66" });
await must("set_image", { name: "metal", path: listras, use: "roughness" });
await must("set_image", { name: "metal", path: listras, use: "metal" });
await must("add_shape", { name: "tubo", shape: { type: "cylinder", radiusTop: 0.4, radiusBottom: 0.4, height: 1, segments: 48 }, position: [0, 0.5, -1.5], color: "#446655" });
assert.match(await must("add_decal", { target: "tubo", path: logo, at: [0, 0.6, -1.1], size: 0.6, name: "logo" }), /^Criado "logo" colado em "tubo"/);
await shoot("imagem", { views: ["iso", "front", "top"], width: 700, height: 500 });
await shoot("imagem-adesivo", { target: "tubo", views: ["front", "iso"] });

await mustFail("set_image", { name: "caixa", path: "/nao/existe.png" }, "Não achei a imagem");
await mustFail("set_image", { name: "caixa", path: await save("x.png", Buffer.from("nada")) }, "não suportado");
await mustFail("set_image", { name: "caixa", use: "metal", scale: 2 }, "não tem imagem de metal");
await mustFail("add_decal", { target: "tubo", path: logo, at: [9, 9, 9], size: 0.2 }, "em cima da superfície");

const out = resolve("out/imagens.glb");
await must("export_glb", { path: out });
let r = await validate(out);
const mat = (name: string) => r.json.materials[r.json.meshes[r.json.nodes.find((n: any) => n.name === name).mesh].primitives[0].material];
assert.ok(mat("caixa").pbrMetallicRoughness.baseColorTexture);
assert.deepEqual(mat("caixa").pbrMetallicRoughness.baseColorFactor ?? [1, 1, 1, 1], [1, 1, 1, 1]);
assert.ok(mat("bola").normalTexture);
assert.ok(mat("metal").pbrMetallicRoughness.metallicRoughnessTexture);
assert.equal(mat("logo").alphaMode, "BLEND");
assert.doesNotMatch(JSON.stringify(r.json), /KHR_texture_transform|"place"|"pictures"/, "o encaixe vai na malha, sem extensão que a Godot não lê inteira");

// Editar a peça mantém a imagem; o adesivo acompanha a forma nova.
await must("subdivide", { name: "tubo", levels: 1, smooth: false });
await must("update_shape", { name: "caixa", changes: { width: 2 } });
await must("set_image", { name: "caixa", scale: 0.5, offset: [0.25, 0] });
await must("mirror", { name: "tubo", axis: "x", at: 1 });
await shoot("imagem-editada", { views: ["front", "iso"], width: 700, height: 500 });

const project = join(dir, "p.creator");
await must("save_project", { path: project });
const before = await must("describe_scene", { levels: 99 });
await must("new_project");
await must("open_project", { path: project });
assert.equal(await must("describe_scene", { levels: 99 }), before);
assert.equal(Object.keys(JSON.parse(await readFile(project, "utf8")).pictures).length, 4);
await must("export_glb", { path: resolve("out/imagens-leve.glb"), light: true });
await validate(resolve("out/imagens-leve.glb"));

// Tirar devolve a cor; textura do app também; desfazer traz a imagem de volta.
await must("set_image", { name: "caixa", path: "none", use: "all" });
assert.match(await must("describe_scene", { target: "caixa" }), /cor #336699/);
await must("undo");
await must("set_texture", { name: "caixa", kind: "wood" });
await must("set_texture", { name: "caixa", kind: "none" });
const back = await must("describe_scene", { target: "caixa" });
assert.match(back, /cor #336699/);
assert.doesNotMatch(back, /imagem/);
await client.close();
console.log("ok: imagem própria na cor, relevo, aspereza e metal, adesivo, projeto e .glb");
