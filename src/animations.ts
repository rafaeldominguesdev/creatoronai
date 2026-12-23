// Animações prontas pra qualquer esqueleto humanoide. Tudo é desenhado no espaço do personagem
// (frente +Z), com os pés guiados por alvos no chão, e só no fim vira giro de cada osso.
import * as THREE from "three";
import { readRig, roleNames, type LimbRole, type Rig, type Side } from "./humanoid.js";
import { addBlink } from "./faces.js";
import { metaOf } from "./tracks.js";
import { animations, scene } from "./scene.js";

export const readyKinds = ["idle", "walk", "run", "jump", "attack", "hurt", "fall", "wave", "crouch", "roll", "swim", "sit", "aim", "block"] as const;
export type ReadyKind = (typeof readyKinds)[number];
export const readyLabels: Record<ReadyKind, string> = {
  idle: "Parado respirando",
  walk: "Andar",
  run: "Correr",
  jump: "Pular",
  attack: "Atacar",
  hurt: "Tomar dano",
  fall: "Cair",
  wave: "Acenar",
  crouch: "Agachado",
  roll: "Rolar",
  swim: "Nadar",
  sit: "Sentado",
  aim: "Mirar",
  block: "Defender",
};
const loops = new Set<ReadyKind>(["idle", "walk", "run", "crouch", "swim", "sit", "aim", "block"]);

type V3 = [number, number, number];
// Braço: direção de cima e de baixo no espaço do peito, com X positivo pra fora do corpo.
interface ArmPose {
  up: V3;
  fore: V3;
}
// Pé: lugar do tornozelo em relação ao repouso (em pernas), e a ponta pra baixo (graus positivos).
interface FootPose {
  z: number;
  lift: number;
  pitch: number;
  out?: number;
  // 1 = solto no ar: o lugar é o do tornozelo, sem apoiar no calcanhar nem na ponta.
  loose?: number;
}
interface Pose {
  // Folga do chão, em comprimentos de perna: os pontos da pele são só uma amostra.
  pad?: number;
  // Quadril em relação ao repouso, em comprimentos de perna; giros em graus.
  hips: V3;
  hipsTurn: V3;
  chest: V3;
  head: V3;
  arms: Record<Side, ArmPose>;
  feet: Record<Side, FootPose>;
}

const deg = THREE.MathUtils.degToRad;
const TAU = Math.PI * 2;
const sides: Side[] = ["l", "r"];
const sign = (s: Side) => (s === "l" ? 1 : -1);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const euler = (v: V3) => new THREE.Quaternion().setFromEuler(new THREE.Euler(deg(v[0]), deg(v[1]), deg(v[2]), "YXZ"));

