import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import * as THREE from "three";
import { addPicture, getPicture, picturesOf, type PictureSet } from "./pictures.js";
import type { PicturePlace, PictureUse, PictureWas } from "./picture-types.js";
import { boxUV } from "./meshops.js";
import { unwrapGeometry, type UvRecipe } from "./uv.js";

// Imagem do computador na peça: cor, relevo, aspereza, metal ou brilho.
export const imageUses = ["color", "normal", "roughness", "metal", "emission"] as const;
export type ImageUse = (typeof imageUses)[number];
export const imageLabels: Record<ImageUse, string> = { color: "cor", normal: "relevo", roughness: "aspereza", metal: "metal", emission: "brilho" };
const slotOf = { color: "map", normal: "normal", roughness: "rough", metal: "metal", emission: "emissive" } as const;
const WRAP = { repeat: THREE.RepeatWrapping, once: THREE.ClampToEdgeWrapping, mirror: THREE.MirroredRepeatWrapping } as const;
export type Wrap = keyof typeof WRAP;

export async function readImage(path: string): Promise<{ id: string; width: number; height: number; label: string }> {
  const full = resolve(path.startsWith("~/") ? join(homedir(), path.slice(2)) : path);
  const info = await stat(full).catch(() => null);
  if (!info?.isFile()) throw new Error(`Não achei a imagem ${full}. Mande o caminho completo de um arquivo .png, .jpg ou .webp`);
  if (info.size > 80e6) throw new Error(`A imagem tem ${Math.round(info.size / 1e6)} MB; o limite é 80 MB`);
  let id: string;
  try {
    id = addPicture(await readFile(full));
  } catch (err) {
    throw new Error(`"${basename(full)}": ${err instanceof Error ? err.message : err}`);
  }
  const { width, height } = getPicture(id)!;
  return { id, width, height, label: basename(full) };
}

export interface ImageOptions {
  use: ImageUse;
  // Metros que uma repetição ocupa. Sem ele, a imagem cobre cada lado da peça (ou o lugar aberto com unwrap_uv).
  size?: number;
  scale?: number;
  rotation?: number;
  offset?: [number, number];
  wrap?: Wrap;
  strength?: number;
  greenDown?: boolean;
  transparency?: "none" | "cut" | "blend";
}

export function meshesOf(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Mesh && !(o !== root && o.userData.decal)) out.push(o);
  });
  return out;
}

const materialOf = (o: THREE.Mesh) => (Array.isArray(o.material) ? o.material[0] : o.material) as THREE.MeshStandardMaterial;

// Encaixe guardado na própria malha: edição não pode embaralhar.
export const ownUV = (o: THREE.Object3D) => Boolean(o.userData.uv) || Boolean(picturesOf(o) && !picturesOf(o)!.place);

const plainPlace = (): PicturePlace => ({ fit: "sides", scale: 1, rotation: 0, offset: [0, 0], wrap: "repeat" });

// Põe a imagem (ou, sem imagem, só muda o encaixe da que já está).
export function setImage(root: THREE.Object3D, picture: string | null, opts: ImageOptions): string[] {
  const done: string[] = [];
  const slot = slotOf[opts.use];
  const meshes = meshesOf(root);
  if (!meshes.length) throw new Error(`"${root.name}" não tem peças pra receber a imagem`);
  const moves = [opts.size, opts.scale, opts.rotation, opts.offset, opts.wrap].some((v) => v !== undefined);
  // Confere tudo antes de mudar qualquer peça.
  for (const o of meshes) {
    const old = picturesOf(o);
    if (old && !old.place && moves) throw new Error(`"${o.name}" usa imagem do modelo importado, com encaixe próprio: não dá pra mudar tamanho, giro ou posição. Tire as imagens antes com set_image path "none" use "all"`);
    if (!picture && !old?.[slot]) throw new Error(`"${o.name}" não tem imagem de ${imageLabels[opts.use]}. Mande path com o arquivo`);
  }
  for (const o of meshes) {
    const m = materialOf(o);
    const { texture: _t, smart: _s, pictures: old, ...rest } = m.userData as { pictures?: PictureSet } & Record<string, unknown>;
    const set: PictureSet = { ...old };
    if (!old || old.place) {
      const place = { ...(old?.place ?? { ...plainPlace(), fit: o.userData.uv ? ("uv" as const) : ("sides" as const) }) };
      if (opts.size !== undefined) {
        if (opts.size > 0) [place.fit, place.size] = ["repeat", opts.size];
        else [place.fit, place.size] = [o.userData.uv ? "uv" : "sides", undefined];
      }
      if (opts.scale !== undefined) place.scale = opts.scale;
      if (opts.rotation !== undefined) place.rotation = opts.rotation;
      if (opts.offset) place.offset = opts.offset;
      if (opts.wrap) place.wrap = opts.wrap;
      set.place = place;
    }
    const wrap = WRAP[set.place?.wrap ?? "repeat"];
    if (picture) {
      const like = old && !old.place ? (old.map ?? old.normal ?? old.orm) : undefined;
      set[slot] = like ? { ...like, id: picture } : { id: picture, wrapS: wrap, wrapT: wrap, repeat: [1, 1], offset: [0, 0], rotation: 0 };
      set.was = { ...old?.was };
      remember(m, set.was, opts.use);
    }
    if (set.place) for (const s of Object.values(slotOf)) if (set[s]) set[s] = { ...(set[s] as PictureUse), wrapS: wrap, wrapT: wrap };
    if (opts.use === "normal") {
      if (opts.strength !== undefined) set.normalScale = opts.strength;
      if (opts.greenDown !== undefined) set.greenDown = opts.greenDown;
    }
    if (opts.use === "emission" && opts.strength !== undefined) m.emissiveIntensity = opts.strength;
    if (opts.transparency) {
      set.was = { ...set.was };
      set.was.alpha ??= { transparent: m.transparent, alphaTest: m.alphaTest };
      m.transparent = opts.transparency === "blend";
      m.alphaTest = opts.transparency === "cut" ? 0.5 : 0;
    }
    m.userData = { ...rest, pictures: set };
    delete o.userData.paint;
    done.push(o.name);
  }
  return done;
}

