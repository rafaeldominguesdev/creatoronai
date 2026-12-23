// Espera leve: responde sem abrir o app, acorda no primeiro uso sem perder pedido, solta a janela escondida e não deixa processo pra trás.
import assert from "node:assert/strict";
import { execSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const bin = process.env.CREATORONAI_BIN;
const electron = bin ?? resolve("node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
const data = mkdtempSync(join(tmpdir(), "creatoronai-espera-"));
process.on("exit", () => opened.forEach((c) => c.kill("SIGKILL")));
const opened: ChildProcess[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Processos ligados a uma sessão: o dela e os filhos, mais qualquer um que carregue a pasta de dados dela.
function family(pid: number): number[] {
  const rows = execSync("ps -axo pid=,ppid=,command=", { maxBuffer: 1e8 }).toString().split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)!).filter(Boolean);
  return rows.filter((r) => +r[1] === pid || +r[2] === pid || r[3].includes(data)).map((r) => +r[1]);
}
async function gone(pids: number[]) {
  const alive = () => pids.filter((p) => { try { process.kill(p, 0); return true; } catch { return false; } });
  for (let i = 0; i < 100 && alive().length; i++) await sleep(100);
  assert.deepEqual(alive(), [], "sobrou processo depois de fechar");
}

function session(wait = true) {
  const env: NodeJS.ProcessEnv = { ...process.env, CREATORONAI_HEADLESS: "1", CREATORONAI_USER_DATA: data, CREATORONAI_DESCANSO: "1" };
  if (!bin && wait) env.ELECTRON_RUN_AS_NODE = "1";
  const child = spawn(electron, bin ? [] : [wait ? "dist/espera.cjs" : "dist/main.js"], { env, stdio: ["pipe", "pipe", "ignore"] });
  opened.push(child);
  const seen: any[] = [];
  let left = "";
  child.stdout.setEncoding("utf8").on("data", (d) => {
    const lines = (left + d).split("\n");
    left = lines.pop()!;
    for (const l of lines) seen.push(JSON.parse(l));
  });
  const send = (...ms: object[]) => child.stdin.write(ms.map((m) => `${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`).join(""));
  const answer = async (id: number) => {
    for (let i = 0; i < 600; i++, await sleep(50)) {
      const m = seen.find((s) => s.id === id);
      if (m) return m;
    }
    throw new Error(`sem resposta pro pedido ${id}`);
  };
  return { child, pid: child.pid!, seen, send, answer };
}
const hello = (version = "2025-06-18") => ({ id: 0, method: "initialize", params: { protocolVersion: version, capabilities: {}, clientInfo: { name: "teste", version: "0" } } });
const started = { method: "notifications/initialized" };
const tool = (id: number, name: string, args: object = {}) => ({ id, method: "tools/call", params: { name, arguments: args } });

// A espera responde igual ao servidor de verdade.
const light = session();
light.send(hello(), started, { id: 1, method: "tools/list" }, { id: 2, method: "ping" });
const list = await light.answer(1);
await light.answer(2);
assert.equal(family(light.pid).length, 1, "parado, um processo só");
assert.equal(light.seen[0].result.protocolVersion, "2025-06-18");
if (!bin) {
  const full = session(false);
  full.send(hello(), started, { id: 1, method: "tools/list" });
  assert.deepEqual((await full.answer(1)).result, list.result, "a mesma lista de ferramentas");
  assert.deepEqual(full.seen[0], light.seen[0], "a mesma apresentação");
  full.child.stdin.end();
  await gone(family(full.pid));
}

// Acorda no meio de uma rajada, com um pedido grande partido no cano: tudo chega, na ordem e uma vez só.
const points = Array.from({ length: 20000 }, (_, i) => [Math.cos(i / 3183), Math.sin(i / 3183)]);
light.send(tool(3, "add_shape", { name: "a", shape: { type: "box" } }), tool(4, "add_shape", { name: "grande", shape: { type: "sphere" }, agent: "x", extra: points }), tool(5, "add_shape", { name: "b", shape: { type: "box" } }));
for (let id = 6; id < 26; id++) {
  light.send(tool(id, "add_shape", { name: `c${id}`, shape: { type: "box" } }));
  await sleep(20);
}
for (let id = 3; id < 26; id++) assert.ok(!(await light.answer(id)).result.isError, `pedido ${id}`);
assert.equal(new Set(light.seen.map((m) => m.id)).size, light.seen.length, "nenhuma resposta repetida");
light.send(tool(30, "describe_scene", { levels: 99 }));
const scene = (await light.answer(30)).result.content[0].text;
for (const n of ["a", "grande", "b", "c6", "c25"]) assert.match(scene, new RegExp(`- ${n} \\(`));

// A janela escondida nasce na foto, sai parada e volta quando pedem; pedidos juntos não se perdem.
const windows = () => execSync("ps -axo ppid=,command=", { maxBuffer: 1e8 }).toString().split("\n").filter((l) => Number.parseInt(l) === light.pid && l.includes("--type=renderer")).length;
assert.equal(windows(), 0, "modelar não abre a janela escondida");
light.send(tool(31, "render_view", { views: ["iso"], width: 128, height: 128 }));
assert.equal((await light.answer(31)).result.content[1].type, "image");
assert.equal(windows(), 1, "a foto abre a janela escondida");
await sleep(2500);
assert.equal(windows(), 0, "sem uso, a janela escondida fecha");
// Chegando bem na hora de fechar.
for (let id = 40; id < 46; id++) {
  light.send(tool(id, "render_view", { views: ["iso"], width: 128, height: 128 }));
  if (id === 43) light.send(tool(50, "export_glb", { path: join(data, "x.glb") }));
  await light.answer(id);
  await sleep(960 + (id - 40) * 16);
}
for (let id = 40; id < 46; id++) assert.equal((await light.answer(id)).result.content[1]?.type, "image", `foto ${id}`);
assert.ok(!(await light.answer(50)).result.isError);
assert.ok(existsSync(join(data, "x.glb")));

// Fechando: entrada fechada, com a janela escondida aberta.
let pids = family(light.pid);
light.child.stdin.end();
await gone(pids);

// Quem abriu morre de uma vez, sem se despedir: dormindo e acordado.
for (const awake of [false, true]) {
  const env = { ...process.env, CREATORONAI_HEADLESS: "1", CREATORONAI_USER_DATA: data, ...(bin ? {} : { ELECTRON_RUN_AS_NODE: "1" }) };
  const messages = [hello(), started, ...(awake ? [tool(1, "add_shape", { shape: { type: "box" } }), tool(2, "render_view", { views: ["iso"], width: 64, height: 64 })] : [{ id: 1, method: "tools/list" }])];
  const code = `const { spawn } = require("node:child_process");
    const c = spawn(${JSON.stringify(electron)}, ${JSON.stringify(bin ? [] : ["dist/espera.cjs"])}, { stdio: ["pipe", "pipe", "ignore"], env: ${JSON.stringify(env)} });
    c.stdin.write(${JSON.stringify(messages.map((m) => `${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`).join(""))});
    let out = ""; c.stdout.on("data", (d) => { out += d; if (/"id":${awake ? 2 : 1}[,}]/.test(out)) console.log(c.pid); });`;
  const client = spawn(process.execPath, ["-e", code], { stdio: ["ignore", "pipe", "inherit"] });
  opened.push(client);
  const pid = Number(await new Promise<string>((r) => client.stdout.once("data", (d) => r(String(d)))));
  pids = family(pid).filter((p) => p !== client.pid);
  assert.ok(awake ? pids.length > 2 : pids.length === 1, `processos: ${pids.length}`);
  client.kill("SIGKILL");
  await gone(pids);
}

const log = join(data, "erros.log");
assert.equal(existsSync(log) ? readFileSync(log, "utf8") : "", "");
rmSync(data, { recursive: true, force: true });
console.log("ok: espera leve, um processo parado, nada perdido ao acordar e nada sobrando ao fechar");
