// Edição fina da malha: faca, ligar, deslizar, dissolver, ponte e aumentar a seleção. Primeiro direto na conta, depois pelas ferramentas.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import * as THREE from "three";
import { bridge, connect as link, dissolve, expand, knife, slide } from "../src/meshedit.js";
import { deleteFaces, resolveSelection, subdivideFaces, toGeometry, topology, faceNormal, faceCenter, type EditResult, type Selection, type Topology } from "../src/topology.js";
import { connect, solid, validate } from "./helpers.js";

const box = (...s: [number, number, number]) => topology(new THREE.BoxGeometry(...s));
function after(r: EditResult): { t: Topology; sel: Selection } {
  const geo = toGeometry(r.mesh);
  const t = topology(geo, geo.userData.polys);
  return { t, sel: resolveSelection(t, r) };
}
function check(t: Topology, volume: number, what: string) {
  const geo = toGeometry(t);
  geo.computeVertexNormals();
  const s = solid(new THREE.Mesh(geo));
  assert.ok(s.closed, `${what}: malha fechada`);
  assert.ok(Math.abs(s.volume - volume) < 1e-5, `${what}: volume ${s.volume}, esperado ${volume}`);
}
const facing = (t: Topology, x: number, y: number, z: number) => t.faces.findIndex((_, f) => faceNormal(t, f).dot(new THREE.Vector3(x, y, z)) > 0.99);
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const at = (t: Topology, x: number, y: number, z: number) => {
  for (let i = 0; i < t.pos.length / 3; i++) if (Math.hypot(t.pos[i * 3] - x, t.pos[i * 3 + 1] - y, t.pos[i * 3 + 2] - z) < 1e-4) return i;
  throw new Error(`sem vértice em ${x}, ${y}, ${z}`);
};

// Plano deitado no meio: 4 paredes partidas em 2.
let r = after(knife(box(1, 1, 1), {}, { point: v(0, 0, 0), normal: v(0, 1, 0) }));
check(r.t, 1, "plano reto");
assert.deepEqual([r.t.pos.length / 3, r.t.faces.length, r.sel.vertices!.length], [12, 10, 4]);
// Plano torto passando por quinas, e um corte por cima do outro.
r = after(knife(box(1, 1, 1), {}, { point: v(0, 0, 0), normal: v(1, 1, 1) }));
check(r.t, 1, "plano torto");
r = after(knife(r.t, {}, { point: v(0.1, 0, 0), normal: v(1, 0.3, -0.2) }));
check(r.t, 1, "corte em cima de corte");
assert.ok(r.t.loops.some((l) => l.length > 4), "sobram faces de muitos lados inteiras");
// Só na frente: a linha atravessa a face da frente; as vizinhas ganham os pontos e não abre fresta.
const line = { a: v(-1, 0.1, 0.5), b: v(1, 0.1, 0.5), eye: v(0, 0.1, 5) };
r = after(knife(box(1, 1, 1), {}, null, { ...line, through: false }));
check(r.t, 1, "linha na frente");
assert.equal(r.t.faces.length, 7);
r = after(knife(box(1, 1, 1), {}, null, { ...line, through: true }));
check(r.t, 1, "linha atravessando");
assert.equal(r.t.faces.length, 10, "frente, trás e os dois lados");
// Linha curta numa placa com divisões: só corta onde passa.
const grid = topology(new THREE.PlaneGeometry(4, 4, 4, 4));
r = after(knife(grid, {}, null, { a: v(-0.9, 0.3, 0), b: v(0.9, 0.3, 0), eye: v(0, 0, 9), through: false }));
assert.equal(r.t.faces.length, 18, "duas casas cortadas");
// Peça na frente protege a de trás.
const ball = topology(new THREE.SphereGeometry(1, 24, 12));
const front = knife(ball, {}, null, { a: v(-2, 0.05, 1), b: v(2, 0.05, 1), eye: v(0, 0.05, 6), through: false });
check(after(front).t, solidOf(ball).volume, "esfera");
for (const i of after(front).sel.vertices!) assert.ok(after(front).t.pos[i * 3 + 2] > -0.01, "não corta atrás");
assert.throws(() => knife(box(1, 1, 1), {}, { point: v(0, 3, 0), normal: v(0, 1, 0) }), /não atravessa/);

// Ligar: diagonal numa face; dois pontos longe, por cima das faces do meio.
const cube = box(1, 1, 1);
r = after(link(cube, { vertices: [at(cube, -0.5, -0.5, 0.5), at(cube, 0.5, 0.5, 0.5)] }));
check(r.t, 1, "ligar na face");
const g0 = topology(new THREE.PlaneGeometry(4, 4, 4, 4));
r = after(link(g0, { vertices: [at(g0, -2, -1, 0), at(g0, 2, 1, 0)] }));
assert.equal(r.t.faces.length, 20, `ligar longe corta as 4 casas do caminho (${r.t.faces.length})`);
assert.throws(() => link(cube, { vertices: [0, 1, 2] }), /2 vértices/);

