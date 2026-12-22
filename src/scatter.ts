import * as THREE from "three";
import { asShown, shownGeometry } from "./modifiers.js";
import { deleteObject, duplicateObject, find, freeName, addGroup, scene, type Vec2 } from "./scene.js";
import { addPrefab, prefabBase, prefabKinds, prefabLabels } from "./prefabs.js";

// Espalhar: distribui modelos da biblioteca ou cópias de um objeto por cima de uma superfície.
export interface ScatterItem {
  what: string;
  count: number;
}
export type ClearZone = { around: string; margin: number } | { center: Vec2; radius: number };
export interface ScatterRecipe {
  items: ScatterItem[];
  target?: string;
  center?: Vec2;
  radius?: number;
  size?: Vec2;
  spacing: number;
  size_variation: number;
  turn: number;
  max_slope: number;
  align?: boolean;
  clear?: ClearZone[];
}
export interface ScatterResult {
  name: string;
  placed: { label: string; wanted: number; got: number }[];
  why: { slope: number; busy: number; edge: number };
}

// O que nasce diferente a cada semente ganha algumas variações; o resto é cópia do mesmo.
const VARIED = new Set(["tree", "pine", "rock", "bush", "mushroom"]);
// Coisa baixa acompanha o chão inclinado; árvore e casa ficam de pé.
const HUGS = new Set(["rock", "bush", "mushroom"]);
// Quanto da altura fica enterrado: pedra e arbusto pousados só na pontinha parecem soltos.
const SINK: Record<string, number> = { rock: 0.2, bush: 0.12 };
const BANDS = 12;
const TRIES = 500;

function random(seed: number) {
  let s = (Math.imul(seed, 2654435761) ^ 0x9e3779b9) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function eachTriangle(root: THREE.Object3D, run: (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => void, skip?: (o: THREE.Object3D) => boolean) {
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const visit = (o: THREE.Object3D) => {
    if (skip?.(o)) return;
    if (o instanceof THREE.Mesh) {
      const geo = shownGeometry(o);
      const pos = geo.getAttribute("position");
      const index = geo.index;
      const n = index ? index.count : pos.count;
      for (let i = 0; i + 2 < n; i += 3) {
        for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, index ? index.getX(i + k) : i + k).applyMatrix4(o.matrixWorld);
        run(v[0], v[1], v[2]);
      }
    }
    for (const c of o.children) visit(c);
  };
  visit(root);
}

// Altura e inclinação da superfície num ponto. Os triângulos ficam separados por região, pra não testar todos a cada consulta.
class Ground {
  readonly box = new THREE.Box3();
  private tris: number[] = [];
  private cells: number[][] = [];
  private n = 1;
  private size = new THREE.Vector3();
  constructor(target: THREE.Object3D | null) {
    if (!target) return;
    eachTriangle(target, (a, b, c) => {
      this.tris.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      this.box.expandByPoint(a).expandByPoint(b).expandByPoint(c);
    });
    if (!this.tris.length) throw new Error(`"${target.name}" não tem superfície pra espalhar em cima`);
    this.box.getSize(this.size);
    if (this.size.x < 1e-6 || this.size.z < 1e-6) throw new Error(`"${target.name}" não tem superfície pra espalhar em cima`);
    this.n = Math.min(256, Math.max(1, Math.ceil(Math.sqrt(this.tris.length / 18))));
    this.cells = Array.from({ length: this.n * this.n }, () => []);
    const t = this.tris;
    for (let i = 0; i < t.length; i += 9) {
      const [x0, x1] = [this.cell(Math.min(t[i], t[i + 3], t[i + 6]), "x"), this.cell(Math.max(t[i], t[i + 3], t[i + 6]), "x")];
      const [z0, z1] = [this.cell(Math.min(t[i + 2], t[i + 5], t[i + 8]), "z"), this.cell(Math.max(t[i + 2], t[i + 5], t[i + 8]), "z")];
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) this.cells[z * this.n + x].push(i);
    }
  }
  private cell(v: number, axis: "x" | "z") {
    return Math.min(this.n - 1, Math.max(0, Math.floor(((v - this.box.min[axis]) / this.size[axis]) * this.n)));
  }
  // Raio de cima pra baixo: vale o ponto mais alto. Fora da superfície devolve null.
  at(x: number, z: number, normal?: THREE.Vector3): number | null {
    if (!this.tris.length) {
      normal?.set(0, 1, 0);
      return 0;
    }
    if (x < this.box.min.x || x > this.box.max.x || z < this.box.min.z || z > this.box.max.z) return null;
    const t = this.tris;
    let best: number | null = null;
    let from = 0;
    for (const i of this.cells[this.cell(z, "z") * this.n + this.cell(x, "x")]) {
      const ax = t[i] - x, az = t[i + 2] - z, bx = t[i + 3] - x, bz = t[i + 5] - z, cx = t[i + 6] - x, cz = t[i + 8] - z;
      const u = bx * cz - bz * cx, v = cx * az - cz * ax, w = ax * bz - az * bx;
      const all = u + v + w;
      const e = Math.abs(all) * 1e-9;
      if (all === 0 || !((u >= -e && v >= -e && w >= -e) || (u <= e && v <= e && w <= e))) continue;
      const y = (u * t[i + 1] + v * t[i + 4] + w * t[i + 7]) / all;
      if (best === null || y > best) [best, from] = [y, i];
    }
    if (best !== null && normal) {
      const e1 = new THREE.Vector3(t[from + 3] - t[from], t[from + 4] - t[from + 1], t[from + 5] - t[from + 2]);
      normal.set(t[from + 6] - t[from], t[from + 7] - t[from + 1], t[from + 8] - t[from + 2]);
      normal.crossVectors(e1, normal).normalize();
      if (normal.y < 0) normal.negate();
    }
    return best;
  }
}

