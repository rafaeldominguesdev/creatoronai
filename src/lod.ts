import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { isCollider } from "./collision.js";
import { lighter } from "./simplify.js";
import { skinFamilies, skinLevel, type SkinFamily } from "./lod-skin.js";

// Versões pra longe. A Godot já tira triângulos sozinha conforme a distância, malha por malha, mas continua
// desenhando uma vez por peça e por material. Aqui cada nível é o objeto inteiro numa malha só, então
// de longe sobra um desenho ou dois. A peça guarda só a receita; os níveis saem dela na exportação.
export interface LodSpec {
  levels: number;
  // Onde entra o primeiro nível, em metros; sem isto, sai do tamanho do objeto.
  distance?: number;
  // Daqui pra longe o objeto some.
  hide?: number;
}
export const MAX_LEVELS = 3;
// Quanto a forma pode mudar em cada nível, em fração do raio, e a que distância (em raios) isso vira mais ou menos um pixel.
const ERROR = [0.01, 0.025, 0.06];
const REACH = [6, 15, 36];
// Num personagem o olho repara mais: rosto e dobra pedem metade da folga.
const SKIN = 0.5;

export const lodOf = (o: THREE.Object3D) => o.userData.lod as LodSpec | undefined;

const round = (n: number) => Number(n.toPrecision(3));

function pieces(owner: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  const visit = (o: THREE.Object3D) => {
    if (o instanceof THREE.Bone || isCollider(o.name)) return;
    if (o instanceof THREE.Mesh && !(o instanceof THREE.SkinnedMesh) && !o.userData.bone && !o.userData.skin && !o.userData.shapes?.length) out.push(o);
    o.children.forEach(visit);
  };
  visit(owner);
  return out;
}

export function radiusOf(owner: THREE.Object3D): number {
  owner.updateWorldMatrix(true, true);
  const box = new THREE.Box3();
  for (const m of [...pieces(owner), ...skinFamilies(owner).flat()]) box.expandByObject(m);
  return box.isEmpty() ? 0 : box.getSize(new THREE.Vector3()).length() / 2;
}

// Distância em que cada nível entra.
export function distances(spec: LodSpec, radius: number): number[] {
  const first = spec.distance ?? radius * REACH[0];
  return Array.from({ length: spec.levels }, (_, i) => round((first * REACH[i]) / REACH[0]));
}

export type Std = THREE.MeshStandardMaterial;
const source = (t: THREE.Texture | null) => (t ? [t.source.uuid, t.repeat.x, t.repeat.y, t.offset.x, t.offset.y, t.rotation, t.wrapS, t.wrapT] : 0);
// Só cor lisa: a cor vai pro vértice e todas as peças dividem um material.
export const isPlain = (m: Std) => !m.map && !m.normalMap && !m.roughnessMap && !m.emissiveMap && !m.aoMap && !m.userData?.texture && !m.userData?.smart && !m.userData?.painted && !m.userData?.pictures && !m.emissive?.getHex() && !m.transparent && m.opacity >= 1 && !m.vertexColors && m.side === THREE.FrontSide;
export const lookKey = (m: Std) =>
  JSON.stringify([m.color?.getHex(), m.metalness, m.roughness, m.emissive?.getHex(), m.emissiveIntensity, m.opacity, m.transparent, m.alphaTest, m.side, m.normalScale?.toArray(), source(m.map), source(m.normalMap), source(m.roughnessMap), source(m.emissiveMap), source(m.aoMap), m.userData?.texture, m.userData?.smart ? m.uuid : 0]);

// Do segundo nível em diante o desenho da textura repetida não se enxerga: fica a cor média dela, sem imagem.
const means = new Map<string, THREE.Color>();
export function meanColor(m: Std): THREE.Color {
  const recipe = m.userData.texture as { color: string; color2: string };
  const canvas = m.map?.image as HTMLCanvasElement | undefined;
  if (!canvas?.getContext) return new THREE.Color(recipe.color).lerp(new THREE.Color(recipe.color2), 0.35);
  const id = m.map!.source.uuid;
  let mean = means.get(id);
  if (!mean) {
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    const sum = new THREE.Color(0, 0, 0);
    const c = new THREE.Color();
    let n = 0;
    for (let i = 0; i < data.length; i += 28, n++) sum.add(c.setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, THREE.SRGBColorSpace));
    means.set(id, (mean = sum.multiplyScalar(1 / n)));
  }
  return mean;
}
export const canFlatten = (m: Std) => Boolean(m.userData?.texture) && !m.userData.painted && !m.emissive?.getHex() && !m.transparent && m.opacity >= 1 && m.side === THREE.FrontSide;

