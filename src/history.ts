// Fotos da cena pro desfazer. Cada foto guarda só o que mudou: o resto é o mesmo pedaço da foto anterior.
import * as THREE from "three";
import { nodesOf } from "./changes.js";
import { geometryBytes, geometryFrom } from "./geomcache.js";

export interface Shot {
  // No formato do ObjectLoader do three.js. Nada aqui dentro pode ser mudado depois.
  scene: any;
  animations: any[];
  // Memória que esta foto prende e a seguinte não tem mais.
  freed: number;
}

// Igual por dentro. O mesmo pedaço de memória nem é olhado.
export function same(a: any, b: any): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || a.constructor !== b.constructor) return false;
  if (Array.isArray(a) || ArrayBuffer.isView(a)) {
    const [x, y] = [a as ArrayLike<unknown>, b as ArrayLike<unknown>];
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!same(x[i], y[i])) return false;
    return true;
  }
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
}

// O pedaço de antes, se nada mudou; senão o novo, ainda aproveitando de antes cada campo que não mudou.
function merge(o: any, old: any): any {
  if (!old) return o;
  let equal = Object.keys(old).length === Object.keys(o).length;
  for (const k of Object.keys(o)) {
    if (Object.is(o[k], old[k])) continue;
    if (k in old && same(o[k], old[k])) o[k] = old[k];
    else {
      equal = false;
      if (k === "userData" && old[k]) o[k] = merge(o[k], old[k]);
    }
  }
  return equal ? old : o;
}

const numbers = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
};
function sameData(a: Record<string, any>, b: Record<string, any> | undefined): boolean {
  let n = 0;
  for (const k in a) {
    if (!Object.is(a[k], b?.[k]) && !same(a[k], b?.[k])) return false;
    n++;
  }
  return n === (b ? Object.keys(b).length : 0);
}

const PLAIN = new Set(["Scene", "Group", "Object3D", "Bone", "Mesh"]);
// O objeto ainda é o do JSON de antes? Olha campo por campo, sem montar um JSON novo. Os filhos ficam pra quem chama.
function unchanged(o: THREE.Object3D, old: any): boolean {
  if (old.type !== o.type || !PLAIN.has(o.type) || old.name !== o.name || old.visible !== o.visible || old.layers !== o.layers.mask) return false;
  if (old.castShadow !== o.castShadow || old.receiveShadow !== o.receiveShadow || old.frustumCulled !== o.frustumCulled || old.renderOrder !== o.renderOrder) return false;
  if (old.static !== o.static || old.matrixAutoUpdate !== o.matrixAutoUpdate || old.matrixWorldAutoUpdate !== o.matrixWorldAutoUpdate) return false;
  if (o.pivot || old.pivot || o.animations.length || old.animations || (o as THREE.Scene).background || (o as THREE.Scene).environment) return false;
  if (o instanceof THREE.Mesh) {
    if (o.morphTargetInfluences || old.morphTargetInfluences || (o as any).count !== old.count || o.geometry.uuid !== old.geometry) return false;
    if (Array.isArray(o.material) ? !same(o.material.map((m) => m.uuid), old.material) : o.material.uuid !== old.material) return false;
  }
  return numbers(o.matrix.elements, old.matrix) && numbers(o.up.toArray(), old.up) && sameData(o.userData, old.userData);
}

// Material que não mudou devolve o mesmo JSON. A conferência passa por todos os campos dele.
const looks = new WeakMap<THREE.Material, { fields: unknown[]; json: any }>();
function fieldsOf(m: THREE.Material): unknown[] {
  const out: unknown[] = [];
  for (const k in m) {
    const v = (m as any)[k];
    if (typeof v === "function") continue;
    if (v?.isColor) out.push(v.r, v.g, v.b);
    else if (v?.isVector2) out.push(v.x, v.y);
    else if (v?.isEuler) out.push(v.x, v.y, v.z);
    else if (k === "userData") for (const n in v) out.push(n, v[n]);
    else out.push(v);
  }
  return out;
}
function materialJson(m: THREE.Material, meta: any): any {
  const fields = fieldsOf(m);
  const hit = looks.get(m);
  if (hit && hit.fields.length === fields.length && hit.fields.every((v, i) => Object.is(v, fields[i]))) return hit.json;
  const json = m.toJSON(meta) as any;
  delete json.metadata;
  // Material com imagem do three (não existe na cena de origem) leva a imagem pro meta: esse não fica guardado.
  if (json.userData) json.userData = { ...json.userData };
  if (!fields.some((v) => (v as any)?.isTexture)) looks.set(m, { fields, json });
  return json;
}

