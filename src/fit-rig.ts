// Personagem pra conferir encaixe: a pele que dobra vira pedaços fechados, um por osso (mão, coxa, tronco),
// e tudo que segue osso anda com a pose da animação.
import * as THREE from "three";
import { Body, weld, type V3 } from "./fit.js";
import { scene, softWeights } from "./scene.js";
import { sample, trackParts } from "./tracks.js";
import { ownWeights } from "./weights.js";

export interface Region {
  bone: THREE.Bone;
  body: Body;
  // Pedaços costurados neste: na emenda sempre se tocam.
  sewn: Set<THREE.Bone>;
  // Pose nova: recalcula os pontos no lugar.
  pose(bones: Map<THREE.Object3D, THREE.Matrix4>): void;
}

// Onde cada objeto da cena fica no mundo, com a animação naquele instante.
export function posedMatrices(clip: THREE.AnimationClip, time: number): Map<THREE.Object3D, THREE.Matrix4> {
  const change = new Map<string, Partial<Record<"position" | "quaternion" | "scale", number[]>>>();
  for (const t of clip.tracks) {
    const { node, prop } = trackParts(t.name);
    if (prop === "morphTargetInfluences") continue;
    change.set(node, { ...change.get(node), [prop]: sample(t, time) });
  }
  const out = new Map<THREE.Object3D, THREE.Matrix4>();
  const walk = (o: THREE.Object3D, up: THREE.Matrix4, moved: boolean) => {
    const c = change.get(o.name);
    let m = o.matrixWorld;
    if (c || moved) {
      const p = c?.position ? new THREE.Vector3().fromArray(c.position) : o.position;
      const q = c?.quaternion ? new THREE.Quaternion().fromArray(c.quaternion).normalize() : o.quaternion;
      const s = c?.scale ? new THREE.Vector3().fromArray(c.scale) : o.scale;
      m = new THREE.Matrix4().compose(p, q, s).premultiply(up);
      out.set(o, m);
    }
    for (const k of o.children) walk(k, m, moved || Boolean(c));
  };
  for (const o of scene.children) walk(o, scene.matrixWorld, false);
  return out;
}

export const rootBone = (b: THREE.Object3D) => {
  while (b.parent instanceof THREE.Bone) b = b.parent;
  return b as THREE.Bone;
};

// points: a posição de cada vértice no mundo, já com expressões.
export function skinRegions(meshes: THREE.Mesh[], points: Map<THREE.Mesh, Float32Array>): Region[] {
  const soft = softWeights(scene, meshes);
  const groups = new Map<THREE.Bone, THREE.Mesh[]>();
  for (const m of meshes) {
    const b = scene.getObjectByName(m.userData.skin.root);
    if (!(b instanceof THREE.Bone)) continue;
    const root = rootBone(b);
    groups.set(root, [...(groups.get(root) ?? []), m]);
  }
  return [...groups].flatMap(([root, list]) => split(root, list, points, soft));
}

function split(root: THREE.Bone, meshes: THREE.Mesh[], points: Map<THREE.Mesh, Float32Array>, soft: ReturnType<typeof softWeights>): Region[] {
  const bones: THREE.Bone[] = [];
  root.traverse((b) => b instanceof THREE.Bone && bones.push(b));
  const at = new Map(bones.map((b, i) => [b as THREE.Object3D, i]));
  const up = bones.map((b) => at.get(b.parent!) ?? -1);
  const total = meshes.reduce((n, m) => n + points.get(m)!.length / 3, 0);
  const pos = new Float32Array(total * 3);
  const si = new Uint16Array(total * 4);
  const sw = new Float32Array(total * 4);
  const index: number[] = [];
  let used = 0;
  for (const m of meshes) {
    const p = points.get(m)!;
    const w = ownWeights(m, m, bones) ?? soft.get(m);
    const n = p.length / 3;
    pos.set(p, used * 3);
    if (w) {
      si.set(w.index, used * 4);
      sw.set(w.weight, used * 4);
    } else for (let i = 0; i < n; i++) sw[(used + i) * 4] = 1;
    const ix = m.geometry.index;
    const corners = ix ? ix.count : n;
    const back = m.matrixWorld.determinant() < 0;
    for (let i = 0; i < corners; i++) {
      const k = back && i % 3 ? i + (i % 3 === 1 ? 1 : -1) : i;
      index.push(used + (ix ? ix.getX(k) : k));
    }
    used += n;
  }
  // Um dono por vértice: o osso que mais puxa.
  const boss = new Uint16Array(total);
  for (let i = 0; i < total; i++) {
    let c = 0;
    for (let k = 1; k < 4; k++) if (sw[i * 4 + k] > sw[i * 4 + c]) c = k;
    boss[i] = si[i * 4 + c];
  }
  // Osso miúdo (dedo, clavícula, ponta do pé) conta junto com o de cima.
  const box = bones.map(() => new THREE.Box3());
  const v = new THREE.Vector3();
  for (let i = 0; i < total; i++) box[boss[i]].expandByPoint(v.fromArray(pos, i * 3));
  const whole = box.reduce((a, b) => a.union(b), new THREE.Box3()).getSize(new THREE.Vector3()).length();
  const to = bones.map((_, i) => i);
  for (let i = bones.length - 1; i > 0; i--)
    if (up[i] >= 0 && (box[i].isEmpty() || box[i].getSize(v).length() < whole * 0.075)) {
      box[up[i]].union(box[i]);
      to[i] = up[i];
    }
  const end = (i: number): number => (to[i] === i ? i : end(to[i]));

  const cuts = new Map<number, number[]>();
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [end(boss[index[t]]), end(boss[index[t + 1]]), end(boss[index[t + 2]])];
    const own = b === c ? b : a;
    let list = cuts.get(own);
    if (!list) cuts.set(own, (list = []));
    list.push(index[t], index[t + 1], index[t + 2]);
  }
  const rest = bones.map((b) => b.matrixWorld.clone().invert());
  const seams = new Map<string, Region[]>();
  return [...cuts].flatMap(([own, tris]) => {
    const made = closeUp(pos, tris);
    if (!made) return [];
    const { body, from, caps } = made;
    const pose = (posed: Map<THREE.Object3D, THREE.Matrix4>) => {
      const m = bones.map((b, i) => new THREE.Matrix4().multiplyMatrices(posed.get(b) ?? b.matrixWorld, rest[i]).elements);
      for (let i = 0; i < from.length; i++) {
        const s = from[i];
        const [x, y, z] = [pos[s * 3], pos[s * 3 + 1], pos[s * 3 + 2]];
        let [ox, oy, oz] = [0, 0, 0];
        for (let k = 0; k < 4; k++) {
          const w = sw[s * 4 + k];
          if (!w) continue;
          const e = m[si[s * 4 + k]];
          ox += w * (e[0] * x + e[4] * y + e[8] * z + e[12]);
          oy += w * (e[1] * x + e[5] * y + e[9] * z + e[13]);
          oz += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
        }
        body.pos[i * 3] = ox;
        body.pos[i * 3 + 1] = oy;
        body.pos[i * 3 + 2] = oz;
      }
      placeCaps(body.pos, from.length, caps);
      body.moved();
    };
    const region: Region = { bone: bones[own], body, pose, sewn: new Set() };
    for (let i = 0; i < from.length; i++) {
      const k = `${Math.round(body.pos[i * 3] * 1e5)},${Math.round(body.pos[i * 3 + 1] * 1e5)},${Math.round(body.pos[i * 3 + 2] * 1e5)}`;
      const there = seams.get(k);
      if (!there) seams.set(k, [region]);
      else {
        for (const r of there) {
          r.sewn.add(region.bone);
          region.sewn.add(r.bone);
        }
        there.push(region);
      }
    }
    return [region];
  });
}

