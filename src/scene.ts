import "./polyfills.js";
import { writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import * as ops from "./meshops.js";
import { plainGeometries, shareLists, twin } from "./geomcache.js";
import { putBack, sceneJson, takeShot, type Shot } from "./history.js";
import { buildLights, describeAmbient, describeLight, lightLabels, lightOf } from "./lights.js";
import { exactBox } from "./boxes.js";
import { findVisible, visibleFaces, type Seen } from "./hidden.js";
import { breathe, inSlices } from "./slices.js";
import { skinWeights, type SkinRef, type SkinWeights } from "./skin.js";
import * as topo from "./topology.js";
import { applySmart, smartSpecOf } from "./smart.js";
import { applyPaint, strokesOf } from "./paint.js";
import { smartPresets, type SmartSpec } from "./smart-presets.js";
import { loadPictures, picturesOf, savePictures, usedPictures } from "./pictures.js";
import { keepUV } from "./uvkeep.js";
import { applyModifiers, asShown, hasMods, modsOf, notesText, resultOf, shownGeometry } from "./modifiers.js";
import { modText } from "./mod-specs.js";
import { attachColliders, collisionOf, takeColliders } from "./collision.js";
import { lodOf } from "./lod.js";
import { mergeLooks } from "./merge-looks.js";
import { shareGeometries } from "./share.js";
import { lighter, simplifyReady } from "./simplify.js";
import { keepClips, keepOnly, type Only } from "./only.js";
import { applyPlaces, describeImages, dropPictures, ownUV } from "./images.js";
import { refreshDecals } from "./decal.js";
import { unwrapGeometry } from "./uv.js";
import { copyClips, piecesWith } from "./animedit.js";
import { applyValues, attachShapes, carryShapes, loadShapes, moveMorphs, retargetClips, saveShapes, shapesOf, splitShaped, withShapes } from "./shapes.js";
import { renameNode, trackParts } from "./tracks.js";
import { carryWeights, dropWeights, ownWeights } from "./weights.js";
import { sculpt, type SculptStroke } from "./sculpt.js";
import { buildText, type TextSpec } from "./text3d.js";
import { buildCurve, describeCurve, type CurveSpec } from "./curve.js";

export type Vec3 = [number, number, number];
export type Vec2 = [number, number];

export type ShapeSpec =
  | { type: "box"; width: number; height: number; depth: number }
  | { type: "sphere"; radius: number; segments: number }
  | { type: "cylinder"; radiusTop: number; radiusBottom: number; height: number; segments: number }
  | { type: "cone"; radius: number; height: number; segments: number }
  | { type: "torus"; radius: number; tube: number; radialSegments: number; tubularSegments: number }
  | { type: "capsule"; radius: number; length: number; segments: number }
  | { type: "extrude"; points: Vec2[]; depth: number; bevel: number }
  | { type: "lathe"; points: Vec2[]; segments: number }
  | { type: "loft"; sections: [number, number, number][][] }
  | { type: "plane"; width: number; depth: number; segments: number }
  | CurveSpec
  | TextSpec;

export interface MaterialSpec {
  color: string;
  metalness: number;
  roughness: number;
  flat: boolean;
  emissive?: string;
  opacity?: number;
}

export interface Transform {
  position?: Vec3;
  rotation?: Vec3;
  scale?: Vec3;
}

export const scene = new THREE.Scene();

const deg = THREE.MathUtils.degToRad;
const rad = THREE.MathUtils.radToDeg;

export function buildGeometry(shape: ShapeSpec): THREE.BufferGeometry {
  switch (shape.type) {
    case "box":
      return new THREE.BoxGeometry(shape.width, shape.height, shape.depth);
    case "sphere":
      return new THREE.SphereGeometry(shape.radius, shape.segments, Math.max(2, Math.round(shape.segments / 2)));
    case "cylinder":
      return new THREE.CylinderGeometry(shape.radiusTop, shape.radiusBottom, shape.height, shape.segments);
    case "cone":
      return new THREE.ConeGeometry(shape.radius, shape.height, shape.segments);
    case "torus":
      return new THREE.TorusGeometry(shape.radius, shape.tube, shape.radialSegments, shape.tubularSegments);
    case "capsule":
      return new THREE.CapsuleGeometry(shape.radius, shape.length, Math.max(1, Math.round(shape.segments / 4)), shape.segments);
    case "extrude": {
      if (shape.points.length < 3) throw new Error("A extrusão precisa de pelo menos 3 pontos no contorno");
      const outline = new THREE.Shape(shape.points.map(([x, y]) => new THREE.Vector2(x, y)));
      const geo = new THREE.ExtrudeGeometry(outline, {
        depth: shape.depth,
        bevelEnabled: shape.bevel > 0,
        bevelThickness: shape.bevel,
        bevelSize: shape.bevel,
        bevelSegments: 1,
      });
      // Centraliza na espessura pra o objeto girar em volta do próprio meio.
      geo.translate(0, 0, -shape.depth / 2);
      return geo;
    }
    case "plane":
      // Deitado no chão (XZ), virado pra cima: base pra terreno, piso, água.
      return new THREE.PlaneGeometry(shape.width, shape.depth, shape.segments, shape.segments).rotateX(-Math.PI / 2);
    case "lathe": {
      if (shape.points.length < 2) throw new Error("O torno precisa de pelo menos 2 pontos no perfil");
      // Perfil desenhado de cima pra baixo sairia do avesso: o volume diz o sentido certo.
      const volume = shape.points.slice(1).reduce((v, [r1, y1], i) => {
        const [r0, y0] = shape.points[i];
        return v + (r0 * r0 + r0 * r1 + r1 * r1) * (y1 - y0);
      }, 0);
      const profile = volume < 0 ? [...shape.points].reverse() : shape.points;
      return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), shape.segments);
    }
    case "loft":
      return loft(shape.sections);
    case "curve":
      return buildCurve(shape);
    case "text":
      return buildText(shape);
  }
}

// Pele contínua por cima dos cortes: cada corte é um anel de pontos 3D, e as pontas são fechadas.
function loft(sections: [number, number, number][][]): THREE.BufferGeometry {
  const n = sections[0].length;
  if (sections.some((s) => s.length !== n)) throw new Error("Todos os cortes do loft precisam ter a mesma quantidade de pontos");
  const rows = sections.length;
  const ring = new THREE.BufferGeometry();
  ring.setAttribute("position", new THREE.Float32BufferAttribute(sections.flat(2), 3));
  const at = (r: number, i: number) => r * n + (i % n);
  let faces: number[] = [];
  for (let r = 0; r < rows - 1; r++)
    for (let i = 0; i < n; i++) faces.push(at(r, i), at(r, i + 1), at(r + 1, i), at(r, i + 1), at(r + 1, i + 1), at(r + 1, i));
  // A ordem dos pontos pode vir nos dois sentidos: o volume diz qual lado é o de fora.
  const p = ring.getAttribute("position") as THREE.BufferAttribute;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const mid = (r: number) => sections[r].reduce((m, v) => m.add(a.set(...v)), new THREE.Vector3()).divideScalar(n);
  const caps = [mid(0), mid(rows - 1)];
  let volume = 0;
  const tri = (x: THREE.Vector3, y: THREE.Vector3, z: THREE.Vector3) => (volume += x.dot(b.clone().crossVectors(y, z)));
  for (let k = 0; k < faces.length; k += 3)
    tri(new THREE.Vector3().fromBufferAttribute(p, faces[k]), new THREE.Vector3().fromBufferAttribute(p, faces[k + 1]), new THREE.Vector3().fromBufferAttribute(p, faces[k + 2]));
  for (let i = 0; i < n; i++) {
    tri(caps[0], new THREE.Vector3().fromBufferAttribute(p, at(0, i + 1)), new THREE.Vector3().fromBufferAttribute(p, at(0, i)));
    tri(caps[1], new THREE.Vector3().fromBufferAttribute(p, at(rows - 1, i)), new THREE.Vector3().fromBufferAttribute(p, at(rows - 1, i + 1)));
  }
  const flip = volume < 0;
  if (flip) faces = faces.map((_, k) => faces[k % 3 === 0 ? k : k % 3 === 1 ? k + 1 : k - 1]);
  ring.setIndex(faces);
  ring.computeVertexNormals();
  const normals = ring.getAttribute("normal");

  // Repete a primeira coluna no fim pra textura fechar a volta, com a mesma normal pra não marcar a emenda.
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const put = (v: THREE.Vector3, m: THREE.Vector3, u: number, w: number) => (pos.push(...v), nor.push(...m), uv.push(u, w), pos.length / 3 - 1);
  for (let r = 0; r < rows; r++)
    for (let i = 0; i <= n; i++) put(a.fromBufferAttribute(p, at(r, i)), c.fromBufferAttribute(normals, at(r, i)), i / n, r / (rows - 1));
  const w = n + 1;
  const face = (x: number, y: number, z: number) => {
    const [i, j, k] = flip ? [x, z, y] : [x, y, z];
    const v = (q: number) => new THREE.Vector3(pos[q * 3], pos[q * 3 + 1], pos[q * 3 + 2]);
    if (v(j).sub(v(i)).cross(v(k).sub(v(i))).lengthSq() > 1e-22) index.push(i, j, k);
  };
  for (let r = 0; r < rows - 1; r++)
    for (let i = 0; i < n; i++) {
      const q = r * w + i;
      face(q, q + 1, q + w);
      face(q + 1, q + w + 1, q + w);
    }
  for (const [e, r] of [0, rows - 1].entries()) {
    const inner = mid(e === 0 ? 1 : rows - 2);
    const out = caps[e].clone().sub(inner).normalize();
    const center = put(caps[e], out, 0.5, 0.5);
    const first = pos.length / 3;
    for (let i = 0; i <= n; i++) put(a.fromBufferAttribute(p, at(r, i)), out, 0.5 + Math.cos((i / n) * Math.PI * 2) / 2, 0.5 + Math.sin((i / n) * Math.PI * 2) / 2);
    for (let i = 0; i < n; i++) (e === 0 ? face(center, first + i + 1, first + i) : face(center, first + i, first + i + 1));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  return geo;
}

function buildMaterial(spec: MaterialSpec): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(spec.color),
    metalness: spec.metalness,
    roughness: spec.roughness,
  });
  if (spec.emissive !== undefined) mat.emissive.set(spec.emissive);
  if (spec.opacity !== undefined) setOpacity(mat, spec.opacity);
  return mat;
}

function setOpacity(mat: THREE.MeshStandardMaterial, opacity: number) {
  mat.opacity = opacity;
  mat.transparent = opacity < 1;
}

