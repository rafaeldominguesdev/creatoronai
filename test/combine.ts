// Furar, juntar e parte em comum: volume exato, malha fechada, faces planas grandes no modo de edição.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import * as THREE from "three";
import { connect, solid, validate } from "./helpers.js";

const { client, must, mustFail, shoot } = await connect();
const file = join(process.env.CREATORONAI_USER_DATA!, "furos.creator");
async function piece(name: string) {
  await must("save_project", { path: file });
  const scene = new THREE.ObjectLoader().parse(JSON.parse(await readFile(file, "utf8")).scene);
  scene.updateMatrixWorld(true);
  return scene.getObjectByName(name) as THREE.Mesh;
}
async function check(name: string, volume: number, what: string) {
  const s = solid(await piece(name));
  assert.ok(s.closed, `${what}: malha com rachadura`);
  assert.ok(s.normals, `${what}: face virada`);
  assert.ok(Math.abs(s.volume - volume) < Math.max(volume * 2e-4, 1e-7), `${what}: volume ${s.volume}, devia ser ${volume}`);
}
const faces = async (name: string) => Number(/(\d+) faces/.exec(await must("get_mesh", { name, limit: 1 }))![1]);
const poly = (n: number, r: number) => (n / 2) * Math.sin((2 * Math.PI) / n) * r * r;

// Parede com porta rente ao chão e à espessura, janela retangular e janela em arco, tudo de uma vez.
await must("add_shape", { name: "parede", shape: { type: "box", width: 5, height: 3, depth: 0.2 }, position: [0, 1.5, 0], color: "#d8c9a8" });
await must("add_group", { name: "furos" });
await must("add_shape", { name: "vao_porta", parent: "furos", shape: { type: "box", width: 0.9, height: 2.1, depth: 0.2 }, position: [-1.5, 1.05, 0] });
await must("add_shape", { name: "vao_janela", parent: "furos", shape: { type: "box", width: 0.8, height: 0.8, depth: 1 }, position: [0, 1.6, 0] });
const arch: [number, number][] = [[-0.5, 0], [0.5, 0], [0.5, 0.8]];
for (let i = 1; i <= 16; i++) arch.push([0.5 * Math.cos((i / 16) * Math.PI), 0.8 + 0.5 * Math.sin((i / 16) * Math.PI)]);
await must("add_shape", { name: "vao_arco", parent: "furos", shape: { type: "extrude", points: arch, depth: 0.6 }, position: [1.5, 0.9, 0] });
let out = await must("combine", { name: "parede", with: "furos" });
assert.match(out, /"parede" furada com "vao_porta", "vao_janela", "vao_arco"/);
assert.doesNotMatch(await must("describe_scene", { levels: 99 }), /vao_|furos/, "as peças que furam somem");
await check("parede", (15 - 0.9 * 2.1 - 0.64 - (0.8 + poly(32, 0.5) / 2)) * 0.2, "parede");
// 6 lados (o de baixo em 2 por causa da porta) + 3 da porta + 4 da janela + 19 do arco.
assert.equal(await faces("parede"), 7 + 3 + 4 + 19, "faces planas grandes, sem triângulos soltos");
const wall = await piece("parede");
assert.equal((wall.material as THREE.MeshStandardMaterial).color.getHexString(), "d8c9a8");

// O mesmo num grupo girado e com escala, e a ferramenta solta na cena, rente à face.
await must("add_group", { name: "torto", position: [6, 0, 1], rotation: [10, 35, -20], scale: [1, 1.5, 1] });
await must("add_shape", { name: "muro", parent: "torto", shape: { type: "box", width: 3, height: 2, depth: 0.3 }, position: [0, 1, 0] });
await must("add_shape", { name: "corte", parent: "torto", shape: { type: "box", width: 1, height: 1, depth: 0.3 }, position: [0.4, 0.5, 0] });
await must("update_object", { name: "corte", parent: "" });
await must("combine", { name: "muro", with: ["corte"] });
await check("muro", (6 - 1) * 0.3 * 1.5, "muro torto");
assert.equal(await faces("muro"), 7 + 3);
// Peça girada que não é caixa: face inclinada rente a outra face inclinada.
await must("add_shape", { name: "rampa", shape: { type: "extrude", points: [[0, 0], [2, 0], [0, 1]], depth: 1 }, position: [6, 0, -4], rotation: [0, 17, 0] });
await must("add_shape", { name: "degrau", shape: { type: "extrude", points: [[0.5, 0], [1.5, 0], [1.5, 0.25], [0.5, 0.75]], depth: 0.4 }, position: [6, 0, -4], rotation: [0, 17, 0] });
await must("combine", { name: "rampa", with: "degrau" });
await check("rampa", 1 - 0.5 * 0.4, "rampa");

