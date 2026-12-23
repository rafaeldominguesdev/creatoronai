// Animações prontas em esqueletos diferentes: ciclo fechado, pé no chão sem patinar, e aviso dos ossos que faltam.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { connect, validate } from "./helpers.js";
import { stickman } from "./rigs.js";

const { client, must, mustFail, shoot } = await connect();
type Box = { lo: number[]; hi: number[] };
const pose = async (animation: string, time: number, target: string) => {
  const text = await must("describe_scene", { animation, time, target });
  const parts = new Map<string, Box>();
  for (const m of text.matchAll(/^- (.+): de \[([^\]]+)\] a \[([^\]]+)\]$/gm)) parts.set(m[1], { lo: m[2].split(",").map(Number), hi: m[3].split(",").map(Number) });
  return { parts, low: Number(/Ponto mais baixo: y = (-?[\d.]+)\./.exec(text)![1]), high: Number(/Ponto mais alto: y = (-?[\d.]+)\./.exec(text)![1]) };
};
const info = (text: string) => ({ name: /"([^"]+)"/.exec(text)![1], time: Number(/: ([\d.]+)s/.exec(text)![1]), pace: Number(/a ([\d.]+) m\/s/.exec(text)?.[1]) });
const kinds = ["idle", "walk", "run", "jump", "attack", "hurt", "fall", "wave", "crouch", "roll", "swim", "sit", "aim", "block"];

// Três corpos: nomes em português com braço caído; inglês em T com perna curta; pernudo virado pro lado.
const bodies = [
  { group: "ana", lang: "pt" as const, shape: {}, at: [0, 0, 0], turn: 0 },
  { group: "bob", lang: "en" as const, shape: { drop: 0, leg: 0.6, arm: 1.3 }, at: [3, 0, 0], turn: 0 },
  { group: "lia", lang: "pt" as const, shape: { drop: 80, leg: 1.4, torso: 0.8 }, at: [0, 0.5, 3], turn: 0 },
];
for (const [n, b] of bodies.entries()) {
  // Os nomes em português do primeiro e do terceiro são iguais: um de cada vez na cena.
  if (n === 2) await must("new_project");
  await stickman(must, b.group, b.lang, b.shape, b.at, b.turn);
  const floor = b.at[1];
  for (const kind of kinds) {
    const text = await must("add_ready_animation", { target: b.group, kind });
    assert.doesNotMatch(text, /Faltaram/, text);
    const a = info(text);
    const first = await pose(a.name, 0, b.group);
    const last = await pose(a.name, a.time, b.group);
    if (kind !== "fall") {
      for (const [part, box] of first.parts) for (const c of [0, 1, 2]) assert.ok(Math.abs(box.lo[c] - last.parts.get(part)!.lo[c]) < 0.002, `${b.group} ${kind}: ${part} não volta ao começo`);
    } else {
      assert.ok(last.high < floor + first.high * 0.45, "no fim da queda está deitado");
    }
    let worst = 0;
    for (let i = 0; i <= 16; i++) worst = Math.min(worst, (await pose(a.name, (a.time * i) / 16, b.group)).low - floor);
    // Nadando não há chão: braço comprido passa dele.
    assert.ok(kind === "swim" || worst > -0.012, `${b.group} ${kind}: afunda ${worst} m no chão`);
    if (kind !== "walk" && kind !== "run") continue;
    // Pé de apoio: enquanto está deitado no chão, anda pra trás na velocidade informada.
    let steps = 0;
    const N = 60;
    let prev: Box | null = null;
    for (let i = 0; i <= N; i++) {
      const box = (await pose(a.name, (a.time * i) / N, `${b.group}_pe_l`)).parts.get(`${b.group}_pe_l`)!;
      const flat = box.lo[1] - floor < 0.004 && box.hi[1] - box.lo[1] < 0.084;
      if (flat && prev) {
        const v = ((prev.lo[2] - box.lo[2]) * N) / a.time;
        assert.ok(Math.abs(v - a.pace) < a.pace * 0.2 + 0.05, `${b.group} ${kind}: pé a ${v.toFixed(2)} m/s, personagem a ${a.pace}`);
        steps++;
      }
      prev = flat ? box : null;
    }
    assert.ok(steps >= (kind === "walk" ? 8 : 4), `${b.group} ${kind}: só ${steps} quadros com o pé no chão`);
  }
  await shoot(`pronta-${b.group}`, { views: ["right"], target: b.group, animation: b.lang === "en" ? `${b.group}_walk` : "walk", time: 0 });
  if (n === 1) {
    const list = await must("describe_scene", { levels: 99 });
    assert.match(list, /^- walk: 1.05s, ossos quadril/m);
    assert.match(list, /^- bob_walk: 1.05s, ossos Hips/m, "o segundo personagem não troca a animação do primeiro");
  }
}
// Velocidade e intensidade; pedir de novo troca.
const fast = await must("add_ready_animation", { target: "lia", kind: "walk", speed: 2, intensity: 0.5 });
assert.match(fast, /"walk" trocada \(Andar\): 0\.525s/);
const file = resolve("out/prontas.glb");
await must("export_glb", { path: file });
assert.equal((await validate(file)).json.animations.length, kinds.length);

// Personagem antigo da biblioteca: sem joelho nem pé, anda mesmo assim e avisa.
await must("new_project");
await must("add_prefab", { kind: "character" });
const old = await must("add_ready_animation", { target: "personagem", kind: "walk", name: "andar" });
assert.match(old, /"andar" criada.*Faltaram ossos.*joelho \(canela\), pé, cotovelo/s);
for (let i = 0; i <= 12; i++) {
  const low = (await pose("andar", (1.05 * i) / 12, "personagem")).low;
  assert.ok(Math.abs(low - 0.05) < 0.012, `sem joelho, o pé de apoio fica no chão (${low})`);
}
await mustFail("add_ready_animation", { target: "personagem", kind: "voar" }, "Invalid");

// Ossos sem nome útil: acha pela posição. Esqueleto que não é gente: erro que ensina.
await must("new_project");
await must("add_group", { name: "x" });
await must("add_bone", { name: "b0", parent: "x", position: [0, 1, 0] });
await must("add_bone", { name: "b1", parent: "b0", position: [0, 0.4, 0] });
await mustFail("add_ready_animation", { target: "x", kind: "walk" }, "não achei coxa.*thigh_l");
for (const [i, s] of [[1, 1], [2, -1]]) {
  await must("add_bone", { name: `c${i}`, parent: "b0", position: [0.1 * s, 0, 0] });
  await must("add_bone", { name: `d${i}`, parent: `c${i}`, position: [0, -0.45, 0] });
  await must("add_bone", { name: `f${i}`, parent: `d${i}`, position: [0, -0.45, 0] });
  await must("add_bone", { name: `g${i}`, parent: "b1", position: [0.2 * s, 0, 0] });
  await must("add_bone", { name: `h${i}`, parent: `g${i}`, position: [0.25 * s, 0, 0] });
}
await must("add_bone", { name: "b2", parent: "b1", position: [0, 0.15, 0] });
assert.doesNotMatch(await must("add_ready_animation", { target: "x", kind: "walk" }), /Faltaram/);

await client.close();
console.log("ok: animações prontas em esqueletos diferentes");