// glTF não guarda "flat shading"; o jeito de o visual facetado chegar na engine é separar os vértices por face.
export function facet(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const flat = geo.index ? geo.toNonIndexed() : geo;
  flat.computeVertexNormals();
  return flat;
}

function applyTransform(obj: THREE.Object3D, t: Transform) {
  if (t.position) obj.position.set(...t.position);
  if (t.rotation) obj.rotation.set(deg(t.rotation[0]), deg(t.rotation[1]), deg(t.rotation[2]));
  if (t.scale) obj.scale.set(...t.scale);
}

export function find(name: string): THREE.Object3D {
  const obj = scene.getObjectByName(name);
  if (!obj) throw new Error(`Não existe objeto chamado "${name}". Use describe_scene pra ver os nomes.`);
  return obj;
}

// Nome livre no estilo do Blender: "caixa", "caixa.001", "caixa.002"...
export function freeName(base: string): string {
  if (!scene.getObjectByName(base)) return base;
  for (let i = 1; ; i++) {
    const name = `${base}.${String(i).padStart(3, "0")}`;
    if (!scene.getObjectByName(name)) return name;
  }
}

// Muda as medidas de uma forma já criada (só os campos enviados) e o visual facetado.
export async function updateShape(name: string, changes: Record<string, unknown>, flat?: boolean): Promise<void> {
  const obj = find(name);
  if (obj instanceof THREE.Mesh && !obj.userData.spec && flat !== undefined && Object.keys(changes).length === 0) {
    obj.userData.flat = flat;
    return editMesh(name, (geo) => withPolys(ops.welded(geo), obj)).then(() => undefined);
  }
  if (!(obj instanceof THREE.Mesh) || !obj.userData.spec) throw new Error(`"${name}" não é uma forma (malha editada só muda o facetado)`);
  const spec = { ...obj.userData.spec, ...changes, type: obj.userData.spec.type } as ShapeSpec;
  const useFlat = flat ?? Boolean(obj.userData.flat);
  let geo = buildGeometry(spec);
  if (useFlat) geo = facet(geo);
  ops.boxUV(geo);
  if (obj.userData.uv) geo = unwrapGeometry(geo, obj.getWorldScale(new THREE.Vector3()), obj.userData.uv).geometry;
  obj.geometry.dispose();
  obj.geometry = geo;
  obj.userData.spec = spec;
  obj.userData.flat = useFlat;
  refreshDecals(obj);
}

// Edição de malha: a peça deixa de ser forma paramétrica e passa a guardar a geometria editada.
export async function editMesh(name: string, run: (geo: THREE.BufferGeometry, mesh: THREE.Mesh) => THREE.BufferGeometry | Promise<THREE.BufferGeometry>): Promise<THREE.Mesh> {
  const obj = find(name);
  if (!(obj instanceof THREE.Mesh)) throw new Error(`"${name}" não é uma peça com malha`);
  const raw = await run(obj.geometry, obj);
  const polys = raw.userData.polys;
  let next = ops.finalize(raw, Boolean(obj.userData.flat), obj.userData.crease);
  delete next.userData.polys;
  // Imagem de modelo importado tem lugar certo na peça: a edição não pode embaralhar.
  if (ownUV(obj)) next = keepUV(obj.geometry, next);
  carryShapes(obj, obj.geometry, next);
  carryWeights(obj.geometry, next);
  obj.geometry.dispose();
  obj.geometry = next;
  if (obj.userData.spec) obj.userData.base = obj.userData.spec.type;
  delete obj.userData.spec;
  if (polys) obj.userData.polys = polys;
  else delete obj.userData.polys;
  obj.userData.shape = "mesh";
  refreshDecals(obj);
  return obj;
}

// Escultura: a malha continua com os mesmos triângulos, na mesma ordem, e só os pontos andam.
export function sculptMesh(name: string, strokes: SculptStroke[]) {
  const obj = find(name);
  if (!(obj instanceof THREE.Mesh)) throw new Error(`"${name}" não é uma peça: escolha uma peça de dentro do grupo`);
  if (hasMods(obj)) throw new Error(`"${name}" tem modificadores. Aplique antes com apply_modifiers (na janela: aba Malha, Aplicar), porque o pincel precisa de uma malha que não mude`);
  const crease = obj.userData.spec ? (obj.userData.crease ?? ops.creaseOf(obj.geometry)) : obj.userData.crease;
  const r = sculpt(obj, strokes);
  // Imagem de modelo importado tem lugar certo na peça; o resto refaz a projeção em metros.
  if (!ownUV(obj)) ops.boxUV(r.geometry);
  carryShapes(obj, obj.geometry, r.geometry);
  carryWeights(obj.geometry, r.geometry);
  obj.geometry.dispose();
  obj.geometry = r.geometry;
  if (obj.userData.spec) obj.userData.base = obj.userData.spec.type;
  if (crease !== undefined) obj.userData.crease = crease;
  delete obj.userData.spec;
  obj.userData.shape = "mesh";
  refreshDecals(obj);
  return r;
}

// Faces planas grandes (furo numa parede) sobrevivem às edições que mantêm a ordem dos triângulos.
function withPolys(geo: THREE.BufferGeometry, mesh: THREE.Mesh): THREE.BufferGeometry {
  const old = mesh.userData.polys as number[] | undefined;
  if (old) geo.userData.polys = Array.from({ length: ops.triangleCount(geo) }, (_, i) => old[i] ?? -1);
  return geo;
}

// Modo de edição: a malha vista como vértices, arestas e faces numerados (mesmos números na janela).
export function meshTopology(name: string): { topology: topo.Topology; mesh: THREE.Mesh } {
  const obj = find(name);
  if (!(obj instanceof THREE.Mesh)) throw new Error(`"${name}" não é uma peça com malha`);
  return { topology: topo.topology(obj.geometry, obj.userData.polys), mesh: obj };
}

export async function editTopology(name: string, sel: topo.Selection, op: (t: topo.Topology) => topo.EditResult): Promise<{ info: string; selection: topo.Selection; topology: topo.Topology }> {
  let result: topo.EditResult | null = null;
  const obj = await editMesh(name, (geo, mesh) => {
    const t = topo.topology(geo, mesh.userData.polys);
    topo.checkSelection(t, sel);
    result = op(t);
    return topo.toGeometry(result.mesh);
  });
  const t = topo.topology(obj.geometry, obj.userData.polys);
  return { info: result!.info, selection: topo.resolveSelection(t, result!), topology: t };
}

export async function extrudeFaces(name: string, sel: ops.FaceSelection, distance: number, inset: number): Promise<number> {
  let faces = 0;
  await editMesh(name, (geo, mesh) => {
    const r = ops.extrudeFaces(geo, sel, distance, inset);
    faces = r.faces;
    return withPolys(r.geo, mesh);
  });
  return faces;
}

// Centro e deslocamento chegam no espaço do mundo; a geometria vive no espaço da peça.
export async function deformMesh(name: string, center: Vec3, radius: number, offset: Vec3): Promise<number> {
  let moved = 0;
  await editMesh(name, (geo, mesh) => {
    scene.updateMatrixWorld(true);
    const c = mesh.worldToLocal(new THREE.Vector3(...center));
    const tip = mesh.worldToLocal(new THREE.Vector3(...center).add(new THREE.Vector3(...offset)));
    const scale = mesh.getWorldScale(new THREE.Vector3());
    const r = radius / Math.max(Math.min(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z)), 1e-6);
    const out = ops.deform(geo, c, r, tip.sub(c));
    moved = out.moved;
    return withPolys(out.geo, mesh);
  });
  return moved;
}

export async function subdivideMesh(name: string, levels: number, smooth: boolean) {
  await editMesh(name, (geo) => ops.subdivide(geo, levels, smooth));
}

export async function addDetail(name: string, amount: number, frequency: number, octaves: number, seed: number) {
  await editMesh(name, (geo) => ops.displace(geo, amount, frequency, octaves, seed));
}

export async function smoothMesh(name: string, iterations: number, strength: number) {
  await editMesh(name, (geo) => ops.smooth(geo, iterations, strength));
}

// Num grupo, vale pra cada peça de dentro. Mantém quina viva, cor e lugar da textura.
// tolerance = quanto a forma pode mudar, em % do tamanho da peça: tira só o que sobra.
export async function simplifyMesh(name: string, ratio: number, tolerance?: number): Promise<{ before: number; after: number }> {
  await simplifyReady;
  let [before, after] = [0, 0];
  const done = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  const meshes: THREE.Mesh[] = [];
  find(name).traverse((o) => o instanceof THREE.Mesh && meshes.push(o));
  if (!meshes.length) throw new Error(`"${name}" não tem peças com malha`);
  for (const obj of meshes) {
    const src = obj.geometry as THREE.BufferGeometry;
    const now = ops.triangleCount(src);
    before += now;
    let next = done.get(src);
    if (!next) {
      if (!src.boundingSphere) src.computeBoundingSphere();
      const flat = Boolean(obj.userData.flat);
      next = tolerance === undefined ? lighter(src, { triangles: Math.max(4, now * ratio), flat }) : lighter(src, { error: (src.boundingSphere!.radius * 2 * tolerance) / 100, flat });
      const left = ops.triangleCount(next);
      if (!left || left >= now) next = src;
      done.set(src, next);
    }
    after += ops.triangleCount(next);
    if (next === src) continue;
    if (!obj.userData.flat) obj.userData.crease ??= ops.creaseOf(src);
    obj.geometry = next;
    if (obj.userData.spec) obj.userData.base = obj.userData.spec.type;
    delete obj.userData.spec;
    delete obj.userData.polys;
    obj.userData.shape = "mesh";
  }
  return { before, after };
}

export interface TextureSpec {
  kind: string;
  color: string;
  color2: string;
  scale: number;
  bump: number;
  seed: number;
}

// Guarda a receita da textura no material; quem desenha a imagem são as janelas.
export function setTexture(name: string, spec: TextureSpec | null): string[] {
  const done: string[] = [];
  find(name).traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    dropPictures(o);
    const mats = (Array.isArray(o.material) ? o.material : [o.material]) as THREE.Material[];
    for (const m of mats) {
      // Objeto novo: o histórico de desfazer guarda o userData antigo por referência.
      // Textura comum e material inteligente não se misturam: o último pedido vale.
      const { texture: _t, smart: _s, pictures: _p, ...rest } = m.userData;
      m.userData = spec ? { ...rest, texture: spec } : rest;
    }
    done.push(o.name);
  });
  if (done.length === 0) throw new Error(`"${name}" não tem peças pra texturizar`);
  return done;
}

