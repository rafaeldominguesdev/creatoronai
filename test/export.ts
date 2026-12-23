// Exportar em vários formatos: exporta, lê de volta com leitores de fora (three.js) e com o próprio app, e compara com o .glb.
import assert from "node:assert/strict";
import { mkdir, readFile, readdir, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import * as THREE from "three";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { MTLLoader } from "three/examples/jsm/loaders/MTLLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { placed, readModel } from "../src/viewer/formats/model.js";
import { connect, solid, validate } from "./helpers.js";

const { client, call, must, mustFail } = await connect();
const dir = resolve("out/formatos");
await rm(dir, { recursive: true, force: true });
await mkdir(dir, { recursive: true });
const at = (n: string) => join(dir, n);
const read = async (n: string) => {
  const b = await readFile(at(n));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
// No Node não há imagem: guarda só o endereço que o leitor pediu.
THREE.TextureLoader.prototype.load = function (url: string) {
  const t = new THREE.Texture<HTMLImageElement>();
  t.userData.url = url;
  return t;
};
const warnings: string[] = [];
const warn = console.warn;
console.warn = (...a: unknown[]) => void warnings.push(a.map(String).join(" "));

// Triângulos no mundo, em ordem que não depende do arquivo.
type Tris = number[][];
function trianglesOf(root: THREE.Object3D): Tris {
  root.updateMatrixWorld(true);
  const out: Tris = [];
  const v = new THREE.Vector3();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const [p, index] = [o.geometry.getAttribute("position"), o.geometry.index];
    if (o instanceof THREE.SkinnedMesh) o.skeleton.update();
    const total = index ? index.count : p.count;
    // Peça espelhada é desenhada com os triângulos ao contrário.
    const corner = o.matrixWorld.determinant() < 0 ? [0, 2, 1] : [0, 1, 2];
    for (let i = 0; i < total; i += 3) {
      const t: number[] = [];
      for (const k of corner) {
        const n = index ? index.getX(i + k) : i + k;
        o.getVertexPosition(n, v).applyMatrix4(o.matrixWorld);
        t.push(v.x, v.y, v.z);
      }
      out.push(t);
    }
  });
  return out;
}
const glbTriangles = (glb: ArrayBuffer): Tris =>
  placed(readModel(glb)).flatMap((piece) =>
    piece.mesh.prims.flatMap((p, k) =>
      Array.from({ length: p.index.length / 3 }, (_, f) => [0, 1, 2].flatMap((c) => Array.from(piece.positions[k].subarray(p.index[f * 3 + (piece.flip ? [0, 2, 1][c] : c)] * 3, p.index[f * 3 + (piece.flip ? [0, 2, 1][c] : c)] * 3 + 3)))),
    ),
  );
// Distância do centro de cada triângulo ao mais próximo do outro lado, com a mesma face pra fora.
function same(a: Tris, b: Tris, what: string, tol = 0.0005) {
  assert.equal(b.length, a.length, `${what}: ${b.length} triângulos, esperava ${a.length}`);
  const mid = (t: number[]) => [0, 1, 2].map((c) => (t[c] + t[c + 3] + t[c + 6]) / 3);
  const normal = (t: number[]) => {
    const [p, q, r] = [0, 3, 6].map((i) => new THREE.Vector3().fromArray(t, i));
    return q.sub(p).cross(r.sub(p)).normalize();
  };
  const cell = tol * 4;
  const grid = new Map<string, number[]>();
  const key = (c: number[]) => c.map((x) => Math.round(x / cell)).join();
  b.forEach((t, i) => grid.set(key(mid(t)), [...(grid.get(key(mid(t))) ?? []), i]));
  let lost = 0;
  for (const t of a) {
    const c = mid(t);
    const n = normal(t);
    let ok = false;
    for (let x = -1; x <= 1 && !ok; x++) for (let y = -1; y <= 1 && !ok; y++) for (let z = -1; z <= 1 && !ok; z++)
      ok = (grid.get(key([c[0] + x * cell, c[1] + y * cell, c[2] + z * cell])) ?? []).some((i) => mid(b[i]).every((m, k) => Math.abs(m - c[k]) < tol) && (n.lengthSq() < 0.5 || normal(b[i]).dot(n) > 0.5));
    if (!ok) lost++;
  }
  assert.ok(lost <= a.length * 0.001, `${what}: ${lost} de ${a.length} triângulos fora do lugar ou virados`);
}

