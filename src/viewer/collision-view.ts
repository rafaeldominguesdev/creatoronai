import * as THREE from "three";
import { buildColliders } from "../collision.js";

// Formas de colisão em arame, por cima das peças. Ficam fora da cena: não contam, não saem no arquivo e o clique passa por elas.
const paint = new THREE.LineBasicMaterial({ color: "#e8e8ec", transparent: true, opacity: 0.9, depthTest: false });

export function colliderLines(root: THREE.Object3D): THREE.Object3D[] {
  return buildColliders(root).map((c) => {
    const lines = new THREE.LineSegments(new THREE.WireframeGeometry(c.geometry), paint);
    lines.matrixAutoUpdate = false;
    lines.matrix.copy(root.getObjectByName(c.name)!.matrixWorld);
    lines.renderOrder = 998;
    lines.raycast = () => {};
    return lines;
  });
}
