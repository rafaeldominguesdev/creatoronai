import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import assert from "node:assert/strict";
import validator from "gltf-validator";
import * as THREE from "three";

// Pasta de dados própria: os testes não podem mexer nos recentes nem na cópia automática de quem usa o app.
process.env.CREATORONAI_USER_DATA ??= mkdtempSync(join(tmpdir(), "creatoronai-teste-"));

// O executável: o do app empacotado (CREATORONAI_BIN) ou o Electron de desenvolvimento.
const bin = process.env.CREATORONAI_BIN;
const windows = process.platform === "win32";
export const electron = bin ?? resolve(windows ? "node_modules/electron/dist/electron.exe" : "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
// A espera leve, que no Windows o Claude Code chama direto.
export const waiter = [bin && windows ? join(dirname(bin), "resources/app.asar/dist/espera.cjs") : resolve("dist/espera.cjs")];

// Sobe o app como o Claude Code sobe, só que sem mostrar a janela.
// CREATORONAI_BIN aponta pro app empacotado; sem ela, usa o código de desenvolvimento.
export async function connect() {
  const client = new Client({ name: "teste", version: "0.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: electron,
      args: windows ? waiter : bin ? [] : ["dist/main.js"],
      env: { ...(process.env as Record<string, string>), CREATORONAI_HEADLESS: "1", ...(windows ? { ELECTRON_RUN_AS_NODE: "1" } : {}) },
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
    // Toda exportação dos testes é boa: se a conferência reclamar, é alarme falso.
    if (name.startsWith("export_")) assert.doesNotMatch(r.text, /não saiu certo/, r.text);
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

// Volume no mundo: positivo = faces pra fora. Soma das arestas zerada = malha fechada.
export function solid(m: THREE.Mesh) {
  const p = m.geometry.getAttribute("position");
  const idx = m.geometry.index;
  const n = idx ? idx.count : p.count;
  // Com escala negativa, quem desenha lê os triângulos ao contrário.
  const back = m.matrixWorld.determinant() < 0;
  const raw = (i: number) => (back && i % 3 ? i - (i % 3) + 3 - (i % 3) : i);
  const at = (i: number) => new THREE.Vector3().fromBufferAttribute(p, idx ? idx.getX(raw(i)) : raw(i)).applyMatrix4(m.matrixWorld);
  const key = (v: THREE.Vector3) => v.toArray().map((c) => Math.round(c * 1e4)).join();
  const edges = new Map<string, number>();
  let volume = 0;
  let normals = true;
  for (let t = 0; t < n; t += 3) {
    const v = [at(t), at(t + 1), at(t + 2)];
    volume += v[0].dot(v[1].clone().cross(v[2])) / 6;
    const face = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0]));
    const nor = new THREE.Vector3().fromBufferAttribute(m.geometry.getAttribute("normal"), idx ? idx.getX(t) : t).transformDirection(m.matrixWorld);
    if (face.length() > 1e-7 && face.normalize().dot(nor) < 0.3) normals = false;
    for (let e = 0; e < 3; e++) {
      const [a, b] = [key(v[e]), key(v[(e + 1) % 3])];
      if (a !== b) edges.set(a < b ? `${a}|${b}` : `${b}|${a}`, (edges.get(a < b ? `${a}|${b}` : `${b}|${a}`) ?? 0) + (a < b ? 1 : -1));
    }
  }
  return { volume, closed: [...edges.values()].every((v) => v === 0), normals };
}
