// Biblioteca: todos os modelos prontos numa cena, foto, exportação e animações.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { connect, validate } from "./helpers.js";

const { client, must, mustFail, shoot } = await connect();
const kinds = ["tree", "pine", "rock", "bush", "house", "crate", "barrel", "chest", "torch", "fence", "sword", "shield", "mushroom", "character"];
const t0 = Date.now();
for (const [i, kind] of kinds.entries()) {
  const x = (i % 5) * 3 - 6;
  const z = Math.floor(i / 5) * 3.5 - 3.5;
  const out = await must("add_prefab", { kind, position: [x, 0, z], seed: i + 1 });
  assert.match(out, /^Criado "/);
}
await must("add_prefab", { kind: "rock", position: [7, 0, 0], seed: 9 });
const terrain = await must("add_prefab", { kind: "terrain", position: [0, -0.6, -14], seed: 3 });
assert.match(terrain, /Criado "terreno"/);
assert.match(await must("describe_scene", { levels: 99 }), /terreno_chao \(malha editada de plane\).*18\.432 triângulos/);
await must("add_prefab", { kind: "character", position: [8, 0, 3] });
const scene = await must("describe_scene", { levels: 99 });
assert.match(scene, /- pedra\.001 /, "segunda pedra ganha nome livre");
assert.match(scene, /^- walk: 1s/m);
assert.match(scene, /^- open: 1.2s/m);
assert.match(scene, /^- personagem_001_walk: 1s/m, "segundo personagem não briga pelo nome da animação");
await mustFail("add_prefab", { kind: "dragao" }, "Invalid");
await shoot("biblioteca", { views: ["iso"], width: 1024, height: 680 });
const file = resolve("out/biblioteca.glb");
await must("export_glb", { path: file });
const { json, numWarnings } = await validate(file);
console.log(`biblioteca: ${kinds.length + 2} modelos em ${Date.now() - t0} ms, ${json.animations?.length} animações, ${json.images?.length} imagens, ${numWarnings} avisos`);
// Pintas do cogumelo ficam à mostra em cima do chapéu.
await must("new_project", { discard: true });
await must("add_prefab", { kind: "mushroom", name: "cogumelo" });
await shoot("cogumelo", { views: ["iso"], width: 600, height: 600 });
assert.doesNotMatch(await must("remove_hidden_faces"), /apagadas/, "nenhuma pinta está enterrada");

await client.close();
console.log("ok: biblioteca");
