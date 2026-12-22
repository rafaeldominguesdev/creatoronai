import * as THREE from "three";
import { ConvexHull } from "three/examples/jsm/math/ConvexHull.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { lighter, weld } from "./simplify.js";

// Colisão pro jogo: a peça guarda só a receita (userData.collision). A forma sai dela na hora de exportar,
// com o final de nome que a Godot transforma em StaticBody3D, então acompanha qualquer mudança na peça.
export const collisionShapes = ["auto", "box", "sphere", "capsule", "convex", "mesh"] as const;
export type CollisionShape = (typeof collisionShapes)[number];
export interface CollisionSpec {
  // ignore: a peça não entra na colisão do grupo de fora (folha, grama, corda).
  shape: CollisionShape | "ignore";
  // Limite de triângulos da forma "mesh".
  triangles?: number;
}
export const collisionLabels: Record<string, string> = {
  auto: "automática",
  box: "caixa",
  sphere: "esfera",
  capsule: "cápsula",
  convex: "casca (envolve a peça)",
  mesh: "malha simplificada",
  ignore: "fora da colisão",
};
export const MESH_TRIANGLES = 2000;
// Casca com ponto demais pesa na física: isto basta pra qualquer objeto de cenário.
const HULL_POINTS = 48;

export const collisionOf = (o: THREE.Object3D) => o.userData.collision as CollisionSpec | undefined;

export interface Collider {
  name: string;
  shape: Exclude<CollisionShape, "auto">;
  // No espaço do objeto dono.
  geometry: THREE.BufferGeometry;
  triangles: number;
}

// Malhas que entram na colisão de um objeto: as de dentro, menos as que têm receita própria.
function sources(owner: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  const visit = (o: THREE.Object3D) => {
    if (o !== owner && collisionOf(o)) return;
    if (o instanceof THREE.Mesh) out.push(o);
    o.children.forEach(visit);
  };
  visit(owner);
  return out;
}

// Pontos mais longe em muitas direções: a casca deles é a da peça, sem os pontos que quase não mudam nada.
function extremes(p: Float32Array): THREE.Vector3[] {
  const dirs: number[][] = [];
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) dirs.push([x, y, z]);
  for (let i = 0; i < HULL_POINTS; i++) {
    const y = 1 - (2 * (i + 0.5)) / HULL_POINTS;
    const a = i * Math.PI * (3 - Math.sqrt(5));
    const r = Math.sqrt(1 - y * y);
    dirs.push([Math.cos(a) * r, y, Math.sin(a) * r]);
  }
  const picked = new Map<string, THREE.Vector3>();
  for (const [x, y, z] of dirs) {
    let best = -Infinity;
    let at = 0;
    for (let i = 0; i < p.length; i += 3) {
      const d = p[i] * x + p[i + 1] * y + p[i + 2] * z;
      // Empate (face reta) fica sempre com o primeiro ponto achado.
      if (d > best + 1e-7) [best, at] = [d, i];
    }
    const v = new THREE.Vector3(p[at], p[at + 1], p[at + 2]);
    picked.set(v.toArray().map((n) => n.toFixed(5)).join(), v);
  }
  return [...picked.values()];
}

function hullOf(points: THREE.Vector3[]): { geometry: THREE.BufferGeometry; volume: number } {
  const hull = new ConvexHull().setFromPoints(points);
  const out: number[] = [];
  let volume = 0;
  for (const f of hull.faces) {
    const v = [f.edge.head().point, f.edge.next.head().point, f.edge.next.next.head().point];
    volume += v[0].dot(v[1].clone().cross(v[2])) / 6;
    for (const q of v) out.push(q.x, q.y, q.z);
  }
  return { geometry: indexed(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(out, 3))), volume };
}

function indexed(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const { index, from } = weld(geo, ["position"]);
  const p = geo.getAttribute("position");
  const xyz = new Float32Array(from.length * 3);
  from.forEach((v, i) => xyz.set([p.getX(v), p.getY(v), p.getZ(v)], i * 3));
  return new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(xyz, 3)).setIndex([...index]);
}

