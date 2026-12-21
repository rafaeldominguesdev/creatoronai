import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { addBox, describeScene, exportGlb } from "./scene.js";

const vec3 = z.tuple([z.number(), z.number(), z.number()]);

const server = new McpServer({ name: "creatoronai", version: "0.1.0" });

function ok(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

function fail(err: unknown) {
  const text = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text" as const, text }], isError: true };
}

server.registerTool(
  "add_box",
  {
    description: "Cria uma caixa (cubo ou paralelepípedo) na cena. Unidades em metros; Y aponta pra cima.",
    inputSchema: {
      name: z.string().describe("Nome único do objeto"),
      size: vec3.default([1, 1, 1]).describe("Largura, altura e profundidade"),
      position: vec3.default([0, 0, 0]).describe("Centro da caixa"),
      color: z.string().default("#cccccc").describe("Cor em hex, ex.: #ff0000"),
    },
  },
  async (args) => {
    try {
      addBox(args);
      return ok(`Caixa "${args.name}" criada.\n\nCena:\n${describeScene()}`);
    } catch (err) {
      return fail(err);
    }
  },
);

server.registerTool(
  "describe_scene",
  { description: "Lista os objetos da cena com nome, tipo e posição." },
  async () => ok(describeScene()),
);

server.registerTool(
  "export_glb",
  {
    description: "Exporta a cena inteira como .glb, que abre na Godot e na Unity.",
    inputSchema: {
      path: z.string().describe("Caminho do arquivo .glb a gravar"),
    },
  },
  async ({ path }) => {
    try {
      const out = await exportGlb(path);
      return ok(`Exportado: ${out.path} (${out.bytes} bytes)`);
    } catch (err) {
      return fail(err);
    }
  },
);

await server.connect(new StdioServerTransport());