// Cena com um pouco de tudo: cores, brilho, vidro, textura, desgaste, peça espelhada, luzes e personagem animado.
await must("add_group", { name: "bancada", position: [0.5, 0, -1], rotation: [0, 30, 0] });
await must("add_shape", { name: "tampo", parent: "bancada", shape: { type: "box", width: 1.2, height: 0.1, depth: 0.6 }, position: [0, 0.8, 0], color: "#c83c28", metalness: 1, roughness: 0.3 });
await must("add_shape", { name: "pé torto", parent: "bancada", shape: { type: "cylinder", radiusTop: 0.05, radiusBottom: 0.1, height: 0.8 }, position: [0.4, 0.4, 0], scale: [-1, 1, 1], color: "#3a7a4a", roughness: 0.6 });
await must("add_shape", { name: "brasa", parent: "bancada", shape: { type: "sphere", radius: 0.1 }, position: [0, 1, 0], color: "#202020", emissive: "#ff8000" });
await must("add_shape", { name: "vidro", parent: "bancada", shape: { type: "cone", radius: 0.15, height: 0.4 }, position: [-0.4, 1.1, 0], color: "#88aaff", opacity: 0.4 });
await must("add_shape", { name: "muro", shape: { type: "box", width: 2, height: 1, depth: 0.2 }, position: [-2, 0.5, 0] });
await must("set_texture", { name: "muro", kind: "brick" });
await must("add_shape", { name: "caixote", shape: { type: "box", width: 0.5, height: 0.5, depth: 0.5 }, position: [-2, 0.25, 1] });
await must("set_smart_material", { name: "caixote", preset: "rusty_iron" });
await must("add_light", { name: "lampada", type: "point", position: [0, 2, 0], color: "#ff8000", power: 25, range: 9 });
await must("add_light", { name: "farol", type: "spot", position: [2, 3, 2], power: 60, range: 15 });
await must("add_prefab", { kind: "person", name: "ana", position: [2, 0, 0] });
await must("export_glb", { path: at("cena.glb") });
const glb = await read("cena.glb");
const model = readModel(glb);
const reference = glbTriangles(glb);

// FBX, lido pelo three.js.
const said = await must("export_model", { path: at("cena.fbx") });
assert.match(said, /Exportado: .*cena\.fbx .* triângulos/);
const fbx = new FBXLoader().parse(await read("cena.fbx"), "") as THREE.Group;
assert.equal(fbx.userData.unitScaleFactor, 100, "uma unidade é um metro");
same(reference, trianglesOf(fbx), "fbx");
assert.ok(!warnings.some((w) => /Invalid|unsupported/.test(w)), warnings.join("\n"));
const mesh = (name: string) => {
  const o = fbx.getObjectByName(name.replace(/\s/g, "_"));
  assert.ok(o instanceof THREE.Mesh, `falta ${name} no fbx`);
  return o as THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhongMaterial>;
};
{
  // O three.js lê a cor do arquivo como sRGB, e ela é linear (como no Blender, na Godot e na Unity): desfaz.
  const color = mesh("tampo").material.color.clone().convertLinearToSRGB();
  const want = new THREE.Color("#c83c28");
  for (const k of ["r", "g", "b"] as const) assert.ok(Math.abs(color[k] - want[k]) < 0.002, `cor ${k}: ${color[k]} e ${want[k]}`);
  assert.ok(Math.abs(mesh("tampo").material.reflectivity - 1) < 1e-6 && Math.abs(1 - Math.sqrt(mesh("tampo").material.shininess) / 10 - 0.3) < 0.001, "metal e aspereza");
  assert.ok(Math.abs(mesh("vidro").material.opacity - 0.4) < 0.001 && mesh("vidro").material.transparent, "vidro transparente");
  assert.ok(mesh("brasa").material.emissive.r > 0.9, "brasa acesa");
  assert.ok(mesh("muro").material.map && mesh("muro").material.normalMap, "tijolo com cor e relevo");
  assert.ok(mesh("caixote").material.map && mesh("caixote").material.normalMap, "desgaste com cor e relevo");
  assert.equal(fbx.getObjectByName("tampo")!.parent!.name, "bancada", "os grupos continuam");
  const lamp = fbx.getObjectByName("lampada") as THREE.PointLight;
  assert.ok(lamp instanceof THREE.PointLight && Math.abs(lamp.intensity - 25) < 0.01);
  assert.ok(fbx.getObjectByName("farol") instanceof THREE.SpotLight);
}
{
  // Mesma pose em vários momentos de cada animação, osso por osso.
  assert.deepEqual(fbx.animations.map((a) => a.name).sort(), model.animations.map((a) => a.name).sort());
  const bones = new Set(model.skins.flatMap((s) => s.joints));
  let worst = 0;
  for (const a of model.animations) {
    const clip = fbx.animations.find((c) => c.name === a.name)!;
    assert.ok(Math.abs(clip.duration - a.duration) < 0.002, `${a.name}: ${clip.duration}s e ${a.duration}s`);
    const mixer = new THREE.AnimationMixer(fbx);
    mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1).play().clampWhenFinished = true;
    for (const part of [0, 0.13, 0.37, 0.5, 0.81]) {
      const t = part * a.duration;
      mixer.setTime(t);
      fbx.updateMatrixWorld(true);
      const local = new Map(model.nodes.map((n, i) => [i, { p: n.position.clone(), q: n.quaternion.clone(), s: n.scale.clone() }]));
      for (const c of a.channels) {
        const k = Math.max(0, c.times.findLastIndex((x) => x <= t));
        const j = Math.min(k + 1, c.times.length - 1);
        const f = j > k ? (t - c.times[k]) / (c.times[j] - c.times[k]) : 0;
        const o = local.get(c.node)!;
        if (c.path === "rotation") o.q.fromArray(c.values, k * 4).slerp(new THREE.Quaternion().fromArray(c.values, j * 4), f);
        else o[c.path === "scale" ? "s" : "p"].fromArray(c.values, k * 3).lerp(new THREE.Vector3().fromArray(c.values, j * 3), f);
      }
      const world = new Map<number, THREE.Matrix4>();
      for (const i of model.order) {
        const o = local.get(i)!;
        const m = new THREE.Matrix4().compose(o.p, o.q, o.s);
        const up = world.get(model.nodes[i].parent);
        world.set(i, up ? m.premultiply(up) : m);
      }
      for (const i of bones) {
        const o = fbx.getObjectByName(model.nodes[i].name)!;
        worst = Math.max(worst, o.getWorldPosition(new THREE.Vector3()).distanceTo(new THREE.Vector3().setFromMatrixPosition(world.get(i)!)));
      }
    }
    mixer.stopAllAction();
  }
  assert.ok(worst < 0.003, `ossos se afastam ${worst} m do glb`);
}

