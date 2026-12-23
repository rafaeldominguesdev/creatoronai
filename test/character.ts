// Boneco low-poly com esqueleto e animação de andar, do jeito que a IA montaria.
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { connect, validate } from "./helpers.js";

const { client, must, mustFail, shoot } = await connect();

await must("add_group", { name: "boneco" });

// Peças (o grupo está na origem, então posição local = mundo).
const skin = "#e0b48a";
const shirt = "#3d6fb0";
const pants = "#2f3a4a";
const parts: [string, [number, number, number], [number, number, number], string][] = [
  ["torso", [0.4, 0.55, 0.2], [0, 1.25, 0], shirt],
  ["cabeca", [0.25, 0.25, 0.25], [0, 1.67, 0], skin],
  ["braco_e", [0.1, 0.5, 0.1], [0.27, 1.2, 0], shirt],
  ["braco_d", [0.1, 0.5, 0.1], [-0.27, 1.2, 0], shirt],
  ["perna_e", [0.14, 0.85, 0.14], [0.1, 0.475, 0], pants],
  ["perna_d", [0.14, 0.85, 0.14], [-0.1, 0.475, 0], pants],
];
for (const [name, [width, height, depth], position, color] of parts) {
  await must("add_shape", { name, parent: "boneco", shape: { type: "box", width, height, depth }, position, color, flat: true });
}

// Ossos nas juntas, em cadeia a partir do quadril.
await must("add_bone", { name: "hips", parent: "boneco", position: [0, 0.9, 0] });
await must("add_bone", { name: "spine", parent: "hips", position: [0, 0.15, 0] });
await must("add_bone", { name: "neck", parent: "spine", position: [0, 0.47, 0] });
await must("add_bone", { name: "shoulder_l", parent: "spine", position: [0.27, 0.4, 0] });
await must("add_bone", { name: "shoulder_r", parent: "spine", position: [-0.27, 0.4, 0] });
await must("add_bone", { name: "leg_l", parent: "hips", position: [0.1, 0, 0] });
await must("add_bone", { name: "leg_r", parent: "hips", position: [-0.1, 0, 0] });
await mustFail("add_bone", { name: "perna esquerda", parent: "hips" }, "Nome de osso");

for (const [part, bone] of [
  ["torso", "spine"],
  ["cabeca", "neck"],
  ["braco_e", "shoulder_l"],
  ["braco_d", "shoulder_r"],
  ["perna_e", "leg_l"],
  ["perna_d", "leg_r"],
]) {
  await must("bind_to_bone", { target: part, bone });
}
await mustFail("bind_to_bone", { target: "torso", bone: "boneco" }, "não é um osso");

// Andar de 1s: pernas e braços em oposição, último quadro igual ao primeiro.
const swing = (amp: number) => [
  { time: 0, rotation: [0, 0, 0] },
  { time: 0.25, rotation: [amp, 0, 0] },
  { time: 0.5, rotation: [0, 0, 0] },
  { time: 0.75, rotation: [-amp, 0, 0] },
  { time: 1, rotation: [0, 0, 0] },
];
await must("add_animation", {
  name: "walk",
  duration: 1,
  tracks: [
    { bone: "leg_l", keyframes: swing(30) },
    { bone: "leg_r", keyframes: swing(-30) },
    { bone: "shoulder_l", keyframes: swing(-25) },
    { bone: "shoulder_r", keyframes: swing(25) },
  ],
});
await mustFail("add_animation", { name: "walk", duration: 1, tracks: [{ bone: "hips", keyframes: [{ time: 0, rotation: [0, 0, 0] }] }] }, "Já existe");
await mustFail("add_animation", { name: "x", duration: 1, tracks: [{ bone: "hips", keyframes: [{ time: 2, rotation: [0, 0, 0] }] }] }, "fora da animação");

const desc = await must("describe_scene", { levels: 99 });
assert.match(desc, /hips \(osso\)/);
assert.match(desc, /perna_e \(box\).*presa no osso leg_l/);
assert.match(desc, /walk: 1s, ossos leg_l, leg_r, shoulder_l, shoulder_r/);