// Guarda a receita do material inteligente; a malha e as cores saem dela em compile().
export function setSmart(name: string, spec: SmartSpec | null): string[] {
  const done: string[] = [];
  find(name).traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    dropPictures(o);
    const mats = (Array.isArray(o.material) ? o.material : [o.material]) as THREE.Material[];
    for (const m of mats) {
      const { texture: _t, smart: _s, pictures: _p, ...rest } = m.userData;
      m.userData = spec ? { ...rest, smart: spec } : m.userData.texture ? { ...rest, texture: m.userData.texture } : rest;
    }
    done.push(o.name);
  });
  if (done.length === 0) throw new Error(`"${name}" não tem peças pra pôr material`);
  return done;
}

export function triangles(name: string): number {
  const obj = find(name);
  return obj instanceof THREE.Mesh ? ops.triangleCount(shownGeometry(obj)) : 0;
}

export function getShape(name: string): { spec: ShapeSpec; flat: boolean } | null {
  const obj = find(name);
  return obj.userData.spec ? { spec: obj.userData.spec, flat: Boolean(obj.userData.flat) } : null;
}

// Histórico pra desfazer: uma foto da cena e das animações antes de cada mudança (history.ts).
interface Snapshot extends Shot {
  label: string;
}
const undoStack: Snapshot[] = [];
const redoStack: Snapshot[] = [];
const HISTORY = 60;
// Teto do que o histórico prende além da cena de agora. Passou disso, os passos mais antigos saem.
const HISTORY_BYTES = 128 * 1024 * 1024;
const HISTORY_MIN = 3;
let lastShot: Shot | null = null;

function capture(label: string): Snapshot {
  lastShot = takeShot(scene, animations.values(), lastShot);
  return Object.assign(lastShot, { label });
}

function restore(snap: Snapshot, now: Shot = capture("")) {
  putBack(scene, animations, snap, now);
  lastShot = snap;
}

// Projeto salvo em arquivo: a cena de origem (não a compilada) e as animações.
// Com raw, as malhas vêm como estão na memória, pra virar texto aos poucos (project-file.ts).
export function projectState(raw = false): { scene: unknown; animations: unknown[]; pictures?: Record<string, string>; shapes?: unknown } {
  const { scene: sc, animations: an } = capture("");
  const pictures = savePictures(scene);
  const shapes = saveShapes(scene);
  return { scene: raw ? sc : plainGeometries(sc), animations: an, ...(Object.keys(pictures).length ? { pictures } : {}), ...(Object.keys(shapes).length ? { shapes } : {}) };
}

// Troca a cena inteira pela de um projeto (o histórico de desfazer é marcado por quem chama).
export function loadProjectState(data: { scene: unknown; animations: unknown[]; pictures?: unknown; shapes?: unknown }) {
  loadPictures(data.pictures);
  loadShapes(data.shapes);
  const loaded = new THREE.ObjectLoader().parse(data.scene as any);
  shareLists(loaded);
  forgetMasks();
  for (const child of [...scene.children]) child.removeFromParent();
  for (const child of [...loaded.children]) scene.add(child);
  scene.userData = loaded.userData;
  animations.clear();
  for (const json of data.animations) {
    const clip = THREE.AnimationClip.parse(json as THREE.AnimationClipJSON);
    animations.set(clip.name, clip);
  }
}

export function checkpoint(label: string): object {
  const snap = capture(label);
  undoStack.push(snap);
  let held = undoStack.reduce((n, s) => n + s.freed, 0);
  while (undoStack.length > HISTORY || (held > HISTORY_BYTES && undoStack.length > HISTORY_MIN)) held -= undoStack.shift()!.freed;
  redoStack.length = 0;
  return snap;
}

// A mudança deu erro: tira o ponto salvo e volta a cena, pra não sobrar mudança pela metade.
export function dropCheckpoint(snap: object) {
  const i = undoStack.indexOf(snap as Snapshot);
  if (i < 0) return;
  // Se outra mudança já entrou depois desta, voltar apagaria a dela.
  if (i === undoStack.length - 1) restore(snap as Snapshot);
  undoStack.splice(i, 1);
}

export function undo(): string {
  const snap = undoStack.pop();
  if (!snap) throw new Error("Nada pra desfazer");
  const now = capture(snap.label);
  redoStack.push(now);
  restore(snap, now);
  return snap.label;
}

export function redo(): string {
  const snap = redoStack.pop();
  if (!snap) throw new Error("Nada pra refazer");
  const now = capture(snap.label);
  undoStack.push(now);
  restore(snap, now);
  return snap.label;
}

export function historyState() {
  return {
    undo: undoStack.at(-1)?.label ?? null,
    redo: redoStack.at(-1)?.label ?? null,
  };
}

function assertFreeName(name: string) {
  if (!name.trim()) throw new Error("O nome não pode ser vazio");
  if (scene.getObjectByName(name)) throw new Error(`Já existe um objeto chamado "${name}"`);
}

function parentFor(name?: string): THREE.Object3D {
  return name ? find(name) : scene;
}

export function addShape(opts: {
  name: string;
  shape: ShapeSpec;
  material: MaterialSpec;
  parent?: string;
} & Transform): THREE.Mesh {
  assertFreeName(opts.name);
  let geo = buildGeometry(opts.shape);
  if (opts.material.flat) geo = facet(geo);
  // Coordenadas de textura em metros: a mesma textura tem o mesmo tamanho em toda peça.
  ops.boxUV(geo);
  const mesh = new THREE.Mesh(geo, buildMaterial(opts.material));
  mesh.name = opts.name;
  mesh.userData.shape = opts.shape.type;
  mesh.userData.spec = opts.shape;
  mesh.userData.flat = opts.material.flat;
  applyTransform(mesh, opts);
  parentFor(opts.parent).add(mesh);
  return mesh;
}

// Peça com malha pronta (modelo da biblioteca feito ponto a ponto).
export function addMesh(opts: { name: string; geometry: THREE.BufferGeometry; color: string; roughness: number; parent?: string }): THREE.Mesh {
  assertFreeName(opts.name);
  const mesh = new THREE.Mesh(ops.finalize(opts.geometry, false), buildMaterial({ color: opts.color, metalness: 0, roughness: opts.roughness, flat: false }));
  mesh.name = opts.name;
  Object.assign(mesh.userData, { shape: "mesh", base: "modelo pronto", flat: false });
  parentFor(opts.parent).add(mesh);
  return mesh;
}

export function addGroup(opts: { name: string; parent?: string } & Transform): THREE.Group {
  assertFreeName(opts.name);
  const group = new THREE.Group();
  group.name = opts.name;
  applyTransform(group, opts);
  parentFor(opts.parent).add(group);
  return group;
}

export function updateObject(opts: {
  name: string;
  newName?: string;
  parent?: string;
  color?: string;
  metalness?: number;
  roughness?: number;
  emissive?: string;
  opacity?: number;
} & Transform) {
  const obj = find(opts.name);
  if (opts.newName && opts.newName !== opts.name) {
    assertFreeName(opts.newName);
    if (obj instanceof THREE.Bone) {
      assertBoneName(opts.newName);
      renameBoneRefs(opts.name, opts.newName);
    } else for (const clip of animations.values()) renameNode(clip, opts.name, opts.newName);
    obj.name = opts.newName;
  }
  applyTransform(obj, opts);
  if (opts.parent !== undefined) {
    const target = opts.parent === "" ? scene : find(opts.parent);
    let p: THREE.Object3D | null = target;
    while (p) {
      if (p === obj) throw new Error("Um objeto não pode ficar dentro dele mesmo");
      p = p.parent;
    }
    // attach mantém a posição no mundo ao trocar de pai.
    target.attach(obj);
  }
  const wantsMaterial = [opts.color, opts.metalness, opts.roughness, opts.emissive, opts.opacity].some((v) => v !== undefined);
  if (wantsMaterial) {
    if (!(obj instanceof THREE.Mesh)) throw new Error(lightOf(obj) ? `"${obj.name}" é uma luz: mude cor e força com update_light` : `"${obj.name}" é um grupo e não tem material`);
    const mat = obj.material as THREE.MeshStandardMaterial;
    if (opts.color !== undefined) mat.color.set(opts.color);
    if (opts.metalness !== undefined) mat.metalness = opts.metalness;
    if (opts.roughness !== undefined) mat.roughness = opts.roughness;
    if (opts.emissive !== undefined) mat.emissive.set(opts.emissive);
    if (opts.opacity !== undefined) setOpacity(mat, opts.opacity);
  }
}

