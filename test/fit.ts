// Peças atravessadas, soltas, afundadas e no mesmo plano: medidas conhecidas contra a resposta, e o que é encaixe não vira aviso.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, validate } from "./helpers.js";

const { client, must, mustFail, call } = await connect();
type Case = { kind: string; a: string; b?: string; cm: number; move?: number[]; time?: number; more?: number; text: string };
const check = async (args = {}) => JSON.parse(await must("check_fit", { json: true, limit: 100, ...args })) as { cases: Case[]; total: number; pieces: number };
const box = (name: string, size: number[], position: number[], extra = {}) => must("add_shape", { name, shape: { type: "box", width: size[0], height: size[1], depth: size[2] }, position, ...extra });
const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a}, esperado ${b}`);
const fresh = () => must("clear_scene");
// Faz o que a resposta mandou e confere que o aviso some.
async function repair(c: Case) {
  await must("transform_objects", { names: [c.a], move: c.move });
  const left = (await check()).cases.filter((x) => x.kind === c.kind);
  assert.equal(left.length, 0, `o conserto não resolveu: ${JSON.stringify(left)}`);
}

// Caixa 5 cm dentro da parede.
await box("parede", [4, 2.5, 0.2], [0, 1.25, 0]);
await box("armario", [1, 2, 0.6], [0, 1, 0.35]);
let r = await check();
assert.equal(r.cases.length, 1, JSON.stringify(r.cases));
assert.deepEqual([r.cases[0].kind, r.cases[0].a, r.cases[0].b], ["cross", "armario", "parede"]);
near(r.cases[0].cm, 5, 0.01, "caixa na parede");
near(r.cases[0].move![2], 0.05, 0.002, "move da caixa");
await repair(r.cases[0]);

// Giradas: 7 cm no lado de uma parede a 30 graus.
await fresh();
const [s, c] = [Math.sin(Math.PI / 6), Math.cos(Math.PI / 6)];
await box("parede", [4, 2.5, 0.2], [0, 1.25, 0], { rotation: [0, 30, 0] });
await box("armario", [1, 2, 0.6], [0.33 * s, 1, 0.33 * c], { rotation: [0, 30, 0] });
r = await check();
near(r.cases[0].cm, 7, 0.02, "caixa girada");
await repair(r.cases[0]);

// Bola 3 cm dentro da mesa, escala de 2 no grupo da mesa.
await fresh();
await must("add_group", { name: "mesa", scale: [2, 2, 2] });
await box("mesa_tampo", [0.6, 0.05, 0.4], [0, 0.375, 0], { parent: "mesa" });
for (const [i, [x, z]] of [[-0.27, -0.17], [0.27, -0.17], [-0.27, 0.17], [0.27, 0.17]].entries()) await box(`mesa_pe_${i}`, [0.04, 0.36, 0.04], [x, 0.18, z], { parent: "mesa" });
await must("add_shape", { name: "bola", shape: { type: "sphere", radius: 0.2, segments: 64 }, position: [0.1, 0.97, 0.1] });
r = await check();
assert.equal(r.cases.length, 1, JSON.stringify(r.cases));
near(r.cases[0].cm, 3, 0.05, "bola na mesa");
await repair(r.cases[0]);

// Móvel de várias peças na parede: um caso só, e o conserto move o grupo.
await fresh();
await box("parede", [4, 2.5, 0.2], [0, 1.25, 0]);
await must("add_group", { name: "banco", position: [0.3, 0, 0.32] });
await box("banco_assento", [1, 0.05, 0.5], [0, 0.475, 0], { parent: "banco" });
for (const [i, [x, z]] of [[-0.45, -0.22], [0.45, -0.22], [-0.45, 0.22], [0.45, 0.22]].entries()) await box(`banco_pe_${i}`, [0.05, 0.46, 0.05], [x, 0.23, z], { parent: "banco" });
r = await check();
assert.equal(r.cases.length, 1, JSON.stringify(r.cases));
assert.deepEqual([r.cases[0].a, r.cases[0].b, r.cases[0].more], ["banco", "parede", 2]);
near(r.cases[0].cm, 3, 0.05, "banco na parede");
await repair(r.cases[0]);
// O mesmo quarto dentro de um grupo só: tem chão, então é um lugar e o que está nele se compara.
await must("undo");
await box("piso", [4, 0.1, 4], [0, -0.05, 0]);
await must("group_objects", { names: ["parede", "banco", "piso"], newName: "quarto" });
r = await check();
assert.deepEqual(r.cases.map((x) => [x.a, x.b]), [["banco", "parede"]], JSON.stringify(r.cases));

// Atravessando de lado a lado: braço de 8 cm no meio do tronco de 20 cm.
await fresh();
await box("tronco", [0.4, 0.6, 0.2], [0, 1.2, 0]);
await must("add_shape", { name: "braco", shape: { type: "capsule", radius: 0.04, length: 0.8, segments: 24 }, position: [0.05, 1.2, 0.02], rotation: [90, 0, 0] });
r = await check();
const through = r.cases.find((x) => x.kind === "cross")!;
near(through.cm, 8, 0.6, "braço atravessando");
await repair(through);

// Toda dentro da outra também aparece.
await fresh();
await box("cofre", [1, 1, 1], [0, 0.5, 0]);
await box("moeda", [0.1, 0.1, 0.1], [0.2, 0.4, 0.1]);
r = await check();
assert.equal(r.cases[0]?.a, "moeda", JSON.stringify(r));
await repair(r.cases[0]);

// Encostar não é atravessar, e encaixe de ponta (prego, cabo) não é erro.
await fresh();
await box("base", [1, 1, 1], [0, 0.5, 0]);
await box("cima", [0.5, 0.5, 0.5], [0, 1.25, 0]);
await box("tabua", [1, 0.05, 0.3], [2, 0.025, 0]);
await must("add_shape", { name: "prego", shape: { type: "cylinder", radiusTop: 0.004, radiusBottom: 0.004, height: 0.1, segments: 8 }, position: [2, 0.08, 0] });
r = await check();
assert.equal(r.total, 0, JSON.stringify(r.cases));

// Solta no ar e afundada no chão.
await fresh();
await box("chao", [6, 0.2, 6], [0, -0.1, 0]);
await box("caixa_a", [0.5, 0.5, 0.5], [1, 0.25, 0]);
await box("quadro", [0.4, 0.4, 0.1], [-1, 0.52, 0]);
await box("cadeira", [0.5, 1, 0.5], [0, 0.3, 1.5]);
r = await check();
assert.deepEqual(r.cases.map((x) => x.kind).sort(), ["air", "ground"], JSON.stringify(r.cases));
const [air, ground] = ["air", "ground"].map((k) => r.cases.find((x) => x.kind === k)!);
near(air.cm, 32, 0.1, "altura do quadro");
near(ground.cm, 20, 0.1, "cadeira afundada");
await repair(air);
await repair(ground);
// Peça solta do próprio grupo.
await fresh();
await must("add_group", { name: "carro" });
await box("carro_corpo", [2, 0.6, 1], [0, 0.5, 0], { parent: "carro" });
await box("carro_antena", [0.02, 0.4, 0.02], [0.5, 1.07, 0], { parent: "carro" });
r = await check();
assert.deepEqual([r.cases[0]?.kind, r.cases[0]?.a], ["air", "carro_antena"], JSON.stringify(r.cases));
near(r.cases[0].cm, 7, 0.05, "antena solta");

// Mesmo plano: cores diferentes piscam; iguais, não. Repetida no mesmo lugar é outro aviso.
await fresh();
await box("muro", [2, 1, 0.2], [0, 0.5, 0], { color: "#888888" });
await box("faixa", [1, 0.2, 0.1], [0, 0.6, 0.05], { color: "#cc3333" });
r = await check();
assert.ok(r.cases.some((x) => x.kind === "plane" && x.a === "faixa"), JSON.stringify(r.cases));
await must("update_object", { name: "faixa", color: "#888888" });
assert.ok(!(await check()).cases.some((x) => x.kind === "plane"));
await must("duplicate_object", { name: "muro", newName: "outro" });
assert.ok((await check()).cases.some((x) => x.kind === "twin"));

// De propósito: some, e continua depois de copiar, desfazer, salvar e abrir. Não vai no arquivo do jogo.
await fresh();
await box("parede", [4, 2.5, 0.2], [0, 1.25, 0]);
await box("armario", [1, 2, 0.6], [0, 1, 0.35]);
assert.equal((await check()).total, 1);
await must("allow_fit", { a: "armario", b: "parede" });
assert.equal((await check()).total, 0);
await must("undo");
assert.equal((await check()).total, 1);
await must("redo");
assert.equal((await check()).total, 0);
await must("duplicate_object", { name: "armario", newName: "armario2", position: [1.4, 1, 0.35] });
assert.equal((await check()).total, 0, "a cópia do armário na mesma parede");
await must("duplicate_objects", { names: ["parede", "armario"], newName: "copia", step: [0, 0, 5] });
await must("update_object", { name: "armario", newName: "guarda_roupa" });
assert.equal((await check({ target: "copia" })).total, 0, "as duas copiadas juntas");
const dir = mkdtempSync(join(tmpdir(), "creatoronai-fit-"));
await must("save_project", { path: join(dir, "a.creator") });
await must("new_project");
await must("open_project", { path: join(dir, "a.creator") });
assert.equal((await check()).total, 0, "depois de abrir");
await must("export_glb", { path: join(dir, "a.glb") });
const { json } = await validate(join(dir, "a.glb"));
assert.ok(!JSON.stringify(json).includes('"fit"'), "a marca não vai pro jogo");
await must("allow_fit", { a: "guarda_roupa", b: "parede", allow: false });
r = await check();
assert.equal(r.total, 1, JSON.stringify(r.cases));
await mustFail("allow_fit", { a: "guarda_roupa", b: "parede", allow: false }, "Não havia marca");
await mustFail("check_fit", { target: "nada" }, "Não existe");
await mustFail("check_fit", { animation: "voar" }, "Não existe animação");

// Vale a malha que aparece: a peça de origem está longe da parede, a cópia do modificador entra 4 cm nela.
await fresh();
await box("parede", [0.2, 2, 4], [2.1, 1, 0]);
await box("cubo", [0.5, 0.5, 2], [0.29, 0.25, 0]);
assert.equal((await check()).total, 0);
await must("set_modifiers", { name: "cubo", modifiers: [{ type: "array", count: 3, offset: [0.75, 0, 0] }] });
r = await check();
near(r.cases[0]?.cm ?? 0, 4, 0.05, "cópia do modificador na parede");

// Expressão ligada também conta: a bochecha puxada pra fora entra na parede.
await fresh();
await box("parede", [0.2, 2, 4], [0.7, 1, 0]);
await must("add_shape", { name: "bola", shape: { type: "sphere", radius: 0.5, segments: 32 }, position: [0, 0.5, 0] });
await must("shape_key", { name: "bola", op: "add", key: "bico", moves: [{ center: [0.5, 0.5, 0], radius: 0.3, offset: [0.2, 0, 0] }] });
await must("shape_key", { name: "bola", key: "bico", value: 0 });
assert.equal((await check()).total, 0);
await must("shape_key", { name: "bola", key: "bico", value: 1 });
r = await check();
near(r.cases[0]?.cm ?? 0, 10, 0.5, "expressão na parede");

// Pesada: 300 peças e 187 mil triângulos, com uma só errada.
await fresh();
await box("chao", [60, 0.2, 60], [0, -0.1, 0]);
await must("add_shape", { name: "bola", shape: { type: "sphere", radius: 0.5, segments: 26 }, position: [0, 0.5, 0] });
await must("duplicate_object", { name: "bola", count: 19, step: [1.2, 0, 0] });
const row = ["bola", ...Array.from({ length: 19 }, (_, i) => `bola_${i + 1}`)];
for (let i = 1; i < 15; i++) await must("duplicate_objects", { names: row, newName: `fila${i}`, step: [0, 0, i * 1.2] });
await must("transform_objects", { names: ["bola_7"], move: [0.3, 0, 0] });
const start = performance.now();
r = await check();
const took = performance.now() - start;
assert.equal(r.total, 1, JSON.stringify(r.cases));
// A bola de 26 lados tem 49,6 cm no meio, e não 50.
near(r.cases[0].cm, 100 * Math.cos(Math.PI / 26) - 90, 0.02, "bolas");
console.log(`cena pesada: ${Math.round(took)} ms`);
assert.ok(took < (process.env.CI ? 10000 : 5000), `demorou ${took} ms`);

// Biblioteca inteira: nenhum aviso, parado e nas animações que vêm junto.
const kinds = ["tree", "pine", "rock", "bush", "house", "crate", "barrel", "chest", "torch", "fence", "sword", "shield", "mushroom", "terrain", "character", "person"];
const noisy: string[] = [];
for (const kind of kinds)
  for (const seed of [1, 7]) {
    await fresh();
    await must("add_prefab", { kind, seed });
    for (const x of (await check()).cases) noisy.push(`${kind}: ${x.text}`);
    if (kind === "chest") for (const x of (await check({ animation: "open" })).cases) noisy.push(`${kind} abrindo: ${x.text}`);
    if (kind === "character" || kind === "person") for (const animation of ["walk", "idle"]) for (const x of (await check({ animation })).cases) noisy.push(`${kind} ${animation}: ${x.text}`);
  }
assert.deepEqual(noisy, []);

// Mão que atravessa a perna no meio da animação.
await must("clear_scene");
await must("add_prefab", { kind: "person", name: "ana" });
await must("add_animation", { name: "mexe", duration: 1, tracks: [{ bone: "ana_spine", keyframes: [{ time: 0, rotation: [0, 0, 0] }, { time: 1, rotation: [0, 0, 0] }] }] });
await must("pose_ik", { target: "ana", animation: "mexe", time: 0.5, goals: [{ limb: "left_hand", at: [0.09, 0.74, 0.0] }] });
r = await check({ target: "ana", animation: "mexe" });
const hand = r.cases.find((x) => /hand_l|forearm_l/.test(x.a + x.b) && /thigh_l|hips/.test(x.a + x.b));
assert.ok(hand, JSON.stringify(r.cases));
near(hand!.time!, 0.5, 0.2, "instante");
assert.ok((await check({ target: "ana", animation: "mexe", time: 0.5 })).cases.length > 0);
assert.equal((await check({ target: "ana", animation: "mexe", time: 0 })).cases.length, 0, "parado está bem");
console.log("mão na perna:", hand!.text);

assert.ok((await call("check_fit", {})).text.length < 400);
console.log("ok: peças atravessadas, soltas, afundadas e no mesmo plano");
await client.close();
