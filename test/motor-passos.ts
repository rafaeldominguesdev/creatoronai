// Os passos do medidor test/motor.ts, que roda este arquivo num processo por cena.
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serialize } from "node:v8";
import * as THREE from "three";
import { createToolbox } from "@motor/tools.js";
import * as sc from "@motor/scene.js";
import * as cache from "@motor/geomcache.js";
import { saveProject, writeRecovery } from "@motor/project.js";

const [name, dir] = process.argv.slice(2);
const tmp = mkdtempSync(join(tmpdir(), "motor-"));
const MB = 1048576;
const n1 = (v: number) => Math.round(v * 10) / 10;

const box = createToolbox({ changed() {}, activity() {}, render: async () => [], work: async () => { throw new Error("sem janela"); }, exportModel: async () => { throw new Error("sem janela"); }, convertModel: async () => { throw new Error("sem janela"); }, getSelection: () => null, setSelection() {} } as any);

// Maior tempo sem devolver o processo: é o que trava a janela e as outras ferramentas.
let last = performance.now();
let worst = 0;
let alive = true;
const tick = () => {
  const now = performance.now();
  worst = Math.max(worst, now - last);
  last = now;
  if (alive) setImmediate(tick);
};
setImmediate(tick);

async function call(tool: string, args: object) {
  const r = await box.invoke(tool, args, "ia");
  if (r.isError) throw new Error(`${tool}: ${(r.content[0] as { text: string }).text}`);
  return (r.content[0] as { text: string }).text;
}
async function timed(run: () => unknown) {
  await new Promise((r) => setImmediate(r));
  last = performance.now();
  worst = 0;
  const t = performance.now();
  await run();
  const ms = performance.now() - t;
  await new Promise((r) => setImmediate(r));
  return { ms, hold: Math.max(worst, 0) };
}
function memory() {
  for (let i = 0; i < 3; i++) (globalThis as any).gc();
  const m = process.memoryUsage();
  return { heap: m.heapUsed / MB, arrays: m.arrayBuffers / MB, total: (m.heapUsed + m.arrayBuffers) / MB };
}
const mem = (label: string) => {
  const m = memory();
  console.log(`  memória ${label}: ${n1(m.total)} MB (objetos ${n1(m.heap)}, malhas ${n1(m.arrays)})`);
  return m.total;
};

// O mesmo caminho do main.ts: monta a cena e manda só o que a janela não tem.
let sent = new Map<string, unknown>();
let packet: unknown = null;
async function push() {
  await (sc as any).smartReady?.();
  const c = cache as any;
  const light = c.onlyNew(sc.snapshot(), sent);
  sent = light.sent;
  packet = light.data;
}

const rows: string[] = [];
async function step(label: string, tool: string, args: object, times = 3) {
  const list = [];
  for (let i = 0; i < times; i++) list.push(await timed(() => call(tool, typeof args === "function" ? args(i) : args)));
  const p = await timed(push);
  const bytes = serialize(packet).length;
  const mid = list.map((l) => l.ms).sort((a, b) => a - b)[list.length >> 1];
  rows.push(`  ${label.padEnd(26)} ${n1(mid).toString().padStart(8)} ms | trava ${n1(Math.max(...list.map((l) => l.hold))).toString().padStart(7)} | pra janela ${n1(p.ms).toString().padStart(7)} ms, trava ${n1(p.hold).toString().padStart(6)} ${n1(bytes / 1024).toString().padStart(9)} KB`);
  console.log(rows.at(-1));
}

const meshes = () => {
  const list: THREE.Mesh[] = [];
  sc.scene.traverse((o) => (o as THREE.Mesh).isMesh && list.push(o as THREE.Mesh));
  return list;
};
const tris = (m: THREE.Mesh) => (m.geometry.index?.count ?? m.geometry.getAttribute("position").count) / 3;

mem(`${name}: antes de tudo`);
const file = join(dir, `${name}.creator`);
if (name === "pessoa") {
  const t = await timed(() => call("add_prefab", { kind: "person", name: "ana" }));
  console.log(`${name}: criar ${n1(t.ms)} ms, trava ${n1(t.hold)}`);
  const s = await timed(() => call("add_ready_animation", { target: "ana", kind: "walk" }).catch((e) => console.log(String(e))));
  console.log(`  add_ready_animation ${n1(s.ms)} ms`);
} else {
  if (!existsSync(file)) throw new Error(`Falta a cena ${file}`);
  const t = await timed(() => call("open_project", { path: file }));
  console.log(`${name}: abrir ${n1(t.ms)} ms, trava ${n1(t.hold)}`);
}
const first = await timed(push);
const all = meshes();
console.log(`  ${all.length} peças, ${Math.round(all.reduce((n, m) => n + tris(m), 0))} triângulos. Primeira ida pra janela: ${n1(first.ms)} ms, ${n1(serialize(packet).length / MB)} MB`);
packet = null;
const start = mem("com a cena aberta");

