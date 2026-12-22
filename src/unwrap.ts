import * as THREE from "three";
import { meshesOf } from "./images.js";
import { boxUV, triangleCount } from "./meshops.js";
import { getPicture, picturesOf } from "./pictures.js";
import type { PictureUse } from "./picture-types.js";
import { compile, meshTopology } from "./scene.js";
import { measureUV, unwrapCorners, withCorners, type Seam, type UvRecipe, type UvReport } from "./uv.js";

// Abrir a peça: aplica a receita na cena, guarda as costuras e mede o resultado.
export type Work = <T>(kind: string, data: unknown) => Promise<T>;
type Corners = { uv: Float32Array; metres: number; islands: number };

export interface UnwrapOptions {
  method?: UvRecipe["method"] | "none";
  layout?: UvRecipe["layout"];
  axis?: UvRecipe["axis"];
  angle?: number;
  margin?: number;
  seams?: [number, number][];
  seamMode?: "set" | "add" | "remove";
}

// Malha maior que isto é aberta na janela escondida.
const HEAVY = 15000;

export const flatGeometry = (geo: THREE.BufferGeometry) => ({
  position: new Float32Array(geo.getAttribute("position").array),
  normal: new Float32Array(geo.getAttribute("normal").array),
  index: geo.index ? new Uint32Array(geo.index.array) : null,
});

const sameSeam = (a: Seam, b: Seam) => {
  const near = (i: number, j: number) => Math.hypot(a[i] - b[j], a[i + 1] - b[j + 1], a[i + 2] - b[j + 2]) < 2e-5;
  return (near(0, 0) && near(3, 3)) || (near(0, 3) && near(3, 0));
};

function seamsFrom(mesh: THREE.Mesh, edges: [number, number][]): Seam[] {
  const { topology: t } = meshTopology(mesh.name);
  const known = new Set(t.edges.map(([a, b]) => (a < b ? `${a}-${b}` : `${b}-${a}`)));
  const at = (v: number) => [t.pos[v * 3], t.pos[v * 3 + 1], t.pos[v * 3 + 2]] as [number, number, number];
  return edges.map(([a, b]) => {
    if (!known.has(a < b ? `${a}-${b}` : `${b}-${a}`)) throw new Error(`"${mesh.name}" não tem a aresta ${a}-${b}. Veja as arestas com get_mesh`);
    return [...at(a), ...at(b)];
  });
}

export async function unwrapPieces(root: THREE.Object3D, o: UnwrapOptions, work: Work): Promise<{ names: string[]; notes: string[] }> {
  const meshes = meshesOf(root);
  if (!meshes.length) throw new Error(`"${root.name}" não tem peças com malha`);
  if (o.seams && meshes.length > 1) throw new Error("seams vale pra uma peça de cada vez: mande o nome da peça, não do grupo");
  for (const m of meshes) {
    const p = picturesOf(m);
    if (p && !p.place && !p.baked && o.method !== "none") throw new Error(`"${m.name}" usa imagens feitas pro encaixe do arquivo importado, e abrir de novo embaralharia tudo. Tire as imagens com set_image path "none" use "all", ou passe o detalhe pra uma versão nova com bake_detail`);
    if (p?.baked) throw new Error(`"${m.name}" tem detalhe assado no encaixe atual. Tire com set_image path "none" use "all" antes de abrir de novo`);
  }
  const notes = new Set<string>();
  const shared = new Map<string, { geometry: THREE.BufferGeometry; recipe: UvRecipe }>();
  const ready: { mesh: THREE.Mesh; from: THREE.BufferGeometry; geometry: THREE.BufferGeometry; recipe: UvRecipe | null }[] = [];
  for (const mesh of meshes) {
    const from = mesh.geometry;
    if (o.method === "none") {
      const geometry = new THREE.BufferGeometry().copy(from);
      boxUV(geometry);
      ready.push({ mesh, from, geometry, recipe: null });
      continue;
    }
    const old = mesh.userData.uv as UvRecipe | undefined;
    let seams = old?.seams;
    if (o.seams) {
      const given = seamsFrom(mesh, o.seams);
      const mode = o.seamMode ?? "set";
      if (mode === "set") seams = given;
      else if (mode === "remove") seams = (seams ?? []).filter((s) => !given.some((g) => sameSeam(s, g)));
      else seams = [...(seams ?? []), ...given.filter((g) => !(seams ?? []).some((s) => sameSeam(s, g)))];
    }
    const method = o.method ?? (o.seams && !old ? "seams" : (old?.method ?? "auto"));
    const recipe: UvRecipe = { method, layout: o.layout ?? "pack" };
    const [axis, angle, margin] = [o.axis ?? old?.axis, o.angle ?? old?.angle, o.margin ?? old?.margin];
    if (axis && method !== "auto" && method !== "seams" && method !== "box") recipe.axis = axis;
    if (angle && (method === "auto" || method === "seams")) recipe.angle = angle;
    if (margin !== undefined) recipe.margin = margin;
    if (seams?.length) recipe.seams = seams;
    mesh.updateWorldMatrix(true, false);
    const scale = mesh.getWorldScale(new THREE.Vector3());
    const key = `${from.uuid}|${scale.toArray().map((n) => n.toFixed(4))}|${JSON.stringify(recipe)}`;
    let hit = shared.get(key);
    if (!hit) {
      const job = { geometry: flatGeometry(from), scale: scale.toArray(), recipe };
      const r = triangleCount(from) > HEAVY ? await work<Corners>("unwrap", job) : unwrapCorners(from, scale, recipe);
      // Medida no tamanho da própria malha, que é como as texturas do app são contadas.
      const mean = Math.cbrt(Math.abs(scale.x * scale.y * scale.z)) || 1;
      hit = { geometry: withCorners(from, new Float32Array(r.uv)), recipe: { ...recipe, metres: Number((r.metres / mean).toPrecision(6)), islands: r.islands } };
      shared.set(key, hit);
    }
    ready.push({ mesh, from, ...hit });
    const m = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material;
    if (m.userData?.smart || mesh.userData.paint) notes.add("Material inteligente e pintura usam um encaixe próprio: o novo só aparece com imagem, textura ou detalhe assado");
  }
  // A conta pesada espera em outra janela: a peça pode ter mudado no meio.
  for (const r of ready) if (r.mesh.geometry !== r.from) throw new Error(`"${r.mesh.name}" mudou enquanto era aberta. Tente de novo`);
  for (const { mesh, geometry, recipe } of ready) {
    mesh.geometry = geometry;
    if (recipe) mesh.userData.uv = recipe;
    else delete mesh.userData.uv;
    const m = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material;
    const set = picturesOf(mesh);
    if (set?.place && set.place.fit !== "repeat") m.userData = { ...m.userData, pictures: { ...set, place: { ...set.place, fit: recipe ? "uv" : "sides" } } };
  }
  return { names: ready.map((r) => r.mesh.name), notes: [...notes] };
}

