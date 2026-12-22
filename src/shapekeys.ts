// Criar, ajustar e apagar formas (expressões) de uma peça ou de um personagem inteiro.
import * as THREE from "three";
import { piecesWith } from "./animedit.js";
import { animations, deleteObject, find, scene, type Vec3 } from "./scene.js";
import { makeShape, setShape, shapeFrom, shapeNames, shapesOf } from "./shapes.js";
import { renameTracks, trackName, trackParts } from "./tracks.js";

export interface Push {
  center: Vec3;
  radius: number;
  offset: Vec3;
}

const checkName = (key: string) => {
  if (!/^[\p{L}\p{N}_ -]{1,40}$/u.test(key)) throw new Error(`Nome de forma só pode ter letras, números, espaço, _ e - (recebido "${key}")`);
};
const checkPiece = (name: string) => {
  if (/[[\]:/]/.test(name)) throw new Error(`Tire os símbolos [ ] : / do nome de "${name}" antes (update_object com newName): eles atrapalham a animação da forma`);
};
const meshesOf = (o: THREE.Object3D) => {
  const out: THREE.Mesh[] = [];
  o.traverse((m) => m instanceof THREE.Mesh && out.push(m));
  return out;
};

export function addShapeKey(opts: { name: string; key: string; moves?: Push[]; from?: string; value: number; drop: boolean }): string[] {
  checkName(opts.key);
  const obj = find(opts.name);
  scene.updateMatrixWorld(true);
  if (opts.from) {
    const other = find(opts.from);
    if (!(obj instanceof THREE.Mesh) || !(other instanceof THREE.Mesh)) throw new Error("Pra tirar a forma de outra peça, name e from precisam ser peças, não grupos");
    checkPiece(obj.name);
    const id = shapeFrom(obj.geometry, other.geometry);
    if (!id) throw new Error(`"${opts.from}" está igual a "${opts.name}": mexa na malha dela antes`);
    setShape(obj, opts.key, id, opts.value);
    if (opts.drop) deleteObject(opts.from);
    return [obj.name];
  }
  if (!opts.moves?.length) throw new Error("Diga como a forma muda a malha: moves (puxões) ou from (uma cópia da peça, já mexida)");
  const done: string[] = [];
  for (const mesh of meshesOf(obj)) {
    const pos = mesh.geometry.getAttribute("position");
    const delta = new Float32Array(pos.count * 3);
    const back = mesh.matrixWorld.clone().invert();
    const linear = new THREE.Matrix3().setFromMatrix4(back);
    const p = new THREE.Vector3();
    for (const m of opts.moves) {
      const [center, offset] = [new THREE.Vector3(...m.center), new THREE.Vector3(...m.offset)];
      for (let i = 0; i < pos.count; i++) {
        const d = p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).distanceTo(center);
        if (d >= m.radius) continue;
        const t = 1 - d / m.radius;
        p.copy(offset).multiplyScalar(t * t * (3 - 2 * t)).applyMatrix3(linear);
        for (let c = 0; c < 3; c++) delta[i * 3 + c] += p.getComponent(c);
      }
    }
    const id = makeShape(mesh.geometry, delta);
    if (!id) continue;
    checkPiece(mesh.name);
    setShape(mesh, opts.key, id, opts.value);
    done.push(mesh.name);
  }
  if (!done.length) throw new Error("Nenhum ponto da malha dentro dos raios. Aumente radius ou confira center (no espaço do mundo) com describe_scene");
  return done;
}

export function setShapeValue(name: string, key: string, value: number): string[] {
  const pieces = piecesWith(find(name), key);
  for (const n of pieces) {
    const o = find(n);
    setShape(o, key, shapesOf(o).find((s) => s.name === key)!.id, value);
  }
  return pieces;
}

export function deleteShapeKey(name: string, key: string): string[] {
  const pieces = piecesWith(find(name), key);
  for (const n of pieces) {
    const o = find(n);
    o.userData.shapes = shapesOf(o).filter((s) => s.name !== key);
    if (!o.userData.shapes.length) delete o.userData.shapes;
  }
  editTracks(pieces, key, () => null);
  return pieces;
}

export function renameShapeKey(name: string, key: string, to: string): string[] {
  checkName(to);
  const pieces = piecesWith(find(name), key);
  for (const n of pieces) if (shapeNames(find(n)).includes(to)) throw new Error(`"${n}" já tem a forma "${to}"`);
  for (const n of pieces) {
    const o = find(n);
    o.userData.shapes = shapesOf(o).map((s) => (s.name === key ? { ...s, name: to } : s));
  }
  editTracks(pieces, key, (piece) => trackName(piece, "morphTargetInfluences", to));
  return pieces;
}

function editTracks(pieces: string[], key: string, to: (piece: string) => string | null) {
  for (const [name, clip] of animations) {
    const mine = (n: string) => {
      const p = trackParts(n);
      return p.key === key && pieces.includes(p.node);
    };
    if (!clip.tracks.some((t) => mine(t.name))) continue;
    const next = clip.clone();
    renameTracks(next, (n) => (mine(n) ? to(trackParts(n).node) : n));
    if (next.tracks.length) animations.set(name, next);
    else animations.delete(name);
  }
}
