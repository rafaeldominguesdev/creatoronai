// Descobre qual osso é o quadril, o joelho, o cotovelo... pelo nome (português ou inglês) e, sem nome, pela posição.
import * as THREE from "three";
import { compile, scene } from "./scene.js";

export type Side = "l" | "r";
export const limbRoles = ["clavicle", "upperArm", "foreArm", "hand", "thigh", "shin", "foot", "toes"] as const;
export type LimbRole = (typeof limbRoles)[number];
export type Limb = Partial<Record<LimbRole, number>>;

export interface Rig {
  root: THREE.Bone;
  bones: THREE.Bone[];
  parent: number[];
  // Tudo no espaço do personagem, com a frente em +Z: posição e giro de repouso.
  at: THREE.Vector3[];
  turn: THREE.Quaternion[];
  // Leva do espaço do personagem pro espaço do pai do osso, pra escrever a posição do quadril.
  toLocal: THREE.Matrix4;
  hips: number;
  spine: number[];
  neck?: number;
  head?: number;
  l: Limb;
  r: Limb;
  // Pontas da malha que segue cada osso, pra saber onde a pele encosta no chão.
  skin: THREE.Vector3[][];
  ground: number;
}

export const roleNames: Record<LimbRole, string> = {
  clavicle: "clavícula",
  upperArm: "braço",
  foreArm: "cotovelo (antebraço)",
  hand: "mão",
  thigh: "coxa",
  shin: "joelho (canela)",
  foot: "pé",
  toes: "ponta do pé",
};

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const words = (name: string) =>
  plain(name)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);

type Class = "hips" | "spine" | "neck" | "head" | "clavicle" | "shoulder" | "upperArm" | "arm" | "foreArm" | "hand" | "thigh" | "leg" | "shin" | "foot" | "toes" | "skip";
const patterns: [Class, RegExp][] = [
  ["skip", /twist|roll|finger|thumb|index|middle|pinky|ring\b|polegar|indicador|anelar|mindinho|\bik\b|pole|eye|olho|jaw|mandibula|hair|cabelo|weapon|arma\b/],
  ["toes", /\btoes?\b|toebase|\bball\b|\bdedos?\b|\bponta\b/],
  ["foot", /foot|feet|ankle|tornozelo|\bpes?\b/],
  ["shin", /shin|calf|lower ?leg|knee|joelho|canela|panturrilha|tibia/],
  ["thigh", /thigh|up ?leg|upper ?leg|coxa|femur/],
  ["leg", /\bleg\b|\bperna\b/],
  ["hand", /hand|wrist|\bmao\b|pulso|punho/],
  ["foreArm", /fore ?arm|lower ?arm|elbow|cotovelo|ante ?braco/],
  ["upperArm", /upper ?arm|biceps/],
  ["arm", /\barm\b|\bbraco\b/],
  ["clavicle", /clavic|clavicle|collar/],
  ["shoulder", /shoulder|ombro/],
  ["neck", /neck|pescoco/],
  ["head", /head|cabeca/],
  ["spine", /spine|chest|torso|coluna|peito|tronco|abdomen|barriga|waist/],
  ["hips", /\bhips?\b|pelvis|quadril|bacia|cintura/],
];

function classify(name: string): { cls: Class | null; side: Side | null } {
  const w = words(name);
  const text = w.join(" ");
  const cls = patterns.find(([, re]) => re.test(text))?.[0] ?? null;
  let side: Side | null = null;
  for (const t of w) {
    if (/^(l|left|esq|esquerd[oa]|e)$/.test(t)) side = "l";
    if (/^(r|right|dir|direit[oa]|d)$/.test(t)) side = "r";
  }
  return { cls, side };
}

const armish = new Set<Class | null>(["clavicle", "shoulder", "upperArm", "arm", "foreArm", "hand"]);
const legish = new Set<Class | null>(["thigh", "leg", "shin", "foot", "toes"]);