// O mesmo que root.toJSON(), com cada pedaço que não mudou apontando pro de "last".
export function sceneJson(root: THREE.Object3D, last?: any): any {
  const before = nodesOf(last?.object);
  const meta: any = { geometries: {}, materials: {}, textures: {}, images: {}, shapes: {}, skeletons: {}, animations: {}, nodes: {} };
  const node = (o: THREE.Object3D): any => {
    const old = before.get(o.uuid);
    if (o instanceof THREE.Mesh) {
      const geo = o.geometry as THREE.BufferGeometry;
      if (!meta.geometries[geo.uuid]) meta.geometries[geo.uuid] = geo.toJSON();
      const shapes = (geo as any).parameters?.shapes;
      if (shapes) for (const s of [shapes].flat()) meta.shapes[s.uuid] ??= s.toJSON(meta);
      for (const m of [o.material].flat() as THREE.Material[]) meta.materials[m.uuid] ??= materialJson(m, meta);
    }
    const kids = o.children;
    if (old && unchanged(o, old)) {
      const children = kids.map(node);
      if (children.length === (old.children?.length ?? 0) && children.every((c, i) => c === old.children[i])) return old;
      const { children: _, ...rest } = old;
      return children.length ? { ...rest, children } : rest;
    }
    o.children = [];
    let data: any;
    try {
      data = (o as any).toJSON(meta).object;
    } finally {
      o.children = kids;
    }
    if (data.userData) data.userData = { ...data.userData };
    if (kids.length) {
      const { animations, ...rest } = data;
      data = { ...rest, children: kids.map(node), ...(animations ? { animations } : {}) };
    }
    return merge(data, old);
  };
  const object = node(root);
  const out: any = { metadata: { version: 4.7, type: "Object", generator: "Object3D.toJSON" } };
  for (const k of ["geometries", "materials", "textures", "images", "shapes", "skeletons", "animations", "nodes"]) {
    const old = last?.[k] as any[] | undefined;
    const byId = k === "geometries" || !old ? null : new Map(old.map((v) => [v.uuid, v]));
    const list = Object.values(meta[k]).map((v: any) => {
      if (v.metadata) delete v.metadata;
      const was = byId?.get(v.uuid);
      return was && (was === v || same(was, v)) ? was : v;
    });
    if (list.length) out[k] = old && list.length === old.length && list.every((v, i) => v === old[i]) ? old : list;
  }
  out.object = object;
  return out;
}

// Animação que não mudou devolve o mesmo JSON.
const clips = new WeakMap<THREE.AnimationClip, { key: unknown[]; json: any }>();
function clipJson(clip: THREE.AnimationClip): any {
  const key = [clip.name, clip.duration, clip.blendMode, JSON.stringify(clip.userData), ...clip.tracks.flatMap((t) => [t, t.name, t.times, t.values])];
  const hit = clips.get(clip);
  if (hit && hit.key.length === key.length && hit.key.every((k, i) => k === key[i])) return hit.json;
  const json = THREE.AnimationClip.toJSON(clip);
  clips.set(clip, { key, json });
  return json;
}

// A janela recebe as animações por aqui (toJSON da cena).
THREE.AnimationClip.prototype.toJSON = function (this: THREE.AnimationClip) {
  return clipJson(this);
};

const NODE = 2500;
const MATERIAL = 2000;
// Conta por alto, olhando só alguns itens de cada lista.
function bytesOf(v: any): number {
  if (typeof v === "string") return 16 + v.length;
  if (!v || typeof v !== "object") return 8;
  if (ArrayBuffer.isView(v)) return v.byteLength;
  if (!Array.isArray(v)) return Object.values(v).reduce<number>((n, x) => n + 16 + bytesOf(x), 40);
  if (typeof v[0] !== "object") return 16 + v.length * 8;
  const step = Math.max(1, Math.floor(v.length / 8));
  let sum = 0, seen = 0;
  for (let i = 0; i < v.length; i += step, seen++) sum += bytesOf(v[i]);
  return 16 + v.length * (8 + sum / Math.max(1, seen));
}
const weight = (o: any): number => NODE + bytesOf(o.userData);

