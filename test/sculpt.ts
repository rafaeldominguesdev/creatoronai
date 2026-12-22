// Escultura: cada pincel faz o que diz, espelho igual, malha fechada, rápido em 200 mil triângulos, e as ferramentas salvando, abrindo e exportando.
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as THREE from "three";
import { sculpt, SculptMesh, Stroke, type SculptStroke } from "../src/sculpt.js";
import { connect, solid, validate } from "./helpers.js";

const ball = (seg = 64) => {
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, seg, seg / 2));
  m.name = "bola";
  return m;
};
const run = (m: THREE.Mesh, s: Partial<SculptStroke>) => {
  const r = sculpt(m, [{ brush: "draw", points: [[0, 0, 0.5]], size: 0.2, strength: 0.5, ...s }]);
  m.geometry = r.geometry;
  return r;
};
const reach = (m: THREE.Mesh, d: THREE.Vector3) => {
  const p = m.geometry.getAttribute("position");
  let far = -Infinity;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) if (v.fromBufferAttribute(p, i).normalize().dot(d) > 0.98) far = Math.max(far, v.fromBufferAttribute(p, i).length());
  return far;
};
const Z = new THREE.Vector3(0, 0, 1);
const line = (n = 12): [number, number, number][] => Array.from({ length: n }, (_, i) => { const a = (i / (n - 1) - 0.5) * 1.2; return [Math.sin(a) * 0.5, 0, Math.cos(a) * 0.5]; });
const volume = solid(ball()).volume;
for (const [brush, invert, want] of [["draw", false, 1], ["draw", true, -1], ["inflate", false, 1], ["crease", false, -1], ["crease", true, 1], ["smooth", false, -1]] as const) {
  const m = ball();
  run(m, { brush, invert, points: line() });
  const s = solid(m);
  assert.ok(s.closed && s.normals, `${brush}: malha fechada e normais certas`);
  assert.ok(Math.sign(s.volume - volume) === want, `${brush}${invert ? " ao contrário" : ""}: volume ${s.volume - volume}`);
}
const m = ball();
run(m, { brush: "grab", points: [[0, 0, 0.5], [0, 0, 0.9]], size: 0.3 });
assert.ok(Math.abs(reach(m, Z) - 0.9) < 0.02, `agarrar leva a ponta junto (${reach(m, Z)})`);
// Aplainar: a calota fica com menos altura.
const f = ball();
for (let i = 0; i < 6; i++) run(f, { brush: "flatten", strength: 1, size: 0.25 });
assert.ok(reach(f, Z) < 0.492, `aplainar abaixa o topo (${reach(f, Z)})`);

// Espelho: os dois lados iguais, e no meio não dobra.
const g = ball();
run(g, { mirror: "x", points: [[0.2, 0.1, 0.45], [0, 0.1, 0.49]], size: 0.15 });
const gp = g.geometry.getAttribute("position");
const spots = Array.from({ length: gp.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(gp, i));
const uneven = Math.max(...spots.map((p) => Math.min(...spots.map((q) => Math.hypot(p.x + q.x, p.y - q.y, p.z - q.z)))));
assert.ok(uneven < 5e-4, `espelho igual dos dois lados (diferença ${uneven})`);

// Peça esticada e girada, de face reta: continua de face reta e fechada, e o pincel é medido no mundo.
const w = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1, 24, 24, 24).toNonIndexed());
w.geometry.computeVertexNormals();
w.scale.set(2, 0.5, 1);
w.rotation.set(0.3, 0.7, 0);
w.position.set(3, 1, -2);
w.updateMatrixWorld(true);
const top = new THREE.Vector3(0.1, 0.5, 0).applyMatrix4(w.matrixWorld);
run(w, { points: [top.toArray()], size: 0.3, strength: 1 });
assert.ok(solid(w).closed && solid(w).normals);
assert.throws(() => run(ball(), { points: [[0, 0, 3]] }), /a 2.5 m da superfície/);
const coarse = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
assert.throws(() => run(coarse, { points: [[0, 0, 0.5]], size: 0.1 }), /subdivida/);

// O traço ao vivo da janela e o refeito no app dão a mesma malha, ponto a ponto.
const live = ball(96);
const copy = live.geometry.clone();
const pts = line(40);
const sm = new SculptMesh(copy, live.matrixWorld.clone());
const st = new Stroke(sm, { brush: "draw", size: 0.12, strength: 0.7, mirror: "x" });
for (const p of pts) {
  st.add(p.map((n) => Math.round(n * 1e5) / 1e5 || 0) as [number, number, number]);
  sm.flush();
}
run(live, { points: pts, size: 0.12, strength: 0.7, mirror: "x" });
assert.deepEqual([...copy.getAttribute("position").array], [...live.geometry.getAttribute("position").array], "janela e app chegam na mesma malha");