// Cano oco com a mesma altura do furo, e dado com bolinhas.
await must("add_shape", { name: "cano", shape: { type: "cylinder", radiusTop: 0.5, radiusBottom: 0.5, height: 2, segments: 32 }, position: [0, 1, 3], rotation: [0, 0, -40], color: "#7f8a94", metalness: 0.7, roughness: 0.4 });
await must("add_shape", { name: "miolo", shape: { type: "cylinder", radiusTop: 0.4, radiusBottom: 0.4, height: 2, segments: 32 }, position: [0, 1, 3], rotation: [0, 0, -40] });
await must("combine", { name: "cano", with: "miolo" });
await check("cano", (poly(32, 0.5) - poly(32, 0.4)) * 2, "cano");
assert.equal(await faces("cano"), 66, "32 por fora, 32 por dentro e 2 anéis");

await must("add_shape", { name: "dado", shape: { type: "box" }, position: [2, 0.5, 3], color: "#c8402c" });
const dots: string[] = [];
const spots: [number, number, number][] = [[2, 1, 3], [1.75, 0.25, 3.5], [2.25, 0.75, 3.5], [2.5, 0.75, 2.75], [2.5, 0.5, 3], [2.5, 0.25, 3.25]];
for (const [i, position] of spots.entries()) {
  await must("add_shape", { name: `bola_${i}`, shape: { type: "sphere", radius: 0.12, segments: 24 }, position });
  dots.push(`bola_${i}`);
}
await must("combine", { name: "dado", with: dots, keep: true });
let s = solid(await piece("dado"));
assert.ok(s.closed && s.volume < 1 - 6 * 0.0033 && s.volume > 1 - 6 * 0.0037, `dado: ${s.volume}`);
assert.match(await must("describe_scene", { levels: 99 }), /bola_5/, "keep deixa as peças");
for (const n of dots) await must("delete_object", { name: n });

// Juntar: caixas encostadas viram uma só, mesmo quando uma só encosta na outra que também vai entrar.
for (const [i, x] of [0, 1, 2].entries()) await must("add_shape", { name: `bloco_${i}`, shape: { type: "box" }, position: [-4 + x, 0.5, 3] });
await must("combine", { name: "bloco_0", with: ["bloco_2", "bloco_1"], op: "union" });
await check("bloco_0", 3, "blocos juntos");
assert.equal(await faces("bloco_0"), 6, "três caixas em fila viram uma caixa");
// Parte em comum e peças com escala negativa.
await must("add_shape", { name: "lente", shape: { type: "box" }, position: [-4, 0.5, 5], scale: [-1, 1, 1] });
await must("add_shape", { name: "lente2", shape: { type: "box" }, position: [-3.5, 0.75, 5] });
await must("combine", { name: "lente", with: "lente2", op: "intersect" });
await check("lente", 0.5 * 0.75, "parte em comum");

// Erros claros, sem estragar nada.
await must("add_shape", { name: "longe", shape: { type: "box" }, position: [0, 0.5, -8] });
await must("add_shape", { name: "piso", shape: { type: "plane" }, position: [0, 0.5, -8] });
await must("add_shape", { name: "gigante", shape: { type: "box", width: 3, height: 3, depth: 3 }, position: [0, 0.5, -8] });
await mustFail("combine", { name: "parede", with: "longe" }, "\"longe\" não encosta em \"parede\"");
await mustFail("combine", { name: "parede", with: "longe", op: "union" }, "não encosta");
await mustFail("combine", { name: "longe", with: "piso" }, "peça aberta");
await mustFail("combine", { name: "longe", with: "gigante" }, "Não sobraria nada");
await mustFail("combine", { name: "longe", with: "longe" }, "ela mesma");
await mustFail("combine", { name: "torto", with: "longe" }, "é um grupo");
assert.match(await must("describe_scene", { levels: 99 }), /longe \(box\)/);
for (const n of ["longe", "piso", "gigante"]) await must("delete_object", { name: n });

