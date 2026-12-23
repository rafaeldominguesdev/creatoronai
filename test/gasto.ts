// Mede quanto o app gasta: processador e memória de cada processo, quadros desenhados e tempo de quadro. Não entra no npm test.
// Uso: npx tsx test/gasto.ts [cenas separadas por vírgula] [--escondida] [--json arquivo]
// A janela não aparece. Janela invisível normalmente fica lenta de propósito no Chromium; no modo de teste isso é
// desligado, então ela desenha no mesmo ritmo da visível (a coluna "voltas" prova). Com --escondida vale o comportamento
// de verdade da janela escondida ou minimizada.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execSync } from "node:child_process";
import { cpus } from "node:os";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as THREE from "three";

const flag = (n: string) => process.argv.includes(n);
const jsonOut = flag("--json") ? process.argv[process.argv.indexOf("--json") + 1] : null;
const args = process.argv.slice(2).filter((a) => !a.startsWith("--") && a !== jsonOut);
// GASTO_APP aponta pra outra versão do app (o antes), GASTO_CENAS pra onde ficam as cenas prontas.
const main = process.env.GASTO_APP ?? "dist/main.js";
const dir = resolve(process.env.GASTO_CENAS ?? "out/gasto");
mkdirSync(dir, { recursive: true });
const all = ["vazio", "ponte", "espada", "floresta", "milhao"];
const wanted = args.length ? args[0].split(",") : all;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function launch(script?: string) {
  const data = mkdtempSync(join(tmpdir(), "creatoronai-gasto-"));
  const env: Record<string, string> = { ...(process.env as Record<string, string>), CREATORONAI_VIEWER_HIDDEN: "1", CREATORONAI_USER_DATA: data };
  if (script) env.CREATORONAI_UI_SCRIPT = script;
  if (flag("--escondida")) env.CREATORONAI_ESCONDIDA = "1";
  const bin = process.env.CREATORONAI_BIN;
  const transport = new StdioClientTransport({ command: bin ?? "node_modules/.bin/electron", args: bin ? [] : [main], env, stderr: "pipe" });
  return { data, transport, client: new Client({ name: "medidor", version: "0" }) };
}

interface Proc {
  cpu: number;
  rss: number;
  role: string;
}
// Processos do app: o principal e os filhos dele.
function procs(root: number): Map<number, Proc> {
  const rows = execSync("ps -axo pid=,ppid=,rss=,time=,command=", { maxBuffer: 1e8 }).toString().split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(l)!).filter(Boolean);
  const mine = new Set([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const r of rows) if (mine.has(+r[2]) && !mine.has(+r[1])) grew = Boolean(mine.add(+r[1]));
  }
  const out = new Map<number, Proc>();
  for (const r of rows) {
    if (!mine.has(+r[1])) continue;
    const c = r[5];
    if (/cli\.js/.test(c)) continue; // o lançador do pacote electron
    const role = /gpu-process/.test(c) ? "gpu" : /type=utility/.test(c) ? "utilitario" : /type=renderer/.test(c) ? "janela" : /crashpad|crash_handler/.test(c) ? "outro" : "principal";
    const cpu = r[4].replace(",", ".").split(":").reduce((s, p) => s * 60 + Number(p), 0);
    out.set(+r[1], { cpu, rss: +r[3] / 1024, role });
  }
  return out;
}
// Memória que o sistema cobra de cada processo, com a de vídeo junto (o ps não vê a de vídeo).
function footprints(list: Map<number, Proc>) {
  const out: Record<string, number> = {};
  for (const [pid, p] of list) {
    try {
      const m = /Footprint: ([\d.]+) (KB|MB|GB)/.exec(execSync(`footprint ${pid} 2>/dev/null`, { maxBuffer: 1e8 }).toString());
      if (m) out[p.role] = Math.round((out[p.role] ?? 0) + Number(m[1]) * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2] as "KB"]);
    } catch {
      // Processo que acabou de sair.
    }
  }
  return out;
}

