// Formas alternativas de uma malha (sorriso, olho fechado, músculo inchado), com valor de 0 a 1.
// A peça guarda só o nome, o valor e um código; os deslocamentos ficam aqui, uma vez pra todas as cópias,
// e viram "morph targets" em compile(). Assim a malha original nunca muda.
import * as THREE from "three";
import { mergeLooks } from "./merge-looks.js";
import { finder } from "./nearby.js";
import { trackParts } from "./tracks.js";

export interface ShapeRef {
  name: string;
  value: number;
  id: string;
}
// Pontos que andam (e os vizinhos parados, pra borda não ir junto): número, lugar e deslocamento.
interface Field {
  count: number;
  ids: number[];
  p: number[];
  d: number[];
}

const store = new Map<string, Field>();
const round = (n: number) => Math.round(n * 1e6) / 1e6;

function keep(f: Field): string {
  let [a, b] = [2166136261, 5381];
  const mix = (n: number) => {
    const v = Math.round(n * 1e6);
    a = Math.imul(a ^ v, 16777619);
    b = Math.imul(b, 33) ^ v;
  };
  mix(f.count);
  f.ids.forEach(mix);
  f.p.forEach(mix);
  f.d.forEach(mix);
  const id = `${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}${f.ids.length}`;
  store.set(id, f);
  return id;
}

export const shapesOf = (o: THREE.Object3D) => (o.userData.shapes ?? []) as ShapeRef[];
export const shapeNames = (o: THREE.Object3D) => shapesOf(o).map((s) => s.name);

export function saveShapes(root: THREE.Object3D): Record<string, Field> {
  const out: Record<string, Field> = {};
  root.traverse((o) => shapesOf(o).forEach((s) => store.has(s.id) && (out[s.id] = store.get(s.id)!)));
  return out;
}
export function loadShapes(saved: unknown) {
  if (!saved || typeof saved !== "object") return;
  const nums = (v: unknown): v is number[] => Array.isArray(v) && v.every(Number.isFinite);
  for (const [id, f] of Object.entries(saved as Record<string, Field>)) {
    // Projeto mexido por fora: forma estragada fica de fora e a peça abre sem ela.
    if (f && nums(f.ids) && nums(f.p) && nums(f.d) && f.p.length === f.ids.length * 3 && f.d.length === f.p.length) store.set(id, { count: f.count, ids: f.ids, p: f.p, d: f.d });
  }
}

const corner = (geo: THREE.BufferGeometry, k: number) => (geo.index ? geo.index.getX(k) : k);
const corners = (geo: THREE.BufferGeometry) => (geo.index ? geo.index.count : geo.getAttribute("position").count);

// Guarda uma forma a partir do quanto cada ponto da malha anda.
export function makeShape(geo: THREE.BufferGeometry, delta: ArrayLike<number>): string | null {
  const pos = geo.getAttribute("position");
  const size = new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute).getSize(new THREE.Vector3()).length();
  const small = Math.max(size * 1e-6, 1e-9);
  const moves = (i: number) => Math.abs(delta[i * 3]) + Math.abs(delta[i * 3 + 1]) + Math.abs(delta[i * 3 + 2]) > small;
  const used = new Set<number>();
  for (let t = 0; t < corners(geo); t += 3) {
    const f = [corner(geo, t), corner(geo, t + 1), corner(geo, t + 2)];
    if (f.some(moves)) f.forEach((i) => used.add(i));
  }
  if (!used.size) return null;
  const f: Field = { count: pos.count, ids: [...used].sort((a, b) => a - b), p: [], d: [] };
  for (const i of f.ids) {
    f.p.push(round(pos.getX(i)), round(pos.getY(i)), round(pos.getZ(i)));
    f.d.push(round(delta[i * 3]), round(delta[i * 3 + 1]), round(delta[i * 3 + 2]));
  }
  return keep(f);
}

