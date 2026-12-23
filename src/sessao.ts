import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readFileSync, rmdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { PassThrough } from "node:stream";

// Conversa com o Claude Code. Se a sessão começou na espera leve (espera.ts), ela deixou num arquivo tudo que já tinha
// chegado: o app relê do começo, sem repetir a resposta de apresentação que o cliente já recebeu.
export function openSession(): StdioServerTransport {
  const path = process.env.CREATORONAI_CONVERSA;
  delete process.env.CREATORONAI_CONVERSA;
  if (!path) return new StdioServerTransport();
  const past = readFileSync(path);
  rmSync(path, { force: true });
  rmdirSync(dirname(path));
  const input = new PassThrough();
  input.write(past);
  process.stdin.pipe(input);
  const transport = new StdioServerTransport(input, process.stdout);
  const greeting = JSON.parse(past.subarray(0, past.indexOf(10)).toString("utf8")).id;
  const send = transport.send.bind(transport);
  let greeted = false;
  transport.send = async (message) => {
    if (!greeted && "id" in message && message.id === greeting && !("method" in message)) greeted = true;
    else await send(message);
  };
  return transport;
}
