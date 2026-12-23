// Modo de edição pela IA: ler a malha numerada e cada operação do edit_mesh.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { connect, validate } from "./helpers.js";

const { client, must, mustFail, shoot } = await connect();
const counts = (text: string) => {
  const m = /(\d+) vértices, (\d+) arestas, (\d+) faces \((\d+) quadrados/.exec(text)!;
  return { v: +m[1], e: +m[2], f: +m[3], q: +m[4] };
};
const faceUp = (text: string) => Number(/f(\d+) \[[^\]]+\] centro \([^)]*\) normal \(0, 1, 0\)/.exec(text)![1]);
const after = (text: string) => /Selecionado depois: faces \[([^\]]*)\]/.exec(text)?.[1].split(", ").map(Number) ?? [];

await must("add_shape", { name: "cubo", shape: { type: "box", width: 1, height: 1, depth: 1 }, position: [0, 0.5, 0], flat: true });
let mesh = await must("get_mesh", { name: "cubo" });
assert.deepEqual(counts(mesh), { v: 8, e: 12, f: 6, q: 6 }, "caixa = 8 vértices, 12 arestas, 6 quadrados");

// Extrudar o topo e escalar a tampa: vira um tronco de pirâmide em cima.
let top = faceUp(mesh);
let out = await must("edit_mesh", { name: "cubo", op: "extrude", faces: [top], distance: 0.5 });
let cap = after(out);
assert.equal(cap.length, 1, "a tampa fica selecionada");
out = await must("edit_mesh", { name: "cubo", op: "scale", faces: cap, factor: [0.5, 1, 0.5] });
mesh = await must("get_mesh", { name: "cubo" });
assert.deepEqual(counts(mesh), { v: 12, e: 20, f: 10, q: 10 });
assert.match(await must("describe_scene", { levels: 99 }), /cubo \(malha editada de box\).*tamanho \[1, 1\.5, 1\]/);

// Inserir na tampa e afundar: um buraco quadrado.
top = faceUp(mesh);
out = await must("edit_mesh", { name: "cubo", op: "inset", faces: [top], amount: 0.4 });
out = await must("edit_mesh", { name: "cubo", op: "extrude", faces: after(out), distance: -0.3 });
assert.match(out, /extrudada/);

// Mover com edição proporcional e girar.
await must("edit_mesh", { name: "cubo", op: "move", vertices: [0], offset: [0, 0, 0.2], falloff: 0.6 });
await must("edit_mesh", { name: "cubo", op: "rotate", faces: [faceUp(await must("get_mesh", { name: "cubo" }))], rotation: [0, 20, 0] });

// Corte em loop numa caixa limpa.
await must("add_shape", { name: "tabua", shape: { type: "box", width: 2, height: 0.2, depth: 0.5 }, position: [2, 0.1, 0], flat: true });
mesh = await must("get_mesh", { name: "tabua" });
const longEdge = /Arestas: (.*)/.exec(mesh)![1].split(" ").map((e) => e.split("-").map(Number))
  .find(([a, b]) => {
    const p = (v: number) => /\((.*)\)/.exec(new RegExp(`v${v} \\([^)]*\\)`).exec(mesh)![0])![1].split(", ").map(Number);
    return Math.abs(p(a)[0] - p(b)[0]) > 1.9;
  })!;
out = await must("edit_mesh", { name: "tabua", op: "loop_cut", edges: [longEdge], cuts: 3 });
assert.match(out, /Corte em loop em 4 face/);
assert.deepEqual(counts(await must("get_mesh", { name: "tabua" })), { v: 20, e: 36, f: 18, q: 18 }, "3 cortes no anel de 4 faces");

