// Personagem de fora com pele que dobra: acha a pose de repouso, arruma o esqueleto (ossos sem escala,
// direto no grupo do modelo) e lê pesos e formas do glTF. Quem lê o arquivo é o importer.ts.
import * as THREE from "three";
import { makeShape, setShape } from "./shapes.js";

export interface Local {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
}
// Como passar os números do arquivo (posição, giro, escala de um osso) pro esqueleto arrumado.
export interface Turned {
  position: (v: THREE.Vector3) => THREE.Vector3;
  quaternion: (q: THREE.Quaternion) => THREE.Quaternion;
  scale: (v: THREE.Vector3) => THREE.Vector3;
}
export interface RigPlan {
  // Lugar de cada osso novo, já com o do arquivo convertido.
  bones: Map<number, Local>;
  // Ossos de cima: vão direto no grupo do modelo.
  tops: Set<number>;
  // Pose de repouso de cada nó no espaço do modelo, pra levar os pontos da malha.
  rest: Map<number, THREE.Matrix4>;
  // Ossos cuja pose no arquivo é outra: valor do arquivo, já convertido.
  posed: Map<number, Local>;
  turned: Map<number, Turned>;
  // Quanto cresce o que está pendurado direto num osso, porque a escala dele saiu.
  grow: Map<number, number>;
}

const split = (m: THREE.Matrix4): Local => {
  const l = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), scale: new THREE.Vector3() };
  m.decompose(l.position, l.quaternion, l.scale);
  return l;
};
const even = (s: THREE.Vector3) => s.x > 0 && Math.max(Math.abs(s.x - s.y), Math.abs(s.x - s.z)) < 0.01 * s.x;

export function planRig(opts: {
  order: number[];
  parent: number[];
  local: Map<number, THREE.Object3D>;
  world: Map<number, THREE.Matrix4>;
  moving: Set<number>;
  // Uma entrada por pele: ossos, matrizes de vínculo e o nó da malha.
  skins: { joints: number[]; inverse: THREE.Matrix4[]; mesh: number }[];
}): RigPlan {
  const { order, parent, local, world, moving } = opts;
  const wanted = new Map<number, THREE.Matrix4>();
  for (const s of opts.skins) {
    const known = s.joints.flatMap((j, k) => (world.has(j) && Math.abs(s.inverse[k].determinant()) > 1e-18 ? [{ j, bind: s.inverse[k].clone().invert() }] : []));
    if (!known.length) continue;
    const spots = known.map(({ j }) => new THREE.Vector3().setFromMatrixPosition(world.get(j)!));
    const size = Math.max(1e-6, new THREE.Box3().setFromPoints(spots).getSize(new THREE.Vector3()).length());
    // O vínculo diz onde os ossos ficam entre si; falta saber de que lugar ele foi medido.
    const top = known.reduce((a, b) => (order.indexOf(a.j) <= order.indexOf(b.j) ? a : b));
    const from = [world.get(s.mesh), world.get(parent[top.j]), new THREE.Matrix4(), world.get(top.j)!.clone().multiply(top.bind.clone().invert())].filter((m) => m !== undefined);
    const off = (m: THREE.Matrix4) => {
      let sum = 0;
      known.forEach(({ j, bind }, i) => {
        const at = m.clone().multiply(bind);
        const [a, b] = [split(at), split(world.get(j)!)];
        sum += a.position.distanceTo(spots[i]) / size + 0.3 * a.quaternion.angleTo(b.quaternion) + Math.abs(Math.log(Math.max(a.scale.x, 1e-9) / Math.max(b.scale.x, 1e-9)));
      });
      return sum / known.length;
    };
    const scores = from.map(off);
    // O lugar da malha ou do esqueleto vale mais que o do osso de cima, que pode estar no meio de um passo.
    const best = scores.findIndex((v) => v <= Math.min(...scores) + 0.25);
    // Já está na pose de vínculo: nada muda.
    if (Math.min(...scores) < 2e-3) continue;
    for (const { j, bind } of known) if (!wanted.has(j)) wanted.set(j, from[best].clone().multiply(bind));
  }

  const rest = new Map<number, THREE.Matrix4>();
  const plan: RigPlan = { bones: new Map(), tops: new Set(), rest, posed: new Map(), turned: new Map(), grow: new Map() };
  const soft = new Set(opts.skins.flatMap((s) => s.joints));
  const topOf = new Map<number, number>();
  for (const i of order) {
    const up = rest.get(parent[i]);
    rest.set(i, wanted.get(i) ?? (up ? up.clone().multiply(local.get(i)!.matrix) : local.get(i)!.matrix.clone()));
    if (moving.has(i)) topOf.set(i, moving.has(parent[i]) ? topOf.get(parent[i])! : i);
  }
  const trees = new Map<number, number[]>();
  for (const [i, top] of topOf) trees.set(top, [...(trees.get(top) ?? []), i]);
  for (const [top, list] of trees) {
    if (!list.some((i) => soft.has(i))) continue;
    plan.tops.add(top);
    const holder = rest.get(parent[top]) ?? new THREE.Matrix4();
    const base = split(holder);
    const clean = even(base.scale) && list.every((i) => even(split(rest.get(i)!).scale) && even(local.get(i)!.scale));
    for (const i of list) {
      const up = rest.get(parent[i]) ?? new THREE.Matrix4();
      const now = split(up.clone().invert().multiply(rest.get(i)!));
      const factor = clean ? split(up).scale.x : 1;
      const own = clean ? local.get(i)!.scale.x : 1;
      const turned: Turned =
        i === top
          ? { position: (v) => v.applyMatrix4(holder), quaternion: (q) => q.premultiply(base.quaternion), scale: (v) => (clean ? v.divideScalar(own) : v.multiply(base.scale)) }
          : { position: (v) => v.multiplyScalar(factor), quaternion: (q) => q, scale: (v) => v.divideScalar(own) };
      plan.turned.set(i, turned);
      plan.bones.set(i, { position: turned.position(now.position), quaternion: turned.quaternion(now.quaternion).normalize(), scale: clean ? new THREE.Vector3(1, 1, 1) : turned.scale(now.scale) });
      if (clean) plan.grow.set(i, split(rest.get(i)!).scale.x);
      const file = local.get(i)!;
      if (wanted.has(i) || (i === top && wanted.size)) {
        const was: Local = { position: turned.position(file.position.clone()), quaternion: turned.quaternion(file.quaternion.clone()).normalize(), scale: turned.scale(file.scale.clone()) };
        const b = plan.bones.get(i)!;
        if (was.position.distanceTo(b.position) > 1e-4 || was.quaternion.angleTo(b.quaternion) > 1e-3) plan.posed.set(i, was);
      }
    }
  }
  return plan;
}

