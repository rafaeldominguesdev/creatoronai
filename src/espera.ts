import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Waiting } from "./lista.js";

// Espera leve: o Claude Code abre um servidor por sessão, e a maioria nunca usa 3D. Este arquivo roda só com o Node que
// vem dentro do Electron, sem janela nem placa de vídeo. Ele se apresenta e mostra a lista de ferramentas, que a
// montagem do app deixou pronta; no primeiro uso de verdade, o mesmo processo vira o app inteiro e continua a conversa.
const { greeting, versions, tools }: Waiting = JSON.parse(readFileSync(join(__dirname, "espera.json"), "utf8"));

let hello: Buffer | null = null;
let ready: Buffer | null = null;
let waking = false;
let pending: Buffer = Buffer.alloc(0);

const reply = (id: unknown, result: unknown) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);

function wake() {
  if (waking) return;
  waking = true;
  // A resposta que ainda está saindo termina antes da troca; o que chegar no meio entra na fila.
  if (process.stdout.writableLength) process.stdout.once("drain", become);
  else become();
}

function become() {
  const packed = __dirname.includes("app.asar");
  if (!existsSync(process.execPath)) {
    // O app foi apagado ou está sendo trocado por outra versão.
    const id = JSON.parse(pending.subarray(0, pending.indexOf(10)).toString("utf8")).id;
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32603, message: "O CreatorOnAI não está mais neste lugar. Instale de novo e reconecte com /mcp." } })}\n`, () => process.exit(1));
    return;
  }
  const file = join(mkdtempSync(join(tmpdir(), "creatoronai-")), "conversa");
  const fd = openSync(file, "wx", 0o600);
  for (const part of [hello, ready, pending]) for (let at = 0; part && at < part.length; ) at += writeSync(fd, part, at);
  closeSync(fd);
  const env: NodeJS.ProcessEnv = { ...process.env, CREATORONAI_CONVERSA: file, CREATORONAI_LISTA: String((greeting.serverInfo as { version: string }).version) };
  delete env.ELECTRON_RUN_AS_NODE;
  process.execve!(process.execPath, [process.execPath, ...(packed ? [] : [join(__dirname, "main.js")])], env);
}

function handle(line: Buffer): boolean {
  let m: { id?: unknown; method?: string; params?: { protocolVersion?: string } };
  try {
    m = JSON.parse(line.toString("utf8"));
  } catch {
    return true;
  }
  if (m.method === "initialize") {
    hello = line;
    const asked = m.params?.protocolVersion ?? "";
    reply(m.id, { ...greeting, protocolVersion: versions.includes(asked) ? asked : versions[0] });
  } else if (m.method === "notifications/initialized") ready = line;
  else if (m.method === "ping") reply(m.id, {});
  else if (m.method === "tools/list" && hello) reply(m.id, tools);
  else if (m.method && m.id !== undefined && hello) return false;
  return true;
}

process.stdin.on("data", (chunk: Buffer) => {
  pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
  while (!waking) {
    const end = pending.indexOf(10) + 1;
    if (!end) return;
    if (!handle(pending.subarray(0, end))) return wake();
    pending = pending.subarray(end);
  }
});
process.stdin.on("end", () => process.exit(0));
process.stdin.on("error", () => process.exit(0));
process.stdout.on("error", () => process.exit(0));
