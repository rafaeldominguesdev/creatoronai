// Pele que dobra: pesos, dobra do cotovelo, salvar, abrir, desfazer, duplicar e exportar.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import * as THREE from "three";
import { skinWeights } from "../src/skin.js";
import { connect, validate } from "./helpers.js";

type P3 = [number, number, number];
// Tubo que segue pontos: cada corte fica de frente pro caminho.
function tube(path: P3[], radius: number, sides = 16): P3[][] {
  return path.map((p, i) => {
    const a = new THREE.Vector3(...path[Math.max(0, i - 1)]);
    const dir = new THREE.Vector3(...path[Math.min(path.length - 1, i + 1)]).sub(a).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir);
    return Array.from({ length: sides }, (_, k) => {
      const t = (k / sides) * Math.PI * 2;
      return new THREE.Vector3(0, Math.cos(t) * radius, Math.sin(t) * radius).applyQuaternion(q).add(new THREE.Vector3(...p)).toArray() as P3;
    });
  });
}
const line = (from: P3, to: P3, n: number): P3[] => Array.from({ length: n + 1 }, (_, i) => from.map((v, c) => v + ((to[c] - v) * i) / n) as P3);

// Conta pura: duas pernas quase encostadas ligadas por um quadril (um tubo em U). Uma não puxa a outra.
{
  const geo = new THREE.BufferGeometry();
  const rings = tube([...line([0.09, 0, 0], [0.09, 0.8, 0], 16), [0.07, 0.9, 0], [0, 0.94, 0], [-0.07, 0.9, 0], ...line([-0.09, 0.8, 0], [-0.09, 0, 0], 16)], 0.08);
  geo.setAttribute("position", new THREE.Float32BufferAttribute(rings.flat(2), 3));
  const index: number[] = [];
  for (let r = 0; r < rings.length - 1; r++)
    for (let i = 0; i < 16; i++) {
      const [a, b, c, d] = [r * 16 + i, r * 16 + ((i + 1) % 16), (r + 1) * 16 + i, (r + 1) * 16 + ((i + 1) % 16)];
      index.push(a, b, c, b, d, c);
    }
  geo.setIndex(index);
  const bone = (x: number, y: number, parent: number) => ({ at: new THREE.Vector3(x, y, 0), parent, active: true });
  const bones = [bone(0, 0.92, -1), bone(0.09, 0.85, 0), bone(0.09, 0.42, 1), bone(-0.09, 0.85, 0), bone(-0.09, 0.42, 3)];
  const [w] = skinWeights([{ geo, matrix: new THREE.Matrix4() }], bones, 0.5);
  const pos = geo.getAttribute("position");
  let mixed = 0;
  for (let i = 0; i < pos.count; i++) {
    const per = new Map<number, number>();
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      sum += w.weight[i * 4 + k];
      per.set(w.index[i * 4 + k], (per.get(w.index[i * 4 + k]) ?? 0) + w.weight[i * 4 + k]);
    }
    assert.ok(Math.abs(sum - 1) < 1e-5, `pesos somam ${sum}`);
    if ([...per.values()].filter((v) => v > 0.02).length > 1) mixed++;
    if (pos.getY(i) > 0.6) continue;
    const other = pos.getX(i) > 0 ? [3, 4] : [1, 2];
    const pull = other.reduce((s, b) => s + (per.get(b) ?? 0), 0);
    assert.ok(pull < 0.01, `a outra perna puxa ${pull} em y=${pos.getY(i)}`);
  }
  assert.ok(mixed > 60, "a divisa entre os ossos é suave");
}

