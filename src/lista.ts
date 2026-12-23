import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LATEST_PROTOCOL_VERSION, SUPPORTED_PROTOCOL_VERSIONS } from "@modelcontextprotocol/sdk/types.js";
import { createToolbox } from "./tools.js";

// Roda só na montagem do app: tira do servidor de verdade o que a espera leve responde.
export interface Waiting {
  greeting: Record<string, unknown>;
  versions: string[];
  tools: unknown;
}

export async function waitingAnswers(): Promise<Waiting> {
  const [mine, theirs] = InMemoryTransport.createLinkedPair();
  const answers = new Map<unknown, (r: any) => void>();
  mine.onmessage = (m: any) => answers.get(m.id)?.(m.result);
  await mine.start();
  await createToolbox({} as Parameters<typeof createToolbox>[0]).server.connect(theirs);
  const ask = (id: number, method: string, params: Record<string, unknown>) =>
    new Promise<any>((res) => {
      answers.set(id, res);
      mine.send({ jsonrpc: "2.0", id, method, params });
    });
  const { protocolVersion: _, ...greeting } = await ask(1, "initialize", { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "montagem", version: "0" } });
  await mine.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  return { greeting, versions: [LATEST_PROTOCOL_VERSION, ...SUPPORTED_PROTOCOL_VERSIONS.filter((v) => v !== LATEST_PROTOCOL_VERSION)], tools: await ask(2, "tools/list", {}) };
}
