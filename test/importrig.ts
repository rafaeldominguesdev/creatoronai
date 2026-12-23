// Personagem de fora: esqueleto, pesos, expressões e animações do arquivo continuam vivos.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import * as THREE from "three";
import { connect, validate } from "./helpers.js";

const { client, must, shoot } = await connect();
const pose = async (animation: string, time: number, target: string) => {
  const box = [...(await must("describe_scene", { animation, time, target })).matchAll(/: de \[([^\]]+)\] a \[([^\]]+)\]/g)].map((x) => [x[1].split(",").map(Number), x[2].split(",").map(Number)]);
  const lo = [0, 1, 2].map((c) => Math.min(...box.map((b) => b[0][c])));
  const hi = [0, 1, 2].map((c) => Math.max(...box.map((b) => b[1][c])));
  return [...lo, ...hi];
};
const near = (a: number[], b: number[], what: string, tol = 0.004) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < tol, `${what}: ${a} / ${b}`));

await must("add_prefab", { kind: "person" });
await must("add_animation", { name: "fala", duration: 1, tracks: [{ bone: "pessoa", keyframes: [{ time: 0, shapes: { boca_aberta: 0 } }, { time: 0.5, shapes: { boca_aberta: 1, sorrir: 0.5 } }, { time: 1, shapes: { boca_aberta: 0 } }] }, { bone: "pessoa_head", keyframes: [{ time: 0, rotation: [0, 0, 0] }, { time: 0.5, rotation: [0, 25, 0] }, { time: 1, rotation: [0, 0, 0] }] }] });
const times = [0, 0.2, 0.45, 0.8];
const was: Record<string, number[]> = {};
for (const t of times) was[`walk${t}`] = await pose("walk", t, "pessoa");
was.fala = await pose("fala", 0.5, "pessoa");
const file = resolve("out/fora.glb");
await must("export_glb", { path: file });

// Ida e volta: mesma pele, mesmas animações, mesmas expressões.
await must("new_project");
const text = await must("import_model", { path: file });
assert.match(text, /21 ossos, animações idle, walk, run, fala, formas .*boca_aberta/);
assert.doesNotMatch(text, /Atenção/);
for (const t of times) near(await pose("walk", t, "fora"), was[`walk${t}`], `andar em ${t}`);
near(await pose("fala", 0.5, "fora"), was.fala, "fala");
await shoot("fora-walk", { views: ["front", "right"], animation: "walk", time: 0.2, height: 640 });
await shoot("fora-fala", { views: ["front"], animation: "fala", time: 0.5, width: 1024, height: 1024 });
await must("export_glb", { path: resolve("out/fora-volta.glb") });
const back = await validate(resolve("out/fora-volta.glb"));
assert.deepEqual(back.json.animations.map((a: any) => a.name), ["idle-loop", "walk-loop", "run-loop", "fala"]);