// A imagem multiplica a cor e os valores da peça: eles vão pro neutro e os de antes ficam guardados.
function remember(m: THREE.MeshStandardMaterial, was: PictureWas, use: ImageUse) {
  if (use === "color" && was.color === undefined) {
    was.color = `#${m.color.getHexString()}`;
    m.color.set("#ffffff");
  } else if (use === "roughness" && was.roughness === undefined) {
    was.roughness = m.roughness;
    m.roughness = 1;
  } else if (use === "metal" && was.metalness === undefined) {
    was.metalness = m.metalness;
    m.metalness = 1;
  } else if (use === "emission" && was.emissive === undefined) {
    was.emissive = `#${m.emissive.getHexString()}`;
    m.emissive.set("#ffffff");
  }
}

function giveBack(m: THREE.MeshStandardMaterial, was: PictureWas, use: ImageUse) {
  if (use === "color") {
    if (was.color !== undefined) m.color.set(was.color);
    if (was.alpha) Object.assign(m, was.alpha);
    delete was.color;
    delete was.alpha;
  }
  if (use === "roughness" && was.roughness !== undefined) m.roughness = was.roughness;
  if (use === "metal" && was.metalness !== undefined) m.metalness = was.metalness;
  if (use === "emission" && was.emissive !== undefined) {
    m.emissive.set(was.emissive);
    m.emissiveIntensity = 1;
  }
  if (use === "roughness") delete was.roughness;
  if (use === "metal") delete was.metalness;
  if (use === "emission") delete was.emissive;
}

// Malha nova: o desfazer guarda a antiga por referência.
function plainUV(o: THREE.Mesh) {
  o.geometry = new THREE.BufferGeometry().copy(o.geometry);
  boxUV(o.geometry);
}

export function clearImage(root: THREE.Object3D, use: ImageUse | "all"): string[] {
  const done: string[] = [];
  for (const o of meshesOf(root)) {
    const old = picturesOf(o);
    if (!old) continue;
    if (use === "all") {
      // Encaixe que só servia pra essas imagens sai junto.
      if (!old.place && !o.userData.uv) plainUV(o);
      dropPictures(o);
      const { pictures: _p, ...rest } = materialOf(o).userData;
      materialOf(o).userData = rest;
      done.push(o.name);
      continue;
    }
    const slot = slotOf[use];
    if (!old[slot]) continue;
    const m = materialOf(o);
    const { [slot]: _gone, ...left } = old;
    const set: PictureSet = { ...left, was: { ...old.was } };
    giveBack(m, set.was!, use);
    const { pictures: _p, ...rest } = m.userData;
    const any = [set.map, set.normal, set.orm, set.rough, set.metal, set.emissive, set.ao].some(Boolean);
    m.userData = any ? { ...rest, pictures: set } : rest;
    done.push(o.name);
  }
  return done;
}

// Chamado antes de trocar a imagem por outra textura: cor, aspereza e metal voltam a ser os da peça.
export function dropPictures(o: THREE.Mesh) {
  const set = picturesOf(o);
  if (!set) return;
  // Sai a imagem e, com ela, o encaixe que era dela: textura do app é medida em metros.
  if (!set.place && !o.userData.uv) plainUV(o);
  const was = { ...set.was };
  for (const use of imageUses) giveBack(materialOf(o), was, use);
}

