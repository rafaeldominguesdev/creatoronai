// Abrir a peça: cada jeito com as suas medidas, costura escolhida, imagem encaixada, edição, projeto e .glb.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as THREE from "three";
import { measureUV, unwrapGeometry } from "../src/uv.js";
import { connect, validate } from "./helpers.js";
import { png } from "./png.js";

// A conta sozinha, forma por forma.
const one = new THREE.Vector3(1, 1, 1);
const shapes: Record<string, [THREE.BufferGeometry, number, number]> = {
  caixa: [new THREE.BoxGeometry(1, 2, 0.5), 1.001, 0.6],
  bola: [new THREE.SphereGeometry(0.5, 32, 16), 1.25, 0.5],
  cilindro: [new THREE.CylinderGeometry(0.5, 0.5, 2, 32), 1.001, 0.6],
  rosca: [new THREE.TorusGeometry(0.5, 0.15, 12, 36), 1.25, 0.4],
  no: [new THREE.TorusKnotGeometry(0.5, 0.12, 200, 16), 1.25, 0.35],
};
for (const [name, [geo, worst, used]] of Object.entries(shapes)) {
  const r = measureUV(unwrapGeometry(geo, one, { method: "auto", layout: "pack" }).geometry, one)!;
  assert.ok(r.shared < 1e-3 && !r.tiled && r.mirrored === 0, `${name}: sobreposição ${r.shared}`);
  assert.ok(r.worst < worst, `${name}: estica ${r.worst}`);
  assert.ok(r.used > used, `${name}: usa ${r.used}`);
  assert.ok(r.high < r.low * 1.4, `${name}: densidade de ${r.low} a ${r.high}`);
}
// Peça esticada pela escala: a proporção que vale é a do mundo.
const long = new THREE.Vector3(1, 6, 1);
assert.ok(measureUV(unwrapGeometry(shapes.caixa[0], long, { method: "auto", layout: "pack" }).geometry, long)!.worst < 1.001);

const dir = await mkdtemp(join(tmpdir(), "creatoronai-abrir-"));
const rotulo = join(dir, "rotulo.png");
await writeFile(rotulo, png(256, 128, (u, v) => {
  const edge = u < 0.02 || u > 0.98 || v < 0.04 || v > 0.96;
  return edge ? [30, 30, 30, 255] : Math.floor(u * 8) % 2 === Math.floor(v * 4) % 2 ? [230, 180, 70, 255] : [70 + u * 120, 110, 160 - u * 90, 255];
}));
const { client, call, must, mustFail, shoot } = await connect();
await must("add_shape", { name: "lata", shape: { type: "cylinder", radiusTop: 0.4, radiusBottom: 0.4, height: 1, segments: 32 }, position: [0, 0.5, 0] });
await must("set_image", { name: "lata", path: rotulo });
const lata = await must("unwrap_uv", { name: "lata", method: "cylinder" });
assert.match(lata, /3 pedaços.*sem sobreposição.*esticamento médio 1 \(pior 1;/, lata);
await must("add_shape", { name: "bola", shape: { type: "sphere", radius: 0.5, segments: 32 }, position: [1.3, 0.5, 0] });
assert.match(await must("unwrap_uv", { name: "bola", method: "sphere" }), /1 pedaço/);
await must("unwrap_uv", { name: "bola" });
await must("unwrap_uv", { name: "bola", method: "auto" });

// Costuras: uma caixa cortada em cruz abre num pedaço só.
await must("add_shape", { name: "cruz", shape: { type: "box" }, position: [-1.3, 0.5, 0] });
const mesh = await must("get_mesh", { name: "cruz" });
const pos = new Map([...mesh.matchAll(/^v(\d+) \(([-\d.]+),\s?([-\d.]+),\s?([-\d.]+)/gm)].map((m) => [Number(m[1]), m.slice(2, 5).map(Number)]));
const edges = /Arestas: (.+)$/m.exec(mesh)![1].split(" ").map((e) => e.split("-").map(Number) as [number, number]);
// Sete arestas: as quatro em pé e três da tampa.
const seams = edges.filter(([a, b]) => {
  const [p, q] = [pos.get(a)!, pos.get(b)!];
  if (p[1] !== q[1]) return true;
  return p[1] > 0 && !(p[2] > 0 && q[2] > 0);
});
assert.equal(seams.length, 7, mesh);
assert.match(await must("unwrap_uv", { name: "cruz", method: "seams", seams }), /1 pedaço, usa .*sem sobreposição.*esticamento médio 1 \(pior 1;/);
await mustFail("unwrap_uv", { name: "cruz", seams: [[0, 999]] }, "não tem a aresta");
const cut = await must("unwrap_uv", { name: "cruz", seams: [seams[0]], seam_mode: "remove" });
assert.match(cut, /pelas costuras/);
await must("undo");

await mkdir("out", { recursive: true });
for (const n of ["lata", "bola", "cruz"]) {
  const r = await call("check_textures", { name: n, picture: true, checker: n !== "lata" });
  assert.equal(r.isError, false, r.text);
  await writeFile(resolve(`out/aberta-${n}.png`), Buffer.from(r.content[1].data!, "base64"));
}
await shoot("aberta", { views: ["iso", "front"], width: 700, height: 500 });
await shoot("aberta-xadrez", { views: ["iso", "front"], width: 700, height: 500, checker: true });

// O encaixe sobrevive a editar, mudar medida, espelhar, salvar e abrir.
const before = await must("check_textures", { name: "lata" });
await must("extrude_faces", { name: "cruz", direction: [0, 1, 0], distance: 0.2 });
assert.match(await must("check_textures", { name: "cruz" }), /cruz \(aberta/);
await must("update_shape", { name: "lata", changes: { height: 1.2 } });
assert.match(await must("check_textures", { name: "lata" }), /3 pedaços.*sem sobreposição/);
await must("undo");
await must("save_project", { path: join(dir, "p.creator") });
await must("new_project");
await must("open_project", { path: join(dir, "p.creator") });
assert.equal(await must("check_textures", { name: "lata" }), before);
await must("set_texture", { name: "bola", kind: "brick", scale: 0.5 });
assert.match(await must("check_textures", { name: "bola" }), /1\.0\d\d pixels por metro/);
await must("export_glb", { path: resolve("out/aberta.glb") });
await validate(resolve("out/aberta.glb"));
await must("unwrap_uv", { name: "lata", method: "none" });
assert.match(await must("describe_scene", { target: "lata" }), /inteira em cada lado/);

// Peça pesada é aberta fora do processo principal: o app responde no meio.
await must("add_shape", { name: "pesada", shape: { type: "torus", radialSegments: 128, tubularSegments: 128 } });
await must("subdivide", { name: "pesada", levels: 1, smooth: false });
const start = performance.now();
const slow = must("unwrap_uv", { name: "pesada" });
let gap = 0;
for (let done = false, last = performance.now(); !done; ) {
  await must("get_selection");
  gap = Math.max(gap, performance.now() - last);
  last = performance.now();
  done = await Promise.race([slow.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 50))]);
}
console.log(`131 mil triângulos abertos em ${Math.round(performance.now() - start)} ms; maior espera do app ${Math.round(gap)} ms`);
await client.close();
console.log("ok: abrir a peça, costuras, medidas e xadrez");
