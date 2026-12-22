// Detalhe da pesada na leve: relevo conferido número a número pela regra do glTF, o dragão da espada por foto, e tamanho das imagens.
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as THREE from "three";
import { RayTree } from "../src/raytree.js";
import { connect, validate } from "./helpers.js";
import { unpng } from "./png.js";

// A árvore responde igual à conta feita triângulo por triângulo.
{
  const geo = new THREE.TorusKnotGeometry(1, 0.3, 60, 8).toNonIndexed();
  const tri = Float32Array.from(geo.getAttribute("position").array);
  const tree = new RayTree(tri);
  const ray = new THREE.Ray();
  const [a, b, c, hit] = [0, 1, 2, 3].map(() => new THREE.Vector3());
  const t = new THREE.Triangle();
  for (let i = 0; i < 300; i++) {
    const r = (k: number) => Math.sin(i * 12.9 + k * 78.2) * 1.5;
    ray.origin.set(r(1), r(2), 4);
    ray.direction.set(r(3) * 0.2, r(4) * 0.2, -1).normalize();
    let [near, close] = [Infinity, Infinity];
    const p = new THREE.Vector3(r(5), r(6), r(7));
    for (let o = 0; o < tri.length; o += 9) {
      t.set(a.fromArray(tri, o), b.fromArray(tri, o + 3), c.fromArray(tri, o + 6));
      if (ray.intersectTriangle(a, b, c, true, hit)) near = Math.min(near, hit.distanceTo(ray.origin));
      close = Math.min(close, t.closestPointToPoint(p, hit).distanceTo(p));
    }
    const got = tree.cast(...ray.origin.toArray(), ...ray.direction.toArray(), 0, 100, 1) < 0 ? Infinity : tree.t;
    assert.ok(got === near || Math.abs(got - near) < 1e-4, `raio ${i}: ${got} em vez de ${near}`);
    tree.closest(p.x, p.y, p.z);
    assert.ok(Math.abs(tree.distance - close) < 1e-5, `perto ${i}`);
  }
}

const dir = await mkdtemp(join(tmpdir(), "creatoronai-assar-"));
const { client, must, mustFail, shoot } = await connect();

// Lê do .glb a malha e as imagens de uma peça.
async function piece(path: string, name: string) {
  const { json } = await validate(path);
  const file = await readFile(path);
  const bin = 20 + file.readUInt32LE(12) + 8;
  const view = (i: number) => file.subarray(bin + (json.bufferViews[i].byteOffset ?? 0), bin + (json.bufferViews[i].byteOffset ?? 0) + json.bufferViews[i].byteLength);
  const read = (i: number) => {
    const s = json.accessors[i];
    const raw = Uint8Array.from(view(s.bufferView)).slice(s.byteOffset ?? 0).buffer;
    const wide = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[s.type as "SCALAR"]!;
    return (s.componentType === 5126 ? new Float32Array(raw) : s.componentType === 5125 ? new Uint32Array(raw) : new Uint16Array(raw)).slice(0, s.count * wide);
  };
  const prim = json.meshes[json.nodes.find((n: any) => n.name === name).mesh].primitives[0];
  const mat = json.materials[prim.material];
  const image = (t: any) => view(json.images[json.textures[t.index].source].bufferView);
  return { mat, image, index: read(prim.indices), pos: read(prim.attributes.POSITION), nor: read(prim.attributes.NORMAL), tan: read(prim.attributes.TANGENT), uv: read(prim.attributes.TEXCOORD_0) };
}