export function describeImages(o: THREE.Object3D): string | null {
  const set = picturesOf(o);
  if (!set) return null;
  const size = (u?: PictureUse) => {
    const p = getPicture(u?.id ?? "");
    if (!p) return null;
    const k = set.max ? Math.min(1, set.max / Math.max(p.width, p.height)) : 1;
    return `${Math.round(p.width * k)}x${Math.round(p.height * k)}`;
  };
  if (set.baked) return `detalhe passado de "${set.baked}" (imagens de ${size(set.normal ?? set.map ?? set.orm)})`;
  if (!set.place) return set.map && getPicture(set.map.id) ? `textura de imagem do arquivo importado (${size(set.map)})` : null;
  const list = imageUses.filter((u) => size(set[slotOf[u]])).map((u) => `${imageLabels[u]} ${size(set[slotOf[u]])}`);
  const p = set.place;
  const how = [p.fit === "repeat" ? `repete a cada ${p.size} m` : p.fit === "uv" ? "no encaixe aberto" : "inteira em cada lado"];
  if (p.scale !== 1) how.push(`escala ${p.scale}`);
  if (p.rotation) how.push(`giro ${p.rotation}°`);
  if (p.offset[0] || p.offset[1]) how.push(`deslocada ${p.offset.join(", ")}`);
  return `imagem em ${list.join(", ")} (${how.join(", ")})`;
}

const sides: UvRecipe = { method: "box", layout: "fit" };
const placed = new WeakMap<THREE.BufferGeometry, Map<string, THREE.BufferGeometry>>();

// Na cópia da cena que vai ser desenhada: o encaixe da imagem entra nas coordenadas da malha,
// assim a janela, a Godot e a Unity mostram a mesma coisa.
export function applyPlaces(out: THREE.Object3D, forExport: boolean) {
  out.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || Array.isArray(o.material)) return;
    const m = o.material as THREE.MeshStandardMaterial;
    const set = m.userData?.pictures as PictureSet | undefined;
    const recipe = o.userData.uv as UvRecipe | undefined;
    if (set?.place) {
      const p = set.place;
      const pic = getPicture((set.map ?? set.normal ?? set.rough ?? set.metal ?? set.emissive)?.id ?? "");
      const aspect = pic ? pic.width / pic.height : 1;
      const [c, s] = [Math.cos(THREE.MathUtils.degToRad(p.rotation)), Math.sin(THREE.MathUtils.degToRad(p.rotation))];
      const metres = p.fit === "repeat";
      const k = 1 / (Math.max(p.scale, 1e-4) * (metres ? Math.max(p.size ?? 1, 1e-4) : 1));
      // Malha aberta à mão guarda 0 a 1; a medida em metros sai da receita.
      const unit = metres && recipe ? (recipe.metres ?? 1) : 1;
      const mid = metres ? 0 : 0.5;
      const fix = (u: number, v: number): [number, number] => {
        const x = (u - mid) * unit, y = (v - mid) * unit;
        return [(x * c + y * s) * k + mid - p.offset[0], 1 - ((-x * s + y * c) * k * (metres ? aspect : 1) + mid - p.offset[1])];
      };
      o.geometry = moved(o.geometry, JSON.stringify([p, aspect, unit]), p.fit === "sides" ? sides : null, fix, metres && !recipe);
    } else if (recipe?.metres && m.userData?.texture && !set) {
      const w = recipe.metres;
      o.geometry = moved(o.geometry, `metros${w}`, null, (u, v) => [u * w, v * w]);
    }
    if (set && forExport && (set.place || set.was || set.baked)) {
      const { place: _p, was: _w, baked: _b, ...clean } = set;
      const next = m.clone();
      next.userData = { ...m.userData, pictures: clean };
      o.material = next;
    }
  });
}

function moved(src: THREE.BufferGeometry, key: string, recipe: UvRecipe | null, fix: (u: number, v: number) => [number, number], metres = false): THREE.BufferGeometry {
  const pos = src.getAttribute("position") as THREE.BufferAttribute;
  const id = `${key}|${pos.version}|${(src.getAttribute("uv") as THREE.BufferAttribute)?.version}`;
  let list = placed.get(src);
  if (!list) placed.set(src, (list = new Map()));
  const hit = list.get(id);
  if (hit) return hit;
  const geo = recipe ? unwrapGeometry(src, new THREE.Vector3(1, 1, 1), recipe).geometry : new THREE.BufferGeometry().copy(src);
  // Caixa ou esfera que passou pelo desfazer volta com o encaixe de fábrica do three, que não é em metros.
  if (metres) boxUV(geo);
  const uv = (geo.getAttribute("uv") as THREE.BufferAttribute).clone();
  for (let i = 0; i < uv.count; i++) uv.setXY(i, ...fix(uv.getX(i), uv.getY(i)));
  geo.setAttribute("uv", uv);
  if (list.size >= 3) list.delete(list.keys().next().value!);
  list.set(id, geo);
  return geo;
}
