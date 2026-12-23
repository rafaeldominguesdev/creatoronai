import * as THREE from "three";
import { unwrap, type Atlas } from "./atlas.js";
import { BVH, bake, worldTriangles, type Baked } from "./bake.js";
import { atOnce } from "./slices.js";
import { smartPresets, type SmartMaps, type SmartSpec } from "./smart-presets.js";

// Materiais inteligentes no estilo do Substance Painter: camadas (base, desgaste nas quinas,
// sujeira nos cantos, poeira/musgo no que olha pra cima) misturadas por máscaras tiradas da malha.
// Aqui saem as máscaras, uma imagem por peça em cima de uma UV sem sobreposição. Quem mistura as
// camadas e desenha cor, rugosidade/metal e relevo é a janela (src/viewer/smart-maps.ts).
// A malha da peça continua a original. A receita mora no material; tudo é recalculado a partir dela.

// Ruído de valor 3D (só pra quebrar as máscaras, não precisa ser bonito sozinho).
const scramble = (h: number) => {
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
function value3(x: number, y: number, z: number, seed: number) {
  const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
  let fx = x - x0, fy = y - y0, fz = z - z0;
  fx *= fx * (3 - 2 * fx);
  fy *= fy * (3 - 2 * fy);
  fz *= fz * (3 - 2 * fz);
  const X = 374761393, Y = 668265263, Z = 2147483647;
  const h = (Math.imul(x0, X) + Math.imul(y0, Y) + Math.imul(z0, Z) + Math.imul(seed, 144665)) | 0;
  const a = scramble(h), b = scramble((h + X) | 0), c = scramble((h + Y) | 0), d = scramble((h + X + Y) | 0);
  const e = scramble((h + Z) | 0), f = scramble((h + X + Z) | 0), g = scramble((h + Y + Z) | 0), i = scramble((h + X + Y + Z) | 0);
  const near = a + (b - a) * fx + (c + (d - c) * fx - a - (b - a) * fx) * fy;
  const far = e + (f - e) * fx + (g + (i - g) * fx - e - (f - e) * fx) * fy;
  return near + (far - near) * fz;
}
// Soma de oitavas, de -1 a 1 (na prática quase sempre entre -0,5 e 0,5).
function fbm(x: number, y: number, z: number, seed: number, octaves = 4) {
  let sum = 0, amp = 0.5, norm = 0, f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += (value3(x * f, y * f, z * f, seed + o * 31) * 2 - 1) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

interface Result {
  geometry: THREE.BufferGeometry;
  maps: SmartMaps;
}

const cache = new Map<string, Result>();
// Máscaras fora de uso que ainda ficam guardadas (desfazer, peça que voltou): no máximo isto.
const SPARE = 32 * 1024 * 1024;
const bytesOf = (r: Result) => r.maps.pixels.byteLength + Object.values(r.geometry.attributes).reduce((n, a) => n + a.array.byteLength, r.geometry.index?.array.byteLength ?? 0);
let bakes = 0;

export function smartSpecOf(mesh: THREE.Mesh): SmartSpec | undefined {
  const m = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material | undefined;
  return m?.userData?.smart as SmartSpec | undefined;
}

// Troca, na cópia da cena (nunca na cena de verdade), a geometria e o material das peças com material inteligente.
// Com "missing", não troca nada: só anota as contas que faltam, uma por peça, pra quem quiser fazer aos poucos.
// "part" = só um pedaço da cena, e o que o resto usa continua guardado.
export function applySmart(out: THREE.Object3D, part = false, missing?: Generator<void, void>[]) {
  const meshes: THREE.Mesh[] = [];
  out.traverse((o) => {
    if (o instanceof THREE.Mesh) meshes.push(o);
  });
  const smart = meshes.filter((m) => smartSpecOf(m) && smartPresets[smartSpecOf(m)!.preset]);
  if (smart.length === 0) {
    if (!part && !missing) cache.clear();
    return;
  }
  const boxes = new Map(meshes.map((m) => [m, new THREE.Box3().setFromObject(m)]));
  const trees = new Map<THREE.Mesh, BVH>();
  const treeOf = (m: THREE.Mesh) => {
    let t = trees.get(m);
    if (!t) trees.set(m, (t = new BVH(worldTriangles(m))));
    return t;
  };
  const inUse = new Set<string>();

  for (const mesh of smart) {
    const spec = smartSpecOf(mesh)!;
    const box = boxes.get(mesh)!;
    const size = box.getSize(new THREE.Vector3()).length();
    const aoDistance = THREE.MathUtils.clamp(size * 0.3, 0.05, 1.5);
    const reach = box.clone().expandByScalar(aoDistance);
    // Peças vizinhas (que tocam a área dos raios) também fazem sombra de oclusão.
    const near = meshes.filter((m) => m !== mesh && boxes.get(m)!.intersectsBox(reach) && m.visible);

    const inv = mesh.matrixWorld.clone().invert();
    const rel = (m: THREE.Matrix4) => m.elements.map((e) => Math.round(e * 1000)).join(",");
    const turn = mesh.matrixWorld.clone().setPosition(0, 0, 0);
    const geo = mesh.geometry as THREE.BufferGeometry;
    const pos = geo.getAttribute("position");
    const sample = [0, pos.count >> 1, pos.count - 1].map((i) => `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`).join(";");
    const key = [
      geo.uuid,
      pos.count,
      sample,
      JSON.stringify(spec),
      rel(turn),
      ...near.map((m) => `${(m.geometry as THREE.BufferGeometry).uuid}@${rel(inv.clone().multiply(m.matrixWorld))}`),
    ].join("|");

    if (missing) {
      if (!cache.has(key))
        missing.push(
          (function* () {
            cache.set(key, yield* build(mesh, spec, () => near.map(treeOf), size, aoDistance));
          })(),
        );
      continue;
    }
    const result = cache.get(key) ?? atOnce(build(mesh, spec, () => near.map(treeOf), size, aoDistance));
    // Reinsere no fim: o começo do mapa é sempre o usado há mais tempo.
    cache.delete(key);
    cache.set(key, result);
    inUse.add(key);

    const m = ((Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial).clone();
    m.name = mesh.name;
    // Código fixo: sem mudança na peça, o material não volta pra janela.
    Object.assign(m, { uuid: mesh.uuid });
    m.color.set("#ffffff");
    m.roughness = 1;
    m.metalness = 1;
    m.userData = { smart: spec };
    mesh.geometry = result.geometry;
    mesh.material = m;
    // Na peça, não no material: clonar um material passa o userData por JSON.
    mesh.userData = { ...mesh.userData, smartMaps: result.maps };
  }
  if (missing) return;
  // Do usado há menos tempo pro mais velho: o que passa do limite sai.
  let spare = 0;
  for (const [k, r] of [...cache].reverse()) if (!inUse.has(k) && (spare += bytesOf(r)) > (part ? SPARE * 4 : SPARE)) cache.delete(k);
}

// Cada etapa pesada termina numa parada, pra quem estiver fazendo aos poucos.
function* build(mesh: THREE.Mesh, spec: SmartSpec, around: () => BVH[], size: number, aoDistance: number): Generator<void, Result> {
  const preset = smartPresets[spec.preset];
  const src = mesh.geometry as THREE.BufferGeometry;
  const scale = new THREE.Vector3().setFromMatrixScale(mesh.matrixWorld);
  scale.set(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z));
  const atlas = unwrap(src, scale, spec.resolution);
  yield;
  const neighbors = around();
  yield;

  const loose = new THREE.BufferGeometry();
  loose.setAttribute("position", (src.index ? src.toNonIndexed() : src).getAttribute("position"));
  loose.setAttribute("atlas", new THREE.BufferAttribute(atlas.uv, 2));
  const edgeRadius = THREE.MathUtils.clamp(size * 0.035, 0.008, 0.06) * preset.edgeScale;
  const baked = yield* bake(loose, mesh.matrixWorld, neighbors, {
    edgeRadius,
    cavityRadius: edgeRadius * 1.8,
    aoDistance,
    aoRays: 20,
    maxTriangles: 60000,
  });
  yield;
  const pixels = paintMasks(baked, spec, size, edgeRadius, atlas);
  return { geometry: withAtlas(src, atlas), maps: { id: ++bakes, size: atlas.size, pixels, detail: atlas.detail } };
}

// A mesma malha, com a UV do atlas. Os vértices originais ficam na mesma ordem e as cópias das emendas
// vão pro fim: a numeração do modo de edição (primeira aparição de cada posição) continua a do get_mesh.
export function withAtlas(src: THREE.BufferGeometry, atlas: Atlas): THREE.BufferGeometry {
  const pos = src.getAttribute("position");
  if (!src.getAttribute("normal")) src.computeVertexNormals();
  const nor = src.getAttribute("normal");
  const corners = atlas.uv.length / 2;
  const from: number[] = Array.from({ length: pos.count }, (_, i) => i);
  const uv: number[] = new Array(pos.count * 2).fill(0);
  // Vértice de cada ilha: a primeira que aparece fica com o original (-1 = triângulo sem área, fora das ilhas).
  const owner = new Int32Array(pos.count).fill(-2);
  const copies = new Map<string, number>();
  const index = new Uint32Array(corners);
  for (let c = 0; c < corners; c++) {
    const v = src.index ? src.index.getX(c) : c;
    const is = atlas.island[Math.floor(c / 3)];
    let at = v;
    if (owner[v] === -2) owner[v] = is;
    else if (owner[v] !== is) {
      const k = `${v},${is}`;
      const hit = copies.get(k);
      if (hit === undefined) {
        at = from.length;
        copies.set(k, at);
        from.push(v);
      } else at = hit;
    }
    uv[at * 2] = atlas.uv[c * 2];
    uv[at * 2 + 1] = atlas.uv[c * 2 + 1];
    index[c] = at;
  }
  const pick = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
    const out = new Float32Array(from.length * 3);
    from.forEach((v, i) => out.set([a.getX(v), a.getY(v), a.getZ(v)], i * 3));
    return new THREE.BufferAttribute(out, 3);
  };
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", pick(pos));
  out.setAttribute("normal", pick(nor));
  out.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

// Pinta as máscaras no atlas, 4 bytes por pixel: desgaste, sujeira, camada de cima e variação de tom.
// O que vem da forma é interpolado da malha refinada; o ruído e o corte são por pixel, pra lasca ter borda limpa.
function paintMasks(b: Baked, spec: SmartSpec, size: number, edgeRadius: number, atlas: Atlas): Uint8Array {
  const preset = smartPresets[spec.preset];
  const n = b.points.length / 3;
  const height = Math.max(b.maxY - b.minY, 1e-6);
  // Ruído no espaço da peça (já com a escala do mundo): mover a peça não muda o desenho.
  const f = preset.noise / Math.min(Math.max(size, 0.3), 3);
  const s = spec.seed * 7.31;
  const seed = spec.seed;
  const chip = new Float32Array(n);
  const where = new Float32Array(n);
  const lift = new Float32Array(n);
  const tone = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = b.local[i * 3] * f + s, y = b.local[i * 3 + 1] * f, z = b.local[i * 3 + 2] * f;
    tone[i] = fbm(x * 0.6 + 37, y * 0.6, z * 0.6, seed + 303, 3);
    const up = b.normals[i * 3 + 1];
    const cav = smooth(0, 0.6, b.cavity[i]);
    const occ = smooth(0.02, 0.35, 1 - b.ao[i]);
    // Desgaste: a faixa da quina fica mais larga ou some conforme o ruído.
    chip[i] = Math.sqrt(b.edge[i]) * (0.75 + fbm(x, y, z, seed, 4) * 1.8);
    // Sujeira: cantos, oclusão e um pouco embaixo (onde a água e a poeira juntam).
    where[i] = Math.max(cav, occ) + smooth(0.18, 0, (b.points[i * 3 + 1] - b.minY) / height) * 0.55;
    // Poeira/musgo/ferrugem: o que olha pra cima; o que é "duro" (musgo, ferrugem) também nasce nos cantos.
    lift[i] = preset.top.soft ? smooth(0.25, 0.95, up) : smooth(0.35, 0.95, up) * 1.3 + (cav + occ * 0.5) * Math.max(0, up + 0.2) * 0.6;
  }
  // Média com os vizinhos: some o vértice solto aceso sem afinar as faixas.
  for (const m of [chip, where, lift]) {
    const prev = m.slice();
    for (let i = 0; i < n; i++) {
      const s0 = b.adjStart[i], s1 = b.adjStart[i + 1];
      if (s1 === s0) continue;
      let sum = 0;
      for (let k = s0; k < s1; k++) sum += prev[b.adj[k]];
      m[i] = prev[i] * 0.5 + (sum / (s1 - s0)) * 0.5;
    }
  }

  const N = atlas.size;
  const out = new Uint8Array(N * N * 4);
  const done = new Uint8Array(N * N);
  // Grão das bordas: alguns pixels de largura, sem passar do tamanho de uma lasca.
  const g = 1 / Math.max(atlas.texel * 5, edgeRadius * 0.3);
  const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  const cutWear = 1 - spec.wear * 0.85;
  const cutDirt = 1.1 - spec.dirt * 0.95;
  const cutTop = 1.15 - spec.top * 0.9;

  // Corte das camadas duras; o ruído miúdo só é calculado perto da borda, onde faz diferença.
  const hard = (m: number, cut: number, rough: () => number, fine: () => number) => {
    if (Math.abs(m - cut) > 0.45) return m > cut ? 255 : 0;
    return byte(smooth(cut - 0.05, cut + 0.05, m + rough() * 0.3 + fine() * 0.16));
  };

  for (let t = 0; t < b.weld.length / 3; t++) {
    const u0 = b.atlas[t * 6] * N - 0.5, v0 = b.atlas[t * 6 + 1] * N - 0.5;
    const u1 = b.atlas[t * 6 + 2] * N - 0.5, v1 = b.atlas[t * 6 + 3] * N - 0.5;
    const u2 = b.atlas[t * 6 + 4] * N - 0.5, v2 = b.atlas[t * 6 + 5] * N - 0.5;
    const det = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
    if (Math.abs(det) < 1e-9) continue;
    const i0 = b.weld[t * 3], i1 = b.weld[t * 3 + 1], i2 = b.weld[t * 3 + 2];
    const xEnd = Math.min(N - 1, Math.floor(Math.max(u0, u1, u2)));
    const yEnd = Math.min(N - 1, Math.floor(Math.max(v0, v1, v2)));
    for (let py = Math.max(0, Math.ceil(Math.min(v0, v1, v2))); py <= yEnd; py++)
      for (let px = Math.max(0, Math.ceil(Math.min(u0, u1, u2))); px <= xEnd; px++) {
        const w1 = ((px - u0) * (v2 - v0) - (u2 - u0) * (py - v0)) / det;
        const w2 = ((u1 - u0) * (py - v0) - (px - u0) * (v1 - v0)) / det;
        const w0 = 1 - w1 - w2;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const at = py * N + px;
        if (done[at]) continue;
        done[at] = 1;
        const lx = b.local[i0 * 3] * w0 + b.local[i1 * 3] * w1 + b.local[i2 * 3] * w2;
        const ly = b.local[i0 * 3 + 1] * w0 + b.local[i1 * 3 + 1] * w1 + b.local[i2 * 3 + 1] * w2;
        const lz = b.local[i0 * 3 + 2] * w0 + b.local[i1 * 3 + 2] * w1 + b.local[i2 * 3 + 2] * w2;
        const x = lx * f + s, y = ly * f, z = lz * f;
        let grain = NaN;
        const fine = () => (Number.isNaN(grain) ? (grain = fbm(lx * g + s, ly * g, lz * g, seed + 401, 2)) : grain);

        const c = chip[i0] * w0 + chip[i1] * w1 + chip[i2] * w2;
        if (spec.wear > 0 && c > 0.01 && c > cutWear - 0.35) {
          const m = c + fbm(x * 4, y * 4, z * 4, seed + 7, 3) * 0.22 + fine() * 0.1;
          out[at * 4] = byte(smooth(cutWear - 0.03, cutWear + 0.03, m));
        }

        const d = where[i0] * w0 + where[i1] * w1 + where[i2] * w2;
        const l = lift[i0] * w0 + lift[i1] * w1 + lift[i2] * w2;
        let speck = NaN;
        const rough = () => (Number.isNaN(speck) ? (speck = fbm(x * 5 + 29, y * 5, z * 5, seed + 251, 3)) : speck);
        if (spec.dirt > 0 && (d > 0.01 || !preset.dirt.soft)) {
          const nDirt = fbm(x * 0.8 + 11, y * 0.8, z * 0.8, seed + 101, 4);
          if (preset.dirt.soft) out[at * 4 + 1] = byte(Math.min(0.88, d * (0.65 + nDirt * 1.4 + rough() * 0.3) * spec.dirt * 1.8));
          else out[at * 4 + 1] = hard(d * 1.1 + nDirt * 1.5, cutDirt, rough, fine);
        }
        if (spec.top > 0 && (l > 0.01 || !preset.top.soft)) {
          const nTop = fbm(x * 1.3 + 23, y * 1.3, z * 1.3, seed + 202, 5);
          if (preset.top.soft) out[at * 4 + 2] = byte(Math.min(0.6, l * (0.55 + nTop * 1.1 + rough() * 0.35) * spec.top * 1.4));
          else out[at * 4 + 2] = hard(l + nTop * 0.9, cutTop, rough, fine);
        }
        out[at * 4 + 3] = byte((tone[i0] * w0 + tone[i1] * w1 + tone[i2] * w2) * 0.5 + 0.5);
      }
  }
  dilate(out, done, N, 5);
  return out;
}

// Estica as bordas das ilhas pra fora: o filtro da textura pega o vizinho certo e a emenda não aparece.
function dilate(px: Uint8Array, done: Uint8Array, N: number, passes: number) {
  const around = (i: number, visit: (j: number) => void) => {
    const x = i % N;
    for (let dy = -N; dy <= N; dy += N)
      for (let dx = -1; dx <= 1; dx++) if (x + dx >= 0 && x + dx < N && i + dy >= 0 && i + dy < done.length) visit(i + dy + dx);
  };
  let ring: number[] = [];
  const spread = (i: number) =>
    around(i, (j) => {
      if (done[j]) return;
      done[j] = 2;
      ring.push(j);
    });
  for (let i = 0; i < done.length; i++) if (done[i] === 1 && !(done[i - 1] && done[i + 1] && done[i - N] && done[i + N])) spread(i);
  for (let p = 0; p < passes && ring.length; p++) {
    for (const i of ring) {
      let k = 0, a = 0, b = 0, c = 0, d = 0;
      around(i, (j) => {
        if (done[j] !== 1) return;
        a += px[j * 4]; b += px[j * 4 + 1]; c += px[j * 4 + 2]; d += px[j * 4 + 3];
        k++;
      });
      px[i * 4] = a / k; px[i * 4 + 1] = b / k; px[i * 4 + 2] = c / k; px[i * 4 + 3] = d / k;
    }
    const last = ring;
    for (const i of last) done[i] = 1;
    ring = [];
    last.forEach(spread);
  }
}
