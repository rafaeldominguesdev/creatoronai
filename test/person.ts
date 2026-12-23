// Pessoa da biblioteca: tamanho pedido, poses extremas, animações com o pé no chão, projeto e exportação.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { connect, validate } from "./helpers.js";

const { client, must, mustFail, shoot } = await connect();
const t0 = Date.now();
const made = await must("add_prefab", { kind: "person" });
const ms = Date.now() - t0;
assert.match(made, /^Criado "pessoa" \(Pessoa\)/);
assert.match(made, /: tamanho \[[\d.]+, 1\.7[45]/, "1,75 m de altura");
const list = await must("describe_scene", { levels: 99 });
for (const n of ["pele", "camisa", "calca", "sapatos"]) assert.match(list, new RegExp(`pessoa_${n} .*pele que dobra no esqueleto pessoa_hips`));
for (const b of ["neck", "head", "forearm_l", "hand_r", "shin_l", "foot_r", "toes_l", "clavicle_r"]) assert.match(list, new RegExp(`pessoa_${b} \\(osso\\)`));
for (const a of ["idle", "walk", "run"]) assert.match(list, new RegExp(`^- ${a}: `, "m"));

const pose = async (animation: string, time: number, part: string) => {
  const text = await must("describe_scene", { animation, time, target: part });
  const m = /: de \[([^\]]+)\] a \[([^\]]+)\]/.exec(text)!;
  return { lo: m[1].split(",").map(Number), hi: m[2].split(",").map(Number), low: Number(/baixo: y = (-?[\d.]+)\./.exec(text)![1]) };
};
for (const [a, time] of [["idle", 3], ["walk", 1.05], ["run", 0.68]] as const) {
  for (let i = 0; i <= 12; i++) {
    const { low } = await pose(a, (time * i) / 12, "pessoa");
    assert.ok(low > -0.012, `${a}: o pé afunda ${low}`);
    if (a !== "run") assert.ok(low < 0.012, `${a}: o pé de apoio sai do chão (${low})`);
  }
}

// Joelho a 90 graus e braço pra cima.
await must("add_animation", {
  name: "extrema",
  duration: 1,
  tracks: [
    ["thigh_l", [-90, 0, 0]],
    ["shin_l", [90, 0, 0]],
    ["clavicle_l", [0, 0, 30]],
    ["upper_arm_l", [0, 0, 105]],
    ["forearm_r", [-90, 0, 0]],
  ].map(([b, rotation]) => ({ bone: `pessoa_${b}`, keyframes: [{ time: 0, rotation }] })),
});
assert.ok((await pose("extrema", 0, "pessoa_pele")).hi[1] > 1.95, "a mão passa da cabeça");
assert.ok((await pose("extrema", 0, "pessoa_calca")).hi[2] > 0.42, "o joelho vai pra frente");
await shoot("pessoa-extrema", { views: ["front", "right", "iso"], animation: "extrema", time: 0, height: 700 });
await shoot("pessoa", { views: ["front", "right", "iso"], animation: "idle", time: 0, height: 700 });
await must("delete_animation", { name: "extrema" });

// Salvar, abrir e copiar.
const before = JSON.stringify(await pose("walk", 0.3, "pessoa_calca"));
const saved = resolve("out/pessoa.creator");
await must("save_project", { path: saved });
await must("new_project");
await must("open_project", { path: saved });
assert.equal(JSON.stringify(await pose("walk", 0.3, "pessoa_calca")), before);

const file = resolve("out/pessoa.glb");
await must("export_glb", { path: file });
const { json, info, numWarnings } = await validate(file);
assert.equal(json.skins.length, 2);
assert.equal(json.meshes.length, 2, "corpo, e rosto que se mexe");
assert.deepEqual(json.animations.map((a: any) => a.name.replace("-loop", "")), ["idle", "walk", "run"]);
assert.ok(info.totalTriangleCount < 18000, `${info.totalTriangleCount} triângulos`);

// As escolhas valem, e cor errada é recusada.
await must("new_project");
const boy = await must("add_prefab", { kind: "person", name: "crianca", look: { height: 1.2, build: "slim", shirt: "#3f7f6b" } });
assert.match(boy, /tamanho \[[\d.]+, 1\.(19|2)/);
assert.match(await must("describe_scene", { levels: 99 }), /crianca_camisa .*cor #3f7f6b/);
await must("add_prefab", { kind: "person", name: "forte", position: [1.5, 0, 0], look: { height: 1.95, build: "strong" } });
for (const kind of ["jump", "attack", "hurt", "fall", "wave"]) assert.doesNotMatch(await must("add_ready_animation", { target: "forte", kind }), /Faltaram/);
await mustFail("add_prefab", { kind: "person", look: { skin: "azul" } }, "cor em hex");
await client.close();
console.log(`ok: pessoa pronta em ${ms} ms, ${info.totalTriangleCount} triângulos, ${numWarnings} avisos no .glb`);
