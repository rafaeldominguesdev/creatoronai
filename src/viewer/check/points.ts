import type { Facts } from "../../check.js";

// Contas de limites em listas simples: rápido mesmo com centenas de milhares de triângulos.
export interface Skin {
  joints: ArrayLike<number>;
  weights: ArrayLike<number>;
  // Uma matriz por osso, do ponto da malha direto pro mundo.
  mats: ArrayLike<number>[];
}

// Os pontos que os triângulos usam. null = algum triângulo aponta pra um ponto que não existe.
export function usedPoints(index: ArrayLike<number> | null, start: number, count: number, total: number): Uint32Array | null {
  const seen = new Uint8Array(total);
  let n = 0;
  for (let i = start; i < start + count; i++) {
    const v = index ? index[i] : i;
    if (!(v < total)) return null;
    if (!seen[v]) {
      seen[v] = 1;
      n++;
    }
  }
  const out = new Uint32Array(n);
  for (let v = 0, k = 0; v < total; v++) if (seen[v]) out[k++] = v;
  return out;
}

// Aumenta os limites com estes pontos. Devolve o maior lado da peça, ou null se há ponto sem posição válida.
export function grow(f: Pick<Facts, "min" | "max">, xyz: ArrayLike<number>, used: Uint32Array, world: ArrayLike<number>, skin?: Skin): number | null {
  let [x0, y0, z0, x1, y1, z1] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  let sum = 0;
  for (let k = 0; k < used.length; k++) {
    const v = used[k];
    const [a, b, c] = [xyz[v * 3], xyz[v * 3 + 1], xyz[v * 3 + 2]];
    let [x, y, z] = [0, 0, 0];
    if (skin) {
      let all = 0;
      for (let w = v * 4; w < v * 4 + 4; w++) {
        const weight = skin.weights[w];
        const m = weight ? skin.mats[skin.joints[w]] : undefined;
        if (!m) continue;
        all += weight;
        x += (m[0] * a + m[4] * b + m[8] * c + m[12]) * weight;
        y += (m[1] * a + m[5] * b + m[9] * c + m[13]) * weight;
        z += (m[2] * a + m[6] * b + m[10] * c + m[14]) * weight;
      }
      if (all) [x, y, z] = [x / all, y / all, z / all];
    } else {
      x = world[0] * a + world[4] * b + world[8] * c + world[12];
      y = world[1] * a + world[5] * b + world[9] * c + world[13];
      z = world[2] * a + world[6] * b + world[10] * c + world[14];
    }
    sum += x + y + z;
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (z < z0) z0 = z;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
    if (z > z1) z1 = z;
  }
  if (!Number.isFinite(sum)) return null;
  f.min = [Math.min(f.min[0], x0), Math.min(f.min[1], y0), Math.min(f.min[2], z0)];
  f.max = [Math.max(f.max[0], x1), Math.max(f.max[1], y1), Math.max(f.max[2], z1)];
  return Math.max(0, x1 - x0, y1 - y0, z1 - z0);
}
