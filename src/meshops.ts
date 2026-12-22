import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { SimplifyModifier } from "three/examples/jsm/modifiers/SimplifyModifier.js";
import { LoopSubdivision } from "three-subdivide";

// Operações de malha que trabalham na geometria de verdade (não na forma paramétrica).
// Todas recebem e devolvem geometria no espaço local do objeto.

export const MAX_TRIANGLES = 1_500_000;

export function triangleCount(geo: THREE.BufferGeometry): number {
  return (geo.index ? geo.index.count : geo.getAttribute("position").count) / 3;
}

function assertBudget(geo: THREE.BufferGeometry) {
  const tris = triangleCount(geo);
  if (tris > MAX_TRIANGLES) {
    throw new Error(`Ficaria com ${Math.round(tris).toLocaleString("pt-BR")} triângulos; o limite é ${MAX_TRIANGLES.toLocaleString("pt-BR")}. Use menos níveis.`);
  }
}

// Junta vértices repetidos (mesma posição) pra a malha ficar "costurada" e poder ser puxada sem rasgar.
export function welded(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", geo.getAttribute("position").clone());
  if (geo.index) g.setIndex(geo.index.clone());
  return mergeVertices(g, 1e-5);
}

// Coordenadas de textura por projeção de caixa: cada face usa os dois eixos que ela mais encara.
// Em metros, então a textura tem o mesmo tamanho em qualquer peça.
export function boxUV(geo: THREE.BufferGeometry) {
  const pos = geo.getAttribute("position");
  const nor = geo.getAttribute("normal");
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    const nz = Math.abs(nor.getZ(i));
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (nx >= ny && nx >= nz) uv.set([z, y], i * 2);
    else if (ny >= nz) uv.set([x, z], i * 2);
    else uv.set([x, y], i * 2);
  }
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

// Fecha a edição: facetado (cada face com a sua normal) ou liso, e refaz as coordenadas de textura.
// crease = ângulo em graus a partir do qual a quina fica viva mesmo na peça lisa.
export function finalize(geo: THREE.BufferGeometry, flat: boolean, crease = 180): THREE.BufferGeometry {
  let out = geo;
  out.deleteAttribute("normal");
  out.deleteAttribute("uv");
  if (flat && out.index) out = out.toNonIndexed();
  if (!flat && crease < 180) out = creased(out, crease);
  else out.computeVertexNormals();
  boxUV(out);
  out.computeBoundingBox();
  out.computeBoundingSphere();
  assertBudget(out);
  return out;
}

export interface FaceSelection {
  // Faces que olham pra esta direção (no espaço do objeto), com tolerância em graus.
  direction?: [number, number, number];
  angle?: number;
  // Faces com o centro dentro desta caixa (no espaço do objeto).
  min?: [number, number, number];
  max?: [number, number, number];
}

function selectFaces(geo: THREE.BufferGeometry, sel: FaceSelection): boolean[] {
  const idx = geo.index!;
  const pos = geo.getAttribute("position");
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const dir = sel.direction ? new THREE.Vector3(...sel.direction).normalize() : null;
  const cos = Math.cos(THREE.MathUtils.degToRad(sel.angle ?? 30));
  const box = sel.min && sel.max ? new THREE.Box3(new THREE.Vector3(...sel.min), new THREE.Vector3(...sel.max)) : null;
  const out: boolean[] = [];
  for (let f = 0; f < idx.count / 3; f++) {
    a.fromBufferAttribute(pos, idx.getX(f * 3));
    b.fromBufferAttribute(pos, idx.getX(f * 3 + 1));
    c.fromBufferAttribute(pos, idx.getX(f * 3 + 2));
    n.subVectors(c, b).cross(new THREE.Vector3().subVectors(a, b)).normalize();
    let ok = true;
    if (dir) ok &&= n.dot(dir) >= cos;
    if (box) ok &&= box.containsPoint(new THREE.Vector3().add(a).add(b).add(c).divideScalar(3));
    out.push(ok);
  }
  return out;
}