export function deleteObject(name: string): number {
  const obj = find(name);
  let count = 0;
  const gone = new Set<string>();
  obj.traverse((o) => {
    count++;
    gone.add(o.name);
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
  obj.removeFromParent();
  if (gone.size) {
    for (const [name, clip] of animations) {
      clip.tracks = clip.tracks.filter((t) => !gone.has(trackParts(t.name).node));
      if (clip.tracks.length === 0) animations.delete(name);
    }
  }
  return count;
}

// Animações que a última cópia trouxe junto, pra resposta da ferramenta.
export const copiedClips = { list: [] as string[] };
export function duplicateObject(opts: { name: string; newName: string; share?: boolean } & Transform): THREE.Object3D {
  const src = find(opts.name);
  assertFreeName(opts.newName);
  const copy = src.clone(true);
  copy.name = opts.newName;
  // Filhos copiados ganham sufixo pra continuar com nome único; ossos copiados usam "_" pra seguir válidos.
  const renamed = new Map<string, string>();
  copy.traverse((o) => {
    if (o !== copy && o.name) {
      // "tronco_1_casca" copiado pra "tronco_2" vira "tronco_2_casca"; sem o nome do grupo no começo, vai com sufixo.
      const own = o.name.startsWith(`${opts.name}_`) ? opts.newName + o.name.slice(opts.name.length) : null;
      const plain = own ?? (o instanceof THREE.Bone ? `${o.name}_${opts.newName}` : `${o.name} (${opts.newName})`);
      const next = freeName(plain).replace(o instanceof THREE.Bone ? /[^A-Za-z0-9_-]/g : /$^/, "_");
      renamed.set(o.name, next);
      o.name = next;
    } else if (o === copy) renamed.set(opts.name, opts.newName);
    if (o instanceof THREE.Mesh) {
      // share: a cópia usa a mesma malha. É seguro porque editar uma peça sempre cria uma malha nova pra ela.
      if (!opts.share) o.geometry = twin(o.geometry);
      o.material = (o.material as THREE.Material).clone();
    }
  });
  // Fila copiada junto com a curva segue a curva da cópia.
  const twins = new Map<string, string>();
  const originals: THREE.Object3D[] = [];
  src.traverse((o) => originals.push(o));
  let nth = 0;
  copy.traverse((o) => twins.set(originals[nth++].uuid, o.uuid));
  copy.traverse((o) => {
    const along = o.userData.along as { curve: string } | undefined;
    if (along) along.curve = twins.get(along.curve) ?? along.curve;
  });
  // Peças da cópia passam a seguir os ossos da cópia, se o esqueleto foi junto.
  copy.traverse((o) => {
    const bone = o.userData.bone as string | undefined;
    if (bone && renamed.has(bone)) o.userData.bone = renamed.get(bone);
    const skin = o.userData.skin as SkinRef | undefined;
    if (skin && renamed.has(skin.root)) o.userData.skin = { ...skin, root: renamed.get(skin.root), ...(skin.bones ? { bones: skin.bones.map((b) => renamed.get(b) ?? b) } : {}) };
  });
  applyTransform(copy, opts);
  src.parent!.add(copy);
  // Muitas cópias espalhadas no cenário ficam paradas: cada uma com animação própria pesaria à toa.
  copiedClips.list = opts.share ? [] : copyClips(renamed, opts.name, opts.newName);
  return copy;
}

// Várias cópias em fila (step) e/ou em círculo (turn em volta de center), a partir do original.
export function repeatObject(opts: { name: string; names: string[]; step?: Vec3; turn?: number; center?: Vec3; axis?: "x" | "y" | "z" }) {
  const src = find(opts.name);
  const center = new THREE.Vector3(...(opts.center ?? [0, 0, 0]));
  const step = new THREE.Vector3(...(opts.step ?? [0, 0, 0]));
  const axis = new THREE.Vector3(opts.axis === "x" ? 1 : 0, (opts.axis ?? "y") === "y" ? 1 : 0, opts.axis === "z" ? 1 : 0);
  opts.names.forEach((newName, i) => {
    const copy = duplicateObject({ name: opts.name, newName });
    const q = new THREE.Quaternion().setFromAxisAngle(axis, deg((opts.turn ?? 0) * (i + 1)));
    copy.position.copy(src.position).sub(center).applyQuaternion(q).add(center).addScaledVector(step, i + 1);
    copy.quaternion.copy(q).multiply(src.quaternion);
  });
}

// Vira a frente (+Z) do objeto pra outro objeto ou ponto do mundo, girando só em volta do eixo vertical.
export function faceTo(name: string, to: string | Vec3) {
  const obj = find(name);
  scene.updateMatrixWorld(true);
  const at = obj.getWorldPosition(new THREE.Vector3());
  const goal = typeof to === "string" ? worldBox(find(to)).getCenter(new THREE.Vector3()) : new THREE.Vector3(...to);
  const dir = goal.sub(at).setY(0);
  if (dir.length() < 1e-4) throw new Error(`"${name}" já está em cima do ponto pra onde deveria virar`);
  const world = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(dir.x, dir.z));
  obj.quaternion.copy(obj.parent!.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(world));
}

// Encosta a base do objeto na superfície de outro (terreno, mesa), na vertical do ponto de origem dele.
export function restOn(name: string, targetName: string) {
  const obj = find(name);
  const target = find(targetName);
  scene.updateMatrixWorld(true);
  for (let p: THREE.Object3D | null = target; p; p = p.parent) {
    if (p === obj) throw new Error(`"${targetName}" está dentro de "${name}"`);
  }
  const box = worldBox(obj);
  if (box.isEmpty()) throw new Error(`"${name}" não tem peças pra apoiar`);
  const at = obj.getWorldPosition(new THREE.Vector3());
  const top = worldBox(target).max.y;
  const ray = new THREE.Raycaster(new THREE.Vector3(at.x, top + 1, at.z), new THREE.Vector3(0, -1, 0));
  const inside = new Set<THREE.Object3D>();
  obj.traverse((o) => inside.add(o));
  const hit = asShown(target, () => ray.intersectObject(target, true)).find((h) => !inside.has(h.object));
  if (!hit) throw new Error(`"${name}" está em x=${fmt(at.x)}, z=${fmt(at.z)} e "${targetName}" não passa por ali. Mude a posição.`);
  const world = at.clone();
  world.y += hit.point.y - box.min.y;
  obj.position.copy(obj.parent!.worldToLocal(world));
}

// Desce ou sobe uma peça pra base ficar em y (no espaço do pai), depois que o relevo mudou o tamanho dela.
export function seatPart(name: string, y: number) {
  const obj = find(name) as THREE.Mesh;
  obj.updateMatrix();
  const geo = shownGeometry(obj).clone().applyMatrix4(obj.matrix);
  geo.computeBoundingBox();
  obj.position.y += y - geo.boundingBox!.min.y;
  geo.dispose();
}

// Formato que a janela usa pra reconstruir a cena com o ObjectLoader do three.js.
export function hasSmart(): boolean {
  let any = false;
  scene.traverse((o) => (any ||= o instanceof THREE.Mesh && Boolean(smartSpecOf(o))));
  return any;
}

// Faz antes, uma peça por vez e devolvendo o processo, as contas do material inteligente que faltam.
// Depois disso snapshot() e compile() acham tudo pronto.
export async function smartReady(only?: Only): Promise<void> {
  // Com alguém mexendo sem parar, uma hora a cena sai do jeito que está.
  for (let round = 0; round < 12; round++) {
    if (!hasSmart()) return;
    const out = copyTree(scene);
    if (only) keepOnly(out, only);
    out.updateMatrixWorld(true);
    applyModifiers(out);
    applyPlaces(out, false);
    const jobs: Generator<void, void>[] = [];
    applySmart(out, true, jobs);
    if (!jobs.length) return;
    const now = lastShot;
    for (const job of jobs) {
      // A peça já começada vai até o fim, senão a conta se perde.
      while (!job.next().done) await breathe();
      await breathe();
      if (lastShot !== now) break;
    }
  }
}

let lastSnapshot: any;
// Cena trocada inteira: o que foi montado pra anterior não serve mais.
function forgetMasks() {
  lastSnapshot = undefined;
  applySmart(new THREE.Group());
}

export function snapshot(): unknown {
  const ready = compile();
  // O que não mudou desde a última vez continua sendo o mesmo pedaço: é assim que se sabe o que mandar.
  const json = sceneJson(ready, lastSnapshot);
  const data = { ...json, geometries: [...(json.geometries ?? [])], pictures: usedPictures(ready) };
  // A janela também precisa das malhas de origem, pro modo de edição e pra prévia dos modificadores.
  const have = new Set((data.geometries ?? []).map((g: any) => g.uuid));
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !hasMods(o) || have.has(o.geometry.uuid)) return;
    have.add(o.geometry.uuid);
    data.geometries.push(o.geometry.toJSON());
  });
  lastSnapshot = json;
  return data;
}

function withPictures(ready: THREE.Scene): unknown {
  return { ...ready.toJSON(), pictures: usedPictures(ready) };
}

// Objetos escolhidos, sem os que já estão dentro de outro escolhido. Sem nomes, a cena inteira.
function pickMany(names?: string[]): THREE.Object3D[] {
  if (!scene.children.length) throw new Error("A cena está vazia");
  if (!names?.length) return [...scene.children];
  const set = new Set(names.map(find));
  return [...set].filter((o) => {
    for (let p = o.parent; p; p = p.parent) if (set.has(p)) return false;
    return true;
  });
}

function boxOf(objs: THREE.Object3D[]): THREE.Box3 {
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3();
  asShown(objs, () => objs.forEach((o) => box.expandByObject(o)));
  if (box.isEmpty()) for (const o of objs) box.expandByPoint(o.getWorldPosition(new THREE.Vector3()));
  return box;
}

// Move, gira e aumenta vários objetos como se fossem uma peça só, em volta de pivot (padrão: o meio da base deles).
export function transformMany(opts: { names?: string[]; move?: Vec3; rotate?: Vec3; scale?: number; pivot?: Vec3 }) {
  const objs = pickMany(opts.names);
  const box = boxOf(objs);
  const pivot = opts.pivot ? new THREE.Vector3(...opts.pivot) : box.getCenter(new THREE.Vector3()).setY(box.min.y);
  const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(...((opts.rotate ?? [0, 0, 0]).map(deg) as Vec3)));
  const s = opts.scale ?? 1;
  const whole = new THREE.Matrix4()
    .compose(pivot.clone().add(new THREE.Vector3(...(opts.move ?? [0, 0, 0]))), turn, new THREE.Vector3(s, s, s))
    .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
  const bones = new Map<string, { m: THREE.Matrix4; q: THREE.Quaternion }>();
  for (const o of objs) {
    // A mudança no mundo, vista do pai do objeto.
    const m = o.parent!.matrixWorld.clone().invert().multiply(whole).multiply(o.parent!.matrixWorld);
    o.updateMatrix();
    o.matrix.premultiply(m).decompose(o.position, o.quaternion, o.scale);
    if (o instanceof THREE.Bone) {
      const q = new THREE.Quaternion();
      m.decompose(new THREE.Vector3(), q, new THREE.Vector3());
      bones.set(o.name, { m, q });
    }
  }
  // Os quadros da animação guardam o lugar do osso em relação ao pai: precisam ir junto.
  for (const [name, clip] of animations) {
    if (!clip.tracks.some((t) => bones.has(t.name.split(".")[0]))) continue;
    const next = clip.clone();
    for (const t of next.tracks) {
      const [bone, prop] = t.name.split(".");
      const change = bones.get(bone);
      if (!change) continue;
      const size = t.getValueSize();
      for (let i = 0; i < t.values.length; i += size) {
        if (prop === "position") new THREE.Vector3().fromArray(t.values, i).applyMatrix4(change.m).toArray(t.values, i);
        else if (prop === "quaternion") new THREE.Quaternion().fromArray(t.values, i).premultiply(change.q).toArray(t.values, i);
        else if (prop === "scale") new THREE.Vector3().fromArray(t.values, i).multiplyScalar(s).toArray(t.values, i);
      }
    }
    animations.set(name, next);
  }
  return objs.length;
}

// Copia vários objetos (ou a cena inteira) pra dentro de um grupo novo, ao lado dos originais.
export function duplicateMany(newName: string, names?: string[], step?: Vec3): THREE.Object3D {
  const objs = pickMany(names);
  assertFreeName(newName);
  const width = boxOf(objs).getSize(new THREE.Vector3()).x;
  // Tudo passa por um grupo só, pra peça copiada seguir o osso copiado mesmo quando os dois estão soltos.
  const home = objs
    .map((o) => ({ o, parent: o.parent!, at: o.parent!.children.indexOf(o), pos: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() }))
    .sort((a, b) => a.at - b.at);
  const holder = new THREE.Group();
  holder.name = freeName("escolhidos");
  scene.add(holder);
  for (const o of objs) holder.attach(o);
  try {
    return duplicateObject({ name: holder.name, newName, position: step ?? [Number((width * 1.15).toFixed(3)), 0, 0] });
  } finally {
    for (const { o, parent, at, pos, q, s } of home) {
      holder.remove(o);
      o.parent = parent;
      parent.children.splice(at, 0, o);
      o.position.copy(pos);
      o.quaternion.copy(q);
      o.scale.copy(s);
    }
    holder.removeFromParent();
  }
}

