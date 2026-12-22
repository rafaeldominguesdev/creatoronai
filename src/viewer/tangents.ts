import * as THREE from "three";

// Tangentes pro relevo: calculadas aqui, o app, a Godot e a Unity mostram o mesmo.
// flip diz em quais vértices o verde aponta pra cima da imagem com a primeira linha em v = 0.
export function addTangents(geo: THREE.BufferGeometry, flip: "all" | Set<number> | null) {
  if (!geo.index) geo.setIndex(Array.from({ length: geo.getAttribute("position").count }, (_, i) => i));
  geo.computeTangents();
  // Em polos e cantos a textura não varia e a tangente sai zerada: usa qualquer direção perpendicular à normal.
  const tan = geo.getAttribute("tangent");
  const nor = geo.getAttribute("normal");
  const t = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < tan.count; i++) {
    t.fromBufferAttribute(tan, i);
    const w = tan.getW(i);
    if (t.lengthSq() > 1e-10 && (w === 1 || w === -1)) {
      t.normalize();
      tan.setXYZW(i, t.x, t.y, t.z, w);
      continue;
    }
    n.fromBufferAttribute(nor, i);
    t.set(1, 0, 0);
    if (Math.abs(n.x) > 0.9) t.set(0, 0, 1);
    t.sub(n.clone().multiplyScalar(t.dot(n))).normalize();
    tan.setXYZW(i, t.x, t.y, t.z, 1);
  }
  if (flip === "all") for (let i = 0; i < tan.count; i++) tan.setW(i, -tan.getW(i));
  else for (const v of flip ?? []) tan.setW(v, -tan.getW(v));
}