export const methodNames: Record<UvRecipe["method"], string> = { auto: "automático", seams: "pelas costuras", box: "caixa", plane: "plano", cylinder: "cilindro", sphere: "esfera" };

export interface PieceReport extends UvReport {
  name: string;
  kind: string;
  // Lado da imagem em pixels e memória na placa de vídeo, em bytes.
  pixels: number;
  memory: number;
  perMetre: number;
  low: number;
  high: number;
}

const shown = (u: PictureUse | undefined, max?: number): [number, number] | null => {
  const p = getPicture(u?.id ?? "");
  if (!p) return null;
  const k = max ? Math.min(1, max / Math.max(p.width, p.height)) : 1;
  return [Math.round(p.width * k), Math.round(p.height * k)];
};

// Quatro bytes por ponto, mais as cópias menores que a placa guarda.
const bytes = ([w, h]: [number, number]) => (w * h * 4 * 4) / 3;

// Mede como a imagem cai em cada peça, já com tamanho, giro e repetição.
export function measurePieces(name: string | undefined, limit = 60): { pieces: PieceReport[]; skipped: number; bare: number } {
  const out = compile();
  const root = name ? out.getObjectByName(name) : out;
  if (!root) throw new Error(`Não existe objeto chamado "${name}"`);
  const pieces: PieceReport[] = [];
  const seen = new Map<string, UvReport>();
  let skipped = 0, bare = 0, budget = 600000;
  // Imagem usada por várias peças ocupa a placa uma vez só.
  const held = new Set<string>();
  const once = (key: string) => !held.has(key) && Boolean(held.add(key));
  const scale = new THREE.Vector3();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o.userData.decal) return;
    const m = (Array.isArray(o.material) ? o.material[0] : o.material) as THREE.MeshStandardMaterial;
    const set = picturesOf(o);
    const recipe = o.userData.uv as UvRecipe | undefined;
    let sizes: [number, number][] = [];
    let kind = "";
    let k = 1;
    let memory = -1;
    if (set) {
      const used = [set.map, set.normal, set.orm, set.rough, set.metal, set.emissive, set.ao].filter((u) => u && shown(u));
      sizes = used.map((u) => shown(u, set.max)!);
      memory = used.reduce((s, u, i) => s + (once(`${u!.id}|${set.max ?? ""}`) ? bytes(sizes[i]) : 0), 0);
      kind = set.baked ? "detalhe assado" : set.place ? "imagem" : "imagem importada";
    } else if (o.userData.smartMaps) {
      const n = o.userData.smartMaps.size as number;
      sizes = [[n, n], [n, n], [n, n]];
      kind = "material inteligente";
    } else if (o.userData.paintMaps) {
      const n = o.userData.paintMaps.size as number;
      sizes = [[n, n], [n, n], [n, n]];
      kind = "pintura";
    } else if (m.userData?.texture) {
      sizes = [[512, 512], [512, 512], [512, 512]];
      kind = "textura";
      const { scale: _s, bump: _b, ...look } = m.userData.texture;
      if (!once(JSON.stringify(look))) memory = 0;
      k = 1 / Math.max(m.userData.texture.scale, 0.01);
    } else if (recipe) kind = "aberta, sem imagem";
    if (!kind) return void bare++;
    const tris = triangleCount(o.geometry);
    if (pieces.length >= limit || tris > budget) return void skipped++;
    o.getWorldScale(scale);
    const key = `${o.geometry.uuid}|${scale.toArray().map((n) => n.toFixed(4))}`;
    let r = seen.get(key);
    if (!r) {
      budget -= tris;
      const found = measureUV(o.geometry, scale);
      if (!found) return void skipped++;
      seen.set(key, (r = found));
    }
    const [w, h] = sizes[0] ?? [1024, 1024];
    const px = Math.sqrt(w * h) * k;
    pieces.push({ ...r, name: o.name, kind, pixels: Math.max(w, h), memory: memory >= 0 ? memory : sizes.reduce((s, x) => s + bytes(x), 0), perMetre: r.density * px, low: r.low * px, high: r.high * px });
  });
  return { pieces, skipped, bare };
}