// O que já está na cena, em colunas: em cada quadradinho do chão, de que altura até que altura está ocupado.
class Occupied {
  private low: Float32Array;
  private high: Float32Array;
  private w: number;
  private h: number;
  readonly cell: number;
  constructor(private area: THREE.Box2, skip: (o: THREE.Object3D) => boolean) {
    const size = area.getSize(new THREE.Vector2());
    this.cell = Math.max(0.1, Math.max(size.x, size.y) / 512);
    this.w = Math.ceil(size.x / this.cell) + 1;
    this.h = Math.ceil(size.y / this.cell) + 1;
    this.low = new Float32Array(this.w * this.h).fill(Infinity);
    this.high = new Float32Array(this.w * this.h).fill(-Infinity);
    eachTriangle(scene, (a, b, c) => this.mark(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z), skip);
  }
  private mark(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number) {
    const x0 = Math.min(ax, bx, cx), x1 = Math.max(ax, bx, cx), z0 = Math.min(az, bz, cz), z1 = Math.max(az, bz, cz);
    const { min, max } = this.area;
    if (x1 < min.x || x0 > max.x || z1 < min.y || z0 > max.y) return;
    // Triângulo grande é dividido, senão ocuparia a caixa inteira em volta dele.
    if (x1 - x0 > this.cell || z1 - z0 > this.cell) {
      const dx = (ax + bx) / 2, dy = (ay + by) / 2, dz = (az + bz) / 2;
      const ex = (bx + cx) / 2, ey = (by + cy) / 2, ez = (bz + cz) / 2;
      const fx = (cx + ax) / 2, fy = (cy + ay) / 2, fz = (cz + az) / 2;
      this.mark(ax, ay, az, dx, dy, dz, fx, fy, fz);
      this.mark(dx, dy, dz, bx, by, bz, ex, ey, ez);
      this.mark(fx, fy, fz, ex, ey, ez, cx, cy, cz);
      this.mark(dx, dy, dz, ex, ey, ez, fx, fy, fz);
      return;
    }
    const y0 = Math.min(ay, by, cy), y1 = Math.max(ay, by, cy);
    const i1 = Math.min(this.w - 1, Math.floor((x1 - min.x) / this.cell)), j1 = Math.min(this.h - 1, Math.floor((z1 - min.y) / this.cell));
    for (let j = Math.max(0, Math.floor((z0 - min.y) / this.cell)); j <= j1; j++)
      for (let i = Math.max(0, Math.floor((x0 - min.x) / this.cell)); i <= i1; i++) {
        const k = j * this.w + i;
        if (y0 < this.low[k]) this.low[k] = y0;
        if (y1 > this.high[k]) this.high[k] = y1;
      }
  }
  // Algo na faixa de altura y0 a y1, a menos de r do ponto? floor é o chão ali: o que está no nível dele não atrapalha.
  hits(x: number, z: number, r: number, y0: number, y1: number, floor: number): boolean {
    const reach = r + this.cell / 2;
    const { min } = this.area;
    const i0 = Math.max(0, Math.floor((x - reach - min.x) / this.cell)), i1 = Math.min(this.w - 1, Math.floor((x + reach - min.x) / this.cell));
    const j0 = Math.max(0, Math.floor((z - reach - min.y) / this.cell)), j1 = Math.min(this.h - 1, Math.floor((z + reach - min.y) / this.cell));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const k = j * this.w + i;
        if (this.high[k] <= floor + 0.02 || this.low[k] > y1 || this.high[k] < y0) continue;
        const dx = min.x + (i + 0.5) * this.cell - x, dz = min.y + (j + 0.5) * this.cell - z;
        if (dx * dx + dz * dz < reach * reach) return true;
      }
    return false;
  }
}