// Junta objetos soltos num grupo, sem tirar nada do lugar.
export function groupMany(names: string[], newName: string): THREE.Group {
  const objs = pickMany(names);
  assertFreeName(newName);
  const box = boxOf(objs);
  const parent = objs.every((o) => o.parent === objs[0].parent) ? objs[0].parent! : scene;
  const group = new THREE.Group();
  group.name = newName;
  parent.add(group);
  parent.updateMatrixWorld(true);
  group.position.copy(parent.worldToLocal(box.getCenter(new THREE.Vector3()).setY(box.min.y)));
  group.updateMatrixWorld(true);
  for (const o of objs) group.attach(o);
  return group;
}

// Mesmo material em todas as peças escolhidas, inclusive as de dentro dos grupos.
export function paintMany(names: string[], look: { color?: string; metalness?: number; roughness?: number; emissive?: string; opacity?: number }): number {
  const meshes: string[] = [];
  for (const o of pickMany(names)) o.traverse((c) => c instanceof THREE.Mesh && meshes.push(c.name));
  for (const name of meshes) updateObject({ name, ...look });
  return meshes.length;
}

export function deleteMany(names: string[]): number {
  return pickMany(names).reduce((n, o) => n + deleteObject(o.name), 0);
}

export function clearScene() {
  for (const child of [...scene.children]) deleteObject(child.name);
  scene.userData = {};
  animations.clear();
  forgetMasks();
}

// Esqueleto e animação.
// A IA monta o personagem com peças rígidas, cria ossos e prende cada peça num osso.
// compile() transforma isso em SkinnedMesh de verdade (peso 1 no osso), que é o que Godot e Unity esperam.

export const animations = new Map<string, THREE.AnimationClip>();

function assertBoneName(name: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(name)) {
    throw new Error(`Nome de osso só pode ter letras sem acento, números, _ e - (recebido "${name}")`);
  }
}

function findBone(name: string): THREE.Bone {
  const obj = find(name);
  if (!(obj instanceof THREE.Bone)) throw new Error(`"${name}" não é um osso`);
  return obj;
}

function renameBoneRefs(from: string, to: string) {
  scene.traverse((o) => {
    if (o.userData.bone === from) o.userData.bone = to;
    if (o.userData.skin?.root === from) o.userData.skin = { ...o.userData.skin, root: to };
    if (o.userData.skin?.bones?.includes(from)) o.userData.skin = { ...o.userData.skin, bones: o.userData.skin.bones.map((b: string) => (b === from ? to : b)) };
  });
  for (const clip of animations.values()) renameNode(clip, from, to);
}

export function addBone(opts: { name: string; parent?: string } & Transform): THREE.Bone {
  assertFreeName(opts.name);
  assertBoneName(opts.name);
  const bone = new THREE.Bone();
  bone.name = opts.name;
  applyTransform(bone, opts);
  parentFor(opts.parent).add(bone);
  return bone;
}

// Prende uma peça (ou todas as peças de um grupo) num osso. A peça fica onde está; só passa a seguir o osso.
export function bindToBone(target: string, boneName: string): string[] {
  const obj = find(target);
  findBone(boneName);
  const bound: string[] = [];
  obj.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.userData.bone = boneName;
      delete o.userData.skin;
      dropWeights(o);
      bound.push(o.name);
    }
  });
  if (bound.length === 0) throw new Error(`"${target}" não tem nenhuma peça pra prender`);
  return bound;
}

// Osso de cima do esqueleto que combina com um objeto: dentro dele, dentro do grupo dele, ou o único da cena.
export function skeletonFor(target: string): THREE.Bone {
  const roots = (o: THREE.Object3D) => {
    const list: THREE.Bone[] = [];
    o.traverse((b) => {
      if (b instanceof THREE.Bone && !(b.parent instanceof THREE.Bone)) list.push(b);
    });
    // Com mais de um, vale o que tem mais ossos.
    const size = (b: THREE.Bone) => {
      let n = 0;
      b.traverse(() => n++);
      return n;
    };
    return list.sort((a, b) => size(b) - size(a));
  };
  const start = find(target);
  if (start instanceof THREE.Bone) return rootBone(start);
  const known = start.userData.skin?.root ?? start.userData.bone;
  const own = known && scene.getObjectByName(known);
  if (own instanceof THREE.Bone) return rootBone(own);
  for (let o: THREE.Object3D | null = start; o && o !== scene; o = o.parent) {
    const found = roots(o);
    if (found.length) return found[0];
  }
  const all = roots(scene);
  if (all.length === 1) return all[0];
  throw new Error(all.length ? `Há ${all.length} esqueletos na cena: diga qual (${all.map((b) => b.name).join(", ")})` : "A cena não tem ossos. Crie o esqueleto antes, com add_bone.");
}

// Quantos pontos diferentes a malha tem (vértice repetido na quina conta uma vez).
function corners(geo: THREE.BufferGeometry): number {
  const p = geo.getAttribute("position");
  const seen = new Set<string>();
  for (let i = 0; i < p.count && seen.size < 100; i++) seen.add([p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(5)).join());
  return seen.size;
}

// Prende a pele no esqueleto inteiro: os pesos saem em compile(), então acompanham a malha e os ossos.
export function bindSkin(target: string, boneName: string | undefined, soft: number): { root: string; bound: string[]; kept: string[]; weak: string[] } {
  const obj = find(target);
  const root = boneName ? findBone(boneName) : skeletonFor(target);
  const all: THREE.Mesh[] = [];
  obj.traverse((o) => {
    if (o instanceof THREE.Mesh) all.push(o);
  });
  if (!all.length) throw new Error(`"${target}" não tem nenhuma peça pra prender`);
  // Num grupo, o que já está preso num osso só (espada na mão, olho) continua assim.
  const loose = all.filter((m) => !m.userData.bone);
  const use = loose.length ? loose : all;
  for (const m of use) {
    delete m.userData.bone;
    dropWeights(m);
    m.userData.skin = { root: root.name, soft } satisfies SkinRef;
  }
  let bones = 0;
  root.traverse((b) => {
    if (b instanceof THREE.Bone) bones++;
  });
  const weak = bones > 1 ? use.filter((m) => corners(shownGeometry(m)) < 24).map((m) => m.name) : [];
  return { root: root.name, bound: use.map((m) => m.name), kept: all.filter((m) => !use.includes(m)).map((m) => m.name), weak };
}

export function unbind(target: string): number {
  let n = 0;
  find(target).traverse((o) => {
    if (o.userData.bone || o.userData.skin) {
      delete o.userData.bone;
      delete o.userData.skin;
      if (o instanceof THREE.Mesh) dropWeights(o);
      n++;
    }
  });
  return n;
}

export interface Keyframe {
  time: number;
  position?: Vec3;
  rotation?: Vec3;
  scale?: Vec3;
  shapes?: Record<string, number>;
}

export function addAnimation(opts: {
  name: string;
  duration: number;
  tracks: { bone: string; keyframes: Keyframe[] }[];
}): THREE.AnimationClip {
  if (animations.has(opts.name)) throw new Error(`Já existe uma animação chamada "${opts.name}"`);
  const tracks: THREE.KeyframeTrack[] = [];
  for (const t of opts.tracks) {
    const bone = find(t.bone);
    const keys = [...t.keyframes].sort((a, b) => a.time - b.time);
    for (const k of keys) {
      if (k.time < 0 || k.time > opts.duration) {
        throw new Error(`Quadro em ${k.time}s fora da animação (0 a ${opts.duration}s) no osso "${t.bone}"`);
      }
    }
    const pos = keys.filter((k) => k.position);
    if (pos.length) {
      tracks.push(new THREE.VectorKeyframeTrack(`${bone.name}.position`, pos.map((k) => k.time), pos.flatMap((k) => k.position!)));
    }
    const rot = keys.filter((k) => k.rotation);
    if (rot.length) {
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      const values = rot.flatMap((k) => {
        e.set(deg(k.rotation![0]), deg(k.rotation![1]), deg(k.rotation![2]));
        return q.setFromEuler(e).toArray();
      });
      tracks.push(new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, rot.map((k) => k.time), values));
    }
    const scl = keys.filter((k) => k.scale);
    if (scl.length) {
      tracks.push(new THREE.VectorKeyframeTrack(`${bone.name}.scale`, scl.map((k) => k.time), scl.flatMap((k) => k.scale!)));
    }
    for (const shape of new Set(keys.flatMap((k) => Object.keys(k.shapes ?? {})))) {
      const own = keys.filter((k) => k.shapes?.[shape] !== undefined);
      for (const piece of piecesWith(bone, shape)) tracks.push(new THREE.NumberKeyframeTrack(`${piece}.morphTargetInfluences[${shape}]`, own.map((k) => k.time), own.map((k) => k.shapes![shape])));
    }
  }
  if (tracks.length === 0) throw new Error("A animação não tem nenhum quadro com posição, rotação, escala ou forma");
  const clip = new THREE.AnimationClip(opts.name, opts.duration, tracks);
  animations.set(opts.name, clip);
  return clip;
}

export function deleteAnimation(name: string) {
  if (!animations.delete(name)) throw new Error(`Não existe animação chamada "${name}"`);
}

function rootBone(bone: THREE.Bone): THREE.Bone {
  let root = bone;
  while (root.parent instanceof THREE.Bone) root = root.parent;
  return root;
}

// Cópia com os mesmos códigos. O userData é copiado só por fora: o three passaria ele inteiro por JSON a cada mudança.
function copyTree<T extends THREE.Object3D>(root: T): T {
  const from: THREE.Object3D[] = [];
  root.traverse((o) => from.push(o));
  const data = from.map((o) => o.userData);
  for (const o of from) o.userData = {};
  try {
    const out = root.clone(true) as T;
    let i = 0;
    out.traverse((o) => {
      o.uuid = from[i].uuid;
      o.userData = { ...data[i++] };
    });
    return out;
  } finally {
    from.forEach((o, i) => (o.userData = data[i]));
  }
}