export function buildCollider(owner: THREE.Object3D): Collider | null {
  const spec = collisionOf(owner);
  if (!spec || spec.shape === "ignore") return null;
  owner.updateWorldMatrix(true, true);
  const back = owner.matrixWorld.clone().invert();
  const parts: THREE.BufferGeometry[] = [];
  // Volume de verdade das peças: diz se a forma é cheia ou tem vão (arco, casa oca, cerca).
  let solid = 0;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (const m of sources(owner)) {
    const src = m.geometry as THREE.BufferGeometry;
    if (!src.getAttribute("position")?.count) continue;
    const g = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(Float32Array.from(src.getAttribute("position").array), 3));
    g.setIndex(src.index ? Array.from(src.index.array) : Array.from({ length: src.getAttribute("position").count }, (_, i) => i));
    g.applyMatrix4(back.clone().multiply(m.matrixWorld));
    const p = g.getAttribute("position");
    let volume = 0;
    for (let i = 0; i < g.index!.count; i += 3) {
      a.fromBufferAttribute(p, g.index!.getX(i));
      b.fromBufferAttribute(p, g.index!.getX(i + 1));
      c.fromBufferAttribute(p, g.index!.getX(i + 2));
      volume += a.dot(b.cross(c)) / 6;
    }
    solid += Math.abs(volume);
    parts.push(g);
  }
  if (!parts.length) return null;
  const all = parts.length === 1 ? parts[0] : mergeGeometries(parts)!;
  const points = all.getAttribute("position").array as Float32Array;
  const box = new THREE.Box3().setFromArray(points);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const longest = Math.max(size.x, size.y, size.z, 1e-6);
  const flat = Math.min(size.x, size.y, size.z) < longest * 1e-4;

  // Esfera e cápsula são redondas no mundo: a escala do objeto sai antes de medir e volta no fim.
  const scale = owner.getWorldScale(new THREE.Vector3());
  scale.set(Math.abs(scale.x) || 1, Math.abs(scale.y) || 1, Math.abs(scale.z) || 1);
  const mid = center.clone().multiply(scale);
  const boxShape = () => new THREE.BoxGeometry(...(size.toArray().map((n) => Math.max(n, longest * 0.005)) as [number, number, number])).translate(center.x, center.y, center.z);
  const far = (skip?: number, half = 0) => {
    let r = 0;
    for (let i = 0; i < points.length; i += 3) {
      const d = [points[i] * scale.x - mid.x, points[i + 1] * scale.y - mid.y, points[i + 2] * scale.z - mid.z];
      if (skip !== undefined) d[skip] = Math.max(0, Math.abs(d[skip]) - half);
      r = Math.max(r, Math.hypot(d[0], d[1], d[2]));
    }
    return Math.max(r, 1e-6);
  };
  const back2 = (g: THREE.BufferGeometry) => g.translate(mid.x, mid.y, mid.z).scale(1 / scale.x, 1 / scale.y, 1 / scale.z);
  const real = size.clone().multiply(scale).toArray();
  // Personagem em pé: a cápsula é do corpo; medir os braços abertos fecharia uma passagem inteira.
  let person = false;
  owner.traverse((o) => (person ||= o instanceof THREE.Bone));
  person &&= real[1] >= Math.max(...real) * 0.8;
  const axis = person ? 1 : real.indexOf(Math.max(...real));
  const capsule = () => {
    // Raio da parte do meio e reta que sobra no eixo mais comprido.
    let r = 0;
    for (let i = 0; i < points.length; i += 3) {
      const d = [points[i] * scale.x - mid.x, points[i + 1] * scale.y - mid.y, points[i + 2] * scale.z - mid.z];
      d[axis] = 0;
      r = Math.max(r, Math.hypot(d[0], d[1], d[2]));
    }
    if (person) r = Math.min(r, real[1] * 0.17);
    r = Math.max(r, 1e-6);
    return { r, line: Math.max(0, real[axis] - r * 2) };
  };

  let shape = spec.shape as CollisionShape;
  let hull: ReturnType<typeof hullOf> | null = null;
  if (!flat && (shape === "auto" || shape === "convex")) hull = hullOf(extremes(points));
  if (shape === "auto") {
    const k = scale.x * scale.y * scale.z;
    const full = (hull?.volume ?? 0) * k;
    const { r, line } = capsule();
    const ball = (4 / 3) * Math.PI * far() ** 3;
    // Quina que sobra pra fora da ponta redonda (barril): a cápsula não serve.
    const fits = far(axis, line / 2) <= r * 1.06;
    const pill = Math.PI * r * r * line + (4 / 3) * Math.PI * r ** 3;
    if (person) shape = "capsule";
    else if (flat || size.x * size.y * size.z * k <= full * 1.12) shape = "box";
    else if (solid < hull!.volume * 0.5) shape = "mesh";
    else if (ball <= full * 1.25) shape = "sphere";
    else if (fits && pill <= full * 1.25) shape = "capsule";
    else shape = "convex";
  }
  if (flat && shape === "convex") shape = "box";

  let geometry: THREE.BufferGeometry;
  if (shape === "box") geometry = indexed(boxShape());
  else if (shape === "sphere") geometry = indexed(back2(new THREE.IcosahedronGeometry(far(), 2)));
  else if (shape === "capsule") {
    const { r, line } = capsule();
    const g = new THREE.CapsuleGeometry(r, line, 3, 12);
    if (axis === 0) g.rotateZ(-Math.PI / 2);
    if (axis === 2) g.rotateX(Math.PI / 2);
    geometry = indexed(back2(g));
  } else if (shape === "convex") geometry = hull!.geometry;
  else {
    const g = indexed(all);
    const limit = spec.triangles ?? MESH_TRIANGLES;
    // Primeiro o que não muda a forma; se ainda passar do limite, aperta até caber.
    geometry = lighter(g, { error: longest * 0.004 });
    if (geometry.index!.count / 3 > limit) geometry = lighter(g, { triangles: limit });
    geometry = indexed(geometry);
  }
  return { name: owner.name, shape: shape as Collider["shape"], geometry, triangles: geometry.index!.count / 3 };
}

