import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readFileSync, rmdirSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import { dirname } from "node:path";
import { PassThrough, type Readable } from "node:stream";

// Endereço da espera leve que abriu este app (Windows). Lá a conversa passa por ela, porque o Electron não lê a entrada padrão.
export const bridge = process.env.CREATORONAI_PONTE;
delete process.env.CREATORONAI_PONTE;

export interface Session {
  transport: StdioServerTransport;
  // Quando fecha, quem abriu o app foi embora.
  input: Readable;
}

// Conversa com o Claude Code. Se a sessão começou na espera leve (espera.ts), ela manda tudo que já tinha chegado, num
// arquivo ou pela ponte: o app relê do começo, sem repetir a resposta de apresentação que o cliente já recebeu.
export function openSession(): Session {
  if (bridge) {
    const socket = createConnection(bridge);
    socket.on("error", () => socket.destroy());
    return { transport: greeted(new StdioServerTransport(socket, socket), JSON.parse(process.env.CREATORONAI_APRESENTACAO!)), input: socket };
  }
  const path = process.env.CREATORONAI_CONVERSA;
  delete process.env.CREATORONAI_CONVERSA;
  if (!path) return { transport: new StdioServerTransport(), input: process.stdin };
  const past = readFileSync(path);
  rmSync(path, { force: true });
  rmdirSync(dirname(path));
  const input = new PassThrough();
  input.write(past);
  process.stdin.pipe(input);
  return { transport: greeted(new StdioServerTransport(input, process.stdout), JSON.parse(past.subarray(0, past.indexOf(10)).toString("utf8")).id), input: process.stdin };
}

function greeted(transport: StdioServerTransport, greeting: unknown): StdioServerTransport {
  const send = transport.send.bind(transport);
  let done = false;
  transport.send = async (message) => {
    if (!done && "id" in message && message.id === greeting && !("method" in message)) done = true;
    else await send(message);
  };
  return transport;
}
