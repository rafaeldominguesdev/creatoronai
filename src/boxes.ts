// Caixa exata no mundo, vértice por vértice, como o Box3.setFromObject(obj, true) do three.js.
// Peça que não mudou de malha nem de lugar não é medida de novo.
import * as THREE from "three";

interface Known {
  geometry: THREE.BufferGeometry;
  position: unknown;
  version: number;
  matrix: Float64Array;
  box: THREE.Box3;
}
const known = new WeakMap<THREE.Object3D, Known>();

function measure(position: THREE.BufferAttribute, m: number[]): THREE.Box3 {
  const a = position.array;
  const box = new THREE.Box3();
  const { min, max } = box;
  for (let i = 0; i < position.count * 3; i += 3) {
    const x = a[i], y = a[i + 1], z = a[i + 2];
    const w = 1 / (m[3] * x + m[7] * y + m[11] * z + m[15]);
    const px = (m[0] * x + m[4] * y + m[8] * z + m[12]) * w;
    const py = (m[1] * x + m[5] * y + m[9] * z + m[13]) * w;
    const pz = (m[2] * x + m[6] * y + m[10] * z + m[14]) * w;
    if (px < min.x) min.x = px;
    if (py < min.y) min.y = py;
    if (pz < min.z) min.z = pz;
    if (px > max.x) max.x = px;
    if (py > max.y) max.y = py;
    if (pz > max.z) max.z = pz;
  }
  return box;
}

export function exactBox(root: THREE.Object3D): THREE.Box3 {
  const out = new THREE.Box3();
  root.traverse((o) => {
    o.updateWorldMatrix(false, false);
    const geometry = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    const position = geometry?.getAttribute("position") as THREE.BufferAttribute | undefined;
    if (!geometry || !position) return;
    const simple = position.itemSize === 3 && !position.normalized && position.array && position.isBufferAttribute;
    // Com expressões ligadas a forma é outra a cada valor.
    if (!simple || (o as THREE.Mesh).morphTargetInfluences || o instanceof THREE.SkinnedMesh) {
      const v = new THREE.Vector3();
      for (let i = 0; i < position.count; i++) {
        if (o instanceof THREE.Mesh) o.getVertexPosition(i, v);
        else v.fromBufferAttribute(position, i);
        out.expandByPoint(v.applyMatrix4(o.matrixWorld));
      }
      return;
    }
    const m = o.matrixWorld.elements;
    let hit = known.get(o);
    if (!hit || hit.geometry !== geometry || hit.position !== position || hit.version !== position.version || !hit.matrix.every((n, i) => n === m[i])) {
      hit = { geometry, position, version: position.version, matrix: Float64Array.from(m), box: measure(position, m) };
      known.set(o, hit);
    }
    out.union(hit.box);
  });
  return out;
}