// Corte com posição: a 20% do primeiro vértice da aresta, igual no anel todo.
await must("add_shape", { name: "regua", shape: { type: "box", width: 2, height: 0.2, depth: 0.5 }, position: [2, 0.1, -2], flat: true });
mesh = await must("get_mesh", { name: "regua" });
const vpos = (text: string, v: number) => /\((.*)\)/.exec(new RegExp(`v${v} \\([^)]*\\)`).exec(text)![0])![1].split(", ").map(Number);
const [ea, eb] = /Arestas: (.*)/.exec(mesh)![1].split(" ").map((e) => e.split("-").map(Number)).find(([a, b]) => Math.abs(vpos(mesh, a)[0] - vpos(mesh, b)[0]) > 1.9)!;
const startX = vpos(mesh, ea)[0];
out = await must("edit_mesh", { name: "regua", op: "loop_cut", edges: [[ea, eb]], position: 0.2 });
const cutVerts = /vértices \[([^\]]*)\]/.exec(out)![1].split(", ").map(Number);
mesh = await must("get_mesh", { name: "regua" });
const xs = [...new Set(cutVerts.map((v) => Math.round(vpos(mesh, v)[0] * 1000) / 1000))];
assert.deepEqual(xs, [Math.round((startX + Math.sign(-startX) * 0.4) * 1000) / 1000], `corte a 20% da ponta, igual no anel todo (${xs})`);

// Extrusão pelas normais: as laterais de um cilindro crescem por igual (a região inteira não sai pra um lado só).
await must("add_shape", { name: "pilar", shape: { type: "cylinder", radiusTop: 0.3, radiusBottom: 0.3, height: 0.6, segments: 12 }, position: [0, 0.3, -2], flat: true });
const sides = await must("get_mesh", { name: "pilar", direction: [0, 1, 0], angle: 100, limit: 2000 });
const sideFaces = [...sides.matchAll(/f(\d+) \[[^\]]+\] centro \([^)]*\) normal \(([-\d.]+), ([-\d.]+), ([-\d.]+)\)/g)].filter((m) => Math.abs(Number(m[3])) < 0.01).map((m) => Number(m[1]));
assert.equal(sideFaces.length, 12, "12 faces na lateral do cilindro");
await must("edit_mesh", { name: "pilar", op: "extrude", faces: sideFaces, distance: 0.1, along_normals: true });
const pilar = /pilar \(malha editada de cylinder\).*tamanho \[([\d.]+), [\d.]+, ([\d.]+)\]/.exec(await must("describe_scene", { levels: 99 }))!;
assert.ok(Math.abs(Number(pilar[1]) - 0.8) < 0.01 && Math.abs(Number(pilar[2]) - Number(pilar[1])) < 0.01, `cilindro cresce por igual (${pilar[1]} x ${pilar[2]})`);

// Chanfro em todas as arestas de cima de uma caixa.
await must("add_shape", { name: "bloco", shape: { type: "box", width: 0.6, height: 0.6, depth: 0.6 }, position: [-2, 0.3, 0], flat: true });
mesh = await must("get_mesh", { name: "bloco" });
out = await must("edit_mesh", { name: "bloco", op: "bevel", faces: [faceUp(mesh)], width: 0.08 });
assert.match(out, /4 aresta\(s\) chanfrada\(s\)/);
assert.deepEqual(counts(await must("get_mesh", { name: "bloco" })), { v: 12, e: 20, f: 10, q: 10 }, "chanfro no topo: 4 faixas com cantos em meia-esquadria");
await must("add_shape", { name: "dado", shape: { type: "box", width: 0.5, height: 0.5, depth: 0.5 }, position: [-2, 0.25, -2], flat: true });
const all = /Arestas: (.*)/.exec(await must("get_mesh", { name: "dado" }))![1].split(" ").map((e) => e.split("-").map(Number));
await must("edit_mesh", { name: "dado", op: "bevel", edges: all, width: 0.06 });
const dado = counts(await must("get_mesh", { name: "dado" }));
assert.equal(dado.f, 26, "chanfro em todas as arestas: 6 faces + 12 faixas + 8 cantos, como no Blender");

