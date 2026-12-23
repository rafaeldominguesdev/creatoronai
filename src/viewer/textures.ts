import * as THREE from "three";
import { applySmartMaps } from "./smart-maps.js";
import { applyPaintMaps } from "./paint-maps.js";
import { applyPictures } from "./pictures.js";

// Texturas procedurais: geradas aqui a partir da receita guardada no material (userData.texture).
// Tudo é repetível sem emenda, então a textura cobre qualquer tamanho de peça.

export interface TextureSpec {
  kind: string;
  color: string;
  color2: string;
  scale: number;
  bump: number;
  seed: number;
}

export const SIZE = 512;

// Ruído de valor periódico: repete a cada "period" células, então a imagem emenda nas bordas.
function makeNoise(seed: number) {
  const rand = new Float32Array(256 * 256);
  let s = (seed * 2654435761) >>> 0 || 1;
  for (let i = 0; i < rand.length; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    rand[i] = ((s >>> 0) % 10000) / 10000;
  }
  const at = (x: number, y: number, p: number) => rand[(((y % p) + p) % p) * 256 + (((x % p) + p) % p)];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const value = (x: number, y: number, p: number) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = smooth(x - x0);
    const fy = smooth(y - y0);
    const a = at(x0, y0, p);
    const b = at(x0 + 1, y0, p);
    const c = at(x0, y0 + 1, p);
    const d = at(x0 + 1, y0 + 1, p);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  // u, v em 0..1; base = células na menor oitava.
  return (u: number, v: number, base: number, octaves = 4) => {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    let p = base;
    for (let o = 0; o < octaves; o++) {
      sum += value(u * p, v * p, p) * amp;
      norm += amp;
      amp *= 0.5;
      p *= 2;
    }
    return sum / norm;
  };
}

type Painter = (u: number, v: number, n: ReturnType<typeof makeNoise>) => { t: number; h: number; tone?: number; r?: number; m?: number };