// Cópia da cena pronta pra exportar ou desenhar: peças presas em ossos viram SkinnedMesh.
// Na exportação, as peças de cada esqueleto viram uma malha só (um esqueleto, como personagem de jogo).
export function compile(forExport = false, light = false, only?: Only): THREE.Scene {
  scene.updateMatrixWorld(true);
  const out = copyTree(scene);
  if (only) keepOnly(out, only);
  buildLights(out);
  if (forExport) delete out.userData.ambient;
  out.updateMatrixWorld(true);
  applyModifiers(out);
  applyPlaces(out, forExport);
  applySmart(out, Boolean(only));
  applyPaint(out);
  const colliders = forExport ? takeColliders(out) : [];
  attachShapes(out);
  const skeletons = new Map<THREE.Bone, THREE.Skeleton>();
  const bound: THREE.Mesh[] = [];
  out.traverse((o) => {
    if (o instanceof THREE.Mesh && (o.userData.bone || o.userData.skin)) bound.push(o);
  });
  const soft = softWeights(out, bound);

  for (const mesh of bound) {
    const bone = out.getObjectByName(mesh.userData.bone ?? mesh.userData.skin.root);
    if (!(bone instanceof THREE.Bone)) continue;
    const root = rootBone(bone);
    let skeleton = skeletons.get(root);
    if (!skeleton) {
      const bones: THREE.Bone[] = [];
      root.traverse((b) => {
        if (b instanceof THREE.Bone) bones.push(b);
      });
      skeleton = new THREE.Skeleton(bones);
      skeleton.uuid = root.uuid;
      skeletons.set(root, skeleton);
    }
    const holder = root.parent ?? out;
    // Leva a geometria pro espaço de quem segura o esqueleto, onde a malha vai morar.
    const toHolder = new THREE.Matrix4().copy(holder.matrixWorld).invert().multiply(mesh.matrixWorld);
    const index = skeleton.bones.indexOf(bone);
    const ready = ownWeights(mesh, scene.getObjectByName(mesh.name), skeleton.bones) ?? soft.get(mesh);
    const { geo, fresh } = boundGeometry(mesh, toHolder, ready ?? index, forExport);
    const count = geo.getAttribute("position").count;
    if (fresh) {
      const skinIndex = ready?.index ?? new Uint16Array(count * 4);
      const skinWeight = ready?.weight ?? new Float32Array(count * 4);
      for (let i = 0; i < count && !ready; i++) {
        skinIndex[i * 4] = index;
        skinWeight[i * 4] = 1;
      }
      geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndex, 4));
      geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeight, 4));
    }

    const skinned = new THREE.SkinnedMesh(geo, mesh.material);
    skinned.name = mesh.name;
    skinned.uuid = mesh.uuid;
    // A janela mostra e edita a transformação original da peça, não a da malha de pele.
    skinned.userData = {
      ...mesh.userData,
      source: {
        position: mesh.position.toArray(),
        rotation: [rad(mesh.rotation.x), rad(mesh.rotation.y), rad(mesh.rotation.z)],
        scale: mesh.scale.toArray(),
        parent: mesh.parent?.name ?? "",
      },
    };
    applyValues(skinned);
    holder.add(skinned);
    // Filhos da peça (raro) continuam no mesmo lugar do mundo.
    for (const child of [...mesh.children]) bone.attach(child);
    mesh.removeFromParent();
    skinned.updateMatrixWorld(true);
    skinned.bind(skeleton, skinned.matrixWorld);
  }
  const moved = new Map<string, string>();
  if (forExport) {
    // Só o editor usa; no arquivo pra engine seria peso morto.
    out.traverse((o) => {
      delete o.userData.polys;
      delete o.userData.fit;
      delete o.userData.crease;
      delete o.userData.modifiers;
      delete o.userData.modSource;
      delete o.userData.modNotes;
      delete o.userData.person;
      delete o.userData.part;
    });
    for (const skeleton of skeletons.values()) mergeSkinned(out, skeleton).forEach((to, from) => moved.set(from, to));
    shareGeometries(out);
    shareMaterials(out);
    // Sem textura, as coordenadas de textura só pesam no arquivo.
    const bare = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
    out.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const mats = (Array.isArray(o.material) ? o.material : [o.material]) as THREE.Material[];
      // A Godot pede as coordenadas de textura em malha com expressões.
      if (o.geometry.morphAttributes.position) return;
      if (!mats.some((m) => m.userData?.texture || m.userData?.smart || m.userData?.painted || m.userData?.pictures)) {
        // Cópia: a malha é a mesma da cena de origem, que precisa continuar com as coordenadas.
        const src = o.geometry;
        if (!bare.has(src)) bare.set(src, src.clone().deleteAttribute("uv"));
        o.geometry = bare.get(src)!;
      }
    });
  }
  if (forExport && light) {
    Object.assign(lightStats, { hidden: 0, before: 0, after: 0 });
    for (const top of [...out.children]) {
      // Juntar as peças apaga os objetos de dentro: a receita de longe passa pro que fica.
      let lod = lodOf(top);
      top.traverse((o) => (lod ??= lodOf(o)));
      const name = top.name;
      lighten(top);
      const kept = lod && out.getObjectByName(name);
      if (kept) kept.userData = { ...kept.userData, lod };
    }
  }
  attachColliders(out, colliders);
  out.animations = forExport ? forGame(retargetClips([...animations.values()], moved)) : [...animations.values()];
  if (only) keepClips(out);
  return out;
}

// Cópias que dividem a malha dividem também o material igual: no arquivo, sai uma malha só pra todas.
function shareMaterials(out: THREE.Object3D) {
  const users = new Map<THREE.BufferGeometry, THREE.Mesh[]>();
  out.traverse((o) => {
    if (o instanceof THREE.Mesh && !Array.isArray(o.material) && !o.material.userData?.smart && !strokesOf(o).length) users.set(o.geometry, [...(users.get(o.geometry) ?? []), o]);
  });
  const same = new Map<string, THREE.Material>();
  for (const list of users.values()) {
    if (list.length < 2) continue;
    for (const mesh of list) {
      const { uuid: _, ...look } = (mesh.material as THREE.Material).toJSON() as unknown as Record<string, unknown>;
      const key = JSON.stringify(look);
      if (!same.has(key)) same.set(key, mesh.material as THREE.Material);
      mesh.material = same.get(key)!;
    }
  }
}

// Pesos das peças com pele que dobra. As do mesmo esqueleto são calculadas juntas, pra emenda entre elas não abrir.
export function softWeights(out: THREE.Scene, bound: THREE.Mesh[]): Map<THREE.Mesh, SkinWeights> {
  const groups = new Map<string, THREE.Mesh[]>();
  for (const m of bound) {
    const ref = m.userData.skin as SkinRef | undefined;
    if (!ref || ref.bones || m.userData.bone || !(out.getObjectByName(ref.root) instanceof THREE.Bone)) continue;
    const key = `${ref.root}|${ref.soft}`;
    groups.set(key, [...(groups.get(key) ?? []), m]);
  }
  const done = new Map<THREE.Mesh, SkinWeights>();
  for (const meshes of groups.values()) {
    const ref = meshes[0].userData.skin as SkinRef;
    const start = out.getObjectByName(ref.root) as THREE.Bone;
    const root = rootBone(start);
    const bones: THREE.Bone[] = [];
    root.traverse((b) => {
      if (b instanceof THREE.Bone) bones.push(b);
    });
    const own = new Set<THREE.Object3D>();
    start.traverse((b) => own.add(b));
    const toHolder = (root.parent ?? out).matrixWorld.clone().invert();
    const at = bones.map((b) => ({
      at: new THREE.Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(toHolder),
      parent: bones.indexOf(b.parent as THREE.Bone),
      active: own.has(b),
    }));
    const parts = meshes.map((m) => ({ geo: m.geometry, matrix: toHolder.clone().multiply(m.matrixWorld) }));
    skinWeights(parts, at, ref.soft).forEach((w, i) => done.set(meshes[i], w));
  }
  return done;
}

// Medidas numa pose da animação: o que a foto não mostra (pé no chão, peça atravessando outra).
export function describePose(animation: string, time: number, target?: string): string {
  const clip = animations.get(animation);
  if (!clip) throw new Error(`Não existe animação chamada "${animation}"`);
  const only = new Set<string>();
  if (target) find(target).traverse((o) => only.add(o.name));
  const posed = compile();
  const mixer = new THREE.AnimationMixer(posed);
  // Sem LoopOnce, pedir o último instante dá a volta e mostra a pose do começo.
  mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1).play().clampWhenFinished = true;
  mixer.setTime(Math.min(time, clip.duration));
  posed.updateMatrixWorld(true);
  const lines = [`Pose de "${animation}" em ${fmt(Math.min(time, clip.duration))}s (limites no mundo, em metros):`];
  const all = new THREE.Box3();
  // Sem target, só o que a animação mexe: a casa e a floresta em volta não mudam com a pose.
  const moving = new Set<THREE.Object3D>();
  if (!target) for (const t of clip.tracks) posed.getObjectByName(trackParts(t.name).node)?.traverse((o) => void moving.add(o));
  const still = (o: THREE.Mesh) => !target && moving.size > 0 && !moving.has(o) && !(o instanceof THREE.SkinnedMesh && o.skeleton.bones.some((b) => moving.has(b)));
  let left = 0;
  posed.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || (target && !only.has(o.name))) return;
    if (still(o)) return void left++;
    // precise=true passa cada vértice pelos ossos, então a caixa segue a pose.
    const box = new THREE.Box3().expandByObject(o, true);
    all.union(box);
    lines.push(`- ${o.name}: de ${v3(box.min)} a ${v3(box.max)}`);
  });
  lines.push("", `Ponto mais baixo: y = ${fmt(all.min.y)}. Ponto mais alto: y = ${fmt(all.max.y)}.${left ? ` Fora da lista: ${left} ${left === 1 ? "peça parada" : "peças paradas"}.` : ""}`);
  return lines.join("\n");
}

// Peça presa que não mudou devolve a mesma malha de antes: a janela não recebe o personagem inteiro a cada mexida.
const boundCache = new WeakMap<THREE.BufferGeometry, { key: string; weights: unknown; geo: THREE.BufferGeometry }>();
function boundGeometry(mesh: THREE.Mesh, m: THREE.Matrix4, weights: unknown, forExport: boolean): { geo: THREE.BufferGeometry; fresh: boolean } {
  const key = m.elements.map((n) => Math.round(n * 1e6)).join();
  const hit = boundCache.get(mesh.geometry);
  if (!forExport && hit && hit.key === key && hit.weights === weights) return { geo: hit.geo, fresh: false };
  const geo = mesh.geometry.clone().applyMatrix4(m);
  moveMorphs(geo, m);
  if (!forExport) boundCache.set(mesh.geometry, { key, weights, geo });
  return { geo, fresh: true };
}