// Quanto cada ponto de uma malha anda numa forma, mesmo que a malha tenha mudado depois que ela foi feita.
function spreadOver(f: Field, geo: THREE.BufferGeometry): Float32Array {
  const pos = geo.getAttribute("position");
  const out = new Float32Array(pos.count * 3);
  const same = f.count === pos.count && f.ids.every((v, i) => Math.abs(pos.getX(v) - f.p[i * 3]) + Math.abs(pos.getY(v) - f.p[i * 3 + 1]) + Math.abs(pos.getZ(v) - f.p[i * 3 + 2]) < 1e-4);
  if (same) {
    f.ids.forEach((v, i) => out.set([f.d[i * 3], f.d[i * 3 + 1], f.d[i * 3 + 2]], v * 3));
    return out;
  }
  const find = finder(f.p);
  // Distância normal entre pontos vizinhos: mais longe que isso, o ponto não é desta região.
  const gaps: number[] = [];
  const step = Math.max(1, Math.floor(f.ids.length / 40));
  for (let i = 0; i < f.ids.length; i += step) {
    let best = Infinity;
    for (let j = 0; j < f.ids.length; j++) {
      const d = Math.hypot(f.p[i * 3] - f.p[j * 3], f.p[i * 3 + 1] - f.p[j * 3 + 1], f.p[i * 3 + 2] - f.p[j * 3 + 2]);
      if (d > 1e-6 && d < best) best = d;
    }
    if (Number.isFinite(best)) gaps.push(best);
  }
  const reach = Math.max(1e-6, (gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 0) * 1.5);
  const box = new THREE.Box3().setFromArray(f.p).expandByScalar(reach);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    if (!box.containsPoint(v.fromBufferAttribute(pos, i))) continue;
    const hit = find(v.x, v.y, v.z);
    const w = hit.ids.length === 1 ? 1 : Math.max(0, 1 - hit.distance / reach);
    if (w <= 0) continue;
    for (const [k, id] of hit.ids.entries()) for (let c = 0; c < 3; c++) out[i * 3 + c] += f.d[id * 3 + c] * hit.weights[k] * w;
  }
  return out;
}

// Mudança de normal em cada ponto, pra luz acompanhar a expressão.
function normalShift(geo: THREE.BufferGeometry, delta: Float32Array): Float32Array {
  const [pos, nor] = [geo.getAttribute("position"), geo.getAttribute("normal")];
  const out = new Float32Array(delta.length);
  const key = (i: number) => `${Math.round(pos.getX(i) * 1e5)},${Math.round(pos.getY(i) * 1e5)},${Math.round(pos.getZ(i) * 1e5)},${Math.round(nor.getX(i) * 50)},${Math.round(nor.getY(i) * 50)},${Math.round(nor.getZ(i) * 50)}`;
  const moves = (i: number) => delta[i * 3] !== 0 || delta[i * 3 + 1] !== 0 || delta[i * 3 + 2] !== 0;
  const touched = new Set<number>();
  for (let t = 0; t < corners(geo); t += 3) {
    const f = [corner(geo, t), corner(geo, t + 1), corner(geo, t + 2)];
    if (f.some(moves)) f.forEach((i) => touched.add(i));
  }
  const keys = new Map<number, string>();
  const sums = new Map<string, [THREE.Vector3, THREE.Vector3]>();
  for (const i of touched) {
    keys.set(i, key(i));
    if (!sums.has(keys.get(i)!)) sums.set(keys.get(i)!, [new THREE.Vector3(), new THREE.Vector3()]);
  }
  const p = [0, 1, 2].map(() => new THREE.Vector3());
  const face = (f: number[], moved: boolean) => {
    f.forEach((i, k) => {
      p[k].fromBufferAttribute(pos, i);
      if (moved) p[k].add(new THREE.Vector3().fromArray(delta, i * 3));
    });
    return p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0]));
  };
  for (let t = 0; t < corners(geo); t += 3) {
    const f = [corner(geo, t), corner(geo, t + 1), corner(geo, t + 2)];
    if (!f.some((i) => keys.has(i))) continue;
    const [a, b] = [face(f, false), face(f, true)];
    for (const i of f) {
      const s = sums.get(keys.get(i) ?? "");
      if (s) s[0].add(a), s[1].add(b);
    }
  }
  for (const [i, k] of keys) {
    const [a, b] = sums.get(k)!;
    if (a.lengthSq() < 1e-24 || b.lengthSq() < 1e-24) continue;
    b.normalize().sub(a.normalize()).toArray(out, i * 3);
  }
  return out;
}

const ready = new WeakMap<THREE.BufferGeometry, { key: string; geo: THREE.BufferGeometry }>();