// Medidas na pose: em 0.25s a perna esquerda gira 30° pra frente e o pé sobe.
const rest = await must("describe_scene", { animation: "walk", time: 0 });
assert.match(rest, /Ponto mais baixo: y = 0\.05\./);
const step = await must("describe_scene", { animation: "walk", time: 0.25 });
const legMin = Number(step.match(/- perna_e: de \[[^,]+, ([-\d.]+),/)![1]);
assert.ok(legMin > 0.1, `o pé da perna esquerda deveria subir no passo (y mínimo ${legMin})`);
await mustFail("describe_scene", { animation: "voar" }, "Não existe animação");
// O último instante da animação mostra a pose final, não volta pro começo.
await must("add_animation", { name: "kick", duration: 0.5, tracks: [{ bone: "leg_l", keyframes: [{ time: 0, rotation: [0, 0, 0] }, { time: 0.5, rotation: [80, 0, 0] }] }] });
const kickEnd = await must("describe_scene", { animation: "kick", time: 0.5 });
assert.ok(Number(kickEnd.match(/- perna_e: de \[[^,]+, ([-\d.]+),/)![1]) > 0.5, "no fim do chute a perna deveria estar levantada");
await must("delete_animation", { name: "kick" });

// Fotos: repouso com ossos, e o meio do passo de lado.
await shoot("boneco-repouso", { views: ["front", "iso"], bones: true });
await shoot("boneco-passo", { views: ["left"], animation: "walk", time: 0.25 });
await mustFail("render_view", { animation: "voar" }, "Não existe animação");

const out = resolve("out/boneco.glb");
await must("export_glb", { path: out });
const { numWarnings, json } = await validate(out);
assert.equal(json.skins?.length >= 1, true, "o .glb deveria ter esqueleto (skin)");
assert.equal(json.animations?.length, 1, "o .glb deveria ter 1 animação");
assert.equal(json.animations[0].name, "walk");
const animated = new Set(json.animations[0].channels.map((c: any) => json.nodes[c.target.node].name));
assert.deepEqual([...animated].sort(), ["leg_l", "leg_r", "shoulder_l", "shoulder_r"]);
const joints = json.skins[0].joints.map((i: number) => json.nodes[i].name);
assert.deepEqual(joints.sort(), ["hips", "leg_l", "leg_r", "neck", "shoulder_l", "shoulder_r", "spine"]);
assert.equal(json.skins.length, 1, "um esqueleto só pro personagem inteiro");
assert.equal(json.meshes.length, 1, "as peças do personagem viram uma malha só");
assert.equal(json.meshes[0].primitives.length, 3, "um desenho por material: as peças de material igual saem juntas");
console.log(`boneco: ${json.skins.length} skin(s), ${joints.length} ossos, animação walk com ${json.animations[0].channels.length} canais, ${numWarnings} avisos`);

// Renomear osso leva junto peças e animação; apagar osso tira as trilhas dele.
await must("update_object", { name: "leg_l", newName: "thigh_l" });
const renamed = await must("describe_scene", { levels: 99 });
assert.match(renamed, /perna_e \(box\).*presa no osso thigh_l/);
assert.match(renamed, /walk: 1s, ossos thigh_l, leg_r/);
await must("delete_object", { name: "shoulder_r" });
assert.match(await must("describe_scene", { levels: 99 }), /walk: 1s, ossos thigh_l, leg_r, shoulder_l\n|walk: 1s, ossos thigh_l, leg_r, shoulder_l$/m);

// Mexer na cena inteira com osso solto: a animação acompanha, e a cópia tem o próprio esqueleto.
await must("new_project", { discard: true });
await must("add_bone", { name: "raiz", position: [1, 0, 0] });
await must("add_shape", { name: "haste", shape: { type: "box", width: 0.2, height: 1, depth: 0.2 }, position: [1, 0.5, 0] });
await must("bind_to_bone", { target: "haste", bone: "raiz" });
await must("add_animation", { name: "sobe", duration: 1, tracks: [{ bone: "raiz", keyframes: [{ time: 0, position: [1, 0, 0] }, { time: 1, position: [1, 1, 0] }] }] });
await must("transform_objects", { move: [0, 0, 3], scale: 2, rotate: [0, 90, 0], pivot: [0, 0, 0] });
const fim = await must("describe_scene", { animation: "sobe", time: 1 });
assert.match(fim, /haste.*de \[-0\.2, 2, 0\.8\] a \[0\.2, 4, 1\.2\]/, fim);
const rep = await must("describe_scene", { levels: 99 });
assert.match(rep, /haste.*de \[-0\.2, 0, 0\.8\] a \[0\.2, 2, 1\.2\]/, rep);
await must("duplicate_objects", { newName: "outra" });
const dupla = await must("describe_scene", { target: "outra" });
assert.match(dupla, /presa no osso raiz_outra/, dupla);
assert.doesNotMatch(await must("describe_scene", { levels: 99 }), /escolhidos/);
await mustFail("transform_objects", {}, "Diga o que mudar");
await must("select_object", { name: "*" });
assert.match(await must("get_selection"), /Tudo selecionado/);

await client.close();
console.log("ok: boneco com esqueleto e animação");