// O modo de edição continua valendo em cima do resultado: chanfro na borda da janela, corte, extrusão, simetria.
await must("add_shape", { name: "chapa", shape: { type: "box", width: 2, height: 2, depth: 0.2 }, position: [-4, 1, -3] });
await must("add_shape", { name: "quadrado", shape: { type: "box", width: 0.6, height: 0.6, depth: 1 }, position: [-4, 1, -3] });
await must("combine", { name: "chapa", with: "quadrado" });
const ok = async (what: string, volume?: number) => {
  const r = solid(await piece("chapa"));
  assert.ok(r.closed && r.normals, `${what}: malha aberta ou virada`);
  if (volume) assert.ok(Math.abs(r.volume - volume) < 1e-4, `${what}: ${r.volume}`);
};
const front = async () => {
  const m = await must("get_mesh", { name: "chapa", direction: [0, 0, 1], angle: 5 });
  const f = /f(\d+) \[([^\]]+)\] furo \[([^\]]+)\]/.exec(m)!;
  return { face: Number(f[1]), rim: f[3].split(" ").map(Number) };
};
let f = await front();
assert.equal(f.rim.length, 4, "a face da frente é uma só, com o contorno do furo");
await must("edit_mesh", { name: "chapa", op: "bevel", edges: f.rim.map((v, i) => [v, f.rim[(i + 1) % 4]]), width: 0.05 });
// Tronco de pirâmide que o chanfro tirou, menos o que já era furo.
await ok("chanfro no furo", (4 - 0.36) * 0.2 - ((0.05 / 3) * (0.36 + 0.49 + 0.6 * 0.7) - 0.36 * 0.05));
f = await front();
await mustFail("edit_mesh", { name: "chapa", op: "inset", faces: [f.face] }, "tem um furo no meio");
await must("edit_mesh", { name: "chapa", op: "extrude", faces: [f.face], distance: 0.1 });
await ok("extrusão da face com furo");
f = await front();
await must("edit_mesh", { name: "chapa", op: "loop_cut", edges: [[f.rim[0], f.rim[1]]], cuts: 2 });
await ok("corte que termina na face com furo");
const side = /f(\d+) \[/.exec((await must("get_mesh", { name: "chapa", direction: [1, 0, 0], angle: 5 })).split("Faces:")[1])!;
await must("edit_mesh", { name: "chapa", op: "subdivide", faces: [Number(side[1])] });
await ok("subdividir a vizinha");
f = await front();
await must("edit_mesh", { name: "chapa", op: "subdivide", faces: [f.face] });
await ok("subdividir a face com furo");
await must("mirror", { name: "chapa", mode: "symmetric" });
await ok("simetria");
// Furo fora do centro: a simetria corta a face com furo e refaz o outro lado.
await must("mirror", { name: "parede", mode: "symmetric", keep: "-" });
await check("parede", (15 - 2 * 0.9 * 2.1 - 0.64) * 0.2, "parede simétrica");
await must("undo");
assert.equal(await faces("parede"), 33);

// Desfazer, copiar e abrir de novo guardam tudo.
await must("duplicate_object", { name: "parede", newName: "parede2", position: [0, 1.5, -6] });
assert.equal(await faces("parede2"), 33);
await must("mirror", { name: "parede2", newName: "parede3", at: -3 });
assert.equal(await faces("parede3"), 33);
await piece("parede");
await must("open_project", { path: file });
assert.equal(await faces("parede"), 33);
await must("delete_object", { name: "parede3" });

await shoot("furos", { views: ["iso"], width: 1024, height: 700 });
for (const n of ["parede", "cano", "dado", "chapa", "muro"]) await shoot(`furo-${n}`, { target: n, views: ["iso"], width: 700, height: 600 });
await must("export_glb", { path: resolve("out/furos.glb") });
const { json, numWarnings } = await validate("out/furos.glb");
assert.ok(!JSON.stringify(json).includes("polys"), "dado do editor não vai pro arquivo");
await must("export_glb", { path: resolve("out/furos-leve.glb"), light: true });
await validate("out/furos-leve.glb");
console.log(`furos: .glb com 0 erros e ${numWarnings} avisos`);
await client.close();
console.log("ok: furar, juntar e parte em comum");
