import * as THREE from "three";
import * as ops from "./meshops.js";

type Vec2 = [number, number];
type Vec3 = [number, number, number];

// Curva por pontos com grossura: cabo, cipó, trilho, chifre, moldura.
export interface CurveSpec {
  type: "curve";
  points: Vec3[];
  mode: "smooth" | "bezier" | "straight";
  radius: number;
  // Multiplica a grossura ao longo da curva: um número por ponto, ou menos números, esticados no comprimento.
  taper?: number[] | null;
  closed?: boolean;
  // Desenho [x, y] do corte; sem ele, o corte é redondo.
  profile?: Vec2[] | null;
  sides: number;
  steps: number;
  ends: "flat" | "round" | "open";
  twist?: number;
}

const MAX_RINGS = 4000;
const deg = THREE.MathUtils.degToRad;

// Pontos por onde a curva passa (na Bezier, sem as alças).
export function anchors(spec: CurveSpec): number[] {
  if (spec.mode !== "bezier") return spec.points.map((_, i) => i);
  return spec.points.map((_, i) => i).filter((i) => i % 3 === 0 && i < spec.points.length);
}

function check(spec: CurveSpec) {
  const n = spec.points?.length ?? 0;
  if (n < 2) throw new Error("A curva precisa de pelo menos 2 pontos");
  if (spec.points.some((p) => p.length !== 3 || p.some((v) => !Number.isFinite(v)))) throw new Error("Cada ponto da curva é [x, y, z]");
  if (spec.mode === "bezier") {
    if (spec.closed ? n % 3 !== 0 || n < 6 : n % 3 !== 1)
      throw new Error(
        spec.closed
          ? `Bezier fechada pede 3 pontos por trecho (ponto, alça, alça), no mínimo 6; vieram ${n}`
          : `Bezier pede ponto, alça, alça, ponto, alça, alça, ponto... (4, 7, 10 pontos); vieram ${n}. Sem alças, use mode "smooth"`,
      );
  } else if (spec.closed && n < 3) throw new Error("Curva fechada precisa de pelo menos 3 pontos");
  if (!(spec.radius > 0)) throw new Error("A grossura (radius) precisa ser maior que zero");
  if (spec.taper?.some((v) => !(v >= 0))) throw new Error("Os números de taper não podem ser negativos");
  if (spec.taper && !spec.taper.some((v) => v > 0)) throw new Error("taper todo em zero deixa a curva sem grossura");
  if (spec.profile) {
    if (spec.profile.length < 3) throw new Error("O perfil desenhado precisa de pelo menos 3 pontos [x, y]");
    if (Math.abs(THREE.ShapeUtils.area(spec.profile.map(([x, y]) => new THREE.Vector2(x, y)))) < 1e-10) throw new Error("O perfil desenhado não tem área: os pontos estão em linha");
    if (spec.ends === "round") throw new Error('Ponta "round" só vale pro perfil redondo; com perfil desenhado use "flat"');
  }
}

export interface Sample {
  p: THREE.Vector3;
  // Grossura relativa neste lugar.
  r: number;
}

