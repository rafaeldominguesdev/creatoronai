import * as THREE from "three";
import { emptyFacts, type Facts } from "../../check.js";
import { isCollider } from "../../collision.js";
import { metaOf, trackParts } from "../../tracks.js";
import { grow, usedPoints, type Skin } from "./points.js";

type Attr = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;

function flat(a: Attr): ArrayLike<number> {
  if (a instanceof THREE.BufferAttribute && !a.normalized) return a.array;
  const out = new Float32Array(a.count * a.itemSize);
  for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c);
  return out;
}

// O que uma cena montada tem: vale pra que vai virar arquivo e pra que um leitor devolveu.
export function factsOfRoot(root: THREE.Object3D, clips: THREE.AnimationClip[]): Facts {
  root.updateMatrixWorld(true);
  const f = emptyFacts();
  const materials = new Set<THREE.Material>();
  const shapes = new Set<string>();
  // No arquivo só é osso o que segura alguma malha; osso solto vira um ponto comum.
  const bones = new Set<string>();
  const loose = new Set<string>();
  const used = new Map<string, Uint32Array | null>();
  root.traverse((o) => {
    // O leitor do .fbx devolve os ossos uma vez por malha: cada nome vale uma vez.
    if (o !== root && o.name && !isCollider(o.name) && !(o instanceof THREE.Bone && loose.has(o.name))) f.names.push(o.name);
    if (o instanceof THREE.Bone) loose.add(o.name);
    if (o instanceof THREE.Light) f.lights++;
    if (!(o instanceof THREE.Mesh)) return;
    const geo = o.geometry as THREE.BufferGeometry;
    const pos = geo.getAttribute("position") as Attr | undefined;
    if (!pos?.count) return;
    if (isCollider(o.name)) return void f.colliders++;
    if (o.userData.lodLevel) return void f.levels++;
    const total = geo.index ? geo.index.count : pos.count;
    const mats = [o.material].flat() as THREE.Material[];
    const parts = Array.isArray(o.material) && geo.groups.length ? geo.groups : [{ start: 0, count: total, materialIndex: 0 }];
    const xyz = flat(pos);
    let skin: Skin | undefined;
    if (o instanceof THREE.SkinnedMesh && geo.getAttribute("skinIndex")) {
      const { bones: own, boneInverses } = o.skeleton;
      for (const b of own) bones.add(b.name);
      skin = {
        joints: flat(geo.getAttribute("skinIndex") as Attr),
        weights: flat(geo.getAttribute("skinWeight") as Attr),
        mats: own.map((b, i) => new THREE.Matrix4().multiplyMatrices(b.matrixWorld, boneInverses[i]).multiply(o.bindMatrix).elements),
      };
    }
    let any = false;
    for (const p of parts) {
      const count = Math.max(0, Math.min(p.count, total - p.start));
      if (!count) continue;
      const m = mats[p.materialIndex ?? 0];
      if (m) materials.add(m);
      f.triangles += Math.floor(count / 3);
      any = true;
      const key = `${geo.uuid}|${p.start}|${count}`;
      if (!used.has(key)) used.set(key, usedPoints(geo.index ? geo.index.array : null, p.start, count, pos.count));
      const list = used.get(key);
      if (list) grow(f, xyz, list, o.matrixWorld.elements, skin);
    }
    if (!any) return;
    f.meshes++;
    for (const k of Object.keys(o.morphTargetDictionary ?? {})) shapes.add(k);
  });
  f.materials = materials.size;
  f.shapes = [...shapes];
  f.bones = bones.size;
  for (const m of materials as Set<THREE.MeshStandardMaterial>) {
    if (m.map) f.maps.color++;
    if (m.normalMap) f.maps.relief++;
    if (m.roughnessMap || m.metalnessMap) f.maps.rough++;
    if (m.emissiveMap) f.maps.glow++;
  }
  f.animations = clips.map((c) => ({ name: c.name, duration: c.duration, nodes: new Set(c.tracks.map((t) => trackParts(t.name).node)).size, once: metaOf(c).loop === false }));
  return f;
}

// O .stl pode sair em outro tamanho: o maior lado passa a medir isto, em metros.
export function resized(f: Facts, largest: number): Facts {
  const k = largest / Math.max(...f.max.map((v, c) => v - f.min[c]));
  return { ...f, min: f.min.map((v) => v * k) as Facts["min"], max: f.max.map((v) => v * k) as Facts["max"] };
}
