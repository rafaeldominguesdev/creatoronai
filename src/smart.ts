import * as THREE from "three";
import { bake, worldTriangles, type Baked } from "./bake.js";
import { smartPresets, type SmartLayer, type SmartSpec } from "./smart-presets.js";

// Materiais inteligentes no estilo do Substance Painter: camadas (base, desgaste nas quinas,
// sujeira nos cantos, poeira/musgo no que olha pra cima) misturadas por máscaras tiradas da malha.
// O resultado vai como cor de vértice (COLOR_0, que Godot e Unity importam) multiplicada por uma
// textura de detalhe em tons de cinza, e cada triângulo fica com o material (rugosidade/metal) da
// camada que domina nele. A receita mora no material; tudo aqui é recalculado a partir dela.

// Ruído de valor 3D (só pra quebrar as máscaras, não precisa ser bonito sozinho).
function hash(x: number, y: number, z: number, seed: number) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 144665) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function value3(x: number, y: number, z: number, seed: number) {
  const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
  const s = (t: number) => t * t * (3 - 2 * t);
  const fx = s(x - x0), fy = s(y - y0), fz = s(z - z0);
  const L = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (i: number, j: number, k: number) => hash(x0 + i, y0 + j, z0 + k, seed);
  return L(
    L(L(c(0, 0, 0), c(1, 0, 0), fx), L(c(0, 1, 0), c(1, 1, 0), fx), fy),
    L(L(c(0, 0, 1), c(1, 0, 1), fx), L(c(0, 1, 1), c(1, 1, 1), fx), fy),
    fz,
  );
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
  // Camada usada em cada grupo de triângulos, na ordem dos grupos.
  layers: ("base" | "wear" | "dirt" | "top")[];
}

const cache = new Map<string, Result>();
const CACHE = 48;

export function smartSpecOf(mesh: THREE.Mesh): SmartSpec | undefined {
  const m = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material | undefined;
  return m?.userData?.smart as SmartSpec | undefined;
}

// Troca, na cópia da cena (nunca na cena de verdade), a geometria e o material das peças com material inteligente.
export function applySmart(out: THREE.Object3D, forExport = false) {
  const meshes: THREE.Mesh[] = [];
  out.traverse((o) => {
    if (o instanceof THREE.Mesh) meshes.push(o);
  });
  const smart = meshes.filter((m) => smartSpecOf(m) && smartPresets[smartSpecOf(m)!.preset]);
  if (smart.length === 0) return;
  const boxes = new Map(meshes.map((m) => [m, new THREE.Box3().setFromObject(m)]));
  const tris = new Map<THREE.Mesh, Float32Array>();
  const trisOf = (m: THREE.Mesh) => {
    let t = tris.get(m);
    if (!t) tris.set(m, (t = worldTriangles(m)));
    return t;
  };

  for (const mesh of smart) {
    const spec = smartSpecOf(mesh)!;
    const preset = smartPresets[spec.preset];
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

    let result = cache.get(key);
    if (!result) {
      result = build(mesh, spec, near.map(trisOf), size, aoDistance);
      cache.set(key, result);
      if (cache.size > CACHE) cache.delete(cache.keys().next().value!);
    }

    const base = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
    const layerNames = { base: preset.base.label, wear: preset.wear.label, dirt: preset.dirt.label, top: preset.top.label };
    // Na janela, guarda a malha original: o modo de edição mostra e edita ela, não a refinada.
    if (!forExport) {
      mesh.userData = {
        ...mesh.userData,
        editMesh: { position: Array.from(geo.getAttribute("position").array as Float32Array), index: geo.index ? Array.from(geo.index.array) : null },
      };
    }
    mesh.geometry = result.geometry;
    mesh.material = result.layers.map((which) => {
      const layer = layerOf(spec, which);
      const m = base.clone();
      m.name = `${mesh.name} - ${layerNames[which]}`;
      m.color.set("#ffffff");
      m.vertexColors = true;
      m.roughness = layer.roughness;
      m.metalness = layer.metalness;
      m.userData = { smart: spec, layer: which, texture: { ...layer.detail, seed: spec.seed } };
      return m;
    });
  }
}

function layerOf(spec: SmartSpec, which: "base" | "wear" | "dirt" | "top"): SmartLayer {
  const preset = smartPresets[spec.preset];
  const layer = preset[which];
  if (which === "base" && spec.color) return { ...layer, color: spec.color };
  if (which === "top" && spec.accent) return { ...layer, color: spec.accent };
  return layer;
}