// Curva suave que passa pelos pontos sem passar do ponto (cúbica monótona).
function curve(keys: [number, number][]): (t: number) => number {
  const n = keys.length;
  const d = keys.slice(1).map(([t, v], i) => (v - keys[i][1]) / (t - keys[i][0]));
  const m = keys.map((_, i) => (i === 0 || i === n - 1 || d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
  return (t) => {
    if (t <= keys[0][0]) return keys[0][1];
    if (t >= keys[n - 1][0]) return keys[n - 1][1];
    const i = keys.findIndex(([k]) => k > t) - 1;
    const h = keys[i + 1][0] - keys[i][0];
    const u = (t - keys[i][0]) / h;
    const [a, b] = [keys[i][1], keys[i + 1][1]];
    return a * (1 + 2 * u) * (1 - u) ** 2 + m[i] * h * u * (1 - u) ** 2 + b * u * u * (3 - 2 * u) + m[i + 1] * h * u * u * (u - 1);
  };
}
const curve3 = (keys: [number, V3][]) => {
  const c = [0, 1, 2].map((k) => curve(keys.map(([t, v]) => [t, v[k]])));
  return (t: number) => c.map((f) => f(t)) as V3;
};

// Braço pendurado: swing leva pra frente, out abre pro lado, bend dobra o cotovelo pra frente (graus).
function hang(swing: number, out: number, bend: number, inward = 0): ArmPose {
  const v = new THREE.Vector3(Math.sin(deg(out)), -Math.cos(deg(out)), 0);
  const x = new THREE.Vector3(1, 0, 0);
  const up = v.clone().applyAxisAngle(x, -deg(swing));
  const fore = v.clone().applyAxisAngle(x, -deg(swing + bend)).add(new THREE.Vector3(-inward, 0, 0)).normalize();
  return { up: up.toArray() as V3, fore: fore.toArray() as V3 };
}

function neutral(breath = 0, k = 1): Pose {
  const arm = hang(3, 13 + breath * 1.2 * k, 16 + breath * 2 * k);
  return {
    hips: [0, -0.006 - breath * 0.003 * k, 0],
    hipsTurn: [0, 0, 0],
    chest: [-breath * 1.6 * k, 0, 0],
    head: [breath * 1 * k, 0, 0],
    arms: { l: arm, r: arm },
    feet: { l: { z: 0, lift: 0, pitch: 0 }, r: { z: 0, lift: 0, pitch: 0 } },
  };
}

// Pé preso ao corpo quando ele rola ou deita: lugar em relação ao quadril, girado junto com ele.
function footWith(turn: number, height: number, down: number, front: number, pitch: number): FootPose {
  const [c, s] = [Math.cos(deg(turn)), Math.sin(deg(turn))];
  return { z: -down * s + front * c, lift: Math.max(0, height - down * c - front * s - 0.09), pitch: pitch > 180 ? pitch - 360 : pitch, loose: 1 };
}

interface Gait {
  stride: number;
  stance: number;
  strike: number;
  toeOff: number;
  lift: number;
}
// Um pé no ciclo: no chão ele anda pra trás em velocidade constante (a do personagem), por isso não patina.
function gaitFoot(p: number, g: Gait): FootPose {
  p = ((p % 1) + 1) % 1;
  const reach = g.stride * g.stance;
  if (p < g.stance) {
    const s = p / g.stance;
    const pitch = s < 0.18 ? mix(g.strike, 0, s / 0.18) : s > 0.55 ? g.toeOff * ((s - 0.55) / 0.45) ** 1.6 : 0;
    return { z: reach * (0.5 - s), lift: 0, pitch };
  }
  const u = (p - g.stance) / (1 - g.stance);
  const slope = -g.stride * (1 - g.stance);
  const h = (a: number, b: number, ma: number, mb: number) => a * (1 + 2 * u) * (1 - u) ** 2 + ma * u * (1 - u) ** 2 + b * u * u * (3 - 2 * u) + mb * u * u * (u - 1);
  const pitch = curve([[0, g.toeOff], [0.18, g.toeOff * 1.15], [0.75, g.strike * 1.1], [1, g.strike]])(u);
  return { z: h(-reach / 2, reach / 2, slope, slope), lift: g.lift * Math.sin(Math.PI * u ** 0.8) ** 2, pitch };
}

interface Plan {
  time: number;
  pose(t: number): Pose;
  gait?: Gait;
  needs: LimbRole[];
  likes: LimbRole[];
  // Corpo inteiro pode encostar no chão (cair): levanta o quadril até nada afundar.
  ground?: boolean;
  // Rolando, os pés sobem junto com o quadril.
  whole?: boolean;
}

function plan(kind: ReadyKind, k: number, kneeless: boolean): Plan {
  const legs: LimbRole[] = ["shin", "foot"];
  const arms: LimbRole[] = ["upperArm", "foreArm"];
  const swing = (p: number, amp: number) => Math.cos(TAU * p) * amp;
  switch (kind) {
    case "idle":
      return {
        time: 3,
        needs: [],
        likes: [...arms, ...legs],
        pose: (t) => {
          const p = neutral(Math.sin(TAU * t), k);
          p.hips[0] = Math.sin(TAU * t) * 0.006 * k;
          p.head[1] = Math.sin(TAU * t + 1) * 2 * k;
          return p;
        },
      };
    case "walk": {
      const g: Gait = { stride: 1.22 * k ** 0.6, stance: 0.6, strike: -20 * k ** 0.5, toeOff: 38 * k ** 0.5, lift: 0.055 * k };
      if (kneeless) Object.assign(g, { stride: 0.95 * k ** 0.6, stance: 0.5, strike: 0, toeOff: 0, lift: 0 });
      return {
        time: 1.05,
        gait: g,
        needs: ["thigh"],
        likes: [...legs, ...arms],
        pose: (t) => ({
          hips: [Math.sin(TAU * (t - 0.05)) * 0.02 * k, -0.014 * k * Math.cos(2 * TAU * (t - 0.04)), 0],
          hipsTurn: [3 * k, -swing(t, 5) * k, -Math.sin(TAU * (t - 0.02)) * 2.5 * k],
          chest: [1 * k, swing(t, 8) * k, Math.sin(TAU * (t - 0.02)) * 2.5 * k],
          head: [-3 * k, 0, 0],
          arms: { l: hang(-swing(t - 0.02, 24) * k + 2, 11, 24 - swing(t - 0.06, 12) * k, 0.06), r: hang(swing(t - 0.02, 24) * k + 2, 11, 24 + swing(t - 0.06, 12) * k, 0.06) },
          feet: { l: gaitFoot(t, g), r: gaitFoot(t + 0.5, g) },
        }),
      };
    }
    case "run": {
      const g: Gait = { stride: 2.1 * k ** 0.6, stance: 0.32, strike: -6, toeOff: 48 * k ** 0.4, lift: 0.34 * k ** 0.6 };
      if (kneeless) Object.assign(g, { stride: 1.3 * k ** 0.6, stance: 0.5, strike: 0, toeOff: 0, lift: 0 });
      return {
        time: 0.68,
        gait: g,
        needs: ["thigh"],
        likes: [...legs, ...arms],
        pose: (t) => {
          const mid = g.stance / 2;
          return {
            hips: [Math.sin(TAU * (t - mid + 0.25)) * 0.012 * k, -0.04 * k * Math.cos(2 * TAU * (t - mid)), 0],
            hipsTurn: [9 * k, -swing(t + 0.04, 9) * k, -Math.sin(TAU * (t - mid + 0.25)) * 3 * k],
            chest: [7 * k, swing(t + 0.04, 17) * k, Math.sin(TAU * (t - mid + 0.25)) * 3 * k],
            head: [-13 * k, 0, 0],
            arms: { l: hang(-swing(t + 0.02, 44) * k - 6, 14, 88 - swing(t, 16) * k, 0.28), r: hang(swing(t + 0.02, 44) * k - 6, 14, 88 + swing(t, 16) * k, 0.28) },
            feet: { l: gaitFoot(t, g), r: gaitFoot(t + 0.5, g) },
          };
        },
      };
    }
    case "jump": {
      const high = 0.55 * k;
      const [off, land] = [0.36, 0.74];
      const crouch = curve([[0, -0.012], [0.22, -0.24 * k], [off, 0.03], [0.55, 0.0], [land, -0.01], [0.84, -0.2 * k], [1, -0.012]]);
      const lean = curve([[0, 0], [0.22, 22 * k], [off, 2], [0.55, 4], [land, 6], [0.84, 18 * k], [1, 0]]);
      const swingArm = curve([[0, 3], [0.2, -48 * k], [0.4, 118 * Math.min(1.15, k)], [0.56, 95 * Math.min(1.15, k)], [land, 40], [0.86, -12], [1, 3]]);
      const out = curve([[0, 13], [0.22, 18], [0.56, 32], [land, 40], [1, 13]]);
      const bend = curve([[0, 16], [0.22, 24], [0.42, 22], [land, 34], [0.86, 40], [1, 16]]);
      const toe = curve([[0, 0], [0.26, 0], [off, 42], [0.5, 34], [land - 0.02, 14], [land + 0.03, 0], [1, 0]]);
      return {
        time: 1.15,
        needs: ["thigh"],
        likes: [...legs, ...arms],
        pose: (t) => {
          const u = Math.min(1, Math.max(0, (t - off) / (land - off)));
          const air = 4 * u * (1 - u);
          const foot = (tuck: number, z: number): FootPose => ({ z: z * air, lift: high * air + tuck * k * air, pitch: toe(t) });
          const arm = hang(swingArm(t), out(t), bend(t));
          return {
            hips: [0, crouch(t) + high * air, -0.06 * Math.max(0, lean(t) / 22)],
            hipsTurn: [lean(t) * 0.7, 0, 0],
            chest: [lean(t) * 0.7, 0, 0],
            head: [-lean(t), 0, 0],
            arms: { l: arm, r: arm },
            feet: { l: foot(0.16, 0.12), r: foot(0.09, -0.08) },
          };
        },
      };
    }
    case "attack": {
      const n = neutral();
      const up = curve3([[0, n.arms.r.up], [0.3, [0.62, 0.72, -0.42]], [0.4, [0.55, 0.8, -0.2]], [0.52, [0.05, -0.25, 0.97]], [0.62, [-0.35, -0.68, 0.62]], [0.74, [-0.3, -0.72, 0.6]], [1, n.arms.r.up]]);
      const fore = curve3([[0, n.arms.r.fore], [0.3, [0.1, 0.55, -0.83]], [0.4, [0.05, 0.75, -0.6]], [0.52, [-0.2, -0.05, 0.98]], [0.62, [-0.62, -0.6, 0.5]], [0.74, [-0.55, -0.6, 0.55]], [1, n.arms.r.fore]]);
      const guardUp = curve3([[0, n.arms.l.up], [0.3, [0.35, -0.68, 0.64]], [0.55, [0.55, -0.78, -0.3]], [0.74, [0.5, -0.82, -0.2]], [1, n.arms.l.up]]);
      const guardFore = curve3([[0, n.arms.l.fore], [0.3, [-0.45, 0.25, 0.85]], [0.55, [0.1, -0.65, 0.75]], [0.74, [0.1, -0.7, 0.7]], [1, n.arms.l.fore]]);
      const twist = curve([[0, 0], [0.32, -34 * k], [0.4, -30 * k], [0.56, 36 * k], [0.74, 32 * k], [1, 0]]);
      const lean = curve([[0, 0], [0.32, -8 * k], [0.56, 20 * k], [0.74, 18 * k], [1, 0]]);
      const drop = curve([[0, -0.012], [0.32, -0.05 * k], [0.56, -0.13 * k], [0.74, -0.12 * k], [1, -0.012]]);
      const go = curve([[0, 0], [0.32, -0.06 * k], [0.54, 0.14 * k], [0.74, 0.12 * k], [1, 0]]);
      const step = curve([[0, 0], [0.3, 0], [0.48, 0.34 * k], [0.78, 0.34 * k], [0.97, 0], [1, 0]]);
      const hop = curve([[0, 0], [0.28, 0], [0.38, 0.07], [0.48, 0], [0.76, 0], [0.87, 0.05], [0.97, 0], [1, 0]]);
      const heel = curve([[0, 0], [0.36, 0], [0.56, 28 * k], [0.74, 26 * k], [0.95, 0], [1, 0]]);
      return {
        time: 0.85,
        needs: ["upperArm"],
        likes: ["foreArm", ...legs],
        pose: (t) => ({
          hips: [0, drop(t), go(t)],
          hipsTurn: [lean(t) * 0.35, twist(t) * 0.4, 0],
          chest: [lean(t) * 0.75, twist(t), 0],
          head: [-lean(t) * 0.7, -twist(t) * 0.9, 0],
          arms: { l: { up: guardUp(t), fore: guardFore(t) }, r: { up: up(t), fore: fore(t) } },
          feet: { l: { z: step(t), lift: hop(t), pitch: 0 }, r: { z: -0.04 * k * (step(t) / 0.34), lift: 0, pitch: heel(t) } },
        }),
      };
    }
    case "hurt": {
      const hit = curve([[0, 0], [0.2, 1], [0.38, 0.8], [1, 0]]);
      const late = curve([[0, 0], [0.3, 1], [0.5, 0.75], [1, 0]]);
      return {
        time: 0.6,
        needs: [],
        likes: [...arms, ...legs],
        pose: (t) => {
          const [a, b] = [hit(t) * k, late(t) * k];
          const n = neutral();
          return {
            hips: [0, -0.012 - 0.07 * b, -0.13 * a],
            hipsTurn: [-7 * a, 8 * a, 0],
            chest: [-24 * a, 14 * a, 5 * a],
            head: [14 * a - 22 * b, -8 * a, 0],
            arms: { l: hang(3 + 34 * b, 13 + 38 * a, 16 + 44 * b), r: hang(3 + 22 * b, 13 + 46 * a, 16 + 52 * b) },
            feet: { l: n.feet.l, r: { z: -0.2 * curve([[0, 0], [0.25, 1], [0.7, 1], [0.95, 0], [1, 0]])(t) * k, lift: 0.04 * curve([[0, 0], [0.12, 1], [0.25, 0], [0.7, 0], [0.83, 1], [0.95, 0], [1, 0]])(t), pitch: 0 } },
          };
        },
      };
    }
    case "fall": {
      const y = curve([[0, -0.012], [0.12, -0.02], [0.3, -0.3], [0.5, -0.78], [0.62, -0.92], [1, -0.92]]);
      const z = curve([[0, 0], [0.12, -0.03], [0.3, -0.3], [0.5, -0.68], [0.66, -0.8], [1, -0.8]]);
      const tilt = curve([[0, 0], [0.1, -6 * k], [0.3, -26], [0.5, -62], [0.64, -92], [0.72, -86], [0.82, -90], [1, -90]]);
      const chest = curve([[0, 0], [0.12, -20 * k], [0.32, 16], [0.52, 24], [0.68, 0], [1, 0]]);
      const head = curve([[0, 0], [0.12, -16 * k], [0.36, 28], [0.56, 30], [0.68, -6], [0.78, 3], [1, 0]]);
      const open = curve([[0, 13], [0.16, 40 * k], [0.4, 52], [0.66, 66], [1, 62]]);
      const reach = curve([[0, 3], [0.16, 46], [0.4, 62], [0.6, 20], [0.7, -4], [1, 0]]);
      const bend = curve([[0, 16], [0.2, 48], [0.5, 34], [0.7, 10], [1, 14]]);
      const toe = curve([[0, 0], [0.2, 0], [0.45, -18], [0.68, -58], [1, -52]]);
      return {
        time: 1.5,
        needs: ["thigh"],
        likes: [...legs, ...arms],
        ground: true,
        pose: (t) => ({
          hips: [0, y(t), z(t)],
          hipsTurn: [tilt(t), 0, 0],
          chest: [chest(t), 0, 0],
          head: [head(t), 0, 0],
          arms: { l: hang(reach(t), open(t), bend(t)), r: hang(reach(t), open(t), bend(t)) },
          feet: { l: { z: 0.03 * (t > 0.3 ? Math.min(1, (t - 0.3) * 3) : 0), lift: 0, pitch: toe(t), out: 0.1 * Math.min(1, t * 1.5) }, r: { z: 0, lift: 0, pitch: toe(t), out: 0.1 * Math.min(1, t * 1.5) } },
        }),
      };
    }
    case "crouch":
      return {
        time: 3,
        needs: ["thigh"],
        likes: [...legs, ...arms],
        pose: (t) => {
          const b = Math.sin(TAU * t) * k;
          const arm = hang(30 + b, 16, 62 + b * 2, 0.2);
          return {
            hips: [0, -0.4 * Math.min(1.3, k) - 0.006 * b, -0.1 * k],
            hipsTurn: [20 * k, 0, 0],
            chest: [16 * k - b * 1.5, 0, 0],
            head: [-30 * k + b, Math.sin(TAU * t + 1) * 3 * k, 0],
            arms: { l: arm, r: arm },
            feet: { l: { z: 0.17 * k, lift: 0, pitch: 0, out: 0.05 }, r: { z: -0.16 * k, lift: 0, pitch: 26 * k, out: 0.05 } },
          };
        },
      };
    case "sit":
      return {
        time: 3,
        needs: ["thigh", "shin"],
        likes: ["foot", ...arms],
        pose: (t) => {
          const b = Math.sin(TAU * t) * k;
          const arm = hang(32, 7, 46 + b, 0.05);
          return {
            hips: [0, -0.5, -0.02],
            hipsTurn: [-4, 0, 0],
            chest: [5 - b * 1.6, 0, 0],
            head: [b, Math.sin(TAU * t + 1) * 4 * k, 0],
            arms: { l: arm, r: arm },
            feet: { l: { z: 0.42, lift: 0, pitch: 0, out: 0.03 }, r: { z: 0.42, lift: 0, pitch: 0, out: 0.03 } },
          };
        },
      };
    case "aim":
      return {
        time: 2.4,
        needs: ["upperArm"],
        likes: ["foreArm", ...legs],
        pose: (t) => {
          const b = Math.sin(TAU * t) * 0.012 * k;
          return {
            hips: [0, -0.07, 0],
            hipsTurn: [4, 0, 0],
            chest: [4, 0, 0],
            head: [-4, 0, 0],
            // As duas mãos se encontram na frente do peito, esticadas.
            arms: { r: { up: [-0.2, -0.1 + b, 0.97], fore: [-0.36, 0.06 + b, 0.93] }, l: { up: [-0.12, -0.2 + b, 0.97], fore: [-0.46, 0.14 + b, 0.88] } },
            feet: { l: { z: 0.17, lift: 0, pitch: 0, out: 0.05 }, r: { z: -0.17, lift: 0, pitch: 10, out: 0.12 } },
          };
        },
      };
    case "block":
      return {
        time: 1.6,
        needs: ["upperArm"],
        likes: ["foreArm", ...legs],
        pose: (t) => {
          const b = Math.sin(TAU * t) * k;
          return {
            hips: [0, -0.13 - 0.008 * b, -0.05],
            hipsTurn: [6, 0, 0],
            chest: [12, 0, 0],
            head: [-8, 0, 0],
            arms: { l: { up: [0.02, -0.5 + b * 0.015, 0.86], fore: [-0.3, 0.92, 0.22] }, r: { up: [0.08, -0.62 + b * 0.015, 0.78], fore: [-0.34, 0.9, 0.3] } },
            feet: { l: { z: 0.2, lift: 0, pitch: 0, out: 0.04 }, r: { z: -0.18, lift: 0, pitch: 14, out: 0.1 } },
          };
        },
      };
    case "roll": {
      const n = neutral();
      const spin = curve([[0, 0], [0.16, 30], [0.3, 90], [0.5, 200], [0.68, 318], [0.8, 360], [1, 360]]);
      const high = curve([[0, 0.988], [0.18, 0.56], [0.34, 0.36], [0.5, 0.2], [0.64, 0.22], [0.8, 0.5], [1, 0.988]]);
      const tuck = curve([[0, 0], [0.14, 0], [0.32, 1], [0.6, 1], [0.78, 0], [1, 0]]);
      const curl = curve([[0, 0], [0.18, 0.7], [0.32, 1], [0.66, 1], [0.86, 0.35], [1, 0]]);
      return {
        time: 0.95,
        needs: ["thigh"],
        likes: [...legs, ...arms],
        ground: true,
        whole: true,
        pose: (t) => {
          const [turn, h, w, c] = [spin(t), high(t), tuck(t), curl(t)];
          const held = footWith(turn, h, 0.36, 0.26, turn);
          const foot = (stand: number): FootPose => ({ z: mix(stand * c, held.z, w), lift: held.lift * w, pitch: held.pitch * w, loose: w });
          const arm = hang(mix(3, 78, c), mix(13, 16, c), mix(16, 70, c), 0.2 * c);
          return {
            pad: 0.02 * c,
            hips: [0, h - 1, 0],
            hipsTurn: [turn, 0, 0],
            chest: [58 * c, 0, 0],
            head: [38 * c, 0, 0],
            arms: { l: c < 1e-3 ? n.arms.l : arm, r: c < 1e-3 ? n.arms.r : arm },
            feet: { l: foot(0.08), r: foot(-0.05) },
          };
        },
      };
    }
    case "swim": {
      const tilt = 80;
      // Braçada: na frente da cabeça, puxa por baixo e volta por cima da água com o cotovelo dobrado.
      const stroke = (p: number): ArmPose => {
        const a = TAU * p;
        const back = Math.max(0, -Math.sin(a));
        const dir = (x: number, out: number): V3 => [out, Math.cos(x), Math.sin(x)];
        return { up: dir(a, 0.14 + 0.3 * back), fore: dir(a + 0.35 * Math.max(0, Math.sin(a)) + 1.1 * back, 0.02) };
      };
      return {
        time: 1.5,
        needs: ["thigh", "upperArm"],
        likes: [...legs, "foreArm"],
        pose: (t) => {
          const kick = (p: number) => footWith(tilt, 1.06, 1.3, 0.1 * k * Math.sin(TAU * 2 * p), tilt + 48);
          return {
            hips: [0, -0.03 + 0.012 * Math.sin(TAU * 2 * t) * k, 0],
            hipsTurn: [tilt, 0, 6 * Math.sin(TAU * t) * k],
            chest: [-8, 20 * Math.sin(TAU * t) * k, 0],
            head: [-34, -14 * Math.sin(TAU * t) * k, 0],
            arms: { l: stroke(t), r: stroke(t + 0.5) },
            feet: { l: kick(t), r: kick(t + 0.25) },
          };
        },
      };
    }
    case "wave": {
      const n = neutral();
      const on = curve([[0, 0], [0.22, 1], [0.8, 1], [1, 0]]);
      return {
        time: 2.2,
        needs: ["upperArm"],
        likes: ["foreArm", "hand"],
        pose: (t) => {
          const a = on(t);
          const beat = Math.sin(TAU * 3 * ((t - 0.22) / 0.58)) * (t > 0.22 && t < 0.8 ? 1 : 0) * k;
          const via = Math.sin(Math.PI * a) * 0.5;
          const lerp = (from: V3, to: V3): V3 => from.map((v, i) => mix(v, to[i], a) + (i === 2 ? via : 0)) as V3;
          const p = neutral(Math.sin(TAU * t) * 0.6, 1);
          p.arms.r = { up: lerp(n.arms.r.up, [0.93, 0.18, 0.18]), fore: lerp(n.arms.r.fore, [0.12 + beat * 0.38, 0.97, 0.16]) };
          p.chest = [p.chest[0], 0, 4 * a * k];
          p.head = [p.head[0], -4 * a, -7 * a * k];
          p.hips = [0.014 * a, p.hips[1], 0];
          return p;
        },
      };
    }
  }
}

// Monta a pose no esqueleto de verdade e devolve o giro de cada osso e onde ele foi parar.
class Solver {
  readonly leg: number;
  private ankle: Record<Side, THREE.Vector3>;
  private sole: Record<Side, { heel: number; ball: number }>;
  constructor(readonly rig: Rig) {
    const tall = Math.max(...rig.at.map((p) => p.y)) - rig.ground;
    const thigh = rig.l.thigh ?? rig.r.thigh;
    this.leg = thigh !== undefined ? rig.at[thigh].y - rig.ground : tall * 0.5;
    const ends = sides.map((s) => {
      const limb = rig[s];
      const joint = limb.foot ?? limb.shin ?? limb.thigh;
      if (joint === undefined) return { ankle: new THREE.Vector3(sign(s) * tall * 0.05, rig.ground, 0), sole: { heel: 0, ball: 0 } };
      // Sem osso do pé, o "tornozelo" é o meio da base da perna.
      const pts = [joint, limb.toes].flatMap((i) => (i === undefined ? [] : rig.skin[i]));
      const low = pts.filter((v) => v.y < rig.ground + this.leg * 0.12);
      const zs = low.map((v) => v.z);
      const ankle = rig.at[joint].clone();
      if (limb.foot === undefined) ankle.y = rig.ground;
      const [min, max] = zs.length ? [Math.min(...zs), Math.max(...zs)] : [ankle.z - this.leg * 0.06, ankle.z + this.leg * 0.18];
      return { ankle, sole: { heel: min - ankle.z, ball: (limb.toes !== undefined ? rig.at[limb.toes].z : max) - ankle.z } };
    });
    this.ankle = { l: ends[0].ankle, r: ends[1].ankle };
    this.sole = { l: ends[0].sole, r: ends[1].sole };
  }

  // Onde o tornozelo fica: com a ponta pra baixo o pé gira na bola do pé; com ela pra cima, no calcanhar.
  target(s: Side, f: FootPose): THREE.Vector3 {
    const a = this.ankle[s];
    const h = a.y - this.rig.ground;
    const pivot = f.pitch > 0 ? this.sole[s].ball : this.sole[s].heel;
    const rel = new THREE.Vector3(0, h, -pivot).applyAxisAngle(new THREE.Vector3(1, 0, 0), deg(f.pitch));
    const free = f.loose ?? 0;
    return new THREE.Vector3(a.x + sign(s) * (f.out ?? 0) * this.leg, this.rig.ground + mix(rel.y, h, free) + f.lift * this.leg, a.z + mix(pivot + rel.z, 0, free) + f.z * this.leg);
  }

  // Altura máxima do quadril pra perna ainda alcançar o alvo do pé.
  room(pose: Pose, s: Side): number {
    const { rig } = this;
    const limb = rig[s];
    if (limb.thigh === undefined || limb.shin === undefined) return Infinity;
    const len = (rig.at[limb.shin].distanceTo(rig.at[limb.thigh]) + this.lower(s)) * 0.992;
    const hip = this.hipJoint(pose, s);
    const goal = this.target(s, pose.feet[s]);
    const flat = Math.hypot(goal.x - hip.x, goal.z - hip.z);
    return goal.y + Math.sqrt(Math.max(0, len * len - flat * flat)) - hip.y;
  }
  private lower(s: Side) {
    return this.rig.at[this.rig[s].shin!].distanceTo(this.ankle[s]);
  }
  private hipsAt(pose: Pose) {
    return this.rig.at[this.rig.hips].clone().add(new THREE.Vector3(...pose.hips).multiplyScalar(this.leg));
  }
  private hipJoint(pose: Pose, s: Side) {
    const { rig } = this;
    return rig.at[rig[s].thigh!].clone().sub(rig.at[rig.hips]).applyQuaternion(euler(pose.hipsTurn)).add(this.hipsAt(pose));
  }

  solve(pose: Pose): { turn: THREE.Quaternion[]; at: THREE.Vector3[] } {
    const { rig } = this;
    const n = rig.bones.length;
    const set = new Map<number, THREE.Quaternion>();
    const I = new THREE.Quaternion();
    const hipsQ = euler(pose.hipsTurn);
    set.set(rig.hips, hipsQ);
    // O giro do peito se divide entre os ossos da coluna.
    const chest = euler(pose.chest);
    rig.spine.forEach((i, k) => set.set(i, hipsQ.clone().multiply(I.clone().slerp(chest, (k + 1) / rig.spine.length))));
    const body = rig.spine.length ? set.get(rig.spine.at(-1)!)! : hipsQ;
    const headQ = euler(pose.head);
    if (rig.neck !== undefined) set.set(rig.neck, body.clone().multiply(rig.head !== undefined ? I.clone().slerp(headQ, 0.45) : headQ));
    if (rig.head !== undefined) set.set(rig.head, body.clone().multiply(headQ));

    const between = (from: THREE.Vector3, to: THREE.Vector3) => new THREE.Quaternion().setFromUnitVectors(from.clone().normalize(), to.clone().normalize());
    for (const s of sides) {
      const { clavicle, upperArm, foreArm, hand } = rig[s];
      if (upperArm === undefined) continue;
      const dir = (v: V3) => new THREE.Vector3(v[0] * sign(s), v[1], v[2]).normalize();
      const up = dir(pose.arms[s].up);
      const fore = dir(pose.arms[s].fore);
      if (clavicle !== undefined) {
        // Braço levantado leva o ombro junto.
        const lift = THREE.MathUtils.clamp((THREE.MathUtils.radToDeg(Math.asin(up.y)) + 25) * 0.3, 0, 30);
        const rest = rig.at[upperArm].clone().sub(rig.at[clavicle]);
        const axis = new THREE.Vector3(0, 0, sign(s));
        set.set(clavicle, body.clone().multiply(rest.length() > 1e-6 ? new THREE.Quaternion().setFromAxisAngle(axis, deg(lift)) : I));
      }
      const end = this.tip(foreArm ?? upperArm, hand);
      const a = rig.at[upperArm];
      if (foreArm === undefined) {
        const whole = up.clone().add(fore).normalize();
        set.set(upperArm, body.clone().multiply(between(end.sub(a), whole)));
        continue;
      }
      const upQ = body.clone().multiply(between(rig.at[foreArm].clone().sub(a), up));
      set.set(upperArm, upQ);
      const now = end.sub(rig.at[foreArm]).applyQuaternion(upQ);
      set.set(foreArm, between(now, fore.clone().applyQuaternion(body)).multiply(upQ));
    }

    const hips = this.hipsAt(pose);
    for (const s of sides) {
      const { thigh, shin, foot, toes } = rig[s];
      if (thigh === undefined) continue;
      const from = this.hipJoint(pose, s);
      const goal = this.target(s, pose.feet[s]);
      const t0 = rig.at[thigh];
      if (shin === undefined) {
        set.set(thigh, between(this.ankle[s].clone().sub(t0), goal.clone().sub(from)));
        continue;
      }
      const [L1, L2] = [rig.at[shin].distanceTo(t0), this.lower(s)];
      const to = goal.clone().sub(from);
      const d = Math.min(to.length(), (L1 + L2) * 0.9995);
      to.normalize();
      const cos = THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
      // Joelho sempre pra frente do quadril, um pouco pra fora.
      const front = new THREE.Vector3(sign(s) * 0.12, 0, 1).applyQuaternion(hipsQ);
      const side = new THREE.Vector3().crossVectors(to, front).normalize();
      const upper = to.clone().applyAxisAngle(side, Math.acos(cos));
      const knee = from.clone().addScaledVector(upper, L1);
      const lower = from.clone().addScaledVector(to, d).sub(knee).normalize();
      // A dobra de repouso da perna define o eixo do joelho, então o osso não torce.
      const frame = (y: THREE.Vector3, x: THREE.Vector3) => {
        const Y = y.clone().normalize();
        const X = x.clone().addScaledVector(Y, -x.dot(Y)).normalize();
        return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, new THREE.Vector3().crossVectors(X, Y)));
      };
      const restX = new THREE.Vector3(-1, 0, 0);
      const restUp = rig.at[shin].clone().sub(t0);
      const restLow = this.ankle[s].clone().sub(rig.at[shin]);
      const solveQ = (rest: THREE.Vector3, now: THREE.Vector3) => frame(now, side).multiply(frame(rest, restX).invert());
      set.set(thigh, solveQ(restUp, upper));
      const low = solveQ(restLow, lower);
      set.set(shin, low);
      if (foot === undefined) continue;
      const f = pose.feet[s];
      const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), deg(sign(s) * 100 * (f.out ?? 0)));
      set.set(foot, flat.clone().multiply(euler([f.pitch, 0, 0])));
      // No chão a ponta do pé fica deitada; no ar ela segue o pé.
      if (toes !== undefined) set.set(toes, flat.clone().multiply(euler([f.pitch > 0 ? f.pitch * Math.min(1, f.lift * 12) : f.pitch, 0, 0])));
    }

    const turn: THREE.Quaternion[] = [];
    const at: THREE.Vector3[] = [];
    for (let i = 0; i < n; i++) {
      const p = rig.parent[i];
      turn[i] = set.get(i) ?? (p >= 0 ? turn[p].clone() : I.clone());
      if (i === rig.hips) at[i] = hips;
      else at[i] = p >= 0 ? rig.at[i].clone().sub(rig.at[p]).applyQuaternion(turn[p]).add(at[p]) : rig.at[i].clone();
    }
    return { turn, at };
  }

  // Fim do braço ou da mão: a junta seguinte ou, na falta dela, o meio da pele.
  private tip(i: number, next?: number): THREE.Vector3 {
    const { rig } = this;
    if (next !== undefined) return rig.at[next].clone();
    const pts = rig.skin[i];
    if (pts.length) return pts.reduce((m, v) => m.add(v), new THREE.Vector3()).divideScalar(pts.length);
    return rig.at[i].clone().add(new THREE.Vector3(0, -1, 0));
  }

  lowest(at: THREE.Vector3[], turn: THREE.Quaternion[], only?: Set<number>): number {
    let y = Infinity;
    const v = new THREE.Vector3();
    this.rig.skin.forEach((list, i) => {
      if (only && !only.has(i)) return;
      for (const p of list) y = Math.min(y, v.copy(p).sub(this.rig.at[i]).applyQuaternion(turn[i]).add(at[i]).y);
    });
    return y;
  }
}

