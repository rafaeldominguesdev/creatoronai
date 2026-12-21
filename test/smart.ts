// Materiais inteligentes: cada preset numa peça, fotos, e cor de vértice + rugosidade/metal no .glb.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { connect, validate } from "./helpers.js";

const { client, must, mustFail, shoot } = await connect();
const t0 = Date.now();

await must("add_shape", { name: "chao", shape: { type: "plane", width: 6, depth: 4, segments: 1 }, color: "#4a4d52", roughness: 0.9 });

// Caixote de metal pintado: caixa comum, low-poly (o app refina a malha perto das quinas).
await must("add_shape", { name: "caixote", shape: { type: "box", width: 0.8, height: 0.8, depth: 0.8 }, position: [-2.1, 0.4, -0.9] });
await must("set_smart_material", { name: "caixote", preset: "painted_metal" });

// Barril de ferro com aros (cilindro).
await must("add_shape", { name: "barril", shape: { type: "cylinder", radiusTop: 0.34, radiusBottom: 0.34, height: 0.9, segments: 24 }, position: [-0.85, 0.45, -0.9] });
await must("set_smart_material", { name: "barril", preset: "rusty_iron" });

// Caixa chanfrada de madeira (extrusão com chanfro).
const sq = [[-0.4, -0.3], [0.4, -0.3], [0.4, 0.3], [-0.4, 0.3]];
await must("add_shape", { name: "bau", shape: { type: "extrude", points: sq, depth: 0.5, bevel: 0.04 }, position: [0.4, 0.34, -0.9] });
await must("set_smart_material", { name: "bau", preset: "old_wood" });

// Pedra: esfera subdividida com relevo.
await must("add_shape", { name: "pedra", shape: { type: "sphere", radius: 0.45, segments: 12 }, position: [1.7, 0.32, -0.9], scale: [1.3, 0.75, 1] });
await must("subdivide", { name: "pedra", levels: 2, smooth: true });
await must("add_detail", { name: "pedra", amount: 0.06, frequency: 2.5, octaves: 5, seed: 4 });
await must("set_smart_material", { name: "pedra", preset: "mossy_stone" });

// Cálice de ouro (torno: tem cantos côncavos).
const cup = [[0, 0], [0.22, 0.02], [0.22, 0.06], [0.06, 0.1], [0.05, 0.38], [0.24, 0.5], [0.27, 0.78], [0.24, 0.79], [0.2, 0.55], [0, 0.5]];
await must("add_shape", { name: "calice", shape: { type: "lathe", points: cup, segments: 32 }, position: [-1.5, 0, 0.8] });
await must("set_smart_material", { name: "calice", preset: "dirty_gold" });

// Caixa de plástico com um rebaixo na frente (canto côncavo pra juntar sujeira).
await must("add_shape", { name: "estojo", shape: { type: "box", width: 0.8, height: 0.5, depth: 0.6 }, flat: true, position: [-0.2, 0.25, 0.8] });
await must("extrude_faces", { name: "estojo", direction: [0, 1, 0], distance: -0.08, inset: 0.7 });
await must("set_smart_material", { name: "estojo", preset: "scratched_plastic" });

// Almofada de tecido (cápsula deitada).
await must("add_shape", { name: "saco", shape: { type: "capsule", radius: 0.25, length: 0.6, segments: 16 }, position: [1.2, 0.25, 0.8], rotation: [0, 0, 90] });
await must("set_smart_material", { name: "saco", preset: "dirty_fabric", top: 0.6 });

const desc = await must("describe_scene");
assert.match(desc, /caixote \(box\).*material inteligente painted_metal \(Metal pintado gasto; desgaste 0.55, sujeira 0.45, poeira 0.25\)/);
assert.match(desc, /pedra \(malha editada de sphere\).*material inteligente mossy_stone \(Pedra com musgo; .*musgo 0.6\)/);
await mustFail("set_smart_material", { name: "nada", preset: "old_wood" }, "Não existe");
await mustFail("set_smart_material", { name: "caixote", preset: "painted_metal", color: "vermelho" }, "hex");

