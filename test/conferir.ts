// O app confere o arquivo que gravou: sem alarme falso no que está certo, e acusando o que foi estragado de propósito.
import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { exportMessage } from "../src/viewer/export-menu.js";
import { splitGlb } from "../src/viewer/formats/model.js";
import { connect, validate } from "./helpers.js";

const { client, call, must, mustFail } = await connect();
const dir = resolve("out/conferir");
await rm(dir, { recursive: true, force: true });
await mkdir(dir, { recursive: true });
const at = (n: string) => join(dir, n);
const check = (n: string) => must("check_file", { path: at(n) });

// Cena com de tudo: personagem, expressões, colisão, versões de longe, imagem, luz, peça torta.
await must("add_prefab", { kind: "person", name: "ana" });
await must("add_prefab", { kind: "tree", name: "arvore", position: [2, 0, 0] });
await must("set_lod", { name: "arvore" });
await must("set_collision", { names: ["arvore"], shape: "auto" });
await must("add_shape", { name: "muro", shape: { type: "box", width: 2, height: 1, depth: 0.2 }, position: [-2, 0.5, 0], rotation: [0, 30, 10] });
await must("set_texture", { name: "muro", kind: "brick" });
await must("set_collision", { names: ["muro"], shape: "box" });
await must("add_light", { name: "sol", type: "sun" });
await must("add_bone", { name: "solto", position: [0, 2, 0] });
// Fica parada no fim: a duração tem que chegar inteira.
await must("add_animation", { name: "treme", duration: 2, tracks: [{ bone: "muro", keyframes: [{ time: 0, rotation: [0, 30, 10] }, { time: 0.5, rotation: [0, 35, 10] }] }] });

for (const f of ["glb", "gltf", "fbx", "obj", "stl", "ply", "usdz"]) {
  const text = await must("export_model", { path: at(`cena.${f}`) });
  assert.match(text.split("\n")[0], /Conferido: .*triângulos.* m\b/, text);
  assert.doesNotMatch(text, /Dica:/, text);
  const again = await check(`cena.${f}`);
  assert.match(again, /está certo\.\nTem /, again);
  assert.doesNotMatch(again, /Diferente/, again);
}
assert.match(await must("export_model", { path: at("mini.stl"), size_mm: 90 }), /Conferido: .*0,09/);
const glbText = await must("export_glb", { path: at("cena.glb") });
assert.match(glbText, /4 animações.*6 expressões.*2 colisões.*versões de longe/, glbText);
const { json } = await validate(at("cena.glb"));
const length = (name: string) => Math.max(...json.animations.find((a: any) => a.name === name).samplers.map((s: any) => json.accessors[s.input].max[0]));
assert.equal(length("treme"), 2, "o tempo parado no fim não se perde");
assert.ok(json.animations.some((a: any) => a.name === "walk-loop"), "ciclo pronto já sai repetindo");
for (const opts of [{ light: true }, { light: true, textures: "webp", texture_size: 256 }]) assert.match(await must("export_glb", { path: at("leve.glb"), ...opts }), /Conferido/);
const split = await must("export_model", { path: at("um-*.glb") });
assert.match(split, /Conferidos: todos certos/, split);

// Estragados de propósito, a partir do arquivo certo.
const good = await readFile(at("cena.glb"));
const same = good.buffer.slice(good.byteOffset, good.byteOffset + good.byteLength) as ArrayBuffer;
const rebuild = (change: (json: any, bin: Uint8Array) => void) => {
  const { json, bin: raw } = splitGlb(same);
  const bin = raw.slice();
  change(json, bin);
  const text = Buffer.from(JSON.stringify(json));
  const body = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
  const head = Buffer.alloc(20);
  [0x46546c67, 2, 28 + body.length + bin.length, body.length, 0x4e4f534a].forEach((v, i) => head.writeUInt32LE(v, i * 4));
  const mid = Buffer.alloc(8);
  mid.writeUInt32LE(bin.length, 0);
  mid.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, body, mid, bin]);
};
const big = (j: any) => j.meshes.flatMap((m: any) => m.primitives).filter((p: any) => p.indices !== undefined).sort((a: any, b: any) => j.accessors[b.indices].count - j.accessors[a.indices].count)[0];
const offset = (j: any, a: number) => (j.bufferViews[j.accessors[a].bufferView].byteOffset ?? 0) + (j.accessors[a].byteOffset ?? 0);
const broken: [string, Buffer, RegExp][] = [
  ["intacto", rebuild(() => {}), /está certo/],
  ["cortado", good.subarray(0, Math.floor(good.length / 2)), /está cortado: devia ter .* e só tem/],
  ["vazio", Buffer.alloc(0), /está vazio/],
  ["texto", Buffer.from("isto não é um modelo, é só um texto qualquer"), /não é um \.glb de verdade/],
  ["sem animação", rebuild((j) => (j.animations = j.animations.filter((a: any) => !a.name.startsWith("walk")))), /falta a animação "walk"/],
  ["sem nenhuma", rebuild((j) => delete j.animations), /faltam as animações/],
  ["triângulos", rebuild((j) => (j.accessors[big(j).indices].count -= 300)), /faltam 100 triângulos/],
  ["sem malha", rebuild((j) => delete j.nodes.find((n: any) => n.name === "muro").mesh), /falta 1 malha/],
  ["sem osso solto", rebuild((j) => delete j.nodes.find((n: any) => n.name === "solto").name), /falta "solto"/],
  ["sem colisão", rebuild((j) => (j.nodes = j.nodes.map((n: any) => (/colonly$/.test(n.name) ? { name: "x" } : n)))), /faltam 2 formas de colisão/],
  ["tamanho", rebuild((j) => (j.nodes.find((n: any) => n.name === "muro").scale = [3, 3, 3])), /o tamanho mudou/],
  ["sem imagem", rebuild((j) => j.materials.forEach((m: any) => delete m.pbrMetallicRoughness?.baseColorTexture)), /sem a imagem de cor/],
  ["sem expressão", rebuild((j) => j.meshes.forEach((m: any) => { delete m.weights; delete m.extras; m.primitives.forEach((p: any) => delete p.targets); })), /faltam as expressões/],
  ["pontos ruins", rebuild((j, bin) => new DataView(bin.buffer).setFloat32(offset(j, big(j).attributes.POSITION), NaN, true)), /pontos sem posição válida/],
  ["índice ruim", rebuild((j, bin) => bin.fill(255, offset(j, big(j).indices), offset(j, big(j).indices) + 4)), /apontam pra pontos que não existem/],
  ["imagem cortada", rebuild((j, bin) => { const v = j.bufferViews[j.images[0].bufferView]; bin.fill(0, v.byteOffset + 200, v.byteOffset + v.byteLength); }), /a imagem .* está cortada/],
  ["fora da regra", rebuild((j) => (j.materials[0].pbrMetallicRoughness = { metallicFactor: 7 })), /validador oficial do glTF achou 1 erro.*VALUE_NOT_IN_RANGE/],
];
for (const [name, bytes, want] of broken) {
  await writeFile(at("cena.glb"), bytes);
  assert.match(await check("cena.glb"), want, name);
}
// Os outros formatos também: metade do arquivo, e o que fica ao lado sumido.
for (const f of ["fbx", "obj", "stl", "ply", "usdz"]) {
  const bytes = await readFile(at(`cena.${f}`));
  await writeFile(at(`cena.${f}`), bytes.subarray(0, Math.floor(bytes.length / 2)));
  assert.match(await check(`cena.${f}`), /tem problema|Diferente/, f);
}
await rm(at("cena.bin"));
assert.match(await check("cena.gltf"), /falta o arquivo "cena\.bin"/);
await mustFail("check_file", { path: at("nada.glb") }, "Não achei");
await mustFail("check_file", { path: "/tmp/x.txt" }, "Só sei conferir");
await mustFail("check_file", { path: "x.glb" }, "caminho completo");