// 200 mil triângulos: montar uma vez, e cada pincelada dentro do tempo de um quadro.
const big = new THREE.Mesh(new THREE.SphereGeometry(0.5, 448, 224));
const tris = big.geometry.index!.count / 3;
let t0 = performance.now();
const work = new SculptMesh(big.geometry, big.matrixWorld.clone());
const setup = performance.now() - t0;
const times: Record<string, number> = {};
for (const brush of ["draw", "inflate", "smooth", "flatten", "crease", "grab"] as const) {
  const s = new Stroke(work, { brush, size: 0.1, strength: 0.5 });
  t0 = performance.now();
  const path = line(60);
  for (const p of path) {
    s.add(p);
    work.flush();
  }
  times[brush] = Math.round(((performance.now() - t0) / path.length) * 100) / 100;
}
console.log(`${tris} triângulos: montar ${Math.round(setup)} ms; por movimento do mouse (ms) ${JSON.stringify(times)}`);
assert.ok(setup < 2500 && Object.values(times).every((t) => t < 16), "fluido em 200 mil triângulos");
t0 = performance.now();
run(big, { points: line(60), size: 0.1 });
const first = performance.now() - t0;
t0 = performance.now();
run(big, { points: line(60), size: 0.1 });
console.log(`gravar o traço: primeiro ${Math.round(first)} ms, seguintes ${Math.round(performance.now() - t0)} ms`);

const { client, call, must, mustFail, shoot } = await connect();
await must("add_shape", { name: "cara", shape: { type: "sphere", radius: 0.5, segments: 96 }, color: "#c98f6b", position: [0, 0.6, 0], scale: [0.85, 1.05, 0.9] });
const at = (x: number, y: number): [number, number, number] => [x, y, 0.6];
const face = (strokes: Record<string, unknown>[]) => must("sculpt_strokes", { strokes: strokes.map((s) => ({ name: "cara", ...s })) });
const front = (x: number, y: number): [number, number, number] => {
  const [a, b] = [x / 0.425, (y - 0.6) / 0.525];
  return [x, y, 0.45 * Math.sqrt(Math.max(0, 1 - a * a - b * b))];
};
await face([
  { brush: "draw", points: [front(0.17, 0.68)], size: 0.13, strength: 1, invert: true, mirror: "x" },
  { brush: "draw", points: [front(0.05, 0.79), front(0.15, 0.82), front(0.25, 0.79)], size: 0.07, strength: 0.8, mirror: "x" },
  { brush: "grab", points: [front(0, 0.58), [0, 0.54, 0.62]], size: 0.11 },
  { brush: "inflate", points: [front(0.055, 0.53)], size: 0.05, strength: 1, mirror: "x" },
  { brush: "crease", points: [front(-0.14, 0.41), front(-0.07, 0.385), front(0, 0.38), front(0.07, 0.385), front(0.14, 0.41)], size: 0.05, strength: 1 },
  { brush: "grab", points: [front(0, 0.22), [0, 0.12, 0.4]], size: 0.2 },
  { brush: "smooth", points: [front(-0.2, 0.7), front(0.2, 0.7)], size: 0.1, strength: 0.4 },
]);
await shoot("escultura", { views: ["iso", "front"], width: 900, height: 700 });
await mustFail("sculpt_strokes", { strokes: [{ name: "cara", points: [at(0, 9)], size: 0.1 }] }, "da superfície");
await mustFail("sculpt_strokes", { strokes: [{ name: "cara", brush: "grab", points: [front(0, 0.6)], size: 0.1 }] }, "2 pontos");
const size = async (n = "cara") => /tamanho \[[^\]]+\]/.exec(await must("describe_scene", { target: n }))![0];
const after = await size();
await must("undo");
assert.notEqual(await size(), after);
await must("redo");
assert.equal(await size(), after);
await must("duplicate_object", { name: "cara", newName: "outra", position: [1.4, 0.6, 0] });
await must("sculpt_strokes", { strokes: [{ name: "outra", brush: "grab", points: [[1.4, 1.12, 0], [1.4, 1.6, 0]], size: 0.3 }] });
assert.equal(await size(), after, "esculpir a cópia não mexe no original");
const other = await size("outra");
const file = join(tmpdir(), `escultura-${process.pid}.creator`);
await must("save_project", { path: file });
await must("clear_scene");
await must("open_project", { path: file });
assert.equal(await size(), after, "a escultura continua depois de abrir");
assert.equal(await size("outra"), other);
await must("export_glb", { path: resolve("out/escultura.glb") });
const { numWarnings } = await validate(resolve("out/escultura.glb"));
console.log(`avisos no validador: ${numWarnings}`);
assert.equal((await call("smooth_mesh", { name: "cara", iterations: 1 })).isError, false, "as outras ferramentas de malha continuam valendo");
console.log("ok: escultura");
await client.close();