// Na cópia da cena: cada peça com formas ganha a malha com os "morph targets". Malha que não mudou é a mesma de antes.
export function attachShapes(out: THREE.Object3D) {
  out.traverse((o) => {
    if (o instanceof THREE.Mesh) attachOne(o);
  });
}
function attachOne(o: THREE.Mesh) {
  const list = shapesOf(o).filter((s) => store.has(s.id));
  if (!list.length) return;
  const src = o.geometry as THREE.BufferGeometry;
  const key = list.map((s) => `${s.name}:${s.id}`).join("|");
  let hit = ready.get(src);
  if (hit?.key !== key) {
    const geo = new THREE.BufferGeometry();
    geo.setIndex(src.index);
    for (const [n, a] of Object.entries(src.attributes)) geo.setAttribute(n, a);
    for (const g of src.groups) geo.addGroup(g.start, g.count, g.materialIndex);
    geo.userData = src.userData;
    geo.morphTargetsRelative = true;
    const deltas = list.map((s) => spreadOver(store.get(s.id)!, src));
    const attr = (data: Float32Array, i: number) => {
      const a = new THREE.BufferAttribute(data, 3);
      a.name = list[i].name;
      return a;
    };
    geo.morphAttributes.position = deltas.map(attr);
    geo.morphAttributes.normal = deltas.map((d, i) => attr(normalShift(src, d), i));
    ready.set(src, (hit = { key, geo }));
  }
  o.geometry = hit.geo;
  applyValues(o);
}

// Mede a peça com as formas ligadas, sem deixar rastro nela.
export function withShapes<T>(root: THREE.Object3D, run: () => T): T {
  const live: [THREE.Mesh, THREE.BufferGeometry][] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Mesh && shapesOf(o).some((s) => s.value > 0)) live.push([o, o.geometry]);
  });
  live.forEach(([o]) => attachOne(o));
  try {
    return run();
  } finally {
    for (const [o, geo] of live) {
      o.geometry = geo;
      o.morphTargetInfluences = undefined;
      o.morphTargetDictionary = undefined;
    }
  }
}

// Liga os valores guardados na peça aos "morph targets" da malha dela.
export function applyValues(mesh: THREE.Mesh) {
  mesh.updateMorphTargets();
  for (const s of shapesOf(mesh)) {
    const i = mesh.morphTargetDictionary?.[s.name];
    if (i !== undefined) mesh.morphTargetInfluences![i] = s.value;
  }
}

// geo.applyMatrix4 não mexe nos "morph targets".
export function moveMorphs(geo: THREE.BufferGeometry, m: THREE.Matrix4) {
  const [linear, normal] = [new THREE.Matrix3().setFromMatrix4(m), new THREE.Matrix3().getNormalMatrix(m)];
  normal.multiplyScalar(1 / Math.cbrt(Math.abs(normal.determinant()) || 1));
  const v = new THREE.Vector3();
  for (const [kind, mat] of [["position", linear], ["normal", normal]] as const)
    for (const a of geo.morphAttributes[kind] ?? []) for (let i = 0; i < a.count; i++) v.fromBufferAttribute(a as THREE.BufferAttribute, i).applyMatrix3(mat).toArray(a.array as Float32Array, i * 3);
}

// A malha foi editada: as formas vão junto. Se só mudou de lugar, cada ponto continua com o que era dele.
export function carryShapes(o: THREE.Object3D, before: THREE.BufferGeometry, after: THREE.BufferGeometry) {
  const list = shapesOf(o);
  if (!list.length || corners(before) !== corners(after)) return;
  o.userData.shapes = list.flatMap((s) => {
    const f = store.get(s.id);
    if (!f) return [];
    const old = spreadOver(f, before);
    const delta = new Float32Array(after.getAttribute("position").count * 3);
    for (let k = 0; k < corners(after); k++) for (let c = 0; c < 3; c++) delta[corner(after, k) * 3 + c] = old[corner(before, k) * 3 + c];
    const id = makeShape(after, delta);
    return id ? [{ ...s, id }] : [];
  });
}

// Peça espelhada: as formas são espelhadas junto.
export function mirrorShapes(o: THREE.Object3D, m: THREE.Matrix4, swap: (name: string) => string) {
  if (!shapesOf(o).length) return;
  const linear = new THREE.Matrix3().setFromMatrix4(m);
  const names = new Set(shapeNames(o));
  o.userData.shapes = shapesOf(o).map((s) => {
    const f = store.get(s.id);
    if (!f) return s;
    const each = (src: number[], run: (v: THREE.Vector3) => THREE.Vector3) => f.ids.flatMap((_, i) => run(new THREE.Vector3().fromArray(src, i * 3)).toArray().map(round));
    // Só o lado do nome troca; a ordem dos pontos pode ter mudado, então vale o lugar deles.
    const name = names.has(swap(s.name)) ? s.name : swap(s.name);
    return { ...s, name, id: keep({ count: -1, ids: f.ids, p: each(f.p, (v) => v.applyMatrix4(m)), d: each(f.d, (v) => v.applyMatrix3(linear)) }) };
  });
}