export function readRig(rootName: string): Rig {
  scene.updateMatrixWorld(true);
  const root = scene.getObjectByName(rootName) as THREE.Bone;
  const bones: THREE.Bone[] = [];
  root.traverse((b) => b instanceof THREE.Bone && bones.push(b));
  const parent = bones.map((b) => bones.indexOf(b.parent as THREE.Bone));
  const holder = (root.parent ?? scene).matrixWorld;
  const back = holder.clone().invert();
  const at = bones.map((b) => new THREE.Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(back));
  const turn = bones.map((b) => {
    const q = new THREE.Quaternion();
    back.clone().multiply(b.matrixWorld).decompose(new THREE.Vector3(), q, new THREE.Vector3());
    return q;
  });
  const skin = skinPoints(rootName, bones);
  const info = bones.map((b) => classify(b.name));
  const kids = bones.map((_, i) => parent.flatMap((p, j) => (p === i ? [j] : [])));
  // "quadril_e" sozinho é a coxa; com uma coxa dentro, é só um pedaço do quadril.
  info.forEach((c, i) => {
    if (c.cls === "hips" && c.side) c.cls = kids[i].some((k) => legish.has(info[k].cls) && info[k].cls !== "shin") ? null : "thigh";
  });
  const under = (i: number): number[] => [i, ...kids[i].flatMap(under)];
  const lowest = (i: number) => Math.min(...under(i).flatMap((j) => [at[j].y, ...skin[j].map((v) => v.y)]));
  const tall = Math.max(1e-6, Math.max(...at.map((p) => p.y)) - Math.min(...at.map((p, i) => Math.min(p.y, lowest(i)))));

  // Quadril: pelo nome; senão, o primeiro osso que se divide em três ou mais, ou em dois.
  let hips = info.findIndex((c) => c.cls === "hips" && !c.side);
  if (hips < 0) hips = bones.findIndex((_, i) => kids[i].length >= 3);
  if (hips < 0) hips = bones.findIndex((_, i) => kids[i].length >= 2);
  if (hips < 0) hips = 0;

  // Começo de cada perna e de cada braço: o osso mais alto da cadeia com nome de perna ou de braço.
  const tops = (want: Set<Class | null>) => bones.flatMap((_, i) => (want.has(info[i].cls) && !(parent[i] >= 0 && want.has(info[parent[i]].cls)) && under(hips).includes(i) && i !== hips ? [i] : []));
  let legs = tops(legish);
  if (legs.length < 2) legs = kids[hips].filter((i) => !armish.has(info[i].cls) && info[i].cls !== "spine" && Math.abs(at[i].x - at[hips].x) > tall * 0.015 && lowest(i) < at[hips].y - tall * 0.15);
  const inLeg = new Set(legs.flatMap(under));
  let arms = tops(armish).filter((i) => !inLeg.has(i));
  if (arms.length < 2) {
    const side = (i: number) => parent[i] >= 0 && Math.abs(at[i].x - at[hips].x) > tall * 0.04 && Math.abs(at[parent[i]].x - at[hips].x) < tall * 0.03;
    arms = under(hips).filter((i) => i !== hips && !inLeg.has(i) && info[i].cls !== "head" && info[i].cls !== "neck" && at[i].y > at[hips].y + tall * 0.1 && side(i));
  }

  // Lado pelo nome; se os dois tiverem o mesmo lado ou nenhum, pela posição (esquerda do personagem em +X).
  const pick = (list: number[]): [number | undefined, number | undefined] => {
    const named = { l: list.find((i) => info[i].side === "l"), r: list.find((i) => info[i].side === "r") };
    if (named.l !== undefined && named.r !== undefined) return [named.l, named.r];
    const sorted = [...list].sort((a, b) => at[b].x - at[a].x);
    if (sorted.length >= 2) return [sorted[0], sorted.at(-1)];
    if (!sorted.length) return [undefined, undefined];
    return (info[sorted[0]].side ?? (at[sorted[0]].x >= at[hips].x ? "l" : "r")) === "l" ? [sorted[0], undefined] : [undefined, sorted[0]];
  };
  const [legL, legR] = pick(legs);
  const [armL, armR] = pick(arms);

  const chain = (start: number | undefined, order: LimbRole[], kind: Set<Class | null>): number[] => {
    const list: number[] = [];
    for (let i = start; i !== undefined && list.length < order.length + 3; ) {
      list.push(i);
      // Osso de torção no meio do caminho não conta como junta.
      const past = (k: number): number[] => (info[k].cls === "skip" ? kids[k].flatMap(past) : [k]);
      const next: number[] = kids[i].flatMap(past);
      i = next.find((k) => kind.has(info[k].cls)) ?? next.sort((a, b) => under(b).length - under(a).length || at[a].y - at[b].y)[0];
    }
    return list;
  };
  const place = (list: number[], order: LimbRole[], as: Partial<Record<Class, LimbRole>>): Limb => {
    const limb: Limb = {};
    let step = 0;
    for (const i of list) {
      const known = as[info[i].cls ?? "skip"];
      const role = known && order.indexOf(known) >= step ? known : order[step];
      if (!role) break;
      limb[role] = i;
      step = order.indexOf(role) + 1;
    }
    return limb;
  };
  const leg = (start?: number): Limb => {
    const list = chain(start, ["thigh", "shin", "foot", "toes"], legish);
    const limb = place(list.slice(1), ["shin", "foot", "toes"], { shin: "shin", leg: "shin", foot: "foot", toes: "toes" });
    return list.length ? { thigh: list[0], ...limb } : {};
  };
  const arm = (start?: number): Limb => {
    const list = chain(start, ["clavicle", "upperArm", "foreArm", "hand"], armish);
    if (!list.length) return {};
    const [a, b] = [info[list[0]].cls, list[1] === undefined ? null : info[list[1]].cls];
    const clav = list.length > 1 && (a === "clavicle" || (a === "shoulder" && (b === "arm" || b === "upperArm" || b === "shoulder")) || (a === null && list.length >= 4));
    const upper = clav ? 1 : 0;
    return {
      ...(clav ? { clavicle: list[0] } : {}),
      upperArm: list[upper],
      ...place(list.slice(upper + 1), ["foreArm", "hand"], { foreArm: "foreArm", arm: "foreArm", hand: "hand" }),
    };
  };
  const l = { ...arm(armL), ...leg(legL) };
  const r = { ...arm(armR), ...leg(legR) };

  // Tronco: do quadril até de onde saem os braços; o que sobe dali é pescoço e cabeça.
  const armTop = armL ?? armR;
  const spine: number[] = [];
  for (let i = armTop !== undefined ? parent[armTop] : -1; i >= 0 && i !== hips; i = parent[i]) spine.unshift(i);
  const used = new Set([...arms, ...legs].flatMap(under));
  if (!spine.length) {
    for (let i = hips; ; ) {
      const up = kids[i].filter((k) => !used.has(k) && info[k].cls === "spine")[0];
      if (up === undefined) break;
      spine.push(up);
      i = up;
    }
  }
  const above = under(spine.at(-1) ?? hips).filter((i) => i !== (spine.at(-1) ?? hips) && !used.has(i) && !spine.includes(i));
  let neck = above.find((i) => info[i].cls === "neck");
  let head = above.find((i) => info[i].cls === "head");
  const free = above.filter((i) => info[i].cls === null && at[i].y > at[spine.at(-1) ?? hips].y);
  if (neck === undefined && head === undefined) [neck, head] = free.length > 1 ? [free[0], free[1]] : [undefined, free[0]];
  else if (head === undefined) head = kids[neck!].find((i) => info[i].cls === null);

  // Personagem virado pra outro lado: o lado esquerdo pelo nome diz onde é a frente.
  const pair = [
    [l.thigh, r.thigh],
    [l.upperArm, r.upperArm],
  ].find(([a, b]) => a !== undefined && b !== undefined);
  const across = pair ? at[pair[0]!].clone().sub(at[pair[1]!]).setY(0) : new THREE.Vector3(1, 0, 0);
  const yaw = across.length() > 1e-6 ? Math.atan2(-across.z, across.x) : 0;
  const face = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  const undo = face.clone().invert();
  for (const p of at) p.applyQuaternion(undo);
  for (const q of turn) q.premultiply(undo);
  for (const list of skin) for (const v of list) v.applyQuaternion(undo);

  const feet = [l, r].flatMap((s) => [s.thigh].filter((i) => i !== undefined).flatMap((i) => under(i!)));
  const touch = feet.flatMap((i) => skin[i].map((v) => v.y));
  const ground = touch.length ? Math.min(...touch) : Math.min(...at.map((p) => p.y)) - tall * 0.04;
  const above2 = hips === 0 ? holder : (bones[hips].parent as THREE.Object3D).matrixWorld;
  const toLocal = above2.clone().invert().multiply(holder).multiply(new THREE.Matrix4().makeRotationFromQuaternion(face));
  return { root, bones, parent, at, turn, toLocal, hips, spine, neck, head, l, r, skin, ground };
}

