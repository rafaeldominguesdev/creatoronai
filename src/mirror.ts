import * as THREE from "three";
import { animations, buildGeometry, editMesh, facet, find, freeName, scene, type ShapeSpec, type Vec2, type Vec3 } from "./scene.js";
import * as ops from "./meshops.js";
import * as topo from "./topology.js";
import type { DecalRecipe } from "./decal.js";
import { ownUV } from "./images.js";
import { copyClips } from "./animedit.js";
import { mirrorShapes } from "./shapes.js";
import { mirrorStrokes, moveStrokes, strokesOf } from "./paint.js";
import { bakeModifiers, mirrorModifiers, modsOf, shownGeometry } from "./modifiers.js";

// Espelhar sem escala negativa: a posição e o giro são refletidos, e quem vira do outro lado é a malha.

export type Axis = "x" | "y" | "z";
const AXES: Axis[] = ["x", "y", "z"];

const PAIRS: [string, string][] = [
  ["esquerda", "direita"],
  ["esquerdo", "direito"],
  ["esq", "dir"],
  ["left", "right"],
  ["l", "r"],
];

function sameCase(model: string, word: string) {
  if (model === model.toUpperCase()) return word.toUpperCase();
  if (model[0] === model[0].toUpperCase()) return word[0].toUpperCase() + word.slice(1);
  return word;
}

// "braco_esq" vira "braco_dir", "Hand.L" vira "Hand.R", "LeftArm" vira "RightArm". Sem lado no nome, volta igual.
export function swapSides(name: string): string {
  const other = new Map(PAIRS.flatMap(([a, b]) => [[a, b], [b, a]]));
  const swap = (w: string) => sameCase(w, other.get(w.toLowerCase())!);
  // Palavra inteira entre separadores; uma letra só não vale no começo do nome.
  let out = name.replace(/(^|[^\p{L}])(esquerd[ao]|direit[ao]|esq|dir|left|right|l|r)(?=$|[^\p{L}])/giu, (all, sep, w) => (w.length === 1 && !sep ? all : sep + swap(w)));
  if (out === name) out = name.replace(/(Left|Right|Esq|Dir)(?=$|\p{Lu}|[^\p{L}])/gu, swap);
  // _e e _d (braco_e, perna_d) só no fim: no meio, "e" costuma ser a palavra.
  if (out === name) out = name.replace(/([_.\- ])([edED])(?=$|\.\d+$|_\d+$)/, (_, sep, w) => sep + sameCase(w, w.toLowerCase() === "e" ? "d" : "e"));
  return out;
}

// Medidas da forma do outro lado. null = a forma não descreve o espelho e a peça vira malha.
function mirroredSpec(spec: ShapeSpec, axis: Axis): ShapeSpec | null {
  const flip2 = (points: Vec2[]): Vec2[] => points.map(([x, y]) => (axis === "x" ? [-x, y] : [x, -y]));
  switch (spec.type) {
    case "cylinder":
      return axis === "y" ? { ...spec, radiusTop: spec.radiusBottom, radiusBottom: spec.radiusTop } : spec;
    case "cone":
      return axis === "y" ? { type: "cylinder", radiusTop: spec.radius, radiusBottom: 0, height: spec.height, segments: spec.segments } : spec;
    case "extrude":
      return axis === "z" ? spec : { ...spec, points: flip2(spec.points).reverse() };
    case "lathe":
      return axis === "y" ? { ...spec, points: flip2(spec.points) } : spec;
    case "loft":
      return { ...spec, sections: spec.sections.map((s) => s.map((p) => p.map((n, i) => (AXES[i] === axis ? -n : n)) as Vec3)) };
    case "curve": {
      const flip = (p: Vec3) => p.map((n, i) => (AXES[i] === axis ? -n : n)) as Vec3;
      return { ...spec, points: spec.points.map(flip), ...(spec.profile ? { profile: flip2(spec.profile) } : {}), ...(spec.twist ? { twist: -spec.twist } : {}) };
    }
    case "text":
      // Letra espelhada não é a mesma letra: vira malha.
      return null;
    case "plane":
      // Chão espelhado na vertical olha pra baixo, e a forma "plano" só olha pra cima.
      return axis === "y" ? null : spec;
    default:
      return spec;
  }
}