export function setShape(o: THREE.Object3D, name: string, id: string, value = 0) {
  const list = shapesOf(o);
  const next = { name, value, id };
  // Lista nova: o histórico de desfazer guarda a antiga por referência.
  o.userData.shapes = list.some((s) => s.name === name) ? list.map((s) => (s.name === name ? next : s)) : [...list, next];
}

// Forma tirada de outra peça com a mesma malha (uma cópia que foi mexida).
export function shapeFrom(base: THREE.BufferGeometry, other: THREE.BufferGeometry): string | null {
  if (corners(base) !== corners(other)) throw new Error("As duas peças precisam ter as mesmas faces: copie a peça com duplicate_object e só mova pontos na cópia (sem subdividir, furar ou apagar)");
  const [a, b] = [base.getAttribute("position"), other.getAttribute("position")];
  const delta = new Float32Array(a.count * 3);
  for (let k = 0; k < corners(base); k++) {
    const [i, j] = [corner(base, k), corner(other, k)];
    delta.set([b.getX(j) - a.getX(i), b.getY(j) - a.getY(i), b.getZ(j) - a.getZ(i)], i * 3);
  }
  return makeShape(base, delta);
}

// Exportação: do rosto, só as faces que se mexem levam os "morph targets"; o resto volta pra malha do corpo.
// Junta as peças que se mexem numa malha e devolve pra qual malha foi cada peça.
export function splitShaped(meshes: THREE.SkinnedMesh[], clips: THREE.AnimationClip[], merge: (geos: THREE.BufferGeometry[]) => THREE.BufferGeometry | null, label: string): { still: THREE.SkinnedMesh[]; moved: Map<string, string> } {
  const still: THREE.SkinnedMesh[] = [];
  const moving: { mesh: THREE.SkinnedMesh; geo: THREE.BufferGeometry }[] = [];
  for (const mesh of meshes) {
    const geo = mesh.geometry as THREE.BufferGeometry;
    const morphs = geo.morphAttributes.position ?? [];
    const moves = (i: number) => morphs.some((a) => a.getX(i) !== 0 || a.getY(i) !== 0 || a.getZ(i) !== 0);
    const [on, off]: number[][] = [[], []];
    for (let t = 0; t < corners(geo); t += 3) {
      const f = [corner(geo, t), corner(geo, t + 1), corner(geo, t + 2)];
      (f.some(moves) ? on : off).push(...f);
    }
    if (!on.length) {
      geo.morphAttributes = {};
      mesh.updateMorphTargets();
      still.push(mesh);
      continue;
    }
    moving.push({ mesh, geo: subset(geo, on, true) });
    if (off.length) {
      const rest = new THREE.SkinnedMesh(subset(geo, off, false), mesh.material);
      rest.name = mesh.name;
      rest.userData = { ...mesh.userData, shapes: undefined };
      mesh.parent!.add(rest);
      rest.updateMatrixWorld(true);
      rest.bind(mesh.skeleton, mesh.bindMatrix);
      still.push(rest);
    }
  }
  // Peças em que a mesma forma tem outro valor ou outro movimento não podem dividir a malha.
  const track = (piece: string, key: string) =>
    clips.map((c) => {
      const t = c.tracks.find((x) => x.name === `${piece}.morphTargetInfluences[${key}]`);
      return t ? `${Array.from(t.times)}/${Array.from(t.values)}` : "";
    }).join("|");
  const groups: { list: typeof moving; keys: Map<string, string> }[] = [];
  for (const m of moving) {
    const mine = new Map(shapesOf(m.mesh).map((s) => [s.name, `${s.value}#${track(m.mesh.name, s.name)}`]));
    const fits = Array.isArray(m.mesh.material) || m.mesh.userData.smartMaps || m.mesh.userData.paintMaps ? undefined : groups.find((g) => !g.list.some((x) => Array.isArray(x.mesh.material) || x.mesh.userData.smartMaps || x.mesh.userData.paintMaps) && [...mine].every(([k, v]) => !g.keys.has(k) || g.keys.get(k) === v));
    if (fits) {
      fits.list.push(m);
      mine.forEach((v, k) => fits.keys.set(k, v));
    } else groups.push({ list: [m], keys: mine });
  }
  const moved = new Map<string, string>();
  for (const { list, keys } of groups) {
    const first = list[0].mesh;
    const names = [...keys.keys()];
    const geos = list.map(({ geo }) => {
      const has = new Map((geo.morphAttributes.position ?? []).map((a, i) => [a.name, i]));
      const count = geo.getAttribute("position").count;
      for (const kind of ["position", "normal"] as const) {
        const old = geo.morphAttributes[kind] ?? [];
        geo.morphAttributes[kind] = names.map((n) => {
          const a = has.has(n) ? (old[has.get(n)!] as THREE.BufferAttribute) : new THREE.BufferAttribute(new Float32Array(count * 3), 3);
          a.name = n;
          return a;
        });
      }
      return geo;
    });
    const joined = list.length > 1 ? merge(geos) : geos[0];
    if (!joined) continue;
    joined.morphTargetsRelative = true;
    for (const kind of ["position", "normal"] as const) joined.morphAttributes[kind]?.forEach((a, i) => (a.name = names[i]));
    const mesh = new THREE.SkinnedMesh(joined, list.length > 1 ? list.map((x) => x.mesh.material as THREE.Material) : first.material);
    mergeLooks(mesh);
    mesh.name = list.length > 1 ? `${label}${groups.length > 1 && moved.size ? `_${groups.findIndex((g) => g.list === list) + 1}` : ""}` : first.name;
    if (list.length === 1 && still.some((s) => s.name === first.name)) mesh.name = `${first.name}_formas`;
    mesh.userData = list.length > 1 ? {} : { ...first.userData };
    const values = new Map(list.flatMap((x) => shapesOf(x.mesh).map((s) => [s.name, s.value] as const)));
    names.forEach((n, i) => (mesh.morphTargetInfluences![i] = values.get(n) ?? 0));
    first.parent!.add(mesh);
    mesh.updateMatrixWorld(true);
    mesh.bind(first.skeleton, first.bindMatrix);
    for (const x of list) moved.set(x.mesh.name, mesh.name);
  }
  for (const m of moving) m.mesh.removeFromParent();
  return { still, moved };
}