// Até oito ossos por ponto no arquivo; ficam os quatro que mais puxam, somando 1.
export function fourWeights(sets: { joints: ArrayLike<number>; weights: ArrayLike<number> }[], src: ArrayLike<number>, known: (joint: number) => boolean): { index: Uint16Array; weight: Float32Array } {
  const out = { index: new Uint16Array(src.length * 4), weight: new Float32Array(src.length * 4) };
  for (let i = 0; i < src.length; i++) {
    const list: [number, number][] = [];
    for (const s of sets)
      for (let c = 0; c < 4; c++) {
        const [j, w] = [s.joints[src[i] * 4 + c], s.weights[src[i] * 4 + c]];
        if (w > 0 && known(j)) list.push([j, w]);
      }
    list.sort((a, b) => b[1] - a[1]).splice(4);
    const sum = list.reduce((s, x) => s + x[1], 0);
    if (!list.length) out.weight[i * 4] = 1;
    list.forEach(([j, w], c) => {
      out.index[i * 4 + c] = j;
      out.weight[i * 4 + c] = w / sum;
    });
  }
  return out;
}

// Nomes das formas do arquivo, sem símbolo que atrapalhe a animação e sem repetir.
export function shapeTitles(mesh: { extras?: { targetNames?: unknown } }, count: number): string[] {
  const raw = Array.isArray(mesh.extras?.targetNames) ? mesh.extras.targetNames : [];
  const used = new Set<string>();
  return Array.from({ length: count }, (_, i) => {
    const base = String(raw[i] ?? "").normalize("NFC").replace(/[^\p{L}\p{N}_ -]/gu, "_").trim().slice(0, 36) || `forma_${i + 1}`;
    let name = base;
    for (let k = 2; used.has(name); k++) name = `${base}_${k}`;
    used.add(name);
    return name;
  });
}

// Forma lida do arquivo: quanto anda cada ponto que ficou na peça.
export function addTarget(piece: THREE.Mesh, name: string, move: Float32Array, src: ArrayLike<number>, value: number): boolean {
  const delta = new Float32Array(src.length * 3);
  for (let i = 0; i < src.length; i++) for (let c = 0; c < 3; c++) delta[i * 3 + c] = Number.isFinite(move[src[i] * 3 + c]) ? move[src[i] * 3 + c] : 0;
  const id = makeShape(piece.geometry, delta);
  if (id) setShape(piece, name, id, Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0)));
  return Boolean(id);
}