// Cada tipo devolve t (0 = cor 1, 1 = cor 2), h (altura pro relevo), um tom opcional de variação,
// r (rugosidade, 0 a 1, multiplicada pela do material) e m (metal, idem; padrão 1).
const painters: Record<string, Painter> = {
  wood: (u, v, n) => {
    const warp = n(u, v, 4, 3) * 2.2;
    const rings = Math.abs(Math.sin((v * 9 + warp) * Math.PI));
    const grain = n(u * 0.25, v * 6, 8, 3);
    const t = Math.pow(rings, 3) * 0.7 + grain * 0.35;
    return { t, h: 1 - t * 0.6, tone: grain, r: 0.72 + t * 0.28 };
  },
  planks: (u, v, n) => {
    const rows = 4;
    const row = Math.floor(v * rows);
    const offset = (row * 0.37) % 1;
    const uu = (u + offset) % 1;
    const local = v * rows - row;
    const seam = Math.min(local, 1 - local) < 0.025 || Math.min(uu * 2 % 1, 1 - (uu * 2) % 1) < 0.006;
    const warp = n(uu, v, 4, 3) * 1.5;
    const grain = Math.abs(Math.sin((local * 6 + warp + row) * Math.PI));
    const t = seam ? 1 : Math.pow(grain, 4) * 0.55 + n(uu * 0.2, v * 8, 8, 2) * 0.3 + (row % 2) * 0.08;
    return { t, h: seam ? 0 : 1 - t * 0.3, r: seam ? 1 : 0.7 + t * 0.25 };
  },
  stone: (u, v, n) => {
    const base = n(u, v, 4, 6);
    const cracks = Math.abs(n(u + 0.31, v + 0.17, 6, 3) - 0.5) < 0.018 ? 1 : 0;
    const t = Math.min(1, Math.max(0, (base - 0.3) * 1.6) * 0.8 + cracks);
    return { t, h: base - cracks * 0.5, r: cracks ? 1 : 0.78 + base * 0.2 };
  },
  brick: (u, v, n) => {
    const rows = 8;
    const cols = 4;
    const row = Math.floor(v * rows);
    const uu = (u * cols + (row % 2) * 0.5) % 1;
    const vv = v * rows - row;
    const mortar = uu < 0.04 || uu > 0.96 || vv < 0.08 || vv > 0.92;
    if (mortar) return { t: 1, h: 0, r: 1 };
    const id = Math.floor(u * cols + (row % 2) * 0.5) + row * 7;
    const tone = (Math.sin(id * 12.9898) * 43758.5453) % 1;
    const grain = n(u, v, 32, 2);
    return { t: n(u, v, 16, 3) * 0.25, h: 0.8 + grain * 0.2, tone: Math.abs(tone), r: 0.72 + grain * 0.18 };
  },
  metal: (u, v, n) => {
    const brushed = n(u * 0.05, v, 64, 3);
    // Riscos finos e compridos (linhas onde o ruído cruza o meio), não manchas.
    const scratch = Math.abs(n(u * 0.35, v * 2, 6, 3) - 0.5) < 0.006 || Math.abs(n(u * 2, v * 0.35, 6, 3) - 0.5) < 0.004 ? 0.25 : 0;
    return { t: brushed * 0.35 + scratch, h: 0.5 + brushed * 0.1 - scratch * 0.2, r: scratch ? 1 : 0.5 + brushed * 0.25 };
  },
  grass: (u, v, n) => {
    const blades = n(u, v, 64, 2);
    const patches = n(u, v, 4, 3);
    return { t: patches * 0.7 + blades * 0.3, h: blades, r: 0.85 + blades * 0.15 };
  },
  dirt: (u, v, n) => {
    const base = n(u, v, 8, 5);
    const pebbles = n(u + 0.5, v, 32, 2) > 0.7 ? 0.35 : 0;
    return { t: base * 0.8 + pebbles, h: base + pebbles, r: pebbles ? 0.8 : 0.92 + base * 0.08 };
  },
  sand: (u, v, n) => {
    const dunes = Math.sin((v * 6 + n(u, v, 4, 2) * 2) * Math.PI) * 0.5 + 0.5;
    const grain = n(u, v, 128, 1);
    return { t: dunes * 0.3 + grain * 0.4, h: dunes * 0.6 + grain * 0.2, r: 0.85 + grain * 0.15 };
  },
  fabric: (u, v, n) => {
    const threads = 48;
    const a = Math.sin(u * threads * Math.PI * 2) * 0.5 + 0.5;
    const b = Math.sin(v * threads * Math.PI * 2) * 0.5 + 0.5;
    const over = (Math.floor(u * threads) + Math.floor(v * threads)) % 2 === 0;
    const w = over ? a : b;
    return { t: w * 0.4 + n(u, v, 8, 2) * 0.2, h: w, r: 0.88 + (1 - w) * 0.12 };
  },
  tiles: (u, v, n) => {
    const k = 4;
    const uu = (u * k) % 1;
    const vv = (v * k) % 1;
    const grout = uu < 0.035 || uu > 0.965 || vv < 0.035 || vv > 0.965;
    return { t: grout ? 1 : n(u, v, 8, 2) * 0.2, h: grout ? 0 : 1, r: grout ? 1 : 0.35 };
  },
  checker: (u, v) => {
    const c = (Math.floor(u * 8) + Math.floor(v * 8)) % 2;
    return { t: c, h: 0.5 };
  },
  noise: (u, v, n) => {
    const t = n(u, v, 4, 6);
    return { t, h: t, r: 0.7 + t * 0.3 };
  },
};

export const textureKinds = Object.keys(painters);

// Cor e rugosidade/metal (RGBA, 0 a 255) e altura de uma receita, sem passar por canvas.
// srgb grava a cor como a imagem espera. O material inteligente usa os tons crus como máscara de claro e escuro.
export function paintPixels(spec: Pick<TextureSpec, "kind" | "color" | "color2" | "seed">, srgb = false) {
  const paint = painters[spec.kind] ?? painters.noise;
  const n = makeNoise(spec.seed);
  const c1 = new THREE.Color(spec.color);
  const c2 = new THREE.Color(spec.color2);
  const color = new Uint8ClampedArray(SIZE * SIZE * 4);
  // Rugosidade e metal no formato do glTF: verde = rugosidade, azul = metal (vermelho fica em branco).
  const orm = new Uint8ClampedArray(SIZE * SIZE * 4);
  const height = new Float32Array(SIZE * SIZE);
  const c = new THREE.Color();
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const { t, h, tone, r, m } = paint(x / SIZE, y / SIZE, n);
      c.lerpColors(c1, c2, Math.min(1, Math.max(0, t)));
      if (tone !== undefined) c.multiplyScalar(0.88 + tone * 0.24);
      if (srgb) c.convertLinearToSRGB();
      const i = (y * SIZE + x) * 4;
      color[i] = Math.min(255, c.r * 255);
      color[i + 1] = Math.min(255, c.g * 255);
      color[i + 2] = Math.min(255, c.b * 255);
      color[i + 3] = 255;
      height[y * SIZE + x] = h;
      orm[i] = 255;
      orm[i + 1] = Math.round(Math.min(1, Math.max(0.02, r ?? 1)) * 255);
      orm[i + 2] = Math.round(Math.min(1, Math.max(0, m ?? 1)) * 255);
      orm[i + 3] = 255;
    }
  }
  return { color, orm, height };
}