export function takeShot(scene: THREE.Scene, animations: Iterable<THREE.AnimationClip>, last: Shot | null): Shot {
  scene.updateMatrixWorld();
  const before = nodesOf(last?.scene.object);
  const data = sceneJson(scene, last?.scene);
  const shot: Shot = { scene: data, animations: [...animations].map(clipJson), freed: 0 };
  if (last) {
    last.freed = 0;
    if (last.scene.geometries !== data.geometries) {
      const now = new Set(data.geometries);
      for (const g of last.scene.geometries ?? []) if (!now.has(g)) last.freed += geometryBytes(g);
    }
    if (last.scene.materials !== data.materials) {
      const now = new Set(data.materials);
      for (const m of last.scene.materials ?? []) if (!now.has(m)) last.freed += MATERIAL + bytesOf(m.userData);
    }
    const nodes = nodesOf(data.object);
    for (const [id, o] of before) if (nodes.get(id) !== o) last.freed += weight(o);
    const now = new Set(shot.animations);
    for (const c of last.animations) if (!now.has(c)) for (const t of c.tracks) last.freed += (t.times.length + t.values.length) * 8;
  }
  return shot;
}

const loader = new THREE.ObjectLoader();
const own = (data: any) => (data.userData ? { ...data, userData: { ...data.userData } } : data);

// Volta a cena pra uma foto. O que está igual agora fica como está; só o que mudou é refeito.
export function putBack(scene: THREE.Scene, animations: Map<string, THREE.AnimationClip>, shot: Shot, now: Shot) {
  const live = new Map<string, THREE.Object3D>();
  const looks = new Map<string, THREE.Material>();
  scene.traverse((o) => {
    live.set(o.uuid, o);
    if (o instanceof THREE.Mesh) for (const m of [o.material].flat() as THREE.Material[]) looks.set(m.uuid, m);
  });
  const geometries: Record<string, THREE.BufferGeometry> = {};
  const jsonNow = new Map((now.scene.geometries ?? []).map((g: any) => [g.uuid, g]));
  const moved = new Set<string>();
  for (const g of shot.scene.geometries ?? []) {
    geometries[g.uuid] = geometryFrom(g);
    if (jsonNow.get(g.uuid) !== g) moved.add(g.uuid);
  }
  const matNow = new Map((now.scene.materials ?? []).map((m: any) => [m.uuid, m]));
  const old = (shot.scene.materials ?? []).filter((m: any) => matNow.get(m.uuid) !== m);
  const materials = { ...Object.fromEntries(looks), ...(loader.parseMaterials(old.map(own), {}) as Record<string, THREE.Material>) };
  for (const m of old) moved.add(m.uuid);

  const nodes = nodesOf(now.scene.object);
  const build = (data: any): THREE.Object3D => {
    const kept = nodes.get(data.uuid) === data ? live.get(data.uuid) : undefined;
    if (kept) {
      kept.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const list = [o.material].flat() as THREE.Material[];
        if (list.some((m) => moved.has(m.uuid))) o.material = Array.isArray(o.material) ? list.map((m) => materials[m.uuid]) : materials[list[0].uuid];
        o.geometry = geometries[o.geometry.uuid];
      });
      return kept;
    }
    const { children, ...rest } = data;
    const o = (loader as any).parseObject(own(rest), geometries, materials, {}, {}) as THREE.Object3D;
    for (const c of children ?? []) o.add(build(c));
    return o;
  };
  const root = shot.scene.object;
  const children = (root.children ?? []).map(build);
  for (const c of [...scene.children]) c.removeFromParent();
  for (const c of children) scene.add(c);
  scene.userData = { ...root.userData };

  const known = new Map([...animations.values()].map((c) => [clips.get(c)?.json, c]));
  const next = shot.animations.map((json) => {
    const clip = known.get(json);
    if (clip) return clip;
    const made = THREE.AnimationClip.parse(json);
    clips.set(made, { key: [made.name, made.duration, made.blendMode, JSON.stringify(made.userData), ...made.tracks.flatMap((t) => [t, t.name, t.times, t.values])], json });
    return made;
  });
  animations.clear();
  for (const c of next) animations.set(c.name, c);
}