// O objeto inteiro numa malha só, no espaço dele. null = de tão longe nada sobra.
export function levelMesh(owner: THREE.Object3D, level: number, cache = new Map<string, THREE.BufferGeometry>()): THREE.Mesh | null {
  const radius = radiusOf(owner);
  if (!radius || !pieces(owner).length) return null;
  const allowed = ERROR[level - 1] * radius;
  const back = owner.matrixWorld.clone().invert();
  const groups = new Map<string, { material: Std; geos: THREE.BufferGeometry[]; rough: number; weight: number }>();
  for (const mesh of pieces(owner)) {
    const mats = [mesh.material].flat() as Std[];
    const src = mesh.geometry as THREE.BufferGeometry;
    if (!src.boundingSphere) src.computeBoundingSphere();
    const s = mesh.getWorldScale(new THREE.Vector3());
    const scale = Math.max(Math.abs(s.x), Math.abs(s.y), Math.abs(s.z)) || 1;
    // Peça miúda (prego, maçaneta) não aparece desta distância.
    if (src.boundingSphere!.radius * scale < allowed * 1.2) continue;
    const local = allowed / scale;
    const flat = Boolean(mesh.userData.flat) || !src.index;
    const key = `${src.uuid}|${local.toPrecision(2)}|${flat}`;
    let small = cache.get(key);
    if (!small) {
      small = lighter(src, { error: local, flat });
      if (!small.getAttribute("position")?.count) small = src;
      cache.set(key, small);
    }
    const ranges = small.groups.length && mats.length > 1 ? small.groups : [{ start: 0, count: small.index ? small.index.count : small.getAttribute("position").count, materialIndex: 0 }];
    for (const r of ranges) {
      if (!r.count) continue;
      const material = mats[r.materialIndex ?? 0] ?? mats[0];
      const geo = slice(small, r.start, r.count);
      geo.applyMatrix4(back.clone().multiply(mesh.matrixWorld));
      if (back.clone().multiply(mesh.matrixWorld).determinant() < 0) flip(geo);
      const mean = level > 1 && canFlatten(material);
      const plain = mean || isPlain(material);
      const id = plain ? `liso|${material.metalness > 0.5}` : lookKey(material);
      const g = groups.get(id) ?? { material, geos: [], rough: 0, weight: 0 };
      groups.set(id, g);
      const n = geo.getAttribute("position").count;
      if (plain) {
        const color = new Float32Array(n * 3);
        const tint = mean ? meanColor(material) : material.color;
        for (let i = 0; i < n; i++) tint.toArray(color, i * 3);
        geo.setAttribute("color", new THREE.BufferAttribute(color, 3));
        geo.userData.plain = true;
      }
      g.rough += material.roughness * r.count;
      g.weight += r.count;
      g.geos.push(geo);
    }
  }
  if (!groups.size) return null;
  const list = [...groups.values()];
  const wantsUV = list.some((g) => !g.geos[0].userData.plain);
  const wantsColor = list.some((g) => g.geos[0].userData.plain);
  const materials: THREE.Material[] = [];
  const merged: THREE.BufferGeometry[] = [];
  for (const g of list) {
    for (const geo of g.geos) {
      const n = geo.getAttribute("position").count;
      if (wantsUV && !geo.getAttribute("uv")) geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
      if (!wantsUV) geo.deleteAttribute("uv");
      if (wantsColor && !geo.getAttribute("color")) geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
      for (const name of Object.keys(geo.attributes)) if (!["position", "normal", "uv", "color"].includes(name)) geo.deleteAttribute(name);
    }
    const plain = g.geos[0].userData.plain;
    const all = mergeGeometries(g.geos, false);
    if (!all) continue;
    merged.push(all);
    if (plain) materials.push(new THREE.MeshStandardMaterial({ color: "#ffffff", vertexColors: true, roughness: g.rough / g.weight, metalness: g.geos.length ? g.material.metalness : 0 }));
    else {
      const m = g.material.clone();
      m.userData = { ...g.material.userData };
      m.vertexColors = wantsColor;
      materials.push(m);
    }
  }
  const geometry = merged.length === 1 ? merged[0] : mergeGeometries(merged, true)!;
  const mesh = new THREE.Mesh(geometry, materials.length === 1 ? materials[0] : materials);
  mesh.name = `${owner.name}_LOD${level}`;
  return mesh;
}

export function slice(geo: THREE.BufferGeometry, start: number, count: number): THREE.BufferGeometry {
  const map = new Map<number, number>();
  const index: number[] = [];
  for (let i = start; i < start + count; i++) {
    const v = geo.index ? geo.index.getX(i) : i;
    let to = map.get(v);
    if (to === undefined) map.set(v, (to = map.size));
    index.push(to);
  }
  const out = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(geo.attributes)) {
    const a = attr as THREE.BufferAttribute;
    const data = new Float32Array(map.size * a.itemSize);
    for (const [from, to] of map) for (let c = 0; c < a.itemSize; c++) data[to * a.itemSize + c] = a.getComponent(from, c);
    out.setAttribute(name, new THREE.BufferAttribute(data, a.itemSize));
  }
  return out.setIndex(index);
}