// Contorno de um modelo por faixa de altura, medido a partir do ponto que encosta no chão.
interface Outline {
  object: THREE.Object3D;
  world: THREE.Matrix4;
  pivot: THREE.Vector3;
  bottom: number;
  step: number;
  radius: number[];
  widest: number;
  sink: number;
  used: boolean;
}
function outlineOf(object: THREE.Object3D, atOrigin: boolean): Outline {
  scene.updateMatrixWorld(true);
  const box = asShown(object, () => new THREE.Box3().setFromObject(object, true));
  if (box.isEmpty()) throw new Error(`"${object.name}" não tem peças pra espalhar`);
  const c = box.getCenter(new THREE.Vector3());
  // Modelo da biblioteca já nasce com o chão em zero; num objeto qualquer, vale a base da caixa dele.
  const pivot = atOrigin ? new THREE.Vector3() : new THREE.Vector3(c.x, box.min.y, c.z);
  const bottom = box.min.y - pivot.y;
  const step = Math.max((box.max.y - box.min.y) / BANDS, 1e-4);
  const radius = new Array(BANDS).fill(0);
  const edge = (a: THREE.Vector3, b: THREE.Vector3) => {
    const ya = a.y - pivot.y - bottom, yb = b.y - pivot.y - bottom;
    const lo = Math.min(BANDS - 1, Math.max(0, Math.floor(Math.min(ya, yb) / step))), hi = Math.min(BANDS - 1, Math.max(0, Math.floor(Math.max(ya, yb) / step)));
    for (let k = lo; k <= hi; k++)
      for (const y of [k * step, (k + 1) * step]) {
        const t = ya === yb ? 0 : THREE.MathUtils.clamp((y - ya) / (yb - ya), 0, 1);
        radius[k] = Math.max(radius[k], Math.hypot(a.x + (b.x - a.x) * t - pivot.x, a.z + (b.z - a.z) * t - pivot.z), ya === yb ? Math.hypot(b.x - pivot.x, b.z - pivot.z) : 0);
      }
  };
  eachTriangle(object, (a, b, d) => (edge(a, b), edge(b, d), edge(d, a)));
  return { object, world: object.matrixWorld.clone(), pivot, bottom, step, radius, widest: Math.max(...radius), sink: 0, used: false };
}