// Pontos ao longo do caminho, na ordem. Fechada: o último não repete o primeiro.
export function samples(spec: CurveSpec, thin = true): Sample[] {
  check(spec);
  const pts = spec.points.map((p) => new THREE.Vector3(...p));
  const steps = spec.mode === "straight" ? 1 : Math.max(1, Math.min(64, Math.round(spec.steps)));
  const stops = anchors(spec).length;
  const spans = spec.closed ? stops : stops - 1;
  const at = (span: number, t: number): THREE.Vector3 => {
    if (spec.mode === "bezier") {
      const [a, b, c, d] = [0, 1, 2, 3].map((k) => pts[(span * 3 + k) % pts.length]);
      return new THREE.CubicBezierCurve3(a, b, c, d).getPoint(t);
    }
    if (spec.mode === "straight") return pts[span].clone().lerp(pts[(span + 1) % pts.length], t);
    return smooth!.getPoint((span + t) / spans);
  };
  const smooth = spec.mode === "smooth" ? new THREE.CatmullRomCurve3(pts, Boolean(spec.closed), "centripetal") : null;
  const taper = spec.taper?.length ? spec.taper : [1];
  const width = (span: number, t: number) => {
    if (taper.length === 1) return taper[0];
    // Fechada com um número por ponto: o último trecho volta pro primeiro.
    const wrap = spec.closed && taper.length === stops;
    const f = ((span + t) / spans) * (wrap ? taper.length : taper.length - 1);
    const i = Math.min(Math.floor(f), taper.length - (wrap ? 1 : 2));
    const k = f - i;
    const s = spec.mode === "straight" ? k : k * k * (3 - 2 * k);
    return taper[i] + (taper[(i + 1) % taper.length] - taper[i]) * s;
  };
  if (spans * steps > MAX_RINGS) throw new Error(`Curva com ${spans * steps} divisões passa do limite de ${MAX_RINGS}: diminua steps`);
  const all: Sample[] = [];
  for (let s = 0; s < spans; s++)
    for (let k = 0; k < steps; k++) all.push({ p: at(s, k / steps), r: width(s, k / steps) });
  if (!spec.closed) all.push({ p: at(spans - 1, 1), r: width(spans - 1, 1) });
  const size = new THREE.Box3().setFromPoints(all.map((a) => a.p)).getSize(new THREE.Vector3()).length();
  const far = all.filter((a, i) => i === 0 || a.p.distanceTo(all[i - 1].p) > size * 1e-6);
  if (spec.closed && far.length > 2 && far[0].p.distanceTo(far[far.length - 1].p) < size * 1e-6) far.pop();
  if (size < 1e-9 || far.length < 2) throw new Error("Os pontos da curva estão todos no mesmo lugar");
  if (!thin || spec.twist || spec.mode === "straight") return far;
  // Trecho reto e sem mudar de grossura não precisa de anel no meio.
  const kept = [far[0]];
  for (let i = 1; i < far.length; i++) {
    const last = kept[kept.length - 1];
    const next = far[i + 1] ?? (spec.closed ? far[0] : null);
    if (!next) {
      kept.push(far[i]);
      break;
    }
    const [d1, d2] = [far[i].p.clone().sub(last.p), next.p.clone().sub(far[i].p)];
    const t = d1.length() / (d1.length() + d2.length());
    if (d1.angleTo(d2) > deg(2.5) || Math.abs(last.r + (next.r - last.r) * t - far[i].r) > 0.012) kept.push(far[i]);
  }
  return kept.length >= (spec.closed ? 3 : 2) ? kept : far;
}

export interface Frame {
  p: THREE.Vector3;
  r: number;
  // Pra onde a curva vai, o lado direito e o lado de cima neste lugar.
  forward: THREE.Vector3;
  side: THREE.Vector3;
  up: THREE.Vector3;
  // Na quina, o corte estica nesta direção pra grossura não afinar.
  miter: THREE.Vector3;
  stretch: number;
}

