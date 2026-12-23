// Curva por pontos e fila que segue a curva. Primeiro a conta da malha, depois pelas ferramentas, salvando, abrindo e exportando.
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as THREE from "three";
import { buildCurve, type CurveSpec } from "../src/curve.js";
import { connect, solid, validate } from "./helpers.js";

const spec = (s: Partial<CurveSpec>): CurveSpec => ({ type: "curve", points: [[0, 0, 0], [0, 0, 2]], mode: "smooth", radius: 0.1, sides: 12, steps: 10, ends: "flat", ...s });
const measure = (s: Partial<CurveSpec>) => solid(new THREE.Mesh(buildCurve(spec(s))));
const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a}, esperado ${b}`);

const disc = 6 * Math.sin((2 * Math.PI) / 12) * 0.01;
near(measure({}).volume, disc * 2, 1e-6, "cano reto");
assert.equal(buildCurve(spec({ steps: 40 })).index!.count / 3, 12 * 2 + 10 * 2, "reta não ganha anel no meio");
near(measure({ mode: "straight", points: [[0, 0, 0], [1, 0, 0], [1, 1, 0]] }).volume, disc * 2, 1e-6, "quina em L não afina");
near(measure({ mode: "bezier", points: [[0, 0, 0], [0, 0, 0.5], [0, 0, 1.5], [0, 0, 2]] }).volume, disc * 2, 1e-6, "bezier reta");
const ring = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [Math.cos((i * Math.PI) / 4), 0.2 * (i % 2), Math.sin((i * Math.PI) / 4)] as [number, number, number]);
const forms: [string, Partial<CurveSpec>][] = [
  ["chifre", { points: [[0, 0, 0], [0, 1, 0.3], [0.4, 1.5, 0.9]], taper: [1, 0], ends: "round" }],
  ["duas pontas finas", { points: [[0, 0, 0], [0, 1, 0.3], [0.4, 1.5, 0.9]], taper: [0, 1, 0] }],
  ["volta fechada", { points: ring, closed: true }],
  ["volta de bezier", { mode: "bezier", closed: true, points: [[1, 0, 0], [1, 0, 1], [-1, 0, 1], [-1, 0, 0], [-1, 0, -1], [1, 0, -1]] }],
  ["ponta redonda", { ends: "round" }],
  ["trilho", { points: ring, closed: true, profile: [[-0.05, 0], [0.05, 0], [0.02, 0.04], [0.02, 0.1], [-0.02, 0.1], [-0.02, 0.04]] }],
  ["calha ao contrário", { points: ring.slice(0, 5), profile: [[-0.1, 0.1], [-0.08, 0.1], [-0.08, 0.02], [0.08, 0.02], [0.08, 0.1], [0.1, 0.1], [0.1, 0], [-0.1, 0]] }],
  ["torcida", { mode: "straight", profile: [[-0.1, -0.02], [0.1, -0.02], [0.1, 0.02], [-0.1, 0.02]], twist: 180 }],
];
for (const [what, s] of forms) {
  const m = measure(s);
  assert.ok(m.closed && m.volume > 0, `${what}: fechada e com as faces pra fora (${JSON.stringify(m)})`);
}
assert.equal(measure({ ends: "open" }).closed, false, "cano aberto não tem tampa");

const { client, must, mustFail, shoot } = await connect();
await must("add_shape", { name: "cabo", shape: { type: "curve", points: [[-3, 2, 0], [-1.5, 1.2, 0], [0, 2, 0], [1.5, 1.2, 0.5], [3, 2, 0]], radius: 0.04, ends: "round" }, color: "#2b2d31" });
await must("add_shape", { name: "chifre", shape: { type: "curve", points: [[0, 0, 0], [0.5, 0.3, 0], [0.8, 0.9, 0], [0.6, 1.4, 0.2]], radius: 0.2, taper: [1, 0.8, 0.45, 0], sides: 14 }, color: "#d8c7a0", position: [-2.6, 0, 1.6] });
await must("add_shape", { name: "trilho", shape: { type: "curve", points: [[-3, 0.1, 3.4], [0, 0.1, 2.6], [3, 0.1, 3.4]], profile: [[-0.06, 0], [0.06, 0], [0.015, 0.03], [0.015, 0.09], [0.04, 0.1], [0.04, 0.13], [-0.04, 0.13], [-0.04, 0.1], [-0.015, 0.09], [-0.015, 0.03]] }, color: "#8b9098", metalness: 0.8, roughness: 0.4 });
await must("add_shape", { name: "caminho", shape: { type: "curve", points: [[-3, 0, -1], [-1, 0.2, -2], [1, 0.1, -1], [3, 0.4, -2]], radius: 0.01 } });
await mustFail("add_shape", { shape: { type: "curve", mode: "bezier", points: [[0, 0, 0], [1, 0, 0], [1, 1, 0]] } }, "alça");
await mustFail("add_shape", { shape: { type: "curve", points: [[0, 0, 0], [0, 0, 0]] } }, "mesmo lugar");
await mustFail("update_shape", { name: "chifre", changes: { taper: [0, 0] } }, "sem grossura");

// Cerca: postes em pé e tábuas esticadas em cada vão.
await must("add_shape", { name: "poste", shape: { type: "box", width: 0.1, height: 0.9, depth: 0.1 }, color: "#7a5a3a" });
await must("add_shape", { name: "tabua", shape: { type: "box", width: 0.6, height: 0.12, depth: 0.03 }, color: "#94704a" });
assert.match(await must("repeat_on_curve", { name: "poste", curve: "caminho", spacing: 0.8, offset: [0, 0.45], newName: "postes" }), /Fila "postes" com 10 peça/);
await must("repeat_on_curve", { name: "tabua", curve: "caminho", count: 9, between: true, offset: [0.06, 0.65], newName: "tabuas" });
await must("add_shape", { name: "dormente", shape: { type: "box", width: 0.5, height: 0.06, depth: 0.12 }, color: "#5a4634" });
await must("repeat_on_curve", { name: "dormente", curve: "trilho", spacing: 0.3, offset: [0, -0.03], upright: false });
await must("add_shape", { name: "elo", shape: { type: "torus", radius: 0.07, tube: 0.018, radialSegments: 6, tubularSegments: 14 }, color: "#a5abb5", metalness: 0.9, roughness: 0.3, scale: [1.5, 1, 1] });
await must("add_shape", { name: "fio", shape: { type: "curve", points: [[0.4, 1.9, 1.5], [1.5, 1, 1.5], [2.6, 1.9, 1.5]] } });
await must("repeat_on_curve", { name: "elo", curve: "fio", spacing: 0.17, axis: "x", upright: false, turn: 90, newName: "corrente" });
await must("delete_object", { name: "fio" });
await mustFail("repeat_on_curve", { name: "corrente", count: 5 }, "apagada");
await mustFail("repeat_on_curve", { name: "chifre", curve: "poste" }, "não é uma curva");
await mustFail("repeat_on_curve", { name: "chifre", curve: "cabo", spacing: 0.0001 }, "limite");
assert.match(await must("describe_scene", { levels: 99 }), /chifre \(curve\).*4 pontos \(smooth\)/);
await shoot("curvas", { views: ["iso", "front"], width: 1024, height: 700 });

const dir = tmpdir();
const count = (text: string, re: RegExp) => (text.match(re) ?? []).length;
const posts = async () => count(await must("describe_scene", { target: "postes" }), /- poste(_\d+)? /g);
const before = await posts();
// Curva mais comprida: a fila ganha postes; desfazer volta.
await must("update_shape", { name: "caminho", changes: { points: [[-3, 0, -1], [-1, 0.2, -2], [1, 0.1, -1], [3, 0.4, -2], [6, 0, -2]] } });
const longer = await posts();
assert.ok(longer > before, `a fila cresce com a curva (${before} -> ${longer})`);
await must("undo");
assert.equal(await posts(), before);
await must("update_object", { name: "caminho", newName: "divisa" });
await must("repeat_on_curve", { name: "postes", count: 5 });
assert.equal(await posts(), 5);

// Salvar e abrir: a curva continua editável e a fila continua seguindo.
const file = join(dir, `curva-${process.pid}.creator`);
await must("save_project", { path: file });
await must("clear_scene");
await must("open_project", { path: file });
await must("update_shape", { name: "chifre", changes: { radius: 0.25 } });
await must("update_object", { name: "divisa", position: [0, 0.5, 0] });
const moved = await must("export_glb", { path: resolve("out/curvas.glb") });
assert.ok(moved);
const { numWarnings, json } = await validate(resolve("out/curvas.glb"));
const node = json.nodes.find((n: any) => n.name === "poste");
near(node.matrix[13], 0.95, 1e-3, "poste acompanha a curva que subiu depois de aberta");
const shared = json.nodes.filter((n: any) => /^poste/.test(n.name) && n.mesh !== undefined).map((n: any) => n.mesh);
assert.ok(shared.length === 5 && new Set(shared).size === 1, "cópias dividem a mesma malha no arquivo");
await must("mirror", { name: "chifre", axis: "x" });
await must("duplicate_object", { name: "cabo", newName: "cabo2", position: [0, 1, 0] });
await must("update_shape", { name: "cabo2", changes: { radius: 0.1 } });
console.log(`avisos no validador: ${numWarnings}`);
console.log("ok: curvas e fila na curva");
await client.close();
