// Pesos de pele que vieram prontos de outro programa: ficam na própria malha (skinIndex e skinWeight)
// e valem no lugar dos calculados. userData.skin.bones diz que osso é cada número.
import * as THREE from "three";
import { finder } from "./nearby.js";
import type { SkinRef, SkinWeights } from "./skin.js";

export const hasWeights = (geo: THREE.BufferGeometry) => Boolean(geo.getAttribute("skinIndex") && geo.getAttribute("skinWeight"));

export function dropWeights(mesh: THREE.Mesh) {
  mesh.geometry.deleteAttribute("skinIndex");
  mesh.geometry.deleteAttribute("skinWeight");
}

const corners = (g: THREE.BufferGeometry) => (g.index ? g.index.count : g.getAttribute("position").count);
const corner = (g: THREE.BufferGeometry, k: number) => (g.index ? g.index.getX(k) : k);

// A malha mudou: cada ponto fica com os pesos que tinha, ou com a mistura dos vizinhos se ele é novo.
export function carryWeights(before: THREE.BufferGeometry, after: THREE.BufferGeometry) {
  if (!hasWeights(before) || hasWeights(after)) return;
  const [oi, ow] = [before.getAttribute("skinIndex"), before.getAttribute("skinWeight")];
  const n = after.getAttribute("position").count;
  const index = new Uint16Array(n * 4);
  const weight = new Float32Array(n * 4);
  if (corners(before) === corners(after)) {
    for (let k = 0; k < corners(after); k++) {
      const [a, b] = [corner(before, k), corner(after, k)];
      for (let c = 0; c < 4; c++) {
        index[b * 4 + c] = oi.getComponent(a, c);
        weight[b * 4 + c] = ow.getComponent(a, c);
      }
    }
  } else {
    const [from, to] = [before.getAttribute("position"), after.getAttribute("position")];
    const flat = Float64Array.from({ length: from.count * 3 }, (_, i) => from.getComponent(Math.floor(i / 3), i % 3));
    const find = finder(flat);
    for (let i = 0; i < n; i++) {
      const hit = find(to.getX(i), to.getY(i), to.getZ(i));
      const sum = new Map<number, number>();
      hit.ids.forEach((v, k) => {
        for (let c = 0; c < 4; c++) if (ow.getComponent(v, c) > 0) sum.set(oi.getComponent(v, c), (sum.get(oi.getComponent(v, c)) ?? 0) + ow.getComponent(v, c) * hit.weights[k]);
      });
      const best = [...sum].sort((x, y) => y[1] - x[1]).slice(0, 4);
      const total = best.reduce((s, x) => s + x[1], 0) || 1;
      best.forEach(([b, w], c) => {
        index[i * 4 + c] = b;
        weight[i * 4 + c] = w / total;
      });
    }
  }
  after.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(index, 4));
  after.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weight, 4));
}

const made = new WeakMap<THREE.BufferGeometry, { key: string; out: SkinWeights }>();
const moved = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();

// Pesos prontos, com os números trocados pros do esqueleto da cena. null = esta peça usa os calculados.
export function ownWeights(mesh: THREE.Mesh, source: THREE.Object3D | undefined, bones: THREE.Bone[]): SkinWeights | null {
  const names = (mesh.userData.skin as SkinRef | undefined)?.bones;
  if (!names) return null;
  let geo = mesh.geometry as THREE.BufferGeometry;
  if (!hasWeights(geo)) {
    // Material inteligente e pintura refazem a malha da cópia: os pesos vêm da original.
    const from = source instanceof THREE.Mesh ? (source.geometry as THREE.BufferGeometry) : null;
    if (!from || !hasWeights(from)) return null;
    let twin = moved.get(geo);
    if (!twin) {
      twin = new THREE.BufferGeometry().setAttribute("position", geo.getAttribute("position"));
      twin.setIndex(geo.index);
      carryWeights(from, twin);
      moved.set(geo, twin);
    }
    geo = twin;
  }
  const at = new Map(bones.map((b, i) => [b.name, i]));
  const key = `${names.join()}|${bones.map((b) => b.name).join()}`;
  const hit = made.get(geo);
  if (hit?.key === key) return hit.out;
  // Osso apagado: quem ele puxava passa pro osso de cima do esqueleto.
  const to = names.map((n) => at.get(n) ?? 0);
  const [si, sw] = [geo.getAttribute("skinIndex"), geo.getAttribute("skinWeight")];
  const out: SkinWeights = { index: new Uint16Array(si.count * 4), weight: new Float32Array(si.count * 4) };
  for (let i = 0; i < si.count; i++) {
    let sum = 0;
    for (let c = 0; c < 4; c++) sum += sw.getComponent(i, c);
    for (let c = 0; c < 4; c++) {
      const w = sum > 0 ? sw.getComponent(i, c) / sum : c === 0 ? 1 : 0;
      if (w <= 0) continue;
      out.index[i * 4 + c] = to[si.getComponent(i, c)] ?? 0;
      out.weight[i * 4 + c] = w;
    }
  }
  made.set(geo, { key, out });
  return out;
}
