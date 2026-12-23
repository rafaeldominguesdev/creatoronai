// Luzes: objeto da cena como os outros, fotos de noite, arquivo .glb com KHR_lights_punctual, e nada muda sem luz.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { connect, validate } from "./helpers.js";

const { client, call, must, mustFail, shoot } = await connect();
const photo = async (args: Record<string, unknown> = {}) => (await call("render_view", { views: ["iso"], width: 256, height: 256, ...args })).content[1].data!;
await mkdir("out", { recursive: true });

// Cena sem luz: o dia padrão é idêntico antes e depois de ligar e desligar a noite.
await must("add_shape", { name: "cubo", shape: { type: "box" }, position: [0, 0.5, 0] });
await must("add_shape", { name: "tampa", shape: { type: "box" }, position: [0, 1.5, 0] });
const day = await photo();
assert.match(await must("set_ambient", { night: true }), /noite/);
const dark = await photo();
assert.notEqual(dark, day);
await must("set_ambient", { night: false });
assert.equal(await photo(), day, "voltar pro dia deixa a foto igual");
assert.doesNotMatch(await must("describe_scene", { levels: 99 }), /Ambiente/);

// A luz não conta como peça, não muda a caixa de medidas nem o Otimizar.
const totals = (await must("describe_scene", { levels: 99 })).match(/Cena inteira:.*/)![0];
assert.match(await must("add_light", { type: "point", name: "lampada", position: [0, 9, 4] }), /^"lampada" criado/);
assert.equal((await must("describe_scene", { levels: 99 })).match(/Cena inteira:.*/)![0], totals);
assert.match(await must("describe_scene", { levels: 99 }), /- lampada \(ponto de luz\) pos \[0, 9, 4\], luz #ffb46b, força 12, alcance 12 m/);
assert.match(await must("remove_hidden_faces"), /^4 faces escondidas tiradas: de 24 pra 20/);
await must("undo");

// Muda, move, duplica, agrupa, desfaz.
await must("update_light", { name: "lampada", color: "#ff0000", power: 40 });
assert.match(await must("describe_scene", { target: "lampada" }), /#ff0000, força 40/);
await must("undo");
assert.match(await must("describe_scene", { target: "lampada" }), /#ffb46b, força 12/);
await must("redo");
await must("add_group", { name: "poste" });
await must("update_object", { name: "lampada", parent: "poste" });
await must("duplicate_object", { name: "poste", newName: "poste_2", position: [3, 0, 0] });
assert.match(await must("describe_scene", { target: "poste_2" }), /ponto de luz.*#ff0000, força 40/s);
await must("update_light", { name: "lampada (poste_2)", color: "#00ff00" });
assert.match(await must("describe_scene", { target: "lampada" }), /#ff0000/, "a cópia não mexe na original");
await mustFail("update_object", { name: "lampada", color: "#ffffff" }, "update_light");
await mustFail("update_light", { name: "cubo", power: 2 }, "não é uma luz");
await mustFail("add_prefab", { kind: "tree", light: true }, "tocha");

// Salvar e abrir trazem as luzes e a noite de volta.
await must("set_ambient", { night: true });
const path = resolve("out/luzes.creator");
await must("save_project", { path });
const kept = await must("describe_scene", { levels: 99 });
await must("new_project");
await must("add_shape", { name: "x", shape: { type: "box" } });
assert.doesNotMatch(await must("describe_scene", { levels: 99 }), /Ambiente/, "projeto novo começa de dia");
await must("undo");
assert.equal(await must("describe_scene", { levels: 99 }), "A cena está vazia.");
await must("open_project", { path });
assert.equal(await must("describe_scene", { levels: 99 }), kept);

// Foto só do alvo: a luz de fora continua iluminando.
await must("new_project");
await must("set_ambient", { level: 0 });
await must("add_shape", { name: "bola", shape: { type: "sphere", segments: 32 }, position: [0, 0.5, 0] });
await must("add_shape", { name: "suporte", shape: { type: "box", width: 0.2, height: 0.2, depth: 0.2 }, position: [2, 2, 2] });
const off = await photo({ target: "bola" });
await must("add_light", { type: "spot", name: "holofote", parent: "suporte", position: [0, 0, -0.3], point_to: "bola", power: 80 });
const on = await photo({ target: "bola" });
assert.notEqual(on, off, "a luz presa em outra peça ilumina o alvo");
assert.ok(on.length > off.length);
// Mais luzes com sombra do que a placa aguenta: as que passam ficam sem sombra, e a foto sai.
for (let i = 0; i < 12; i++) await must("add_light", { type: "point", position: [i - 6, 2, 3], shadow: true });
assert.ok((await photo()).length > 5000);

// As três luzes no arquivo, pra Godot conferir.
await must("new_project");
await must("add_shape", { name: "chao", shape: { type: "plane", width: 6, depth: 6 }, color: "#808080" });
await must("add_light", { type: "point", name: "brasa", position: [1, 1, 0], color: "#ff8000", power: 25, range: 9 });
await must("add_light", { type: "spot", name: "farol", position: [0, 3, 0], color: "#ffffff", power: 60, range: 15, angle: 50 });
await must("add_light", { type: "sun", name: "lua", color: "#9db8ff", power: 0.5 });
await must("set_ambient", { night: true });
await must("add_group", { name: "dentro" });
await must("add_prefab", { kind: "torch", name: "tocha", light: true, position: [-2, 0, 0], parent: "dentro" });
for (const light of [false, true]) {
  const file = resolve(light ? "out/luzes-leve.glb" : "out/luzes.glb");
  await must("export_glb", { path: file, light });
  const { json } = await validate(file);
  const lights = json.extensions.KHR_lights_punctual.lights;
  assert.deepEqual(lights.map((l: any) => [l.name, l.type, l.intensity, l.range]), [["brasa", "point", 25, 9], ["farol", "spot", 60, 15], ["lua", "directional", 0.5, undefined], ["tocha_luz", "point", 8, 9]]);
  assert.ok(Math.abs(lights[1].spot.outerConeAngle - (25 * Math.PI) / 180) < 1e-6);
  assert.equal(json.scenes[0].extras?.ambient, undefined, "a noite é só do app");
}

// Fogueira acesa à noite, num terreno com árvores.
await must("new_project");
await must("add_shape", { name: "chao", shape: { type: "plane", width: 16, depth: 16, segments: 90 }, color: "#6d9a48" });
await must("add_detail", { name: "chao", amount: 0.8, frequency: 0.12, octaves: 4, seed: 3 });
await must("set_texture", { name: "chao", kind: "grass", scale: 2 });
await must("add_group", { name: "fogueira" });
for (let i = 0; i < 6; i++) {
  const a = (i / 6) * Math.PI * 2;
  await must("add_shape", { name: `lenha_${i}`, parent: "fogueira", shape: { type: "cylinder", radiusTop: 0.05, radiusBottom: 0.07, segments: 7 }, color: "#5a3a20", flat: true, from: [Math.cos(a) * 0.5, 0.05, Math.sin(a) * 0.5], to: [Math.cos(a + 0.5) * 0.06, 0.45, Math.sin(a + 0.5) * 0.06] });
}
for (let i = 0; i < 9; i++) {
  const a = (i / 9) * Math.PI * 2;
  await must("add_shape", { name: `roda_${i}`, parent: "fogueira", shape: { type: "sphere", radius: 0.15, segments: 7 }, color: "#8b8d90", flat: true, position: [Math.cos(a) * 0.72, 0.05, Math.sin(a) * 0.72], rotation: [i * 40, i * 70, 0] });
}
for (const [i, [r, h, x, z, c, e]] of ([[0.2, 0.75, 0, 0, "#ff9a2e", "#ff6a12"], [0.12, 0.5, 0.14, 0.06, "#ffb03a", "#ff7a1a"], [0.11, 0.42, -0.12, 0.09, "#ffb03a", "#ff7a1a"], [0.09, 0.4, 0.02, -0.02, "#fff1b8", "#ffd070"]] as const).entries())
  await must("add_shape", { name: `chama_${i}`, parent: "fogueira", shape: { type: "cone", radius: r, height: h, segments: 7 }, color: c, emissive: e, flat: true, position: [x, 0.2 + h / 2, z] });
await must("add_light", { type: "point", name: "fogo", parent: "fogueira", position: [0, 0.95, 0], color: "#ff8a3c", power: 25, range: 14, shadow: true });
await must("update_object", { name: "fogueira", rest_on: "chao" });
await must("scatter", { name: "mata", target: "chao", items: [{ what: "tree", count: 7 }, { what: "pine", count: 8 }, { what: "rock", count: 6 }, { what: "bush", count: 4 }], clear: [{ around: "fogueira", margin: 1.2 }], seed: 6 });
await shoot("fogueira-dia", { views: ["iso"], width: 1024, height: 720 });
await must("set_ambient", { night: true });
await shoot("fogueira-noite", { views: ["iso", "top"], width: 1024, height: 720 });
await shoot("fogueira-perto", { views: ["iso"], target: "fogueira", width: 800, height: 600 });
await must("save_project", { path: resolve("out/fogueira.creator") });
await must("export_glb", { path: resolve("out/fogueira.glb") });
await validate(resolve("out/fogueira.glb"));

await client.close();
console.log("ok: luzes");
