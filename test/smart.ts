// Materiais inteligentes: cada preset numa peça, fotos, e no .glb a malha original com três imagens por peça.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as THREE from "three";
import { applySmart } from "../src/smart.js";
import { topology } from "../src/topology.js";
import { connect, validate } from "./helpers.js";

// A janela edita a malha com material inteligente: os números têm que ser os mesmos do get_mesh.
for (const geo of [new THREE.BoxGeometry(1, 0.5, 0.7), new THREE.CylinderGeometry(0.3, 0.3, 1, 14).toNonIndexed(), new THREE.TorusGeometry(0.4, 0.12, 8, 16)]) {
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
  mesh.material.userData.smart = { preset: "painted_metal", wear: 0.5, dirt: 0.5, top: 0.2, seed: 1 };
  const scene = new THREE.Scene().add(mesh);
  scene.updateMatrixWorld(true);
  applySmart(scene);
  assert.notEqual(mesh.geometry, geo);
  const [a, b] = [topology(geo), topology(mesh.geometry)];
  assert.deepEqual([b.pos, b.tris, b.edges, b.loops], [a.pos, a.tris, a.edges, a.loops], `${geo.type}: numeração igual à do get_mesh`);
}

const { client, must, mustFail, shoot } = await connect();
const t0 = Date.now();

await must("add_shape", { name: "chao", shape: { type: "plane", width: 6, depth: 4, segments: 1 }, color: "#4a4d52", roughness: 0.9 });

// Caixote de metal pintado: caixa comum, 12 triângulos.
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

const desc = await must("describe_scene", { levels: 99 });
assert.match(desc, /caixote \(box\).*material inteligente painted_metal \(Metal pintado gasto; desgaste 0.55, sujeira 0.45, poeira 0.25\)/);
assert.match(desc, /pedra \(malha editada de sphere\).*material inteligente mossy_stone \(Pedra com musgo; .*musgo 0.6\)/);
await mustFail("set_smart_material", { name: "nada", preset: "old_wood" }, "Não existe");
await mustFail("set_smart_material", { name: "caixote", preset: "painted_metal", color: "vermelho" }, "hex");
await mustFail("set_smart_material", { name: "caixote", preset: "painted_metal", resolution: 700 }, "resolution");

