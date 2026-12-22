// Mão, pé, cauda e cabeça que seguem um alvo: calcula a pose e grava os giros na animação.
import * as THREE from "three";
import { readRig, type Rig, type Side } from "./humanoid.js";
import { aim, lookAt, placeOf, solveChain, solveTwoBone } from "./ik.js";
import { animations, find, scene, skeletonFor, type Vec3 } from "./scene.js";
import { isDense, loops, metaOf, readKeys, sample, trackName, trackParts, writeKeys, type Curve, type Keys } from "./tracks.js";

export const limbNames = ["left_hand", "right_hand", "left_foot", "right_foot", "head", "body"] as const;
export type LimbName = (typeof limbNames)[number];
export interface Goal {
  limb?: LimbName;
  bone?: string;
  chain?: number;
  at: Vec3 | string;
  bend_to?: Vec3;
  turn?: Vec3;
  joint?: boolean;
  look?: boolean;
}

const deg = THREE.MathUtils.degToRad;
const FPS = 30;

// Só os ossos do personagem, na pose da animação naquele instante, sem copiar malha nenhuma.
export function posedBones(rootName: string, clip?: THREE.AnimationClip, time = 0): Map<string, THREE.Object3D> {
  const root = find(rootName);
  const made = new Map<string, THREE.Object3D>();
  const copy = (o: THREE.Object3D, up: THREE.Object3D | null) => {
    const c = new THREE.Object3D();
    c.name = o.name;
    c.position.copy(o.position);
    c.quaternion.copy(o.quaternion);
    c.scale.copy(o.scale);
    up?.add(c);
    if (o.name) made.set(o.name, c);
    return c;
  };
  const path: THREE.Object3D[] = [];
  for (let o: THREE.Object3D | null = root.parent; o; o = o.parent) path.unshift(o);
  let holder: THREE.Object3D | null = null;
  for (const o of path) holder = copy(o, holder);
  const walk = (o: THREE.Object3D, up: THREE.Object3D | null) => {
    const c = copy(o, up);
    for (const k of o.children) if (k instanceof THREE.Bone) walk(k, c);
    return c;
  };
  const own = walk(root, holder);
  for (const t of clip?.tracks ?? []) {
    const { node, prop } = trackParts(t.name);
    const o = made.get(node);
    if (!o || prop === "morphTargetInfluences") continue;
    (o[prop] as THREE.Vector3).fromArray(sample(t, time) as never);
  }
  let top = own;
  while (top.parent) top = top.parent;
  top.updateMatrixWorld(true);
  return made;
}

interface Limb {
  top: string;
  mid?: string;
  end: string;
  tip?: THREE.Vector3;
  fallback: THREE.Vector3;
  foot: boolean;
}

// O que cada membro usa: os três ossos, o ponto que encosta e pra onde o joelho ou o cotovelo dobra.
function limbOf(rig: Rig, front: THREE.Matrix4, name: LimbName): Limb | null {
  const side: Side = name.startsWith("left") ? "l" : "r";
  const foot = name.endsWith("foot");
  const l = rig[side];
  const [top, mid, end] = foot ? [l.thigh, l.shin, l.foot] : [l.upperArm, l.foreArm, l.hand];
  if (top === undefined || mid === undefined) return null;
  const last = end ?? mid;
  const pts = [last, ...(foot && l.toes !== undefined ? [l.toes] : [])].flatMap((i) => rig.skin[i]);
  const p = rig.at[last].clone();
  if (foot) p.y = rig.ground;
  else if (pts.length) new THREE.Box3().setFromPoints(pts).getCenter(p);
  const tip = p.applyMatrix4(front).applyMatrix4(rig.bones[last].matrixWorld.clone().invert());
  const out = side === "l" ? 1 : -1;
  const fallback = (foot ? new THREE.Vector3(out * 0.1, 0, 1) : new THREE.Vector3(out * 0.35, -0.35, -1)).transformDirection(front);
  return { top: rig.bones[top].name, mid: rig.bones[mid].name, end: rig.bones[last].name, tip, fallback, foot };
}

// Leva do espaço do personagem (frente +Z) pro mundo.
export function frontOf(rig: Rig): THREE.Matrix4 {
  return (rig.bones[rig.hips].parent as THREE.Object3D).matrixWorld.clone().multiply(rig.toLocal);
}

const turnOf = (o: THREE.Object3D) => o.getWorldQuaternion(new THREE.Quaternion());