// Espelhar: deforma um lado, espelha e o outro fica igual.
await must("add_shape", { name: "rosto", shape: { type: "sphere", radius: 0.4, segments: 16 }, position: [0, 0.5, 2], flat: false });
await must("deform_mesh", { name: "rosto", center: [0.3, 0.5, 2.25], radius: 0.25, offset: [0.12, 0, 0.1] });
await must("edit_mesh", { name: "rosto", op: "mirror", axis: "x", keep: "+" });
const rosto = /rosto \(malha editada de sphere\).*de \[([-\d.]+), [-\d.]+, [-\d.]+\] a \[([-\d.]+),/.exec(await must("describe_scene", { levels: 99 }))!;
assert.ok(Math.abs(Number(rosto[1]) + Number(rosto[2])) < 0.002, `espelhado fica simétrico (${rosto[1]} a ${rosto[2]})`);

// Subdividir só uma face, apagar, juntar, preencher, virar.
await must("add_shape", { name: "placa", shape: { type: "box", width: 1, height: 0.1, depth: 1 }, position: [2, 0.05, 2], flat: true });
mesh = await must("get_mesh", { name: "placa" });
out = await must("edit_mesh", { name: "placa", op: "subdivide", faces: [faceUp(mesh)] });
assert.equal(after(out).length, 4, "face de cima vira 4");
mesh = await must("get_mesh", { name: "placa" });
const f0 = faceUp(mesh);
out = await must("edit_mesh", { name: "placa", op: "delete", faces: [f0] });
assert.match(out, /1 face\(s\) apagada/);
mesh = await must("get_mesh", { name: "placa" });
const two = /Vértices:\n(v\d+)[^\n]*\n(v\d+)/.exec(mesh)!;
out = await must("edit_mesh", { name: "placa", op: "merge", vertices: [Number(two[1].slice(1)), Number(two[2].slice(1))] });
assert.match(out, /2 vértices juntados em 1/);
await must("add_shape", { name: "tri", shape: { type: "box", width: 0.3, height: 0.3, depth: 0.3 }, position: [-2, 0.15, 2] });
out = await must("edit_mesh", { name: "tri", op: "delete", faces: [faceUp(await must("get_mesh", { name: "tri" }))] });
mesh = await must("get_mesh", { name: "tri" });
const openVerts = [...mesh.matchAll(/v(\d+) \([-\d.]+, 0\.15, [-\d.]+\)/g)].map((m) => Number(m[1]));
assert.equal(openVerts.length, 4, "4 vértices na boca aberta");
out = await must("edit_mesh", { name: "tri", op: "fill", vertices: openVerts });
assert.match(out, /Face criada/);
assert.equal(counts(await must("get_mesh", { name: "tri" })).f, 6, "caixa fechada de novo");
await must("edit_mesh", { name: "tri", op: "flip", faces: [0] });

// Erros claros.
await mustFail("edit_mesh", { name: "cubo", op: "move", vertices: [99999], offset: [0, 1, 0] }, "não existe");
await mustFail("edit_mesh", { name: "cubo", op: "extrude", distance: 1 }, "Escolha faces");
await mustFail("edit_mesh", { name: "cubo", op: "move", vertices: [0] }, "offset");
const big = await must("get_mesh", { name: "rosto", limit: 10 });
assert.match(big, /Grande demais/);
assert.match(await must("get_mesh", { name: "rosto", direction: [0, 1, 0], angle: 10, limit: 2000 }), /o filtro pegou \d+ faces/);

await shoot("edicao", { views: ["iso"], width: 900, height: 700 });
const file = resolve("out/edicao.glb");
await must("export_glb", { path: file });
const { numErrors, numWarnings } = await validate(file);
console.log(`edição: .glb com ${numErrors ?? 0} erros e ${numWarnings} avisos`);
await client.close();
console.log("ok: modo de edição");