function samePoints(a: THREE.BufferGeometry, b: THREE.BufferGeometry): boolean {
  a.computeBoundingSphere();
  const cell = Math.max(a.boundingSphere!.radius * 1e-4, 1e-9);
  const cells = (g: THREE.BufferGeometry) => {
    const p = g.getAttribute("position");
    const set = new Set<string>();
    for (let i = 0; i < p.count; i++) set.add([p.getX(i), p.getY(i), p.getZ(i)].map((n) => Math.round(n / cell)).join());
    return set;
  };
  const inside = (g: THREE.BufferGeometry, set: Set<string>) => {
    const p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const c = [p.getX(i), p.getY(i), p.getZ(i)].map((n) => [Math.floor(n / cell), Math.ceil(n / cell)]);
      if (!c[0].some((x) => c[1].some((y) => c[2].some((z) => set.has(`${x || 0},${y || 0},${z || 0}`))))) return false;
    }
    return true;
  };
  return inside(a, cells(b)) && inside(b, cells(a));
}

// Aplica um espelho na malha e, se ela saiu do avesso, inverte a ordem dos vértices de cada triângulo.
function mirrorGeometry(src: THREE.BufferGeometry, m: THREE.Matrix4, keepUV = false): THREE.BufferGeometry {
  const geo = src.clone().applyMatrix4(m);
  if (m.determinant() < 0) {
    if (geo.index) {
      const idx = geo.index;
      for (let i = 0; i < idx.count; i += 3) {
        const b = idx.getX(i + 1);
        idx.setX(i + 1, idx.getX(i + 2));
        idx.setX(i + 2, b);
      }
    } else {
      for (const attr of Object.values(geo.attributes) as THREE.BufferAttribute[]) {
        const n = attr.itemSize;
        for (let i = 0; i < attr.count; i += 3)
          for (let c = 0; c < n; c++) {
            const b = attr.getComponent(i + 1, c);
            attr.setComponent(i + 1, c, attr.getComponent(i + 2, c));
            attr.setComponent(i + 2, c, b);
          }
      }
    }
  }
  if (!keepUV) ops.boxUV(geo);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function mirrorMesh(mesh: THREE.Mesh, m: THREE.Matrix4, signs: THREE.Vector3 | null) {
  // Peça entortada pelo pai não cabe nos eixos dos modificadores: a cópia fica com eles já aplicados.
  const mods = modsOf(mesh);
  if (mods.length && !signs) {
    bakeModifiers(mesh);
  } else if (mods.length) mesh.userData.modifiers = mirrorModifiers(mods, signs!);
  const geo = mirrorGeometry(mesh.geometry, m, ownUV(mesh));
  mesh.geometry = geo;
  if (strokesOf(mesh).length) mesh.userData.paint = moveStrokes(strokesOf(mesh), m);
  const glued = mesh.userData.decal as DecalRecipe | undefined;
  if (glued && signs) {
    const turn = (v: Vec3) => v.map((n, i) => n * signs.getComponent(i)) as Vec3;
    mesh.userData.decal = { ...glued, at: turn(glued.at), normal: turn(glued.normal), right: turn(glued.right), flip: signs.x * signs.y * signs.z < 0 ? !glued.flip : glued.flip };
  } else delete mesh.userData.decal;
  mirrorShapes(mesh, m, swapSides);
  mesh.material = (mesh.material as THREE.Material).clone();
  let spec = mesh.userData.spec as ShapeSpec | undefined;
  if (!spec) return;
  if (signs) {
    let next: ShapeSpec | null = spec;
    for (const a of AXES) if (next && signs[a] < 0) next = mirroredSpec(next, a);
    if (next) {
      let built = buildGeometry(next);
      if (mesh.userData.flat) built = facet(built);
      if (!ownUV(mesh) && samePoints(built, geo)) {
        ops.boxUV(built);
        mesh.geometry = built;
        mesh.userData.spec = next;
        mesh.userData.shape = next.type;
        return;
      }
    }
  }
  // Sem as medidas, os botões de forma sumiriam com o espelho: guarda a malha.
  mesh.userData.base = spec.type;
  mesh.userData.shape = "mesh";
  mesh.userData.crease ??= ops.creaseOf(geo);
  delete mesh.userData.spec;
}

const signsOf = (s: THREE.Vector3) => new THREE.Vector3(s.x < 0 ? -1 : 1, s.y < 0 ? -1 : 1, s.z < 0 ? -1 : 1);

// Mesma transformação vista por um pai espelhado (parent = sinais dos eixos dele). Devolve os sinais que passam pros filhos.
function mirrorLocal(o: THREE.Object3D, parent: THREE.Vector3): THREE.Vector3 {
  const det = parent.x * parent.y * parent.z;
  const own = signsOf(o.scale).multiply(parent);
  o.position.multiply(parent);
  const q = o.quaternion;
  o.quaternion.set(q.x * parent.x * det, q.y * parent.y * det, q.z * parent.z * det, q.w);
  o.scale.set(Math.abs(o.scale.x), Math.abs(o.scale.y), Math.abs(o.scale.z));
  return own;
}

export interface MirrorResult {
  name: string;
  at: number;
  where: string;
  notes: string[];
}

export function mirrorCopy(opts: { name: string; axis: Axis; at?: number; newName?: string }): MirrorResult {
  const src = find(opts.name);
  const { axis } = opts;
  const notes: string[] = [];
  scene.updateMatrixWorld(true);
  if (opts.newName && scene.getObjectByName(opts.newName)) throw new Error(`Já existe um objeto chamado "${opts.newName}"`);

  // O plano vive no espaço do grupo em volta; no meio de uma cadeia de ossos, é o grupo do personagem.
  let frame = src.parent!;
  while (frame instanceof THREE.Bone) frame = frame.parent!;
  const toFrame = frame.matrixWorld.clone().invert();

  const tree = new Set<THREE.Object3D>();
  src.traverse((o) => tree.add(o));
  const boneNames = new Set([...tree].filter((o) => o instanceof THREE.Bone).map((o) => o.name));
  // Peças presas num osso copiado costumam morar fora dele, soltas no grupo do personagem.
  const outside: THREE.Mesh[] = [];
  if (boneNames.size)
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh && !tree.has(o) && boneNames.has(o.userData.bone)) outside.push(o);
    });

  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  const measure = (o: THREE.Object3D) => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = new THREE.Matrix4().multiplyMatrices(toFrame, o.matrixWorld);
    const pos = shownGeometry(o).getAttribute("position");
    for (let i = 0; i < pos.count; i++) box.expandByPoint(p.fromBufferAttribute(pos, i).applyMatrix4(m));
  };
  for (const o of [...tree, ...outside]) measure(o);
  if (box.isEmpty()) box.expandByPoint(p.setFromMatrixPosition(new THREE.Matrix4().multiplyMatrices(toFrame, src.matrixWorld)));
  const size = box.max[axis] - box.min[axis];
  const center = (box.max[axis] + box.min[axis]) / 2;

  let at = opts.at ?? 0;
  let where = opts.at !== undefined ? "" : frame === scene ? " (meio da cena)" : ` (centro de "${frame.name}")`;
  if (opts.at === undefined) {
    const rigged = src.userData.bone || src instanceof THREE.Bone;
    if (axis === "y") {
      at = box.max.y;
      where = " (em cima da peça)";
    } else if (Math.abs(center) <= size * 0.15 + 1e-6) {
      if (rigged) throw new Error(`"${opts.name}" fica bem no meio: a cópia cairia em cima dela mesma. Diga outro plano com at, ou deixe a peça igual dos dois lados (mode "symmetric").`);
      at = box.max[axis];
      where = " (encostado na peça, porque ela fica no meio)";
    }
  }

  const across = new THREE.Matrix4().makeScale(axis === "x" ? -1 : 1, axis === "y" ? -1 : 1, axis === "z" ? -1 : 1);
  across.setPosition(axis === "x" ? 2 * at : 0, axis === "y" ? 2 * at : 0, axis === "z" ? 2 * at : 0);
  const reflect = frame.matrixWorld.clone().multiply(across).multiply(toFrame);
  const flip = new THREE.Vector3(axis === "x" ? -1 : 1, axis === "y" ? -1 : 1, axis === "z" ? -1 : 1);

  const taken = new Set<string>();
  const free = (base: string, bone: boolean) => {
    const clean = (s: string) => (bone ? s.replace(/[^A-Za-z0-9_-]/g, "_") : s);
    let name = clean(freeName(clean(base)));
    for (let i = 2; taken.has(name) || scene.getObjectByName(name); i++) name = clean(`${base}_${i}`);
    taken.add(name);
    return name;
  };
  const rename = (o: THREE.Object3D, root: string | null) => {
    const swapped = swapSides(o.name);
    if (swapped !== o.name) return free(swapped, o instanceof THREE.Bone);
    if (root === null) return free(`${o.name}_espelhado`, o instanceof THREE.Bone);
    if (o.name.startsWith(`${opts.name}_`)) return free(root + o.name.slice(opts.name.length), o instanceof THREE.Bone);
    return free(o instanceof THREE.Bone ? `${o.name}_${root}` : `${o.name} (${root})`, o instanceof THREE.Bone);
  };

  // Põe a cópia no lugar espelhado do original dentro do pai dado e devolve os sinais da malha dela.
  const place = (copy: THREE.Object3D, from: THREE.Object3D, parent: THREE.Object3D): { signs: THREE.Vector3; rest: THREE.Matrix4 | null } => {
    if (parent === frame && from.parent === frame) {
      copy.position.copy(from.position);
      copy.quaternion.copy(from.quaternion);
      copy.scale.copy(from.scale);
      const signs = mirrorLocal(copy, flip);
      copy.position[axis] += 2 * at;
      return { signs, rest: null };
    }
    const signs = signsOf(from.scale).multiply(flip);
    const local = parent.matrixWorld.clone().invert().multiply(reflect).multiply(from.matrixWorld).multiply(new THREE.Matrix4().makeScale(signs.x, signs.y, signs.z));
    local.decompose(copy.position, copy.quaternion, copy.scale);
    copy.updateMatrix();
    // Pai girado e esticado entorta a peça: o que não cabe em posição, giro e escala vai pra malha.
    const rest = copy.matrix.clone().invert().multiply(local);
    const straight = rest.elements.every((n, i) => Math.abs(n - (i % 5 === 0 ? 1 : 0)) < 1e-6);
    return { signs, rest: straight ? null : rest };
  };
  const reshape = (mesh: THREE.Mesh, signs: THREE.Vector3, rest: THREE.Matrix4 | null) => {
    const m = new THREE.Matrix4().makeScale(signs.x, signs.y, signs.z);
    mirrorMesh(mesh, rest ? rest.clone().multiply(m) : m, rest ? null : signs);
  };

  const renamed = new Map<string, string>();
  const made: string[] = [];
  const offPlane = (b: THREE.Object3D) => Math.abs(p.setFromMatrixPosition(b.matrixWorld).applyMatrix4(toFrame)[axis] - at) > 1e-3;
  // Osso do outro lado: o que já existe, o mesmo (se fica no meio) ou um novo, criado agora.
  const otherBone = (name: string): string => {
    const known = renamed.get(name);
    if (known) return known;
    const bone = scene.getObjectByName(name);
    if (!(bone instanceof THREE.Bone)) return name;
    const swapped = swapSides(name);
    let next = name;
    if (swapped !== name && scene.getObjectByName(swapped) instanceof THREE.Bone) next = swapped;
    else if (swapped !== name || offPlane(bone)) {
      const parent = bone.parent instanceof THREE.Bone ? find(otherBone(bone.parent.name)) : bone.parent!;
      const twin = new THREE.Bone();
      twin.name = next = rename(bone, null);
      place(twin, bone, parent);
      parent.add(twin);
      twin.updateMatrixWorld(true);
      made.push(next);
    }
    renamed.set(name, next);
    return next;
  };

  // O osso copiado vai pro par do pai dele: antebraço esquerdo entra no braço direito.
  const parent = src.parent instanceof THREE.Bone ? find(otherBone(src.parent.name)) : src.parent!;
  const swappedRoot = swapSides(src.name);
  const rootName = opts.newName ?? rename(src, null);
  if (!opts.newName && swappedRoot !== src.name && rootName !== swappedRoot) notes.push(`"${swappedRoot}" já existia, então a cópia ficou com o nome "${rootName}"`);

  const root = src.clone(true);
  const pairs: [THREE.Object3D, THREE.Object3D][] = [];
  const pair = (a: THREE.Object3D, b: THREE.Object3D) => {
    pairs.push([a, b]);
    a.children.forEach((c, i) => pair(c, b.children[i]));
  };
  pair(src, root);
  for (const [from, copy] of pairs) {
    copy.name = from === src ? rootName : rename(from, rootName);
    renamed.set(from.name, copy.name);
  }
  const walk = (o: THREE.Object3D, signs: THREE.Vector3) => {
    if (o instanceof THREE.Mesh) reshape(o, signs, null);
    for (const c of o.children) walk(c, mirrorLocal(c, signs));
  };
  const spot = place(root, src, parent);
  if (spot.rest && root instanceof THREE.Mesh && !root.children.length) reshape(root, spot.signs, spot.rest);
  else walk(root, spot.signs);
  parent.add(root);
  root.updateMatrixWorld(true);

  for (const from of outside) {
    const copy = from.clone(false);
    copy.name = rename(from, null);
    const { signs, rest } = place(copy, from, from.parent!);
    reshape(copy, signs, rest);
    from.parent!.add(copy);
    copy.userData.bone = renamed.get(from.userData.bone);
    renamed.set(from.name, copy.name);
  }
  for (const [from, copy] of pairs) if (from.userData.bone) copy.userData.bone = otherBone(from.userData.bone);
  // Pele que dobra: a cópia segue o esqueleto copiado junto.
  for (const [from, copy] of pairs) if (from.userData.skin) copy.userData.skin = { ...from.userData.skin, root: renamed.get(from.userData.skin.root) ?? from.userData.skin.root, ...(from.userData.skin.bones ? { bones: from.userData.skin.bones.map((b: string) => renamed.get(b) ?? b) } : {}) };

  if (outside.length) notes.push(`Peças presas nesses ossos também foram espelhadas: ${outside.map((o) => renamed.get(o.name)).join(", ")}`);
  if (made.length) notes.push(`Ossos criados do outro lado: ${made.join(", ")}`);
  root.updateMatrixWorld(true);
  // Osso do outro lado que já existia continua com a animação dele.
  const fresh = new Set([...pairs.map(([, c]) => c.name), ...made]);
  const clips = copyClips(new Map([...renamed].filter(([, to]) => fresh.has(to))), opts.name, rootName, { axis: AXES.indexOf(axis), frame: frame.getWorldQuaternion(new THREE.Quaternion()).invert() });
  if (clips.length) notes.push(`A animação veio junto, espelhada: ${clips.join(", ")}`);
  return { name: rootName, at, where, notes };
}