const cache = new Map<string, { map: THREE.Texture; normal: THREE.Texture; orm: THREE.Texture }>();

function draw(spec: TextureSpec) {
  const key = JSON.stringify([spec.kind, spec.color, spec.color2, spec.seed]);
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const { color, orm: ormPixels, height } = paintPixels(spec, true);
  const canvasOf = (pixels: Uint8ClampedArray<ArrayBuffer>) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    canvas.getContext("2d")!.putImageData(new ImageData(pixels, SIZE, SIZE), 0, 0);
    return canvas;
  };
  const colorCanvas = canvasOf(color);
  const ormCanvas = canvasOf(ormPixels);

  // Mapa de normais a partir da altura (o glTF leva normal map, não bump map).
  const normalCanvas = document.createElement("canvas");
  normalCanvas.width = normalCanvas.height = SIZE;
  const nctx = normalCanvas.getContext("2d")!;
  const nimg = nctx.createImageData(SIZE, SIZE);
  const hAt = (x: number, y: number) => height[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = (hAt(x + 1, y) - hAt(x - 1, y)) * 4;
      const dy = (hAt(x, y + 1) - hAt(x, y - 1)) * 4;
      const v = new THREE.Vector3(-dx, dy, 1).normalize();
      const i = (y * SIZE + x) * 4;
      nimg.data[i] = (v.x * 0.5 + 0.5) * 255;
      nimg.data[i + 1] = (v.y * 0.5 + 0.5) * 255;
      nimg.data[i + 2] = (v.z * 0.5 + 0.5) * 255;
      nimg.data[i + 3] = 255;
    }
  }
  nctx.putImageData(nimg, 0, 0);

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const normal = new THREE.CanvasTexture(normalCanvas);
  const orm = new THREE.CanvasTexture(ormCanvas);
  for (const t of [map, normal, orm]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
  }
  const out = { map, normal, orm };
  cache.set(key, out);
  // Arrastar a cor de uma textura cria uma imagem por tom: guarda só as últimas.
  if (cache.size > 24) cache.delete(cache.keys().next().value!);
  return out;
}

// Material reaproveitado da cena anterior já tem as imagens.
const dressed = new WeakMap<THREE.Material, TextureSpec>();

// Aplica as texturas em todos os materiais que têm receita. A cor do material vira branca: quem colore é a textura.
export function applyTextures(root: THREE.Object3D) {
  applySmartMaps(root);
  applyPaintMaps(root);
  applyPictures(root);
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const mats = (Array.isArray(o.material) ? o.material : [o.material]) as THREE.MeshStandardMaterial[];
    for (const m of mats) {
      const spec = m.userData?.texture as TextureSpec | undefined;
      // Peça pintada à mão: a textura já entrou na imagem dela.
      if (!spec || (m.userData.painted && m.map) || dressed.get(m) === spec) continue;
      const { map, normal, orm } = draw(spec);
      // Cada material ganha a sua cópia pra ter a própria escala, sem redesenhar a imagem.
      const repeat = 1 / Math.max(spec.scale, 0.01);
      m.map = map.clone();
      m.map.repeat.set(repeat, repeat);
      m.normalMap = normal.clone();
      m.normalMap.repeat.set(repeat, repeat);
      m.normalScale.set(spec.bump, spec.bump);
      // A mesma imagem nos dois: o exportador grava uma metallicRoughnessTexture só.
      const pbr = orm.clone();
      pbr.repeat.set(repeat, repeat);
      m.roughnessMap = pbr;
      m.metalnessMap = pbr;
      m.color.set("#ffffff");
      m.needsUpdate = true;
      dressed.set(m, spec);
    }
  });
}