interface Row {
  cena: string;
  situacao: string;
  cpu: Record<string, number>;
  total: number;
  memoria?: Record<string, number>;
  extra?: Record<string, unknown>;
}
const rows: Row[] = [];
function add(cena: string, situacao: string, a: { t: number; p: Map<number, Proc> }, b: { t: number; p: Map<number, Proc> }, extra: Record<string, unknown> = {}, memoria?: Record<string, number>) {
  const cpu: Record<string, number> = {};
  for (const [pid, p] of b.p) cpu[p.role] = (cpu[p.role] ?? 0) + ((p.cpu - (a.p.get(pid)?.cpu ?? 0)) / (b.t - a.t)) * 100_000;
  for (const k in cpu) cpu[k] = Math.round(cpu[k] * 10) / 10;
  const total = Math.round(Object.values(cpu).reduce((x, y) => x + y, 0) * 10) / 10;
  const row = { cena, situacao, cpu, total, memoria, extra };
  rows.push(row);
  const list = (o: Record<string, unknown>) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(", ");
  console.log(`${cena} | ${situacao} | CPU ${total}% (${list(cpu)})${Object.keys(extra).length ? ` | ${list(extra)}` : ""}${memoria ? ` | MB ${Object.values(memoria).reduce((x, y) => x + y, 0)} (${list(memoria)})` : ""}`);
}
const snap = (pid: number) => ({ t: performance.now(), p: procs(pid) });

// Cena de teste gravada num arquivo, com uma animação que mexe a primeira peça.
function withClip(file: any, piece: string) {
  if (file.animations?.length) return file;
  const node = (o: any): any => (o.name === piece ? o : (o.children ?? []).map(node).find(Boolean));
  const m = node(file.scene.object)?.matrix ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const [x, y, z] = [m[12], m[13], m[14]];
  const clip = new THREE.AnimationClip("mexer", 2, [new THREE.VectorKeyframeTrack(`${piece}.position`, [0, 1, 2], [x, y, z, x, y + 0.3, z, x, y, z])]);
  return { ...file, animations: [THREE.AnimationClip.toJSON(clip)] };
}
const firstMesh = (o: any): string => (o.type === "Mesh" ? o.name : (o.children ?? []).map(firstMesh).find(Boolean));

async function sceneFile(name: string): Promise<string> {
  const path = join(dir, `${name}.creator`);
  if (existsSync(path)) return path;
  if (name === "ponte" || name === "espada") {
    const from = join(homedir(), "Documents/CreatorOnAI", name === "ponte" ? "ponte.creator" : "espada-de-gelo.creator");
    const file = JSON.parse(readFileSync(from, "utf8"));
    writeFileSync(path, JSON.stringify(withClip(file, firstMesh(file.scene.object))));
  } else if (name === "milhao") {
    const scene = new THREE.Scene();
    const n = 60;
    for (let i = 0; i < n; i++) {
      const ball = new THREE.SphereGeometry(0.4 + (i % 7) * 0.01, 130, 65);
      const geo = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(ball.attributes)) geo.setAttribute(k, a);
      geo.setIndex(ball.index);
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL((i % 12) / 12, 0.4, 0.5) }));
      mesh.name = `peca_${i}`;
      mesh.userData = { shape: "mesh", base: "sphere", flat: false };
      mesh.position.set((i % 8) - 4, 0.5, Math.floor(i / 8) - 4);
      // O arquivo guarda a matriz, não a posição.
      mesh.updateMatrix();
      scene.add(mesh);
    }
    writeFileSync(path, JSON.stringify(withClip({ format: "creatoronai-projeto", version: 1, savedAt: "", scene: scene.toJSON(), animations: [] }, "peca_0")));
  } else {
    const app = launch();
    app.transport.stderr?.on("data", () => {});
    await app.client.connect(app.transport);
    const call = (tool: string, a: object) => app.client.callTool({ name: tool, arguments: a as Record<string, unknown> }, undefined, { timeout: 300000 });
    const r = await call("scatter", { name: "floresta", center: [0, 0], size: [60, 60], seed: 7, items: [{ what: "tree", count: 90 }, { what: "pine", count: 90 }, { what: "rock", count: 60 }, { what: "bush", count: 60 }, { what: "mushroom", count: 40 }] });
    console.log((r.content as { text: string }[])[0].text.split("\n")[0]);
    await call("save_project", { path });
    await app.client.close();
    const file = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(path, JSON.stringify(withClip(file, firstMesh(file.scene.object))));
  }
  return path;
}