// Extrudar: as faces escolhidas saem (distância positiva) ou entram (negativa), com paredes ligando à malha.
// inset < 1 encolhe a tampa em volta do centro (bom pra janelas, botões, cavidades).
export function extrudeFaces(src: THREE.BufferGeometry, sel: FaceSelection, distance: number, inset = 1): { geo: THREE.BufferGeometry; faces: number } {
  const geo = welded(src);
  const chosen = selectFaces(geo, sel);
  const faces = chosen.filter(Boolean).length;
  if (faces === 0) throw new Error("Nenhuma face combina com a seleção. Tente outra direção, um ângulo maior ou outra caixa.");
  const idx = geo.index!;
  const pos = geo.getAttribute("position");
  const verts: number[] = Array.from(pos.array as Float32Array);
  const tris: number[] = [];

  // Normal média da região: a direção do "puxar".
  const normal = new THREE.Vector3();
  const centroid = new THREE.Vector3();
  const used = new Set<number>();
  const pa = new THREE.Vector3();
  const pb = new THREE.Vector3();
  const pc = new THREE.Vector3();
  for (let f = 0; f < chosen.length; f++) {
    if (!chosen[f]) continue;
    const [i, j, k] = [idx.getX(f * 3), idx.getX(f * 3 + 1), idx.getX(f * 3 + 2)];
    pa.fromBufferAttribute(pos, i);
    pb.fromBufferAttribute(pos, j);
    pc.fromBufferAttribute(pos, k);
    normal.add(new THREE.Vector3().subVectors(pc, pb).cross(new THREE.Vector3().subVectors(pa, pb)));
    used.add(i).add(j).add(k);
  }
  normal.normalize();
  for (const v of used) centroid.add(new THREE.Vector3().fromBufferAttribute(pos, v));
  centroid.divideScalar(used.size);

  // Vértice novo pra cada vértice da região.
  const moved = new Map<number, number>();
  for (const v of used) {
    const p = new THREE.Vector3().fromBufferAttribute(pos, v);
    p.sub(centroid).multiplyScalar(inset).add(centroid).addScaledVector(normal, distance);
    moved.set(v, verts.length / 3);
    verts.push(p.x, p.y, p.z);
  }

  // Bordas da região: arestas usadas por uma face escolhida só.
  const edgeCount = new Map<string, number>();
  const edges: [number, number][] = [];
  for (let f = 0; f < chosen.length; f++) {
    const t = [idx.getX(f * 3), idx.getX(f * 3 + 1), idx.getX(f * 3 + 2)];
    if (!chosen[f]) {
      tris.push(...t);
      continue;
    }
    tris.push(moved.get(t[0])!, moved.get(t[1])!, moved.get(t[2])!);
    for (let e = 0; e < 3; e++) {
      const a = t[e];
      const b = t[(e + 1) % 3];
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      edgeCount.set(key, (edgeCount.get(key) ?? 0) + 1);
      edges.push([a, b]);
    }
  }
  // Parede em cada borda: a→b→b'→a' mantém a orientação das faces vizinhas.
  for (const [a, b] of edges) {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (edgeCount.get(key) !== 1) continue;
    const a2 = moved.get(a)!;
    const b2 = moved.get(b)!;
    tris.push(a, b, b2, a, b2, a2);
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  out.setIndex(tris);
  return { geo: out, faces };
}

// Puxar uma região como argila: vértices perto do centro andam junto com o deslocamento, com queda suave até o raio.
export function deform(src: THREE.BufferGeometry, center: THREE.Vector3, radius: number, offset: THREE.Vector3): { geo: THREE.BufferGeometry; moved: number } {
  const geo = welded(src);
  const pos = geo.getAttribute("position");
  const p = new THREE.Vector3();
  let moved = 0;
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const d = p.distanceTo(center);
    if (d >= radius) continue;
    const t = 1 - d / radius;
    const w = t * t * (3 - 2 * t);
    p.addScaledVector(offset, w);
    pos.setXYZ(i, p.x, p.y, p.z);
    moved++;
  }
  if (moved === 0) throw new Error("Nenhum vértice dentro do raio. Aumente o raio ou mude o centro.");
  return { geo, moved };
}

// Mais polígonos. smooth=true arredonda (Loop); false só divide, mantendo a forma.
export function subdivide(src: THREE.BufferGeometry, levels: number, smooth: boolean): THREE.BufferGeometry {
  const base = welded(src);
  const estimate = triangleCount(base) * Math.pow(4, levels);
  if (estimate > MAX_TRIANGLES) {
    throw new Error(`Ficaria com uns ${Math.round(estimate).toLocaleString("pt-BR")} triângulos; o limite é ${MAX_TRIANGLES.toLocaleString("pt-BR")}. Use menos níveis.`);
  }
  base.computeVertexNormals();
  const out = LoopSubdivision.modify(base, levels, { split: false, uvSmooth: false, preserveEdges: false, flatOnly: !smooth, maxTriangles: MAX_TRIANGLES });
  return welded(out);
}

