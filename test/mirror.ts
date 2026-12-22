// Espelhar: cópia do outro lado (peça, grupo, membro com ossos) e peça igual dos dois lados.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import * as THREE from "three";
import { connect, validate } from "./helpers.js";

const { client, must, mustFail, shoot } = await connect();
const file = join(process.env.CREATORONAI_USER_DATA!, "espelho.creator");

// A cena de verdade, lida do projeto salvo.
async function load() {
  await must("save_project", { path: file });
  const scene = new THREE.ObjectLoader().parse(JSON.parse(await readFile(file, "utf8")).scene) as THREE.Scene;
  scene.updateMatrixWorld(true);
  return (name: string) => {
    const o = scene.getObjectByName(name);
    assert.ok(o, `faltou "${name}"`);
    return o as THREE.Mesh;
  };
}
function points(m: THREE.Mesh, flipX = false) {
  const p = m.geometry.getAttribute("position");
  const out = new Set<string>();
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
    out.add([flipX ? -v.x : v.x, v.y, v.z].map((n) => (Math.round(n * 1000) / 1000 || 0).toFixed(3)).join());
  }
  return [...out].sort();
}
// Volume no mundo: positivo = faces pra fora. Soma das arestas zerada = malha fechada.
function solid(m: THREE.Mesh) {
  const p = m.geometry.getAttribute("position");
  const idx = m.geometry.index;
  const n = idx ? idx.count : p.count;
  const at = (i: number) => new THREE.Vector3().fromBufferAttribute(p, idx ? idx.getX(i) : i).applyMatrix4(m.matrixWorld);
  const key = (v: THREE.Vector3) => v.toArray().map((c) => Math.round(c * 1e4)).join();
  const edges = new Map<string, number>();
  let volume = 0;
  let normals = true;
  for (let t = 0; t < n; t += 3) {
    const v = [at(t), at(t + 1), at(t + 2)];
    volume += v[0].dot(v[1].clone().cross(v[2])) / 6;
    const face = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0]));
    const nor = new THREE.Vector3().fromBufferAttribute(m.geometry.getAttribute("normal"), idx ? idx.getX(t) : t).transformDirection(m.matrixWorld);
    if (face.length() > 1e-7 && face.normalize().dot(nor) < 0.3) normals = false;
    for (let e = 0; e < 3; e++) {
      const [a, b] = [key(v[e]), key(v[(e + 1) % 3])];
      if (a !== b) edges.set(a < b ? `${a}|${b}` : `${b}|${a}`, (edges.get(a < b ? `${a}|${b}` : `${b}|${a}`) ?? 0) + (a < b ? 1 : -1));
    }
  }
  return { volume, closed: [...edges.values()].every((v) => v === 0), normals };
}
function mirrored(a: THREE.Mesh, b: THREE.Mesh) {
  assert.deepEqual(points(b), points(a, true), `"${b.name}" não é o espelho de "${a.name}"`);
  const [sa, sb] = [solid(a), solid(b)];
  assert.ok(Math.abs(sa.volume - sb.volume) < 1e-3 * Math.abs(sa.volume) && sb.volume > 0, `volume de "${b.name}": ${sb.volume} x ${sa.volume}`);
  assert.equal(sb.closed, sa.closed);
  assert.ok(sb.normals, `normais de "${b.name}" viradas`);
  assert.ok(b.matrixWorld.determinant() > 0 && b.scale.x > 0 && b.scale.y > 0 && b.scale.z > 0, "escala positiva");
}

