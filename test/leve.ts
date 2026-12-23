// Versão leve com material inteligente: um baú animado vira poucas malhas com uma imagem dividida, abaixo de 2 MB.
import assert from "node:assert/strict";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { connect, validate } from "./helpers.js";

const { client, must } = await connect();
const meshes = (json: any) => json.nodes.filter((n: any) => n.mesh !== undefined);

async function both(name: string) {
  const [full, light] = [resolve(`out/${name}.glb`), resolve(`out/${name}-leve.glb`)];
  await must("export_glb", { path: full });
  const text = await must("export_glb", { path: light, light: true });
  const [a, b] = [await validate(full), await validate(light)];
  return { a, b, text, bytes: [(await stat(full)).size, (await stat(light)).size] };
}

// Baú da biblioteca com desgaste em todas as peças, com a tampa presa no osso.
await must("add_prefab", { kind: "chest", name: "bau" });
const names = [...(await must("describe_scene", { levels: 99 })).matchAll(/- (\S+) \((?:box|cylinder|extrude|torus|malha)[^\n]*/g)].map((m) => m[1]);
assert.ok(names.length >= 5, `peças do baú: ${names}`);
for (const [i, n] of names.entries()) await must("set_smart_material", { name: n, preset: i % 3 ? "old_wood" : "rusty_iron" });
const chest = await both("bau-pintado");
assert.ok(chest.bytes[1] < 2_000_000 && chest.bytes[1] < chest.bytes[0] / 3, `${chest.bytes}`);
assert.ok(meshes(chest.b.json).length <= 3, `${meshes(chest.b.json).length} malhas`);
assert.equal(chest.b.json.images.length, 3, "uma cor, uma aspereza/metal e um relevo pra todas");
assert.match(chest.text, new RegExp(`malhas viraram ${meshes(chest.b.json).length},`));
assert.equal(chest.b.json.animations[0].name, "open");
assert.ok(chest.b.json.skins.length >= 1, "a tampa continua presa no osso");

// A cena não muda, e a exportação normal também não.
assert.match(await must("describe_scene", { levels: 99 }), new RegExp(`${names[0]}.*material inteligente`));
const again = await validate(resolve("out/bau-pintado.glb"));
assert.equal(meshes(again.json).length, meshes(chest.a.json).length);

// Personagem solto na cena (osso sem grupo) e peça espelhada.
await must("clear_scene");
await must("add_bone", { name: "raiz" });
await must("add_bone", { name: "braco", parent: "raiz", position: [0, 1, 0] });
for (const [i, bone] of ["raiz", "braco", "braco"].entries()) {
  await must("add_shape", { name: `parte${i}`, shape: { type: "box", width: 0.4, height: 0.4, depth: 0.4 }, position: [0, 0.3 + i * 0.5, 0] });
  await must("bind_to_bone", { target: `parte${i}`, bone });
  await must("set_smart_material", { name: `parte${i}`, preset: "painted_metal" });
}
await must("add_animation", { name: "gira", duration: 1, tracks: [{ bone: "braco", keyframes: [{ time: 0, rotation: [0, 0, 0] }, { time: 0.25, rotation: [0, 0, 60] }, { time: 1, rotation: [0, 0, 0] }] }] });
await must("add_group", { name: "placas" });
await must("add_shape", { name: "p1", parent: "placas", shape: { type: "box", width: 0.5, height: 0.1, depth: 0.3 }, position: [1.5, 0.05, 0] });
await must("add_shape", { name: "p2", parent: "placas", shape: { type: "cone", radius: 0.2, height: 0.4 }, position: [2.2, 0.2, 0], scale: [-1, 1, 1] });
await must("set_smart_material", { name: "placas", preset: "mossy_stone" });
// A mesma textura comum em duas peças: uma malha.
await must("add_group", { name: "muro" });
for (const i of [0, 1]) await must("add_shape", { name: `m${i}`, parent: "muro", shape: { type: "box" }, position: [-2 - i * 1.5, 0.5, 0] });
await must("set_texture", { name: "muro", kind: "brick" });
const mixed = await both("mistura");
assert.equal(meshes(mixed.b.json).length, 3, "personagem, placas e muro");
assert.equal(mixed.b.json.images.length, 9);
assert.equal(mixed.b.json.skins.length, 1);

await client.close();
console.log(`ok: versão leve pintada, baú de ${Math.round(chest.bytes[0] / 1024)} KB pra ${Math.round(chest.bytes[1] / 1024)} KB em ${meshes(chest.b.json).length} malhas`);