async function measure(name: string) {
  const path = name === "vazio" ? null : await sceneFile(name);
  const piece = path ? firstMesh(JSON.parse(readFileSync(path, "utf8")).scene.object) : null;
  const script = join(dir, `passos-${name}.js`);
  writeFileSync(script, readFileSync("test/gasto-passos.js", "utf8").replaceAll("EMPTY", String(!path)));
  const app = launch(script);
  let left = "";
  let start: ReturnType<typeof snap> | null = null;
  let base: any = null;
  let busy = false;
  let calls = 0;
  let slowest = 0;
  let ended: Promise<void> | null = null;
  const pid = () => {
    const list = procs(app.transport.pid!);
    return [...list].find(([, p]) => p.role === "principal")?.[0] ?? app.transport.pid!;
  };
  const call = (tool: string, a: object) => app.client.callTool({ name: tool, arguments: a as Record<string, unknown> }, undefined, { timeout: 120000 });
  const wait: { done?: () => void } = {};
  const over = new Promise<void>((r) => (wait.done = r));
  app.transport.stderr?.on("data", (d: Buffer) => {
    left += d;
    const lines = left.split("\n");
    left = lines.pop()!;
    for (const l of lines) {
      if (l.startsWith("UI-RESULT") && !l.includes("[]")) console.log(l);
      const m = /GASTO (\{.*\})/.exec(l);
      if (!m) continue;
      const e = JSON.parse(m[1]);
      if (e.kind === "inicio") {
        base = e;
        if (flag("--escondida") && !e.hidden) console.log("aviso: a janela não está escondida de verdade");
        start = snap(app.transport.pid!);
        if (e.name !== "IA modelando") continue;
        busy = true;
        calls = 0;
        slowest = 0;
        // Dez mudanças por segundo, mais do que uma IA de verdade manda, sempre esperando a resposta.
        ended = (async () => {
          for (; busy; calls++) {
            const t = performance.now();
            await call("update_object", { name: piece, position: [0, 1 + (calls % 10) / 10, 0] });
            const took = performance.now() - t;
            slowest = Math.max(slowest, took);
            await sleep(100 - took);
          }
        })();
      } else if (e.kind === "fim") {
        busy = false;
        const now = snap(app.transport.pid!);
        const secs = (now.t - start!.t) / 1000;
        const extra: Record<string, unknown> = { "quadros/s": Math.round((e.frames - base.frames) / secs) };
        if (e.loops !== undefined) extra["voltas/s"] = Math.round((e.loops - base.loops) / secs);
        if (e.fps) Object.assign(extra, { "fps da mão": e.fps, "pior quadro ms": e.pior });
        if (e.name === "IA modelando") Object.assign(extra, { "mudanças/s": Math.round(calls / secs), "pior resposta ms": Math.round(slowest) });
        add(name, e.name, start!, now, extra, e.name === "parado" ? footprints(now.p) : undefined);
      } else {
        const now = snap(app.transport.pid!);
        add(name, "custo do quadro", start!, now, { ms: e.ms, desenhos: e.draws, triângulos: e.tris, malhas: e.geometries, imagens: e.textures }, footprints(now.p));
      }
    }
  });
  app.transport.onclose = () => wait.done!();
  await app.client.connect(app.transport);
  const closed = app.client.onclose;
  app.client.onclose = () => (closed?.(), wait.done!());
  void pid;
  if (name === "vazio") {
    // Só o servidor, sem janela: é o que cada sessão do Claude Code deixa ligado.
    await sleep(4000);
    const a = snap(app.transport.pid!);
    await sleep(3000);
    const b = snap(app.transport.pid!);
    add("sem janela", "servidor parado", a, b, { processos: b.p.size }, footprints(b.p));
    // Abre a janela sem deixar nada na cena.
    await call("new_project", {});
  } else {
    const t = performance.now();
    await call("open_project", { path });
    console.log(`${name}: abriu em ${Math.round(performance.now() - t)} ms`);
  }
  const timer = setTimeout(() => wait.done!(), 90000);
  await over;
  clearTimeout(timer);
  await ended;
  await app.client.close().catch(() => {});
  rmSync(app.data, { recursive: true, force: true });
}

console.log(`${cpus()[0].model}, versão ${main}`);
for (const name of wanted) await measure(name);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(rows, null, 1));
process.exit(0);