function build(mesh: THREE.Mesh, spec: SmartSpec, neighbors: Float32Array[], size: number, aoDistance: number): Result {
  const preset = smartPresets[spec.preset];
  const edgeRadius = THREE.MathUtils.clamp(size * 0.035, 0.008, 0.06) * preset.edgeScale;
  const baked = bake(mesh, neighbors, {
    edgeRadius,
    cavityRadius: edgeRadius * 1.8,
    aoDistance,
    aoRays: 20,
    maxTriangles: 60000,
  });
  const masks = layerMasks(baked, spec, size);

  const col = (which: "base" | "wear" | "dirt" | "top") => new THREE.Color(layerOf(spec, which).color);
  const baseC = col("base"), wearC = col("wear"), dirtC = col("dirt"), topC = col("top");
  const c = new THREE.Color();
  const topAlt = new THREE.Color();
  // Cor de um vértice com o peso de cada camada.
  const paint = (i: number, wear: number, dirt: number, top: number, out: Float32Array, at: number) => {
    // Tinta/madeira nunca é de uma cor só: variação larga e suave do tom.
    c.copy(baseC).multiplyScalar(1 + masks.tone[i] * preset.tone);
    c.lerp(wearC, wear);
    c.lerp(dirtC, dirt);
    // A camada de cima também varia (musgo mais claro e mais escuro, ferrugem manchada).
    c.lerp(topAlt.copy(topC).multiplyScalar(0.8 + masks.tone[i] * 0.5 + 0.2 * masks.wear[i]), top);
    // COLOR_0 do glTF tem que ficar entre 0 e 1.
    out[at] = Math.min(1, Math.max(0, c.r));
    out[at + 1] = Math.min(1, Math.max(0, c.g));
    out[at + 2] = Math.min(1, Math.max(0, c.b));
  };

  // Cada triângulo vai pro material da camada que domina nele (só quando a camada muda rugosidade ou metal).
  const geo = baked.geometry;
  const tris = geo.getAttribute("position").count / 3;
  const differs = (which: "wear" | "dirt" | "top") => {
    const a = layerOf(spec, "base");
    const b = layerOf(spec, which);
    // Só troca de material quando muda o brilho de verdade; o resto a cor de vértice resolve sem degrau.
    return Math.abs(a.roughness - b.roughness) > 0.15 || Math.abs(a.metalness - b.metalness) > 0.2;
  };
  const order: ("base" | "wear" | "dirt" | "top")[] = ["base", "wear", "dirt", "top"];
  const pick = new Uint8Array(tris);
  for (let t = 0; t < tris; t++) {
    const avg = (m: Float32Array) => (m[baked.weld[t * 3]] + m[baked.weld[t * 3 + 1]] + m[baked.weld[t * 3 + 2]]) / 3;
    if (avg(masks.top) > 0.5 && differs("top")) pick[t] = 3;
    else if (avg(masks.dirt) > 0.7 && differs("dirt")) pick[t] = 2;
    else if (avg(masks.wear) > 0.5 && differs("wear")) pick[t] = 1;
  }
  // Camada dura que troca de material: a cor acompanha o material do triângulo, pra borda
  // da lasca ficar limpa (metal de um lado, tinta do outro) em vez de uma franja clara e fosca.
  const hard = { wear: differs("wear"), dirt: differs("dirt") && !preset.dirt.soft, top: differs("top") && !preset.top.soft };
  const follow = (m: number, on: boolean, isHard: boolean) => (!isHard ? m : on ? Math.max(m, 0.92) : m * 0.2);

  // Reordena os triângulos por camada pra virar grupos contínuos (um primitivo por material no glTF).
  const used = [0, 1, 2, 3].filter((k) => pick.includes(k));
  const out = new THREE.BufferGeometry();
  const names = Object.keys(geo.attributes);
  const src = names.map((nm) => geo.getAttribute(nm));
  const dst = src.map((a) => new Float32Array(a.count * a.itemSize));
  const color = new Float32Array(tris * 9);
  let v = 0;
  for (const [g, k] of used.entries()) {
    const start = v;
    for (let t = 0; t < tris; t++) {
      if (pick[t] !== k) continue;
      for (let j = 0; j < 3; j++) {
        const from = t * 3 + j;
        src.forEach((a, ai) => {
          for (let s = 0; s < a.itemSize; s++) dst[ai][v * a.itemSize + s] = (a.array as ArrayLike<number>)[from * a.itemSize + s];
        });
        const w = baked.weld[from];
        paint(w, follow(masks.wear[w], k === 1, hard.wear), follow(masks.dirt[w], k === 2, hard.dirt), follow(masks.top[w], k === 3, hard.top), color, v * 3);
        v++;
      }
    }
    out.addGroup(start, v - start, g);
  }
  names.forEach((nm, ai) => out.setAttribute(nm, new THREE.BufferAttribute(dst[ai], src[ai].itemSize)));
  out.setAttribute("color", new THREE.BufferAttribute(color, 3));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return { geometry: out, layers: used.map((k) => order[k]) };
}

