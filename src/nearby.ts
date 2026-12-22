// Leva um dado de uma malha pra outra pelo lugar dos pontos: igual onde o ponto é o mesmo,
// e a mistura dos vizinhos mais perto onde a malha mudou.
import * as THREE from "three";

export interface Hit {
  ids: number[];
  weights: number[];
  distance: number;
}

export function finder(points: ArrayLike<number>): (x: number, y: number, z: number) => Hit {
  const n = points.length / 3;
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  for (let i = 0; i < n; i++) box.expandByPoint(p.set(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]));
  const size = box.getSize(new THREE.Vector3());
  const cell = Math.max(Math.max(size.x, size.y, size.z) / Math.max(4, Math.min(128, Math.ceil(Math.sqrt(n / 6)))), 1e-7);
  const cells = new Map<number, number[]>();
  const id = (x: number, y: number, z: number) => (x + 2) * 73856093 + (y + 2) * 1000003 * 7 + (z + 2) * 19349663 * 3;
  const spot = (v: number, a: "x" | "y" | "z") => Math.floor((v - box.min[a]) / cell);
  for (let i = 0; i < n; i++) {
    const k = id(spot(points[i * 3], "x"), spot(points[i * 3 + 1], "y"), spot(points[i * 3 + 2], "z"));
    const c = cells.get(k);
    if (c) c.push(i);
    else cells.set(k, [i]);
  }
  const limit = 130;
  return (x, y, z) => {
    // Ponto fora da caixa procura a partir da borda.
    const [cx, cy, cz] = [Math.min(limit, Math.max(-1, spot(x, "x"))), Math.min(limit, Math.max(-1, spot(y, "y"))), Math.min(limit, Math.max(-1, spot(z, "z")))];
    const best: { i: number; d: number }[] = [];
    const test = (i: number) => {
      const d = Math.hypot(points[i * 3] - x, points[i * 3 + 1] - y, points[i * 3 + 2] - z);
      if (best.length === 4 && d >= best[3].d) return;
      best.push({ i, d });
      best.sort((u, v) => u.d - v.d);
      if (best.length > 4) best.pop();
    };
    for (let r = 0; r <= limit; r++) {
      // Longe de tudo: olhar todos sai mais barato que alargar a busca.
      if (r === 8) {
        best.length = 0;
        for (let i = 0; i < n; i++) test(i);
        break;
      }
      for (let a = -r; a <= r; a++)
        for (let b = -r; b <= r; b++) {
          const edge = Math.abs(a) === r || Math.abs(b) === r;
          for (let c = -r; c <= r; c += edge || r === 0 ? 1 : 2 * r) {
            cells.get(id(cx + a, cy + b, cz + c))?.forEach(test);
          }
        }
      if (best.length === Math.min(4, n) && best[best.length - 1].d <= r * cell) break;
    }
    const d = best[0]?.d ?? Infinity;
    if (d < cell * 1e-3 || d < 1e-6) return { ids: [best[0].i], weights: [1], distance: d };
    const w = best.map((b) => 1 / b.d ** 2);
    const sum = w.reduce((s, v) => s + v, 0);
    return { ids: best.map((b) => b.i), weights: w.map((v) => v / sum), distance: d };
  };
}