// Pra cada osso, os pontos mais afastados da pele que o segue, em 26 direções.
function skinPoints(rootName: string, bones: THREE.Bone[]): THREE.Vector3[][] {
  const out = compile();
  const names = bones.map((b) => b.name);
  const dirs: THREE.Vector3[] = [];
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) dirs.push(new THREE.Vector3(x, y, z).normalize());
  const far = bones.map(() => dirs.map(() => ({ d: -Infinity, v: new THREE.Vector3() })));
  const v = new THREE.Vector3();
  out.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh) || !o.skeleton.bones.some((b) => b.name === rootName)) return;
    const ids = o.skeleton.bones.map((b) => names.indexOf(b.name));
    const { position, skinIndex, skinWeight } = o.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      let k = 0;
      for (let c = 1; c < 4; c++) if (skinWeight.getComponent(i, c) > skinWeight.getComponent(i, k)) k = c;
      const b = ids[skinIndex.getComponent(i, k)];
      if (b < 0) continue;
      v.fromBufferAttribute(position as THREE.BufferAttribute, i);
      dirs.forEach((dir, j) => {
        const d = v.dot(dir);
        if (d > far[b][j].d) {
          far[b][j].d = d;
          far[b][j].v.copy(v);
        }
      });
    }
  });
  return far.map((list) => list.filter((e) => e.d > -Infinity).map((e) => e.v));
}