const { client, call, must, mustFail, shoot } = await connect();
await must("add_group", { name: "bicho" });
await must("add_shape", { name: "braco", parent: "bicho", shape: { type: "loft", sections: tube(line([0, 1, 0], [0.8, 1, 0], 24), 0.06) }, color: "#d9a066" });
await mustFail("bind_skin", { target: "braco" }, "não tem ossos");
await must("add_bone", { name: "ombro", parent: "bicho", position: [0, 1, 0] });
await must("add_bone", { name: "cotovelo", parent: "ombro", position: [0.4, 0, 0] });
await must("add_shape", { name: "relogio", parent: "bicho", shape: { type: "box", width: 0.05, height: 0.05, depth: 0.05 }, position: [0.7, 1.07, 0], color: "#202020" });
await must("bind_to_bone", { target: "relogio", bone: "cotovelo" });
assert.match(await must("bind_skin", { target: "bicho" }), /Pele presa no esqueleto "ombro": braco\. Já presas num osso só, ficaram como estão: relogio\./);
await must("add_animation", { name: "dobra", duration: 1, tracks: [{ bone: "cotovelo", keyframes: [{ time: 0, rotation: [0, 0, 0] }, { time: 1, rotation: [0, 0, 90] }] }] });
assert.match(await must("describe_scene", { levels: 99 }), /braco \(loft\).*pele que dobra no esqueleto ombro/);

// Dobrado, o antebraço sobe e a pele acompanha.
const pose = async (name: string, animation = "dobra", time = 1) => {
  const m = new RegExp(`- ${name}: de \\[([^\\]]+)\\] a \\[([^\\]]+)\\]`).exec(await must("describe_scene", { animation, time, target: name.replaceAll("\\", "") }))!;
  return [m[1].split(",").map(Number), m[2].split(",").map(Number)];
};
const [, hi] = await pose("braco");
assert.ok(Math.abs(hi[1] - 1.4) < 0.02 && Math.abs(hi[0] - 0.46) < 0.04, `ponta do antebraço em ${hi}`);
await shoot("pele-cotovelo", { views: ["front"], animation: "dobra", time: 1 });
await shoot("pele-repouso", { views: ["front"] });

// Lê do .glb os vértices e pesos, e mede a grossura no meio da dobra.
const file = resolve("out/pele.glb");
await must("export_glb", { path: file });
const { json, numWarnings } = await validate(file);
assert.equal(json.skins.length, 1);
assert.equal(json.meshes.length, 1);
const bytes = await readFile(file);
const bin = bytes.subarray(20 + bytes.readUInt32LE(12) + 8);
const read = (id: number) => {
  const a = json.accessors[id];
  const view = json.bufferViews[a.bufferView];
  const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type as string]!;
  const start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const step = view.byteStride ?? size * (a.componentType === 5126 ? 4 : a.componentType === 5121 ? 1 : 2);
  return Array.from({ length: a.count }, (_, i) =>
    Array.from({ length: size }, (_, c) => (a.componentType === 5126 ? bin.readFloatLE(start + i * step + c * 4) : a.componentType === 5121 ? bin.readUInt8(start + i * step + c) : bin.readUInt16LE(start + i * step + c * 2))),
  );
};
const prim = json.meshes[0].primitives.find((p: any) => json.accessors[p.indices].count > 100);
const [P, J, W] = ["POSITION", "JOINTS_0", "WEIGHTS_0"].map((k) => read(prim.attributes[k]));
const elbow = json.skins[0].joints.findIndex((j: number) => json.nodes[j].name === "cotovelo");
const pull = (i: number) => J[i].reduce((s, j, k) => s + (j === elbow ? W[i][k] : 0), 0);
const rows = new Map<number, { w: number; pts: THREE.Vector3[] }>();
const turn = new THREE.Matrix4().makeRotationZ(Math.PI / 2);
for (const i of new Set(read(prim.indices).flat())) {
  const x = Math.round(P[i][0] * 1e4) / 1e4;
  const v = new THREE.Vector3(...(P[i] as P3));
  const bent = v.clone().sub(new THREE.Vector3(0.4, 1, 0)).applyMatrix4(turn).add(new THREE.Vector3(0.4, 1, 0));
  const r = rows.get(x) ?? { w: pull(i), pts: [] };
  r.pts.push(v.lerp(bent, pull(i)));
  rows.set(x, r);
}
const sorted = [...rows].sort((a, b) => a[0] - b[0]);
const weights = sorted.map(([, r]) => r.w);
assert.ok(weights[0] < 0.01 && weights.at(-1)! > 0.99, `pontas seguem um osso só (${weights[0]}, ${weights.at(-1)})`);
console.log(weights.map((w) => w.toFixed(2)).join(" "));
for (let i = 1; i < weights.length; i++) {
  assert.ok(weights[i] >= weights[i - 1] - 0.01, "o peso cresce do ombro pro punho");
  assert.ok(weights[i] - weights[i - 1] < 0.45, "sem degrau na dobra");
}
let thin = Infinity;
for (const [, r] of sorted) {
  const c = r.pts.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(r.pts.length);
  // Área do corte dobrado, comparada com a do repouso.
  const spread = [r.pts.map((p) => Math.hypot(p.x - c.x, p.y - c.y)), r.pts.map((p) => Math.abs(p.z - c.z))].map((l) => Math.max(...l));
  thin = Math.min(thin, spread[0] / 0.06, spread[1] / 0.06);
}
assert.ok(thin > 0.68, `a dobra de 90° afina pra ${(thin * 100).toFixed(0)}%`);
console.log(`pele: ${sorted.length} cortes, pesos na dobra ${weights.filter((w) => w > 0.02 && w < 0.98).map((w) => w.toFixed(2)).join(" ")}, grossura mínima ${(thin * 100).toFixed(0)}%, ${numWarnings} avisos`);