// Bola lisa numa bola de poucos lados: a inclinação certa de cada ponto é conhecida, e é refeita só com o que está no arquivo.
await must("add_shape", { name: "lisa", shape: { type: "sphere", radius: 0.5, segments: 96 }, position: [0, 0.5, 0], color: "#c04020" });
const made = await must("bake_detail", { from: "lisa", triangles: 160, size: 512, maps: ["normal", "color", "surface"], name: "quina" });
assert.match(made, /Criado "quina".*viraram 1\d\d /);
await must("export_glb", { path: resolve("out/bake-bola.glb") });
{
  const q = await piece(resolve("out/bake-bola.glb"), "quina");
  assert.equal(q.mat.pbrMetallicRoughness.baseColorTexture, undefined, "cor igual na peça toda não vira imagem");
  assert.equal(q.mat.normalTexture.scale ?? 1, 1);
  const img = unpng(q.image(q.mat.normalTexture));
  const [before, after]: number[][] = [[], []];
  const v = (list: ArrayLike<number>, wide: number, ids: number[], w: number[]) => new THREE.Vector3(...[0, 1, 2].map((k) => ids.reduce((s, i, j) => s + (list[i * wide + k] ?? 0) * w[j], 0)));
  for (let t = 0; t < q.index.length; t += 3)
    for (const w of [[0.34, 0.33, 0.33], [0.7, 0.2, 0.1], [0.1, 0.7, 0.2], [0.2, 0.1, 0.7]]) {
      const ids = [0, 1, 2].map((k) => q.index[t + k]);
      const [p, n, g, uv] = [v(q.pos, 3, ids, w), v(q.nor, 3, ids, w).normalize(), v(q.tan, 4, ids, w).normalize(), v(q.uv, 2, ids, w)];
      const at = (Math.floor(uv.y * 512) * 512 + Math.floor(uv.x * 512)) * 4;
      const [x, y, z] = [0, 1, 2].map((k) => img.data[at + k] / 127.5 - 1);
      const side = n.clone().cross(g).multiplyScalar(q.tan[ids[0] * 4 + 3]);
      const real = p.clone().normalize();
      before.push(n.angleTo(real));
      after.push(g.multiplyScalar(x).addScaledVector(side, y).addScaledVector(n, z).normalize().angleTo(real));
    }
  const mean = (l: number[]) => (l.reduce((s, x) => s + x, 0) / l.length) * 57.2958;
  console.log(`erro da inclinação: ${mean(before).toFixed(1)}° só com a malha, ${mean(after).toFixed(2)}° com o relevo (pior ${(Math.max(...after) * 57.3).toFixed(1)}°)`);
  assert.ok(mean(after) < 1.5 && mean(after) < mean(before) / 4, `relevo erra ${mean(after)}°`);
}

