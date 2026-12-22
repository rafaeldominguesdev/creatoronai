// Mão e pé que seguem um alvo, cauda, olhar, e edição dos quadros-chave.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { connect, validate } from "./helpers.js";
import { stickman } from "./rigs.js";

const { client, must, mustFail, shoot } = await connect();
const rig = async (target: string, animation?: string, time = 0) => {
  const text = await must("get_rig", { target, animation, time });
  const out: Record<string, number[]> = {};
  for (const m of text.matchAll(/^- (\w+):.*?(?:palma|sola|osso \S+) em \[([^\]]+)\]/gm)) out[m[1]] = m[2].split(",").map(Number);
  return out;
};
const far = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]));

await must("add_prefab", { kind: "person" });
const rest = await rig("pessoa");
assert.ok(rest.left_hand[0] > 0.3 && rest.right_hand[0] < -0.3 && Math.abs(rest.left_foot[1]) < 0.01, JSON.stringify(rest));

// Mão num ponto exato, com a animação criada na hora.
const spot = [-0.25, 1.25, 0.4];
const text = await must("pose_ik", { target: "pessoa", animation: "pegar", time: 0.5, goals: [{ limb: "right_hand", at: spot }, { limb: "head", at: spot }] });
assert.match(text, /"pegar" criada/);
assert.ok(far((await rig("pessoa", "pegar", 0.5)).right_hand, spot) < 0.003, "a palma chega no alvo");
assert.ok(far((await rig("pessoa", "pegar", 0)).right_hand, rest.right_hand) < 0.003, "e sai do repouso");
await shoot("ik-pegar", { views: ["front", "right"], animation: "pegar", time: 0.5, height: 640 });
assert.match(await must("pose_ik", { target: "pessoa", animation: "longe", goals: [{ limb: "left_hand", at: [3, 1, 0] }] }), /não alcança o alvo: faltaram \d/);

// Pé preso no chão enquanto a animação pronta segue, e a emenda do ciclo continua fechada.
const plant = [0.12, 0, 0.1];
await must("pose_ik", { target: "pessoa", animation: "idle", time: 1, until: 2, goals: [{ limb: "left_foot", at: plant }] });
for (const t of [1, 1.27, 1.6, 2]) assert.ok(far((await rig("pessoa", "idle", t)).left_foot, plant) < 0.004, `pé preso em ${t}`);
assert.ok(far((await rig("pessoa", "idle", 0)).left_foot, (await rig("pessoa", "idle", 3)).left_foot) < 0.002);

// Agachar com os pés no lugar: o joelho vai pra frente, e bend_to manda no cotovelo.
await must("edit_animation", { name: "agacha", op: "set_key", target: "pessoa", time: 0 });
await must("edit_animation", { name: "agacha", op: "set_key", time: 1, keys: [{ bone: "pessoa_hips", position: [0, 0.6, 0] }] });
await must("pose_ik", { target: "pessoa", animation: "agacha", time: 1, goals: [{ limb: "left_foot", at: rest.left_foot, turn: [0, 0, 0] }, { limb: "right_foot", at: rest.right_foot, turn: [0, 0, 0] }, { limb: "left_hand", at: [0.3, 0.7, 0.35], bend_to: [1.5, 0.9, 0] }] });
const low = await rig("pessoa", "agacha", 1);
assert.ok(far(low.left_foot, rest.left_foot) < 0.004 && far(low.right_foot, rest.right_foot) < 0.004, JSON.stringify(low));
const knee = /pessoa_calca: de \[[^\]]+\] a \[([^\]]+)\]/.exec(await must("describe_scene", { animation: "agacha", time: 1 }))![1].split(",").map(Number);
assert.ok(knee[2] > 0.3, `joelho pra frente (${knee})`);
await shoot("ik-agacha", { views: ["front", "right", "iso"], animation: "agacha", time: 1, height: 640 });

// Corpo inteiro numa chamada só: o quadril desce e os pés ficam; no andar pronto, entra e sai suave.
await must("pose_ik", { target: "pessoa", animation: "senta", time: 0.5, goals: [{ limb: "body", at: [0, 0.6, -0.15] }, { limb: "left_foot", at: rest.left_foot }, { limb: "right_foot", at: rest.right_foot }] });
const sit = await rig("pessoa", "senta", 0.5);
assert.ok(far(sit.body, [0, 0.6, -0.15]) < 0.002 && far(sit.left_foot, rest.left_foot) < 0.004, JSON.stringify(sit));
assert.ok(far((await rig("pessoa", "senta", 0)).body, rest.body) < 0.002);

// Outro corpo, girado e longe do centro.
await stickman(must, "bob", "en", { drop: 0 }, [3, 0.2, 1], 90);
const bob = await rig("bob");
const door = bob.left_hand.map((v, i) => v + [0.25, -0.1, 0.35][i]);
await must("pose_ik", { target: "bob", animation: "porta", goals: [{ limb: "left_hand", at: door }] });
assert.ok(far((await rig("bob", "porta")).left_hand, door) < 0.003, "outro corpo, girado");
assert.match(await must("get_rig", { target: "bob" }), /Frente: \[1, 0, 0\]/);

