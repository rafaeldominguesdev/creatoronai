// Trazer modelos de fora: arquivos montados aqui (imagem, materiais, esqueleto), os que o próprio app exporta, e arquivos ruins.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import * as THREE from "three";
import { keepUV } from "../src/uvkeep.js";
import { connect, validate } from "./helpers.js";

// Imagem 64x64 com um quadrante de cada cor: dá pra ver se ela virou ou trocou de lugar.
function png(size = 64): Buffer {
  const rows = Buffer.alloc(size * (size * 3 + 1));
  const colors = [[220, 40, 40], [40, 180, 60], [40, 80, 220], [240, 210, 40]];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) rows.set(colors[(y < size / 2 ? 0 : 2) + (x < size / 2 ? 0 : 1)], y * (size * 3 + 1) + 1 + x * 3);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const [len, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
    len.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

// Montador de glTF: junta listas de números num buffer só.
class Builder {
  parts: Buffer[] = [];
  json: any = { asset: { version: "2.0" }, bufferViews: [], accessors: [], buffers: [], meshes: [], nodes: [], materials: [], scenes: [{ nodes: [] }], scene: 0 };
  private at = 0;
  view(data: Buffer) {
    const pad = Buffer.alloc((4 - (data.length % 4)) % 4);
    this.json.bufferViews.push({ buffer: 0, byteOffset: this.at, byteLength: data.length });
    this.parts.push(data, pad);
    this.at += data.length + pad.length;
    return this.json.bufferViews.length - 1;
  }
  list(data: Float32Array | Uint16Array | Uint8Array, type: string) {
    const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type]!;
    const a: any = { bufferView: this.view(Buffer.from(data.buffer, data.byteOffset, data.byteLength)), componentType: data instanceof Float32Array ? 5126 : data instanceof Uint16Array ? 5123 : 5121, count: data.length / n, type };
    if (type === "VEC3" || type === "SCALAR") {
      a.min = Array.from({ length: n }, (_, c) => Math.min(...[...data].filter((_, i) => i % n === c)));
      a.max = Array.from({ length: n }, (_, c) => Math.max(...[...data].filter((_, i) => i % n === c)));
    }
    this.json.accessors.push(a);
    return this.json.accessors.length - 1;
  }
  prim(geo: THREE.BufferGeometry, material?: number, extra: Record<string, number> = {}) {
    const get = (k: string) => geo.getAttribute(k).array as Float32Array;
    return { attributes: { POSITION: this.list(new Float32Array(get("position")), "VEC3"), NORMAL: this.list(new Float32Array(get("normal")), "VEC3"), TEXCOORD_0: this.list(new Float32Array(get("uv")), "VEC2"), ...extra }, indices: this.list(new Uint16Array(geo.index!.array), "SCALAR"), material };
  }
  picture(bytes: Buffer) {
    this.json.images = [{ bufferView: this.view(bytes), mimeType: "image/png" }];
    this.json.textures = [{ source: 0 }];
  }
  glb(): Buffer {
    const bin = Buffer.concat(this.parts);
    this.json.buffers = [{ byteLength: bin.length }];
    let text = Buffer.from(JSON.stringify(this.json));
    text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
    const head = (...n: number[]) => Buffer.from(new Uint32Array(n).buffer);
    return Buffer.concat([head(0x46546c67, 2, 28 + text.length + bin.length, text.length, 0x4e4f534a), text, head(bin.length, 0x004e4942), bin]);
  }
}