function subset(geo: THREE.BufferGeometry, faces: number[], morphs: boolean): THREE.BufferGeometry {
  const map = new Map<number, number>();
  const index = faces.map((v) => {
    let i = map.get(v);
    if (i === undefined) map.set(v, (i = map.size));
    return i;
  });
  const cut = (a: THREE.BufferAttribute) => {
    const data = new (a.array.constructor as Float32ArrayConstructor)(map.size * a.itemSize);
    for (const [from, to] of map) for (let c = 0; c < a.itemSize; c++) data[to * a.itemSize + c] = a.array[from * a.itemSize + c];
    const b = new THREE.BufferAttribute(data, a.itemSize, a.normalized);
    b.name = a.name;
    return b;
  };
  const out = new THREE.BufferGeometry();
  for (const [n, a] of Object.entries(geo.attributes)) out.setAttribute(n, cut(a as THREE.BufferAttribute));
  if (morphs) {
    out.morphTargetsRelative = true;
    for (const [k, list] of Object.entries(geo.morphAttributes) as [string, THREE.BufferAttribute[]][]) out.morphAttributes[k as "position"] = list.map(cut);
  }
  return out.setIndex(index);
}

// As trilhas de expressão passam a apontar pra malha que saiu da junção.
export function retargetClips(clips: THREE.AnimationClip[], moved: Map<string, string>): THREE.AnimationClip[] {
  if (!moved.size) return clips;
  return clips.map((clip) => {
    if (!clip.tracks.some((t) => trackParts(t.name).prop === "morphTargetInfluences")) return clip;
    const next = clip.clone();
    const seen = new Set<string>();
    next.tracks = next.tracks.filter((t) => {
      const { node, prop, key } = trackParts(t.name);
      if (prop !== "morphTargetInfluences") return true;
      t.name = `${moved.get(node) ?? node}.morphTargetInfluences[${key}]`;
      if (seen.has(t.name)) return false;
      seen.add(t.name);
      return true;
    });
    return next;
  });
}