export interface PoseResult {
  clip: THREE.AnimationClip;
  created: boolean;
  notes: string[];
  bones: string[];
}

export function poseIk(opts: { target?: string; animation: string; time: number; until?: number; blend: number; duration?: number; goals: Goal[] }): PoseResult {
  const first = opts.target ?? opts.goals.find((g) => g.bone)?.bone;
  if (!first) throw new Error("Diga o personagem em target (o grupo dele, uma peça ou um osso)");
  const root = skeletonFor(first).name;
  scene.updateMatrixWorld(true);
  const needsRig = opts.goals.some((g) => g.limb);
  const rig = needsRig ? readRig(root) : null;
  const front = rig ? frontOf(rig) : new THREE.Matrix4();
  const frontQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(front));
  const rest = posedBones(root);
  const restTurn = (name: string) => turnOf(rest.get(name)!);

  const until = opts.until ?? opts.time;
  if (until < opts.time) throw new Error("until precisa vir depois de time");
  const old = animations.get(opts.animation);
  const clip = old ? old.clone() : new THREE.AnimationClip(opts.animation, opts.duration ?? Math.max(1, until), []);
  if (!old) clip.userData = {};
  if (until > clip.duration) clip.duration = until;

  const notes = new Set<string>();
  const gaps = new Map<string, number>();
  const places = opts.goals.map((g) => {
    if (typeof g.at !== "string") return new THREE.Vector3(...g.at);
    const box = new THREE.Box3().setFromObject(find(g.at), true);
    return box.isEmpty() ? placeOf(find(g.at)) : box.getCenter(new THREE.Vector3());
  });
  const label = (g: Goal) => g.limb ?? g.bone!;
  const held = new Map<number, THREE.Quaternion>();
  // Corpo inteiro: só o quadril anda, e o lugar dele também vira quadro.
  const hips = opts.goals.some((g) => g.limb === "body") ? rig!.bones[rig!.hips].name : null;
  const bodyAt: THREE.Vector3[] = [];

  const solve = (time: number) => {
    const bones = posedBones(root, clip, time);
    const get = (n: string) => {
      const b = bones.get(n);
      if (!b) throw new Error(`O osso "${n}" não é do esqueleto "${root}"`);
      return b;
    };
    const used = new Set<string>();
    opts.goals.forEach((g, i) => {
      const goal = places[i];
      if (g.limb === "body") {
        const b = get(hips!);
        b.position.copy(b.parent ? b.parent.worldToLocal(goal.clone()) : goal);
        b.updateMatrixWorld(true);
        return;
      }
      if (g.limb === "head") {
        const head = rig!.head ?? rig!.neck;
        if (head === undefined) throw new Error("Não achei a cabeça deste esqueleto. Diga o osso com bone e look true.");
        const neck = rig!.head !== undefined ? rig!.neck : undefined;
        const chest = rig!.bones[rig!.spine.at(-1) ?? rig!.hips].name;
        const part = (k: number) => ({ bone: get(rig!.bones[k].name), rest: restTurn(rig!.bones[k].name) });
        const body = turnOf(get(chest)).multiply(restTurn(chest).invert());
        const over = lookAt(part(head), neck === undefined ? null : part(neck), body, frontQ, goal);
        if (over > 1) notes.add(`A cabeça virou até o limite do pescoço (faltaram ${Math.round(over)}°): vire o corpo pro alvo`);
        for (const k of [neck, head]) if (k !== undefined) used.add(rig!.bones[k].name);
        return;
      }
      if (g.look) {
        const b = get(g.bone!);
        aim(b, new THREE.Vector3(0, 0, 1).applyQuaternion(frontQ).applyQuaternion(restTurn(g.bone!).invert()), goal);
        used.add(g.bone!);
        return;
      }
      const limb = g.limb ? limbOf(rig!, front, g.limb) : null;
      if (g.limb && !limb) throw new Error(`Este esqueleto não tem ${g.limb.endsWith("foot") ? "coxa e canela" : "braço e antebraço"} do lado pedido (${g.limb}). Use bone com o nome do osso da ponta.`);
      const end = limb ? limb.end : g.bone!;
      // Corrente: do osso da ponta subindo pelos pais.
      const chain: THREE.Object3D[] = [get(end)];
      const top = limb ? limb.top : null;
      const size = limb ? Infinity : (g.chain ?? 3);
      while (chain.length < size && chain[0].name !== top && chain[0].name !== root) chain.unshift(chain[0].parent!);
      if (chain.length < 2) throw new Error(`"${end}" não tem osso acima pra dobrar`);
      const hint = g.bend_to ? new THREE.Vector3(...g.bend_to) : undefined;
      const tip = limb && !g.joint ? limb.tip : undefined;
      let turn: THREE.Quaternion | undefined;
      if (g.turn) {
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...(g.turn.map(deg) as Vec3), "YXZ"));
        turn = frontQ.clone().multiply(q).multiply(frontQ.clone().invert()).multiply(restTurn(end));
      } else if (limb?.foot) {
        // Pé preso no chão não gira enquanto a perna trabalha.
        turn = held.get(i) ?? turnOf(chain[chain.length - 1]);
        if (until > opts.time) held.set(i, turn);
      }
      let gap: number;
      if (limb ? limb.mid !== limb.end : chain.length === 3) {
        const mid = limb ? get(limb.mid!) : chain[1];
        // A dobra padrão acompanha o corpo: abaixado ou deitado, o joelho segue o quadril.
        const base = limb ? (limb.foot ? rig!.hips : (rig!.spine.at(-1) ?? rig!.hips)) : 0;
        const lean = limb ? turnOf(get(rig!.bones[base].name)).multiply(restTurn(rig!.bones[base].name).invert()) : new THREE.Quaternion();
        const fallback = limb ? limb.fallback.clone().applyQuaternion(lean) : new THREE.Vector3(0, 0, 1);
        gap = solveTwoBone(chain[0], mid, chain[chain.length - 1], goal, { hint, fallback, tip, turn });
        for (const b of [chain[0], mid, ...(turn ? [chain[chain.length - 1]] : [])]) used.add(b.name);
      } else {
        gap = solveChain(chain, goal, tip);
        for (const b of tip ? chain : chain.slice(0, -1)) used.add(b.name);
      }
      gaps.set(label(g), Math.max(gaps.get(label(g)) ?? 0, gap));
    });
    if (hips) bodyAt.push(get(hips).position.clone());
    return new Map([...used].map((n) => [n, bones.get(n)!.quaternion.clone()]));
  };

  const count = Math.max(1, Math.round((until - opts.time) * FPS));
  const times = until > opts.time ? Array.from({ length: count + 1 }, (_, i) => opts.time + ((until - opts.time) * i) / count) : [opts.time];
  const solved = times.map(solve);
  const names = [...new Set(solved.flatMap((m) => [...m.keys()]))];
  for (const n of names) layTurns(clip, n, find(n).quaternion, times, solved.map((m) => m.get(n)!), opts.blend);
  if (hips) {
    layMoves(clip, hips, find(hips).position, times, bodyAt, opts.blend);
    names.push(hips);
  }
  animations.set(clip.name, clip);
  for (const [who, gap] of gaps) if (gap > 0.005) notes.add(`${who} não alcança o alvo: faltaram ${(gap * 100).toFixed(1)} cm (esticou o que dava)`);
  return { clip, created: !old, notes: [...notes], bones: names };
}