// O mesmo personagem do jeito que os sites de animação entregam: centímetros, deitado, nomes com dois-pontos,
// guardado no meio de um passo (a pose do arquivo não é a de vínculo).
const names: Record<string, string> = { hips: "Hips", spine: "Spine", chest: "Spine1", neck: "Neck", head: "Head", clavicle: "Shoulder", upper_arm: "Arm", forearm: "ForeArm", hand: "Hand", thigh: "UpLeg", shin: "Leg", foot: "Foot", toes: "ToeBase" };
function disguise(bytes: Buffer): Buffer {
  const size = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + size).toString("utf8"));
  const bin = Buffer.from(bytes.subarray(20 + size + 8));
  const list = (i: number) => {
    const a = json.accessors[i];
    const v = json.bufferViews[a.bufferView];
    assert.equal(a.componentType, 5126);
    return new Float32Array(bin.buffer, bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0), a.count * ({ SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 } as any)[a.type]);
  };
  assert.equal(bin.byteOffset % 4, 0);
  const flat = new THREE.Matrix4().compose(new THREE.Vector3(), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)), new THREE.Vector3(0.01, 0.01, 0.01));
  const undo = flat.clone().invert();
  const undoTurn = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
  const joints: number[] = json.skins[0].joints;
  const root = joints.find((j) => json.nodes[j].name.endsWith("hips"))!;
  const v = new THREE.Vector3();
  const seen = new Set<number>();
  const each = (i: number, run: (v: THREE.Vector3) => void) => {
    if (seen.has(i)) return;
    seen.add(i);
    const l = list(i);
    for (let k = 0; k < l.length; k += 3) run(v.fromArray(l, k)), v.toArray(l, k);
    const a = json.accessors[i];
    if (a.min) for (let c = 0; c < 3; c++) [a.min[c], a.max[c]] = [Math.min(...l.filter((_, k) => k % 3 === c)), Math.max(...l.filter((_, k) => k % 3 === c))];
  };
  const spin = new THREE.Matrix3().setFromMatrix4(undo);
  for (const m of json.meshes)
    for (const p of m.primitives) {
      each(p.attributes.POSITION, (x) => x.applyMatrix4(undo));
      if (p.attributes.NORMAL !== undefined) each(p.attributes.NORMAL, (x) => x.applyQuaternion(undoTurn));
      for (const t of p.targets ?? []) {
        if (t.POSITION !== undefined) each(t.POSITION, (x) => x.applyMatrix3(spin));
        if (t.NORMAL !== undefined) each(t.NORMAL, (x) => x.applyQuaternion(undoTurn));
      }
    }
  for (const s of json.skins) {
    if (seen.has(s.inverseBindMatrices)) continue;
    seen.add(s.inverseBindMatrices);
    const l = list(s.inverseBindMatrices);
    for (let k = 0; k < l.length; k += 16) new THREE.Matrix4().makeScale(100, 100, 100).multiply(new THREE.Matrix4().fromArray(l, k)).multiply(flat).toArray(l, k);
  }
  for (const j of joints) {
    const n = json.nodes[j];
    const t = new THREE.Vector3(...(n.translation ?? [0, 0, 0]));
    n.translation = (j === root ? t.applyMatrix4(undo) : t.multiplyScalar(100)).toArray();
    if (j === root) n.rotation = undoTurn.clone().multiply(new THREE.Quaternion(...((n.rotation ?? [0, 0, 0, 1]) as [number, number, number, number]))).toArray();
    const [, part, side] = /^pessoa_(.*?)(?:_([lr]))?$/.exec(n.name)!;
    n.name = `mixamorig:${side ? (side === "l" ? "Left" : "Right") : ""}${names[part]}`;
  }
  const q = new THREE.Quaternion();
  for (const a of json.animations)
    for (const c of a.channels) {
      const s = a.samplers[c.sampler];
      if (c.target.path === "translation") each(s.output, (x) => (c.target.node === root ? x.applyMatrix4(undo) : x.multiplyScalar(100)));
      if (c.target.path === "rotation" && c.target.node === root && !seen.has(s.output)) {
        seen.add(s.output);
        const l = list(s.output);
        for (let k = 0; k < l.length; k += 4) q.fromArray(l, k).premultiply(undoTurn).toArray(l, k);
      }
    }
  const kept = new Set<number>([...json.meshes.flatMap((m: any) => m.primitives.flatMap((p: any) => [p, ...(p.targets ?? [])].map((x: any) => x.attributes?.POSITION ?? x.POSITION))), ...json.animations.flatMap((a: any) => a.samplers.map((x: any) => x.input))]);
  json.accessors.forEach((a: any, i: number) => !kept.has(i) && (delete a.min, delete a.max));
  // O arquivo fica parado no meio do passo.
  for (const a of json.animations) a.name = a.name.replace("-loop", "");
  const walk = json.animations.find((a: any) => a.name === "walk");
  for (const c of walk.channels) {
    const l = list(walk.samplers[c.sampler].output);
    const n = json.nodes[c.target.node];
    const at = (k: number) => Array.from(l.subarray(Math.floor(l.length / k / 4) * k, Math.floor(l.length / k / 4) * k + k));
    if (c.target.path === "rotation") n.rotation = at(4);
    if (c.target.path === "translation") n.translation = at(3);
  }
  // Animação que só mexe a cabeça: o resto do corpo tem que ficar na pose do arquivo.
  json.animations = json.animations.filter((a: any) => ["walk", "fala"].includes(a.name));
  const scene = json.scenes[0];
  json.nodes.push({ name: "Armature", rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2], scale: [0.01, 0.01, 0.01], children: scene.nodes });
  scene.nodes = [json.nodes.length - 1];
  const text = Buffer.from(JSON.stringify(json));
  const padded = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
  const head = (...n: number[]) => Buffer.from(new Uint32Array(n).buffer);
  return Buffer.concat([head(0x46546c67, 2, 28 + padded.length + bin.length, padded.length, 0x4e4f534a), padded, head(bin.length, 0x004e4942), bin]);
}
const other = resolve("out/mixamo.glb");
await writeFile(other, disguise(Buffer.from(await readFile(file))));
await validate(other);
await must("new_project");
const came = await must("import_model", { path: other, name: "heroi" });
assert.match(came, /21 ossos, animações walk, fala/);
for (const t of times) near(await pose("walk", t, "heroi"), was[`walk${t}`], `andar de fora em ${t}`);
assert.match(came, /de \[-0\.62\d*, 0, -0\.1\d+\] a \[0\.62\d*, 1\.75/, "em repouso, volta pra pose de vínculo, de pé no chão");
const rest = await must("get_rig", { target: "heroi" });
for (const limb of ["left_hand", "right_hand", "left_foot", "right_foot", "head"]) assert.match(rest, new RegExp(`- ${limb}:`), rest);
assert.match(rest, /mixamorig_LeftArm > mixamorig_LeftForeArm/);
assert.match(rest, /Frente: \[0, 0, 1\]/);

// Animação pronta, alvo e edição valem nele também.
assert.doesNotMatch(await must("add_ready_animation", { target: "heroi", kind: "wave" }), /Faltaram/);
assert.match(await must("add_ready_animation", { target: "heroi", kind: "run", name: "corre" }), /corre/);
await must("pose_ik", { target: "heroi", animation: "pega", goals: [{ limb: "right_hand", at: [-0.2, 1.2, 0.4] }] });
await must("shape_key", { name: "heroi", key: "sorrir", value: 1 });
await shoot("heroi", { views: ["front", "right"], height: 640 });
await shoot("heroi-walk", { views: ["right"], animation: "walk", time: 0.2, height: 640 });
await shoot("heroi-corre", { views: ["right"], animation: "corre", time: 0.2, height: 640 });
await shoot("heroi-pega", { views: ["front"], animation: "pega", height: 640 });
const project = resolve("out/heroi.creator");
await must("save_project", { path: project });
await must("new_project");
await must("open_project", { path: project });
near(await pose("walk", 0.2, "heroi"), was["walk0.2"], "depois de salvar e abrir");
await must("duplicate_object", { name: "heroi", newName: "clone", position: [2, 0, 0] });
near((await pose("clone_walk", 0.2, "clone")).slice(1, 3), was["walk0.2"].slice(1, 3), "a cópia anda igual");
await must("delete_object", { name: "clone" });
await must("export_glb", { path: resolve("out/heroi.glb") });
await validate(resolve("out/heroi.glb"));
await client.close();
console.log("ok: personagem de fora com pele, expressões e animações");
