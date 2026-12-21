import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import validator from "gltf-validator";

// Pasta de dados própria: os testes não podem mexer nos recentes nem na cópia automática de quem usa o app.
process.env.CREATORONAI_USER_DATA ??= mkdtempSync(join(tmpdir(), "creatoronai-teste-"));

// Sobe o app como o Claude Code sobe, só que sem mostrar a janela.
// CREATORONAI_BIN aponta pro app empacotado; sem ela, usa o código de desenvolvimento.
export async function connect() {
  const client = new Client({ name: "teste", version: "0.0.0" });
  const bin = process.env.CREATORONAI_BIN;
  await client.connect(
    new StdioClientTransport({
      command: bin ?? "node_modules/.bin/electron",
      args: bin ? [] : ["dist/main.js"],
      env: { ...(process.env as Record<string, string>), CREATORONAI_HEADLESS: "1" },
      stderr: "ignore",
    }),
  );

  async function call(name: string, args: Record<string, unknown> = {}) {
    const res = await client.callTool({ name, arguments: args });
    const content = res.content as { type: string; text?: string; data?: string }[];
    return { text: content[0].text ?? "", content, isError: Boolean(res.isError) };
  }

  async function must(name: string, args: Record<string, unknown> = {}) {
    const r = await call(name, args);
    assert.equal(r.isError, false, `${name} falhou: ${r.text}`);
    return r.text;
  }

  async function mustFail(name: string, args: Record<string, unknown>, contains: string) {
    const r = await call(name, args);
    assert.equal(r.isError, true, `${name} deveria falhar`);
    assert.match(r.text, new RegExp(contains), r.text);
  }

  // Tira fotos e grava em out/<prefixo>-<vista>.png.
  async function shoot(prefix: string, args: Record<string, unknown>) {
    const r = await call("render_view", args);
    assert.equal(r.isError, false, r.text);
    const images = r.content.filter((c) => c.type === "image");
    const views = (args.views as string[] | undefined) ?? ["iso", "front"];
    assert.equal(images.length, views.length, "deveria vir uma imagem por vista");
    await mkdir("out", { recursive: true });
    for (const [i, img] of images.entries()) {
      const png = Buffer.from(img.data!, "base64");
      assert.equal(png.subarray(1, 4).toString(), "PNG");
      await writeFile(resolve(`out/${prefix}-${views[i]}.png`), png);
    }
    return images.length;
  }

  return { client, call, must, mustFail, shoot };
}

export async function validate(path: string) {
  const bytes = await readFile(path);
  const report = await validator.validateBytes(new Uint8Array(bytes));
  const { numErrors, numWarnings } = report.issues;
  if (numErrors > 0) console.log(JSON.stringify(report.issues.messages, null, 2));
  assert.equal(numErrors, 0, `${path}: ${numErrors} erros no validador glTF`);
  return { numWarnings, info: report.info, json: glbJson(bytes) };
}

// Lê o bloco JSON de dentro do .glb, pra conferir esqueleto e animações.
function glbJson(bytes: Buffer): any {
  const length = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + length).toString("utf8"));
}
