// Mede o que uma sessão custa: tempo até responder, processador e memória de todos os processos, parada, com foto e com janela.
// Não entra no npm test. Uso: npx tsx test/parado.ts [novo,uso,janela] [--espera segundos]. PARADO_APP aponta pra outra versão do main.js.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const at = process.argv.indexOf("--espera");
const wait = at > 0 ? Number(process.argv[at + 1]) : 60;
const wanted = (process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "novo,uso,janela").split(",");
const bin = process.env.CREATORONAI_BIN ?? resolve("node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
// Sem pacote, começa na espera leve igual ao lançador do app pronto.
const light: Record<string, string> = process.env.CREATORONAI_BIN || process.env.PARADO_APP ? {} : { ELECTRON_RUN_AS_NODE: "1" };
const args = process.env.CREATORONAI_BIN ? [] : [process.env.PARADO_APP ?? "dist/espera.cjs"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function look(root: number) {
  const rows = execSync("ps -axo pid=,ppid=,rss=,time=,command=", { maxBuffer: 1e8 }).toString().split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(l)!).filter(Boolean);
  const mine = rows.filter((r) => +r[1] === root || +r[2] === root);
  let cpu = 0, rss = 0, foot = 0;
  const parts: string[] = [];
  for (const r of mine) {
    cpu += r[4].replace(",", ".").split(":").reduce((s, p) => s * 60 + Number(p), 0);
    rss += +r[3] / 1024;
    const role = /type=gpu/.test(r[5]) ? "gpu" : /type=utility/.test(r[5]) ? "utilitario" : /type=renderer/.test(r[5]) ? "janela" : "principal";
    let mb = 0;
    try {
      const m = /Footprint: ([\d.]+) (KB|MB|GB)/.exec(execSync(`footprint ${r[1]} 2>/dev/null`, { maxBuffer: 1e8 }).toString());
      if (m) mb = Number(m[1]) * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2] as "KB"];
    } catch {
      // Processo que acabou de sair.
    }
    foot += mb;
    parts.push(`${role} ${Math.round(mb)}`);
  }
  return { cpu, text: `${mine.length} processos | cobrado ${Math.round(foot)} MB (${parts.join(", ")}) | rss ${Math.round(rss)} MB` };
}

async function open(extra: Record<string, string>) {
  const data = mkdtempSync(join(tmpdir(), "creatoronai-parado-"));
  const transport = new StdioClientTransport({ command: bin, args, stderr: "ignore", env: { ...(process.env as Record<string, string>), CREATORONAI_USER_DATA: data, ...light, ...extra } });
  const client = new Client({ name: "medidor", version: "0" });
  const t = performance.now();
  await client.connect(transport);
  await client.listTools();
  const answered = Math.round(performance.now() - t);
  const call = async (name: string, a: object = {}) => {
    const s = performance.now();
    const r = await client.callTool({ name, arguments: a as Record<string, unknown> });
    if (r.isError) throw new Error(JSON.stringify(r.content));
    return Math.round(performance.now() - s);
  };
  const close = async () => {
    await client.close();
    rmSync(data, { recursive: true, force: true });
  };
  return { pid: transport.pid!, answered, call, close };
}

// Parado de verdade: quanto processador gastou e com que memória ficou.
async function idle(pid: number, label: string) {
  const a = look(pid);
  await sleep(wait * 1000);
  const b = look(pid);
  console.log(`${label}, ${wait} s parado: ${b.text} | CPU gasta ${(b.cpu - a.cpu).toFixed(2)} s (total ${b.cpu.toFixed(2)} s)`);
}

const hidden = { CREATORONAI_HEADLESS: "1" };
if (wanted.includes("novo")) {
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    const app = await open(hidden);
    times.push(app.answered);
    await app.close();
  }
  console.log(`lista de ferramentas: ${times.join(", ")} ms`);
  const app = await open(hidden);
  await sleep(2000);
  console.log(`recém-aberto: ${look(app.pid).text}`);
  await idle(app.pid, "sem uso");
  await app.close();
}
if (wanted.includes("uso")) {
  const app = await open(hidden);
  await sleep(1500);
  const first = await app.call("add_prefab", { kind: "chest", name: "bau" });
  const second = await app.call("add_shape", { name: "x", shape: { type: "box" } });
  console.log(`primeira ferramenta: ${first} ms, segunda: ${second} ms`);
  console.log(`modelando sem foto: ${look(app.pid).text}`);
  const shots = [await app.call("render_view"), await app.call("render_view")];
  console.log(`primeira foto: ${shots[0]} ms, segunda: ${shots[1]} ms | ${look(app.pid).text}`);
  await idle(app.pid, "depois da foto");
  console.log(`foto depois de parado: ${await app.call("render_view")} ms`);
  await app.close();
  const other = await open(hidden);
  await sleep(1500);
  await other.call("add_prefab", { kind: "chest", name: "bau" });
  const path = join(tmpdir(), `creatoronai-parado-${process.pid}.glb`);
  console.log(`primeira exportação: ${await other.call("export_glb", { path })} ms, segunda: ${await other.call("export_glb", { path })} ms`);
  rmSync(path, { force: true });
  await other.close();
}
if (wanted.includes("janela")) {
  const app = await open({ CREATORONAI_VIEWER_HIDDEN: "1" });
  await app.call("add_shape", { name: "x", shape: { type: "box" } });
  await sleep(4000);
  await idle(app.pid, "com janela");
  await app.close();
}