await shoot("smart", { views: ["iso", "front", "top"], width: 1024, height: 700 });
await shoot("smart-caixote", { target: "caixote", views: ["iso"], width: 700, height: 700 });
await shoot("smart-pedra", { target: "pedra", views: ["iso"], width: 700, height: 700 });
await shoot("smart-bau", { target: "bau", views: ["iso"], width: 700, height: 700 });
await shoot("smart-barril", { target: "barril", views: ["iso"], width: 700, height: 700 });
await shoot("smart-calice", { target: "calice", views: ["iso"], width: 700, height: 700 });
await shoot("smart-estojo", { target: "estojo", views: ["iso"], width: 700, height: 700 });
await shoot("smart-saco", { target: "saco", views: ["iso"], width: 700, height: 700 });
console.log(`fotos em ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// Desfazer, refazer e duplicar mantêm a receita (a malha e as cores saem de novo dela).
await must("set_smart_material", { name: "caixote", preset: "painted_metal", color: "#2f4a35", wear: 0.8 });
assert.match(await must("describe_scene"), /caixote.*painted_metal \(Metal pintado gasto, #2f4a35; desgaste 0.8/);
await must("undo");
assert.match(await must("describe_scene"), /caixote.*painted_metal \(Metal pintado gasto; desgaste 0.55/);
await must("redo");
await must("duplicate_object", { name: "caixote", newName: "caixote2", position: [2.6, 0.4, 0.8] });
assert.match(await must("describe_scene"), /caixote2 \(box\).*painted_metal \(Metal pintado gasto, #2f4a35; desgaste 0.8/);
// Editar a malha depois não perde o material.
await must("update_shape", { name: "caixote2", changes: { height: 0.5 } });
assert.match(await must("describe_scene"), /caixote2 \(box\).*material inteligente painted_metal/);
// Textura comum troca o material inteligente, e vice-versa.
await must("set_texture", { name: "caixote2", kind: "wood" });
assert.doesNotMatch(await must("describe_scene"), /caixote2.*material inteligente/);
await must("set_smart_material", { name: "caixote2", preset: "painted_metal", wear: 0.8, color: "#2f4a35" });
assert.doesNotMatch(await must("describe_scene"), /caixote2.*textura wood/);

// Peça presa num osso (personagem) também leva o material; vira uma malha com pele por peça.
await must("add_bone", { name: "raiz", position: [2.6, 0, -0.9] });
await must("add_shape", { name: "escudo", shape: { type: "box", width: 0.5, height: 0.6, depth: 0.08 }, position: [2.6, 0.4, -0.9] });
await must("bind_to_bone", { target: "escudo", bone: "raiz" });
await must("add_shape", { name: "cabo", shape: { type: "cylinder", radiusTop: 0.03, radiusBottom: 0.03, height: 0.5, segments: 8 }, position: [2.9, 0.4, -0.9] });
await must("bind_to_bone", { target: "cabo", bone: "raiz" });
await must("set_smart_material", { name: "escudo", preset: "painted_metal", color: "#2f4a35" });

const out = resolve("out/materiais.glb");
await must("export_glb", { path: out });
const { json, numWarnings } = await validate(out);
const smartMeshes = json.meshes.filter((m: any) => m.primitives.some((p: any) => p.attributes.COLOR_0 !== undefined));
assert.equal(smartMeshes.length, 9, `9 peças com cor de vértice (${smartMeshes.length})`);
assert.ok(json.skins?.length >= 1, "a peça presa no osso continua com pele");
const names = json.materials.map((m: any) => m.name as string);
const mat = (name: string) => json.materials.find((m: any) => m.name === name);
// O metal aparece por baixo da tinta: um material metálico só nas quinas.
assert.ok(mat("caixote - metal exposto")?.pbrMetallicRoughness.metallicFactor === 1, `metal exposto no caixote (${names.join(", ")})`);
assert.equal(mat("caixote - tinta").pbrMetallicRoughness.metallicFactor ?? 1, 0);
// Musgo em cima: na pedra, os vértices de cima têm que ser bem mais verdes que os de baixo.
const bytes = await readFile(out);
const jsonLen = bytes.readUInt32LE(12);
const bin = bytes.subarray(20 + jsonLen + 8);
const floats = (acc: number) => {
  const a = json.accessors[acc];
  const view = json.bufferViews[a.bufferView];
  const size = { VEC3: 3, VEC4: 4, VEC2: 2, SCALAR: 1 }[a.type as string]!;
  const start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const stride = view.byteStride ?? size * 4;
  return Array.from({ length: a.count }, (_, i) => Array.from({ length: size }, (_, k) => bin.readFloatLE(start + i * stride + k * 4)));
};
// Peça com vários materiais: os atributos são de todas as camadas, e os índices dizem quais vértices são de cada uma.
const vertsOf = (prim: any) => {
  const pos = floats(prim.attributes.POSITION);
  const col = floats(prim.attributes.COLOR_0);
  if (prim.indices === undefined) return pos.map((p, i) => ({ p, c: col[i] }));
  const a = json.accessors[prim.indices];
  const view = json.bufferViews[a.bufferView];
  const start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const read = a.componentType === 5125 ? (i: number) => bin.readUInt32LE(start + i * 4) : (i: number) => bin.readUInt16LE(start + i * 2);
  return Array.from({ length: a.count }, (_, i) => ({ p: pos[read(i)], c: col[read(i)] }));
};
const pedraNode = json.nodes.find((n: any) => n.name === "pedra");
let topGreen = 0, topN = 0, lowGreen = 0, lowN = 0;
for (const prim of json.meshes[pedraNode.mesh].primitives) {
  vertsOf(prim).forEach(({ p, c }) => {
    const green = c[1] - (c[0] + c[2]) / 2;
    if (p[1] > 0.3) (topGreen += green), topN++;
    else if (p[1] < -0.1) (lowGreen += green), lowN++;
  });
}
console.log(`pedra: verde em cima ${(topGreen / topN).toFixed(3)}, embaixo ${(lowGreen / lowN).toFixed(3)}`);
assert.ok(topGreen / topN > lowGreen / lowN + 0.02, "musgo deveria ficar em cima da pedra");
// Desgaste nas quinas: no caixote (caixa de 0.8 m), o metal exposto fica perto das arestas.
const caixote = json.nodes.find((n: any) => n.name === "caixote");
const metalIdx = json.materials.findIndex((m: any) => m.name === "caixote - metal exposto");
const metalPrim = json.meshes[caixote.mesh].primitives.find((p: any) => p.material === metalIdx);
const metalPos = vertsOf(metalPrim).map((v) => v.p);
const onEdge = metalPos.filter((p) => p.filter((c) => Math.abs(c) > 0.32).length >= 2).length / metalPos.length;
console.log(`caixote: ${metalPos.length} cantos de triângulo de metal exposto, ${(onEdge * 100).toFixed(0)}% a menos de 8 cm de uma aresta`);
assert.ok(onEdge > 0.85, "o metal exposto deveria ficar nas quinas");
assert.ok(mat("barril - ferrugem"), "ferrugem no barril");
assert.ok(mat("calice - sujeira"), "sujeira no cálice");
for (const m of json.materials.filter((m: any) => / - /.test(m.name))) {
  assert.ok(m.pbrMetallicRoughness.baseColorTexture && m.pbrMetallicRoughness.metallicRoughnessTexture && m.normalTexture, `${m.name} com cor, rugosidade/metal e relevo`);
}
console.log(`materiais inteligentes: ${smartMeshes.length} peças com COLOR_0, ${names.filter((n: string) => / - /.test(n)).length} camadas, ${json.images.length} imagens, ${numWarnings} avisos, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
await client.close();
console.log("ok: materiais inteligentes");
