// Confere a cena: peças que se atravessam, soltas no ar, afundadas no chão e faces no mesmo plano.
// O que é encaixe normal e o que é erro se decide aqui; as contas de malha ficam em fit.ts.
import * as THREE from "three";
import { boxesTouch, Body, center, clear, exit, gapTo, samePlane, shared, weld, weldGeometry, type Exit, type V3 } from "./fit.js";
import { posedMatrices, rootBone, skinRegions, type Region } from "./fit-rig.js";
import type { FitCase, FitReport } from "./fit-types.js";
import { asShown, shownGeometry } from "./modifiers.js";
import { animations, find, scene } from "./scene.js";
import { shapesOf, withShapes } from "./shapes.js";

interface Item {
  id: number;
  o: THREE.Object3D;
  name: string;
  body: Body;
  bone: THREE.Bone | null;
  root: THREE.Bone | null;
  region: Region | null;
  ground: boolean;
  leafy: boolean;
  // Vidro, água, chama: atravessar é normal.
  thin: boolean;
  look: string;
}

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const named = (o: THREE.Object3D, re: RegExp) => re.test(` ${plain(o.name).replace(/[^a-z]+/g, " ")} `);
const LEAFY = / (folhas?|folhagem|copas?|galhos?|arbustos?|moitas?|gramas?|capim|mato|musgo|flor(es)?|petalas?|raiz(es)?|leaf|leaves|foliage|canopy|branch(es)?|bush(es)?|grass|moss|flowers?|ivy|hera|vinhas?|cipos?|roots?) /;
const GROUND = / (chao|piso|terreno|solo|terra|relevo|morro|colina|barrancos?|margem|margens|areia|estrada|rua|calcada|trilha|clareira|gramado|assoalho|ground|floor|terrain|road|path|dirt|sand|hill|island|ilha|neve|snow) /;
const AIRY = / (nuvem|nuvens|passaros?|aves?|lua|sol|estrelas?|fumaca|vapor|chamas?|fogo|faiscas?|brasas?|baloes|balao|particulas?|magia|raios?|brilho|poeira|clouds?|birds?|moon|sun|stars?|smoke|flames?|fire|sparks?|magic|flutu[a-z]*|voa[a-z]*|float[a-z]*|fly[a-z]*) /;
const PLANTED = / (arvores?|pinheiros?|troncos?|pedras?|rochas?|rochedos?|cogumelos?|postes?|estacas?|cercas?|mour(ao|oes)|placas?|toras?|lenhas?|fogueiras?|colunas?|pilar(es)?|fundac[a-z]*|tree|pine|rocks?|stones?|boulders?|mushrooms?|posts?|stakes?|fences?|pillars?|columns?|logs?|cristal|cristais|crystals?) /;
const HOLD = / (hands?|mao|maos|wrist|pulso|punho|palm|palma) /;

const isMesh = (o: THREE.Object3D): o is THREE.Mesh => o instanceof THREE.Mesh;

function collect(): Item[] {
  scene.updateMatrixWorld(true);
  const items: Item[] = [];
  const soft: THREE.Mesh[] = [];
  const points = new Map<THREE.Mesh, Float32Array>();
  const add = (o: THREE.Object3D, from: THREE.Mesh, name: string, body: Body, bone: THREE.Bone | null, region: Region | null) => {
    const m = [from.material].flat()[0] as THREE.MeshStandardMaterial;
    const lit = m.emissive && m.emissive.getHex() !== 0;
    const look = m.userData ?? {};
    items.push({
      id: items.length, o, name, body, bone, region,
      root: bone && rootBone(bone),
      ground: !bone && (named(from, GROUND) || isFlat(from, body)),
      leafy: named(from, LEAFY),
      thin: m.transparent || m.opacity < 1 || named(from, AIRY) || (lit && !body.closed),
      look: [m.color.getHexString(), m.emissive?.getHexString(), m.metalness, m.roughness, JSON.stringify([look.texture, look.smart, look.pictures])].join("|"),
    });
  };
  asShown(scene, () => {
    scene.traverse((o) => {
      if (!isMesh(o) || o.userData.decal || !o.geometry.getAttribute("position")) return;
      const geo = shownGeometry(o);
      const raw = expressed(o, geo);
      const inSkin = o.userData.skin && !o.userData.bone && scene.getObjectByName(o.userData.skin.root) instanceof THREE.Bone;
      if (inSkin) {
        points.set(o, toWorld(raw ?? geo.getAttribute("position").array, o.matrixWorld));
        soft.push(o);
        return;
      }
      const w = raw ? weld(raw, geo.index?.array ?? null) : weldGeometry(geo);
      if (!w.tris.length) return;
      const e = o.matrixWorld.elements;
      const body = new Body(toWorld(w.pos, o.matrixWorld), w.tris, w.closed, [[e[0], e[1], e[2]], [e[4], e[5], e[6]], [e[8], e[9], e[10]]]);
      const b = o.userData.bone ? scene.getObjectByName(o.userData.bone) : boneAbove(o);
      add(o, o, o.name, body, b instanceof THREE.Bone ? b : null, null);
    });
    if (soft.length) for (const r of skinRegions(soft, points)) add(r.bone, soft[0], r.bone.name, r.body, r.bone, r);
  });
  return items;
}