interface Spot {
  at: THREE.Vector3;
  up: THREE.Vector3;
  scale: number;
  shape: Outline;
}
// Dois itens se atravessam se, em alguma altura em comum, os contornos se encostam.
function collide(a: Spot, b: Spot, gap: number): boolean {
  const reach = a.shape.widest * a.scale + b.shape.widest * b.scale + gap;
  const tall = (s: Spot) => s.shape.step * BANDS * s.scale;
  const lean = (1 - a.up.y > 1e-6 ? tall(a) : 0) + (1 - b.up.y > 1e-6 ? tall(b) : 0);
  if (Math.hypot(a.at.x - b.at.x, a.at.z - b.at.z) > reach + lean) return false;
  // Com espaço pedido, ele vale entre as partes mais largas; sem ele, uma pedra cabe embaixo da copa.
  for (let i = 0; i < BANDS; i++) {
    const ya = (a.shape.bottom + i * a.shape.step) * a.scale, ha = a.shape.step * a.scale;
    for (let j = 0; j < BANDS; j++) {
      const yb = (b.shape.bottom + j * b.shape.step) * b.scale, hb = b.shape.step * b.scale;
      if (a.at.y + a.up.y * (ya + ha) < b.at.y + b.up.y * yb || b.at.y + b.up.y * (yb + hb) < a.at.y + a.up.y * ya) continue;
      const dx = a.at.x + a.up.x * (ya + ha / 2) - b.at.x - b.up.x * (yb + hb / 2);
      const dz = a.at.z + a.up.z * (ya + ha / 2) - b.at.z - b.up.z * (yb + hb / 2);
      const r = a.shape.radius[i] * a.scale + b.shape.radius[j] * b.scale + gap;
      if (dx * dx + dz * dz < r * r) return true;
    }
  }
  return false;
}

const RING = Array.from({ length: 8 }, (_, i) => [Math.cos((i / 8) * Math.PI * 2), Math.sin((i / 8) * Math.PI * 2)]);
const UP = new THREE.Vector3(0, 1, 0);

