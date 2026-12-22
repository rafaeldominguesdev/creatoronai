import { readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, resolve, sep } from "node:path";
import * as THREE from "three";
import { boxUV, MAX_TRIANGLES } from "./meshops.js";
import { addTarget, fourWeights, planRig, shapeTitles, type RigPlan } from "./importrig.js";
import { addPicture, type PictureSet, type PictureUse } from "./pictures.js";
import { animations, scene } from "./scene.js";
import { converted, importable } from "./formats.js";
import { shapeNames } from "./shapes.js";
import type { SkinRef } from "./skin.js";
import { metaOf, trackName } from "./tracks.js";

// Traz um modelo de fora (.glb, .gltf, .obj; .fbx, .stl, .ply e .dae chegam aqui já como .glb) como peças normais da cena.
// O arquivo é dado não confiável: nada é buscado na internet, nada é lido fora da pasta dele,
// e todo número que vira tamanho ou posição de leitura é conferido antes.

const MAX_BYTES = 200 * 1024 * 1024;
const MAX_NODES = 5000;

export interface ImportOptions {
  path: string;
  name?: string;
  position?: [number, number, number];
  size?: number;
  keepSize?: boolean;
  // Transforma .fbx, .stl, .ply e .dae em .glb.
  convert?(kind: string, bytes: Uint8Array): Promise<{ glb: Uint8Array; notes: string[] }>;
}

export interface ImportResult {
  name: string;
  pieces: number;
  triangles: number;
  bones: number;
  animations: string[];
  pictures: number;
  shapes: string[];
  // Tamanho do arquivo e, se mudou, quanto foi multiplicado.
  original: THREE.Vector3;
  factor: number;
  notes: string[];
}

