// Espalhar: floresta num terreno com relevo, casa respeitada, nada no ar nem atravessado, repetir e desfazer.
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import * as THREE from "three";
import { connect, validate } from "./helpers.js";

const { client, must, mustFail, shoot } = await connect();

// Abre o projeto salvo e mede a cena de verdade, sem confiar na resposta da ferramenta.
async function load() {
  const path = resolve("out/espalhar.creator");
  await must("save_project", { path });
  const root = new THREE.ObjectLoader().parse(JSON.parse(await readFile(path, "utf8")).scene);
  root.updateMatrixWorld(true);
  return root as THREE.Scene;
}
const groundAt = (ground: THREE.Object3D, x: number, z: number) => new THREE.Raycaster(new THREE.Vector3(x, 100, z), new THREE.Vector3(0, -1, 0)).intersectObject(ground, true)[0];

await must("add_shape", { name: "chao", shape: { type: "plane", width: 40, depth: 40, segments: 120 }, color: "#6d9a48" });
await must("add_detail", { name: "chao", amount: 2.4, frequency: 0.05, octaves: 4, seed: 5 });
await must("set_texture", { name: "chao", kind: "grass", scale: 2 });
await must("add_prefab", { kind: "house", name: "casa", position: [2, 0, 2], rest_on: "chao" });
let t0 = Date.now();
const out = await must("scatter", {
  name: "floresta",
  target: "chao",
  items: [{ what: "tree", count: 18 }, { what: "pine", count: 16 }, { what: "rock", count: 14 }, { what: "bush", count: 7 }, { what: "mushroom", count: 5 }],
  clear: [{ around: "casa", margin: 2 }],
  seed: 4,
});
console.log(`60 itens em ${Date.now() - t0} ms: ${out.split("\n")[0]}`);
assert.match(out, /^"floresta" criado com 60 itens: 18 Árvore, 16 Pinheiro, 14 Pedra, 7 Arbusto, 5 Cogumelo\./);

const root = await load();
const ground = root.getObjectByName("chao")!;
const items = root.getObjectByName("floresta")!.children;
assert.equal(items.length, 60);
const house = new THREE.Box3().setFromObject(root.getObjectByName("casa")!, true);
for (const o of items) {
  const hit = groundAt(ground, o.position.x, o.position.z);
  assert.ok(hit, `${o.name} está em cima do terreno`);
  const gap = o.position.y - hit.point.y;
  assert.ok(gap <= 1e-3 && gap > -0.5, `${o.name} apoia no relevo (folga ${gap.toFixed(3)} m)`);
  assert.ok(hit.face!.normal.y > Math.cos((35.5 * Math.PI) / 180), `${o.name} não nasce em barranco`);
  const base = new THREE.Vector2(Math.max(house.min.x - o.position.x, 0, o.position.x - house.max.x), Math.max(house.min.z - o.position.z, 0, o.position.z - house.max.z));
  assert.ok(base.x >= 2 || base.y >= 2, `${o.name} longe da casa`);
}
// Peças de itens diferentes não se atravessam: nenhum vértice de uma cai dentro da outra.
const inside = (p: THREE.Vector3, mesh: THREE.Mesh) => {
  const mat = mesh.material as THREE.Material;
  mat.side = THREE.DoubleSide;
  return new THREE.Raycaster(p, new THREE.Vector3(0.3, 0.9, 0.2).normalize()).intersectObject(mesh, false).length % 2 === 1;
};
const parts = items.map((o) => {
  const meshes: THREE.Mesh[] = [];
  o.traverse((m) => m instanceof THREE.Mesh && meshes.push(m));
  return meshes.map((mesh) => ({ mesh, box: new THREE.Box3().setFromObject(mesh, true) }));
});
let crossed = 0;
for (const [i, a] of parts.entries())
  for (const [j, b] of parts.entries()) {
    if (i === j) continue;
    for (const p of a) for (const q of b) {
      if (!p.box.intersectsBox(q.box)) continue;
      const pos = p.mesh.geometry.getAttribute("position");
      for (let v = 0; v < pos.count; v += 5) if (inside(new THREE.Vector3().fromBufferAttribute(pos, v).applyMatrix4(p.mesh.matrixWorld), q.mesh)) crossed++;
    }
  }