// Ruído 3D (Perlin) pra relevo: pedra, rocha, casca, terreno.
const perm = new Uint8Array(512);
function seedNoise(seed: number) {
  const p = Array.from({ length: 256 }, (_, i) => i);
  let s = seed * 9301 + 49297;
  for (let i = 255; i > 0; i--) {
    s = (s * 9301 + 49297) % 233280;
    const j = Math.floor((s / 233280) * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
}
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
function grad(h: number, x: number, y: number, z: number) {
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}
export function noise3(x: number, y: number, z: number): number {
  const X = Math.floor(x) & 255;
  const Y = Math.floor(y) & 255;
  const Z = Math.floor(z) & 255;
  x -= Math.floor(x);
  y -= Math.floor(y);
  z -= Math.floor(z);
  const u = fade(x);
  const v = fade(y);
  const w = fade(z);
  const A = perm[X] + Y;
  const AA = perm[A] + Z;
  const AB = perm[A + 1] + Z;
  const B = perm[X + 1] + Y;
  const BA = perm[B] + Z;
  const BB = perm[B + 1] + Z;
  const L = THREE.MathUtils.lerp;
  return L(
    L(L(grad(perm[AA] & 15, x, y, z), grad(perm[BA] & 15, x - 1, y, z), u), L(grad(perm[AB] & 15, x, y - 1, z), grad(perm[BB] & 15, x - 1, y - 1, z), u), v),
    L(L(grad(perm[AA + 1] & 15, x, y, z - 1), grad(perm[BA + 1] & 15, x - 1, y, z - 1), u), L(grad(perm[AB + 1] & 15, x, y - 1, z - 1), grad(perm[BB + 1] & 15, x - 1, y - 1, z - 1), u), v),
    w,
  );
}
export function fbm(x: number, y: number, z: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise3(x * f, y * f, z * f);
    f *= 2;
    amp *= 0.5;
  }
  return sum;
}

// Empurra cada vértice pela normal com ruído: amount em metros, frequency = quantas ondulações por metro.
export function displace(src: THREE.BufferGeometry, amount: number, frequency: number, octaves: number, seed: number): THREE.BufferGeometry {
  seedNoise(seed);
  const geo = welded(src);
  geo.computeVertexNormals();
  const pos = geo.getAttribute("position");
  const nor = geo.getAttribute("normal");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const h = fbm(x * frequency + 17.3, y * frequency + 5.1, z * frequency + 9.7, octaves) * amount * 2;
    pos.setXYZ(i, x + nor.getX(i) * h, y + nor.getY(i) * h, z + nor.getZ(i) * h);
  }
  return geo;
}

// Alisa a malha puxando cada vértice pra média dos vizinhos (tira quinas e ruído).
export function smooth(src: THREE.BufferGeometry, iterations: number, strength: number): THREE.BufferGeometry {
  const geo = welded(src);
  const pos = geo.getAttribute("position");
  const idx = geo.index!;
  const neighbors: Set<number>[] = Array.from({ length: pos.count }, () => new Set());
  for (let f = 0; f < idx.count; f += 3) {
    const t = [idx.getX(f), idx.getX(f + 1), idx.getX(f + 2)];
    for (let e = 0; e < 3; e++) {
      neighbors[t[e]].add(t[(e + 1) % 3]);
      neighbors[t[(e + 1) % 3]].add(t[e]);
    }
  }
  const next = new Float32Array(pos.count * 3);
  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < pos.count; i++) {
      let x = 0;
      let y = 0;
      let z = 0;
      for (const n of neighbors[i]) {
        x += pos.getX(n);
        y += pos.getY(n);
        z += pos.getZ(n);
      }
      const k = neighbors[i].size || 1;
      next[i * 3] = THREE.MathUtils.lerp(pos.getX(i), x / k, strength);
      next[i * 3 + 1] = THREE.MathUtils.lerp(pos.getY(i), y / k, strength);
      next[i * 3 + 2] = THREE.MathUtils.lerp(pos.getZ(i), z / k, strength);
    }
    (pos.array as Float32Array).set(next);
  }
  pos.needsUpdate = true;
  return geo;
}

// Menos polígonos mantendo a forma (bom pra deixar leve pro jogo). ratio = fração dos vértices que fica.
export async function simplify(src: THREE.BufferGeometry, ratio: number): Promise<THREE.BufferGeometry> {
  const geo = welded(src);
  const pos = geo.getAttribute("position");
  const remove = Math.floor(pos.count * (1 - ratio));
  if (remove <= 0) return geo;
  const out = await new SimplifyModifier().modify(geo, remove);
  return welded(out);
}

