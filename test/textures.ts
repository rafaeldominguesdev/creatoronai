import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
// Texturas procedurais: uma peça de cada tipo, foto, e as imagens embutidas no .glb.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { connect, validate } from "./helpers.js";

const { client, must, mustFail, shoot } = await connect();
const kinds = ["wood", "planks", "stone", "brick", "metal", "grass", "dirt", "sand", "fabric", "tiles", "checker", "noise"];
for (const [i, kind] of kinds.entries()) {
  const name = `amostra_${kind}`;
  const shape = i % 3 === 0 ? { type: "box", width: 0.8, height: 0.8, depth: 0.8 } : i % 3 === 1 ? { type: "sphere", radius: 0.45, segments: 32 } : { type: "cylinder", radiusTop: 0.4, radiusBottom: 0.4, height: 0.8, segments: 32 };
  await must("add_shape", { name, shape, position: [(i % 4) * 1.1 - 1.65, 0.45, Math.floor(i / 4) * 1.1 - 1.1] });
  await must("set_texture", { name, kind, scale: kind === "brick" || kind === "planks" || kind === "tiles" ? 1 : 0.5 });
}
assert.match(await must("describe_scene", { levels: 99 }), /amostra_wood \(box\).*textura wood \(#b07a45 e #5e3a1c, 0.5 m\)/);
await must("set_texture", { name: "amostra_noise", kind: "none" });
assert.doesNotMatch(await must("describe_scene", { levels: 99 }), /amostra_noise.*textura/);
await mustFail("set_texture", { name: "nada", kind: "wood" }, "Não existe");

await shoot("texturas", { views: ["iso"], width: 900, height: 700 });
const out = resolve("out/texturas.glb");
await must("export_glb", { path: out });
const { json, numWarnings } = await validate(out);
assert.ok(json.images?.length >= 22, `deveria ter imagens de cor e de relevo (${json.images?.length})`);
const textured = json.materials.filter((m: any) => m.pbrMetallicRoughness?.baseColorTexture && m.normalTexture);
assert.equal(textured.length, 11, "11 materiais com cor e relevo");
// PBR completo: rugosidade (verde) e metal (azul) numa imagem só, a mesma da metallicRoughnessTexture do glTF.
const pbr = json.materials.filter((m: any) => m.pbrMetallicRoughness?.metallicRoughnessTexture);
assert.equal(pbr.length, 11, "11 materiais com mapa de rugosidade e metal");
assert.ok(json.images.length >= 33, `cor, relevo e rugosidade/metal (${json.images.length} imagens)`);
console.log(`texturas: ${json.images.length} imagens, ${textured.length} materiais com textura, ${pbr.length} com rugosidade/metal, ${numWarnings} avisos`);

// A cor pedida é a cor que sai no arquivo: xadrez com as duas cores iguais, lido do .glb.
await must("new_project", { discard: true });
await must("add_shape", { name: "lona", shape: { type: "box" } });
await must("set_texture", { name: "lona", kind: "checker", color: "#e58d34", color2: "#e58d34" });
const lona = resolve("out/cor.glb");
await must("export_glb", { path: lona });
const glb = await readFile(lona);
const jsonLen = glb.readUInt32LE(12);
const doc = JSON.parse(glb.subarray(20, 20 + jsonLen).toString());
const img = doc.images[doc.textures[doc.materials[0].pbrMetallicRoughness.baseColorTexture.index].source];
const view = doc.bufferViews[img.bufferView];
const start = 28 + jsonLen + (view.byteOffset ?? 0);
await writeFile(resolve("out/cor-lona"), glb.subarray(start, start + view.byteLength));
execFileSync("sips", ["-s", "format", "bmp", resolve("out/cor-lona"), "--out", resolve("out/cor-lona.bmp")], { stdio: "ignore" });
const bmp = await readFile(resolve("out/cor-lona.bmp"));
const px = bmp.readUInt32LE(10);
const got = [bmp[px + 2], bmp[px + 1], bmp[px]];
[0xe5, 0x8d, 0x34].forEach((v, i) => assert.ok(Math.abs(got[i] - v) <= 4, `cor pedida e58d34, saiu ${got}`));

await client.close();
console.log("ok: texturas");