// Peça simétrica: um lado manda e o outro é refeito igual, soldado no meio.
export async function makeSymmetric(opts: { name: string; axis: Axis; keep: "+" | "-"; at?: number }): Promise<{ info: string }> {
  const obj = find(opts.name);
  if (!(obj instanceof THREE.Mesh)) throw new Error(`"${opts.name}" é um grupo. Escolha uma peça, ou faça a cópia espelhada do grupo (mode "copy").`);
  // Peça girada: vale o eixo dela que mais acompanha o pedido.
  obj.updateMatrix();
  const cols = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  obj.matrix.extractBasis(cols[0], cols[1], cols[2]);
  const along = cols.map((c) => c.normalize()[opts.axis]);
  const best = along.reduce((b, v, i) => (Math.abs(v) > Math.abs(along[b]) + 1e-6 ? i : b), 0);
  const own = AXES[best];
  const keep = along[best] < 0 ? (opts.keep === "+" ? "-" : "+") : opts.keep;
  let at = opts.at;
  if (at === undefined) {
    // O zero da peça costuma ser o meio dela; se não for, usa o meio medido.
    const box = new THREE.Box3().setFromBufferAttribute(obj.geometry.getAttribute("position") as THREE.BufferAttribute);
    const size = box.max[own] - box.min[own];
    at = -box.min[own] > size * 0.2 && box.max[own] > size * 0.2 ? 0 : (box.max[own] + box.min[own]) / 2;
  }
  obj.userData.crease ??= ops.creaseOf(obj.geometry);
  await editMesh(opts.name, (geo) => topo.toGeometry(topo.mirror(topo.topology(geo, obj.userData.polys), own, keep, at).mesh));
  if (strokesOf(obj).length) obj.userData.paint = mirrorStrokes(strokesOf(obj), AXES.indexOf(own), keep === "+" ? 1 : -1, at);
  return { info: own === opts.axis ? "" : ` A peça está girada: foi usado o eixo ${own.toUpperCase()} dela.` };
}
