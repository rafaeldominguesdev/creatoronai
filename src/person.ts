// Pessoa de corpo inteiro com pele contínua. O corpo nasce de uma gaiola grossa de quadrados
// (tronco, braços e pernas ligados) que é alisada; a cabeça é esculpida por uma função de distância.
import * as THREE from "three";
import { addReadyAnimation } from "./animations.js";
import { buildFace } from "./faces.js";
import { detailSpecs, type Detail, type DetailSpec } from "./person-detail.js";
import { addBone, addMesh, addShape, bindSkin, bindToBone, find, type Vec3 } from "./scene.js";

export type Build = "slim" | "normal" | "strong";
export interface PersonLook {
  height: number;
  build: Build;
  skin: string;
  hair: string;
  shirt: string;
  pants: string;
  shoes: string;
  detail: Detail;
}
export const personDefaults: PersonLook = { height: 1.75, build: "normal", skin: "#d9a27c", hair: "#3b2618", shirt: "#d8683f", pants: "#34445c", shoes: "#e8e4da", detail: "normal" };

type Mat = "skin" | "shirt" | "pants" | "shoes" | "sole";
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// Medidas de cada corpo: largura e fundura do peito, da cintura, grossura de braço e perna, e abertura dos ombros.
const builds: Record<Build, { chest: number; deep: number; waist: number; arm: number; leg: number; wide: number; neck: number }> = {
  slim: { chest: 0.92, deep: 0.88, waist: 0.88, arm: 0.84, leg: 0.88, wide: -0.01, neck: 0.92 },
  normal: { chest: 1, deep: 1, waist: 1, arm: 1, leg: 1, wide: 0, neck: 1 },
  strong: { chest: 1.13, deep: 1.13, waist: 1.05, arm: 1.27, leg: 1.13, wide: 0.022, neck: 1.18 },
};

