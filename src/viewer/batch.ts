import * as THREE from "three";

// Cena com muitas peças iguais (floresta, cerca, parafusos): as que têm a mesma malha e o mesmo material saem num desenho só.
// As peças de verdade continuam na cena pra clique, seleção e edição; só na hora de desenhar dão lugar ao lote.
const MIN_PIECES = 150;
const MIN_EQUAL = 4;

interface Lot {
  mesh: THREE.InstancedMesh;
  members: THREE.Mesh[];
  drawn: Uint8Array;
}
const zero = new THREE.Matrix4().makeScale(0, 0, 0).elements;

function fits(o: THREE.Object3D): o is THREE.Mesh {
  if (!(o instanceof THREE.Mesh) || o instanceof THREE.SkinnedMesh || o instanceof THREE.InstancedMesh) return false;
  // Transparente depende da ordem de desenho; peça espelhada tem a frente ao contrário.
  if (Array.isArray(o.material) || o.material.transparent || o.renderOrder || o.customDepthMaterial) return false;
  return !Object.keys(o.geometry.morphAttributes).length && o.matrixWorld.determinant() > 0;
}

export function createBatch(world: THREE.Object3D, content: THREE.Object3D, camera: THREE.Camera) {
  let lots: Lot[] = [];
  let stale = true;
  const masks: [THREE.Object3D, number][] = [];

  function clear() {
    for (const { mesh } of lots) {
      mesh.removeFromParent();
      // Só os números do lote: a malha e o material são das peças.
      mesh.dispose();
    }
    lots = [];
  }

  function build() {
    stale = false;
    clear();
    const groups = new Map<string, THREE.Mesh[]>();
    let pieces = 0;
    content.traverse((o) => {
      if (o instanceof THREE.Mesh) pieces++;
      if (!fits(o)) return;
      const key = `${o.geometry.id}|${(o.material as THREE.Material).id}|${o.castShadow}|${o.receiveShadow}`;
      const list = groups.get(key);
      if (list) list.push(o);
      else groups.set(key, [o]);
    });
    if (pieces < MIN_PIECES) return;
    for (const members of groups.values()) {
      if (members.length < MIN_EQUAL) continue;
      const [first] = members;
      const mesh = new THREE.InstancedMesh(first.geometry, first.material, members.length);
      mesh.castShadow = first.castShadow;
      mesh.receiveShadow = first.receiveShadow;
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.raycast = () => {};
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      world.add(mesh);
      lots.push({ mesh, members, drawn: new Uint8Array(members.length) });
    }
  }

  // Confere cada peça na hora de desenhar: a que mudou de cor, foi escolhida ou sumiu sai do lote sozinha.
  function fill({ mesh, members, drawn }: Lot, out: Set<THREE.Object3D>) {
    const to = mesh.instanceMatrix.array;
    let moved = false;
    for (let i = 0; i < members.length; i++) {
      const o = members[i];
      const shown = o.visible && o.layers.test(camera.layers);
      const ok = shown && !out.has(o) && o.geometry === mesh.geometry && o.material === mesh.material && o.castShadow === mesh.castShadow;
      drawn[i] = ok ? 1 : 0;
      const from = ok ? o.matrixWorld.elements : zero;
      for (let k = 0, at = i * 16; k < 16; k++, at++) {
        const v = Math.fround(from[k]);
        if (to[at] !== v) [to[at], moved] = [v, true];
      }
    }
    if (moved) mesh.instanceMatrix.needsUpdate = true;
  }

  return {
    changed: () => (stale = true),
    // Desenha com os lotes no lugar das peças. off = desenha tudo separado (foco, edição, pincéis). out = peças que ficam de fora.
    draw(off: boolean, out: THREE.Object3D[], render: () => void) {
      if (stale) build();
      for (const l of lots) l.mesh.visible = !off;
      if (off || !lots.length) return render();
      const apart = new Set<THREE.Object3D>();
      for (const root of out) root.traverse((o) => apart.add(o));
      // Peça dentro de um grupo escondido também não aparece.
      const hidden = (o: THREE.Object3D) => {
        for (let p: THREE.Object3D | null = o.parent; p && p !== content; p = p.parent) if (!p.visible) return true;
        return false;
      };
      for (const l of lots) {
        for (const o of l.members) if (hidden(o)) apart.add(o);
        fill(l, apart);
        l.members.forEach((o, i) => {
          if (!l.drawn[i]) return;
          masks.push([o, o.layers.mask]);
          o.layers.mask = 0;
        });
      }
      try {
        render();
      } finally {
        for (const [o, mask] of masks) o.layers.mask = mask;
        masks.length = 0;
      }
    },
    get lots() {
      return lots.length;
    },
  };
}