export async function scatter(name: string, recipe: ScatterRecipe, seed: number): Promise<ScatterResult> {
  const rand = random(seed);
  scene.updateMatrixWorld(true);
  const target = recipe.target ? find(recipe.target) : null;
  const ground = new Ground(target);
  const zones = (recipe.clear ?? []).map((z) => {
    if ("radius" in z) return (x: number, y: number, r: number) => Math.hypot(x - z.center[0], y - z.center[1]) < z.radius + r;
    const b = asShown(find(z.around), () => new THREE.Box3().setFromObject(find(z.around))).expandByScalar(z.margin);
    if (b.isEmpty()) throw new Error(`"${z.around}" não tem peças pra deixar livre em volta`);
    return (x: number, y: number, r: number) => x > b.min.x - r && x < b.max.x + r && y > b.min.z - r && y < b.max.z + r;
  });

  // Obstáculos: tudo o que já estava na cena antes dos itens novos.
  const before = new Set(scene.children);
  addGroup({ name });
  const group = find(name);

  const kinds: { item: ScatterItem; label: string; base: string; align: boolean; shapes: Outline[] }[] = [];
  for (const item of recipe.items) {
    const own = scene.getObjectByName(item.what);
    if (!own && !prefabKinds.includes(item.what)) throw new Error(`"${item.what}" não é um modelo da biblioteca nem um objeto da cena. Modelos: ${prefabKinds.filter((k) => k !== "terrain").join(", ")}`);
    if (!own && item.what === "terrain") throw new Error("Terreno é a superfície, não dá pra espalhar: use target com o nome dele");
    if (own) {
      for (let p: THREE.Object3D | null = target; p; p = p.parent) if (p === own) throw new Error(`"${item.what}" é a própria superfície: não dá pra espalhar em cima dela mesma`);
      kinds.push({ item, label: item.what, base: item.what.replace(/(\.\d{3}|_\d+)$/, ""), align: recipe.align ?? false, shapes: [outlineOf(own, false)] });
      continue;
    }
    const shapes: Outline[] = [];
    for (let i = 0; i < (VARIED.has(item.what) ? Math.min(5, Math.ceil(item.count / 2)) : 1); i++) {
      const made = await addPrefab({ kind: item.what, name: freeNumber(prefabBase(item.what)), parent: name, seed: Math.floor(rand() * 1e6) + 1 });
      const shape = outlineOf(find(made), true);
      shape.sink = (SINK[item.what] ?? 0) * shape.step * BANDS;
      shapes.push(shape);
    }
    kinds.push({ item, label: prefabLabels[item.what], base: prefabBase(item.what), align: recipe.align ?? HUGS.has(item.what), shapes });
  }
  // Os maiores escolhem lugar primeiro; os pequenos cabem nas sobras.
  const order = [...kinds].sort((a, b) => b.shapes[0].widest - a.shapes[0].widest);
  const grow = 1 + recipe.size_variation;
  const widest = Math.max(...kinds.flatMap((k) => k.shapes.map((s) => s.widest))) * grow;

  const area = areaOf(recipe, ground, kinds.reduce((sum, k) => sum + k.item.count * (k.shapes[0].widest * 2 + recipe.spacing) ** 2, 0));
  const busy = new Occupied(area.box.clone().expandByScalar(widest + recipe.spacing + 0.5), (o) => o === target || o === group || (o.parent === scene && !before.has(o)));

  const why = { slope: 0, busy: 0, edge: 0 };
  const spots: Spot[] = [];
  // Vizinhos por região, pra não comparar cada item com todos os outros.
  const near = new Map<string, Spot[]>();
  const pitch = widest * 2 + recipe.spacing + Math.max(...kinds.flatMap((k) => k.shapes.map((s) => s.step * BANDS))) * grow * Math.sin(THREE.MathUtils.degToRad(Math.min(recipe.max_slope, 60)));
  const maxTilt = Math.cos(THREE.MathUtils.degToRad(recipe.max_slope));
  const n = new THREE.Vector3();

  function trySpot(shape: Outline, align: boolean): Spot | null {
    const scale = 1 + (rand() * 2 - 1) * recipe.size_variation;
    let x: number, z: number;
    if (area.radius) {
      const [a, r] = [rand() * Math.PI * 2, Math.sqrt(rand()) * area.radius];
      [x, z] = [area.center.x + Math.cos(a) * r, area.center.y + Math.sin(a) * r];
    } else [x, z] = [THREE.MathUtils.lerp(area.box.min.x, area.box.max.x, rand()), THREE.MathUtils.lerp(area.box.min.y, area.box.max.y, rand())];
    const foot = shape.radius[0] * scale;
    if (zones.some((inside) => inside(x, z, foot))) return why.busy++, null;
    const y = ground.at(x, z, n);
    if (y === null) return why.edge++, null;
    if (n.y < maxTilt) return why.slope++, null;
    const up = n.clone();
    // Metade da copa também precisa ter chão embaixo, senão a árvore fica pendurada na beirada.
    const over = Math.max(foot, (shape.widest * scale) / 2);
    for (const [cx, cz] of RING) {
      if (ground.at(x + cx * over, z + cz * over) === null || ground.at(x + cx * foot, z + cz * foot, n) === null) return why.edge++, null;
      up.add(n);
    }
    up.normalize();
    if (up.y < maxTilt) return why.slope++, null;
    if (!align) up.copy(UP);
    // A base desce até o ponto mais baixo em volta dela encostar: num morro, nada fica no ar.
    const q = new THREE.Quaternion().setFromUnitVectors(UP, up);
    const p = new THREE.Vector3();
    let rest = y;
    for (const [cx, cz] of RING) {
      p.set(cx * foot, 0, cz * foot).applyQuaternion(q);
      const h = ground.at(x + p.x, z + p.z);
      if (h !== null) rest = Math.min(rest, h - p.y);
    }
    rest -= shape.sink * scale;
    const spot: Spot = { at: new THREE.Vector3(x, rest, z), up, scale, shape };
    for (let k = 0; k < BANDS; k++) {
      const y0 = (shape.bottom + k * shape.step) * scale, h = shape.step * scale;
      const cx = x + up.x * (y0 + h / 2), cz = z + up.z * (y0 + h / 2);
      if (busy.hits(cx, cz, shape.radius[k] * scale + recipe.spacing, rest + up.y * y0, rest + up.y * (y0 + h), y)) return why.busy++, null;
    }
    const [i, j] = [Math.floor(x / pitch), Math.floor(z / pitch)];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const other of near.get(`${i + a},${j + b}`) ?? []) if (collide(spot, other, recipe.spacing)) return why.busy++, null;
    const key = `${i},${j}`;
    near.set(key, [...(near.get(key) ?? []), spot]);
    return spot;
  }

  const placed = new Map<ScatterItem, number>();
  for (const kind of order) {
    let got = 0;
    for (let c = 0; c < kind.item.count; c++) {
      let spot: Spot | null = null;
      for (let t = 0; t < TRIES && !spot; t++) spot = trySpot(kind.shapes[Math.floor(rand() * kind.shapes.length)], kind.align);
      if (!spot) break;
      spots.push(spot);
      put(spot, kind.base, group, (rand() - 0.5) * recipe.turn);
      got++;
    }
    placed.set(kind.item, (placed.get(kind.item) ?? 0) + got);
  }
  // Variação que não coube em lugar nenhum não fica sobrando no meio da cena.
  for (const s of kinds.flatMap((k) => k.shapes)) if (!s.used && s.object.parent === group) deleteObject(s.object.name);
  if (!spots.length) {
    const reason = why.slope > why.busy && why.slope > why.edge ? "o chão é inclinado demais (aumente max_slope)" : why.edge > why.busy ? "a área pedida está fora da superfície" : "a área já está ocupada (aumente a área, diminua spacing, ou diga em target qual é a superfície)";
    throw new Error(`Nada coube: ${reason}.`);
  }
  group.userData.scatter = { ...recipe, seed };
  return { name, placed: kinds.map((k) => ({ label: k.label, wanted: k.item.count, got: placed.get(k.item)! })), why };
}