class Mesh {
  pos: THREE.Vector3[] = [];
  faces: number[][] = [];
  mats: Mat[] = [];
  add(p: THREE.Vector3) {
    return this.pos.push(p) - 1;
  }
  ring(points: THREE.Vector3[]) {
    return points.map((p) => this.add(p));
  }
  face(mat: Mat, ...ids: number[]) {
    this.faces.push(ids);
    this.mats.push(mat);
  }
  // Liga dois anéis com a mesma quantidade de pontos.
  join(a: number[], b: number[], mat: Mat, flip = false, closed = true) {
    for (let i = 0; i < a.length - (closed ? 0 : 1); i++) {
      const j = (i + 1) % a.length;
      flip ? this.face(mat, a[j], a[i], b[i], b[j]) : this.face(mat, a[i], a[j], b[j], b[i]);
    }
  }
  cap(ring: number[], mat: Mat, flip = false) {
    const mid = this.add(ring.reduce((m, i) => m.add(this.pos[i]), V(0, 0, 0)).divideScalar(ring.length));
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      flip ? this.face(mat, ring[j], ring[i], mid) : this.face(mat, ring[i], ring[j], mid);
    }
  }

  // Uma passada de Catmull-Clark: alisa a gaiola e quadruplica as faces. Guarda onde foi parar cada aresta pedida.
  refine(): { mesh: Mesh; edge: (a: number, b: number) => number } {
    const out = new Mesh();
    const n = this.pos.length;
    const mids = this.faces.map((f) => f.reduce((m, i) => m.add(this.pos[i]), V(0, 0, 0)).divideScalar(f.length));
    const edges = new Map<string, { a: number; b: number; faces: number[]; id: number }>();
    const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
    this.faces.forEach((f, k) =>
      f.forEach((a, i) => {
        const b = f[(i + 1) % f.length];
        const e = edges.get(key(a, b)) ?? { a, b, faces: [], id: 0 };
        e.faces.push(k);
        edges.set(key(a, b), e);
      }),
    );
    const F = Array.from({ length: n }, () => ({ sum: V(0, 0, 0), n: 0 }));
    const E = Array.from({ length: n }, () => ({ sum: V(0, 0, 0), n: 0 }));
    const rim = Array.from({ length: n }, () => ({ sum: V(0, 0, 0), n: 0 }));
    this.faces.forEach((f, k) => f.forEach((i) => (F[i].sum.add(mids[k]), F[i].n++)));
    for (const e of edges.values()) {
      const mid = this.pos[e.a].clone().add(this.pos[e.b]).multiplyScalar(0.5);
      for (const i of [e.a, e.b]) {
        E[i].sum.add(mid);
        E[i].n++;
        if (e.faces.length === 1) {
          rim[i].sum.add(mid);
          rim[i].n++;
        }
      }
    }
    this.pos.forEach((p, i) => {
      if (rim[i].n) return out.add(p.clone().multiplyScalar(0.5).addScaledVector(rim[i].sum, 0.25));
      const k = F[i].n;
      if (!k) return out.add(p.clone());
      return out.add(F[i].sum.clone().divideScalar(k).addScaledVector(E[i].sum, 2 / E[i].n).addScaledVector(p, k - 3).divideScalar(k));
    });
    for (const e of edges.values()) {
      const p = this.pos[e.a].clone().add(this.pos[e.b]);
      if (e.faces.length === 2) p.add(mids[e.faces[0]]).add(mids[e.faces[1]]).multiplyScalar(0.25);
      else p.multiplyScalar(0.5);
      e.id = out.add(p);
    }
    const edge = (a: number, b: number) => edges.get(key(a, b))!.id;
    this.faces.forEach((f, k) => {
      const mid = out.add(mids[k]);
      f.forEach((v, i) => out.face(this.mats[k], v, edge(v, f[(i + 1) % f.length]), mid, edge(f[(i - 1 + f.length) % f.length], v)));
    });
    return { mesh: out, edge };
  }

  // A mesma gaiola com menos faces: usa os pontos já alisados, tira os anéis que sobram e, com round, divide só as voltas
  // (o contorno continua redondo; ao longo do braço e da perna quase não há curva).
  trim(smooth: { mesh: Mesh; edge: (a: number, b: number) => number }, melt: [number[], number[]][], round: boolean): Mesh {
    const out = new Mesh();
    out.pos = smooth.mesh.pos;
    const to = new Map<number, number>();
    for (const [from, next] of melt) from.forEach((v, i) => to.set(v, next[i]));
    const end = (v: number): number => (to.has(v) ? end(to.get(v)!) : v);
    const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
    const split = new Set<string>();
    // Em toda face, o lado 0 e o lado 2 correm em volta do membro.
    if (round) for (const f of this.faces) for (const i of f.length === 4 ? [0, 2] : [0, 1, 2]) split.add(key(f[i], f[i + 1 === f.length ? 0 : i + 1]));
    this.faces.forEach((f, k) => {
      if (!round) {
        const left = f.map(end).filter((v, i, l) => v !== l[(i + 1) % l.length]);
        if (left.length > 2) out.face(this.mats[k], ...left);
        return;
      }
      const mid = f.map((v, i) => {
        const w = f[(i + 1) % f.length];
        return split.has(key(v, w)) ? smooth.edge(v, w) : -1;
      });
      if (f.length === 4 && mid[1] < 0 && mid[3] < 0) {
        out.face(this.mats[k], f[0], mid[0], mid[2], f[3]);
        out.face(this.mats[k], mid[0], f[1], f[2], mid[2]);
        return;
      }
      const all = f.flatMap((v, i) => (mid[i] < 0 ? [v] : [v, mid[i]]));
      const first = all.indexOf(mid.find((v) => v >= 0)!);
      out.face(this.mats[k], ...all.slice(first), ...all.slice(0, first));
    });
    return out;
  }

  // Costura dois anéis com quantidades diferentes de pontos, andando pelo ângulo em volta do eixo Y.
  zip(low: number[], high: number[], mat: Mat) {
    const turn = (i: number) => Math.atan2(this.pos[i].z, this.pos[i].x);
    const lap = (ring: number[]) => {
      const start = ring.reduce((b, _, i) => (Math.abs(turn(ring[i])) < Math.abs(turn(ring[b])) ? i : b), 0);
      const list = [...ring.slice(start), ...ring.slice(0, start)];
      let last = turn(list[0]);
      const ang = list.map((v) => {
        let t = turn(v);
        while (t < last - Math.PI) t += Math.PI * 2;
        while (t > last + Math.PI) t -= Math.PI * 2;
        return (last = t);
      });
      return { list: [...list, list[0]], ang: [...ang, ang[0] + Math.PI * 2] };
    };
    const [a, b] = [lap(low), lap(high)];
    let [i, j] = [0, 0];
    while (i < low.length || j < high.length) {
      if (j >= high.length || (i < low.length && a.ang[i + 1] <= b.ang[j + 1])) {
        this.face(mat, a.list[i], b.list[j], a.list[i + 1]);
        i++;
      } else {
        this.face(mat, b.list[j], b.list[j + 1], a.list[i]);
        j++;
      }
    }
  }

  // Tira a parte de um material, com normais só dela: a divisa de cor fica nítida e os pontos continuam colados.
  part(mats: Mat[]): THREE.BufferGeometry {
    const ids = new Map<number, number>();
    const pos: number[] = [];
    const index: number[] = [];
    const use = (i: number) => {
      let id = ids.get(i);
      if (id === undefined) {
        ids.set(i, (id = ids.size));
        pos.push(...this.pos[i].toArray());
      }
      return id;
    };
    this.faces.forEach((f, k) => {
      if (!mats.includes(this.mats[k])) return;
      for (let i = 1; i + 1 < f.length; i++) index.push(use(f[0]), use(f[i]), use(f[i + 1]));
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(index);
    return geo;
  }
}

// Joelho, cotovelo e companhia, num corpo de 1,75 m. X positivo é a esquerda do personagem.
const armDir = V(Math.SQRT1_2, -Math.SQRT1_2, 0);
const armUp = V(Math.SQRT1_2, Math.SQRT1_2, 0);
const neckAt = V(0, 1.455, -0.012);
const headAt = V(0, 1.527, -0.006);
const skull = V(0, 1.619, 0.004);

const around = [0, 35, 58, 75, 90, 105, 122, 145, 180, 215, 238, 255, 270, 285, 302, 325].map((d) => (d * Math.PI) / 180);
const soft = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e;

function buildBody(build: Build, detail: DetailSpec) {
  const k = builds[build];
  const m = new Mesh();
  const melt: [number[], number[]][] = [];
  // Tronco, de baixo pra cima: altura, meia largura, frente, costas, inclinação da frente.
  const row = (y: number, a: number, front: number, back: number, tilt = 0, e = 0.86) =>
    m.ring(around.map((t) => {
      const [c, s] = [soft(Math.cos(t), e), soft(Math.sin(t), e)];
      return V(a * 1.02 * c, y - tilt * s, (s > 0 ? front : back) * 1.02 * s);
    }));
  const hip = (y: number, a: number, f: number, b: number) => row(y, a * (1 + (k.waist - 1) * 0.6), f * (1 + (k.waist - 1) * 0.6), b * (1 + (k.waist - 1) * 0.6));
  const waist = (y: number, a: number, f: number, b: number) => row(y, a * k.waist, f * k.waist, b * k.waist);
  const chest = (y: number, a: number, f: number, b: number, tilt = 0) => row(y, a * k.chest + k.wide * 0.4, f * k.deep, b * k.deep, tilt);
  const neck = (y: number, a: number, f: number, b: number, tilt: number) => row(y, a * k.neck, f * k.neck, b * k.neck, tilt, 1);
  const seat = hip(0.865, 0.156, 0.098, 0.112);
  const rows: [number[], Mat][] = [
    [hip(0.93, 0.153, 0.098, 0.112), "pants"],
    [waist(0.982, 0.14, 0.092, 0.096), "pants"],
    [waist(0.968, 0.153, 0.106, 0.11), "shirt"],
    [waist(0.982, 0.155, 0.107, 0.11), "shirt"],
    [waist(1.07, 0.139, 0.099, 0.092), "shirt"],
    [chest(1.16, 0.143, 0.106, 0.094), "shirt"],
    [chest(1.255, 0.158, 0.117, 0.102), "shirt"],
    [chest(1.335, 0.164, 0.112, 0.106), "shirt"],
    [chest(1.402, 0.156, 0.086, 0.092), "shirt"],
    [row(1.438, 0.116 * k.chest + k.wide * 0.4, 0.064 * k.neck, 0.08 * k.neck, 0.008), "shirt"],
    [neck(1.456, 0.076, 0.062, 0.076, 0.02), "shirt"],
    [neck(1.466, 0.068, 0.056, 0.07, 0.022), "shirt"],
    [neck(1.452, 0.059, 0.049, 0.064, 0.022), "skin"],
    [neck(1.485, 0.054, 0.045, 0.06, 0.012), "skin"],
    [neck(1.518, 0.053, 0.038, 0.062, 0.004), "skin"],
  ];
  // Buraco do braço: duas colunas de cada lado, entre o peito e o ombro.
  const holes = new Set<string>();
  for (const r of [6, 7]) for (const c of [15, 0, 7, 8]) holes.add(`${r},${c}`);
  for (const k of detail.melt.trunk) melt.push([rows[k][0], rows[k + 1][0]]);
  let below = seat;
  rows.forEach(([ring, mat], r) => {
    ring.forEach((_, i) => {
      if (holes.has(`${r - 1},${i}`)) return;
      const j = (i + 1) % 16;
      m.face(mat, below[j], below[i], ring[i], ring[j]);
    });
    below = ring;
  });
  const neckTop = below;

  const shoulder = V(0.17 + k.wide, 1.375, -0.004);
  const elbow = shoulder.clone().addScaledVector(armDir, 0.27);
  const wrist = shoulder.clone().addScaledVector(armDir, 0.52);
  const thigh = V(0.088, 0.87, 0);
  const knee = V(0.09, 0.475, 0.006);
  const ankle = V(0.09, 0.08, -0.012);
  const toe = V(0.09, 0.022, 0.108);

  for (const s of [1, -1]) {
    const flip = s < 0;
    const col = (c: number) => (flip ? (24 - c) % 16 : (c + 16) % 16);
    const put = (p: THREE.Vector3) => m.add(V(p.x * s, p.y, p.z));
    // Braço em 8 colunas: começa em cima e vai pela frente.
    const [low, midRow, high] = [rows[6][0], rows[7][0], rows[8][0]];
    let last = [high[col(0)], high[col(1)], midRow[col(1)], low[col(1)], low[col(0)], low[col(-1)], midRow[col(-1)], high[col(-1)]];
    const arm: [number, number, number, Mat, number?][] = [
      [0.035, 0.057, 0.066, "shirt"],
      [0.085, 0.06, 0.066, "shirt"],
      [0.135, 0.058, 0.06, "shirt"],
      [0.168, 0.058, 0.059, "shirt"],
      [0.17, 0.047, 0.048, "skin"],
      [0.2, 0.0455, 0.047, "skin"],
      [0.24, 0.042, 0.043, "skin"],
      [0.27, 0.0405, 0.041, "skin"],
      [0.3, 0.041, 0.043, "skin"],
      [0.345, 0.0405, 0.044, "skin"],
      [0.42, 0.034, 0.037, "skin"],
      [0.485, 0.026, 0.031, "skin"],
      [0.52, 0.0235, 0.031, "skin"],
      [0.55, 0.0225, 0.041, "skin", 0.002],
      [0.585, 0.0185, 0.0465, "skin"],
      [0.61, 0.0135, 0.0445, "skin", -0.002],
      [0.617, 0.009, 0.041, "skin", -0.003],
    ];
    let gone: number[] | null = null;
    for (const [d, up, side, mat, sink] of arm) {
      const fat = d < 0.52 ? 1 + (k.arm - 1) * (d < 0.36 ? 1 : 0.6) : 1 + (k.arm - 1) * 0.25;
      const ring = Array.from({ length: 8 }, (_, i) => {
        const t = (i / 8) * Math.PI * 2;
        return put(shoulder.clone().addScaledVector(armDir, d).addScaledVector(armUp, Math.cos(t) * up * fat * 1.07 + (sink ?? 0)).add(V(0, 0, Math.sin(t) * side * fat * 1.07)));
      });
      m.join(last, ring, mat, flip);
      if (gone) melt.push([gone, ring]);
      gone = detail.melt.arm.includes(d) ? ring : null;
      last = ring;
    }
    m.cap(last, "skin", flip);

    // Perna em 10 colunas: a metade de baixo do quadril mais um ponto no meio das pernas.
    const mid = s > 0 ? m.add(V(0, 0.81, -0.004)) : m.pos.findIndex((p) => p.x === 0 && p.y === 0.81);
    let hem = [4, 3, 2, 1, 0, -1, -2, -3, -4].map((c) => seat[col(c)]);
    hem.push(mid);
    const leg: [number, number, number, number, number, Mat, number?][] = [
      [0.77, 0.09, 0.08, 0.09, -0.004, "pants"],
      [0.68, 0.09, 0.074, 0.083, 0, "pants"],
      [0.585, 0.09, 0.066, 0.072, 0.002, "pants"],
      [0.52, 0.09, 0.059, 0.063, 0.004, "pants"],
      [0.475, 0.09, 0.056, 0.061, 0.004, "pants"],
      [0.43, 0.09, 0.054, 0.058, 0, "pants"],
      [0.35, 0.09, 0.055, 0.062, -0.01, "pants"],
      [0.24, 0.09, 0.05, 0.056, -0.012, "pants"],
      [0.15, 0.09, 0.048, 0.052, -0.012, "pants"],
      [0.095, 0.09, 0.05, 0.056, -0.012, "pants"],
      [0.088, 0.09, 0.05, 0.056, -0.012, "pants"],
      [0.092, 0.09, 0.041, 0.047, -0.012, "shoes", 1],
      [0.074, 0.09, 0.043, 0.066, 0.002, "shoes", 1],
      [0.052, 0.09, 0.047, 0.106, 0.034, "shoes", 1],
      [0.032, 0.091, 0.05, 0.131, 0.05, "shoes", 1],
      [0.024, 0.091, 0.05, 0.133, 0.051, "shoes", 1],
      [0.022, 0.091, 0.055, 0.139, 0.051, "sole", 1],
      [0.004, 0.091, 0.055, 0.139, 0.051, "sole", 1],
      [0, 0.091, 0.049, 0.132, 0.051, "sole", 1],
    ];
    for (const [y, x, a, b, z, mat, shoe] of leg) {
      const fat = shoe ? 1 : 1 + (k.leg - 1) * (y > 0.2 ? 1 : 0.5);
      const ring = Array.from({ length: 10 }, (_, i) => {
        const t = ((144 - i * 36) * Math.PI) / 180;
        // Sapato mais estreito no calcanhar e com a frente cheia.
        const zz = soft(Math.sin(t), shoe ? 0.9 : 1);
        const narrow = shoe ? 1 - Math.max(0, -zz) * 0.14 : 1;
        return put(V(x + soft(Math.cos(t), shoe ? 0.85 : 1) * a * fat * 1.05 * narrow, y, z + zz * b * fat * 1.05));
      });
      m.join(hem, ring, mat, !flip);
      if (gone) melt.push([gone, ring]);
      gone = detail.melt.leg.includes(y) ? ring : null;
      hem = ring;
    }
    m.cap(hem, "sole", !flip);
  }
  const smooth = m.refine();
  const mesh = detail.body === "full" ? smooth.mesh : m.trim(smooth, melt, detail.body === "round");
  const top = detail.body === "cage" ? neckTop : neckTop.flatMap((v, i) => [v, smooth.edge(v, neckTop[(i + 1) % 16])]);

  // Dedos: tubos que nascem dentro da palma, um pouco dobrados.
  for (const s of [1, -1]) {
    const finger = (d: number, z: number, up: number, dir: THREE.Vector3, len: number, r: number, curl: number) => {
      const start = shoulder.clone().addScaledVector(armDir, d).addScaledVector(armUp, up).add(V(0, 0, z));
      const axis = armUp.clone().cross(dir).normalize();
      let last: number[] = [];
      const p = start.clone();
      const { sides, steps } = detail.finger;
      steps.forEach(([go, fat], q) => {
        const now = dir.clone().applyAxisAngle(axis, curl * detail.finger.curl * q);
        p.addScaledVector(now, go * len);
        const u = armUp.clone().addScaledVector(now, -armUp.dot(now)).normalize();
        const w = u.clone().cross(now);
        const ring = Array.from({ length: sides }, (_, i) => {
          const t = (i / sides) * Math.PI * 2;
          const v = p.clone().addScaledVector(u, Math.cos(t) * r * fat * 0.95).addScaledVector(w, Math.sin(t) * r * fat);
          return mesh.add(V(v.x * s, v.y, v.z));
        });
        if (last.length) mesh.join(last, ring, "skin", s < 0);
        last = ring;
      });
      mesh.cap(last, "skin", s < 0);
    };
    finger(0.6, 0.0315, -0.001, armDir.clone().add(V(0, 0, 0.09)).normalize(), 0.077, 0.0112, 0.13);
    finger(0.603, 0.0108, 0, armDir.clone().add(V(0, 0, 0.02)).normalize(), 0.084, 0.0115, 0.14);
    finger(0.602, -0.0102, -0.001, armDir.clone().add(V(0, 0, -0.04)).normalize(), 0.079, 0.0111, 0.16);
    finger(0.597, -0.0302, -0.003, armDir.clone().add(V(0, 0, -0.11)).normalize(), 0.063, 0.0098, 0.19);
    finger(0.54, 0.026, -0.004, armDir.clone().multiplyScalar(0.78).add(V(0, 0, 0.62)).addScaledVector(armUp, -0.22).normalize(), 0.074, 0.013, 0.06);
  }
  return { mesh, top, joints: { shoulder, elbow, wrist, thigh, knee, ankle, toe } };
}

// Escultura da cabeça: distância até a superfície, com X e Y a partir do meio do crânio.
const blend = (a: number, b: number, k: number) => {
  const h = Math.max(0, k - Math.abs(a - b)) / k;
  return Math.min(a, b) - (h * h * k) / 4;
};
const carve = (a: number, b: number, k: number) => -blend(-a, b, k);
const egg = (p: THREE.Vector3, x: number, y: number, z: number, a: number, b: number, c: number) => {
  const [u, v, w] = [(p.x - x) / a, (p.y - y) / b, (p.z - z) / c];
  const l = Math.hypot(u, v, w);
  const g = Math.hypot(u / a, v / b, w / c);
  return g < 1e-9 ? -Math.min(a, b, c) : (l * (l - 1)) / g;
};
const stick = (p: THREE.Vector3, a: Vec3, b: Vec3, ra: number, rb: number) => {
  const d = b.map((v, i) => v - a[i]);
  const len = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
  const t = Math.min(1, Math.max(0, ((p.x - a[0]) * d[0] + (p.y - a[1]) * d[1] + (p.z - a[2]) * d[2]) / len));
  return Math.hypot(p.x - a[0] - d[0] * t, p.y - a[1] - d[1] * t, p.z - a[2] - d[2] * t) - (ra + (rb - ra) * t);
};
function headShape(q: THREE.Vector3): number {
  const p = V(Math.abs(q.x), q.y, q.z);
  let d = egg(p, 0, 0.024, -0.012, 0.079, 0.098, 0.1);
  d = blend(d, egg(p, 0, -0.046, 0.026, 0.06, 0.07, 0.064), 0.05);
  d = blend(d, egg(p, 0, -0.1, 0.066, 0.027, 0.019, 0.022), 0.035);
  d = blend(d, egg(p, 0.04, -0.034, 0.056, 0.026, 0.024, 0.024), 0.03);
  d = blend(d, stick(p, [0, 0.026, 0.083], [0.04, 0.028, 0.07], 0.01, 0.01), 0.02);
  d = carve(d, egg(p, 0.0325, 0.001, 0.108, 0.02, 0.014, 0.02), 0.018);
  d = blend(d, stick(p, [0, 0.012, 0.086], [0, -0.03, 0.106], 0.0045, 0.0085), 0.015);
  d = blend(d, egg(p, 0.0095, -0.034, 0.096, 0.0075, 0.006, 0.0085), 0.008);
  d = blend(d, egg(p, 0, -0.062, 0.087, 0.021, 0.0055, 0.009), 0.01);
  d = blend(d, egg(p, 0, -0.0725, 0.085, 0.018, 0.0065, 0.009), 0.01);
  return d;
}
const heart = V(0, -0.02, 0.004);
function surface(dir: THREE.Vector3): THREE.Vector3 {
  let t = 0.3;
  const p = V(0, 0, 0);
  for (let i = 0; i < 90; i++) {
    const d = headShape(p.copy(heart).addScaledVector(dir, t));
    if (d < 1e-5) break;
    t -= d * 0.7;
  }
  return p.clone();
}
// Ponto do rosto visto de frente, pra pôr boca e sobrancelha rente à pele.
function faceAt(x: number, y: number): THREE.Vector3 {
  let z = 0.2;
  for (let i = 0; i < 90; i++) {
    const d = headShape(V(x, y, z));
    if (d < 1e-5) break;
    z -= d * 0.7;
  }
  return V(x, y, z);
}
const toHead = (p: THREE.Vector3, grow: number) => p.clone().add(skull).sub(headAt).multiplyScalar(grow).add(headAt);

function buildHead(mesh: Mesh, neckRing: number[], grow: number, detail: DetailSpec) {
  const { cols, front, rows } = detail.head;
  // Mais colunas no rosto que na nuca.
  const turns = Array.from({ length: cols }, (_, i) => {
    const t = (i / cols) * Math.PI * 2;
    return t + front * Math.cos(t);
  });
  const ring0 = neckRing.map((i) => mesh.pos[i].clone().sub(headAt).divideScalar(grow).add(headAt).sub(skull).sub(heart));
  const reach = (t: number) => {
    let best = 0;
    let near = Infinity;
    for (const v of ring0) {
      const a = Math.abs(Math.atan2(Math.sin(Math.atan2(v.z, v.x) - t), Math.cos(Math.atan2(v.z, v.x) - t)));
      if (a < near) {
        near = a;
        best = Math.atan2(Math.hypot(v.x, v.z), -v.y);
      }
    }
    return Math.PI - best;
  };
  const ends = turns.map(reach).map((v, i, l) => (l[(i + cols - 1) % cols] + v + l[(i + 1) % cols]) / 3 - 0.06);
  let last: number[] = [];
  const top = mesh.add(toHead(surface(V(0, 1, 0)), grow));
  for (const at of rows) {
    const ring = turns.map((t, i) => {
      const f = at * ends[i];
      return mesh.add(toHead(surface(V(Math.sin(f) * Math.cos(t), Math.cos(f), Math.sin(f) * Math.sin(t))), grow));
    });
    if (last.length) mesh.join(last, ring, "skin");
    else ring.forEach((_, i) => mesh.face("skin", top, ring[(i + 1) % cols], ring[i]));
    last = ring;
  }
  mesh.zip(neckRing, last, "skin");

  // Orelhas: uma casca em C encostada na lateral.
  for (const s of [1, -1]) {
    const at = V(0.0765, -0.012, -0.008);
    const grid: number[][] = [];
    const [na, nb] = detail.ear;
    for (let j = 0; j <= nb; j++) {
      const v = (j / nb) * Math.PI;
      grid.push(Array.from({ length: na }, (_, i) => {
        const t = (i / na) * Math.PI * 2;
        const [u, w] = [Math.sin(v) * Math.cos(t), Math.sin(v) * Math.sin(t)];
        const out = Math.cos(v);
        // Achatada, com a concha afundada do lado de fora e mais estreita embaixo.
        const dent = out > 0 ? -0.0075 * Math.max(0, 1 - Math.hypot(u, w) * 1.35) : 0;
        const y = w * 0.031;
        const z = u * (w > 0 ? 0.0185 : 0.0145) - w * 0.005;
        const p = V(at.x + out * 0.0085 + dent + -z * 0.35, at.y + y, at.z + z);
        return mesh.add(toHead(V(p.x * s, p.y, p.z), grow));
      }));
    }
    for (let j = 0; j < nb; j++) mesh.join(grid[j], grid[j + 1], "skin", s < 0);
  }
}

// Cabelo curto com franja jogada pro lado: a mesma cabeça, mais grossa, até a linha do cabelo.
function buildHair(grow: number, { cols, rows, lift }: DetailSpec["hair"]): THREE.BufferGeometry {
  const m = new Mesh();
  const line = (t: number) => {
    // Ângulo do alto da cabeça até a linha: testa, têmpora, costeleta na frente da orelha, nuca.
    const a = Math.atan2(Math.cos(t), Math.sin(t));
    const keys: [number, number][] = [[0, 0.98], [0.45, 0.99], [0.85, 1.12], [1.1, 1.38], [1.24, 1.68], [1.33, 1.7], [1.45, 1.27], [1.92, 1.27], [2.1, 1.85], [2.6, 2.2], [Math.PI, 2.22]];
    const x = Math.abs(a);
    const i = Math.max(1, keys.findIndex(([k]) => k >= x));
    const u = (x - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]);
    const base = keys[i - 1][1] + (keys[i][1] - keys[i - 1][1]) * u * u * (3 - 2 * u);
    const fringe = Math.max(0, 1 - x / 1.0);
    return base + fringe * (0.055 * Math.sin(a * 9 + 0.6) + 0.1 * a);
  };
  const top = m.add(V(0, 0, 0));
  let last: number[] = [];
  const turns = Array.from({ length: cols }, (_, i) => (i / cols) * Math.PI * 2);
  const bump = (t: number, f: number, u: number) => {
    const a = Math.atan2(Math.cos(t), Math.sin(t));
    const front = Math.max(0, Math.cos(a)) * Math.sin(f);
    // Mechas que nascem no risco, do lado, e descem em curva.
    const strand = Math.abs(Math.sin((a + f * 0.7) * 5.5 + Math.sin(a * 2) * 0.8)) ** 0.7;
    const lock = (strand - 0.55) * 0.0075 * Math.sin(Math.min(1, f * 1.3) * Math.PI * 0.5);
    const part = 0.007 * Math.exp(-(((Math.sin(f) * Math.sin(a) + 0.42) / 0.09) ** 2)) * Math.max(0, Math.cos(a) + 0.4) * (f < 1.2 ? 1 : 0);
    // Perto da ponta o cabelo afina e deita na pele.
    const tip = 1 - 0.72 * Math.max(0, (u - 0.62) / 0.38) ** 1.6;
    return (0.012 + front * 0.017 + 0.006 * Math.cos(f) + lock - part) * tip + lift * (1 - u);
  };
  const place = (t: number, f: number, thick: number) => {
    const dir = V(Math.sin(f) * Math.cos(t), Math.cos(f), Math.sin(f) * Math.sin(t));
    return toHead(surface(dir).addScaledVector(dir, thick), grow);
  };
  m.pos[top].copy(place(0, 0, bump(Math.PI / 2, 0, 0)));
  for (let r = 1; r <= rows + 1; r++) {
    const u = Math.min(1, r / rows);
    const ring = turns.map((t) => m.add(place(t, line(t) * (r > rows ? 0.985 : u), r > rows ? -0.004 : Math.max(0.0025, bump(t, line(t) * u, u)))));
    if (last.length) m.join(last, ring, "skin");
    else ring.forEach((_, i) => m.face("skin", top, ring[(i + 1) % cols], ring[i]));
    last = ring;
  }
  return m.part(["skin"]);
}

