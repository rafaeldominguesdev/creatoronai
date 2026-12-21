// Sobe o servidor como o Claude Code sobe, monta uma espada e valida o .glb.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import validator from "gltf-validator";

const client = new Client({ name: "teste", version: "0.0.0" });
await client.connect(
  new StdioClientTransport({
    command: "node_modules/.bin/electron",
    args: ["dist/main.js"],
    env: { ...(process.env as Record<string, string>), CREATORONAI_HEADLESS: "1" },
    stderr: "ignore",
  }),
);

async function call(name: string, args: Record<string, unknown> = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0].text;
  return { text, isError: Boolean(res.isError) };
}

async function must(name: string, args: Record<string, unknown> = {}) {
  const r = await call(name, args);
  assert.equal(r.isError, false, `${name} falhou: ${r.text}`);
  return r.text;
}

async function mustFail(name: string, args: Record<string, unknown>, contains: string) {
  const r = await call(name, args);
  assert.equal(r.isError, true, `${name} deveria falhar`);
  assert.match(r.text, new RegExp(contains), r.text);
}

async function validate(path: string) {
  const report = await validator.validateBytes(new Uint8Array(await readFile(path)));
  const { numErrors, numWarnings } = report.issues;
  if (numErrors > 0) console.log(JSON.stringify(report.issues.messages, null, 2));
  assert.equal(numErrors, 0, `${path}: ${numErrors} erros no validador glTF`);
  return { numWarnings, info: report.info };
}

const tools = (await client.listTools()).tools.map((t) => t.name);
for (const t of ["add_shape", "add_group", "update_object", "duplicate_object", "delete_object", "clear_scene", "describe_scene", "export_glb", "render_view"]) {
  assert.ok(tools.includes(t), `falta a ferramenta ${t}`);
}

// Espada low-poly: lâmina extrudada, guarda, cabo torneado e pomo.
await must("add_group", { name: "espada" });
await must("add_shape", {
  name: "lamina",
  parent: "espada",
  shape: { type: "extrude", points: [[-0.04, 0], [0.04, 0], [0.04, 0.7], [0, 0.8], [-0.04, 0.7]], depth: 0.015, bevel: 0.003 },
  color: "#c8ccd4",
  metalness: 0.9,
  roughness: 0.3,
  flat: true,
  position: [0, 0.03, 0],
});
await must("add_shape", { name: "guarda", parent: "espada", shape: { type: "box", width: 0.24, height: 0.03, depth: 0.04 }, color: "#8a6a2f", metalness: 0.6, flat: true });
await must("add_shape", {
  name: "cabo",
  parent: "espada",
  shape: { type: "lathe", points: [[0.018, 0], [0.022, 0.06], [0.018, 0.14]], segments: 8 },
  color: "#4a2c1a",
  flat: true,
  position: [0, -0.155, 0],
});
await must("add_shape", { name: "pomo", parent: "espada", shape: { type: "sphere", radius: 0.03, segments: 8 }, color: "#8a6a2f", metalness: 0.6, flat: true, position: [0, -0.17, 0] });

// Formas que a espada não usa, só pra garantir que todas exportam.
await must("add_shape", { name: "cilindro", shape: { type: "cylinder" }, position: [2, 0, 0] });
await must("add_shape", { name: "cone", shape: { type: "cone" }, position: [3, 0, 0] });
await must("add_shape", { name: "rosca", shape: { type: "torus" }, position: [4, 0, 0] });
await must("add_shape", { name: "capsula", shape: { type: "capsule" }, position: [5, 0, 0] });

await must("update_object", { name: "cone", rotation: [0, 0, 90], color: "#ff0000", newName: "cone-deitado" });
await must("duplicate_object", { name: "espada", newName: "espada-2", position: [1, 0, 0] });
await must("update_object", { name: "cilindro", parent: "espada-2" });

const desc = await must("describe_scene");
assert.match(desc, /lamina \(extrude\)/);
assert.match(desc, /cone-deitado \(cone\).*rot \[0, 0, 90\]°/);
assert.match(desc, /lamina \(espada-2\)/);
assert.match(desc, /  - cilindro/, "cilindro deveria estar dentro de espada-2");
// A lâmina vai de y=0.03 até 0.83 (com chanfro um pouco mais).
assert.match(desc, /lamina \(extrude\).*tamanho \[0\.08\d*, 0\.80\d*/);

// Erros que a IA precisa entender.
await mustFail("add_shape", { name: "lamina", shape: { type: "box" } }, "Já existe");
await mustFail("update_object", { name: "nao-existe", position: [0, 0, 0] }, "Não existe");
await mustFail("update_object", { name: "espada", parent: "lamina" }, "dentro dele mesmo");
await mustFail("update_object", { name: "espada", color: "#fff" }, "grupo");
await mustFail("add_shape", { name: "x", shape: { type: "extrude", points: [[0, 0], [1, 0]] } }, "");

const tudo = resolve("out/teste-formas.glb");
await must("export_glb", { path: tudo });
const r1 = await validate(tudo);
console.log(`formas: ${r1.info?.totalVertexCount} vértices, ${r1.info?.materialCount} materiais, ${r1.numWarnings} avisos`);

await must("delete_object", { name: "espada-2" });
for (const n of ["cone-deitado", "rosca", "capsula"]) await must("delete_object", { name: n });
const soEspada = await must("describe_scene");

// Olho da IA: fotos da espada inteira e só da lâmina.
const shot = await client.callTool({ name: "render_view", arguments: { views: ["iso", "front", "top"], width: 384, height: 384 } });
assert.equal(shot.isError, undefined, JSON.stringify(shot.content));
const images = (shot.content as { type: string; data?: string }[]).filter((c) => c.type === "image");
assert.equal(images.length, 3, "deveria vir uma imagem por vista");
for (const [i, img] of images.entries()) {
  const png = Buffer.from(img.data!, "base64");
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.equal(png.readUInt32BE(16), 384, "largura do PNG");
  await writeFile(resolve(`out/render-${["iso", "front", "top"][i]}.png`), png);
}
const lamina = await client.callTool({ name: "render_view", arguments: { views: ["front"], target: "lamina" } });
assert.equal(lamina.isError, undefined, JSON.stringify(lamina.content));
await writeFile(resolve("out/render-lamina.png"), Buffer.from((lamina.content as any)[1].data, "base64"));
await mustFail("render_view", { target: "fantasma" }, "Não existe");
console.log("renders gravados em out/render-*.png");
assert.doesNotMatch(soEspada, /espada-2|cilindro/);
const espada = resolve("out/espada.glb");
await must("export_glb", { path: espada });
const r2 = await validate(espada);
console.log(`espada: ${r2.info?.totalVertexCount} vértices, ${r2.info?.materialCount} materiais, ${r2.numWarnings} avisos`);
console.log(soEspada);

await must("clear_scene");
assert.equal(await must("describe_scene"), "A cena está vazia.");
await mustFail("render_view", {}, "vazia");

await client.close();
console.log("\nok: todos os testes passaram");