// Exemplos do projeto, com foto, sem tocar na cena aberta.
const before = await must("describe_scene");
for (const f of ["espada-de-gelo.glb", "espada-de-gelo-leve.glb"]) {
  const r = await call("check_file", { path: resolve("exemplos", f), photo: true, views: ["front"] });
  assert.match(r.text, /está certo/, r.text);
  assert.doesNotMatch(r.text, /Dica|Sem foto/, r.text);
  await writeFile(at(`${f}.png`), Buffer.from(r.content[1].data!, "base64"));
}
assert.equal(await must("describe_scene"), before, "conferir não muda a cena");

// Dicas pra Godot: cada uma aparece só quando muda alguma coisa.
const tip = async (make: () => Promise<unknown>, want: RegExp, opts = {}) => {
  await must("new_project", { discard: true });
  await make();
  const text = await must("export_model", { path: at("dica.glb"), ...opts });
  assert.match(text, want, text);
  assert.equal(text.split("Dica:").length, 2, text);
};
const box = (name: string, side: number, more = {}) => must("add_shape", { name, shape: { type: "box", width: side, height: side, depth: side }, ...more });
await tip(() => box("cubo", 150), /enorme: 150 m/);
await tip(() => box("cubo", 0.004), /minúsculo: 4 mm/);
await tip(() => box("cubo", 1, { position: [20, 0, 0] }), /19,5 m da origem.*at_origin/);
await tip(() => box("cubo", 1, { scale: [-1, 1, 1] }), /escala negativa/);
await tip(() => box("porta/nova", 1), /"porta\/nova" vira "porta_nova"/);
await tip(() => box("trigo-col", 1), /fim do nome de "trigo-col"/);
await must("new_project", { discard: true });
await box("lado", 1, { position: [1, 0.5, 0] });
await must("mirror", { name: "lado" });
assert.doesNotMatch(await must("export_glb", { path: at("dica.glb") }), /Dica/, "mirror não deixa escala negativa");
const spin = (name: string) => must("add_animation", { name, duration: 1, tracks: [{ bone: "cubo", keyframes: [{ time: 0, rotation: [0, 0, 0] }, { time: 0.5, rotation: [0, 90, 0] }, { time: 1, rotation: [0, 0, 0] }] }] });
await tip(async () => { await box("cubo", 1); await spin("andar"); await spin("abrir"); }, /a animação "andar" vai tocar uma vez/);
await must("edit_animation", { name: "andar", op: "loop", loop: false });
assert.doesNotMatch(await must("export_glb", { path: at("dica.glb") }), /Dica/, "quem escolheu tocar uma vez não é avisado");

// O que a janela mostra.
assert.deepEqual(exportMessage("Exportado: /a/b c.glb (3 KB). Conferido: 1 malha, 12 triângulos, 1 x 1 x 1 m\nDica: a peça X. Pra corrigir: mirror."), { message: "Arquivo conferido: b c.glb, 1 malha, 12 triângulos, 1 x 1 x 1 m. Dica: a peça X.", bad: false });
assert.deepEqual(exportMessage("Exportado: /a/b.glb (3 KB). Devia ter 1 malha\nAtenção: o arquivo não saiu certo: falta 1 malha. Pra corrigir: x."), { message: "O arquivo não saiu certo: falta 1 malha. Tente exportar de novo.", bad: true });
void call;
await client.close();
console.log(`ok: conferência do arquivo exportado: 7 formatos sem alarme falso, ${broken.length - 1} estragos acusados`);
