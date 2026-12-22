import { shownGeometry } from "./modifiers.js";
import * as THREE from "three";
import type { PictureSet } from "./picture-types.js";
import { nearest } from "./paint.js";
import { meshesOf } from "./images.js";

// Adesivo: um recorte da própria superfície, logo acima dela, com a imagem por cima. Acompanha curva e quina.
export interface DecalRecipe {
  // Escala da peça quando foi colado: as medidas abaixo estão em metros, no sentido da peça.
  scale: [number, number, number];
  at: [number, number, number];
  normal: [number, number, number];
  right: [number, number, number];
  width: number;
  height: number;
  depth: number;
  // Cópia espelhada: a imagem também sai ao contrário.
  flip?: boolean;
}

type P = { p: THREE.Vector3; n: THREE.Vector3 };

export function decalGeometry(src: THREE.BufferGeometry, r: DecalRecipe): THREE.BufferGeometry | null {
  const scale = new THREE.Vector3(...r.scale);
  const at = new THREE.Vector3(...r.at), z = new THREE.Vector3(...r.normal), x = new THREE.Vector3(...r.right);
  const y = new THREE.Vector3().crossVectors(z, x).multiplyScalar(r.flip ? -1 : 1);
  const pos = src.getAttribute("position"), nor = src.getAttribute("normal"), index = src.index;
  const count = (index ? index.count : pos.count) / 3;
  const half = [r.width / 2, r.height / 2, r.depth];
  const lift = Math.max(Math.max(r.width, r.height) * 0.003, 0.0005);
  // Escala negativa vira a ordem dos cantos.
  const back = scale.x * scale.y * scale.z < 0;
  const points: number[] = [], normals: number[] = [], uvs: number[] = [];
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (let t = 0; t < count; t++) {
    const read = (k: number): P => {
      const v = index ? index.getX(t * 3 + k) : t * 3 + k;
      const q = new THREE.Vector3().fromBufferAttribute(pos, v).multiply(scale).sub(at);
      const n = new THREE.Vector3().fromBufferAttribute(nor, v).divide(scale).normalize();
      return { p: new THREE.Vector3(q.dot(x), q.dot(y), q.dot(z)), n };
    };
    const tri = [read(0), read(1), read(2)];
    if ([0, 1, 2].some((a) => tri.every((q) => q.p.getComponent(a) > half[a]) || tri.every((q) => q.p.getComponent(a) < -half[a]))) continue;
    // Só a face que olha pro adesivo.
    const up = e1.subVectors(tri[1].p, tri[0].p).cross(e2.subVectors(tri[2].p, tri[0].p));
    if (r.flip) up.negate();
    if ((back ? -up.z : up.z) < up.length() * 0.17 || up.length() < 1e-14) continue;
    let poly: P[] = tri;
    for (let a = 0; a < 3 && poly.length; a++)
      for (const s of [1, -1]) {
        const out: P[] = [];
        for (let i = 0; i < poly.length; i++) {
          const [m, o] = [poly[i], poly[(i + 1) % poly.length]];
          const [dm, d] = [half[a] - s * m.p.getComponent(a), half[a] - s * o.p.getComponent(a)];
          if (dm >= 0) out.push(m);
          if (dm >= 0 !== d >= 0) {
            const k = dm / (dm - d);
            out.push({ p: m.p.clone().lerp(o.p, k), n: m.n.clone().lerp(o.n, k).normalize() });
          }
        }
        poly = out;
      }
    for (let i = 1; i + 1 < poly.length; i++)
      for (const q of [poly[0], poly[i], poly[i + 1]]) {
        const w = at.clone().addScaledVector(x, q.p.x).addScaledVector(y, q.p.y).addScaledVector(z, q.p.z).addScaledVector(q.n, lift).divide(scale);
        const n = q.n.clone().multiply(scale).normalize();
        points.push(w.x, w.y, w.z);
        normals.push(n.x, n.y, n.z);
        uvs.push(q.p.x / r.width + 0.5, q.p.y / r.height + 0.5);
      }
  }
  if (!points.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

export interface DecalOptions {
  name: string;
  at: [number, number, number];
  direction?: [number, number, number];
  width: number;
  // Largura dividida pela altura da imagem.
  aspect: number;
  rotation: number;
  picture: string;
  roughness?: number;
}

export function addDecal(target: THREE.Object3D, o: DecalOptions): { mesh: THREE.Mesh; on: string; distance: number } {
  target.updateWorldMatrix(true, true);
  const world = new THREE.Vector3(...o.at);
  let best: { mesh: THREE.Mesh; point: THREE.Vector3; normal: THREE.Vector3; distance: number; scale: THREE.Vector3; turn: THREE.Quaternion } | null = null;
  for (const mesh of meshesOf(target)) {
    if (!mesh.geometry.getAttribute("position").count) continue;
    const [scale, turn] = [new THREE.Vector3(), new THREE.Quaternion()];
    mesh.matrixWorld.decompose(new THREE.Vector3(), turn, scale);
    const hit = nearest(shownGeometry(mesh), scale)(mesh.worldToLocal(world.clone()));
    if (!hit || (best && hit.distance >= best.distance)) continue;
    best = { mesh, point: hit.point.multiply(scale), normal: hit.normal, distance: hit.distance, scale, turn };
  }
  if (!best) throw new Error(`"${target.name}" não tem superfície pra colar`);
  const height = o.width / o.aspect;
  if (best.distance > Math.max(o.width, height)) throw new Error(`O ponto [${o.at}] está a ${best.distance.toFixed(2)} m de "${best.mesh.name}". Mande at em cima da superfície (describe_scene mostra as medidas)`);
  const toPiece = best.turn.clone().invert();
  const normal = o.direction ? new THREE.Vector3(...o.direction).normalize().applyQuaternion(toPiece) : best.normal.clone();
  if (best.scale.x * best.scale.y * best.scale.z < 0 && !o.direction) normal.negate();
  // Em pé em relação ao mundo; numa superfície deitada, o alto da imagem aponta pro fundo da cena.
  const out = normal.clone().applyQuaternion(best.turn);
  const up = Math.abs(out.y) > 0.9 ? new THREE.Vector3(0, 0, -Math.sign(out.y)) : new THREE.Vector3(0, 1, 0);
  const right = up.cross(out).normalize().applyAxisAngle(out, THREE.MathUtils.degToRad(o.rotation)).applyQuaternion(toPiece);
  const recipe: DecalRecipe = { scale: best.scale.toArray(), at: best.point.toArray(), normal: normal.toArray(), right: right.toArray(), width: o.width, height, depth: Math.max(o.width, height) * 0.5 };
  const geo = decalGeometry(shownGeometry(best.mesh), recipe);
  if (!geo) throw new Error("A imagem não encostou em nenhuma face. Confira at e direction (direction aponta pra fora da superfície)");
  const mat = new THREE.MeshStandardMaterial({ color: "#ffffff", metalness: 0, roughness: o.roughness ?? 0.7, transparent: true });
  const clamp = THREE.ClampToEdgeWrapping;
  mat.userData.pictures = {
    map: { id: o.picture, wrapS: clamp, wrapT: clamp, repeat: [1, 1], offset: [0, 0], rotation: 0 },
    place: { fit: "uv", scale: 1, rotation: 0, offset: [0, 0], wrap: "once" },
  } satisfies PictureSet;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = o.name;
  Object.assign(mesh.userData, { shape: "adesivo", decal: recipe, uv: { method: "plane", layout: "fit", metres: o.width } });
  for (const k of ["bone", "skin"]) if (best.mesh.userData[k]) mesh.userData[k] = best.mesh.userData[k];
  best.mesh.add(mesh);
  return { mesh, on: best.mesh.name, distance: best.distance };
}

// A peça mudou de forma: os adesivos dela são recortados de novo.
export function refreshDecals(piece: THREE.Object3D) {
  if (!(piece instanceof THREE.Mesh)) return;
  for (const c of piece.children) {
    if (!(c instanceof THREE.Mesh) || !c.userData.decal) continue;
    const geo = decalGeometry(shownGeometry(piece), c.userData.decal);
    if (geo) c.geometry = geo;
  }
}