// Moldura em cada ponto. standing: o lado de cima fica o mais vertical possível (trilho, cerca); senão acompanha sem torcer (cabo).
export function frames(list: Sample[], closed: boolean, standing: boolean, twist = 0): Frame[] {
  const n = list.length;
  const dir = (i: number) => list[(i + 1) % n].p.clone().sub(list[i].p).normalize();
  const Y = new THREE.Vector3(0, 1, 0);
  const out: Frame[] = [];
  let up: THREE.Vector3 | null = null;
  for (let i = 0; i < n; i++) {
    const before = i > 0 ? dir(i - 1) : closed ? dir(n - 1) : dir(0);
    const after = i < n - 1 || closed ? dir(i) : before;
    const forward = before.clone().add(after);
    if (forward.lengthSq() < 1e-8) forward.copy(after);
    forward.normalize();
    const miter = before.clone().sub(after);
    const bend = miter.length() / 2;
    const stretch = Math.min(3, 1 / Math.max(1e-3, Math.sqrt(Math.max(0, 1 - bend * bend))));
    if (bend > 1e-6) miter.addScaledVector(forward, -miter.dot(forward)).normalize();
    else miter.set(0, 0, 0);
    let next: THREE.Vector3;
    const flat = Y.clone().addScaledVector(forward, -forward.y);
    if (!up) next = flat.lengthSq() > 1e-3 ? flat : new THREE.Vector3(0, 0, -1).addScaledVector(forward, forward.z);
    else if (standing && flat.lengthSq() > 0.01) next = flat;
    else {
      const turned: THREE.Vector3 = up.clone().applyQuaternion(new THREE.Quaternion().setFromUnitVectors(out[i - 1].forward, forward));
      next = turned.addScaledVector(forward, -turned.dot(forward));
    }
    up = next.normalize();
    out.push({ p: list[i].p, r: list[i].r, forward, up: up.clone(), side: forward.clone().cross(up), miter, stretch });
  }
  // Volta fechada: a sobra de giro do cabo é repartida por todos os anéis.
  let extra = deg(twist);
  if (closed && !standing) {
    const [a, z] = [out[0], out[n - 1]];
    const back = z.up.clone().applyQuaternion(new THREE.Quaternion().setFromUnitVectors(z.forward, a.forward));
    extra += Math.atan2(back.dot(a.side), back.dot(a.up));
  }
  if (extra)
    out.forEach((f, i) => {
      const q = new THREE.Quaternion().setFromAxisAngle(f.forward, (-extra * i) / (closed ? n : n - 1));
      f.up.applyQuaternion(q);
      f.side.applyQuaternion(q);
    });
  return out;
}