assert.equal(crossed, 0, "nenhum item atravessa outro");
// As cópias dividem a malha, e editar uma não mexe nas outras.
const geos = new Set<string>();
let meshes = 0;
root.getObjectByName("floresta")!.traverse((o) => o instanceof THREE.Mesh && (meshes++, geos.add(o.geometry.uuid)));
assert.ok(geos.size < meshes / 2, `${meshes} peças usam ${geos.size} malhas`);
const twins = new Map<string, string[]>();
root.getObjectByName("floresta")!.traverse((o) => o instanceof THREE.Mesh && twins.set(o.geometry.uuid, [...(twins.get(o.geometry.uuid) ?? []), o.name]));
const [one, two] = [...twins.values()].find((l) => l.length > 1)!;
const line = async (n: string) => (await must("describe_scene", { target: n })).match(/([\d.]+) triângulos/)![1];
const was = await line(two);
await must("subdivide", { name: one, levels: 1 });
assert.notEqual(await line(one), was);
assert.equal(await line(two), was, "a cópia continua como estava");
await must("undo");

await shoot("floresta", { views: ["iso", "top", "front"], width: 1024, height: 720 });
// Canto de perto: os itens encostam no chão.
await must("add_shape", { name: "canto", shape: { type: "plane", width: 7, depth: 7, segments: 50 }, color: "#6d9a48", position: [100, 0, 0] });
await must("add_detail", { name: "canto", amount: 0.9, frequency: 0.2, octaves: 3, seed: 2 });
await must("scatter", { name: "perto", target: "canto", items: [{ what: "tree", count: 2 }, { what: "rock", count: 7 }, { what: "bush", count: 3 }, { what: "mushroom", count: 4 }], seed: 3 });
await must("update_object", { name: "canto", parent: "perto" });
await shoot("floresta-perto", { views: ["iso", "front"], target: "perto", width: 1024, height: 720 });
await must("delete_object", { name: "perto" });
const file = resolve("out/floresta.glb");
await must("export_glb", { path: file });
const { json } = await validate(file);
assert.ok(json.meshes.length < meshes / 2, `no arquivo, ${json.meshes.length} malhas pra ${meshes} peças`);
console.log(`floresta.glb: ${json.meshes.length} malhas pra ${meshes} peças, ${Math.round((await stat(file)).size / 1024)} KB`);

// Outra combinação: mesmo grupo, outros lugares, e um desfazer só volta tudo.
const spots = async () => (await load()).getObjectByName("floresta")!.children.map((o) => o.position.toArray().map((n) => n.toFixed(3)).join());
const s0 = await spots();
assert.match(await must("scatter", { replace: "floresta", seed: 9 }), /^"floresta" criado com 60 itens/);
const s1 = await spots();
assert.equal(s1.length, 60);
assert.notDeepEqual(s1, s0);
assert.match(await must("scatter", { replace: "floresta", seed: 4 }), /60 itens/);
assert.deepEqual(await spots(), s0, "a mesma semente dá o mesmo resultado");
await must("undo");
assert.deepEqual(await spots(), s1);

// Não cabe tudo: põe o que coube e diz quantos.
await must("new_project");
const few = await must("scatter", { items: [{ what: "tree", count: 100 }], size: [6, 6] });
assert.match(few, /\d+ de 100 Árvore\. Não coube tudo: a área está cheia/);
await mustFail("scatter", { items: [{ what: "house", count: 1 }], size: [1, 1] }, "Nada coube: a área já está ocupada");
await mustFail("scatter", { items: [{ what: "dragao", count: 1 }] }, "não é um modelo da biblioteca");
await mustFail("scatter", {}, "Diga o que espalhar");
assert.doesNotMatch(await must("describe_scene", { levels: 0 }), /casa/, "erro não deixa resto");

// Objeto da própria cena, com base fora do centro, cem cópias rápidas.
await must("new_project");
await must("add_shape", { name: "poste", shape: { type: "box", width: 0.2, height: 1, depth: 0.2 }, position: [30, 7, 0] });
t0 = Date.now();
assert.match(await must("scatter", { items: [{ what: "poste", count: 100 }], size: [20, 20], spacing: 0.5, turn: 0, size_variation: 0 }), /com 100 itens/);
const took = Date.now() - t0;
assert.ok(took < 5000, `100 itens em ${took} ms`);
const posts = (await load()).getObjectByName("espalhados")!.children;
for (const [i, a] of posts.entries()) {
  assert.ok(Math.abs(a.position.y - 0.5) < 1e-6, "base no chão");
  for (const b of posts.slice(i + 1)) assert.ok(a.position.distanceTo(b.position) > 0.5 + 0.2, "respeita o espaço");
}
await client.close();
console.log(`ok: espalhar, 100 itens em ${took} ms`);
