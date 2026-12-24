import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, writeSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Waiting } from "./lista.js";

// Espera leve: o Claude Code abre um servidor por sessão, e a maioria nunca usa 3D. Este arquivo roda só com o Node que
// vem dentro do Electron, sem janela nem placa de vídeo. Ele se apresenta e mostra a lista de ferramentas, que a
// montagem do app deixou pronta; no primeiro uso de verdade, o mesmo processo vira o app inteiro e continua a conversa.
// No Windows um processo não vira outro: a espera abre o app ao lado e fica de ponte entre ele e o Claude Code.
const { greeting, versions, tools }: Waiting = JSON.parse(readFileSync(join(__dirname, "espera.json"), "utf8"));

let hello: Buffer | null = null;
let ready: Buffer | null = null;
let waking = false;
let pending: Buffer = Buffer.alloc(0);
// A variável serve pra testar a ponte fora do Windows.
const bridging = process.platform === "win32" || process.env.CREATORONAI_USAR_PONTE === "1";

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
  const args = packed ? [] : [join(__dirname, "main.js")];
  const env: NodeJS.ProcessEnv = { ...process.env, CREATORONAI_LISTA: String((greeting.serverInfo as { version: string }).version) };
  delete env.ELECTRON_RUN_AS_NODE;
  if (bridging) return bridge(args, env);
  const file = join(mkdtempSync(join(tmpdir(), "creatoronai-")), "conversa");
  const fd = openSync(file, "wx", 0o600);
  for (const part of [hello, ready, pending]) for (let at = 0; part && at < part.length; ) at += writeSync(fd, part, at);
  closeSync(fd);
  env.CREATORONAI_CONVERSA = file;
  process.execve!(process.execPath, [process.execPath, ...args], env);
}

function bridge(args: string[], env: NodeJS.ProcessEnv) {
  const name = `creatoronai-${randomUUID()}`;
  const address = process.platform === "win32" ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`);
  let socket: Socket | null = null;
  const server = createServer((s) => {
    // Só o app que foi aberto aqui usa a ponte.
    server.close();
    if (socket) return void s.destroy();
    socket = s;
    s.on("error", () => s.destroy());
    for (const part of [hello, ready, pending]) if (part?.length) s.write(part);
    pending = Buffer.alloc(0);
    process.stdin.removeAllListeners("data").removeAllListeners("end");
    // Entrada fechada: o app termina o que está fazendo e sai, e a espera sai com ele.
    process.stdin.pipe(s);
    s.pipe(process.stdout, { end: false });
  });
  server.listen(address, () => {
    // Solto da espera: se ela morrer de repente, o app percebe pela ponte e ainda guarda a cena antes de sair.
    const app = spawn(process.execPath, args, {
      env: { ...env, CREATORONAI_PONTE: address, CREATORONAI_APRESENTACAO: JSON.stringify(JSON.parse(hello!.toString("utf8")).id) },
      stdio: ["ignore", "ignore", "inherit"],
      detached: true,
    });
    app.on("error", () => process.exit(1));
    app.on("exit", (code) => {
      const leave = () => process.stdout.write("", () => process.exit(code ?? 1));
      if (socket && !socket.closed) socket.once("close", leave);
      else leave();
    });
  });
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