export function buildCurve(spec: CurveSpec): THREE.BufferGeometry {
  const closed = Boolean(spec.closed);
  const rings = frames(samples(spec), closed, Boolean(spec.profile), spec.twist ?? 0);
  const sides = Math.max(3, Math.min(64, Math.round(spec.sides)));
  const outline: Vec2[] = spec.profile
    ? spec.profile.map((p) => [...p] as Vec2)
    : Array.from({ length: sides }, (_, i) => [Math.cos((i / sides) * Math.PI * 2 + (sides === 4 ? Math.PI / 4 : 0)) * spec.radius, Math.sin((i / sides) * Math.PI * 2 + (sides === 4 ? Math.PI / 4 : 0)) * spec.radius] as Vec2);
  const flatOutline = outline.map(([x, y]) => new THREE.Vector2(x, y));
  if (THREE.ShapeUtils.area(flatOutline) < 0) {
    outline.reverse();
    flatOutline.reverse();
  }
  const m = outline.length;
  if (rings.length * m > 200_000) throw new Error("Curva pesada demais: diminua steps, sides ou os pontos do perfil");
  const pos: number[] = [];
  const index: number[] = [];
  const v = new THREE.Vector3();
  const put = (f: Frame, center: THREE.Vector3, k: number): number => {
    if (k <= 1e-6) {
      pos.push(center.x, center.y, center.z);
      return pos.length / 3 - 1;
    }
    for (const [x, y] of outline) {
      v.set(0, 0, 0).addScaledVector(f.side, x * k).addScaledVector(f.up, y * k);
      if (f.stretch > 1) v.addScaledVector(f.miter, v.dot(f.miter) * (f.stretch - 1));
      pos.push(center.x + v.x, center.y + v.y, center.z + v.z);
    }
    return -(pos.length / 3 - m) - 1;
  };
  // Anel: número negativo guarda onde ele começa; positivo é um ponto só (ponta fina).
  const at = (ring: number, i: number) => (ring >= 0 ? ring : -ring - 1 + (i % m));
  const join = (a: number, b: number) => {
    if (a >= 0 && b >= 0) return;
    for (let i = 0; i < m; i++) {
      if (a < 0) index.push(at(a, i + 1), at(a, i), at(b, i));
      if (b < 0) index.push(at(a, i + 1), at(b, i), at(b, i + 1));
    }
  };
  const round = spec.ends === "round" && !spec.profile && !closed;
  const chain: number[] = [];
  const cap = (f: Frame, sign: number) => {
    const arc = Math.max(2, Math.round(sides / 4));
    const list: number[] = [];
    for (let k = 1; k <= arc; k++) {
      const a = (k / arc) * (Math.PI / 2);
      list.push(put(f, f.p.clone().addScaledVector(f.forward, sign * Math.sin(a) * spec.radius * f.r), k === arc ? 0 : Math.cos(a) * f.r));
    }
    return list;
  };
  const [first, last] = [rings[0], rings[rings.length - 1]];
  if (round && first.r > 1e-6) chain.push(...cap(first, -1).reverse());
  for (const f of rings) chain.push(put(f, f.p, f.r));
  if (round && last.r > 1e-6) chain.push(...cap(last, 1));
  for (let i = 0; i + 1 < chain.length; i++) join(chain[i], chain[i + 1]);
  if (closed) join(chain[chain.length - 1], chain[0]);
  else if (spec.ends !== "open") {
    const tris = THREE.ShapeUtils.triangulateShape(flatOutline, []);
    const [a, z] = [chain[0], chain[chain.length - 1]];
    for (const [i, j, k] of tris) {
      if (a < 0) index.push(at(a, i), at(a, j), at(a, k));
      if (z < 0) index.push(at(z, i), at(z, k), at(z, j));
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  // Cano liso em volta, com quina viva nas pontas retas e nas dobras fortes.
  return ops.creased(geo, spec.profile || sides <= 4 ? 35 : Math.max(40, 360 / sides + 4));
}

// Anda na curva pela distância: devolve a moldura em cada distância pedida.
export function walk(spec: CurveSpec, standing: boolean): { length: number; at: (d: number) => { p: THREE.Vector3; forward: THREE.Vector3; up: THREE.Vector3 } } {
  const list = samples({ ...spec, steps: Math.max(spec.steps, 24) }, false);
  const closed = Boolean(spec.closed);
  const fr = frames(list, closed, standing, spec.twist ?? 0);
  const n = list.length;
  const run = [0];
  for (let i = 1; i < n + (closed ? 1 : 0); i++) run.push(run[i - 1] + list[i % n].p.distanceTo(list[i - 1].p));
  const length = run[run.length - 1];
  return {
    length,
    at(d) {
      d = closed ? ((d % length) + length) % length : Math.min(length, Math.max(0, d));
      let i = 0;
      let j = run.length - 1;
      while (j - i > 1) {
        const mid = (i + j) >> 1;
        if (run[mid] <= d) i = mid;
        else j = mid;
      }
      const t = (d - run[i]) / Math.max(1e-12, run[i + 1] - run[i]);
      const [a, b] = [fr[i], fr[(i + 1) % n]];
      // Curva quebrada: no meio do trecho vale a direção dele, e só na quina a média das duas.
      const forward = spec.mode === "straight" && t > 1e-4 && t < 1 - 1e-4 ? b.p.clone().sub(a.p).normalize() : a.forward.clone().lerp(b.forward, t).normalize();
      const up = a.up.clone().lerp(b.up, t);
      up.addScaledVector(forward, -up.dot(forward)).normalize();
      return { p: a.p.clone().lerp(b.p, t), forward, up };
    },
  };
}

// O que a lista da cena conta de uma curva ou de uma fila.
export function describeCurve(obj: THREE.Object3D, scene: THREE.Object3D): string[] {
  const spec = obj.userData.spec as CurveSpec | undefined;
  const along = obj.userData.along as { curve: string } | undefined;
  if (along) return [`fila na curva ${scene.getObjectByProperty("uuid", along.curve)?.name ?? "(apagada)"}`];
  if ((spec?.type as string) === "text") return [`escrito ${JSON.stringify((spec as unknown as { text: string }).text)}`];
  if (spec?.type !== "curve") return [];
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const shown = spec.points.slice(0, 12).map((p) => `[${p.map(round).join(",")}]`);
  return [`${spec.points.length} pontos (${spec.mode}${spec.closed ? ", fechada" : ""}) ${shown.join(" ")}${spec.points.length > 12 ? " ..." : ""}`, `raio ${round(spec.radius)}`];
}