// A trilha com o último valor repetido no fim da animação.
function held(t: THREE.KeyframeTrack, end: number): THREE.KeyframeTrack {
  const out = t.clone();
  const size = t.getValueSize();
  out.times = Float32Array.from([...t.times, end]);
  out.values = Float32Array.from([...t.values, ...t.values.slice(-size)]);
  return out;
}

// Animação marcada pra repetir ganha o final "-loop", que a Godot entende e tira do nome.
function forGame(clips: THREE.AnimationClip[]): THREE.AnimationClip[] {
  return clips.map((c) => {
    const next = c.clone();
    // No glTF a duração é a do último quadro: sem um quadro no fim, o tempo parado de depois se perderia.
    const last = Math.max(...next.tracks.map((t) => t.times[t.times.length - 1]));
    if (last < c.duration - 1e-4) next.tracks[0] = held(next.tracks[0], c.duration);
    if (c.userData.loop !== true || /(loop|cycle)$/i.test(c.name)) return next;
    next.name = `${c.name}-loop`;
    return next;
  });
}

// Devolve pra qual malha foi cada peça com expressão.
function mergeSkinned(out: THREE.Scene, skeleton: THREE.Skeleton): Map<string, string> {
  const shaped: THREE.SkinnedMesh[] = [];
  out.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh && o.skeleton === skeleton && o.geometry.morphAttributes.position) shaped.push(o);
  });
  const { moved } = splitShaped(shaped, [...animations.values()], (g) => mergeGeometries(g, true), `${shaped[0]?.parent?.name || "personagem"}_rosto`);
  mergeStill(out, skeleton);
  return moved;
}

function mergeStill(out: THREE.Scene, skeleton: THREE.Skeleton) {
  const parts: THREE.SkinnedMesh[] = [];
  out.traverse((o) => {
    // Peça com material inteligente tem imagens só dela: fica numa malha separada.
    if (o instanceof THREE.SkinnedMesh && o.skeleton === skeleton && !o.userData.smartMaps && !o.userData.paintMaps && !o.morphTargetInfluences?.length) parts.push(o);
  });
  if (parts.length < 2) return;
  // Peça com vários materiais ou atributos diferentes não junta: fica uma malha por peça.
  if (parts.some((p) => Array.isArray(p.material))) return;
  const holder = parts[0].parent!;
  if (parts.some((p) => p.parent !== holder)) return;
  // mergeGeometries exige todas indexadas ou nenhuma, com os mesmos atributos.
  // Pele que dobra tem muito vértice repetido: ali vale manter o índice.
  const indexed = parts.some((p) => p.userData.skin);
  const geos = parts.map((p) => {
    if (!indexed) return p.geometry.index ? p.geometry.toNonIndexed() : p.geometry;
    if (!p.geometry.index) p.geometry.setIndex(Array.from({ length: p.geometry.getAttribute("position").count }, (_, i) => i));
    return p.geometry;
  });
  const merged = mergeGeometries(geos, true);
  if (!merged) return;
  const mesh = new THREE.SkinnedMesh(merged, parts.map((p) => p.material as THREE.Material));
  mesh.name = `${holder.name || "personagem"}_mesh`;
  mergeLooks(mesh);
  for (const p of parts) p.removeFromParent();
  holder.add(mesh);
  mesh.updateMatrixWorld(true);
  mesh.bind(skeleton, mesh.matrixWorld);
}

// Exportação leve de um objeto: tira as faces que ninguém vê e junta as peças paradas de mesmo material,
// pra engine desenhar uma vez em vez de uma por peça. As com material inteligente são juntadas depois,
// na janela que desenha as imagens (viewer/light-atlas.ts): daqui vai só a lista das faces à mostra.
export const lightStats = { hidden: 0, before: 0, after: 0 };
function lighten(top: THREE.Object3D) {
  top.updateMatrixWorld(true);
  const inverse = top.matrixWorld.clone().invert();
  const pieces: { mesh: THREE.Mesh; geo: THREE.BufferGeometry; solid: boolean; plain: boolean }[] = [];
  const visit = (o: THREE.Object3D) => {
    if (o instanceof THREE.Bone) return;
    if (o instanceof THREE.Mesh) lightStats.before++;
    if (o instanceof THREE.Mesh && !(o instanceof THREE.SkinnedMesh) && !Array.isArray(o.material) && !o.morphTargetInfluences?.length && o.matrixWorld.determinant() > 0) {
      const m = o.material as THREE.MeshStandardMaterial;
      const src = o.geometry;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", src.getAttribute("position").clone());
      geo.setAttribute("normal", src.getAttribute("normal").clone());
      if (m.userData?.texture || m.userData?.pictures) geo.setAttribute("uv", src.getAttribute("uv").clone());
      geo.setIndex(src.index ? src.index.clone() : Array.from({ length: src.getAttribute("position").count }, (_, i) => i));
      geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse, o.matrixWorld));
      pieces.push({ mesh: o, geo, solid: !m.transparent && m.opacity >= 1 && !m.alphaTest, plain: !m.userData?.smart && !m.userData?.painted });
    }
    for (const c of o.children) visit(c);
  };
  visit(top);
  const seen = visibleFaces(pieces);
  const groups = new Map<string, typeof pieces>();
  for (const [i, p] of pieces.entries()) {
    const index = seen.index[i];
    if (!p.plain) {
      if (!index) continue;
      lightStats.hidden += (p.geo.index!.count - index.length) / 3;
      p.mesh.userData = { ...p.mesh.userData, shownFaces: shownFaces(p.geo.index!, index) };
      continue;
    }
    if (index) {
      lightStats.hidden += (p.geo.index!.count - index.length) / 3;
      p.geo = compact(p.geo, index);
    }
    const m = p.mesh.material as THREE.MeshStandardMaterial;
    const recipe = m.userData?.texture;
    // Com receita de textura a cor sai dela, não do material.
    const key = [recipe ? JSON.stringify(recipe) : m.color.getHexString(), m.metalness, m.roughness, m.emissive.getHexString(), m.emissiveIntensity, m.opacity, m.alphaTest, m.side, JSON.stringify(m.userData?.pictures)].join("|");
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  let n = 0;
  const joined: THREE.Mesh[] = [];
  for (const parts of groups.values()) {
    const full = parts.filter((p) => p.geo.index!.count);
    const merged = full.length ? mergeGeometries(full.map((p) => p.geo), false) : null;
    if (full.length && !merged) continue;
    if (merged) {
      const mesh = new THREE.Mesh(merged, parts[0].mesh.material);
      mesh.name = full.length === 1 ? full[0].mesh.name : `${top.name}_parte_${++n}`;
      joined.push(mesh);
    }
    // No lugar da peça fica um grupo vazio, que segura os filhos dela.
    for (const { mesh: p } of parts) {
      const holder = new THREE.Group();
      holder.name = p === top ? p.name : `${p.name}_grupo`;
      p.matrix.decompose(holder.position, holder.quaternion, holder.scale);
      p.parent?.add(holder);
      for (const c of [...p.children]) holder.add(c);
      p.removeFromParent();
      if (p === top) top = holder;
    }
  }
  for (const m of joined) top.add(m);
  // Grupos que ficaram vazios só ocupam lugar na lista da engine.
  const clean = (o: THREE.Object3D) => {
    for (const c of [...o.children]) clean(c);
    if (o !== top && o instanceof THREE.Group && !o.children.length) o.removeFromParent();
  };
  clean(top);
  top.traverse((o) => {
    if (o instanceof THREE.Mesh) lightStats.after++;
  });
}

// Números das faces que sobraram: o índice cortado guarda a ordem do original.
function shownFaces(full: THREE.BufferAttribute, cut: number[]): number[] {
  const out: number[] = [];
  for (let f = 0, k = 0; k < cut.length; f++) {
    if (full.getX(f * 3) !== cut[k] || full.getX(f * 3 + 1) !== cut[k + 1] || full.getX(f * 3 + 2) !== cut[k + 2]) continue;
    out.push(f);
    k += 3;
  }
  return out;
}

// Tira da própria cena as faces que ninguém vê, onde as peças se encostam ou se atravessam.
// dry = só conta, sem mexer na cena.
// Em fatias: numa cena de 1 milhão de triângulos a conta passa de um segundo.
export async function removeHiddenSoon(target?: string) {
  const pieces = hiddenPieces(target);
  const seen = await inSlices(findVisible(pieces));
  // Alguém mexeu na cena no meio da conta: faz de novo, agora sem parar.
  const now = hiddenPieces(target);
  const still = now.length === pieces.length && now.every((p, i) => p.from === pieces[i].from && p.solid === pieces[i].solid && p.keep === pieces[i].keep && p.mesh === pieces[i].mesh && p.at.equals(pieces[i].at));
  return removeHiddenFaces(target, false, still ? seen : undefined);
}

function hiddenPieces(target?: string) {
  const root = target ? find(target) : scene;
  scene.updateMatrixWorld(true);
  const pieces: { mesh: THREE.Mesh; geo: THREE.BufferGeometry; from: THREE.BufferGeometry; at: THREE.Matrix4; solid: boolean; keep: boolean }[] = [];
  const visit = (o: THREE.Object3D) => {
    // O desgaste do material inteligente é desenhado pela forma da peça: cortar faces mudaria as manchas.
    // Com modificadores, a malha de origem não tem as faces que aparecem: ela fica inteira.
    // Peça presa em osso se mexe: o que está escondido agora pode aparecer na animação.
    if (o instanceof THREE.Bone || o.userData.bone || o.userData.skin) return;
    if (o instanceof THREE.Mesh && o.matrixWorld.determinant() > 0) {
      const m = o.material as THREE.MeshStandardMaterial;
      const shape = shownGeometry(o);
      const geo = new THREE.BufferGeometry().setAttribute("position", shape.getAttribute("position").clone());
      geo.setIndex(shape.index ?? Array.from({ length: geo.getAttribute("position").count }, (_, i) => i));
      pieces.push({ mesh: o, from: shape, at: o.matrixWorld.clone(), geo: geo.applyMatrix4(o.matrixWorld), solid: !m.transparent && m.opacity >= 1 && !m.alphaTest, keep: Boolean(m.userData?.smart) || hasMods(o) });
    }
    for (const c of o.children) visit(c);
  };
  visit(root);
  return pieces;
}

