import * as THREE from "three";

// Peças de malha igual (parafuso copiado, árvore repetida) passam a dividir uma malha só no arquivo.
export function shareGeometries(out: THREE.Object3D) {
  const known = new Map<string, THREE.BufferGeometry[]>();
  const swap = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  out.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o instanceof THREE.SkinnedMesh) return;
    const geo = o.geometry as THREE.BufferGeometry;
    // Peça com expressões anima a malha dela: não divide com outra.
    if (geo.morphAttributes.position) return;
    let same = swap.get(geo);
    if (!same) {
      const key = signature(geo);
      const list = known.get(key) ?? [];
      known.set(key, list);
      same = list.find((g) => equal(g, geo));
      if (!same) list.push((same = geo));
      swap.set(geo, same);
    }
    o.geometry = same;
  });
}

const arrays = (g: THREE.BufferGeometry) => [...Object.keys(g.attributes).sort().map((n) => g.getAttribute(n).array), ...(g.index ? [g.index.array] : [])];

function signature(g: THREE.BufferGeometry): string {
  const parts = [Object.keys(g.attributes).sort().join(), JSON.stringify(g.groups)];
  for (const a of arrays(g)) {
    let h = 0;
    const step = Math.max(1, Math.floor(a.length / 64));
    for (let i = 0; i < a.length; i += step) h = (Math.imul(h, 31) + Math.round(a[i] * 1e5)) | 0;
    parts.push(`${a.length}:${h}`);
  }
  return parts.join("|");
}

function equal(a: THREE.BufferGeometry, b: THREE.BufferGeometry): boolean {
  const [x, y] = [arrays(a), arrays(b)];
  return x.length === y.length && x.every((p, k) => p.length === y[k].length && every(p, y[k]));
}
function every(a: ArrayLike<number>, b: ArrayLike<number>) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