export function buildColliders(root: THREE.Object3D): Collider[] {
  const out: Collider[] = [];
  root.traverse((o) => {
    if (!collisionOf(o)) return;
    const c = buildCollider(o);
    if (c) out.push(c);
  });
  return out;
}

// Final de nome que a Godot lê ao importar: some a malha e fica um StaticBody3D com a forma.
export const suffixOf = (shape: Collider["shape"]) => (shape === "mesh" ? "-colonly" : "-convcolonly");
export const isCollider = (name: string) => /-(conv)?colonly$/.test(name);

// Põe as formas na cena que vai pro arquivo. Se a peça foi juntada em outra, a forma fica no objeto que a contém.
export function attachColliders(out: THREE.Object3D, list: { collider: Collider; world: THREE.Matrix4; path: string[] }[]) {
  const grey = new THREE.MeshStandardMaterial({ color: "#888888" });
  out.updateMatrixWorld(true);
  for (const { collider, world, path } of list) {
    let home: THREE.Object3D = out;
    for (const name of path) {
      const o = out.getObjectByName(name) ?? out.getObjectByName(`${name}_grupo`);
      if (o && !(o instanceof THREE.SkinnedMesh)) {
        home = o;
        break;
      }
    }
    const mesh = new THREE.Mesh(collider.geometry, grey);
    mesh.name = `${collider.name}_colisao${suffixOf(collider.shape)}`;
    home.add(mesh);
    mesh.applyMatrix4(home.matrixWorld.clone().invert().multiply(world));
    mesh.updateMatrixWorld(true);
  }
}

// As formas da cena, medidas antes de a exportação juntar as peças.
export function takeColliders(out: THREE.Object3D) {
  const list: { collider: Collider; world: THREE.Matrix4; path: string[] }[] = [];
  out.traverse((o) => {
    const collider = collisionOf(o) ? buildCollider(o) : null;
    if (!collider) return;
    const path: string[] = [];
    for (let p: THREE.Object3D | null = o; p && p !== out; p = p.parent) path.push(p.name);
    list.push({ collider, world: o.matrixWorld.clone(), path });
  });
  return list;
}