// Põe os giros novos na trilha de um osso. Trilha com quadro a cada instante (animação pronta) ganha
// uma passagem suave antes e depois; trilha com poucos quadros só ganha o quadro novo.
export function layTurns(clip: THREE.AnimationClip, bone: string, rest: THREE.Quaternion, times: number[], turns: THREE.Quaternion[], blend: number) {
  const q = (v: number[]) => new THREE.Quaternion().fromArray(v);
  layKeys(clip, trackName(bone, "quaternion"), rest.toArray(), times, turns.map((t) => t.toArray()), blend, (from, to, w, old) => new THREE.Quaternion().slerp(q(to).multiply(q(from).invert()), w).multiply(q(old)).toArray());
}
export function layMoves(clip: THREE.AnimationClip, bone: string, rest: THREE.Vector3, times: number[], spots: THREE.Vector3[], blend: number) {
  layKeys(clip, trackName(bone, "position"), rest.toArray(), times, spots.map((t) => t.toArray()), blend, (from, to, w, old) => old.map((v, c) => v + (to[c] - from[c]) * w));
}

// mix: o valor antigo num instante perto, levado na mesma direção da mudança, com peso w.
function layKeys(clip: THREE.AnimationClip, name: string, rest: number[], times: number[], values: number[][], blend: number, mix: (from: number[], to: number[], w: number, old: number[]) => number[]) {
  const track = clip.tracks.find((t) => t.name === name);
  const old: Keys | null = track ? readKeys(clip, track) : null;
  const [t0, t1] = [times[0], times[times.length - 1]];
  const still = values.every((v) => v.every((n, c) => Math.abs(n - values[0][c]) < 1e-4));
  const ids = still && times.length > 1 ? [0, times.length - 1] : times.map((_, i) => i);
  const next: Keys = { times: [], values: [], curves: [] };
  const add = (t: number, v: number[], c: Curve) => (next.times.push(t), next.values.push(v), next.curves.push(c));
  const inside = (t: number) => t > t0 - 1e-3 && t < t1 + 1e-3;
  if (!old || !track) {
    if (t0 > 1e-3) add(0, rest, "smooth");
  } else if (isDense(old)) {
    const from = [sample(track, t0), sample(track, t1)];
    const to = [values[0], values[values.length - 1]];
    const around = loops(clip) ? [0, clip.duration, -clip.duration] : [0];
    const soft = (d: number) => (d >= blend ? 0 : d <= 0 ? 1 : 1 - (d / blend) ** 2 * (3 - (2 * d) / blend));
    old.times.forEach((t, i) => {
      if (inside(t)) return;
      let [w, side] = [0, 0];
      for (const s of around) {
        const before = t + s <= t0;
        const now = soft(before ? t0 - t - s : t + s - t1);
        if (now > w) [w, side] = [now, before ? 0 : 1];
      }
      add(t, mix(from[side], to[side], w, old.values[i]), old.curves[i]);
    });
  } else old.times.forEach((t, i) => !inside(t) && add(t, old.values[i], old.curves[i]));
  const before = old?.times.reduce((b, t, i) => (t <= t0 ? i : b), -1) ?? -1;
  const curve: Curve = old ? (old.curves[Math.max(0, before)] ?? "smooth") : "smooth";
  ids.forEach((i, k) => add(times[i], values[i], k < ids.length - 1 ? "linear" : curve));
  writeKeys(clip, name, next);
}

