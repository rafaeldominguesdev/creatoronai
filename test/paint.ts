// Pintar: a malha não muda, a tinta aparece onde foi passada, e sobrevive a salvar, desfazer, copiar e espelhar.
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, validate } from "./helpers.js";

const { client, call, must, mustFail, shoot } = await connect();
const image = async (args: Record<string, unknown>) => (await call("render_view", { width: 400, height: 400, ...args })).content.find((c) => c.type === "image")!.data!;

await must("add_shape", { name: "cubo", shape: { type: "box" }, position: [0, 0.5, 0], color: "#e8e2d4" });
await must("add_shape", { name: "bola", shape: { type: "sphere", radius: 0.5 }, position: [1.5, 0.5, 0], color: "#4a7fb0" });
await must("add_shape", { name: "tabua", shape: { type: "box", depth: 0.02 }, position: [3, 0.5, 0], color: "#ffffff" });
await must("set_texture", { name: "tabua", kind: "planks", color: "#a9743f", color2: "#5f3d1f", scale: 0.6 });
await must("add_shape", { name: "ferro", shape: { type: "box" }, position: [4.5, 0.5, 0] });
await must("set_smart_material", { name: "ferro", preset: "painted_metal" });

// Um pinguinho primeiro: a textura já fica na imagem da peça, e só a tinta nova pode mudar a foto.
await must("paint_strokes", { strokes: [{ name: "tabua", points: [[2.55, 0.05, 0.01]], size: 0.02, color: "#d62828" }] });
const back = await image({ views: ["back"], target: "tabua" });
const tris = (t: string) => t.match(/[\d.]+ triângulos/g)!.join();
const before = tris(await must("describe_scene", { levels: 99 }));
await must("paint_strokes", {
  strokes: [
    { name: "cubo", points: [[-0.3, 0.7, 0.5], [0.3, 0.7, 0.5]], size: 0.08, color: "#ff5b1f" },
    { name: "cubo", points: [[-0.2, 0.35, 0.5]], size: 0.09, color: "#1c1c1f" },
    { name: "cubo", points: [[0.2, 0.35, 0.5]], size: 0.15, color: "#2f6fb0", soft: 1 },
    { name: "bola", points: [[1.1, 0.5, 0.4], [1.5, 0.6, 0.5], [1.9, 0.5, 0.4]], size: 0.07, color: "#ffffff" },
    { name: "tabua", points: [[2.7, 0.2, 0.01], [3.3, 0.8, 0.01]], size: 0.06, color: "#d62828" },
    { name: "tabua", points: [[2.7, 0.8, 0.01], [3.3, 0.2, 0.01]], size: 0.06, color: "#d62828" },
    { name: "tabua", points: [[3, 0.5, 0.01]], size: 0.05, erase: true },
    { name: "ferro", points: [[4.2, 0.3, 0.5], [4.8, 0.7, 0.5]], size: 0.1, color: "#f2c230" },
  ],
});
const text = await must("describe_scene", { levels: 99 });
assert.equal(tris(text), before, "pintar não muda os triângulos");
assert.match(text, /pintada à mão \(3 traços\)/);
await shoot("tabua", { views: ["back"], target: "tabua" });
await shoot("pintura", { views: ["front", "iso"], width: 1024, height: 500 });
assert.equal(await image({ views: ["back"], target: "tabua" }), back, "a tinta não passa pro outro lado da tábua");

const painted = await image({ views: ["front"], target: "cubo" });
await must("undo");
assert.notEqual(await image({ views: ["front"], target: "cubo" }), painted);
await must("redo");
assert.equal(await image({ views: ["front"], target: "cubo" }), painted, "refazer traz a mesma pintura");

const file = join(tmpdir(), `pintura-${process.pid}.creator`);
await must("save_project", { path: file });
await must("clear_paint", { name: "cubo" });
await mustFail("clear_paint", { name: "cubo" }, "não tem pintura");
await must("open_project", { path: file, discard: true });
assert.equal(await image({ views: ["front"], target: "cubo" }), painted, "abrir o projeto traz a pintura");

await mustFail("paint_strokes", { strokes: [{ name: "cubo", points: [[9, 9, 9]], size: 0.1 }] }, "Nenhum traço encostou");
await must("mirror", { name: "cubo", axis: "x", mode: "copy" });

for (const light of [false, true]) {
  const out = join(tmpdir(), `pintura-${process.pid}-${light}.glb`);
  await must("export_glb", { path: out, light });
  const { json, info } = await validate(out);
  assert.ok(json.images.length >= 4, "a pintura vai como imagem");
  assert.ok(!JSON.stringify(json).includes('"paint"') && !JSON.stringify(json).includes('"detail"'), "a receita não vai no arquivo");
  console.log(light ? "leve" : "normal", info.totalTriangleCount, "triângulos,", json.images.length, "imagens");
}
await client.close();
console.log("ok: pintar");