// glTF separado: passa no validador, com as imagens e o .bin ao lado.
await must("export_model", { path: at("cena.gltf") });
{
  const validator = (await import("gltf-validator")).default;
  const report = await validator.validateBytes(new Uint8Array(await read("cena.gltf")), { externalResourceFunction: async (uri: string) => new Uint8Array(await read(uri)) });
  assert.equal(report.issues.numErrors, 0, JSON.stringify(report.issues.messages.slice(0, 5)));
  const json = JSON.parse(Buffer.from(await read("cena.gltf")).toString());
  assert.ok(json.images.every((i: any) => i.uri) && json.buffers[0].uri === "cena.bin");
}

// OBJ com materiais e imagens.
const objText = await must("export_model", { path: at("cena.obj") });
assert.match(objText, /não leva ossos.*animações nem luzes/);
{
  const mtl = new MTLLoader().parse(Buffer.from(await read("cena.mtl")).toString(), "");
  const obj = new OBJLoader().setMaterials(mtl).parse(Buffer.from(await read("cena.obj")).toString());
  same(reference, trianglesOf(obj), "obj");
  const files = await readdir(dir);
  for (const line of Buffer.from(await read("cena.mtl")).toString().matchAll(/^(?:map_\w+|norm) (.+)$/gm)) assert.ok(files.includes(line[1]), `falta a imagem ${line[1]}`);
}

// PLY: malha única com cor.
await must("export_model", { path: at("cena.ply") });
{
  const geo = new PLYLoader().parse(await read("cena.ply"));
  same(reference, trianglesOf(new THREE.Mesh(geo)), "ply");
  const c = geo.getAttribute("color");
  const seen = new Set(Array.from({ length: c.count }, (_, i) => new THREE.Color().fromBufferAttribute(c, i).getHexString()));
  const near = [...seen].some((h) => [0, 2, 4].every((i) => Math.abs(parseInt(h.slice(i, i + 2), 16) - parseInt("c83c28".slice(i, i + 2), 16)) <= 2));
  assert.ok(near && seen.size > 30, [...seen].join());
}