// Grupo assimétrico, girado e com escala, com uma peça de escala negativa dentro.
await must("add_group", { name: "robo", position: [0, 0, 0] });
await must("add_group", { name: "braco_esq", parent: "robo", position: [0.8, 1, 0.1], rotation: [20, 30, -25], scale: [1, 1.2, 1] });
await must("add_shape", { name: "antebraco_esq", parent: "braco_esq", shape: { type: "cylinder", radiusTop: 0.1, radiusBottom: 0.16, height: 0.7 }, position: [0, -0.4, 0], rotation: [10, 0, 15] });
await must("add_shape", { name: "garra", parent: "braco_esq", shape: { type: "extrude", points: [[0, 0], [0.4, 0], [0.4, 0.1], [0.1, 0.3]], depth: 0.1 }, position: [0.1, -0.9, 0], color: "#e06030" });
await must("add_shape", { name: "chapa", parent: "braco_esq", shape: { type: "box", width: 0.3, height: 0.1, depth: 0.2 }, position: [0, 0.1, 0.1], rotation: [0, 20, 5], scale: [-1, 1, 1] });
await must("add_shape", { name: "ombro_esq", parent: "braco_esq", shape: { type: "sphere", radius: 0.2 }, flat: true });
await must("deform_mesh", { name: "ombro_esq", center: [1, 1.1, 0.1], radius: 0.25, offset: [0.2, 0.1, 0.05] });
let out = await must("mirror", { name: "braco_esq" });
assert.match(out, /^"braco_dir" criado/);
let get = await load();
for (const [a, b] of [["antebraco_esq", "antebraco_dir"], ["garra", "garra (braco_dir)"], ["chapa", "chapa (braco_dir)"], ["ombro_esq", "ombro_dir"]]) {
  const [x, y] = [get(a), get(b)];
  if (a !== "chapa") mirrored(x, y);
  else assert.deepEqual(points(y), points(x, true));
  assert.ok(solid(y).volume > 0 && y.scale.x > 0);
}
assert.equal(get("garra (braco_dir)").userData.spec.type, "extrude", "forma continua com as medidas editáveis");
assert.equal(get("garra (braco_dir)").parent!.name, "braco_dir");
await must("update_shape", { name: "garra (braco_dir)", changes: { depth: 0.2 } });