const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`;

async function readChecked(path: string): Promise<Buffer> {
  let info;
  try {
    info = await stat(path);
  } catch {
    throw new Error(`Arquivo não encontrado: ${path}`);
  }
  if (!info.isFile()) throw new Error(`Não é um arquivo: ${path}`);
  if (info.size > MAX_BYTES) throw new Error(`O arquivo tem ${mb(info.size)}; o limite é ${mb(MAX_BYTES)}. Exporte uma versão mais leve no programa de origem.`);
  return readFile(path);
}

// Arquivo ao lado do modelo (imagem, .bin, .mtl). Só dentro da pasta dele, mesmo passando por atalho.
async function sibling(base: string, uri: string): Promise<Buffer> {
  let name = uri;
  try {
    name = decodeURIComponent(uri);
  } catch {
    // Nome com % solto: usa como veio.
  }
  name = name.replace(/\\/g, "/");
  if (/^[a-z][a-z0-9+.-]*:/i.test(name) || name.startsWith("//")) throw new Error(`o arquivo aponta pra um endereço (${uri.slice(0, 80)}) e o app não busca nada fora da pasta do modelo`);
  const root = await realpath(dirname(base));
  let full: string;
  try {
    full = await realpath(resolve(root, name));
  } catch {
    throw new Error(`falta o arquivo "${name.slice(0, 120)}", que deveria estar junto do modelo`);
  }
  if (isAbsolute(name) || !full.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Error(`"${name.slice(0, 120)}" fica fora da pasta do modelo e não foi lido`);
  return readChecked(full);
}

// Imagem ao lado do modelo. Em .fbx e .dae o caminho costuma ser do computador de quem fez: tenta também as pastas de costume.
async function picture(base: string, uri: string): Promise<Buffer> {
  const name = uri.split("/").pop()!;
  const folder = basename(base, extname(base));
  let first: unknown;
  for (const at of [uri, name, `textures/${name}`, `Textures/${name}`, `${encodeURIComponent(folder)}.fbm/${name}`]) {
    try {
      return await sibling(base, at);
    } catch (err) {
      first ??= err;
    }
  }
  throw first;
}

// Nomes livres pra tudo que entra: o arquivo pode repetir, deixar vazio ou usar letra que atrapalha.
function namer() {
  const used = new Set<string>();
  scene.traverse((o) => void used.add(o.name));
  const next = new Map<string, number>();
  return (raw: unknown, fallback: string, bone = false) => {
    let base = String(raw ?? "").replace(/[\u0000-\u001f\u007f"/\\<>]/g, "_").trim().slice(0, 60) || fallback;
    if (bone) base = base.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9_-]/g, "_");
    if (base === "*") base = fallback;
    let name = base;
    for (let i = next.get(base) ?? 1; used.has(name); i++) {
      name = bone ? `${base}_${i}` : `${base}.${String(i).padStart(3, "0")}`;
      next.set(base, i + 1);
    }
    used.add(name);
    return name;
  };
}

interface Loaded {
  root: THREE.Group;
  clips: THREE.AnimationClip[];
}

class Counter {
  triangles = 0;
  notes = new Set<string>();
  pictures = new Set<string>();
  add(n: number) {
    this.triangles += n;
    if (this.triangles > MAX_TRIANGLES) throw new Error(`O modelo passa de ${MAX_TRIANGLES.toLocaleString("pt-BR")} triângulos. Simplifique no programa de origem antes de trazer.`);
  }
}

export async function importModel(opts: ImportOptions): Promise<ImportResult> {
  if (!isAbsolute(opts.path)) throw new Error("Use o caminho completo do arquivo (começando com /)");
  const kind = extname(opts.path).toLowerCase();
  if (!importable.includes(kind.slice(1))) throw new Error(`Só dá pra trazer ${importable.map((k) => `.${k}`).join(", ").replace(/, (\.\w+)$/, " ou $1")} (este é "${kind || "sem extensão"}"). No Blender: Arquivo, Exportar, glTF 2.0.`);
  let bytes = await readChecked(opts.path);
  const count = new Counter();
  const foreign = converted.includes(kind.slice(1)) && opts.convert;
  if (foreign) {
    const out = await foreign(kind.slice(1), bytes);
    bytes = Buffer.from(out.glb.buffer, out.glb.byteOffset, out.glb.byteLength);
    for (const n of out.notes) count.notes.add(n);
  }
  const name = namer();
  const title = name(opts.name ?? basename(opts.path, extname(opts.path)), "modelo");
  const loaded = kind === ".obj" ? await readObj(opts.path, bytes, count, name) : await new Gltf(opts.path, count, name).read(bytes, kind === ".glb" || Boolean(foreign));
  const { root, clips } = loaded;
  root.name = title;

  let pieces = 0, bones = 0;
  const shapes = new Set<string>();
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) pieces++;
    if (o instanceof THREE.Bone) bones++;
    shapeNames(o).forEach((n) => shapes.add(n));
  });
  if (!pieces) throw new Error(["O arquivo não tem nenhuma malha pra trazer", ...count.notes].join(". "));

  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root, true);
  const original = box.getSize(new THREE.Vector3());
  const largest = Math.max(original.x, original.y, original.z);
  if (!Number.isFinite(largest) || largest <= 0) throw new Error("As medidas do modelo estão estragadas (tamanho zero ou infinito)");
  // Modelo em milímetros ou centímetros chega gigante; sem pedido nenhum, volta pra um tamanho que dá pra ver.
  const wild = largest > 100 || largest < 0.01;
  const target = opts.size ?? (wild && !opts.keepSize ? 1 : undefined);
  const factor = target ? target / largest : 1;
  root.scale.setScalar(factor);
  if (opts.position) {
    // A posição pedida é onde fica o meio da base, mesmo que o arquivo tenha o centro longe.
    const mid = box.getCenter(new THREE.Vector3()).setY(box.min.y).multiplyScalar(factor);
    root.position.set(...opts.position).sub(mid);
  }

  scene.add(root);
  const names: string[] = [];
  for (const clip of clips) {
    let n = clip.name;
    for (let i = 2; animations.has(n); i++) n = `${clip.name}_${i}`;
    clip.name = n;
    animations.set(n, clip);
    names.push(n);
  }
  return { name: title, pieces, triangles: count.triangles, bones, animations: names, pictures: count.pictures.size, shapes: [...shapes], original, factor, notes: [...count.notes] };
}

interface MeshData {
  position: Float32Array;
  normal?: Float32Array;
  uv?: Float32Array;
  index: ArrayLike<number>;
  // Recebe, pra cada ponto da peça pronta, o número dele no arquivo.
  points?: (src: ArrayLike<number>) => void;
}

// Só os pontos que as faces usam: no glTF várias peças costumam dividir uma lista grande.
function buildPiece(d: MeshData, mat: THREE.MeshStandardMaterial, name: string, count: Counter): THREE.Mesh | null {
  const total = d.position.length / 3;
  const map = new Map<number, number>();
  const index: number[] = [];
  for (let i = 0; i + 2 < d.index.length; i += 3) {
    const f = [d.index[i], d.index[i + 1], d.index[i + 2]];
    if (f.some((v) => v >= total)) throw new Error("O arquivo está estragado: uma face aponta pra um ponto que não existe");
    if (f[0] === f[1] || f[1] === f[2] || f[0] === f[2]) continue;
    for (const v of f) {
      let at = map.get(v);
      if (at === undefined) map.set(v, (at = map.size));
      index.push(at);
    }
  }
  if (!index.length) return null;
  count.add(index.length / 3);
  const pick = (src: Float32Array, n: number) => {
    const out = new Float32Array(map.size * n);
    for (const [from, to] of map) for (let c = 0; c < n; c++) out[to * n + c] = src[from * n + c];
    return out;
  };
  const position = pick(d.position, 3);
  if (position.some((v) => !Number.isFinite(v))) throw new Error("O arquivo está estragado: há pontos sem posição válida");
  let geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geo.setIndex(index);
  if (d.uv) geo.setAttribute("uv", new THREE.BufferAttribute(pick(d.uv, 2).map((v) => (Number.isFinite(v) ? v : 0)), 2));
  let flat = false;
  if (d.normal) {
    const normal = pick(d.normal, 3);
    for (let i = 0; i < normal.length; i += 3) {
      const l = Math.hypot(normal[i], normal[i + 1], normal[i + 2]);
      if (l > 0 && Number.isFinite(l)) for (let c = 0; c < 3; c++) normal[i + c] /= l;
      else normal.set([0, 1, 0], i);
    }
    geo.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
    flat = isFlat(geo);
  } else {
    // Sem normais, o glTF manda mostrar facetado.
    geo = geo.toNonIndexed();
    geo.computeVertexNormals();
    flat = true;
  }
  if (d.points) {
    const src = [...map.keys()];
    d.points(geo.index ? src : index.map((v) => src[v]));
  }
  if (!d.uv) boxUV(geo);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.userData = { shape: "mesh", base: "modelo de fora", flat };
  return mesh;
}

// Facetado se quase toda face tem a própria normal: assim continua facetado depois de editar.
function isFlat(geo: THREE.BufferGeometry): boolean {
  const [p, n, index] = [geo.getAttribute("position"), geo.getAttribute("normal"), geo.index!];
  const [a, b, c, m] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let flat = 0;
  const faces = index.count / 3;
  for (let f = 0; f < faces; f++) {
    const v = [0, 1, 2].map((k) => index.getX(f * 3 + k));
    a.fromBufferAttribute(p, v[0]);
    b.fromBufferAttribute(p, v[1]).sub(a);
    c.fromBufferAttribute(p, v[2]).sub(a);
    b.cross(c).normalize();
    if (v.every((i) => m.fromBufferAttribute(n, i).dot(b) > 0.9995)) flat++;
  }
  return flat / faces > 0.9;
}

// Leitura do glTF 2.0.

const SIZES: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const TYPES: Record<number, { bytes: number; get: (v: DataView, o: number) => number; max: number }> = {
  5120: { bytes: 1, get: (v, o) => v.getInt8(o), max: 127 },
  5121: { bytes: 1, get: (v, o) => v.getUint8(o), max: 255 },
  5122: { bytes: 2, get: (v, o) => v.getInt16(o, true), max: 32767 },
  5123: { bytes: 2, get: (v, o) => v.getUint16(o, true), max: 65535 },
  5125: { bytes: 4, get: (v, o) => v.getUint32(o, true), max: 4294967295 },
  5126: { bytes: 4, get: (v, o) => v.getFloat32(o, true), max: 1 },
};
const WRAP: Record<number, number> = { 33071: THREE.ClampToEdgeWrapping, 33648: THREE.MirroredRepeatWrapping, 10497: THREE.RepeatWrapping };
const PACKED = ["KHR_draco_mesh_compression", "EXT_meshopt_compression", "KHR_meshopt_compression"];
const KNOWN = ["KHR_mesh_quantization", "KHR_texture_transform", "KHR_materials_unlit", "KHR_materials_emissive_strength", "KHR_materials_pbrSpecularGlossiness", "EXT_texture_webp", "KHR_lights_punctual", "KHR_materials_variants", "KHR_materials_ior", "KHR_materials_specular", "KHR_materials_clearcoat", "KHR_materials_transmission", "KHR_materials_volume", "KHR_materials_sheen", "KHR_materials_iridescence", "KHR_materials_anisotropy", "KHR_materials_dispersion"];
const packedError = (ext: string) => `O arquivo usa uma compressão que o app não abre (${ext.includes("draco") ? "Draco" : ext.includes("meshopt") ? "Meshopt" : ext}). Exporte de novo no programa de origem com a compressão desligada.`;

type Any = any;

class Gltf {
  json: Any = {};
  bin: Uint8Array | null = null;
  buffers: (Uint8Array | null)[] = [];

  constructor(
    private path: string,
    private count: Counter,
    private name: ReturnType<typeof namer>,
  ) {}

  async read(bytes: Buffer, binary: boolean): Promise<Loaded> {
    this.parse(bytes, binary);
    const { json } = this;
    if (typeof json !== "object" || json === null || !json.asset) throw new Error("O arquivo não é um glTF válido (falta a identificação)");
    if (!String(json.asset.version ?? "").startsWith("2")) throw new Error(`Este glTF é da versão ${String(json.asset.version).slice(0, 10)}; o app abre a 2.0. Exporte de novo como glTF 2.0.`);
    for (const ext of json.extensionsRequired ?? []) {
      if (PACKED.includes(ext)) throw new Error(packedError(ext));
      if (ext === "KHR_texture_basisu") throw new Error("As imagens do arquivo estão no formato KTX2 (Basis), que o app não abre. Exporte de novo com imagens em PNG ou JPEG.");
      if (!KNOWN.includes(ext)) throw new Error(`O arquivo exige um recurso que o app não tem (${String(ext).slice(0, 60)}). Exporte de novo sem ele.`);
    }
    if ((json.nodes?.length ?? 0) > MAX_NODES) throw new Error(`O arquivo tem ${json.nodes.length} objetos; o limite é ${MAX_NODES}. Junte peças no programa de origem.`);
    for (const [i, b] of (json.buffers ?? []).entries()) this.buffers.push(await this.buffer(b, i));
    await this.readPictures();
    return this.build();
  }

  private parse(bytes: Buffer, binary: boolean) {
    let text: Buffer = bytes;
    if (binary) {
      if (bytes.length < 20 || bytes.toString("latin1", 0, 4) !== "glTF") throw new Error("O arquivo não é um .glb de verdade, ou está estragado");
      if (bytes.readUInt32LE(4) !== 2) throw new Error("Este .glb é de uma versão antiga; exporte de novo como glTF 2.0");
      if (bytes.readUInt32LE(8) > bytes.length) throw new Error("O arquivo está incompleto (parou de copiar no meio?)");
      let at = 12, found = false;
      while (at + 8 <= bytes.length) {
        const [size, type] = [bytes.readUInt32LE(at), bytes.readUInt32LE(at + 4)];
        if (at + 8 + size > bytes.length) throw new Error("O arquivo está incompleto (parou de copiar no meio?)");
        const part = bytes.subarray(at + 8, at + 8 + size);
        if (type === 0x4e4f534a && !found) [text, found] = [part, true];
        else if (type === 0x004e4942 && !this.bin) this.bin = part;
        at += 8 + size;
      }
      if (!found) throw new Error("O arquivo não é um .glb de verdade, ou está estragado");
    }
    try {
      this.json = JSON.parse(text.toString("utf8").replace(/^\ufeff/, ""));
    } catch {
      throw new Error("O arquivo está estragado: não dá pra ler a descrição do modelo");
    }
  }

  private async buffer(b: Any, i: number): Promise<Uint8Array | null> {
    if (b?.uri === undefined) return i === 0 ? this.bin : null;
    if (typeof b.uri !== "string") throw new Error("O arquivo está estragado: endereço de dados inválido");
    try {
      return dataUri(b.uri) ?? (await sibling(this.path, b.uri));
    } catch (err) {
      throw new Error(`Não deu pra abrir o modelo: ${(err as Error).message}`);
    }
  }

  private view(i: number): { data: DataView; stride: number } {
    const v = this.json.bufferViews?.[i];
    if (v?.extensions && Object.keys(v.extensions).some((e) => PACKED.includes(e)) && !this.buffers[v.buffer]) throw new Error(packedError("meshopt"));
    const buf = v && this.buffers[v.buffer];
    const [start, length] = [v?.byteOffset ?? 0, v?.byteLength];
    if (!buf || !Number.isInteger(start) || !Number.isInteger(length) || start < 0 || length < 0 || start + length > buf.byteLength) throw new Error("O arquivo está estragado: faltam dados do modelo");
    return { data: new DataView(buf.buffer, buf.byteOffset + start, length), stride: v.byteStride ?? 0 };
  }

  private accessor(i: number, size?: number): Float32Array | Uint32Array {
    const a = this.json.accessors?.[i];
    const type = TYPES[a?.componentType];
    const n = SIZES[a?.type];
    if (!type || !n || !Number.isInteger(a.count) || a.count < 0 || (size && n !== size)) throw new Error("O arquivo está estragado: lista de dados inválida");
    if (a.count * n > 60_000_000) throw new Error("O modelo é grande demais pra trazer. Simplifique no programa de origem.");
    const integer = a.type === "SCALAR" && a.componentType !== 5126 && !a.normalized;
    const scale = (v: number) => (a.normalized && a.componentType !== 5126 ? Math.max(-1, v / type.max) : v);
    const read = (view: number, offset: number, count: number, t: typeof type, comps: number, put: (k: number, v: number) => void) => {
      const { data, stride } = this.view(view);
      const step = stride || t.bytes * comps;
      if (!Number.isInteger(offset) || offset < 0 || (count > 0 && offset + step * (count - 1) + t.bytes * comps > data.byteLength)) throw new Error("O arquivo está estragado: faltam dados do modelo");
      for (let e = 0; e < count; e++) for (let c = 0; c < comps; c++) put(e * comps + c, t.get(data, offset + e * step + c * t.bytes));
    };
    // Confere antes de reservar memória: a contagem vem do arquivo.
    if (a.bufferView !== undefined && a.count > this.view(a.bufferView).data.byteLength) throw new Error("O arquivo está estragado: faltam dados do modelo");
    const out = integer ? new Uint32Array(a.count * n) : new Float32Array(a.count * n);
    if (a.bufferView !== undefined) read(a.bufferView, a.byteOffset ?? 0, a.count, type, n, (k, v) => (out[k] = scale(v)));
    if (a.sparse) {
      const s = a.sparse;
      const it = TYPES[s.indices?.componentType];
      if (!it || !Number.isInteger(s.count) || s.count < 0 || s.count > a.count) throw new Error("O arquivo está estragado: lista de dados inválida");
      const at = new Uint32Array(s.count);
      read(s.indices.bufferView, s.indices.byteOffset ?? 0, s.count, it, 1, (k, v) => (at[k] = v));
      read(s.values.bufferView, s.values.byteOffset ?? 0, s.count, type, n, (k, v) => {
        const to = at[Math.floor(k / n)];
        if (to < a.count) out[to * n + (k % n)] = scale(v);
      });
    }
    return out;
  }

  // Lê as imagens antes de montar: o resto é síncrono. Imagem com problema não impede o modelo de vir.
  private images: (string | undefined)[] = [];
  private async readPictures() {
    for (const [i, img] of (this.json.images ?? []).entries()) {
      try {
        let bytes: Uint8Array;
        if (img?.bufferView !== undefined) {
          const { data } = this.view(img.bufferView);
          bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        } else if (typeof img?.uri === "string") bytes = dataUri(img.uri) ?? (await sibling(this.path, img.uri));
        else throw new Error("sem dados");
        this.images[i] = addPicture(bytes);
      } catch (err) {
        this.count.notes.add(`Uma imagem não veio: ${(err as Error).message}`);
      }
    }
  }

  private picture(info: Any): PictureUse | undefined {
    if (!info || info.index === undefined) return undefined;
    const t = this.json.textures?.[info.index];
    const source = t?.extensions?.EXT_texture_webp?.source ?? t?.source;
    if (t && source === undefined && t.extensions?.KHR_texture_basisu) this.count.notes.add("Uma imagem não veio: está no formato KTX2, que o app não abre");
    const id = this.images[source];
    if (!id) return undefined;
    const s = this.json.samplers?.[t.sampler] ?? {};
    const x = info.extensions?.KHR_texture_transform ?? {};
    const pair = (v: Any, d: number): [number, number] => (Array.isArray(v) && v.length === 2 && v.every(Number.isFinite) ? [v[0], v[1]] : [d, d]);
    this.count.pictures.add(id);
    return { id, wrapS: WRAP[s.wrapS] ?? THREE.RepeatWrapping, wrapT: WRAP[s.wrapT] ?? THREE.RepeatWrapping, repeat: pair(x.scale, 1), offset: pair(x.offset, 0), rotation: Number.isFinite(x.rotation) ? x.rotation : 0 };
  }

  // Cada peça ganha o próprio material, pra dar pra colorir uma sem mudar as outras.
  private material(i: number | undefined): { mat: THREE.MeshStandardMaterial; channel: number } {
    const m = (i === undefined ? undefined : this.json.materials?.[i]) ?? {};
    const pbr = m.pbrMetallicRoughness ?? {};
    const old = m.extensions?.KHR_materials_pbrSpecularGlossiness;
    const num = (v: Any, d: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d);
    const color = (old?.diffuseFactor ?? pbr.baseColorFactor ?? [1, 1, 1, 1]) as number[];
    const mat = new THREE.MeshStandardMaterial({ metalness: old ? 0 : num(pbr.metallicFactor, 1), roughness: old ? 1 - num(old.glossinessFactor, 1) : num(pbr.roughnessFactor, 1) });
    mat.color.setRGB(num(color[0], 1), num(color[1], 1), num(color[2], 1), THREE.LinearSRGBColorSpace);
    if (m.extensions?.KHR_materials_unlit) [mat.metalness, mat.roughness] = [0, 1];
    if (typeof m.name === "string") mat.name = m.name.slice(0, 60);
    const glow = m.emissiveFactor;
    if (Array.isArray(glow)) mat.emissive.setRGB(num(glow[0], 0), num(glow[1], 0), num(glow[2], 0), THREE.LinearSRGBColorSpace);
    const strength = m.extensions?.KHR_materials_emissive_strength?.emissiveStrength;
    if (Number.isFinite(strength)) mat.emissiveIntensity = Math.min(1000, Math.max(0, strength));
    if (m.doubleSided) mat.side = THREE.DoubleSide;
    if (m.alphaMode === "BLEND") {
      mat.transparent = true;
      mat.opacity = num(color[3], 1);
    } else if (m.alphaMode === "MASK") mat.alphaTest = num(m.alphaCutoff, 0.5);

    const slots = { map: old?.diffuseTexture ?? pbr.baseColorTexture, normal: m.normalTexture, orm: old ? undefined : pbr.metallicRoughnessTexture, emissive: m.emissiveTexture, ao: m.occlusionTexture };
    const channelOf = (info: Any) => info?.extensions?.KHR_texture_transform?.texCoord ?? info?.texCoord ?? 0;
    // A peça tem um jeito só de encaixar imagem: vale o da cor; imagem que usa outro fica de fora.
    const channel = channelOf(slots.map ?? slots.normal ?? slots.orm ?? slots.emissive ?? slots.ao);
    const set: PictureSet = {};
    for (const [slot, info] of Object.entries(slots) as [keyof typeof slots, Any][]) {
      if (!info) continue;
      if (channelOf(info) !== channel) {
        this.count.notes.add(slot === "ao" ? "A sombra pintada (oclusão) de um material não veio, porque usa outro encaixe" : "Uma imagem usa um encaixe diferente da cor e não veio");
        continue;
      }
      const use = this.picture(info);
      if (use) set[slot] = use;
    }
    if (set.normal && Number.isFinite(m.normalTexture.scale)) set.normalScale = m.normalTexture.scale;
    if (set.map || set.normal || set.orm || set.emissive || set.ao) mat.userData.pictures = set;
    return { mat, channel };
  }

  private build(): Loaded {
    const { json } = this;
    const nodes: Any[] = [...(json.nodes ?? [])];
    const parent = new Array<number>(nodes.length).fill(-1);
    nodes.forEach((n, i) => {
      for (const c of n?.children ?? []) {
        if (!nodes[c] || parent[c] >= 0) throw new Error("O arquivo está estragado: a lista de objetos não fecha");
        parent[c] = i;
      }
    });
    const tops: number[] = json.scenes?.[json.scene ?? 0]?.nodes ?? nodes.map((_, i) => i).filter((i) => parent[i] < 0);
    // Pai antes de filho; nó que não aparece aqui está solto ou num círculo.
    const order: number[] = [];
    const seen = new Set<number>();
    const queue = [...tops];
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q];
      if (!nodes[i] || seen.has(i)) throw new Error("O arquivo está estragado: a lista de objetos não fecha");
      seen.add(i);
      order.push(i);
      queue.push(...(nodes[i].children ?? []));
    }

    const world = new Map<number, THREE.Matrix4>();
    const local = new Map<number, THREE.Object3D>();
    const vec = (v: Any, n: number) => Array.isArray(v) && v.length === n && v.every(Number.isFinite);
    for (const i of order) {
      const n = nodes[i];
      const o = new THREE.Object3D();
      if (vec(n.matrix, 16)) new THREE.Matrix4().fromArray(n.matrix).decompose(o.position, o.quaternion, o.scale);
      if (vec(n.translation, 3)) o.position.fromArray(n.translation);
      if (vec(n.rotation, 4)) o.quaternion.fromArray(n.rotation).normalize();
      if (vec(n.scale, 3)) o.scale.fromArray(n.scale);
      o.updateMatrix();
      local.set(i, o);
      const up = world.get(parent[i]);
      world.set(i, up ? new THREE.Matrix4().multiplyMatrices(up, o.matrix) : o.matrix.clone());
    }

    // Esqueleto: cada peça segue um osso inteiro, ou a pele dobra com os pesos do arquivo.
    const meshNodes = order.filter((i) => json.meshes?.[nodes[i].mesh]);
    const skinOf = (i: number) => (nodes[i].skin === undefined ? undefined : json.skins?.[nodes[i].skin]);
    const soft = new Set<number>();
    for (const i of meshNodes) if (skinOf(i) && !json.meshes[nodes[i].mesh].primitives?.every((p: Any) => this.rigid(p))) soft.add(nodes[i].skin);
    const moving = new Set<number>();
    const holds = new Set<number>();
    const hold = (i: number) => {
      for (let p = i; p >= 0; p = parent[p]) holds.add(p);
    };
    for (const i of meshNodes) {
      const skin = skinOf(i);
      if (!skin) hold(i);
      else
        for (const j of skin.joints ?? []) {
          if (!world.has(j)) continue;
          moving.add(j);
          hold(j);
        }
    }
    for (const a of json.animations ?? [])
      for (const c of a.channels ?? []) {
        const t = c.target?.node;
        if (["translation", "rotation", "scale"].includes(c.target?.path) && world.has(t) && holds.has(t)) moving.add(t);
      }
    // Entre dois ossos não pode sobrar grupo: o esqueleto é uma corrente só.
    const fill = () => {
      for (const i of [...moving]) {
        const path: number[] = [];
        for (let p = parent[i]; p >= 0; p = parent[p]) {
          path.push(p);
          if (moving.has(p)) path.forEach((k) => moving.add(k));
        }
      }
    };
    fill();
    // Pele presa em ossos soltos entre si: eles ganham um osso em comum.
    for (const s of soft) {
      const lines = (json.skins[s].joints ?? []).filter((j: number) => world.has(j)).map((j: number) => {
        const line: number[] = [];
        for (let p = j; p >= 0; p = parent[p]) line.unshift(p);
        return line;
      }) as number[][];
      const top = (line: number[]) => line.findIndex((k) => moving.has(k));
      if (new Set(lines.map((l) => l[top(l)])).size < 2) continue;
      let deep = 0;
      while (lines.every((l) => l[deep] !== undefined && l[deep] === lines[0][deep])) deep++;
      if (deep) moving.add(lines[0][deep - 1]);
      else {
        const extra = nodes.push({ name: "esqueleto" }) - 1;
        parent[extra] = -1;
        local.set(extra, new THREE.Object3D());
        world.set(extra, new THREE.Matrix4());
        order.unshift(extra);
        moving.add(extra);
        for (const l of lines) parent[l[0]] = extra;
      }
      fill();
    }
    const plan = planRig({
      order,
      parent,
      local,
      world,
      moving,
      skins: meshNodes.flatMap((i) => (soft.has(nodes[i].skin) ? [{ joints: json.skins[nodes[i].skin].joints ?? [], inverse: this.binds(json.skins[nodes[i].skin]), mesh: i }] : [])),
    });

    const root = new THREE.Group();
    const objects = new Map<number, THREE.Object3D>();
    for (const i of order) {
      const o = moving.has(i) ? new THREE.Bone() : new THREE.Group();
      const src = plan.bones.get(i) ?? local.get(i)!;
      o.position.copy(src.position);
      o.quaternion.copy(src.quaternion);
      o.scale.copy(src.scale);
      // O osso de cima perdeu a escala: quem está pendurado nele leva a diferença.
      const grow = plan.bones.has(i) ? undefined : plan.grow.get(parent[i]);
      if (grow) [o.position, o.scale].forEach((v) => v.multiplyScalar(grow));
      objects.set(i, o);
      ((plan.tops.has(i) ? undefined : objects.get(parent[i])) ?? root).add(o);
    }
    for (const i of order) if (moving.has(i)) objects.get(i)!.name = this.name(nodes[i].name, `osso_${i}`, true);

    for (const i of meshNodes) this.pieces(i, nodes[i], objects, plan, moving, soft, parent, root);

    // Grupo vazio (câmera, luz, osso de esqueleto que não veio) só enche a lista.
    for (const i of [...order].reverse()) {
      const o = objects.get(i)!;
      if (o.type === "Group" && !o.children.length) {
        o.removeFromParent();
        continue;
      }
      // Grupo com uma peça só, sem nada além dela, vira a própria peça.
      const only = o.children[0];
      if (o.type === "Group" && o.children.length === 1 && only instanceof THREE.Mesh && !only.children.length && only.userData.local) {
        only.position.copy(o.position);
        only.quaternion.copy(o.quaternion);
        only.scale.copy(o.scale);
        o.parent!.add(only);
        o.removeFromParent();
      } else if (!o.name) o.name = this.name(nodes[i].name, "grupo");
    }
    root.traverse((o) => void delete o.userData.local);
    return { root, clips: this.clips(moving, objects, plan) };
  }

  private binds(skin: Any): THREE.Matrix4[] {
    const inverse = skin.inverseBindMatrices === undefined ? null : this.accessor(skin.inverseBindMatrices, 16);
    return (skin.joints ?? []).map((_: number, k: number) => (inverse && inverse.length >= k * 16 + 16 ? new THREE.Matrix4().fromArray(inverse, k * 16) : new THREE.Matrix4()));
  }

  // Toda face presa inteira num osso só?
  private rigid(p: Any): boolean {
    if (p.attributes?.JOINTS_0 === undefined || p.attributes?.WEIGHTS_0 === undefined) return true;
    if (p.attributes.JOINTS_1 !== undefined) return false;
    const [joints, weights] = [this.accessor(p.attributes.JOINTS_0, 4), this.accessor(p.attributes.WEIGHTS_0, 4)];
    const owner = this.owners(joints, weights);
    if (!owner) return false;
    const index = this.faces(p, owner.length);
    for (let i = 0; i + 2 < index.length; i += 3) if (owner[index[i]] !== owner[index[i + 1]] || owner[index[i]] !== owner[index[i + 2]]) return false;
    return true;
  }

  private owners(joints: ArrayLike<number>, weights: ArrayLike<number>): Uint32Array | null {
    const out = new Uint32Array(Math.min(joints.length, weights.length) / 4);
    for (let v = 0; v < out.length; v++) {
      let best = 0, sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += weights[v * 4 + k];
        if (weights[v * 4 + k] > weights[v * 4 + best]) best = k;
      }
      if (weights[v * 4 + best] < sum * 0.99) return null;
      out[v] = joints[v * 4 + best];
    }
    return out;
  }

  private faces(p: Any, vertices: number): ArrayLike<number> {
    const raw = p.indices === undefined ? Uint32Array.from({ length: vertices }, (_, i) => i) : this.accessor(p.indices, 1);
    const mode = p.mode ?? 4;
    if (mode === 4) return raw;
    const out: number[] = [];
    if (mode === 5) for (let i = 0; i + 2 < raw.length; i++) out.push(raw[i], raw[i + 1 + (i % 2)], raw[i + 2 - (i % 2)]);
    else if (mode === 6) for (let i = 1; i + 1 < raw.length; i++) out.push(raw[0], raw[i], raw[i + 1]);
    else this.count.notes.add("Pontos e linhas soltas não vieram, só superfícies");
    return out;
  }

  private pieces(i: number, node: Any, objects: Map<number, THREE.Object3D>, plan: RigPlan, moving: Set<number>, soft: Set<number>, parent: number[], root: THREE.Group) {
    const world = plan.rest;
    const mesh = this.json.meshes[node.mesh];
    const label = node.name || mesh.name;
    const skin = node.skin === undefined ? undefined : this.json.skins?.[node.skin];
    const prims: Any[] = mesh.primitives ?? [];
    const shapes = shapeTitles(mesh, Math.min(256, Math.max(0, ...prims.map((p) => p.targets?.length ?? 0))));
    const start: Any[] = node.weights ?? mesh.weights ?? [];
    for (const p of prims) {
      if (p.attributes?.POSITION === undefined) continue;
      const draco = Object.keys(p.extensions ?? {}).find((e) => PACKED.includes(e));
      if (draco && this.json.accessors?.[p.attributes.POSITION]?.bufferView === undefined) throw new Error(packedError(draco));
      const { mat, channel } = this.material(p.material);
      const position = this.accessor(p.attributes.POSITION, 3) as Float32Array;
      const n = position.length / 3;
      const same = (a: Float32Array | Uint32Array, size: number) => {
        if (a.length !== n * size) throw new Error("O arquivo está estragado: listas de tamanhos diferentes");
        return a as Float32Array;
      };
      const normal = p.attributes.NORMAL === undefined ? undefined : same(this.accessor(p.attributes.NORMAL, 3), 3);
      const uvAt = p.attributes[`TEXCOORD_${channel}`];
      const uv = uvAt === undefined ? undefined : same(this.accessor(uvAt, 2), 2);
      if (!uv) delete mat.userData.pictures;
      const index = this.faces(p, n);
      if (p.attributes.COLOR_0 !== undefined) this.vertexColor(same(this.accessor(p.attributes.COLOR_0), SIZES[this.json.accessors[p.attributes.COLOR_0].type]), n, mat);
      const set = mat.userData.pictures as PictureSet | undefined;
      if (set?.normal && uv && normal && p.attributes.TANGENT !== undefined && greenDown({ position, normal, uv, index }, same(this.accessor(p.attributes.TANGENT, 4), 4))) set.greenDown = true;
      const targets = (p.targets ?? []).slice(0, shapes.length).map((t: Any) => (t?.POSITION === undefined ? null : same(this.accessor(t.POSITION, 3), 3))) as (Float32Array | null)[];
      const title = () => this.name(targets.length ? String(label ?? "").replace(/[[\]:]/g, "_") : label, "peca");
      let src: ArrayLike<number> = [];
      const points = (list: ArrayLike<number>) => void (src = list);
      const shaped = (piece: THREE.Mesh, moves: (Float32Array | null)[]) => {
        if (moves.map((m, k) => m && addTarget(piece, shapes[k], m, src, start[k])).some(Boolean)) this.shaped.set(i, [...(this.shaped.get(i) ?? []), piece]);
      };

      if (!skin) {
        const piece = buildPiece({ position, normal, uv, index, points }, mat, "", this.count);
        if (!piece) continue;
        piece.name = title();
        shaped(piece, targets);
        const grow = plan.grow.get(i);
        if (grow) piece.scale.setScalar(grow);
        piece.userData.local = true;
        objects.get(i)!.add(piece);
        // Peça dentro de osso se mexe com ele.
        for (let q = i; q >= 0; q = parent[q]) {
          if (!moving.has(q)) continue;
          piece.userData.bone = objects.get(q)!.name;
          break;
        }
        continue;
      }
      // Malha com pele: os pontos vão pra pose de repouso, no espaço do modelo inteiro.
      const joints: number[] = skin.joints ?? [];
      const pose = this.binds(skin).map((m, k) => m.premultiply(world.get(joints[k]) ?? new THREE.Matrix4()));
      const hasWeights = p.attributes.JOINTS_0 !== undefined && p.attributes.WEIGHTS_0 !== undefined;
      const jointOf = hasWeights ? same(this.accessor(p.attributes.JOINTS_0, 4), 4) : null;
      const weightOf = hasWeights ? same(this.accessor(p.attributes.WEIGHTS_0, 4), 4) : null;
      const sets = jointOf && weightOf ? [{ joints: jointOf, weights: weightOf }] : [];
      if (sets.length && p.attributes.JOINTS_1 !== undefined && p.attributes.WEIGHTS_1 !== undefined) sets.push({ joints: same(this.accessor(p.attributes.JOINTS_1, 4), 4), weights: same(this.accessor(p.attributes.WEIGHTS_1, 4), 4) });
      const moved = targets.map((t) => t && new Float32Array(t.length));
      const line = new THREE.Vector3();
      const [pos, nor] = [new Float32Array(position.length), normal && new Float32Array(position.length)];
      const [v, d, m, sum] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Matrix3(), new THREE.Vector3()];
      const linear = pose.map((q) => new THREE.Matrix3().setFromMatrix4(q));
      const turn = pose.map((q) => m.clone().getNormalMatrix(q));
      for (let k = 0; k < n; k++) {
        sum.set(0, 0, 0);
        d.set(0, 0, 0);
        let total = 0;
        for (let w = 0; w < sets.length * 4; w++) {
          const s = sets[w >> 2];
          const j = s.joints[k * 4 + (w & 3)];
          const [weight, q] = [s.weights[k * 4 + (w & 3)], pose[j]];
          if (!(weight > 0) || !q) continue;
          total += weight;
          sum.addScaledVector(v.fromArray(position, k * 3).applyMatrix4(q), weight);
          if (normal) d.addScaledVector(v.fromArray(normal, k * 3).applyMatrix3(turn[j]), weight);
          moved.forEach((m, c) => {
            if (!m) return;
            line.fromArray(targets[c]!, k * 3);
            if (line.lengthSq()) line.applyMatrix3(linear[j]).multiplyScalar(weight).add(v.fromArray(m, k * 3)).toArray(m, k * 3);
          });
        }
        if (total > 0) for (const m of moved) if (m) for (let c = 0; c < 3; c++) m[k * 3 + c] /= total;
        if (total > 0) sum.divideScalar(total).toArray(pos, k * 3);
        else sum.fromArray(position, k * 3).applyMatrix4(world.get(i)!).toArray(pos, k * 3);
        if (nor) (total > 0 ? d : d.fromArray(normal!, k * 3)).toArray(nor, k * 3);
      }
      let owner = sets.length === 1 && jointOf && weightOf ? this.owners(jointOf, weightOf) : null;
      const bends = soft.has(node.skin);
      // Em personagem de pele, só vira peça de osso a que segue um osso só (olho, dente); o resto fica com os pesos.
      if (bends && owner && Array.from(index).some((v) => owner![v] !== owner![index[0]])) owner = null;
      const parts = new Map<number, number[]>();
      if (owner)
        for (let f = 0; f + 2 < index.length; f += 3) {
          const j = joints[owner[index[f]]] ?? -1;
          const list = parts.get(j);
          if (list) list.push(index[f], index[f + 1], index[f + 2]);
          else parts.set(j, [index[f], index[f + 1], index[f + 2]]);
        }
      else parts.set(-1, Array.from(index));
      for (const [j, list] of parts) {
        const piece = buildPiece({ position: pos, normal: nor, uv, index: list, points }, parts.size > 1 ? mat.clone() : mat, "", this.count);
        if (!piece) continue;
        const bone = objects.get(j);
        // Peça de um esqueleto ganha o nome do osso, que diz mais que o da malha inteira.
        piece.name = bone?.name && moving.has(j) ? this.name(`${label || "peca"}_${bone.name}`, "peca") : title();
        if (bone?.name && moving.has(j)) piece.userData.bone = bone.name;
        else if (bends && sets.length) {
          const names = joints.map((k) => (moving.has(k) ? objects.get(k)!.name : ""));
          const w = fourWeights(sets, src, (k) => Boolean(names[k]));
          piece.geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(w.index, 4));
          piece.geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(w.weight, 4));
          let top = objects.get(joints.find((k) => moving.has(k))!)!;
          while (top.parent instanceof THREE.Bone) top = top.parent;
          piece.userData.skin = { root: top.name, soft: 0.5, bones: names } satisfies SkinRef;
        }
        center(piece);
        shaped(piece, moved);
        root.add(piece);
      }
    }
  }
  private shaped = new Map<number, THREE.Mesh[]>();

  // Cor pintada nos pontos não existe na cena. Se for uma cor só, vira a cor do material.
  private vertexColor(c: Float32Array, n: number, mat: THREE.MeshStandardMaterial) {
    const size = c.length / n;
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) if (Math.abs(c[i * size + k] - c[k]) > 0.02) return void this.count.notes.add("As cores pintadas nos pontos da malha não vieram");
    if (n) mat.color.multiply(new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace));
  }

  private clips(moving: Set<number>, objects: Map<number, THREE.Object3D>, plan: RigPlan): THREE.AnimationClip[] {
    const out: THREE.AnimationClip[] = [];
    const taken = new Set<string>();
    const still = (node: number, props: Set<string>, end: number) => {
      const was = plan.posed.get(node)!;
      return (["position", "quaternion"] as const).filter((p) => !props.has(p)).map((p) => (p === "position" ? new THREE.VectorKeyframeTrack(trackName(objects.get(node)!.name, p), [0, end], [...was[p].toArray(), ...was[p].toArray()]) : new THREE.QuaternionKeyframeTrack(trackName(objects.get(node)!.name, p), [0, end], [...was[p].toArray(), ...was[p].toArray()])));
    };
    for (const a of this.json.animations ?? []) {
      const tracks: THREE.KeyframeTrack[] = [];
      const has = new Map<number, Set<string>>();
      for (const c of a.channels ?? []) {
        const s = a.samplers?.[c.sampler];
        const node = c.target?.node;
        const prop = { translation: "position", rotation: "quaternion", scale: "scale", weights: "weights" }[c.target?.path as string];
        const pieces = prop === "weights" ? this.shaped.get(node) : undefined;
        if (!s || !prop || (prop === "weights" ? !pieces : !moving.has(node))) continue;
        const times = this.accessor(s.input, 1) as Float32Array;
        const names = pieces ? shapeTitles(this.json.meshes[this.json.nodes[node].mesh], 256) : [];
        let values = this.accessor(s.output, prop === "weights" ? 1 : prop === "quaternion" ? 4 : 3) as Float32Array;
        const cubic = s.interpolation === "CUBICSPLINE";
        const size = prop === "quaternion" ? 4 : prop === "weights" ? Math.floor(values.length / Math.max(1, times.length) / (cubic ? 3 : 1)) : 3;
        if (cubic) {
          // Curva com tangentes: ficam os quadros, ligados em linha reta.
          const flat = new Float32Array(times.length * size);
          for (let k = 0; k < times.length; k++) flat.set(values.subarray((k * 3 + 1) * size, (k * 3 + 2) * size), k * size);
          values = flat;
        }
        if (!times.length || !size || values.length < times.length * size || [...times].some((t, k) => !Number.isFinite(t) || t < 0 || (k > 0 && t <= times[k - 1])) || values.some((v) => !Number.isFinite(v))) {
          this.count.notes.add("Uma parte da animação estava estragada e não veio");
          continue;
        }
        const add = (track: THREE.KeyframeTrack) => {
          if (s.interpolation === "STEP") track.setInterpolation(THREE.InterpolateDiscrete);
          tracks.push(track);
        };
        if (pieces) {
          for (let k = 0; k < Math.min(size, names.length); k++) {
            const own = Array.from(times, (_, t) => values[t * size + k]);
            if (own.every((v) => Math.abs(v) < 1e-5)) continue;
            for (const piece of pieces) if (shapeNames(piece).includes(names[k])) add(new THREE.NumberKeyframeTrack(trackName(piece.name, "morphTargetInfluences", names[k]), Array.from(times), own));
          }
          continue;
        }
        const list = Array.from(values.subarray(0, times.length * size));
        const turned = plan.turned.get(node);
        if (turned) {
          for (let k = 0; k < list.length; k += size) {
            if (prop === "quaternion") turned.quaternion(new THREE.Quaternion().fromArray(list, k)).toArray(list, k);
            else turned[prop as "position" | "scale"](new THREE.Vector3().fromArray(list, k)).toArray(list, k);
          }
          if (prop === "scale" && list.every((v) => Math.abs(v - 1) < 1e-3)) continue;
        }
        has.set(node, (has.get(node) ?? new Set()).add(prop));
        const Track = prop === "quaternion" ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack;
        add(new Track(`${objects.get(node)!.name}.${prop}`, Array.from(times), list));
      }
      if (!tracks.length) continue;
      const end = Math.max(...tracks.map((t) => t.times[t.times.length - 1]));
      // Osso sem trilha fica na pose do arquivo, que pode ser outra que a de repouso.
      if (has.size) for (const node of plan.posed.keys()) tracks.push(...still(node, has.get(node) ?? new Set(), end));
      const raw = String(a.name ?? "").replace(/[\u0000-\u001f"/\\<>]/g, "_").trim().slice(0, 60) || "animacao";
      const base = raw.replace(/-loop$/i, "") || raw;
      let name = base;
      for (let k = 2; taken.has(name); k++) name = `${base}_${k}`;
      taken.add(name);
      const clip = new THREE.AnimationClip(name, -1, tracks);
      if (base !== raw) metaOf(clip).loop = true;
      out.push(clip);
    }
    if (plan.posed.size && !out.length) {
      out.push(new THREE.AnimationClip("pose_original", 1, [...plan.posed.keys()].flatMap((node) => still(node, new Set(), 1))));
      this.count.notes.add('O personagem veio na pose em que a pele foi presa aos ossos; a pose do arquivo está na animação "pose_original"');
    }
    return out;
  }
}

function dataUri(uri: string): Uint8Array | null {
  const m = /^data:([^,]*),/i.exec(uri.slice(0, 200));
  if (!m) return null;
  const body = uri.slice(m[0].length);
  return /;base64$/i.test(m[1]) ? Buffer.from(body, "base64") : Buffer.from(decodeURIComponent(body), "latin1");
}

// Em que sentido o verde do relevo aponta. No glTF comum é pra cima da imagem; o que este app exporta é pra baixo,
// e as tangentes gravadas no arquivo contam qual dos dois é.
function greenDown(d: Required<Omit<MeshData, "points">>, tangent: Float32Array): boolean {
  let vote = 0;
  const [n, t, b] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const step = Math.max(3, Math.floor(d.index.length / 3 / 200) * 3);
  for (let f = 0; f + 2 < d.index.length; f += step) {
    const [i, j, k] = [d.index[f], d.index[f + 1], d.index[f + 2]];
    const [du1, dv1, du2, dv2] = [d.uv[j * 2] - d.uv[i * 2], d.uv[j * 2 + 1] - d.uv[i * 2 + 1], d.uv[k * 2] - d.uv[i * 2], d.uv[k * 2 + 1] - d.uv[i * 2 + 1]];
    const det = du1 * dv2 - du2 * dv1;
    if (!det || !Number.isFinite(det)) continue;
    const e = (c: number) => ((d.position[k * 3 + c] - d.position[i * 3 + c]) * du1 - (d.position[j * 3 + c] - d.position[i * 3 + c]) * du2) / det;
    n.fromArray(d.normal, i * 3);
    b.crossVectors(n, t.fromArray(tangent, i * 4)).multiplyScalar(tangent[i * 4 + 3]);
    vote += Math.sign(b.x * e(0) + b.y * e(1) + b.z * e(2));
  }
  return vote > 0;
}

// Põe o eixo da peça no meio dela, sem tirar do lugar: girar e aumentar ficam naturais.
function center(piece: THREE.Mesh) {
  piece.geometry.computeBoundingBox();
  const mid = piece.geometry.boundingBox!.getCenter(new THREE.Vector3());
  piece.geometry.translate(-mid.x, -mid.y, -mid.z);
  piece.position.copy(mid);
}

// Leitura do OBJ e do arquivo de materiais dele (.mtl).

async function readObj(path: string, bytes: Buffer, count: Counter, name: ReturnType<typeof namer>): Promise<Loaded> {
  const [v, vt, vn]: number[][] = [[], [], []];
  const parts = new Map<string, { label: string; material: string; faces: number[][] }>();
  const mats = new Map<string, () => THREE.MeshStandardMaterial>();
  let [label, material] = ["", ""];
  let faces = 0;
  for (const raw of bytes.toString("utf8").replace(/\\\r?\n/g, " ").split(/\r?\n/)) {
    const [key, ...rest] = raw.trim().split(/\s+/);
    if (key === "v") v.push(+rest[0], +rest[1], +rest[2]);
    else if (key === "vt") vt.push(+rest[0], 1 - +(rest[1] ?? 0));
    else if (key === "vn") vn.push(+rest[0], +rest[1], +rest[2]);
    else if (key === "o" || key === "g") label = rest.join(" ");
    else if (key === "usemtl") material = rest.join(" ");
    else if (key === "mtllib") {
      try {
        await readMtl(path, (await sibling(path, rest.join(" "))).toString("utf8"), mats, count);
      } catch (err) {
        count.notes.add(`Os materiais não vieram: ${(err as Error).message}`);
      }
    } else if (key === "f") {
      const corners = rest.map((c) => c.split("/").map((s, k) => {
        const n = parseInt(s, 10);
        return Number.isNaN(n) ? -1 : n < 0 ? [v.length / 3, vt.length / 2, vn.length / 3][k] + n : n - 1;
      }));
      faces += Math.max(0, corners.length - 2);
      if (faces > MAX_TRIANGLES) count.add(faces);
      const id = JSON.stringify([label, material]);
      let part = parts.get(id);
      if (!part) parts.set(id, (part = { label, material, faces: [] }));
      for (let i = 1; i + 1 < corners.length; i++) part.faces.push(corners[0], corners[i], corners[i + 1]);
    }
  }
  const root = new THREE.Group();
  for (const { label: l, material: m, faces: list } of parts.values()) {
    const ids = new Map<string, number>();
    const [position, uv, normal, index]: number[][] = [[], [], [], []];
    const has = (k: number, src: number[], size: number) => list.every((c) => c[k] >= 0 && c[k] < src.length / size);
    const [hasUv, hasNormal] = [has(1, vt, 2), has(2, vn, 3)];
    for (const c of list) {
      const id = c.join();
      let at = ids.get(id);
      if (at === undefined) {
        ids.set(id, (at = position.length / 3));
        if (!(c[0] >= 0 && c[0] < v.length / 3)) throw new Error("O arquivo está estragado: uma face aponta pra um ponto que não existe");
        position.push(v[c[0] * 3], v[c[0] * 3 + 1], v[c[0] * 3 + 2]);
        if (hasUv) uv.push(vt[c[1] * 2], vt[c[1] * 2 + 1]);
        if (hasNormal) normal.push(vn[c[2] * 3], vn[c[2] * 3 + 1], vn[c[2] * 3 + 2]);
      }
      index.push(at);
    }
    const mat = mats.get(m)?.() ?? new THREE.MeshStandardMaterial({ color: "#b8b8b8", roughness: 0.8, metalness: 0 });
    if (!hasUv) delete mat.userData.pictures;
    const piece = buildPiece({ position: Float32Array.from(position), uv: hasUv ? Float32Array.from(uv) : undefined, normal: hasNormal ? Float32Array.from(normal) : undefined, index }, mat, "", count);
    if (!piece) continue;
    piece.name = name(l || m, "peca");
    center(piece);
    root.add(piece);
  }
  return { root, clips: [] };
}

async function readMtl(path: string, text: string, mats: Map<string, () => THREE.MeshStandardMaterial>, count: Counter) {
  const list: { name: string; color: THREE.Color; glow: THREE.Color; opacity: number; rough?: number; metal?: number; map?: string; relief?: string }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const [key, ...rest] = raw.trim().split(/\s+/);
    const now = list[list.length - 1];
    const rgb = () => new THREE.Color().setRGB(+rest[0] || 0, +rest[1] || 0, +rest[2] || 0, THREE.SRGBColorSpace);
    if (key === "newmtl") list.push({ name: rest.join(" "), color: new THREE.Color("#b8b8b8"), glow: new THREE.Color(0), opacity: 1 });
    else if (!now) continue;
    else if (key === "Kd") now.color = rgb();
    else if (key === "Ke") now.glow = rgb();
    else if (key === "d") now.opacity = Math.min(1, Math.max(0, Number.isFinite(+rest[0]) ? +rest[0] : 1));
    else if (key === "Pr" || key === "Pm") now[key === "Pr" ? "rough" : "metal"] = Math.min(1, Math.max(0, +rest[0] || 0));
    else if (key === "map_Kd" || key === "norm") now[key === "norm" ? "relief" : "map"] = raw.trim().slice(key.length).trim().replace(/^(-\w+\s+(\S+\s+)??)+/, "");
  }
  for (const m of list) {
    const pic = async (file?: string) => {
      if (!file) return undefined;
      try {
        const id = addPicture(await sibling(path, file));
        count.pictures.add(id);
        return id;
      } catch (err) {
        return void count.notes.add(`Uma imagem não veio: ${(err as Error).message}`);
      }
    };
    const [id, relief] = [await pic(m.map), await pic(m.relief)];
    mats.set(m.name, () => {
      const mat = new THREE.MeshStandardMaterial({ color: m.color, roughness: m.rough ?? 0.8, metalness: m.metal ?? 0, opacity: m.opacity, transparent: m.opacity < 1 });
      mat.emissive.copy(m.glow);
      const use = (from: string) => ({ id: from, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, repeat: [1, 1] as [number, number], offset: [0, 0] as [number, number], rotation: 0 });
      if (id || relief) mat.userData.pictures = { ...(id && { map: use(id) }), ...(relief && { normal: use(relief) }) } satisfies PictureSet;
      return mat;
    });
  }
}