// STL: milímetros, Z pra cima, base no zero, e a conferência da malha.
await must("new_project", { discard: true });
await must("add_shape", { name: "suporte", shape: { type: "box", width: 0.08, height: 0.02, depth: 0.05 }, position: [1, 0.5, 0] });
await must("add_shape", { name: "pino", shape: { type: "cylinder", radiusTop: 0.01, radiusBottom: 0.01, height: 0.06 }, position: [1, 0.53, 0] });
await must("subdivide", { name: "pino", levels: 1, smooth: true });
const stlText = await must("export_model", { path: at("suporte.stl") });
assert.match(stlText, /Mede 80 x 50 x 70 mm/);
assert.match(stlText, /Malha fechada/);
{
  const geo = new STLLoader().parse(await read("suporte.stl"));
  geo.computeBoundingBox();
  const { min, max } = geo.boundingBox!;
  assert.ok(Math.abs(min.z) < 1e-4 && Math.abs(max.z - 70) < 0.01 && Math.abs(max.x - 40) < 0.01, JSON.stringify([min, max]));
  const s = solid(new THREE.Mesh(geo));
  assert.ok(s.closed && s.normals && s.volume > 80 * 50 * 20 * 0.99, JSON.stringify(s));
}
assert.match(await must("export_model", { path: at("p.stl"), size_mm: 100 }), /Mede 100 x 62,5 x 87,5 mm/);
await must("add_shape", { name: "folha", shape: { type: "plane", width: 0.1, depth: 0.1 }, position: [1, 0.6, 0] });
assert.match(await must("export_model", { path: at("aberto.stl") }), /Atenção: a malha não está fechada em "folha" \(4 bordas soltas\)/);
await mustFail("export_model", { path: at("x.stl"), light: true }, "sem light");
await mustFail("export_model", { path: at("x.glb"), size_mm: 3 }, "só vale pra .stl");
await mustFail("export_model", { path: at("x.blend") }, "\\.usdz");
await mustFail("export_model", { path: "solto.glb" }, "caminho completo");

// Só uma parte, um arquivo por objeto e o eixo na origem.
await must("new_project", { discard: true });
await must("add_prefab", { kind: "character", name: "heroi", position: [3, 0, 2] });
await must("add_ready_animation", { target: "heroi", kind: "walk" }).catch(() => "");
await must("add_group", { name: "casa/nova", position: [-3, 0, 0] });
await must("add_shape", { name: "parede", parent: "casa/nova", shape: { type: "box" }, position: [0, 0.5, 0] });
await must("add_shape", { name: "Pedra", shape: { type: "sphere", radius: 0.3 }, position: [5, 0.3, 0] });
await must("add_shape", { name: "pedra", shape: { type: "sphere", radius: 0.4 }, position: [6, 0.4, 0] });
await must("add_light", { name: "sol", type: "sun" });
const before = await must("describe_scene", { levels: 99 });
await must("export_model", { path: at("um.glb"), names: ["parede"] });
{
  const { json } = await validate(at("um.glb"));
  assert.deepEqual(json.nodes.map((n: any) => n.name).sort(), ["casa/nova", "parede"]);
  const [p] = placed(readModel(await read("um.glb")));
  assert.ok(Math.abs(p.positions[0][0] + 3) < 0.51, "sem at_origin, fica no lugar");
  assert.ok(!json.animations, "animação de quem ficou de fora não vai");
}
await mkdir(at("varios"));
const many = await must("export_model", { path: at("varios/*.fbx") });
assert.match(many, /Exportados 4 arquivos/);
assert.deepEqual((await readdir(at("varios"))).sort(), ["Pedra.fbx", "casa_nova.fbx", "heroi.fbx", "pedra_2.fbx"].sort());
{
  const hero = new FBXLoader().parse(await read("varios/heroi.fbx"), "");
  const box = new THREE.Box3().setFromPoints(trianglesOf(hero).flatMap((t) => [0, 3, 6].map((i) => new THREE.Vector3().fromArray(t, i))));
  assert.ok(Math.abs(box.min.x + box.max.x) < 0.1 && Math.abs(box.min.y) < 0.06, `personagem na origem: ${JSON.stringify(box)}`);
  assert.ok(hero.animations.length > 0);
}
assert.equal(await must("describe_scene", { levels: 99 }), before, "exportar não muda a cena");
await mustFail("export_model", { path: at("x.glb"), names: ["sol"] }, "Não há malha");
await mustFail("export_model", { path: at("x.glb"), names: ["nada"] }, "nada");

// USDZ: arquivo zip sem compressão, com a cena na frente.
await must("export_model", { path: at("casa.usdz"), names: ["casa/nova", "heroi"] });
assert.equal(Buffer.from(await read("casa.usdz")).toString("latin1", 0, 2), "PK");

console.warn = warn;
const fbxSize = (await stat(at("cena.fbx"))).size;
await client.close();
console.log(`ok: formatos, ${reference.length} triângulos iguais em fbx, obj e ply; fbx de ${Math.round(fbxSize / 1024)} KB (glb ${Math.round(glb.byteLength / 1024)} KB)`);
void call;