// Editar a malha não embaralha a imagem: ponto movido leva o lugar dele, face nova pega o da vizinha.
{
  const box = new THREE.BoxGeometry(1, 1, 1, 2, 2, 2);
  const moved = box.toNonIndexed();
  moved.translate(0.3, 0.2, 0);
  moved.deleteAttribute("uv");
  const uv = keepUV(box, moved).toNonIndexed().getAttribute("uv");
  const was = box.toNonIndexed().getAttribute("uv");
  for (let i = 0; i < was.count; i++) assert.ok(Math.abs(uv.getX(i) - was.getX(i)) + Math.abs(uv.getY(i) - was.getY(i)) < 1e-5);
  const fine = new THREE.BoxGeometry(1, 1, 1, 6, 6, 6);
  const dense = keepUV(box, fine.clone().toNonIndexed().deleteAttribute("uv")).toNonIndexed().getAttribute("uv");
  const exact = fine.toNonIndexed().getAttribute("uv");
  let worst = 0;
  for (let i = 0; i < exact.count; i++) worst = Math.max(worst, Math.abs(dense.getX(i) - exact.getX(i)), Math.abs(dense.getY(i) - exact.getY(i)));
  assert.ok(worst < 1e-3, `imagem andou ${worst} na malha dividida`);
}

const dir = await mkdtemp(join(tmpdir(), "creatoronai-importar-"));
const { client, must, shoot } = await connect();
const file = async (name: string, data: Buffer | string) => {
  await writeFile(join(dir, name), data);
  return join(dir, name);
};

// Dois materiais no mesmo objeto, um com imagem; nomes repetidos e vazios; o grupo tem posição própria.
const b = new Builder();
b.picture(png());
b.json.materials = [
  { name: "com imagem", pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.7 } },
  { name: "vermelho", pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1], metallicFactor: 0 }, doubleSided: true },
];
const side = new THREE.BoxGeometry(1, 1, 1);
b.json.meshes = [{ primitives: [b.prim(side, 0), b.prim(new THREE.SphereGeometry(0.4, 16, 12).translate(0, 0.9, 0), 1)] }, { primitives: [b.prim(side, 0)] }];
b.json.nodes = [{ name: "caixa", mesh: 0, translation: [0, 0.5, 0] }, { name: "caixa", mesh: 1, translation: [1.5, 0.5, 0], children: [2] }, { mesh: 1, translation: [0, 1, 0], scale: [0.5, 0.5, 0.5] }, { name: "camera" }];
b.json.scenes[0].nodes = [0, 1, 3];
const twoMats = await file("dois materiais.glb", b.glb());
await validate(twoMats);

