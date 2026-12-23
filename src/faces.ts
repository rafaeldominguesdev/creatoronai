// Rosto da Pessoa que se mexe: cílios, pálpebras, sobrancelhas e boca, e as expressões prontas.
// Cada parte é desenhada por uma função da expressão; a forma é a diferença entre ela e o rosto parado.
import * as THREE from "three";
import type { DetailSpec } from "./person-detail.js";
import { find, type Vec3 } from "./scene.js";
import { makeShape, setShape, shapeNames } from "./shapes.js";
import { trackName, writeKeys } from "./tracks.js";

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// Medidas em metros no espaço do crânio; as três primeiras vão de 0 (aberto) a 1 (fechado).
interface Face {
  lid: number;
  slant: number;
  browIn: number;
  browOut: number;
  browNear: number;
  corner: number;
  wide: number;
  open: number;
  jaw: number;
  cheek: number;
}
const still: Face = { lid: 0, slant: 0, browIn: 0, browOut: 0, browNear: 0, corner: 0, wide: 0, open: 0, jaw: 0, cheek: 0 };
const faces: Record<string, Partial<Face>> = {
  piscar: { lid: 1 },
  sorrir: { lid: 0.16, browIn: 0.0015, browOut: 0.0025, corner: 0.0085, wide: 0.0065, cheek: 1 },
  triste: { lid: 0.26, slant: -0.2, browIn: 0.007, browOut: -0.0045, browNear: 0.002, corner: -0.0085, wide: -0.001 },
  bravo: { lid: 0.2, slant: 0.24, browIn: -0.0085, browOut: 0.0045, browNear: 0.0045, corner: -0.005, wide: -0.003 },
  surpreso: { lid: -0.2, browIn: 0.0055, browOut: 0.006, wide: -0.0085, open: 0.0085, jaw: 0.012 },
  boca_aberta: { open: 0.0125, wide: -0.001, jaw: 0.021 },
};
export const faceNames = Object.keys(faces);

const step = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

interface Tools {
  faceAt: (x: number, y: number) => THREE.Vector3;
  ribbon: (points: THREE.Vector3[], thick: (u: number) => [number, number], place?: (v: THREE.Vector3, k: number) => void) => THREE.BufferGeometry;
  put: (suffix: string, geo: THREE.BufferGeometry, color: string, roughness: number, stuck?: string) => string;
  spot: (p: THREE.Vector3) => THREE.Vector3;
  grow: number;
  size: number;
  skull: (p: THREE.Vector3) => THREE.Vector3;
  colors: { skin: string; brow: string; mouth: string };
  skin: string;
  detail: DetailSpec;
}

// Lugar da pálpebra: uma casca um pouco maior que o olho, do alto até a beira, que desce pra fechar.
const lidAt = (s: number, side: number, theta: number, out = 0) =>
  V(0.0325 * s + Math.sin(side) * Math.cos(theta) * (0.0205 + out), Math.sin(theta) * (0.0176 + out), 0.0705 + Math.cos(side) * Math.cos(theta) * (0.0199 + out));
