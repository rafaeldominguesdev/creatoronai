import "./polyfills.js";
import { writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";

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
  | { type: "lathe"; points: Vec2[]; segments: number };

export interface MaterialSpec {
  color: string;
  metalness: number;
  roughness: number;
  flat: boolean;
}

export interface Transform {
  position?: Vec3;
  rotation?: Vec3;
  scale?: Vec3;
}

export const scene = new THREE.Scene();

const deg = THREE.MathUtils.degToRad;
const rad = THREE.MathUtils.radToDeg;

function buildGeometry(shape: ShapeSpec): THREE.BufferGeometry {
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
    case "lathe": {
      if (shape.points.length < 2) throw new Error("O torno precisa de pelo menos 2 pontos no perfil");
      return new THREE.LatheGeometry(shape.points.map(([r, y]) => new THREE.Vector2(r, y)), shape.segments);
    }
  }
}

function buildMaterial(spec: MaterialSpec): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(spec.color),
    metalness: spec.metalness,
    roughness: spec.roughness,
  });
}

// glTF não guarda "flat shading"; o jeito de o visual facetado chegar na engine é separar os vértices por face.
function facet(geo: THREE.BufferGeometry): THREE.BufferGeometry {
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
  const mesh = new THREE.Mesh(geo, buildMaterial(opts.material));
  mesh.name = opts.name;
  mesh.userData.shape = opts.shape.type;
  applyTransform(mesh, opts);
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
} & Transform) {
  const obj = find(opts.name);
  if (opts.newName && opts.newName !== opts.name) {
    assertFreeName(opts.newName);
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
  const wantsMaterial = opts.color !== undefined || opts.metalness !== undefined || opts.roughness !== undefined;
  if (wantsMaterial) {
    if (!(obj instanceof THREE.Mesh)) throw new Error(`"${obj.name}" é um grupo e não tem material`);
    const mat = obj.material as THREE.MeshStandardMaterial;
    if (opts.color !== undefined) mat.color.set(opts.color);
    if (opts.metalness !== undefined) mat.metalness = opts.metalness;
    if (opts.roughness !== undefined) mat.roughness = opts.roughness;
  }
}

export function deleteObject(name: string): number {
  const obj = find(name);
  let count = 0;
  obj.traverse((o) => {
    count++;
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
  obj.removeFromParent();
  return count;
}

export function duplicateObject(opts: { name: string; newName: string } & Transform): THREE.Object3D {
  const src = find(opts.name);
  assertFreeName(opts.newName);
  const copy = src.clone(true);
  copy.name = opts.newName;
  // Filhos copiados ganham sufixo pra continuar com nome único.
  copy.traverse((o) => {
    if (o !== copy && o.name) o.name = `${o.name} (${opts.newName})`;
    if (o instanceof THREE.Mesh) {
      o.geometry = o.geometry.clone();
      o.material = (o.material as THREE.Material).clone();
    }
  });
  applyTransform(copy, opts);
  src.parent!.add(copy);
  return copy;
}

// Formato que a janela usa pra reconstruir a cena com o ObjectLoader do three.js.
export function snapshot(): unknown {
  return scene.toJSON();
}

export function clearScene() {
  for (const child of [...scene.children]) deleteObject(child.name);
}

const fmt = (n: number) => Number(n.toFixed(3));
const v3 = (v: THREE.Vector3 | THREE.Euler, f = (n: number) => n) => `[${fmt(f(v.x))}, ${fmt(f(v.y))}, ${fmt(f(v.z))}]`;

function describeOne(obj: THREE.Object3D, depth: number): string[] {
  const pad = "  ".repeat(depth);
  const kind = obj instanceof THREE.Mesh ? obj.userData.shape ?? "mesh" : "grupo";
  const parts = [`${pad}- ${obj.name} (${kind}) pos ${v3(obj.position)}`];
  if (obj.rotation.x || obj.rotation.y || obj.rotation.z) parts.push(`rot ${v3(obj.rotation, rad)}°`);
  if (obj.scale.x !== 1 || obj.scale.y !== 1 || obj.scale.z !== 1) parts.push(`escala ${v3(obj.scale)}`);
  const box = new THREE.Box3().setFromObject(obj);
  if (!box.isEmpty()) {
    const size = box.getSize(new THREE.Vector3());
    parts.push(`tamanho ${v3(size)} de ${v3(box.min)} a ${v3(box.max)}`);
  }
  if (obj instanceof THREE.Mesh) {
    const m = obj.material as THREE.MeshStandardMaterial;
    parts.push(`cor #${m.color.getHexString()} metal ${fmt(m.metalness)} rugosidade ${fmt(m.roughness)}`);
  }
  const lines = [parts.join(", ")];
  for (const child of obj.children) lines.push(...describeOne(child, depth + 1));
  return lines;
}

export function describeScene(): string {
  if (scene.children.length === 0) return "A cena está vazia.";
  scene.updateMatrixWorld(true);
  const lines = scene.children.flatMap((c) => describeOne(c, 0));
  const all = new THREE.Box3().setFromObject(scene);
  const size = all.getSize(new THREE.Vector3());
  lines.push("", `Cena inteira: tamanho ${v3(size)} (m), de ${v3(all.min)} a ${v3(all.max)}. Tamanhos e limites no espaço do mundo.`);
  return lines.join("\n");
}

export async function exportGlb(path: string): Promise<{ path: string; bytes: number }> {
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(scene, { binary: true });
  const buffer = Buffer.from(result as ArrayBuffer);
  const full = resolve(path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, buffer);
  return { path: full, bytes: buffer.byteLength };
}