await shoot("smart", { views: ["iso", "front", "top"], width: 1024, height: 700 });
await shoot("smart-caixote", { target: "caixote", views: ["iso"], width: 700, height: 700 });
await shoot("smart-pedra", { target: "pedra", views: ["iso"], width: 700, height: 700 });
await shoot("smart-bau", { target: "bau", views: ["iso"], width: 700, height: 700 });
await shoot("smart-barril", { target: "barril", views: ["iso"], width: 700, height: 700 });
await shoot("smart-calice", { target: "calice", views: ["iso"], width: 700, height: 700 });
await shoot("smart-estojo", { target: "estojo", views: ["iso"], width: 700, height: 700 });
await shoot("smart-saco", { target: "saco", views: ["iso"], width: 700, height: 700 });
console.log(`fotos em ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// Desfazer, refazer e duplicar mantêm a receita (as imagens saem de novo dela).
await must("set_smart_material", { name: "caixote", preset: "painted_metal", color: "#2f4a35", wear: 0.8 });
assert.match(await must("describe_scene", { levels: 99 }), /caixote.*painted_metal \(Metal pintado gasto, #2f4a35; desgaste 0.8/);
await must("undo");
assert.match(await must("describe_scene", { levels: 99 }), /caixote.*painted_metal \(Metal pintado gasto; desgaste 0.55/);
await must("redo");
await must("duplicate_object", { name: "caixote", newName: "caixote2", position: [2.6, 0.4, 0.8] });
assert.match(await must("describe_scene", { levels: 99 }), /caixote2 \(box\).*painted_metal \(Metal pintado gasto, #2f4a35; desgaste 0.8/);
// Editar a malha depois não perde o material.
await must("update_shape", { name: "caixote2", changes: { height: 0.5 } });
assert.match(await must("describe_scene", { levels: 99 }), /caixote2 \(box\).*material inteligente painted_metal/);
// Textura comum troca o material inteligente, e vice-versa.
await must("set_texture", { name: "caixote2", kind: "wood" });
assert.doesNotMatch(await must("describe_scene", { levels: 99 }), /caixote2.*material inteligente/);
await must("set_smart_material", { name: "caixote2", preset: "painted_metal", wear: 0.8, color: "#2f4a35" });
assert.doesNotMatch(await must("describe_scene", { levels: 99 }), /caixote2.*textura wood/);

// Peça presa num osso (personagem) também leva o material; vira uma malha com pele por peça.
await must("add_bone", { name: "raiz", position: [2.6, 0, -0.9] });
await must("add_shape", { name: "escudo", shape: { type: "box", width: 0.5, height: 0.6, depth: 0.08 }, position: [2.6, 0.4, -0.9] });
await must("bind_to_bone", { target: "escudo", bone: "raiz" });
await must("add_shape", { name: "cabo", shape: { type: "cylinder", radiusTop: 0.03, radiusBottom: 0.03, height: 0.5, segments: 8 }, position: [2.9, 0.4, -0.9] });
await must("bind_to_bone", { target: "cabo", bone: "raiz" });
await must("set_smart_material", { name: "escudo", preset: "painted_metal", color: "#2f4a35", resolution: 1024 });
assert.match(await must("describe_scene", { levels: 99 }), /escudo.*painted_metal \(.*imagem de 1024 px\)/);

const out = resolve("out/materiais.glb");
await must("export_glb", { path: out });
const { json, numWarnings } = await validate(out);
const bytes = await readFile(out);
const jsonLen = bytes.readUInt32LE(12);
const bin = bytes.subarray(20 + jsonLen + 8);
const read = (acc: number): number[][] => {
  const a = json.accessors[acc];
  const view = json.bufferViews[a.bufferView];
  const size = { VEC4: 4, VEC3: 3, VEC2: 2, SCALAR: 1 }[a.type as string]!;
  const width = { 5126: 4, 5125: 4, 5123: 2, 5121: 1 }[a.componentType as number]!;
  const start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const stride = view.byteStride ?? size * width;
  const one = (at: number) => (a.componentType === 5126 ? bin.readFloatLE(at) : bin.readUIntLE(at, width));
  return Array.from({ length: a.count }, (_, i) => Array.from({ length: size }, (_, k) => one(start + i * stride + k * width)));
};

// Pixels de uma imagem do .glb (RGB, primeira linha em cima = v 0), pelo conversor do macOS.
const tmp = await mkdtemp(join(tmpdir(), "creatoronai-smart-"));
async function pixels(texture: number) {
  const source = json.textures[texture].source;
  const image = json.images[source];
  const view = json.bufferViews[image.bufferView];
  const from = join(tmp, `${source}.${image.mimeType.split("/")[1]}`);
  await writeFile(from, bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength));
  execFileSync("sips", ["-s", "format", "bmp", from, "--out", `${from}.bmp`], { stdio: "ignore" });
  const bmp = await readFile(`${from}.bmp`);
  const [data, w, h, bits] = [bmp.readUInt32LE(10), bmp.readInt32LE(18), bmp.readInt32LE(22), bmp.readUInt16LE(28)];
  const row = Math.ceil((w * bits) / 32) * 4;
  const at = (u: number, v: number) => {
    const x = Math.min(w - 1, Math.floor(u * w));
    const y = Math.min(Math.abs(h) - 1, Math.floor(v * Math.abs(h)));
    const o = data + (h > 0 ? h - 1 - y : y) * row + (x * bits) / 8;
    return [bmp[o + 2], bmp[o + 1], bmp[o]];
  };
  return { size: w, mime: image.mimeType as string, at };
}

interface Piece {
  corners: { p: number[]; uv: number[] }[][];
  color: Awaited<ReturnType<typeof pixels>>;
  orm: Awaited<ReturnType<typeof pixels>>;
  normal: Awaited<ReturnType<typeof pixels>>;
}

// Duas faces no mesmo lugar da imagem: conta os centros de pixel que caem dentro de mais de um triângulo.
function overlaps(tris: Piece["corners"], n: number) {
  const hits = new Uint8Array(n * n);
  let bad = 0;
  for (const t of tris) {
    const [a, b, c] = t.map(({ uv }) => [uv[0] * n, uv[1] * n]);
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (area === 0) continue;
    const inside = (x: number, y: number) =>
      [[a, b], [b, c], [c, a]].every(([p, q]) => (((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])) * Math.sign(area)) / Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.02);
    for (let y = Math.floor(Math.min(a[1], b[1], c[1])); y <= Math.max(a[1], b[1], c[1]); y++)
      for (let x = Math.floor(Math.min(a[0], b[0], c[0])); x <= Math.max(a[0], b[0], c[0]); x++)
        if (inside(x + 0.5, y + 0.5) && ++hits[y * n + x] > 1) bad++;
  }
  return bad;
}

const scene = await must("describe_scene", { levels: 99 });
const pieces = new Map<string, Piece>();
for (const name of ["caixote", "barril", "bau", "pedra", "calice", "estojo", "saco", "caixote2", "escudo"]) {
  const node = json.nodes.find((n: any) => n.name === name);
  const prims = json.meshes[node.mesh].primitives;
  assert.equal(prims.length, 1, `${name}: um material só`);
  assert.equal(prims[0].attributes.COLOR_0, undefined, `${name}: sem cor de vértice`);
  assert.equal(prims[0].attributes.TEXCOORD_1, undefined, `${name}: uma UV só`);
  assert.ok(!JSON.stringify(node.extras ?? {}).includes("smartMaps"), `${name}: dados de trabalho não vão pro arquivo`);
  const pos = read(prims[0].attributes.POSITION);
  const uv = read(prims[0].attributes.TEXCOORD_0);
  const index = read(prims[0].indices).flat();
  const want = Number(new RegExp(`- ${name} \\(.* ([\\d.]+) triângulos`).exec(scene)![1].replaceAll(".", ""));
  assert.equal(index.length / 3, want, `${name}: mesmos triângulos da peça original`);
  for (const [u, v] of uv) assert.ok(u >= 0 && u <= 1 && v >= 0 && v <= 1, `${name}: UV fora da imagem (${u}, ${v})`);
  const corners = Array.from({ length: want }, (_, t) => [0, 1, 2].map((k) => ({ p: pos[index[t * 3 + k]], uv: uv[index[t * 3 + k]] })));
  assert.equal(overlaps(corners, 2048), 0, `${name}: faces sobrepostas na imagem`);
  const m = json.materials[prims[0].material];
  assert.equal(m.name, name);
  const pbr = m.pbrMetallicRoughness;
  assert.ok(pbr.baseColorTexture && pbr.metallicRoughnessTexture && m.normalTexture, `${name} com cor, rugosidade/metal e relevo`);
  const piece = { corners, color: await pixels(pbr.baseColorTexture.index), orm: await pixels(pbr.metallicRoughnessTexture.index), normal: await pixels(m.normalTexture.index) };
  pieces.set(name, piece);
  console.log(`${name}: ${want} triângulos, imagens de ${piece.color.size} px`);
}
await rm(tmp, { recursive: true, force: true });
assert.equal(pieces.get("escudo")!.color.size, 1024, "resolution manda no tamanho da imagem");
assert.ok(json.skins?.length >= 1, "a peça presa no osso continua com pele");

// Pontos espalhados na superfície, com a posição e o lugar na imagem.
function* surface({ corners }: Piece, step: number) {
  for (const t of corners)
    for (let i = 0; i < step; i++)
      for (let j = 0; j < step - i; j++) {
        const w = [(i + 1 / 3) / step, (j + 1 / 3) / step];
        const mix = (k: "p" | "uv") => t[0][k].map((v, c) => v * (1 - w[0] - w[1]) + t[1][k][c] * w[0] + t[2][k][c] * w[1]);
        yield { p: mix("p"), uv: mix("uv") as [number, number] };
      }
}

// Musgo em cima: a parte de cima da pedra tem que ser bem mais verde que a de baixo.
const pedra = pieces.get("pedra")!;
let topGreen = 0, topN = 0, lowGreen = 0, lowN = 0;
for (const { p, uv } of surface(pedra, 4)) {
  const [r, g, b] = pedra.color.at(...uv);
  if (p[1] > 0.3) (topGreen += g - (r + b) / 2), topN++;
  else if (p[1] < -0.1) (lowGreen += g - (r + b) / 2), lowN++;
}
console.log(`pedra: verde em cima ${(topGreen / topN).toFixed(1)}, embaixo ${(lowGreen / lowN).toFixed(1)} (de 255)`);
assert.ok(topGreen / topN > lowGreen / lowN + 15, "musgo deveria ficar em cima da pedra");

// Desgaste nas quinas: no caixote (caixa de 0.8 m), o metal exposto (canal azul) fica perto das arestas.
const caixote = pieces.get("caixote")!;
let metal = 0, metalOnEdge = 0, middle = 0, middleMetal = 0;
for (const { p, uv } of surface(caixote, 200)) {
  const near = p.filter((c) => Math.abs(c) > 0.32).length >= 2;
  const isMetal = caixote.orm.at(...uv)[2] > 128;
  if (isMetal) metal++, near && metalOnEdge++;
  if (!near) middle++, isMetal && middleMetal++;
}
console.log(`caixote: ${metal} pontos de metal exposto, ${((metalOnEdge / metal) * 100).toFixed(0)}% a menos de 8 cm de uma aresta; ${((middleMetal / middle) * 100).toFixed(1)}% de metal no meio das faces`);
assert.ok(metal > 1000, "a tinta deveria descascar em algum lugar");
assert.ok(metalOnEdge / metal > 0.85, "o metal exposto deveria ficar nas quinas");
assert.ok(middleMetal / middle < 0.02, "o meio das faces deveria continuar pintado");
// A imagem de relevo tem relevo de verdade e aponta pra fora.
for (const [name, piece] of pieces) {
  let lean = 0;
  for (const { uv } of surface(piece, 6)) {
    const [x, y, z] = piece.normal.at(...uv);
    assert.ok(z > 128, `${name}: normal virada pra dentro`);
    if (Math.abs(x - 128) + Math.abs(y - 128) > 3) lean++;
  }
  assert.ok(lean > 0, `${name}: relevo liso`);
}
console.log(`materiais inteligentes: ${pieces.size} peças, ${json.images.length} imagens, ${(bytes.length / 1e6).toFixed(1)} MB, ${numWarnings} avisos, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
await client.close();
console.log("ok: materiais inteligentes");