const lidEdge = (s: number, side: number, f: Face) => {
  const amount = f.lid - f.slant * Math.sin(side) * s;
  return THREE.MathUtils.lerp(Math.asin(0.72 * Math.cos(side)), -0.72 * Math.cos(side) ** 0.8, f.lid === 0 && !f.slant ? 0 : amount);
};
function lid(s: number, f: Face, { lid: [across, down], puff }: DetailSpec): THREE.BufferGeometry {
  const pos: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= down; j++) {
    for (let i = 0; i <= across; i++) {
      const side = (i / across - 0.5) * 2.9;
      const theta = THREE.MathUtils.lerp(1.35, lidEdge(s, side, f), j / down);
      pos.push(...lidAt(s, side, theta, puff).toArray());
      if (i < across && j < down) {
        const a = j * (across + 1) + i;
        index.push(a, a + across + 1, a + 1, a + 1, a + across + 1, a + across + 2);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

export function buildFace(t: Tools) {
  const { grow, spot, faceAt } = t;
  const move = (geo: THREE.BufferGeometry) => {
    const pos = geo.getAttribute("position");
    for (let i = 0; i < pos.count; i++) pos.setXYZ(i, ...(spot(V(pos.getX(i), pos.getY(i), pos.getZ(i))).toArray() as Vec3));
    return geo;
  };
  const line = (s: number, n: number, f: (u: number) => THREE.Vector3) => Array.from({ length: n + 1 }, (_, i) => spot(f(s > 0 ? i / n : 1 - i / n)));

  const lash = (s: number, f: Face) =>
    t.ribbon(
      line(s, t.detail.line.lash, (u) => {
        const a = Math.PI * (0.92 - 0.86 * u);
        const p = V((0.0325 + Math.cos(a) * 0.0182) * s, -0.0005 + Math.sin(a) * 0.0118, 0.0862 - Math.abs(Math.cos(a)) ** 2 * 0.0085);
        const side = Math.asin(Math.cos(a) * 0.9) * s;
        return p.add(lidAt(s, side, lidEdge(s, side, f), 0.0008 + t.detail.puff).sub(lidAt(s, side, lidEdge(s, side, still), 0.0008 + t.detail.puff)));
      }),
      (u) => [(0.0013 + 0.0012 * Math.sin(Math.PI * u)) * grow, 0.002 * grow],
    );
  const brow = (s: number, f: Face) =>
    t.ribbon(
      line(s, t.detail.line.brow, (u) => {
        const x = 0.0135 + 0.038 * u - f.browNear * (1 - u);
        const y = 0.0265 + 0.0065 * Math.sin(Math.PI * Math.min(1, u * 0.95 + 0.12)) + THREE.MathUtils.lerp(f.browIn, f.browOut, u);
        return faceAt(x * s, y).add(V(0, 0, 0.0004));
      }),
      (u) => [(0.0036 - 0.0022 * u) * grow, 0.0022 * grow],
    );
  const mouth = (f: Face) => {
    const n = t.detail.line.mouth;
    const mid = -0.0672 - f.open * 0.75;
    const points = Array.from({ length: n + 1 }, (_, i) => {
      const u = (i / n) * 2 - 1;
      return faceAt(u * (0.0205 + f.wide), mid + (0.0042 + f.corner) * u * u - f.corner * 0.35 + f.open * 0.5 * u * u).add(V(0, 0, t.detail.puff - 0.0002));
    });
    // Boca aberta: vira uma placa escura funda junto do rosto.
    const onFace = (v: THREE.Vector3, k: number) => {
      const front = Math.sin((k / t.detail.line.sides) * Math.PI * 2);
      const hollow = front > 0 ? Math.max(0, 1 - (v.x / (0.0205 + f.wide)) ** 2) ** 2 * 0.003 : 0;
      v.z = faceAt(v.x, v.y).z + front * 0.0016 + 0.0004 + t.detail.puff - hollow;
    };
    return move(t.ribbon(points, (u) => [0.0012 + 0.0011 * Math.sin(Math.PI * u) + f.open * Math.sqrt(Math.max(0, 1 - (2 * u - 1) ** 2)), 0.0012], f.open ? onFace : undefined));
  };

  // A pele acompanha: bochecha sobe no sorriso, queixo desce com a boca, testa enruga pra baixo na raiva.
  const skinMove = (q: THREE.Vector3, f: Face) => {
    const d = V(0, 0, 0);
    if (q.z < 0.01) return d;
    const x = Math.abs(q.x);
    const near = (cx: number, cy: number, r: number) => 1 - step(0, r, Math.hypot(x - cx, q.y - cy));
    const s = Math.sign(q.x);
    const front = step(0.02, 0.06, q.z);
    d.y -= f.jaw * step(-0.062, -0.082, q.y) * (1 - step(-0.118, -0.15, q.y)) * front;
    d.z -= f.jaw * 0.25 * step(-0.075, -0.1, q.y) * (1 - step(-0.118, -0.15, q.y)) * front;
    const lip = near(0.021, -0.065, 0.02) * front;
    d.y += f.corner * 0.75 * lip;
    d.x += f.wide * 0.5 * lip * s;
    const cheek = f.cheek * near(0.038, -0.043, 0.027) * front;
    d.add(V(0.002 * s, 0.0035, 0.0035).multiplyScalar(cheek));
    d.y += THREE.MathUtils.lerp(f.browIn, f.browOut, step(0.012, 0.045, x)) * 0.45 * near(0.026, 0.028, 0.032) * front;
    if (f.open) {
      const [w, h, cy] = [0.0205 + f.wide, f.open + 0.002, -0.0672 - f.open * 0.75];
      const inside = 1 - step(0.55, 1.05, Math.hypot(q.x / w, (q.y - cy) / h));
      d.z -= 0.016 * inside;
    }
    return d;
  };

  const shape = (name: string, base: THREE.BufferGeometry, draw: (f: Face) => THREE.BufferGeometry, keys: string[]) => {
    const mesh = find(name);
    for (const key of keys) {
      const [a, b] = [base.getAttribute("position"), draw({ ...still, ...faces[key] }).getAttribute("position")];
      const delta = new Float32Array(a.count * 3);
      for (let i = 0; i < a.count; i++) delta.set([b.getX(i) * t.size - a.getX(i), b.getY(i) * t.size - a.getY(i), b.getZ(i) * t.size - a.getZ(i)], i * 3);
      const id = makeShape(base, delta);
      if (id) setShape(mesh, key, id);
    }
  };
  const all = Object.keys(faces);
  const eyes = all.filter((k) => faces[k].lid);
  const brows = all.filter((k) => faces[k].browIn);
  const mouths = all.filter((k) => faces[k].corner || faces[k].open);
  const add = (suffix: string, draw: (f: Face) => THREE.BufferGeometry, keys: string[], color: string, roughness: number) => {
    const geo = draw(still);
    shape(t.put(suffix, geo, color, roughness, "head"), geo, draw, keys);
  };
  for (const [k, s] of [["e", 1], ["d", -1]] as const) {
    add(`palpebra_${k}`, (f) => move(lid(s, f, t.detail)), eyes, t.colors.skin, 0.62);
    add(`cilio_${k}`, (f) => lash(s, f), eyes, "#1d1512", 0.6);
    add(`sobrancelha_${k}`, (f) => brow(s, f), brows, t.colors.brow, 0.8);
  }
  add("boca", mouth, mouths, t.colors.mouth, 0.7);

  const skin = find(t.skin) as THREE.Mesh;
  const pos = skin.geometry.getAttribute("position");
  for (const key of all) {
    const f = { ...still, ...faces[key] };
    const delta = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const q = t.skull(V(pos.getX(i), pos.getY(i), pos.getZ(i)).divideScalar(t.size));
      if (q.y > -0.16) skinMove(q, f).multiplyScalar(grow * t.size).toArray(delta, i * 3);
    }
    const id = makeShape(skin.geometry, delta);
    if (id) setShape(skin, key, id);
  }
}

// Quem respira também pisca: uma piscada por volta da animação parado, se o personagem tem essa forma.
export function addBlink(clip: THREE.AnimationClip, holder: THREE.Object3D) {
  const at = clip.duration * 0.62;
  holder.traverse((o) => {
    if (shapeNames(o).includes("piscar")) writeKeys(clip, trackName(o.name, "morphTargetInfluences", "piscar"), { times: [0, at, at + 0.07, at + 0.11, at + 0.2, clip.duration], values: [[0], [0], [1], [1], [0], [0]], curves: Array(6).fill("linear") });
  });
}