export interface ReadyResult {
  name: string;
  replaced: boolean;
  duration: number;
  missing: string[];
  loop: boolean;
  // Velocidade em que o personagem precisa andar no jogo pro pé não patinar, em metros por segundo.
  travel?: number;
}

const missingNames = (rig: Rig, roles: LimbRole[]) =>
  [...new Set(roles)].flatMap((role) => {
    const gone = sides.filter((s) => rig[s][role] === undefined);
    return gone.length === 2 ? [roleNames[role]] : gone.map((s) => `${roleNames[role]} ${s === "l" ? "do lado esquerdo" : "do lado direito"}`);
  });

export function addReadyAnimation(opts: { root: string; kind: ReadyKind; name?: string; speed: number; intensity: number }): ReadyResult {
  const rig = readRig(opts.root);
  const kneeless = rig.l.shin === undefined || rig.r.shin === undefined;
  const p = plan(opts.kind, opts.intensity, kneeless);
  const blocked = missingNames(rig, opts.kind === "attack" || opts.kind === "wave" ? p.needs.filter(() => rig.r.upperArm === undefined) : p.needs);
  if (blocked.length) {
    throw new Error(
      `Não dá pra fazer "${readyLabels[opts.kind]}" neste esqueleto: não achei ${blocked.join(", ")}. ` +
        "Crie os ossos com add_bone usando nomes como hips, spine, neck, head, upper_arm_l, forearm_l, hand_l, thigh_l, shin_l, foot_l (ou quadril, coluna, pescoco, cabeca, braco_e, antebraco_e, mao_e, coxa_e, canela_e, pe_e).",
    );
  }
  const missing = missingNames(rig, p.likes);
  if (!rig.spine.length) missing.push("coluna");
  if (rig.head === undefined && rig.neck === undefined) missing.push("cabeça");

  const solver = new Solver(rig);
  const duration = Number((p.time / opts.speed).toFixed(3));
  const frames = Math.max(16, Math.round(p.time * 30));
  const loop = loops.has(opts.kind);
  const poses = Array.from({ length: frames + 1 }, (_, i) => p.pose(loop && i === frames ? 0 : i / frames));

  // Se o passo é largo demais pra perna, o quadril inteiro desce, em vez de o pé sair do chão.
  if (p.gait && !kneeless) {
    const need = Math.min(0, ...poses.flatMap((pose) => sides.map((s) => solver.room(pose, s))));
    for (const pose of poses) pose.hips[1] += need / solver.leg;
  } else if (!kneeless) {
    for (const pose of poses) pose.hips[1] += Math.min(0, ...sides.map((s) => solver.room(pose, s))) / solver.leg;
  }
  const legBones = new Set<number>();
  for (const s of sides) for (const r of ["thigh", "shin", "foot", "toes"] as const) if (rig[s][r] !== undefined) legBones.add(rig[s][r]!);

  const solved = poses.map((pose) => {
    let out = solver.solve(pose);
    for (let pass = 0; pass < 3; pass++) {
      // Perna sem joelho: o quadril sobe e desce pra o pé de apoio ficar no chão. Caindo: nada afunda.
      const air = Math.min(pose.feet.l.lift, pose.feet.r.lift) * solver.leg;
      const low = kneeless && !p.ground ? solver.lowest(out.at, out.turn, legBones) - air : p.ground ? solver.lowest(out.at, out.turn) : Infinity;
      if (!Number.isFinite(low)) break;
      const fix = kneeless && !p.ground ? rig.ground - low : Math.max(0, rig.ground - low + (pose.pad ?? 0) * solver.leg);
      if (Math.abs(fix) < 1e-5) break;
      pose.hips[1] += fix / solver.leg;
      if (p.whole) for (const s of sides) pose.feet[s].lift += fix / solver.leg;
      out = solver.solve(pose);
    }
    return out;
  });

  // Vira trilhas: giro local de cada osso usado e a posição do quadril.
  const times = poses.map((_, i) => Number(((duration * i) / frames).toFixed(4)));
  const tracks: THREE.KeyframeTrack[] = [];
  const used = new Set([rig.hips, ...rig.spine, ...[rig.neck, rig.head].filter((i) => i !== undefined), ...sides.flatMap((s) => Object.values(rig[s]))]);
  for (const i of [...used].sort((a, b) => a - b)) {
    const up = rig.parent[i];
    const upRest = up >= 0 ? rig.turn[up] : new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(rig.toLocal)).invert();
    const values: number[] = [];
    let last: THREE.Quaternion | null = null;
    for (const { turn } of solved) {
      const outer = (up >= 0 ? turn[up].clone() : new THREE.Quaternion()).multiply(upRest);
      const q = outer.invert().multiply(turn[i]).multiply(rig.turn[i]).normalize();
      if (last && last.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      values.push(...q.toArray());
      last = q;
    }
    const still = values.every((v, k) => Math.abs(v - values[k % 4]) < 1e-5);
    tracks.push(new THREE.QuaternionKeyframeTrack(`${rig.bones[i].name}.quaternion`, still ? [0, duration] : times, still ? [...values.slice(0, 4), ...values.slice(0, 4)] : values));
    if (i === rig.hips) {
      const pos = solved.flatMap(({ at }) => at[i].clone().applyMatrix4(rig.toLocal).toArray());
      tracks.push(new THREE.VectorKeyframeTrack(`${rig.bones[i].name}.position`, times, pos));
    }
  }

  // Mesmo nome no mesmo esqueleto troca; se o nome é de outro personagem, ganha o nome deste na frente.
  const mine = new Set(rig.bones.map((b) => b.name));
  const belongs = (n: string) => animations.get(n)?.tracks.some((t) => mine.has(t.name.split(".")[0]));
  let name = opts.name ?? opts.kind;
  if (animations.has(name) && !belongs(name)) {
    if (opts.name) throw new Error(`Já existe uma animação chamada "${name}" em outro personagem`);
    name = `${(rig.root.parent?.name || rig.root.name).replace(/[^A-Za-z0-9_-]/g, "_")}_${opts.kind}`;
  }
  const replaced = animations.has(name);
  const clip = new THREE.AnimationClip(name, duration, tracks);
  // Ciclo já nasce repetindo no jogo. Ao trocar uma que a pessoa marcou, vale a escolha dela.
  const chosen = replaced ? metaOf(animations.get(name)!).loop : undefined;
  if (chosen !== undefined || loop) metaOf(clip).loop = chosen ?? true;
  if (opts.kind === "idle" && rig.root.parent && rig.root.parent !== scene) addBlink(clip, rig.root.parent);
  animations.set(name, clip);
  const scale = rig.root.parent ? rig.root.parent.getWorldScale(new THREE.Vector3()).y : 1;
  return { name, replaced, duration, missing, loop: chosen ?? loop, ...(p.gait ? { travel: (p.gait.stride * solver.leg * scale) / duration } : {}) };
}
