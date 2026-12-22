import * as THREE from "three";
// @ts-ignore O arquivo do three.js não traz os tipos.
import * as meshopt from "three/examples/jsm/libs/meshopt_simplifier.module.js";
import { RayTree } from "./raytree.js";
import { creased } from "./meshops.js";

// Versão leve de um monte de peças: uma malha só, pra receber o detalhe em imagem.
type Simplifier = {
  ready: Promise<void>;
  simplify(index: Uint32Array, xyz: Float32Array, stride: number, target: number, error: number, flags: string[]): [Uint32Array, number];
  simplifySloppy(index: Uint32Array, xyz: Float32Array, stride: number, lock: null, target: number, error: number): [Uint32Array, number];
};
const lib = (meshopt as unknown as { MeshoptSimplifier: Simplifier }).MeshoptSimplifier;

export async function lowVersion(soup: Float32Array, triangles: number): Promise<{ geometry: THREE.BufferGeometry; dropped: number }> {
  await lib.ready;
  const box = new THREE.Box3().setFromArray(soup);
  const size = box.getSize(new THREE.Vector3()).length() || 1;
  const ids = new Map<string, number>();
  const xyz: number[] = [];
  const unit = size * 1e-6;
  const weld = new Uint32Array(soup.length / 3);
  for (let i = 0; i < weld.length; i++) {
    const k = `${Math.round(soup[i * 3] / unit)},${Math.round(soup[i * 3 + 1] / unit)},${Math.round(soup[i * 3 + 2] / unit)}`;
    let id = ids.get(k);
    if (id === undefined) {
      ids.set(k, (id = ids.size));
      xyz.push(soup[i * 3], soup[i * 3 + 1], soup[i * 3 + 2]);
    }
    weld[i] = id;
  }
  // Pedaços soltos: escama, prego e rebite miúdos viram só relevo na imagem.
  const parent = Int32Array.from({ length: ids.size }, (_, i) => i);
  const root = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  for (let i = 0; i < weld.length; i += 3) {
    parent[root(weld[i])] = root(weld[i + 1]);
    parent[root(weld[i + 2])] = root(weld[i + 1]);
  }
  const boxes = new Map<number, THREE.Box3>();
  const p = new THREE.Vector3();
  for (let v = 0; v < ids.size; v++) {
    const r = root(v);
    if (!boxes.has(r)) boxes.set(r, new THREE.Box3());
    boxes.get(r)!.expandByPoint(p.fromArray(xyz, v * 3));
  }
  const wide = new Map([...boxes].map(([r, b]) => [r, b.getSize(p).length()]));
  const biggest = Math.max(...wide.values());
  // Cada pedaço que fica gasta triângulos: com poucos pra gastar, só os maiores entram.
  const limit = Math.min(biggest * 0.5, size * (triangles < 500 ? 0.16 : triangles < 2000 ? 0.1 : 0.06));
  const whole: number[] = [], small: number[] = [];
  for (let i = 0; i < weld.length; i += 3) {
    const [a, b, c] = [weld[i], weld[i + 1], weld[i + 2]];
    if (a !== b && b !== c && a !== c) (wide.get(root(a))! >= limit ? whole : small).push(a, b, c);
  }
  // Miúdo que sai pra fora (dente, espinho, alça) muda o contorno: esse fica. O resto está colado na superfície.
  const tree = new RayTree(Float32Array.from(whole.flatMap((k) => [xyz[k * 3], xyz[k * 3 + 1], xyz[k * 3 + 2]])));
  const out3 = size * (triangles < 500 ? 0.06 : triangles < 2000 ? 0.03 : 0.012);
  const stays = new Set<number>();
  for (const k of new Set(small)) {
    const r = root(k);
    if (!stays.has(r) && tree.closest(xyz[k * 3], xyz[k * 3 + 1], xyz[k * 3 + 2], out3) < 0) stays.add(r);
  }
  const index = [...whole];
  for (let i = 0; i < small.length; i += 3) if (stays.has(root(small[i]))) index.push(small[i], small[i + 1], small[i + 2]);
  const points = Float32Array.from(xyz);
  const want = triangles * 3;
  let out: Uint32Array = Uint32Array.from(index);
  if (out.length > want) {
    const from = out;
    out = lib.simplify(from, points, 3, want, 1, ["Prune"])[0];
    // Malha que não deixa chegar no pedido: junta pontos por perto, sem respeitar emenda.
    if (out.length > want * 1.25) out = lib.simplifySloppy(from, points, 3, null, want, 1)[0];
  }
  if (out.length < 12) throw new Error(`Com ${triangles} triângulos não sobra forma nenhuma. Peça mais.`);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(points, 3));
  geo.setIndex(new THREE.BufferAttribute(out, 1));
  return { geometry: creased(geo, 65), dropped: [...wide].filter(([r, w]) => w < limit && !stays.has(r)).length };
}