// As quatro máscaras de 0 a 1 por vértice soldado.
function layerMasks(b: Baked, spec: SmartSpec, size: number) {
  const preset = smartPresets[spec.preset];
  const n = b.points.length / 3;
  const wear = new Float32Array(n);
  const dirt = new Float32Array(n);
  const top = new Float32Array(n);
  const tone = new Float32Array(n);
  const height = Math.max(b.maxY - b.minY, 1e-6);
  // Ruído no espaço da peça (já com a escala do mundo): mover a peça não muda o desenho.
  const f = preset.noise / Math.min(Math.max(size, 0.3), 3);
  const s = spec.seed * 7.31;
  for (let i = 0; i < n; i++) {
    const x = b.local[i * 3] * f + s, y = b.local[i * 3 + 1] * f, z = b.local[i * 3 + 2] * f;
    const nWear = fbm(x, y, z, spec.seed, 4);
    const nChip = fbm(x * 4, y * 4, z * 4, spec.seed + 7, 3);
    const nDirt = fbm(x * 0.8 + 11, y * 0.8, z * 0.8, spec.seed + 101, 4);
    const nTop = fbm(x * 1.3 + 23, y * 1.3, z * 1.3, spec.seed + 202, 5);
    const nFine = fbm(x * 5 + 29, y * 5, z * 5, spec.seed + 251, 3);
    tone[i] = fbm(x * 0.6 + 37, y * 0.6, z * 0.6, spec.seed + 303, 3);
    const up = b.normals[i * 3 + 1];
    const cav = smooth(0, 0.6, b.cavity[i]);
    const occ = smooth(0.02, 0.35, 1 - b.ao[i]);

    // Desgaste: a faixa da quina fica mais larga ou some conforme o ruído, e as bordas viram lascas.
    if (spec.wear > 0) {
      const chip = Math.sqrt(b.edge[i]) * (0.75 + nWear * 1.8) + nChip * 0.22;
      wear[i] = chip;
    }

    // Sujeira: cantos, oclusão e um pouco embaixo (onde a água e a poeira juntam).
    if (spec.dirt > 0) {
      const low = smooth(0.18, 0, (b.points[i * 3 + 1] - b.minY) / height);
      const where = Math.max(cav, occ) + low * 0.55;
      if (preset.dirt.soft) dirt[i] = Math.min(0.88, where * (0.65 + nDirt * 1.4 + nFine * 0.3) * spec.dirt * 1.8);
      else {
        dirt[i] = where * 1.1 + nDirt * 1.5 + nFine * 0.3;
      }
    }

    // Poeira/musgo/ferrugem: o que olha pra cima; o que é "duro" (musgo, ferrugem) também nasce nos cantos.
    if (spec.top > 0) {
      const facing = smooth(0.25, 0.95, up);
      if (preset.top.soft) top[i] = Math.min(0.6, facing * (0.55 + nTop * 1.1 + nFine * 0.35) * spec.top * 1.4 + cav * facing * 0.2);
      else {
        const lift = smooth(0.35, 0.95, up);
        top[i] = (lift * 1.3 + nTop * 0.9 + nFine * 0.2 + (cav + occ * 0.5) * Math.max(0, up + 0.2) * 0.6);
      }
    }
  }
  // Média com os vizinhos antes do corte: some o vértice solto aceso (o "+" no meio da face)
  // sem afinar as faixas. Os valores das camadas duras ainda são "quanto falta pro corte".
  for (const m of [wear, dirt, top]) {
    const prev = m.slice();
    for (let i = 0; i < n; i++) {
      const s0 = b.adjStart[i], s1 = b.adjStart[i + 1];
      if (s1 === s0) continue;
      let sum = 0;
      for (let k = s0; k < s1; k++) sum += prev[b.adj[k]];
      m[i] = prev[i] * 0.5 + (sum / (s1 - s0)) * 0.5;
    }
  }
  const cut = (m: Float32Array, thr: number, w: number) => {
    for (let i = 0; i < n; i++) m[i] = smooth(thr - w, thr + w, m[i]);
  };
  if (spec.wear > 0) cut(wear, 1 - spec.wear * 0.85, 0.03);
  if (spec.dirt > 0 && !preset.dirt.soft) cut(dirt, 1.1 - spec.dirt * 0.95, 0.1);
  if (spec.top > 0 && !preset.top.soft) cut(top, 1.15 - spec.top * 0.9, 0.08);
  return { wear, dirt, top, tone };
}
