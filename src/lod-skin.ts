// Versão de longe de personagem: as peças do mesmo esqueleto viram uma malha só, que dobra com os mesmos ossos.
// Os pontos que ficam são pontos que já existiam, então os pesos de osso continuam certos.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { canFlatten, isPlain, lookKey, meanColor, slice, type Std } from "./lod.js";
import { lighter } from "./simplify.js";

export type SkinFamily = THREE.SkinnedMesh[];

export function skinFamilies(owner: THREE.Object3D): SkinFamily[] {
  const out = new Map<THREE.Object3D, SkinFamily>();
  owner.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh) || o.userData.lodLevel || o.userData.preview) return;
    const root = o.skeleton.bones[0];
    out.set(root, [...(out.get(root) ?? []), o]);
  });
  return [...out.values()];
}

// A expressão que a pessoa deixou ligada fica desenhada na malha; de longe ela não muda mais.
function settled(m: THREE.SkinnedMesh): THREE.BufferGeometry {
  const src = m.geometry as THREE.BufferGeometry;
  const out = new THREE.BufferGeometry();
  for (const n of ["position", "normal", "uv", "skinIndex", "skinWeight"]) if (src.getAttribute(n)) out.setAttribute(n, src.getAttribute(n));
  const index = src.index ? Array.from(src.index.array) : Array.from({ length: src.getAttribute("position").count }, (_, i) => i);
  out.setIndex(index);
  const on = (m.morphTargetInfluences ?? []).map((w, i) => [w, src.morphAttributes.position?.[i]] as const).filter(([w, a]) => w > 0 && a);
  if (!on.length) return out;
  const pos = src.getAttribute("position").clone() as THREE.BufferAttribute;
  for (const [w, a] of on) for (let i = 0; i < pos.count; i++) pos.setXYZ(i, pos.getX(i) + a!.getX(i) * w, pos.getY(i) + a!.getY(i) * w, pos.getZ(i) + a!.getZ(i) * w);
  out.setAttribute("position", pos);
  return out;
}

export function skinLevel(family: SkinFamily, level: number, allowed: number): THREE.SkinnedMesh | null {
  const first = family[0];
  const scale = first.getWorldScale(new THREE.Vector3()).toArray().reduce((n, v) => Math.max(n, Math.abs(v)), 0) || 1;
  const error = allowed / scale;
  // Todas passam pro espaço da primeira.
  const back = first.bindMatrix.clone().invert();
  const groups = new Map<string, { material: Std; plain: boolean; geos: THREE.BufferGeometry[]; rough: number; weight: number }>();
  for (const m of family) {
    const mats = [m.material].flat() as Std[];
    const src = settled(m);
    const ranges = mats.length > 1 && m.geometry.groups.length ? m.geometry.groups : [{ start: 0, count: src.index!.count, materialIndex: 0 }];
    // Cada malha pode numerar os ossos do seu jeito.
    const to = m.skeleton.bones.map((b) => first.skeleton.bones.indexOf(b));
    for (const r of ranges) {
      if (!r.count) continue;
      const material = mats[r.materialIndex ?? 0] ?? mats[0];
      const geo = slice(src, r.start, r.count);
      geo.computeBoundingSphere();
      // Miudeza (pupila, cílio) não aparece desta distância.
      if (geo.boundingSphere!.radius < error * 1.2) continue;
      geo.applyMatrix4(back.clone().multiply(m.bindMatrix));
      geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(Array.from(geo.getAttribute("skinIndex").array, (b) => Math.max(0, to[b] ?? 0)), 4));
      const mean = level > 1 && canFlatten(material);
      const plain = mean || isPlain(material);
      const n = geo.getAttribute("position").count;
      const color = new Float32Array(n * 3).fill(1);
      if (plain) for (let i = 0; i < n; i++) (mean ? meanColor(material) : material.color).toArray(color, i * 3);
      geo.setAttribute("color", new THREE.BufferAttribute(color, 3));
      if (!geo.getAttribute("uv")) geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
      const id = plain ? `liso|${material.metalness > 0.5}` : lookKey(material);
      const g = groups.get(id) ?? { material, plain, geos: [], rough: 0, weight: 0 };
      groups.set(id, g);
      g.geos.push(geo);
      g.rough += material.roughness * r.count;
      g.weight += r.count;
    }
  }
  if (!groups.size) return null;
  const list = [...groups.values()];
  if (list.every((g) => g.plain)) for (const g of list) for (const geo of g.geos) geo.deleteAttribute("uv");
  const parts = list.map((g) => mergeGeometries(g.geos, false)!);
  const joined = parts.length === 1 ? parts[0] : mergeGeometries(parts, true)!;
  // Junta antes de simplificar: assim a emenda da roupa com a pele não abre.
  const small = lighter(joined, { error });
  const geometry = small.getAttribute("position")?.count ? small : joined;
  const materials = list.map((g) => {
    if (g.plain) return new THREE.MeshStandardMaterial({ color: "#ffffff", vertexColors: true, roughness: g.rough / g.weight, metalness: g.material.metalness });
    const m = g.material.clone();
    m.userData = { ...g.material.userData };
    m.vertexColors = true;
    return m;
  });
  const mesh = new THREE.SkinnedMesh(geometry, materials.length === 1 ? materials[0] : materials);
  mesh.name = `${first.skeleton.bones[0].name}_LOD${level}`;
  mesh.position.copy(first.position);
  mesh.quaternion.copy(first.quaternion);
  mesh.scale.copy(first.scale);
  mesh.bind(first.skeleton, first.bindMatrix);
  return mesh;
}