function placeCaps(pos: Float32Array, first: number, caps: number[][]) {
  caps.forEach((ring, k) => {
    const c: V3 = [0, 0, 0];
    for (const i of ring) for (let a = 0; a < 3; a++) c[a] += pos[i * 3 + a] / ring.length;
    pos.set(c, (first + k) * 3);
  });
}

// Tampa os buracos do corte (pulso, cotovelo) com um leque até o meio de cada borda: aí dá pra saber o que é dentro.
function closeUp(all: Float32Array, tris: number[]): { body: Body; from: Uint32Array; caps: number[][] } | null {
  const ids = [...new Set(tris)];
  const pos = new Float32Array(ids.length * 3);
  ids.forEach((v, i) => pos.set([all[v * 3], all[v * 3 + 1], all[v * 3 + 2]], i * 3));
  const local = new Map(ids.map((v, i) => [v, i]));
  const w = weld(pos, tris.map((v) => local.get(v)!));
  if (w.tris.length < 12) return null;
  const n = w.pos.length / 3;
  // De qual vértice da pele sai cada ponto juntado.
  const spot = new Map<string, number>();
  ids.forEach((v, i) => spot.set(`${Math.fround(pos[i * 3])},${Math.fround(pos[i * 3 + 1])},${Math.fround(pos[i * 3 + 2])}`, v));
  const from = Uint32Array.from({ length: n }, (_, i) => spot.get(`${w.pos[i * 3]},${w.pos[i * 3 + 1]},${w.pos[i * 3 + 2]}`)!);
  const edges = new Map<number, number>();
  for (let t = 0; t < w.tris.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const [a, b] = [w.tris[t + e], w.tris[t + ((e + 1) % 3)]];
      const back = edges.get(b * n + a);
      if (back) back > 1 ? edges.set(b * n + a, back - 1) : edges.delete(b * n + a);
      else edges.set(a * n + b, (edges.get(a * n + b) ?? 0) + 1);
    }
  const group = new Int32Array(n).fill(-1);
  const top = (i: number): number => (group[i] < 0 || group[i] === i ? i : (group[i] = top(group[i])));
  for (const k of edges.keys()) {
    const [a, b] = [top(Math.floor(k / n)), top(k % n)];
    group[a] = group[b] = Math.min(a, b);
  }
  const rings = new Map<number, Set<number>>();
  for (const k of edges.keys())
    for (const v of [Math.floor(k / n), k % n]) {
      const r = top(v);
      if (!rings.has(r)) rings.set(r, new Set());
      rings.get(r)!.add(v);
    }
  const order = [...rings.keys()];
  const caps = order.map((r) => [...rings.get(r)!]);
  const extra: number[] = [];
  for (const [k, times] of edges) {
    const [a, b] = [Math.floor(k / n), k % n];
    for (let i = 0; i < times; i++) extra.push(b, a, n + order.indexOf(top(a)));
  }
  const full = new Float32Array((n + caps.length) * 3);
  full.set(w.pos);
  placeCaps(full, n, caps);
  return { body: new Body(full, Uint32Array.from([...w.tris, ...extra]), true), from, caps };
}
