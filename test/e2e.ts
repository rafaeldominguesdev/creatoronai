// Sobe o servidor como o Claude Code sobe, cria uma caixa, exporta e valida o .glb.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import validator from "gltf-validator";

const out = resolve("out/teste-cubo.glb");
const client = new Client({ name: "teste", version: "0.0.0" });
await client.connect(new StdioClientTransport({ command: "node", args: ["dist/server.js"] }));

const tools = await client.listTools();
console.log("ferramentas:", tools.tools.map((t) => t.name).join(", "));

const created = await client.callTool({
  name: "add_box",
  arguments: { name: "caixa", size: [1, 2, 1], position: [0, 1, 0], color: "#ff5500" },
});
console.log((created.content as any)[0].text);

const exported = await client.callTool({ name: "export_glb", arguments: { path: out } });
console.log((exported.content as any)[0].text);
await client.close();

const report = await validator.validateBytes(new Uint8Array(await readFile(out)));
const { numErrors, numWarnings } = report.issues;
console.log(`validador glTF: ${numErrors} erros, ${numWarnings} avisos`);
console.log("malhas:", report.info?.meshCount, "materiais:", report.info?.materialCount);
if (numErrors > 0) {
  console.log(JSON.stringify(report.issues.messages, null, 2));
  process.exit(1);
}