// Dissolver desfaz o corte; face com furo no meio vira uma só.
let cut = after(knife(box(1, 1, 1), {}, { point: v(0, 0, 0), normal: v(0, 1, 0) }));
const seam = cut.t.edges.filter(([a, b]) => cut.sel.vertices!.includes(a) && cut.sel.vertices!.includes(b));
r = after(dissolve(cut.t, { edges: seam }));
check(r.t, 1, "dissolver aresta");
assert.deepEqual([r.t.pos.length / 3, r.t.faces.length], [8, 6], "volta a ser a caixa");
const sub = after(subdivideFaces(cube, { faces: [facing(cube, 0, 1, 0)] }));
r = after(dissolve(sub.t, { faces: sub.sel.faces }));
check(r.t, 1, "dissolver faces");
assert.equal(r.t.faces.length, sub.t.faces.length - 3, "as 4 viram 1");
r = after(dissolve(sub.t, { vertices: [at(sub.t, 0, 0.5, 0)] }));
check(r.t, 1, "dissolver vértice");
assert.equal(r.t.pos.length / 3, sub.t.pos.length / 3 - 1);

// Deslizar: 1 encosta na aresta do lado, e o volume da caixa não muda.
for (const amount of [0.5, -0.5]) {
  r = after(slide(cut.t, { edges: seam }, amount));
  check(r.t, 1, "deslizar");
  const ys = r.sel.vertices!.map((i) => r.t.pos[i * 3 + 1]);
  assert.ok(ys.every((y) => Math.abs(Math.abs(y) - 0.25) < 1e-6 && y === ys[0]), `todos juntos pro mesmo lado (${ys})`);
}

// Ponte: duas faces opostas viram um túnel; caixas com bordas abertas viram uma peça só.
const hole = after(subdivideFaces(cube, { faces: [facing(cube, 0, 1, 0), facing(cube, 0, -1, 0)] }));
const mouth = [1, -1].map((s) => hole.t.faces.findIndex((_, f) => faceNormal(hole.t, f).y * s > 0.9 && faceCenter(hole.t, f).x > 0 && faceCenter(hole.t, f).z > 0));
r = after(bridge(hole.t, { faces: mouth }));
check(r.t, 1 - 0.25, "túnel");
const pair = topology(twoBoxes());
const open = after(deleteFaces(pair, { faces: pair.faces.map((_, f) => f).filter((f) => Math.abs(faceCenter(pair, f).x) < 0.6 && Math.abs(faceNormal(pair, f).x) > 0.9) }));
const border = open.t.edges.filter(([a, b]) => Math.abs(open.t.pos[a * 3]) < 0.6 && Math.abs(open.t.pos[b * 3]) < 0.6 && Math.sign(open.t.pos[a * 3]) === Math.sign(open.t.pos[b * 3]));
r = after(bridge(open.t, { edges: border }));
check(r.t, 1 + 1 + 1, "ponte entre bordas");
// Bocas com quantidade diferente de pontos.
const tube = topology(merge(new THREE.CylinderGeometry(0.2, 0.2, 1, 12).translate(0, 2, 0), new THREE.CylinderGeometry(0.4, 0.4, 1, 7)));
const ring = (y: number) => tube.edges.filter(([a, b]) => [a, b].every((i) => Math.abs(tube.pos[i * 3 + 1] - y) < 1e-5 && Math.hypot(tube.pos[i * 3], tube.pos[i * 3 + 2]) > 0.1));
const caps = tube.faces.map((_, f) => f).filter((f) => (Math.abs(faceCenter(tube, f).y - 1.5) < 1e-5 && faceNormal(tube, f).y < -0.9) || (Math.abs(faceCenter(tube, f).y - 0.5) < 1e-5 && faceNormal(tube, f).y > 0.9));
r = after(bridge(tube, { faces: caps }));
assert.ok(ring(1.5).length === 12 && solidOf(r.t).closed && solidOf(r.t).volume > 0.5, "ponte de 12 pra 7 pontos fecha");
assert.throws(() => bridge(cube, { faces: [0] }), /2 contornos/);