// Normais com quina viva: num vértice, só se misturam as faces que fazem menos que "angle" graus entre si.
// Os triângulos continuam na mesma ordem.
export function creased(src: THREE.BufferGeometry, angle: number): THREE.BufferGeometry {
  const geo = welded(src);
  const pos = geo.getAttribute("position");
  const idx = geo.index!;
  const cos = Math.cos(THREE.MathUtils.degToRad(angle));
  const n = idx.count;
  const normal = new Float64Array(n);
  const weight = new Float64Array(n);
  const around: number[][] = Array.from({ length: pos.count }, () => []);
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const e = [new THREE.Vector3(), new THREE.Vector3()];
  for (let t = 0; t < n; t += 3) {
    for (let c = 0; c < 3; c++) v[c].fromBufferAttribute(pos, idx.getX(t + c));
    e[0].subVectors(v[1], v[0]).cross(e[1].subVectors(v[2], v[0])).normalize().toArray(normal, t);
    for (let c = 0; c < 3; c++) {
      weight[t + c] = e[0].subVectors(v[(c + 1) % 3], v[c]).angleTo(e[1].subVectors(v[(c + 2) % 3], v[c])) || 0;
      around[idx.getX(t + c)].push(t + c);
    }
  }
  const [outPos, outNormal, index]: number[][] = [[], [], []];
  const made = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const t = i - (i % 3);
    let [x, y, z] = [0, 0, 0];
    for (const j of around[idx.getX(i)]) {
      const u = j - (j % 3);
      if (u !== t && normal[t] * normal[u] + normal[t + 1] * normal[u + 1] + normal[t + 2] * normal[u + 2] < cos) continue;
      x += normal[u] * weight[j];
      y += normal[u + 1] * weight[j];
      z += normal[u + 2] * weight[j];
    }
    const len = Math.hypot(x, y, z);
    if (len > 0) [x, y, z] = [x / len, y / len, z / len];
    else [x, y, z] = [normal[t], normal[t + 1], normal[t + 2]];
    const key = `${idx.getX(i)},${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    let id = made.get(key);
    if (id === undefined) {
      made.set(key, (id = outPos.length / 3));
      outPos.push(pos.getX(idx.getX(i)), pos.getY(idx.getX(i)), pos.getZ(idx.getX(i)));
      outNormal.push(x, y, z);
    }
    index.push(id);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(outPos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(outNormal, 3));
  return out.setIndex(index);
}

// Ângulos das dobras da malha: a maior que aparece lisa e a menor que aparece como quina.
function folds(geo: THREE.BufferGeometry): { soft: number; hard: number } {
  const pos = geo.getAttribute("position");
  const nor = geo.getAttribute("normal");
  const n = geo.index ? geo.index.count : pos.count;
  const raw = (i: number) => (geo.index ? geo.index.getX(i) : i);
  const ids = new Map<string, number>();
  const id = (i: number) => {
    const k = [pos.getX(i), pos.getY(i), pos.getZ(i)].map((c) => Math.round(c * 1e5)).join();
    let v = ids.get(k);
    if (v === undefined) ids.set(k, (v = ids.size));
    return v;
  };
  const sides = new Map<string, { face: THREE.Vector3; a: THREE.Vector3; b: THREE.Vector3 }>();
  const at = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, raw(i));
  const nAt = (i: number) => new THREE.Vector3().fromBufferAttribute(nor, raw(i));
  let soft = 0;
  let hard = 180;
  for (let t = 0; t < n; t += 3) {
    const v = [0, 1, 2].map((c) => id(raw(t + c)));
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    const face = at(t + 1).sub(at(t)).cross(at(t + 2).sub(at(t))).normalize();
    for (let c = 0; c < 3; c++) {
      const [i, j] = [c, (c + 1) % 3];
      const other = sides.get(`${v[j]}_${v[i]}`);
      if (!other) {
        sides.set(`${v[i]}_${v[j]}`, { face, a: nAt(t + i), b: nAt(t + j) });
        continue;
      }
      const angle = THREE.MathUtils.radToDeg(face.angleTo(other.face));
      if (angle < 1) continue;
      if (other.a.dot(nAt(t + j)) > 0.999 && other.b.dot(nAt(t + i)) > 0.999) soft = Math.max(soft, angle);
      else hard = Math.min(hard, angle);
    }
  }
  return { soft, hard };
}

export const softAngle = (geo: THREE.BufferGeometry) => folds(geo).soft;

// Descobre pelas normais a partir de que ângulo a peça tem quina viva (180 = lisa por inteiro).
export function creaseOf(geo: THREE.BufferGeometry): number {
  const { soft, hard } = folds(geo);
  if (hard === 180) return 180;
  return soft < hard ? Math.max((soft + hard) / 2, Math.min(35, hard - 0.5)) : soft + 0.5;
}