// Onde está cada mão, pé e a cabeça, e até onde alcançam. É o que a IA precisa antes de pedir um alvo.
export function describeRig(target: string, animation?: string, time = 0): string {
  const root = skeletonFor(target).name;
  const rig = readRig(root);
  const clip = animation ? animations.get(animation) : undefined;
  if (animation && !clip) throw new Error(`Não existe animação chamada "${animation}"`);
  const front = frontOf(rig);
  const bones = posedBones(root, clip, time);
  const at = (v: THREE.Vector3) => `[${v.toArray().map((n) => Number(n.toFixed(3))).join(", ")}]`;
  const lines = [`Esqueleto "${root}"${clip ? ` em "${clip.name}" ${time}s` : " em repouso"}. Frente: ${at(new THREE.Vector3(0, 0, 1).transformDirection(front))}. Posições no mundo:`];
  lines.push(`- body: osso ${rig.bones[rig.hips].name} em ${at(placeOf(bones.get(rig.bones[rig.hips].name)!))}`);
  for (const name of limbNames) {
    if (name === "body") continue;
    if (name === "head") {
      const h = rig.head ?? rig.neck;
      if (h !== undefined) lines.push(`- head: osso ${rig.bones[h].name} em ${at(placeOf(bones.get(rig.bones[h].name)!))}`);
      continue;
    }
    const l = limbOf(rig, front, name);
    if (!l) continue;
    const [a, b, c] = [bones.get(l.top)!, bones.get(l.mid!)!, bones.get(l.end)!];
    const tip = c.localToWorld(l.tip!.clone());
    lines.push(`- ${name}: ossos ${l.top} > ${l.mid} > ${l.end}, ${l.foot ? "sola" : "palma"} em ${at(tip)}, junta em ${at(placeOf(c))}, alcança ${(placeOf(a).distanceTo(placeOf(b)) + placeOf(b).distanceTo(tip)).toFixed(3)} m a partir de ${at(placeOf(a))}`);
  }
  const used = new Set([rig.hips, ...rig.spine, rig.neck, rig.head, ...Object.values(rig.l), ...Object.values(rig.r)]);
  const free = rig.bones.filter((_, i) => !used.has(i)).map((b) => b.name);
  if (free.length) lines.push(`Outros ossos (use bone e chain): ${free.join(", ")}`);
  return lines.join("\n");
}

export const isLooping = (clip: THREE.AnimationClip) => metaOf(clip).loop;