function flip(geo: THREE.BufferGeometry) {
  const i = geo.index!;
  for (let k = 0; k < i.count; k += 3) {
    const b = i.getX(k + 1);
    i.setX(k + 1, i.getX(k + 2));
    i.setX(k + 2, b);
  }
}

// O objeto de fora vale pelos de dentro: dois níveis um dentro do outro se atrapalhariam.
export function lodOwners(root: THREE.Object3D): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  const visit = (o: THREE.Object3D) => {
    if (o !== root && lodOf(o)) {
      out.push(o);
      return;
    }
    o.children.forEach(visit);
  };
  visit(root);
  return out;
}

export const triCount = (m: THREE.Mesh) => (m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute("position").count) / 3;

// Os níveis que valem a pena: o que quase não alivia em relação ao anterior fica de fora.
export interface Level {
  level: number;
  begin: number;
  mesh: THREE.Mesh;
  // As peças de perto que este nível substitui.
  from: THREE.Mesh[];
}
export function levelsOf(owner: THREE.Object3D, spec: LodSpec): Level[] {
  const count = (list: THREE.Mesh[]) => ({ tris: list.reduce((n, m) => n + triCount(m), 0), draws: list.reduce((n, m) => n + [m.material].flat().length, 0) });
  const cache = new Map<string, THREE.BufferGeometry>();
  const radius = radiusOf(owner);
  const out: Level[] = [];
  const still = pieces(owner);
  // As peças paradas viram uma malha; cada esqueleto vira a sua.
  const families: [THREE.Mesh[], SkinFamily | undefined][] = [...(still.length ? [[still, undefined] as [THREE.Mesh[], undefined]] : []), ...skinFamilies(owner).map((f) => [f, f] as [THREE.Mesh[], SkinFamily])];
  for (const [from, skin] of families) {
    let last = count(from);
    distances(spec, radius).forEach((begin, i) => {
      const mesh = skin ? skinLevel(skin, i + 1, ERROR[i] * SKIN * radius) : levelMesh(owner, i + 1, cache);
      if (!mesh) return;
      const now = count([mesh]);
      if (now.tris > last.tris * 0.75 && now.draws > last.draws * 0.75) return;
      last = now;
      out.push({ level: i + 1, begin, mesh, from });
    });
  }
  return out;
}

// Põe os níveis dentro de cada objeto, na cena que vai pro arquivo. Os dados em userData viram o .tscn (godot-scene.ts).
export function addLevels(root: THREE.Object3D) {
  for (const owner of lodOwners(root)) {
    const spec = lodOf(owner)!;
    const all = levelsOf(owner, spec);
    for (const list of new Set(all.map((l) => l.from))) {
      const levels = all.filter((l) => l.from === list);
      for (const p of list) p.userData = { ...p.userData, lodPiece: { next: levels[0].mesh.name, end: levels[0].begin } };
      levels.forEach(({ mesh: m, begin }, i) => {
        m.userData = { lodLevel: { begin, next: levels[i + 1]?.mesh.name, ...(i === levels.length - 1 && spec.hide ? { hide: spec.hide } : {}) } };
        if (m instanceof THREE.SkinnedMesh) list[0].parent!.add(m);
        else owner.add(m);
      });
    }
  }
}

// Mostra na tela ou na foto como fica de longe, sem mexer na cena. Devolve o que foi posto, pra tirar depois.
export function previewLevel(content: THREE.Object3D, world: THREE.Object3D, level: number): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  content.updateWorldMatrix(true, true);
  for (const owner of lodOwners(content)) {
    const at = Math.min(level, lodOf(owner)!.levels);
    const radius = radiusOf(owner);
    const mesh = levelMesh(owner, at);
    for (const p of pieces(owner)) p.visible = false;
    for (const f of skinFamilies(owner)) {
      const far = skinLevel(f, at, ERROR[at - 1] * SKIN * radius);
      if (!far) continue;
      for (const p of f) p.visible = false;
      far.castShadow = far.receiveShadow = true;
      far.userData.preview = owner.name;
      // Segue os ossos do personagem, esteja onde estiver.
      far.frustumCulled = false;
      world.add(far);
      out.push(far);
    }
    if (!mesh) continue;
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(owner.matrixWorld);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.preview = owner.name;
    world.add(mesh);
    out.push(mesh);
  }
  return out;
}