const big = [...all].sort((a, b) => tris(b) - tris(a))[0].name;
const plain = (all.find((m) => m.userData.spec) ?? all[0]).name;
// Um ponto que existe de verdade na maior peça, pra edição sempre ter o que mexer.
const spot = () => {
  sc.scene.updateMatrixWorld(true);
  const m = sc.find(big) as THREE.Mesh;
  return new THREE.Vector3().fromBufferAttribute(m.geometry.getAttribute("position") as THREE.BufferAttribute, 0).applyMatrix4(m.matrixWorld).toArray();
};
await step("update_object (mover)", "update_object", (i: number) => ({ name: plain, position: [0, 1 + i / 10, 0] }), 5);
await step("update_object (cor)", "update_object", (i: number) => ({ name: plain, color: `#aabb0${i}` }), 5);
await step("add_shape", "add_shape", (i: number) => ({ name: `nova_${i}`, shape: { type: "box" }, position: [i, 0, 3] }), 5);
await step("undo", "undo", {}, 2);
await step("redo", "redo", {}, 2);
await step("duplicate_object", "duplicate_object", (i: number) => ({ name: big, newName: `copia_${i}`, position: [i, 2, 3] }), 3);
await step("describe_scene", "describe_scene", {}, 3);
await step("set_texture", "set_texture", { name: plain, kind: "wood" }, 3);
await step("smooth_mesh (maior peça)", "smooth_mesh", { name: big, iterations: 1 }, 3);
await step("deform_mesh (maior peça)", "deform_mesh", { name: big, center: spot(), radius: 0.3, offset: [0, 0.01, 0] }, 3);
await step("sculpt (maior peça)", "sculpt_strokes", { strokes: [{ name: big, points: [spot()], size: 0.3, strength: 0.2 }] }, 3).catch((e) => console.log("  sculpt:", e.message.slice(0, 120)));
await step("get_mesh (maior peça)", "get_mesh", { name: big }, 1);
await step("simplify_mesh (maior)", "simplify_mesh", { name: big, ratio: 0.9 }, 2);
await step("remove_hidden_faces", "remove_hidden_faces", { dry_run: true }, 1).catch((e) => console.log("  hidden:", e.message.slice(0, 120)));
await step("check_weight", "check_weight", {}, 1);
const exp = await timed(() => sc.exportSnapshot(true));
console.log(`  montar a exportação leve    ${n1(exp.ms)} ms`);
const save = await timed(() => saveProject(join(tmp, "a.creator")));
const save2 = await timed(() => saveProject(join(tmp, "a.creator")));
console.log(`  save_project ${n1(save.ms)} ms, de novo ${n1(save2.ms)} ms, trava ${n1(save.hold)} (${n1(statSync(join(tmp, "a.creator")).size / MB)} MB)`);
const rec = await timed(() => writeRecovery(join(tmp, "r.creator")));
await call("update_object", { name: plain, position: [0, 2, 0] });
const rec2 = await timed(() => writeRecovery(join(tmp, "r.creator")));
console.log(`  cópia automática ${n1(rec.ms)} ms, trava ${n1(rec.hold)}; depois de mover uma peça ${n1(rec2.ms)} ms, trava ${n1(rec2.hold)}`);

packet = null;
const before = mem("depois dos passos");
const burst = await timed(async () => {
  for (let i = 0; i < 200; i++) await call("update_object", { name: plain, position: [0, 1 + (i % 10) / 10, 0] });
});
console.log(`  200 mudanças pequenas: ${n1(burst.ms / 200)} ms cada`);
mem("depois das 200");
for (let i = 0; i < 70; i++) await call("deform_mesh", { name: big, center: spot(), radius: 0.5, offset: [0, 0.0001 * (i + 1), 0] });
await new Promise((r) => setTimeout(r, 20));
mem("depois de 70 edições da maior peça");
void before;

// As peças que o medidor segura não podem contar como memória do app.
all.length = 0;
// Abrir e fechar projetos sem parar: a memória tem que voltar.
for (let i = 0; i < 70; i++) await call("new_project", {});
sent = new Map();
packet = null;
// Uma volta do processo: o Node só solta algumas referências depois dela, como no app.
await new Promise((r) => setTimeout(r, 20));
const empty = mem("projeto novo, histórico já vazio");
if (process.env.MOTOR_CICLOS && name !== "pessoa") {
  for (let i = 0; i < Number(process.env.MOTOR_CICLOS); i++) {
    await call("open_project", { path: file });
    await push();
    await call("new_project", {});
    await push();
    if (i % 25 === 24) mem(`ciclo ${i + 1}`);
  }
}
void [start, empty];
alive = false;
rmSync(tmp, { recursive: true, force: true });
console.log(`  pico do processo: ${n1(process.resourceUsage().maxRSS / 1024)} MB`);
process.exit(0);
