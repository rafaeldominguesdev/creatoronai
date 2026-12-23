// Personagem numa malha só ainda desenha uma vez por pedaço: os de material igual (os dois olhos, pele e pálpebra) viram um.
import * as THREE from "three";

export const lookOf = (m: THREE.Material) => {
  const { uuid: _, ...look } = m.toJSON() as unknown as Record<string, unknown>;
  return JSON.stringify(look);
};

export function mergeLooks(mesh: THREE.Mesh) {
  const geo = mesh.geometry as THREE.BufferGeometry;
  if (!Array.isArray(mesh.material) || geo.groups.length < 2) return;
  const mats = mesh.material;
  const looks = mats.map(lookOf);
  const kinds = [...new Set(looks)];
  if (kinds.length === mats.length) return;
  const at = (k: number) => (geo.index ? geo.index.getX(k) : k);
  const index: number[] = [];
  const groups = kinds.map((look, i) => {
    const start = index.length;
    for (const g of geo.groups) if (looks[g.materialIndex ?? 0] === look) for (let k = g.start; k < g.start + g.count; k++) index.push(at(k));
    return { start, count: index.length - start, materialIndex: i };
  });
  geo.setIndex(index);
  geo.clearGroups();
  for (const g of groups) geo.addGroup(g.start, g.count, g.materialIndex);
  mesh.material = kinds.map((k) => mats[looks.indexOf(k)]);
}