// Sem lado no nome, e já no meio: a cópia sai ao lado, encostada.
await must("add_shape", { name: "porta", shape: { type: "box", width: 1, height: 2, depth: 0.1 }, position: [0, 1, -3] });
out = await must("mirror", { name: "porta" });
assert.match(out, /^"porta_espelhado" criado.*x = 0\.5/);
await must("add_shape", { name: "cone", shape: { type: "cone", radius: 0.3, height: 0.8 }, position: [2.5, 0.4, -3] });
assert.match(await must("mirror", { name: "cone", axis: "y", newName: "ampulheta" }), /de \[2\.\d+, 0\.8, -3\.3\] a \[2\.\d+, 1\.6/);
assert.equal((await load())("ampulheta").userData.spec.radiusBottom, 0, "cone de ponta-cabeça vira cilindro com a ponta embaixo");
await mustFail("mirror", { name: "porta", newName: "cone" }, "Já existe");

// Membro com ossos: espelhar o osso leva a cadeia e as peças presas, que moram fora dele.
await must("add_group", { name: "boneco", position: [3, 0, 0], rotation: [0, 30, 0] });
await must("add_bone", { name: "hips", parent: "boneco", position: [0, 0.9, 0] });
await must("add_bone", { name: "arm_l", parent: "hips", position: [0.3, 0.5, 0], rotation: [0, 0, -30] });
await must("add_bone", { name: "hand_l", parent: "arm_l", position: [0.4, 0, 0], rotation: [0, 25, 0] });
await must("add_shape", { name: "torso", parent: "boneco", shape: { type: "box", width: 0.5, height: 0.8, depth: 0.3 }, position: [0, 1.2, 0] });
await must("add_shape", { name: "manga_l", parent: "boneco", shape: { type: "box", width: 0.4, height: 0.14, depth: 0.14 }, position: [0.5, 1.3, 0], rotation: [0, 0, -30] });
await must("add_shape", { name: "mao_l", parent: "boneco", shape: { type: "extrude", points: [[0, 0], [0.2, 0], [0.25, 0.12], [0, 0.1]], depth: 0.1 }, position: [0.68, 1.12, 0], color: "#e0b48a" });
for (const [target, bone] of [["torso", "hips"], ["manga_l", "arm_l"], ["mao_l", "hand_l"]]) await must("bind_to_bone", { target, bone });
const turn = (r: number) => [{ time: 0, rotation: [0, 0, 0] }, { time: 0.5, rotation: [r, 0, -30] }, { time: 1, rotation: [0, 0, 0] }];
await must("add_animation", { name: "acena", duration: 1, tracks: [{ bone: "arm_l", keyframes: turn(40) }] });
out = await must("mirror", { name: "arm_l" });
assert.match(out, /^"arm_r" criado/);
assert.match(out, /manga_r, mao_r/);
assert.match(out, /animação não é espelhada/);
get = await load();
const inside = (n: string) => new THREE.Matrix4().copy(get("boneco").matrixWorld).invert().multiply(get(n).matrixWorld);
for (const [l, r] of [["arm_l", "arm_r"], ["hand_l", "hand_r"]]) {
  const a = new THREE.Vector3().setFromMatrixPosition(inside(l));
  const b = new THREE.Vector3().setFromMatrixPosition(inside(r));
  assert.ok(Math.abs(a.x + b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6 && Math.abs(a.z - b.z) < 1e-6, `${r} no lugar`);
}
assert.equal(get("hand_r").parent!.name, "arm_r");
assert.equal(get("arm_r").parent!.name, "hips");
assert.equal(get("manga_r").userData.bone, "arm_r");
assert.equal(get("mao_r").userData.bone, "hand_r");
// Só a peça: prende no osso do outro lado, e cria o osso se ele não existir.
await must("delete_object", { name: "manga_r" });
await must("mirror", { name: "manga_l" });
assert.equal((await load())("manga_r").userData.bone, "arm_r");
await must("delete_object", { name: "manga_r" });
await must("delete_object", { name: "mao_r" });
await must("delete_object", { name: "arm_r" });
out = await must("mirror", { name: "mao_l" });
assert.match(out, /Ossos criados do outro lado: arm_r, hand_r/);
get = await load();
assert.equal(get("mao_r").userData.bone, "hand_r");
assert.equal(get("hand_r").parent!.name, "arm_r");
await must("mirror", { name: "manga_l" });
await mustFail("mirror", { name: "torso" }, "fica bem no meio");

// Um boneco inteiro: esqueleto próprio, sem misturar com o original.
await must("add_prefab", { kind: "character", name: "guarda", position: [6, 0, 0] });
out = await must("mirror", { name: "guarda", at: 7, newName: "guarda2" });
get = await load();
const torso = get("guarda2_torso");
let up: THREE.Object3D | null = get(torso.userData.bone);
while (up && up.name !== "guarda2") up = up.parent;
assert.ok(up, "peça da cópia presa no esqueleto da cópia");

// Peça simétrica: pirâmide torta fica igual dos dois lados, fechada e com quina viva.
await must("add_shape", { name: "elmo", shape: { type: "box", width: 0.6, height: 0.6, depth: 0.6 }, position: [-3, 0.5, 0], rotation: [0, 90, 0] });
await must("extrude_faces", { name: "elmo", direction: [1, 0, 0], distance: 0.4, inset: 0.4 });
await mustFail("mirror", { name: "robo", mode: "symmetric" }, "é um grupo");
await must("mirror", { name: "elmo", mode: "symmetric", axis: "z", keep: "-" });
get = await load();
let elmo = get("elmo");
let s = solid(elmo);
elmo.geometry.computeBoundingBox();
assert.ok(s.closed && s.volume > 0, "peça simétrica fechada");
assert.ok(Math.abs(elmo.geometry.boundingBox!.min.x + 0.7) < 1e-4 && Math.abs(elmo.geometry.boundingBox!.max.x - 0.7) < 1e-4, "vale o eixo da peça girada");
// Caixa que acaba no plano: a face do meio some e as duas metades viram uma peça só.
await must("add_shape", { name: "meia", shape: { type: "box" }, position: [-3, 0.5, 2] });
await must("mirror", { name: "meia", mode: "symmetric", at: -0.5 });
get = await load();
s = solid(get("meia"));
assert.ok(s.closed && Math.abs(s.volume - 2) < 1e-4, `volume dobrado sem face interna (${s.volume})`);
assert.match(await must("get_mesh", { name: "meia" }), /12 vértices, 20 arestas, 10 faces \(10 quadrados/);
assert.ok(get("meia").geometry.getAttribute("position").count > 12, "quinas vivas");

// Desfazer volta o de antes; o arquivo exportado é válido.
await must("undo");
assert.match(await must("describe_scene", { target: "meia" }), /\(box\)/);
await must("redo");
await shoot("espelho", { views: ["iso", "front"], width: 1000, height: 700 });
await shoot("espelho-robo", { target: "robo", views: ["front"], width: 800, height: 600 });
await shoot("espelho-boneco", { target: "boneco", views: ["front"], width: 800, height: 600, bones: true });
await must("export_glb", { path: resolve("out/espelho.glb") });
const { info } = await validate("out/espelho.glb");
assert.ok(info.totalTriangleCount > 0);
await client.close();
console.log("ok: espelhar");