// Fita arredondada que segue pontos (sobrancelha, boca, cílio). Com open, só a metade da frente: a outra fica dentro da pele.
function ribbon(points: THREE.Vector3[], thick: (u: number) => [number, number], place?: (v: THREE.Vector3, k: number) => void, sides = 6, open = false): THREE.BufferGeometry {
  const m = new Mesh();
  let last: number[] = [];
  points.forEach((p, i) => {
    const dir = points[Math.min(points.length - 1, i + 1)].clone().sub(points[Math.max(0, i - 1)]).normalize();
    const out = V(p.x * 0.6, 0, 1).normalize();
    const up = out.clone().cross(dir).normalize();
    const [h, d] = thick(i / (points.length - 1));
    const ring = Array.from({ length: open ? sides / 2 + 1 : sides }, (_, k) => {
      const t = (k / sides) * Math.PI * 2;
      const v = p.clone().addScaledVector(up, Math.cos(t) * h).addScaledVector(out, Math.sin(t) * d);
      place?.(v, k);
      return m.add(v);
    });
    if (last.length) m.join(last, ring, "skin", false, !open);
    else if (!open) m.cap(ring, "skin", true);
    last = ring;
  });
  if (!open) m.cap(last, "skin");
  return m.part(["skin"]);
}

export function buildPerson(ctx: { base: string; part: (s: string) => string; bone: (s: string) => string; clips?: boolean }, look: PersonLook) {
  // A receita fica no grupo: check_weight e set_person_detail precisam dela.
  find(ctx.base).userData.person = { ...look };
  const detail = detailSpecs[look.detail];
  // Gente baixa tem a cabeça maior em relação ao corpo, e gente alta, menor.
  const grow = 1.2 * (look.height / personDefaults.height) ** -0.4;
  // A altura pedida vale até o alto do cabelo.
  const size = look.height / (toHead(surface(V(0, 1, 0)), grow).y + 0.02 * grow);
  const { mesh, top, joints } = buildBody(look.build, detail);
  buildHead(mesh, top, grow, detail);

  const bones: Record<string, string> = {};
  const at: Record<string, THREE.Vector3> = {};
  const bone = (name: string, parent: string | null, p: THREE.Vector3) => {
    bones[name] = ctx.bone(name);
    at[name] = p;
    const local = p.clone().sub(parent ? at[parent] : V(0, 0, 0)).multiplyScalar(size);
    addBone({ name: bones[name], parent: parent ? bones[parent] : ctx.base, position: local.toArray() as Vec3 });
  };
  bone("hips", null, V(0, 0.93, -0.004));
  bone("spine", "hips", V(0, 1.04, -0.004));
  bone("chest", "spine", V(0, 1.2, -0.006));
  bone("neck", "chest", neckAt);
  bone("head", "neck", headAt);
  for (const [k, s] of [["l", 1], ["r", -1]] as const) {
    const side = (p: THREE.Vector3) => V(p.x * s, p.y, p.z);
    bone(`clavicle_${k}`, "chest", side(V(0.035, 1.405, -0.004)));
    bone(`upper_arm_${k}`, `clavicle_${k}`, side(joints.shoulder));
    bone(`forearm_${k}`, `upper_arm_${k}`, side(joints.elbow));
    bone(`hand_${k}`, `forearm_${k}`, side(joints.wrist));
    bone(`thigh_${k}`, "hips", side(joints.thigh));
    bone(`shin_${k}`, `thigh_${k}`, side(joints.knee));
    bone(`foot_${k}`, `shin_${k}`, side(joints.ankle));
    bone(`toes_${k}`, `foot_${k}`, side(joints.toe));
  }

  const put = (suffix: string, geo: THREE.BufferGeometry, color: string, roughness: number, stuck?: string) => {
    const name = ctx.part(suffix);
    addMesh({ name, parent: ctx.base, geometry: geo.scale(size, size, size), color, roughness });
    if (stuck) bindToBone(name, bones[stuck]);
    find(name).userData.part = suffix;
    return name;
  };
  const shade = (hex: string, k: number) => `#${new THREE.Color(hex).multiplyScalar(k).getHexString()}`;
  const soft = [
    put("pele", mesh.part(["skin"]), look.skin, 0.62),
    put("camisa", mesh.part(["shirt"]), look.shirt, 0.85),
    put("calca", mesh.part(["pants"]), look.pants, 0.88),
    put("sapatos", mesh.part(["shoes"]), look.shoes, 0.6),
    put("solas", mesh.part(["sole"]), shade(look.shoes, 0.35), 0.8),
  ];

  const spot = (p: THREE.Vector3) => toHead(p, grow);
  put("cabelo", buildHair(grow, detail.hair), look.hair, 0.7, "head");
  const ball = (suffix: string, p: THREE.Vector3, r: Vec3, color: string, roughness: number, segments: number) => {
    const name = ctx.part(suffix);
    const q = spot(p).multiplyScalar(size);
    addShape({ name, parent: ctx.base, shape: { type: "sphere", radius: 1, segments }, material: { color, metalness: 0, roughness, flat: false }, position: q.toArray() as Vec3, scale: r.map((v) => v * grow * size) as Vec3 });
    bindToBone(name, bones.head);
    find(name).userData.part = suffix;
  };
  for (const [k, s] of [["e", 1], ["d", -1]] as const) {
    ball(`olho_${k}`, V(0.0325 * s, 0.0, 0.0705), [0.0195, 0.0165, 0.0175], "#f4f1ec", 0.35, detail.eye[0]);
    ball(`iris_${k}`, V(0.0315 * s, -0.0002, 0.0838), [0.0092, 0.0098, 0.005], "#4a3020", 0.25, detail.eye[1]);
    ball(`pupila_${k}`, V(0.0312 * s, -0.0002, 0.0868), [0.005, 0.0054, 0.0026], "#0c0a09", 0.2, detail.eye[2]);
  }
  buildFace({
    faceAt,
    ribbon: (points, thick, place) => ribbon(points, thick, place, detail.line.sides, detail.line.open),
    detail,
    put,
    spot,
    grow,
    size,
    skull: (p) => p.sub(headAt).divideScalar(grow).add(headAt).sub(skull),
    colors: { skin: look.skin, brow: shade(look.hair, 0.85), mouth: shade(look.skin, 0.12) },
    skin: soft[0],
  });

  for (const n of soft) bindSkin(n, bones.hips, 0.5);
  if (ctx.clips !== false) for (const kind of ["idle", "walk", "run"] as const) addReadyAnimation({ root: bones.hips, kind, speed: 1, intensity: 1 });
}