// Mudar a malha ou mover o osso em repouso refaz os pesos sozinho.
const before = JSON.stringify(await pose("braco"));
await must("subdivide", { name: "braco", levels: 1, smooth: false });
assert.match(await must("describe_scene", { levels: 99 }), /braco \(malha editada de loft\).*pele que dobra/);
const [, hi2] = await pose("braco");
assert.ok(Math.abs(hi2[1] - 1.4) < 0.02, "a malha subdividida dobra igual");
await must("update_object", { name: "cotovelo", position: [0.6, 0, 0] });
const [, hi3] = await pose("braco");
assert.ok(Math.abs(hi3[1] - 1.2) < 0.03 && hi3[0] > 0.6, `com o cotovelo mais longe só a ponta sobe (${hi3})`);
await must("undo");
await must("undo");
assert.equal(JSON.stringify(await pose("braco")), before, "desfazer volta a dobra de antes");

// Salvar e abrir; renomear o osso; a cópia segue os ossos da cópia.
const saved = resolve("out/pele.creator");
await must("save_project", { path: saved });
await must("new_project");
await must("open_project", { path: saved });
assert.equal(JSON.stringify(await pose("braco")), before, "abrir o projeto traz a mesma dobra");
await must("update_object", { name: "ombro", newName: "braco_osso" });
assert.equal(JSON.stringify(await pose("braco")), before);
await must("duplicate_object", { name: "bicho", newName: "outro", position: [0, 0, 1] });
assert.match(await must("describe_scene", { target: "outro" }), /pele que dobra no esqueleto braco_osso_outro/);
await must("add_animation", { name: "dobra2", duration: 1, tracks: [{ bone: "cotovelo_outro", keyframes: [{ time: 0, rotation: [0, 0, 0] }, { time: 1, rotation: [0, 0, 90] }] }] });
const [, copyHi] = await pose("braco \\(outro\\)", "dobra2");
const [, origHi] = await pose("braco", "dobra2");
assert.ok(copyHi[1] > 1.38 && origHi[1] < 1.08, `só a cópia dobra (${copyHi} / ${origHi})`);

// Otimizar não mexe na pele; soltar volta a ser peça comum; peça com poucos pontos avisa.
await must("unbind", { target: "bicho" });
assert.doesNotMatch(await must("describe_scene", { target: "bicho" }), /pele que dobra|presa no osso/);
assert.match(await must("bind_skin", { target: "relogio" }), /Poucos pontos pra dobrar bem: relogio/);
await must("bind_to_bone", { target: "relogio", bone: "cotovelo" });
assert.doesNotMatch(await must("describe_scene", { target: "relogio" }), /pele que dobra/);
assert.equal((await call("export_glb", { path: file, light: true })).isError, false);
await validate(file);

await client.close();
console.log("ok: pele que dobra");