const first = await must("import_model", { path: twoMats });
assert.match(first, /^Criado "dois materiais" \(veio de fora\): 4 peças, 388 triângulos, 1 imagem\./);
let desc = await must("describe_scene", { levels: 99 });
assert.match(desc, /textura de imagem do arquivo importado \(64x64\)/);
assert.match(desc, /cor #ff0000/);
assert.doesNotMatch(desc, /camera/, "nó vazio não vem");
const names = [...desc.matchAll(/- (.+?) \((?:malha|grupo)/g)].map((m) => m[1]);
assert.equal(new Set(names).size, names.length, `nomes únicos: ${names}`);
assert.match(desc, /tamanho \[2\.5, 1\.8, 1\]/);
await shoot("importado", { views: ["iso", "front"] });

// Vira peça de verdade: move, colore, edita, duplica, desfaz, salva, abre e exporta com a imagem.
const piece = /- (\S+) \(malha[^\n]*textura de imagem/.exec(desc)![1];
await must("update_object", { name: piece, position: [0, 0.5, 2], color: "#ffcc99" });
await must("extrude_faces", { name: piece, direction: [0, 1, 0], distance: 0.3 });
await must("subdivide", { name: piece, levels: 1, smooth: false });
await must("duplicate_object", { name: "dois materiais", newName: "copia", position: [0, 0, -3] });
await shoot("importado-editado", { views: ["iso"] });
await must("delete_object", { name: "copia" });
await must("undo");
const saved = join(dir, "projeto.creator");
await must("save_project", { path: saved });
assert.equal(Object.keys(JSON.parse(await readFile(saved, "utf8")).pictures).length, 1, "a imagem vai uma vez só no projeto");
await must("new_project");
await must("open_project", { path: saved });
const out = resolve("out/importado.glb");
await must("export_glb", { path: out });
const again = await validate(out);
assert.equal(again.json.images.length, 1, "a mesma imagem, uma vez só");
const withImage = (n: any) => n.mesh !== undefined && again.json.meshes[n.mesh].primitives.some((p: any) => again.json.materials[p.material].pbrMetallicRoughness.baseColorTexture);
assert.equal(again.json.nodes.filter(withImage).length, 6, "as peças com imagem, dividindo malha e material quando são iguais");
assert.doesNotMatch(JSON.stringify(again.json.materials), /pictures/);
await must("export_glb", { path: resolve("out/importado-leve.glb"), light: true });
const light = await validate(resolve("out/importado-leve.glb"));
assert.ok(light.json.nodes.filter((n: any) => n.mesh !== undefined).length < again.json.nodes.filter((n: any) => n.mesh !== undefined).length);
// Trocar por uma textura do app tira a imagem.
await must("set_texture", { name: piece, kind: "brick" });
assert.doesNotMatch((await must("describe_scene", { target: piece })), /imagem do arquivo/);

// Fechar o app e abrir de novo: a imagem vem do projeto, não da memória.
await client.close();
const next = await connect();
await next.must("open_project", { path: saved });
assert.match(await next.must("describe_scene", { levels: 99 }), /textura de imagem do arquivo importado/);
await next.shoot("importado-reaberto", { views: ["iso"] });

// Esqueleto: rígido vira ossos com animação; com pesos suaves a pele dobra.
function arm(soft: boolean) {
  const s = new Builder();
  const geo = new THREE.BoxGeometry(0.2, 1, 0.2, 1, soft ? 4 : 1, 1).translate(0, 0.5, 0);
  const other = geo.clone().translate(0, 1, 0);
  const skin = (g: THREE.BufferGeometry, bone: number) => {
    const n = g.getAttribute("position").count;
    const [j, w] = [new Uint8Array(n * 4), new Float32Array(n * 4)];
    for (let i = 0; i < n; i++) {
      const t = soft ? g.getAttribute("position").getY(i) / 2 : bone;
      j.set([0, 1, 0, 0], i * 4);
      w.set([1 - t, t, 0, 0], i * 4);
    }
    return { JOINTS_0: s.list(j, "VEC4"), WEIGHTS_0: s.list(w, "VEC4") };
  };
  s.json.materials = [{ pbrMetallicRoughness: { baseColorFactor: [0.2, 0.5, 0.9, 1], metallicFactor: 0 } }];
  s.json.meshes = [{ primitives: [s.prim(geo, 0, skin(geo, 0)), s.prim(other, 0, skin(other, 1))] }];
  const inverse = new Float32Array([...new THREE.Matrix4().elements, ...new THREE.Matrix4().makeTranslation(0, -1, 0).elements]);
  s.json.nodes = [{ name: "corpo", mesh: 0, skin: 0 }, { name: "Ombro.L", children: [2] }, { name: "Ombro.L", translation: [0, 1, 0] }];
  s.json.skins = [{ joints: [1, 2], inverseBindMatrices: s.list(inverse, "MAT4") }];
  s.json.scenes[0].nodes = [0, 1];
  const [time, turn] = [s.list(new Float32Array([0, 0.5, 1]), "SCALAR"), s.list(new Float32Array([0, 0, 0, 1, 0, 0, 0.7071068, 0.7071068, 0, 0, 0, 1]), "VEC4")];
  s.json.animations = [{ name: "dobra", samplers: [{ input: time, output: turn }], channels: [{ sampler: 0, target: { node: 2, path: "rotation" } }] }];
  return s.glb();
}
await next.must("new_project");
const rigid = await file("braco.glb", arm(false));
await validate(rigid);
const text = await next.must("import_model", { path: rigid });
assert.match(text, /2 peças.*2 ossos, animações dobra/);
assert.match(await next.must("describe_scene", { levels: 99 }), /presa no osso Ombro_L_1/);
await next.shoot("importado-braco", { views: ["front"], animation: "dobra", time: 0.5 });
const arms = resolve("out/importado-braco.glb");
await next.must("export_glb", { path: arms });
const back = await validate(arms);
assert.equal(back.json.skins[0].joints.length, 2);
assert.equal(back.json.animations[0].name, "dobra");
await next.must("undo");
assert.match(await next.must("describe_scene", { levels: 99 }), /vazia/);
const softText = await next.must("import_model", { path: await file("mole.glb", arm(true)) });
assert.match(softText, /2 ossos, animações dobra/);
assert.match(await next.must("describe_scene", { levels: 99 }), /pele que dobra no esqueleto Ombro_L/);

// Ida e volta do que o app exporta: mesmas medidas, imagens e animações.
await next.must("new_project");
await next.must("add_prefab", { kind: "chest", name: "bau" });
await next.must("set_smart_material", { name: "bau", preset: "old_wood" });
await next.must("add_prefab", { kind: "character", name: "heroi", position: [1.5, 0, 0] });
const size = (t: string) => /Cena inteira: .*?tamanho (\[[^\]]+\])/.exec(t)![1];
const before = size(await next.must("describe_scene", { levels: 99 }));
await next.shoot("ida", { views: ["iso"], animation: "walk", time: 0.2 });
await next.must("export_glb", { path: join(dir, "ida.glb") });
await next.must("new_project");
const round = await next.must("import_model", { path: join(dir, "ida.glb") });
assert.match(round, /animações .*open/);
assert.match(round, /walk/);
const after = JSON.parse(size(await next.must("describe_scene", { levels: 99 })));
JSON.parse(before).forEach((v: number, i: number) => assert.ok(Math.abs(v - after[i]) < 0.01, `${before} virou ${after}`));
await next.shoot("volta", { views: ["iso"], animation: "walk", time: 0.2 });
await next.must("export_glb", { path: resolve("out/volta.glb") });
await validate(resolve("out/volta.glb"));

// Tamanho absurdo, pedido de tamanho e posição.
await next.must("new_project");
const giant = new Builder();
giant.json.meshes = [{ primitives: [giant.prim(new THREE.BoxGeometry(1800, 900, 900))] }];
giant.json.nodes = [{ mesh: 0, translation: [5000, 0, 0] }];
giant.json.scenes[0].nodes = [0];
const big = await file("gigante.glb", giant.glb());
assert.match(await next.must("import_model", { path: big }), /media 1\.8e\+3 x|media 1800 x 900 x 900 m; o tamanho foi ajustado/);
await next.must("undo");
assert.match(await next.must("import_model", { path: big, size: 2, position: [1, 0, 0] }), /tamanho \[2, 1, 1\] de \[0, 0, -0\.5\] a \[2, 1, 0\.5\]/);
await next.must("undo");
assert.match(await next.must("import_model", { path: big, keep_size: true }), /tamanho \[1800, 900, 900\]/);
await next.must("undo");

// .gltf com arquivos ao lado; nada de fora da pasta nem da internet.
const loose = new Builder();
loose.json.materials = [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }];
loose.json.meshes = [{ primitives: [loose.prim(side, 0)] }];
loose.json.nodes = [{ name: "cubo", mesh: 0 }];
loose.json.scenes[0].nodes = [0];
loose.json.images = [{ uri: "minha%20foto.png" }];
loose.json.textures = [{ source: 0 }];
const bin = Buffer.concat(loose.parts);
const gltf = (uri: string, image: string) => JSON.stringify({ ...loose.json, buffers: [{ byteLength: bin.length, uri }], images: [{ uri: image }] });
await mkdir(join(dir, "pasta"));
await file("pasta/dados.bin", bin);
await file("fora.bin", bin);
await file("fora.png", png());
await file("pasta/minha foto.png", png());
await symlink(join(dir, "fora.bin"), join(dir, "pasta/atalho.bin"));
assert.match(await next.must("import_model", { path: await file("pasta/a.gltf", gltf("dados.bin", "minha%20foto.png")) }), /1 imagem/);
assert.match(await next.must("import_model", { path: await file("pasta/b.gltf", gltf("dados.bin", "../fora.png")) }), /Atenção: Uma imagem não veio: .*fora da pasta/);
assert.match(await next.must("import_model", { path: await file("pasta/c.gltf", gltf("dados.bin", "https://exemplo.invalid/a.png")) }), /Atenção: .*não busca nada/);
for (const uri of ["../fora.bin", "%2e%2e/fora.bin", join(dir, "fora.bin"), "atalho.bin"]) await next.mustFail("import_model", { path: await file("pasta/d.gltf", gltf(uri, "x.png")) }, "fora da pasta");
for (const uri of ["http://127.0.0.1/a.bin", "file:///etc/passwd", "//servidor/a.bin"]) await next.mustFail("import_model", { path: await file("pasta/e.gltf", gltf(uri, "x.png")) }, "não busca nada");

// OBJ com material e imagem.
await file("pasta/cubo.mtl", "newmtl tijolo\nKd 0.5 0.5 1\nmap_Kd minha foto.png\n");
const obj = await file("pasta/cubo.obj", "mtllib cubo.mtl\no parede\nv 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nusemtl tijolo\nf 1/1 2/2 3/3 4/4\n");
assert.match(await next.must("import_model", { path: obj }), /1 peça, 2 triângulos, 1 imagem/);

// Arquivos ruins: mensagem clara e a cena fica como estava.
await next.must("new_project");
const good = b.glb();
await next.mustFail("import_model", { path: join(dir, "nada.glb") }, "não encontrado");
await next.mustFail("import_model", { path: "modelo.glb" }, "caminho completo");
await next.mustFail("import_model", { path: await file("a.blend", "x") }, "Só dá pra trazer");
await next.mustFail("import_model", { path: await file("lixo.glb", "isto não é um modelo de verdade") }, "não é um .glb");
await next.mustFail("import_model", { path: await file("cortado.glb", good.subarray(0, good.length - 500)) }, "incompleto");
await next.mustFail("import_model", { path: await file("vazio.gltf", '{"asset":{"version":"2.0"}}') }, "nenhuma malha");
const broken = async (change: (j: any) => void, why: string) => {
  const json = structuredClone({ ...loose.json, buffers: [{ byteLength: bin.length, uri: "dados.bin" }], images: [] });
  change(json);
  await next.mustFail("import_model", { path: await file("pasta/ruim.gltf", JSON.stringify(json)) }, why);
};
await broken((j) => (j.extensionsRequired = ["KHR_draco_mesh_compression"]), "Draco");
await broken((j) => (j.extensionsRequired = ["EXT_meshopt_compression"]), "Meshopt");
await broken((j) => (j.extensionsRequired = ["KHR_texture_basisu"]), "KTX2");
await broken((j) => (j.accessors[0].count = 4e9), "estragado|grande demais");
await broken((j) => (j.accessors[3].byteOffset = 1e6), "faltam dados");
await broken((j) => (j.bufferViews[0].byteLength = 1e9), "faltam dados");
await broken((j) => (j.nodes[0].children = [0]), "não fecha");
await broken((j) => (j.nodes = Array.from({ length: 6000 }, () => ({ mesh: 0 }))), "o limite é 5000");
assert.match(await next.must("describe_scene", { levels: 99 }), /vazia/);

await next.client.close();
await rm(dir, { recursive: true, force: true });
console.log("ok: trazer modelos de fora");
