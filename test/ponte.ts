// A ponte do Windows: a espera leve abre o app ao lado e passa a conversa. Roda em qualquer sistema.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { electron, waiter } from "./helpers.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function session(data: string) {
  const child = spawn(electron, waiter, {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", CREATORONAI_USAR_PONTE: "1", CREATORONAI_HEADLESS: "1", CREATORONAI_USER_DATA: data },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const closed = new Promise<void>((r) => child.once("exit", () => r()));
  const seen: any[] = [];
  let left = "";
  child.stdout.setEncoding("utf8").on("data", (d) => {
    const lines = (left + d).split("\n");
    left = lines.pop()!;
    for (const l of lines) seen.push(JSON.parse(l));
  });
  const send = (...ms: object[]) => child.stdin.write(ms.map((m) => `${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`).join(""));
  const answer = async (id: number) => {
    for (let i = 0; i < 1200; i++, await sleep(50)) {
      const m = seen.find((s) => s.id === id);
      if (m) return m;
    }
    throw new Error(`sem resposta pro pedido ${id}`);
  };
  send({ id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "teste", version: "0" } } }, { method: "notifications/initialized" });
  return { child, closed, seen, send, answer };
}
const tool = (id: number, name: string, args: object = {}) => ({ id, method: "tools/call", params: { name, arguments: args } });
// O nome da cópia automática leva o número do processo do app.
const copies = (data: string) => (existsSync(join(data, "recuperacao")) ? readdirSync(join(data, "recuperacao")).filter((f) => f.endsWith(".creator")) : []);

async function wakeAndClose(data: string) {
  // Uma rajada na hora de acordar, com um pedido grande e acento: tudo chega uma vez só, na ordem.
  const a = session(data);
  a.send({ id: 1, method: "tools/list" });
  assert.ok((await a.answer(1)).result.tools.length > 60);
  a.send(tool(2, "add_shape", { name: "caixão", shape: { type: "box" }, extra: "ç".repeat(300000) }));
  for (let id = 3; id < 23; id++) {
    a.send(tool(id, "add_shape", { name: `c${id}`, shape: { type: "box" } }));
    await sleep(20);
  }
  for (let id = 2; id < 23; id++) assert.ok(!(await a.answer(id)).result.isError, `pedido ${id}`);
  assert.equal(new Set(a.seen.map((m) => m.id)).size, a.seen.length, "nenhuma resposta repetida");
  a.send(tool(30, "describe_scene", { levels: 99 }));
  assert.match((await a.answer(30)).result.content[0].text, /caixão/);
  a.send(tool(31, "render_view", { views: ["iso"], width: 128, height: 128 }));
  assert.equal((await a.answer(31)).result.content[1]?.type, "image");

  // Quem abriu fecha a entrada: a espera e o app saem.
  for (let i = 0; i < 100 && !copies(data).length; i++) await sleep(100);
  const pid = Number(/-(\d+)\.creator$/.exec(copies(data)[0])![1]);
  assert.notEqual(pid, a.child.pid, "o app é outro processo");
  a.child.stdin.end();
  await Promise.race([a.closed, sleep(15000).then(() => assert.fail("a espera não fechou"))]);
  for (let i = 0; i < 100 && alive(pid); i++) await sleep(100);
  assert.ok(!alive(pid), "o app fechou junto");
}

async function suddenDeath(data: string) {
  // A espera morre de repente: o app percebe, sai e deixa a cópia da cena.
  const b = session(data);
  b.send(tool(2, "add_shape", { name: "sobra", shape: { type: "box" } }));
  await b.answer(2);
  b.child.kill("SIGKILL");
  await b.closed;
  let left: string | undefined;
  for (let i = 0; i < 150 && !left; i++, await sleep(100)) left = copies(data)[0];
  assert.ok(left, "a cena ficou guardada");
  const other = Number(/-(\d+)\.creator$/.exec(left)![1]);
  for (let i = 0; i < 100 && alive(other); i++) await sleep(100);
  assert.ok(!alive(other), "o app não ficou pra trás");
}

// As duas partes não dependem uma da outra: rodam juntas, cada uma com a sua pasta de dados.
async function part(run: (data: string) => Promise<void>) {
  const data = mkdtempSync(join(tmpdir(), "creatoronai-ponte-"));
  await run(data);
  const log = join(data, "erros.log");
  assert.equal(existsSync(log) ? readFileSync(log, "utf8") : "", "");
  await sleep(500);
  rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
await Promise.all([part(wakeAndClose), part(suddenDeath)]);
console.log("ok: ponte do Windows, nada perdido ao acordar e nada sobrando ao fechar");