// Aumentar a seleção num cilindro de 8 lados com 3 cortes.
const cyl = topology(new THREE.CylinderGeometry(0.5, 0.5, 1, 8, 4, true));
const level = cyl.edges.find(([a, b]) => Math.abs(cyl.pos[a * 3 + 1]) < 1e-6 && Math.abs(cyl.pos[b * 3 + 1]) < 1e-6)!;
const tall = cyl.edges.find(([a, b]) => Math.abs(cyl.pos[a * 3 + 1] - cyl.pos[b * 3 + 1]) > 0.1)!;
assert.equal(expand(cyl, { edges: [level] }, "loop").edges!.length, 8, "volta do cilindro");
assert.equal(expand(cyl, { edges: [tall] }, "loop").edges!.length, 4, "linha de cima a baixo");
assert.equal(expand(cyl, { edges: [level] }, "ring").edges!.length, 5, "paralelas de cima a baixo");
assert.equal(expand(cyl, { edges: [tall] }, "face_loop").faces!.length, 8, "tira em volta");
const more = expand(cyl, { faces: [9] }, "grow");
assert.ok(more.faces!.length > 1 && expand(cyl, more, "shrink").faces!.includes(9), "aumentar e diminuir");

function merge(a: THREE.BufferGeometry, b: THREE.BufferGeometry) {
  const [x, y] = [a.toNonIndexed().getAttribute("position").array, b.toNonIndexed().getAttribute("position").array];
  return new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute([...x, ...y], 3));
}
function twoBoxes() {
  return merge(new THREE.BoxGeometry(1, 1, 1).translate(-1, 0, 0), new THREE.BoxGeometry(1, 1, 1).translate(1, 0, 0));
}
function solidOf(t: Topology) {
  const geo = toGeometry(t);
  geo.computeVertexNormals();
  return solid(new THREE.Mesh(geo));
}

// Pelas ferramentas, com os números que a IA lê.
const { client, must, mustFail, shoot } = await connect();
const count = async (name: string) => /(\d+) vértices, \d+ arestas, (\d+) faces/.exec(await must("get_mesh", { name, limit: 2000 }))!.slice(1).map(Number);
await must("add_shape", { name: "viga", shape: { type: "box", width: 2, height: 0.4, depth: 0.4 }, position: [0, 0.2, 0], flat: true, color: "#c98a4b" });
let out = await must("edit_mesh", { name: "viga", op: "knife", point: [0.3, 0, 0], normal: [1, 0, 0] });
assert.match(out, /Corte feito em 4 face\(s\).*Selecionado depois: vértices \[(\d+, ){3}\d+\]/);
const verts = /vértices \[([^\]]*)\]/.exec(out)![1].split(", ").map(Number);
const mesh = await must("get_mesh", { name: "viga" });
for (const i of verts) assert.match(mesh, new RegExp(`v${i} \\(0\\.3, `), "a seleção devolvida é mesmo a do corte");
const seamEdge = /Arestas: (.*)/.exec(mesh)![1].split(" ").map((e) => e.split("-").map(Number)).find(([a, b]) => verts.includes(a) && verts.includes(b))!;
assert.match(await must("get_mesh", { name: "viga", expand: "loop", edges: [seamEdge] }), /loop: arestas \[/);
out = await must("edit_mesh", { name: "viga", op: "slide", edges: [seamEdge], expand: "loop", amount: 0.5 });
assert.match(out, /4 aresta\(s\) deslizada/);
await must("edit_mesh", { name: "viga", op: "knife", line: [[-0.6, 0.5, 0.2], [-0.3, -0.5, 0.2]], eye: [-0.45, 0, 4] });
const n = await count("viga");
await must("undo");
await must("redo");
assert.deepEqual(await count("viga"), n, "desfazer e refazer guardam as faces");
await mustFail("edit_mesh", { name: "viga", op: "knife", line: [[0, 0, 0], [1, 0, 0]] }, "eye");
await mustFail("edit_mesh", { name: "viga", op: "bridge", faces: [0] }, "2 contornos");
await must("add_shape", { name: "arco", shape: { type: "box" }, position: [0, 0.9, 0], flat: true, color: "#8a8f96" });
const arc = await must("get_mesh", { name: "arco" });
const sides = [...arc.matchAll(/f(\d+) .* normal \((-?1), 0, 0\)/g)].map((m) => Number(m[1]));
out = await must("edit_mesh", { name: "arco", op: "inset", faces: sides, amount: 0.4, individual: true });
await must("edit_mesh", { name: "arco", op: "bridge", faces: /faces \[([^\]]*)\]/.exec(out)![1].split(", ").map(Number) });
await shoot("fina", { views: ["iso", "front"], width: 700, height: 600 });
const file = resolve("out/fina.glb");
await must("export_glb", { path: file });
await validate(file);
await client.close();
console.log("ok: edição fina da malha");