const n = (v: number) => (v >= 100 ? Math.round(v) : Number(v.toPrecision(3))).toLocaleString("pt-BR");
const pc = (v: number) => `${Math.round(v * 100)}%`;

export function reportPiece(p: PieceReport): string {
  const parts = [`${p.islands} ${p.islands === 1 ? "pedaço" : "pedaços"}`];
  if (p.tiled) parts.push("a imagem se repete");
  else parts.push(`usa ${pc(p.used)} da imagem`, p.shared < 0.005 ? "sem sobreposição" : `${pc(p.shared)} da peça divide lugar com outra face`);
  parts.push(`esticamento médio ${n(p.stretch)} (pior ${p.worst >= 99 ? "total" : n(p.worst)}; 1 = nenhum)`);
  if (p.kind !== "aberta, sem imagem") parts.push(`${n(p.perMetre)} pixels por metro${p.high > p.low * 1.6 ? ` (de ${n(p.low)} a ${n(p.high)})` : ""}, imagem de ${p.pixels}`);
  else parts.push(`cada metro ocupa ${pc(p.density)} do lado da imagem`);
  return `- ${p.name} (${p.kind}): ${parts.join(", ")}`;
}

// O que está errado e como corrigir.
export function warnPieces(pieces: PieceReport[]): string[] {
  const out: string[] = [];
  const names = (list: PieceReport[]) => list.slice(0, 5).map((p) => p.name).join(", ") + (list.length > 5 ? ` e mais ${list.length - 5}` : "");
  const real = pieces.filter((p) => p.kind !== "aberta, sem imagem" && p.perMetre > 0);
  if (real.length > 1) {
    const mid = [...real].sort((a, b) => a.perMetre - b.perMetre)[real.length >> 1].perMetre;
    const low = real.filter((p) => p.perMetre < mid / 2.5), high = real.filter((p) => p.perMetre > mid * 2.5);
    if (low.length) out.push(`Densidade desigual: ${names(low)} vai parecer borrada perto do resto (menos de ${n(mid / 2.5)} pixels por metro; o normal da cena é ${n(mid)}). Aumente com set_texture_size ou repita a imagem com size menor`);
    if (high.length) out.push(`Densidade desigual: ${names(high)} gasta imagem demais (mais de ${n(mid * 2.5)} pixels por metro; o normal da cena é ${n(mid)}). Diminua com set_texture_size`);
  }
  const uneven = pieces.filter((p) => p.high > p.low * 2.5 && p.low >= 0);
  if (uneven.length) out.push(`Dentro da mesma peça a imagem muda de tamanho: ${names(uneven)}. unwrap_uv com method "auto" deixa por igual`);
  const bad = pieces.filter((p) => p.worst > 3 && !uneven.includes(p));
  if (bad.length) out.push(`Imagem esticada: ${names(bad)}. Tente unwrap_uv com method "auto" ou "box"`);
  const over = pieces.filter((p) => !p.tiled && p.shared > 0.02 && p.kind !== "imagem");
  if (over.length) out.push(`Faces dividindo o mesmo lugar: ${names(over)}. Serve pra imagem repetida, não pra detalhe assado`);
  return out;
}