function freeNumber(base: string): string {
  for (let i = 1; ; i++) if (!scene.getObjectByName(`${base}_${i}`)) return `${base}_${i}`;
}

function put(spot: Spot, base: string, group: THREE.Object3D, turn: number) {
  const { shape } = spot;
  // O primeiro item de cada variação é o próprio modelo; os outros são cópias que dividem a mesma malha.
  let obj = shape.object;
  if (shape.used || obj.parent !== group) obj = duplicateObject({ name: obj.name, newName: freeNumber(base), share: true });
  shape.used = true;
  group.add(obj);
  const q = new THREE.Quaternion().setFromUnitVectors(UP, spot.up).multiply(new THREE.Quaternion().setFromAxisAngle(UP, THREE.MathUtils.degToRad(turn)));
  new THREE.Matrix4()
    .compose(spot.at, q, new THREE.Vector3().setScalar(spot.scale))
    .multiply(new THREE.Matrix4().makeTranslation(-shape.pivot.x, -shape.pivot.y, -shape.pivot.z))
    .multiply(shape.world)
    .decompose(obj.position, obj.quaternion, obj.scale);
}

function areaOf(r: ScatterRecipe, ground: Ground, need: number): { box: THREE.Box2; center: THREE.Vector2; radius: number } {
  const mid = ground.box.isEmpty() ? new THREE.Vector3() : ground.box.getCenter(new THREE.Vector3());
  const center = r.center ? new THREE.Vector2(...r.center) : new THREE.Vector2(mid.x, mid.z);
  let size: THREE.Vector2;
  if (r.radius) size = new THREE.Vector2(r.radius * 2, r.radius * 2);
  else if (r.size) size = new THREE.Vector2(...r.size);
  else if (!ground.box.isEmpty()) size = new THREE.Vector2(ground.box.max.x - ground.box.min.x, ground.box.max.z - ground.box.min.z);
  // Sem área e sem superfície: um quadrado em que tudo cabe com folga.
  else size = new THREE.Vector2().setScalar(Math.max(2, Math.sqrt(need * 2)));
  return { box: new THREE.Box2().setFromCenterAndSize(center, size), center, radius: r.radius ?? 0 };
}