function boneAbove(o: THREE.Object3D): THREE.Object3D | null {
  for (let p = o.parent; p; p = p.parent) if (p instanceof THREE.Bone) return p;
  return null;
}

function expressed(o: THREE.Mesh, src: THREE.BufferGeometry): Float32Array | null {
  if (!shapesOf(o).some((s) => s.value)) return null;
  return withShapes(o, () => {
    const pos = Float32Array.from(src.getAttribute("position").array);
    const deltas = (o.geometry as THREE.BufferGeometry).morphAttributes.position ?? [];
    deltas.forEach((d, k) => {
      const v = o.morphTargetInfluences?.[k] ?? 0;
      if (v) for (let i = 0; i < pos.length; i++) pos[i] += d.array[i] * v;
    });
    return pos;
  });
}

function toWorld(pos: ArrayLike<number>, m: THREE.Matrix4, out: Float32Array = new Float32Array(pos.length)): Float32Array {
  const e = m.elements;
  for (let i = 0; i < pos.length; i += 3) {
    const [x, y, z] = [pos[i], pos[i + 1], pos[i + 2]];
    out[i] = e[0] * x + e[4] * y + e[8] * z + e[12];
    out[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    out[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
  return out;
}

// Plano deitado e largo é chão mesmo sem ter nome de chão.
function isFlat(o: THREE.Mesh, b: Body): boolean {
  if (o.userData.spec?.type !== "plane" && o.userData.base !== "plane") return false;
  const [x, y, z] = [0, 1, 2].map((c) => b.hi[c] - b.lo[c]);
  return y < Math.min(x, z) * 0.3 && Math.max(x, z) > 2;
}

// Marcas de "é de propósito". Cada objeto marcado ganha um número que vai junto quando ele é copiado,
// renomeado, salvo ou desfeito, então a cópia da dupla continua marcada.
interface Mark {
  id: string;
  ok: string[];
}
const ALONE = "*";
const markOf = (o: THREE.Object3D) => o.userData.fit as Mark | undefined;
// Objeto novo: o histórico de desfazer guarda o antigo. O número fica mesmo sem marcas, porque uma cópia pode apontar pra ele.
function setMark(o: THREE.Object3D, m: Mark) {
  o.userData = { ...o.userData, fit: m };
}

export function allowFit(a: string, b: string | undefined, on: boolean) {
  const A = find(a);
  const B = b === undefined ? null : find(b);
  if (A === B) throw new Error("Passe duas peças diferentes, ou só a primeira pra aceitar que ela fique solta ou enterrada");
  for (let p = B?.parent; p; p = p.parent) if (p === A) throw new Error(`"${b}" está dentro de "${a}"`);
  for (let p = B && A.parent; p; p = p.parent) if (p === B) throw new Error(`"${a}" está dentro de "${b}"`);
  const mark = (o: THREE.Object3D) => markOf(o) ?? { id: THREE.MathUtils.generateUUID().slice(0, 8), ok: [] };
  const [ma, mb] = [mark(A), B ? mark(B) : { id: ALONE, ok: [] }];
  if (!on && !ma.ok.includes(mb.id)) throw new Error(`Não havia marca em "${a}"${b ? ` com "${b}"` : ""}`);
  const next = (m: Mark, id: string) => ({ id: m.id, ok: [...m.ok.filter((x) => x !== id), ...(on ? [id] : [])] });
  setMark(A, next(ma, mb.id));
  if (B) setMark(B, next(mb, ma.id));
}

// A peça e os grupos em volta dela. Osso não vale pelos de cima: marcar o braço não marca a mão.
function chain(i: Item): THREE.Object3D[] {
  const out = [i.o];
  for (let p = i.o.parent; p && p !== scene; p = p.parent) if (!(p instanceof THREE.Bone)) out.push(p);
  if (i.bone && !out.includes(i.bone)) out.push(i.bone);
  return out;
}
function allowed(a: Item, b: Item): boolean {
  // No mesmo corpo, aceitar a mão na coxa aceita o pulso e o quadril ali do lado.
  const body = Boolean(a.root && a.root === b.root);
  const around = (i: Item) => (body ? [i.bone!.parent!, ...i.bone!.children].filter((o) => o instanceof THREE.Bone) : []);
  const [ma, mb] = [a, b].map((i) => [...chain(i), ...around(i)].flatMap((o) => markOf(o) ?? []));
  const knows = (x: Mark[], y: Mark[]) => x.some((m) => m.ok.some((id) => y.some((n) => n.id === id)));
  return knows(ma, mb) || knows(mb, ma);
}
const alone = (i: Item) => chain(i).some((o) => markOf(o)?.ok.includes(ALONE));

// Quem é objeto inteiro e quem é pedaço: duas peças só são comparadas quando estão em objetos diferentes.
class Tree {
  private places = new Map<THREE.Object3D, boolean>();
  constructor(readonly level: THREE.Object3D, private items: Item[]) {}
  // Grupo com chão dentro é um lugar (quarto, clareira), não um objeto: o que está nele se compara.
  private place(g: THREE.Object3D): boolean {
    let hit = this.places.get(g);
    if (hit === undefined) this.places.set(g, (hit = g === this.level || this.items.some((i) => i.ground && i.o.parent === g)));
    return hit;
  }
  private path(i: Item): THREE.Object3D[] {
    const out: THREE.Object3D[] = [i.o];
    for (let p = i.o.parent; p; p = p.parent) out.unshift(p);
    return out;
  }
  // O objeto inteiro de onde a peça vem.
  unit(i: Item): THREE.Object3D {
    const path = this.path(i);
    let k = path.indexOf(this.level) + 1;
    while (k < path.length - 1 && this.place(path[k])) k++;
    return path[k] instanceof THREE.Bone ? rootBone(path[k]) : path[k];
  }
}
const solid = (o: THREE.Object3D) => isMesh(o);

interface Found {
  a: Item;
  b: Item;
  x: Exit;
  at: V3;
  time?: number;
}

// Ossos vizinhos sempre se encostam na junta.
const related = (a: THREE.Bone, b: THREE.Bone) => a === b || a.parent === b || b.parent === a;

// Quantos ossos separam um do outro.
function steps(a: THREE.Bone, b: THREE.Bone): number {
  const up: THREE.Object3D[] = [];
  for (let p: THREE.Object3D | null = a; p instanceof THREE.Bone; p = p.parent) up.push(p);
  let n = 0;
  for (let p: THREE.Object3D | null = b; p instanceof THREE.Bone; p = p.parent, n++) if (up.includes(p)) return n + up.indexOf(p);
  return Infinity;
}

// Quanto da peça, medida da junta até a ponta, está dentro da outra. Na raiz do braço é normal; no braço todo, não.
function pastJoint(x: Item, joint: THREE.Vector3, pts: number[]): number {
  const far = (p: ArrayLike<number>) => {
    let m = 0;
    for (let i = 0; i < p.length; i += 3) m = Math.max(m, Math.hypot(p[i] - joint.x, p[i + 1] - joint.y, p[i + 2] - joint.z));
    return m;
  };
  return far(pts) / (far(x.body.pos) || 1);
}

// Encaixe de ponta: só o começo ou o fim da peça comprida entra na outra (cabo na guarda, prego na tábua, galho no tronco).
function plugged(a: Body, pts: number[]): boolean {
  const sides = (a.axes.length ? a.axes : ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as V3[])).map((d) => {
    const l = Math.hypot(...d) || 1;
    const u: V3 = [d[0] / l, d[1] / l, d[2] / l];
    const [p, q] = a.span(u);
    return { u, p, l: q - p };
  });
  const [long, next] = sides.sort((x, y) => y.l - x.l);
  if (long.l < next.l * 2.2) return false;
  let [m, n] = [Infinity, -Infinity];
  for (let i = 0; i < pts.length; i += 3) {
    const v = (pts[i] * long.u[0] + pts[i + 1] * long.u[1] + pts[i + 2] * long.u[2] - long.p) / long.l;
    m = Math.min(m, v);
    n = Math.max(n, v);
  }
  return n - m < 0.4 && (m < 0.04 || n > 0.96);
}

// Peças soltas com o mesmo começo de nome (barraca_lona, barraca_estaca) são do mesmo objeto; cadeira_1 e cadeira_2, não.
function kin(a: string, b: string): boolean {
  const [x, y] = [a.split("_"), b.split("_")];
  return x.length > 1 && y.length > 1 && x[0] === y[0] && ![x, y].some((p) => /^[\d.]+$/.test(p[1]));
}

// Três ou mais iguais entrando igual na mesma peça (pintas no chapéu, pedras na fogueira) é desenho, não descuido.
const family = (s: string) => plain(s).replace(/(\.\d+)|( \(.*\))|([_ -]?(m?\d+|[lred]|esq|dir|left|right))+$/g, "");
function sets(found: Found[], single: (i: Item) => boolean): Found[] {
  const same = new Map<string, Found[]>();
  for (const f of found) {
    if (f.a.root || f.b.root || !single(f.a) || !single(f.b)) continue;
    const k = `${family(f.a.name)}|${f.b.id}`;
    same.set(k, [...(same.get(k) ?? []), f]);
  }
  const drop = new Set<Found>();
  for (const g of same.values()) {
    const deep = g.map((f) => f.x.depth / f.a.body.size).sort((p, q) => p - q);
    const mid = deep[deep.length >> 1];
    if (g.length > 2) for (const f of g) if (f.x.depth / f.a.body.size < mid * 1.6) drop.add(f);
  }
  return found.filter((f) => !drop.has(f));
}

// No mesmo eixo (miolo na casca, aro no barril): dentro de um objeto só, é encaixe.
function coaxial(a: Body, b: Body): boolean {
  const off = [0, 1, 2].map((c) => Math.abs(a.lo[c] + a.hi[c] - b.lo[c] - b.hi[c]) / 2).sort((x, y) => x - y);
  return off[1] < b.size * 0.015;
}

export interface FitAsk {
  target?: string;
  animation?: string;
  time?: number;
  limit?: number;
}

const rest = () => new Promise<void>((r) => setImmediate(r));

export async function checkFit({ target, animation, time }: FitAsk): Promise<FitReport> {
  const goal = target === undefined ? null : find(target);
  const clip = animation === undefined ? null : animations.get(animation);
  if (clip === undefined) throw new Error(`Não existe animação chamada "${animation}". Há: ${[...animations.keys()].join(", ") || "nenhuma"}`);
  if (time !== undefined && !clip) throw new Error("time precisa de animation");
  // Tudo que depende da cena é lido de uma vez: ela pode mudar enquanto a conta é feita aos pedaços.
  let clock = performance.now();
  const items = collect();
  if (!items.length) throw new Error("A cena está vazia");
  const frames = clip ? times(clip, time).map((t) => ({ t, at: posedMatrices(clip, t) })) : null;
  const inGoal = (i: Item) => !goal || i.o === goal || Boolean(goal.getObjectById(i.o.id));
  // Grupo: as peças dele entre si. Peça só, ou personagem: ela com a cena toda.
  const level = goal && !isMesh(goal) && !(goal instanceof THREE.Bone) && !items.some((i) => i.root && inGoal(i)) ? goal : scene;
  const pool = level === goal ? items.filter(inGoal) : items;
  if (!items.some(inGoal)) throw new Error(`"${target}" não tem peças pra conferir`);
  const tree = new Tree(level, pool);
  const unit = new Map(pool.map((i) => [i, tree.unit(i)]));
  const wanted = (a: Item, b: Item) => level === goal || !goal || inGoal(a) || inGoal(b);
  const breathe = async () => {
    if (performance.now() - clock < 40) return;
    await rest();
    clock = performance.now();
  };

  const tall = new Map<THREE.Bone, number>();
  for (const i of pool) if (i.root && !tall.has(i.root)) {
    const own = pool.filter((k) => k.root === i.root);
    tall.set(i.root, Math.max(...[0, 1, 2].map((c) => Math.max(...own.map((k) => k.body.hi[c])) - Math.min(...own.map((k) => k.body.lo[c])))));
  }
  const joints = new Map(pool.flatMap((i) => (i.bone ? [[i.bone, new THREE.Vector3().setFromMatrixPosition(i.bone.matrixWorld)] as const] : [])));

  // Quanto precisa entrar pra virar aviso, ou null se a dupla nem conta.
  const limitOf = (a: Item, b: Item, posed: boolean): number | null => {
    if (a.thin || b.thin || allowed(a, b)) return null;
    if (a.root && a.root === b.root) {
      if (a.bone === b.bone || (related(a.bone!, b.bone!) && (a.region || b.region)) || a.region?.sewn.has(b.bone!)) return null;
      // Perto da junta (axila, virilha) a pele se aperta mesmo: só conta quando é muito.
      return tall.get(a.root)! * (a.region && b.region && steps(a.bone!, b.bone!) < 4 ? 0.025 : 0.008);
    }
    const [ua, ub] = [unit.get(a)!, unit.get(b)!];
    if (ua === ub) return posed && (a.root || b.root) ? Math.max(0.01, Math.min(a.body.size, b.body.size) * 0.05) : null;
    if (a.ground || b.ground || a.leafy || b.leafy) return null;
    if (level !== goal && solid(ua) && solid(ub) && kin(ua.name, ub.name)) return null;
    // O que está na mão.
    for (const [h, o] of [[a, b], [b, a]]) if (h.bone && named(h.bone, HOLD) && !o.root) return null;
    return Math.min(0.015, Math.max(0.003, Math.min(sizeOf(ua), sizeOf(ub)) * 0.02));
  };
  const sizes = new Map<THREE.Object3D, number>();
  const sizeOf = (u: THREE.Object3D) => {
    let s = sizes.get(u);
    if (s === undefined) {
      const box = new THREE.Box3();
      for (const i of pool) if (unit.get(i) === u) box.expandByPoint(new THREE.Vector3(...i.body.lo)).expandByPoint(new THREE.Vector3(...i.body.hi));
      sizes.set(u, (s = box.getSize(new THREE.Vector3()).length()));
    }
    return s;
  };
  const look = (a: Item, b: Item, limit: number, over = -1): Found | null => {
    if (a.body.size > b.body.size) [a, b] = [b, a];
    const pts = shared(a.body, b.body);
    if (!pts) return null;
    if (a.root && a.root === b.root && related(a.bone!, b.bone!)) {
      const child = a.bone!.parent === b.bone ? a : b;
      if (pastJoint(child, joints.get(child.bone!)!, pts) < 0.55) return null;
    } else if (solid(unit.get(a)!) && solid(unit.get(b)!) && (plugged(a.body, pts) || plugged(b.body, pts) || (level === goal && coaxial(a.body, b.body)))) return null;
    const x = exit(a.body, b.body, pts, over);
    return x && x.depth > limit ? { a, b, x, at: center(pts) } : null;
  };

  const found = new Map<string, Found>();
  const keep = (f: Found) => {
    const k = `${Math.min(f.a.id, f.b.id)}|${Math.max(f.a.id, f.b.id)}`;
    if (!found.has(k) || found.get(k)!.x.depth < f.x.depth) found.set(k, f);
  };
  const cases: FitCase[] = [];
  if (!frames) {
    const close: [Item, Item][] = [];
    for (const [a, b] of near(pool, 0.02)) {
      close.push([a, b]);
      const limit = wanted(a, b) ? limitOf(a, b, false) : null;
      const f = limit === null ? null : look(a, b, limit);
      if (f) keep(f);
      await breathe();
    }
    for (const c of await flicker(close.filter(([a, b]) => wanted(a, b)), pool, breathe)) cases.push(c);
    // Quem segura uma peça do grupo pode estar fora dele.
    const all = pool === items ? close : [...near(items, 0.02)];
    const whole = new Tree(scene, items);
    const whose = pool === items ? unit : new Map(items.map((i) => [i, whole.unit(i)]));
    for (const c of await loose(items, all, whose, inGoal, breathe)) cases.push(c);
    cases.push(...sunk(items, whose, inGoal, tall));
  } else {
    const before = new Map<string, number>();
    const thinnest = new Map<string, number>();
    const feet = new Map<string, FitCase>();
    const still = pool.map((i) => i.body);
    for (const { t, at } of frames) {
      const moving = pool.filter((i) => (i.bone ? at.has(i.bone) : at.has(i.o)));
      for (const i of moving) {
        if (i.region) i.region.pose(at);
        else {
          const from = i.bone ?? i.o;
          const m = at.get(from)!.clone().multiply(from.matrixWorld.clone().invert());
          const src = still[pool.indexOf(i)];
          if (i.body === src) i.body = new Body(src.pos.slice(), src.tris, src.closed, src.axes);
          toWorld(src.pos, m, i.body.pos);
          i.body.moved();
        }
      }
      for (const b of joints.keys()) joints.get(b)!.setFromMatrixPosition(at.get(b) ?? b.matrixWorld);
      const go = new Set(moving);
      for (const [a, b] of near(pool, 0, go)) {
        const limit = wanted(a, b) ? limitOf(a, b, true) : null;
        if (limit === null) continue;
        const k = `${a.id}|${b.id}`;
        // Só interessa o pior instante de cada dupla.
        const f = look(a, b, limit, Math.max(limit * 0.6, thinnest.get(k) ?? 0));
        if (f) thinnest.set(k, f.x.thin);
        // O que já se atravessa parado é do modelo, não da animação.
        if (f && !before.has(k)) before.set(k, a.root === b.root || unit.get(a) === unit.get(b) ? restDepth(a, b) : 0);
        if (f && f.x.depth - before.get(k)! > limit) keep({ ...f, time: t });
        await breathe();
      }
      for (const c of sunk(pool.filter((i) => i.root), unit, inGoal, tall, pool)) if (!feet.has(c.a) || feet.get(c.a)!.cm < c.cm) feet.set(c.a, { ...c, time: t });
    }
    cases.push(...feet.values());
    // A pele volta pro repouso pra medir o que já existia.
    function restDepth(a: Item, b: Item): number {
      const [pa, pb] = [restBody(a), restBody(b)];
      const pts = shared(pa, pb);
      return pts ? exit(pa, pb, pts).depth : 0;
    }
    function restBody(i: Item): Body {
      if (!i.region) return still[pool.indexOf(i)];
      let r = calm.get(i);
      if (!r) {
        const now = i.body.pos.slice();
        i.region.pose(new Map());
        r = new Body(i.body.pos.slice(), i.body.tris, i.body.closed);
        calm.set(i, r);
        i.body.pos.set(now);
        i.body.moved();
      }
      return r;
    }
  }
  cases.unshift(...(await gather(sets([...found.values()], (i) => solid(unit.get(i)!)), pool, unit, breathe)));
  cases.sort((a, b) => weightOf(b) - weightOf(a));
  const inside = [...new Set(unit.values())].filter((u) => !isMesh(u) && !(u instanceof THREE.Bone) && pool.filter((i) => unit.get(i) === u).length > 1 && !pool.some((i) => i.root && unit.get(i) === u)).map((u) => u.name);
  return { cases, pieces: items.filter(inGoal).length, inside, ...(frames ? { frames: frames.length } : {}) };
}
const calm = new WeakMap<Item, Body>();
const weightOf = (c: FitCase) => c.cm / (c.kind === "plane" ? 1000 : c.kind === "air" ? 3 : 1);

function times(clip: THREE.AnimationClip, time?: number): number[] {
  if (time !== undefined) return [Math.min(time, clip.duration)];
  const n = Math.min(32, Math.max(6, Math.ceil(clip.duration * 15)));
  return Array.from({ length: n }, (_, i) => (i / (n - 1)) * clip.duration);
}

// Duplas com as caixas encostadas, varrendo em x.
function* near(items: Item[], gap: number, go?: Set<Item>): Generator<[Item, Item]> {
  const list = [...items].sort((a, b) => a.body.lo[0] - b.body.lo[0]);
  for (let i = 0; i < list.length; i++)
    for (let k = i + 1; k < list.length && list[k].body.lo[0] <= list[i].body.hi[0] + gap; k++) {
      if (go && !go.has(list[i]) && !go.has(list[k])) continue;
      if (!boxesTouch(list[i].body, list[k].body, gap)) continue;
      yield list[i].id < list[k].id ? [list[i], list[k]] : [list[k], list[i]];
    }
}

const round = (v: V3, up = 0): V3 => v.map((n) => (Math.abs(n) < 5e-4 ? 0 : Number((n + Math.sign(n) * up).toFixed(3)))) as V3;

// Várias peças da mesma dupla de objetos viram um caso só, com um movimento que resolve todas.
async function gather(found: Found[], pool: Item[], unit: Map<Item, THREE.Object3D>, breathe: () => Promise<void>): Promise<FitCase[]> {
  const groups = new Map<string, Found[]>();
  for (const f of found) {
    const body = Boolean(f.a.root && f.a.root === f.b.root);
    const same = unit.get(f.a) === unit.get(f.b);
    const k = body || same ? `${f.a.id}|${f.b.id}` : [unit.get(f.a)!.uuid, unit.get(f.b)!.uuid].sort().join();
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  const out: FitCase[] = [];
  const list = [...groups.values()].map((g) => g.sort((p, q) => q.x.depth - p.x.depth)).sort((p, q) => q[0].x.depth - p[0].x.depth);
  const bodies: { f: Found; c: FitCase }[] = [];
  for (const [n, g] of list.entries()) {
    const { a, b, x, at, time } = g[0];
    // Mão na coxa puxa pulso na coxa e mão no quadril: é o mesmo problema.
    if (a.root && a.root === b.root) {
      const known = bodies.find(({ f }) => (related(f.a.bone!, a.bone!) && related(f.b.bone!, b.bone!)) || (related(f.a.bone!, b.bone!) && related(f.b.bone!, a.bone!)));
      if (known) {
        known.c.more = (known.c.more ?? 0) + 1;
        continue;
      }
    }
    const [ua, ub] = [unit.get(a)!, unit.get(b)!];
    const body = ua === ub;
    const flip = !body && volume(pool, unit, ua) > volume(pool, unit, ub);
    let v: V3 = [x.dir[0] * x.far, x.dir[1] * x.far, x.dir[2] * x.far];
    if (!body && time === undefined && n < 12) v = clearAll(g, pool.filter((i) => unit.get(i) === ua && !i.thin && !i.leafy), pool.filter((i) => unit.get(i) === ub && !i.thin && !i.leafy)) ?? v;
    if (flip) v = [-v[0], -v[1], -v[2]];
    const label = (i: Item, u: THREE.Object3D) => (body ? i.name : u.name);
    const [na, nb] = [label(a, ua), label(b, ub)];
    const [p, q] = flip ? [b, a] : [a, b];
    out.push({
      kind: "cross",
      a: flip ? nb : na,
      b: flip ? na : nb,
      ...(p.name !== (flip ? nb : na) || q.name !== (flip ? na : nb) ? { parts: [p.name, q.name] as [string, string] } : {}),
      ...(g.length > 1 ? { more: g.length - 1 } : {}),
      cm: x.depth * 100,
      at: round(at),
      move: round(v, 5e-4),
      ...(time === undefined ? {} : { time }),
      ...(a.root && a.root === b.root && (time !== undefined || a.region || b.region) ? { body: true } : {}),
    });
    if (a.root && a.root === b.root) bodies.push({ f: g[0], c: out[out.length - 1] });
    await breathe();
  }
  return out;
}

function volume(pool: Item[], unit: Map<Item, THREE.Object3D>, u: THREE.Object3D): number {
  const box = new THREE.Box3();
  for (const i of pool) if (unit.get(i) === u) box.expandByPoint(new THREE.Vector3(...i.body.lo)).expandByPoint(new THREE.Vector3(...i.body.hi));
  return box.getSize(new THREE.Vector3()).length();
}

// Move o objeto A inteiro: testa os caminhos de cada dupla até um deixar os dois objetos sem se atravessar.
function clearAll(g: Found[], A: Item[], B: Item[]): V3 | null {
  if (A.length * B.length > 4000) return null;
  const tries = g.slice(0, 6).map((f) => ({ d: f.x.dir, far: f.x.far }));
  for (const t of tries) for (const f of g) if (f.x.dir[0] * t.d[0] + f.x.dir[1] * t.d[1] + f.x.dir[2] * t.d[2] > 0.99) t.far = Math.max(t.far, f.x.far);
  const slack = 3e-4;
  tries.sort((p, q) => p.far - q.far);
  for (let k = 0; k < 4; k++)
    for (const { d, far } of tries) {
      const l = far * 1.3 ** k + slack;
      const s: V3 = [d[0] * l, d[1] * l, d[2] * l];
      const free = A.every((i) => B.every((o) => {
        for (let c = 0; c < 3; c++) if (i.body.lo[c] + s[c] > o.body.hi[c] || i.body.hi[c] + s[c] < o.body.lo[c]) return true;
        return clear(i.body, o.body, s);
      }));
      if (free) return s;
    }
  return null;
}

const FLICKER = 3e-4;

// Faces de aparência diferente no mesmo plano, viradas pro mesmo lado e à vista.
async function flicker(close: [Item, Item][], pool: Item[], breathe: () => Promise<void>): Promise<FitCase[]> {
  const out: FitCase[] = [];
  for (const [a, b] of close) {
    if (allowed(a, b) || a.region || b.region || !boxesTouch(a.body, b.body, FLICKER)) continue;
    const hit = samePlane(a.body, b.body, FLICKER);
    await breathe();
    if (!hit || hit.area < 1e-4) continue;
    const twin = a.body.tris.length === b.body.tris.length && [0, 1, 2].every((c) => Math.abs(a.body.lo[c] - b.body.lo[c]) < 1e-3 && Math.abs(a.body.hi[c] - b.body.hi[c]) < 1e-3);
    if (twin) {
      out.push({ kind: "twin", a: a.name, b: b.name, cm: a.body.size * 100, at: round(hit.at) });
      continue;
    }
    if (a.look === b.look || hit.normal[1] < -0.9 || a.leafy || b.leafy) continue;
    if (hit.area < 0.02 * Math.min(area(a.body), area(b.body))) continue;
    const p: V3 = [hit.at[0] + hit.normal[0] * 2e-3, hit.at[1] + hit.normal[1] * 2e-3, hit.at[2] + hit.normal[2] * 2e-3];
    if (pool.some((i) => !i.thin && i.body.inside(...p))) continue;
    const small = a.body.size <= b.body.size ? a : b;
    out.push({ kind: "plane", a: small.name, b: (small === a ? b : a).name, cm: Math.sqrt(hit.area) * 100, at: round(hit.at), move: round([hit.normal[0] * 2e-3, hit.normal[1] * 2e-3, hit.normal[2] * 2e-3]) });
  }
  return out;
}
function area(b: Body): number {
  let s = 0;
  const p = b.pos;
  for (let t = 0; t < b.tris.length; t += 3) {
    const [i, j, k] = [b.tris[t] * 3, b.tris[t + 1] * 3, b.tris[t + 2] * 3];
    const [ux, uy, uz, vx, vy, vz] = [p[j] - p[i], p[j + 1] - p[i + 1], p[j + 2] - p[i + 2], p[k] - p[i], p[k + 1] - p[i + 1], p[k + 2] - p[i + 2]];
    s += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return s;
}

const touch = (a: Item, b: Item) => Math.min(0.02, Math.max(0.005, Math.min(a.body.size, b.body.size) * 0.03));

// Blocos de peças ligadas por contato; o que não toca em nada nem no chão está solto.
async function loose(pool: Item[], close: [Item, Item][], unit: Map<Item, THREE.Object3D>, inGoal: (i: Item) => boolean, breathe: () => Promise<void>): Promise<FitCase[]> {
  const up = new Map(pool.map((i) => [i, i]));
  const top = (i: Item): Item => {
    const p = up.get(i)!;
    if (p === i) return i;
    const t = top(p);
    up.set(i, t);
    return t;
  };
  const join = (a: Item, b: Item) => up.set(top(a), top(b));
  // Peças presas no mesmo esqueleto andam juntas mesmo sem encostar.
  const rigs = new Map<THREE.Bone, Item>();
  for (const i of pool) if (i.root) rigs.has(i.root) ? join(i, rigs.get(i.root)!) : rigs.set(i.root, i);
  for (const [a, b] of close) {
    if (top(a) === top(b)) continue;
    const gap = touch(a, b);
    if (!boxesTouch(a.body, b.body, gap)) continue;
    if (shared(a.body, b.body) || (gapTo(a.body, b.body, gap)?.gap ?? Infinity) <= gap) join(a, b);
    await breathe();
  }
  const blocks = new Map<Item, Item[]>();
  for (const i of pool) blocks.set(top(i), [...(blocks.get(top(i)) ?? []), i]);
  if (blocks.size < 2) return [];
  const floors = pool.filter((i) => i.ground);
  const low = (g: Item[]) => Math.min(...g.map((i) => i.body.lo[1]));
  const reach = (g: Item[]) => Math.max(...g.map((i) => i.body.size));
  const list = [...blocks.values()];
  const zero = !floors.length && list.some((g) => Math.abs(low(g)) < 0.02);
  const main = [...list].sort((p, q) => reach(q) - reach(p))[0];
  const stands = (g: Item[]) => g.some((i) => i.ground) || (zero && low(g) < 0.02) || (!zero && !floors.length && g === main);
  const out: FitCase[] = [];
  for (const g of list) {
    if (stands(g) || !g.some(inGoal) || g.every((i) => i.thin || i.leafy || alone(i))) continue;
    const mine = new Set(g);
    const units = new Set(g.map((i) => unit.get(i)!));
    // Conjunto inteiro sem chão perto e sem base conhecida: só avisa se for um pedaço do próprio objeto ou se os outros estão apoiados.
    const whole = [...units].every((u) => pool.every((i) => unit.get(i) !== u || mine.has(i)));
    let best: { gap: number; from: V3; to: V3; other: Item } | null = null;
    const others = pool.filter((i) => !mine.has(i) && !i.thin && !i.leafy).map((i) => ({ i, d: Math.min(...g.map((k) => boxGap(k.body, i.body))) })).sort((p, q) => p.d - q.d);
    for (const { i, d } of others.slice(0, 12)) {
      if (best && d >= best.gap) break;
      for (const k of g.slice(0, 20)) {
        const hit = gapTo(k.body, i.body, best?.gap ?? Infinity);
        if (hit) best = { ...hit, other: i };
      }
      await breathe();
    }
    if (!best) continue;
    let [gap, to, name] = [best.gap, [best.to[0] - best.from[0], best.to[1] - best.from[1], best.to[2] - best.from[2]] as V3, best.other.name];
    // Objeto inteiro no ar costuma ser do chão: só vale outra peça se ela estiver bem mais perto.
    if (whole) {
      const span = (c: number) => (Math.min(...g.map((i) => i.body.lo[c])) + Math.max(...g.map((i) => i.body.hi[c]))) / 2;
      const y = floors.length ? surface(floors, span(0), span(2)) : zero ? 0 : null;
      const fall = y === null ? 0 : low(g) - y;
      if (fall > 0 && fall < gap * 2.5) [gap, to, name] = [fall, [0, -fall, 0], "chão"];
    }
    const who = units.size === 1 && whole ? [...units][0].name : [...g].sort((p, q) => q.body.size - p.body.size)[0].name;
    out.push({ kind: "air", a: who, b: name, ...(g.length > 1 && !(units.size === 1 && whole) ? { more: g.length - 1 } : {}), cm: gap * 100, at: round(best.from), move: round(to, 5e-4) });
  }
  return out;
}
const boxGap = (a: Body, b: Body) => Math.hypot(...[0, 1, 2].map((c) => Math.max(0, a.lo[c] - b.hi[c], b.lo[c] - a.hi[c])));

// Objetos com a base abaixo do chão: o terreno embaixo deles, ou y = 0 quando os outros se apoiam ali.
function sunk(pool: Item[], unit: Map<Item, THREE.Object3D>, inGoal: (i: Item) => boolean, tall: Map<THREE.Bone, number>, all = pool): FitCase[] {
  const floors = all.filter((i) => i.ground);
  const units = new Map<THREE.Object3D, Item[]>();
  for (const i of pool) if (!i.ground) units.set(unit.get(i)!, [...(units.get(unit.get(i)!) ?? []), i]);
  const base = (g: Item[]) => Math.min(...g.map((i) => i.body.lo[1]));
  const flat = [...units.values()].filter((g) => Math.abs(base(g)) < 0.02).length;
  const out: FitCase[] = [];
  for (const [u, g] of units) {
    if (!g.some(inGoal) || g.every(alone) || g.every((i) => i.thin || i.leafy)) continue;
    if (floors.some((f) => unit.get(f) === u)) continue;
    const lo = base(g);
    const box = new THREE.Box3();
    for (const i of g) box.expandByPoint(new THREE.Vector3(...i.body.lo)).expandByPoint(new THREE.Vector3(...i.body.hi));
    const high = box.max.y - lo;
    const person = Boolean(g[0].root && tall.has(g[0].root));
    let top = Infinity;
    if (floors.length) {
      // O menor afundamento entre o meio e os cantos: em ladeira, um lado entrar é normal.
      const [cx, cz, hx, hz] = [(box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2, (box.max.x - box.min.x) * 0.4, (box.max.z - box.min.z) * 0.4];
      let hits = 0;
      for (const [x, z] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const y = surface(floors, cx + x * hx, cz + z * hz);
        if (y === null) continue;
        hits++;
        top = Math.min(top, y);
      }
      if (hits < 3) continue;
    } else if (person || flat * 2 >= units.size - 1 && flat > 0) top = 0;
    else continue;
    const deep = top - lo;
    const planted = !person && (named(u, PLANTED) || g.some((i) => named(i.o, PLANTED)) || high > 3 * Math.max(box.max.x - box.min.x, box.max.z - box.min.z));
    const limit = person ? high * 0.025 : Math.max(0.02, high * (planted ? 0.6 : 0.12));
    if (deep <= limit) continue;
    out.push({ kind: "ground", a: u instanceof THREE.Bone && u.parent !== scene && u.parent ? u.parent.name : u.name, cm: deep * 100, at: round([(box.min.x + box.max.x) / 2, lo, (box.min.z + box.max.z) / 2]), move: round([0, deep, 0]) });
  }
  return out;
}

function surface(floors: Item[], x: number, z: number): number | null {
  let best: number | null = null;
  for (const f of floors) {
    if (x < f.body.lo[0] || x > f.body.hi[0] || z < f.body.lo[2] || z > f.body.hi[2]) continue;
    const from = f.body.hi[1] + 1;
    const hit = f.body.bvh.raycast([x, from, z], [0, -1, 0]);
    if (hit && (best === null || from - hit.t > best)) best = from - hit.t;
  }
  return best;
}