export function removeHiddenFaces(target?: string, dry = false, seen?: Seen): { before: number; removed: number; edited: number; buried: string[] } {
  const pieces = hiddenPieces(target);
  const before = pieces.reduce((n, p) => n + p.geo.index!.count / 3, 0);
  const { index, removed } = seen ?? visibleFaces(pieces);
  if (dry) return { before, removed, edited: 0, buried: [] };
  const buried: string[] = [];
  let edited = 0;
  for (const [i, { mesh }] of pieces.entries()) {
    const keep = index[i];
    if (!keep) continue;
    if (!keep.length && !mesh.children.length) {
      buried.push(mesh.name);
      continue;
    }
    edited++;
    const next = compact(mesh.geometry, keep);
    mesh.geometry.dispose();
    mesh.geometry = next;
    if (mesh.userData.spec) mesh.userData.base = mesh.userData.spec.type;
    delete mesh.userData.spec;
    delete mesh.userData.polys;
    mesh.userData.shape = "mesh";
  }
  for (const n of buried) if (scene.getObjectByName(n)) deleteObject(n);
  return { before, removed, edited, buried };
}

// Guarda só os vértices que o índice usa.
function compact(geo: THREE.BufferGeometry, index: number[]): THREE.BufferGeometry {
  const map = new Map<number, number>();
  const next = index.map((v) => {
    let i = map.get(v);
    if (i === undefined) map.set(v, (i = map.size));
    return i;
  });
  const out = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(geo.attributes)) {
    const src = attr as THREE.BufferAttribute;
    const data = new Float32Array(map.size * src.itemSize);
    for (const [from, to] of map) for (let c = 0; c < src.itemSize; c++) data[to * src.itemSize + c] = src.getComponent(from, c);
    out.setAttribute(name, new THREE.BufferAttribute(data, src.itemSize));
  }
  return out.setIndex(next);
}

export const fmt = (n: number) => Number(n.toFixed(3));
export const v3 = (v: THREE.Vector3 | THREE.Euler, f = (n: number) => n) => `[${fmt(f(v.x))}, ${fmt(f(v.y))}, ${fmt(f(v.z))}]`;

// Caixa no mundo medida vértice por vértice: a rápida cresce quando a peça está girada.
export function worldBox(obj: THREE.Object3D): THREE.Box3 {
  return asShown(obj, () => withShapes(obj, () => exactBox(obj)));
}

export function kindOf(obj: THREE.Object3D): string {
  const light = lightOf(obj);
  return light ? lightLabels[light.type] : obj instanceof THREE.Bone ? "osso" : obj instanceof THREE.Mesh ? (obj.userData.shape === "mesh" ? `malha editada de ${obj.userData.base ?? "forma"}` : obj.userData.shape ?? "mesh") : "grupo";
}

export function describeOne(obj: THREE.Object3D, depth: number, levels = Infinity, box = worldBox(obj)): string[] {
  const parts = [`${"  ".repeat(depth)}- ${obj.name} (${kindOf(obj)}) pos ${v3(obj.position)}`];
  if (obj.rotation.x || obj.rotation.y || obj.rotation.z) parts.push(`rot ${v3(obj.rotation, rad)}°`);
  if ([obj.scale.x, obj.scale.y, obj.scale.z].some((n) => fmt(n) !== 1)) parts.push(`escala ${v3(obj.scale)}`);
  if (!box.isEmpty()) parts.push(limits(box));
  parts.push(...traits(obj));
  if (obj instanceof THREE.Mesh) parts.push(trianglesText(shownTriangles(obj)));
  const lines = [parts.join(", ")];
  if (levels <= 0) {
    if (obj.children.length) lines[0] += `, ${obj.children.length} dentro`;
    return lines;
  }
  for (const child of obj.children) lines.push(...describeOne(child, depth + 1, levels - 1));
  return lines;
}

export const limits = (box: THREE.Box3) => `tamanho ${v3(box.getSize(new THREE.Vector3()))} de ${v3(box.min)} a ${v3(box.max)}`;
export const trianglesText = (n: number) => `${Math.round(n).toLocaleString("pt-BR")} triângulos`;
export const shownTriangles = (m: THREE.Mesh) => ops.triangleCount(shownGeometry(m));

// O que a peça é, sem lugar nem medidas.
export function traits(obj: THREE.Object3D): string[] {
  const parts: string[] = [];
  const light = lightOf(obj);
  if (light) parts.push(describeLight(light));
  const hit = collisionOf(obj);
  if (hit) parts.push(`colisão ${hit.shape}`);
  const far = lodOf(obj);
  if (far) parts.push(`${far.levels} versão(ões) de longe`);
  if (obj.userData.bone) {
    const ok = scene.getObjectByName(obj.userData.bone) instanceof THREE.Bone;
    parts.push(ok ? `presa no osso ${obj.userData.bone}` : `presa no osso ${obj.userData.bone} (que não existe mais)`);
  }
  if (obj.userData.skin) {
    const ok = scene.getObjectByName(obj.userData.skin.root) instanceof THREE.Bone;
    parts.push(`pele que dobra no esqueleto ${obj.userData.skin.root}${ok ? "" : " (que não existe mais)"}`);
  }
  parts.push(...describeCurve(obj, scene));
  if (obj instanceof THREE.Mesh) {
    const m = obj.material as THREE.MeshStandardMaterial;
    parts.push(`cor #${m.color.getHexString()} metal ${fmt(m.metalness)} rugosidade ${fmt(m.roughness)}`);
    if (m.emissive.getHex()) parts.push(`luz própria #${m.emissive.getHexString()}`);
    if (m.opacity < 1) parts.push(`opacidade ${fmt(m.opacity)}`);
    const tex = m.userData?.texture as TextureSpec | undefined;
    const images = describeImages(obj);
    if (images) parts.push(images);
    if (obj.userData.uv && !obj.userData.decal) parts.push(`aberta em ${obj.userData.uv.islands ?? "?"} pedaço(s)`);
    if (tex) parts.push(`textura ${tex.kind} (${tex.color} e ${tex.color2}, ${tex.scale} m)`);
    const smart = m.userData?.smart as SmartSpec | undefined;
    const preset = smart && smartPresets[smart.preset];
    if (smart && preset) {
      const cores = [smart.color, smart.accent].filter(Boolean).join(" e ");
      parts.push(
        `material inteligente ${smart.preset} (${preset.label}${cores ? `, ${cores}` : ""}; desgaste ${fmt(smart.wear)}, sujeira ${fmt(smart.dirt)}, ${preset.topLabel.toLowerCase()} ${fmt(smart.top)}${smart.resolution ? `, imagem de ${smart.resolution} px` : ""})`,
      );
    }
    const strokes = strokesOf(obj).length;
    if (strokes) parts.push(`pintada à mão (${strokes} ${strokes === 1 ? "traço" : "traços"})`);
    const shapes = shapesOf(obj);
    if (shapes.length) parts.push(`formas ${shapes.map((s) => `${s.name} ${fmt(s.value)}`).join(", ")}`);
    const mods = modsOf(obj);
    if (mods.length) {
      const notes = hasMods(obj) ? resultOf(obj).notes : [];
      parts.push(`modificadores: ${mods.map((m, i) => `${i + 1}. ${modText(m)}`).join("; ")}${notes.length ? ` (atenção: ${notesText(notes, mods)})` : ""}`);
    }
  }
  return parts;
}

export function sceneTotals(all = worldBox(scene)): string {
  let pieces = 0;
  let tris = 0;
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    pieces++;
    tris += ops.triangleCount(shownGeometry(o));
  });
  const count = `${pieces} ${pieces === 1 ? "peça" : "peças"}, ${Math.round(tris).toLocaleString("pt-BR")} triângulos`;
  if (all.isEmpty()) return `Cena inteira: ${count}.`;
  return `Cena inteira: ${count}, tamanho ${v3(all.getSize(new THREE.Vector3()))} (m), de ${v3(all.min)} a ${v3(all.max)}. Tamanhos e limites no espaço do mundo.`;
}

// Resposta das ferramentas que mudam um objeto: só o que a IA não tinha como saber, que é a medida pronta no mundo.
// sent = o que ela mandou na chamada, e não precisa voltar.
export function describeChange(name: string, sent: { position?: number[]; rotation?: number[] } = {}, added = false): string {
  scene.updateMatrixWorld(true);
  const obj = find(name);
  const same = (v: THREE.Vector3 | THREE.Euler, asked: number[] | undefined, f = (n: number) => n) => [v.x, v.y, v.z].every((n, i) => Math.abs(f(n) - (asked?.[i] ?? 0)) < 1e-3);
  const parts: string[] = [];
  if (!same(obj.position, sent.position)) parts.push(`pos ${v3(obj.position)}`);
  if (!same(obj.rotation, sent.rotation, rad)) parts.push(`rot ${v3(obj.rotation, rad)}°`);
  const box = worldBox(obj);
  if (!box.isEmpty()) parts.push(limits(box));
  const light = lightOf(obj);
  if (light) parts.push(describeLight(light));
  let own = 0;
  let pieces = 0;
  obj.traverse((o) => o instanceof THREE.Mesh && (pieces++, (own += shownTriangles(o))));
  if (pieces) parts.push(pieces > 1 ? `${pieces} peças com ${trianglesText(own)}` : trianglesText(own));
  // O total da cena só interessa quando entrou peça nova.
  let all = 0;
  if (added) scene.traverse((o) => o instanceof THREE.Mesh && (all += shownTriangles(o)));
  if (all > own) parts.push(`cena com ${trianglesText(all)}`);
  return parts.length ? `${parts.join(", ")}.` : "";
}

export function boxText(names?: string[]): string {
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3();
  for (const o of names ? names.map(find) : [scene]) box.union(worldBox(o));
  return box.isEmpty() ? "sem malha" : limits(box);
}

export function describeScene(target?: string, levels = Infinity): string {
  if (scene.children.length === 0) return "A cena está vazia.";
  scene.updateMatrixWorld(true);
  if (target) return describeOne(find(target), 0, levels).join("\n");
  const lines = scene.children.flatMap((c) => describeOne(c, 0, levels));
  lines.push("", sceneTotals());
  const ambient = describeAmbient();
  if (ambient) lines.push(ambient);
  if (animations.size) {
    lines.push("", "Animações:");
    for (const clip of animations.values()) {
      const bones = [...new Set(clip.tracks.map((t) => trackParts(t.name).node))];
      lines.push(`- ${clip.name}: ${fmt(clip.duration)}s, ossos ${bones.join(", ")}`);
    }
  }
  return lines.join("\n");
}

// A exportação acontece na janela escondida (que sabe desenhar as texturas); aqui só sai a cena pronta e o arquivo é gravado.
export function exportSnapshot(light = false, only?: Only): unknown {
  return withPictures(compile(true, light, only));
}

export async function writeExport(path: string, data: Uint8Array): Promise<{ path: string; bytes: number }> {
  const buffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const full = resolve(path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, buffer);
  return { path: full, bytes: buffer.byteLength };
}