// Cauda: a ponta vai pro objeto; osso solto aponta pro alvo.
await must("add_group", { name: "bicho", position: [-3, 0, 0] });
for (let i = 0; i < 7; i++) await must("add_bone", { name: `cauda_${i}`, parent: i ? `cauda_${i - 1}` : "bicho", position: i ? [0, 0, -0.2] : [0, 1, 0] });
await must("add_shape", { name: "bola", shape: { type: "sphere", radius: 0.05 }, position: [-2.4, 1.5, -0.5] });
assert.doesNotMatch(await must("pose_ik", { animation: "cauda", goals: [{ bone: "cauda_6", chain: 7, at: "bola" }] }), /Atenção/);
await mustFail("pose_ik", { animation: "cauda", goals: [{ limb: "head", bone: "cauda_6", at: "bola" }] }, "limb ou bone");
await must("pose_ik", { animation: "mira", goals: [{ bone: "cauda_0", look: true, at: "bola" }] });

// Edição dos quadros.
const edit = (name: string, op: string, more = {}) => must("edit_animation", { name, op, ...more });
const times = (t: string) => /quadros em ([^.]*(?:\.\d+[^.]*)*)\./.exec(t)![1].split(", ").map(Number);
await must("add_animation", { name: "aceno", duration: 1, tracks: [{ bone: "pessoa_forearm_l", keyframes: [{ time: 0, rotation: [0, 0, 0] }, { time: 0.5, rotation: [0, 0, 60] }] }] });
assert.deepEqual(times(await edit("aceno", "copy_keys", { time: 0, to: 1 })), [0, 0.5, 1]);
assert.deepEqual(times(await edit("aceno", "move_keys", { time: 0.5, to: 0.3 })), [0, 0.3, 1]);
assert.deepEqual(times(await edit("aceno", "set_curve", { curve: "smooth" })), [0, 0.3, 1], "a curva não vira quadro novo");
const key = async (b: string, name = "aceno") => must("get_animation", { name, bones: [b] });
assert.match(await key("pessoa_forearm_l"), /0\.3s \[0, 0, 60\] suave/);
assert.deepEqual(times(await edit("aceno", "duration", { duration: 2 })), [0, 0.6, 2]);
assert.deepEqual(times(await edit("aceno", "duration", { duration: 1, stretch: false })), [0, 0.6, 1]);
await edit("aceno", "set_curve", { curve: "step", time: 0 });
assert.match(await key("pessoa_forearm_l"), /0s \[0, 0, 0\] degrau; 0\.6s \[0, 0, 60\] suave/);
await edit("aceno", "mirror", { newName: "aceno_d" });
assert.match(await key("pessoa_forearm_r", "aceno_d"), /0\.6s \[-?0, -?0, -60\]/);
await edit("aceno", "reverse");
await mustFail("edit_animation", { name: "aceno", op: "delete_keys", time: 0.77 }, "Não há quadro em 0.77s");
await must("undo");
assert.match(await key("pessoa_forearm_l"), /0\.6s \[0, 0, 60\]/);
await must("undo");
await mustFail("get_animation", { name: "aceno_d" }, "Existem:");

// Espelhar o andar troca os pés; afinar quase não muda; juntar e misturar.
const walk = await rig("pessoa", "walk", 0.2);
await edit("walk", "mirror", { newName: "walk_e" });
const flip = await rig("pessoa", "walk_e", 0.2);
assert.ok(far(flip.left_foot, [-walk.right_foot[0], walk.right_foot[1], walk.right_foot[2]]) < 0.004, `${flip.left_foot} / ${walk.right_foot}`);
assert.ok(far(flip.right_hand, [-walk.left_hand[0], walk.left_hand[1], walk.left_hand[2]]) < 0.012, `${flip.right_hand} / ${walk.left_hand}`);
const thin = times(await edit("walk", "thin", { tolerance: 3 }));
assert.ok(thin.length < 16, `${thin.length} quadros`);
assert.ok(far((await rig("pessoa", "walk", 0.2)).right_foot, walk.right_foot) < 0.05, "andar com menos quadros continua igual");
await must("add_ready_animation", { target: "pessoa", kind: "attack" });
const hit = (await rig("pessoa", "attack", 0.442)).right_hand;
await edit("walk", "mix", { with: "attack", weight: 1, bones: ["pessoa_spine"], newName: "anda_ataca" });
await edit("idle", "join", { with: "attack", newName: "combo" });
assert.ok(far((await rig("pessoa", "combo", 3 - 0.2 + 0.442)).right_hand, hit) < 0.02, "a segunda toca depois da primeira");
await shoot("mix", { views: ["right"], animation: "anda_ataca", time: 0.55, height: 640 });
assert.match(await edit("combo", "loop", { loop: true }), /repete sem parar/);
await edit("combo", "rename", { newName: "golpe" });

// Copiar o personagem leva as animações; copiar um braço põe as trilhas na mesma.
const copy = await must("duplicate_object", { name: "pessoa", newName: "irma", position: [1.2, 0, 0] });
assert.match(copy, /As animações vieram junto: .*irma_walk/);
const twin = await rig("irma", "irma_walk", 0.2);
const one = await rig("pessoa", "walk", 0.2);
assert.ok(far(twin.right_foot, [one.right_foot[0] + 1.2, one.right_foot[1], one.right_foot[2]]) < 0.002, "a cópia anda igual");
await must("delete_object", { name: "irma" });
await mustFail("get_animation", { name: "irma_walk" }, "Não existe animação");

const saved = resolve("out/ik.creator");
await must("save_project", { path: saved });
await must("new_project");
await must("open_project", { path: saved });
assert.equal(times(await must("get_animation", { name: "walk" })).length, thin.length, "salvar guarda os quadros e a curva");
await must("export_glb", { path: resolve("out/ik.glb") });
const { json } = await validate(resolve("out/ik.glb"));
assert.ok(json.animations.some((a: any) => a.name === "golpe-loop"));
await client.close();
console.log(`ok: alvo pra mão, pé, cauda e olhar, e edição de quadros (andar com ${thin.length} quadros)`);