// Pra uma peça que já existe, ao lado, com encaixe próprio; e os avisos.
await must("add_shape", { name: "leve", shape: { type: "sphere", radius: 0.5, segments: 12 }, position: [3, 0.5, 0] });
const onto = await must("bake_detail", { from: "lisa", to: "leve", size: 256 });
assert.match(onto, /"leve" recebeu.*\n.*\nAtenção: As duas estão separadas/);
await mustFail("bake_detail", { from: "lisa", to: "lisa" }, "mesma peça");
await mustFail("bake_detail", { from: "lisa" }, "Diga pra onde");
await mustFail("bake_detail", { from: "leve", triangles: 100000 }, "já tem só");
await mustFail("unwrap_uv", { name: "leve" }, "detalhe assado");
// Tirar as imagens devolve uma peça comum, com a cor da pesada.
await must("set_image", { name: "leve", path: "none", use: "all" });
assert.match(await must("describe_scene", { target: "leve" }), /cor #c04020/);

// O dragão da espada: 108 mil triângulos em 3 mil, no mesmo lugar, comparado por foto.
await must("new_project");
await must("import_model", { path: resolve("exemplos/espada-de-gelo.glb"), name: "espada" });
const look = { target: "dragao_dir", views: ["front", "iso"], width: 700, height: 500 };
await shoot("bake-pesado", look);
const start = performance.now();
const dragon = await must("bake_detail", { from: "dragao_dir", triangles: 3000, size: 2048, replace: true });
console.log(`${dragon.split("\n")[0]} (${Math.round(performance.now() - start)} ms)`);
assert.match(dragon, /108\.272 triângulos viraram (2\.9\d\d|3\.0\d\d)/);
await shoot("bake-leve", look);
await must("save_project", { path: join(dir, "dragao.creator") });
await must("export_glb", { path: resolve("out/detalhe.glb") });
const d = await piece(resolve("out/detalhe.glb"), "dragao_dir");
assert.ok(d.mat.normalTexture && d.mat.occlusionTexture && d.mat.pbrMetallicRoughness.baseColorTexture && d.mat.pbrMetallicRoughness.metallicRoughnessTexture);
assert.equal(d.mat.occlusionTexture.index, d.mat.pbrMetallicRoughness.metallicRoughnessTexture.index, "sombra, aspereza e metal dividem uma imagem");

// Tamanho: diminui, volta ao original e escolhe pela nitidez.
assert.match(await must("set_texture_size", { name: "dragao_dir", size: 512 }), /imagens de 512 px/);
await must("export_glb", { path: resolve("out/detalhe-512.glb") });
const small = await piece(resolve("out/detalhe-512.glb"), "dragao_dir");
assert.equal(unpng(small.image(small.mat.normalTexture)).width, 512);
assert.ok((await readFile(resolve("out/detalhe-512.glb"))).length < (await readFile(resolve("out/detalhe.glb"))).length * 0.6);
assert.match(await must("set_texture_size", { name: "dragao_dir", size: 4096 }), /só tem 2048/);
await must("set_texture_size", { name: "dragao_dir", size: 256 });
await must("undo");
// Trocar por textura e desfazer devolve o detalhe no lugar certo.
const fitted = await must("check_textures", { name: "dragao_dir" });
await must("set_texture", { name: "dragao_dir", kind: "brick" });
await must("undo");
assert.equal(await must("check_textures", { name: "dragao_dir" }), fitted);
assert.match(await must("set_texture_size", { name: "dragao_dir", size: "original" }), /2048/);
assert.match(await must("set_texture_size", { name: "dragao_dir", density: 1200 }), /imagens de 512 px/);
await must("open_project", { path: join(dir, "dragao.creator") });
await shoot("bake-reaberto", look);

// Sem as imagens, só a malha leve: é a diferença que o detalhe faz.
await must("set_image", { name: "dragao_dir", path: "none", use: "all" });
await shoot("bake-sem", look);
const photo = async (n: string) => unpng(await readFile(resolve(`out/${n}.png`)));
for (const v of look.views) {
  const [high, low, again, bare] = await Promise.all(["pesado", "leve", "reaberto", "sem"].map((n) => photo(`bake-${n}-${v}`)));
  const apart = (a: typeof high) => {
    let [s, n] = [0, 0];
    for (let i = 0; i < a.data.length; i += 4) {
      const e = [0, 1, 2].reduce((m, k) => m + Math.abs(a.data[i + k] - high.data[i + k]), 0) / 3;
      const lit = Math.max(high.data[i], high.data[i + 1], high.data[i + 2]) > 34;
      if (lit) (s += e), n++;
    }
    return s / n;
  };
  console.log(`${v}: diferença média pra foto da pesada ${apart(low).toFixed(1)} de 255 com o detalhe, ${apart(bare).toFixed(1)} sem`);
  assert.ok(apart(low) < apart(bare) * 0.75, "o detalhe deveria aproximar a leve da pesada");
  assert.ok(Math.abs(apart(again) - apart(low)) < 0.3, "abrir de novo mostra a mesma coisa");
}

// A mesma imagem em duas peças conta uma vez na memória.
await must("new_project");
for (const x of [0, 2]) {
  await must("add_shape", { name: `p${x}`, shape: { type: "box" }, position: [x, 0.5, 0] });
  await must("set_image", { name: `p${x}`, path: resolve("out/bake-leve-iso.png") });
}
assert.match(await must("check_textures"), /até 1,8 MB/);

// Material inteligente e densidade desigual.
await must("new_project");
for (const [name, size, x] of [["mesa", 1, 0], ["muro", 6, 6], ["caixinha", 0.4, -2]] as const) {
  await must("add_shape", { name, shape: { type: "box", width: size, height: size, depth: size }, position: [x, size / 2, 0] });
  await must("set_smart_material", { name, preset: "painted_metal", resolution: 1024 });
}
assert.match(await must("check_textures"), /Densidade desigual: muro vai parecer borrada/);
await must("set_texture_size", { density: 300 });
assert.doesNotMatch(await must("check_textures", {}), /caixinha gasta/);
assert.match(await must("set_texture_size", { name: "mesa", size: 256 }), /512 px .*512 a 2048/);
await client.close();
console.log("ok: detalhe da pesada na leve, relevo certo no glTF e tamanho das imagens");
