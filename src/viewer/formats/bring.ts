import * as THREE from "three";
import { ColladaLoader } from "three/examples/jsm/loaders/ColladaLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { dedupe, splitGlb } from "./model.js";

// Lê .fbx, .stl, .ply e .dae e devolve um .glb, que segue pelo importador de sempre (com as mesmas conferências).
// As imagens não passam por aqui: as de dentro do arquivo vão com os bytes originais, e as de fora vão só pelo nome,
// porque quem lê arquivo do computador é o importador, e só na pasta do modelo.

interface Source {
  file?: string;
  blob?: Blob;
}

const MANY_COLORS = 24;

export async function bring(kind: string, bytes: Uint8Array<ArrayBuffer>): Promise<{ glb: Uint8Array; notes: string[] }> {
  const notes: string[] = [];
  const sources = new Map<THREE.Texture, Source>();
  // O leitor do .fbx entrega as imagens de dentro por endereços temporários: guarda os bytes de cada um.
  const blobs = new Map<string, Blob>();
  const makeUrl = URL.createObjectURL;
  URL.createObjectURL = (b: Blob | MediaSource) => {
    const url = `blob:modelo/${blobs.size}`;
    blobs.set(url, b as Blob);
    return url;
  };
  const load = THREE.TextureLoader.prototype.load;
  THREE.TextureLoader.prototype.load = function (url: string) {
    const t = new THREE.Texture<HTMLImageElement>();
    const data = /^data:([^;,]*);base64,/.exec(url.slice(0, 100));
    if (blobs.has(url)) sources.set(t, { blob: blobs.get(url) });
    else if (data) sources.set(t, { blob: new Blob([Uint8Array.from(atob(url.slice(data[0].length)), (c) => c.charCodeAt(0))], { type: data[1] }) });
    else sources.set(t, { file: url });
    return t;
  };

  let root: THREE.Object3D;
  try {
    root = read(kind, bytes, notes);
  } catch (err) {
    if (err instanceof Friendly) throw err;
    const why = err instanceof Error ? err.message : String(err);
    const old = /version not supported, FileVersion: (\d+)/.exec(why);
    if (old) throw new Error(`Este .fbx é de uma versão antiga demais (${old[1]}). Exporte de novo como FBX 2014 ou mais novo, ou como .glb`);
    throw new Error(`O arquivo está estragado ou não é um .${kind} de verdade (${why.slice(0, 160)})`);
  } finally {
    URL.createObjectURL = makeUrl;
    THREE.TextureLoader.prototype.load = load;
  }

  // Câmera e luz de fora não entram na cena.
  const extra: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Light || o instanceof THREE.Camera) extra.push(o);
    if (o instanceof THREE.Line || o instanceof THREE.Points) {
      extra.push(o);
      notes.push("Pontos e linhas soltas não vieram, só superfícies");
    }
  });
  for (const o of extra) if (!o.children.length) o.removeFromParent();

  // No .fbx a cor é linear e o metal vem em ReflectionFactor; sem ela, o leitor devolve 1, que não quer dizer nada.
  const fbx = kind === "fbx" ? { metal: new TextDecoder("latin1").decode(bytes).includes("ReflectionFactor") } : null;
  const slots = tidy(root, sources, notes, fbx);
  const wrap = new THREE.Scene();
  wrap.add(root);
  wrap.updateMatrixWorld(true);
  const glb = (await new GLTFExporter().parseAsync(wrap, { binary: true, animations: root.animations ?? [], onlyVisible: false })) as ArrayBuffer;
  return { glb: await patch(glb, slots), notes: [...new Set(notes)] };
}

class Friendly extends Error {}

export function read(kind: string, bytes: Uint8Array<ArrayBuffer>, notes: string[]): THREE.Object3D {
  const buffer = bytes.buffer.byteLength === bytes.byteLength ? bytes.buffer : bytes.slice().buffer;
  if (kind === "fbx") {
    const root = new FBXLoader().parse(buffer, "");
    // O arquivo diz quantos centímetros vale uma unidade.
    root.scale.multiplyScalar((root.userData.unitScaleFactor ?? 1) / 100);
    return root;
  }
  if (kind === "dae") {
    const out = new ColladaLoader().parse(new TextDecoder().decode(bytes), "");
    if (!out?.scene) throw new Friendly("O arquivo .dae não tem uma cena pra trazer, ou está estragado");
    out.scene.animations = [];
    return out.scene;
  }
  const group = new THREE.Group();
  const geo = kind === "stl" ? new STLLoader().parse(buffer) : new PLYLoader().parse(buffer);
  const count = geo.getAttribute("position")?.count ?? 0;
  if (!count) throw new Friendly(`O arquivo .${kind} não tem nenhuma malha, ou está estragado`);
  if (kind === "ply" && !geo.index) throw new Friendly("Este .ply só tem pontos soltos (nuvem de pontos), sem superfície. Gere a malha no programa de origem antes de trazer");
  // Faceta por faceta no .stl; o .ply com normais fica como veio, e sem normais fica liso.
  if (kind === "stl" || !geo.getAttribute("normal")) geo.computeVertexNormals();
  const colors = geo.getAttribute("color");
  const mat = () => new THREE.MeshStandardMaterial({ color: "#b8b8b8", roughness: 0.8, metalness: 0 });
  if (kind === "stl") {
    geo.deleteAttribute("color");
    // Em impressão 3D o arquivo vem em milímetros e com Z pra cima.
    group.rotation.x = -Math.PI / 2;
    group.scale.setScalar(0.001);
    group.add(new THREE.Mesh(geo, mat()));
    notes.push("O .stl não guarda unidade nem cor: li como milímetros, com Z pra cima");
    return group;
  }
  if (!colors) {
    group.add(new THREE.Mesh(geo, mat()));
    return group;
  }
  // Cor nos pontos: cada cor vira uma peça, se forem poucas.
  geo.deleteAttribute("color");
  const index = geo.index!;
  const parts = new Map<string, number[]>();
  const color = new THREE.Color();
  const keyOf = (i: number) => color.fromBufferAttribute(colors, i).getHexString();
  for (let f = 0; f + 2 < index.count && parts.size <= MANY_COLORS; f += 3) {
    const v = [index.getX(f), index.getX(f + 1), index.getX(f + 2)];
    const key = keyOf(v[0]);
    const list = parts.get(key);
    if (list) list.push(...v);
    else parts.set(key, v);
  }
  if (parts.size > MANY_COLORS) {
    // Muitas cores: fica a média delas.
    const mean = new THREE.Color(0, 0, 0);
    const step = Math.max(1, Math.floor(colors.count / 5000));
    let n = 0;
    for (let i = 0; i < colors.count; i += step, n++) mean.add(color.fromBufferAttribute(colors, i));
    const m = mat();
    m.color.copy(mean.multiplyScalar(1 / n));
    group.add(new THREE.Mesh(geo, m));
    notes.push("As cores pintadas nos pontos da malha não vieram: a peça ficou com a cor média");
    return group;
  }
  for (const [key, list] of parts) {
    const piece = geo.clone().setIndex(list);
    const m = mat();
    m.color.set(`#${key}`);
    group.add(new THREE.Mesh(piece, m));
  }
  return group;
}

// Deixa a cena do jeito do glTF: material padrão, coordenadas com o zero em cima e imagens trocadas por um lugar vazio.
function tidy(root: THREE.Object3D, sources: Map<THREE.Texture, Source>, notes: string[], fbx: { metal: boolean } | null): Source[] {
  const slots: Source[] = [];
  const empty = new Map<THREE.Texture, THREE.Texture>();
  const place = (t: THREE.Texture | null | undefined, srgb = false) => {
    const src = t && sources.get(t);
    if (t && !src) notes.push("Uma imagem não veio: formato não suportado (use PNG ou JPEG)");
    if (!t || !src) return null;
    let out = empty.get(t);
    if (!out) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      canvas.getContext("2d");
      out = new THREE.CanvasTexture(canvas);
      out.flipY = false;
      [out.wrapS, out.wrapT] = [t.wrapS, t.wrapT];
      out.name = `imagem:${slots.length}`;
      slots.push(src);
      empty.set(t, out);
    }
    if (srgb) out.colorSpace = THREE.SRGBColorSpace;
    return out;
  };
  const materials = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const fit = new Map<THREE.MeshStandardMaterial, THREE.Matrix3>();
  const standard = (raw: THREE.Material): THREE.MeshStandardMaterial => {
    const hit = materials.get(raw);
    if (hit) return hit;
    const m = raw as THREE.MeshPhongMaterial & THREE.MeshStandardMaterial;
    const out = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0, side: m.side });
    out.name = m.name;
    if (m.color) out.color.copy(m.color);
    if (m.emissive) {
      out.emissive.copy(m.emissive);
      out.emissiveIntensity = Math.min(1000, Math.max(0, m.emissiveIntensity ?? 1));
    }
    if (m.isMeshStandardMaterial) [out.roughness, out.metalness] = [m.roughness, m.metalness];
    else if (m.isMeshPhongMaterial) {
      out.roughness = Math.min(1, Math.max(0, 1 - Math.sqrt(Math.max(0, m.shininess)) / 10));
      if (fbx?.metal) out.metalness = Math.min(1, Math.max(0, m.reflectivity));
    }
    if (fbx) {
      out.color.convertLinearToSRGB();
      out.emissive.convertLinearToSRGB();
    }
    if (m.opacity < 1) [out.transparent, out.opacity] = [true, Math.max(0, m.opacity)];
    // Vidro exportado por este app: a cor está no nome da imagem lisa, e o alfa da imagem repete a opacidade.
    const glass = /^vidro_\d+_([0-9a-f]{6})$/.exec(m.map?.name ?? "")?.[1];
    if (glass) m.map = null;
    else if (m.map?.name.startsWith("corvidro_")) out.opacity = 1;
    if (glass) out.color.set(`#${glass}`);
    out.map = place(m.map, true);
    out.normalMap = place(m.normalMap);
    out.emissiveMap = place(m.emissiveMap, true);
    if (out.map) out.color.set("#ffffff");
    if (out.emissiveMap && out.emissive.getHex() === 0) out.emissive.set("#ffffff");
    if (m.alphaMap) notes.push("Um mapa de transparência não veio");
    const first = m.map ?? m.normalMap ?? m.emissiveMap;
    if (first) {
      first.updateMatrix();
      fit.set(out, first.matrix.clone());
    }
    materials.set(raw, out);
    return out;
  };

  const ready = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  root.traverse((o) => {
    o.userData = {};
    if (!(o instanceof THREE.Mesh)) return;
    const mats = [o.material].flat().map(standard);
    o.material = Array.isArray(o.material) ? mats : mats[0];
    if (o.geometry.morphAttributes.position) notes.push("As expressões por deformação (morph) não vieram");
    o.morphTargetInfluences = undefined;
    o.morphTargetDictionary = undefined;
    let geo = ready.get(o.geometry);
    if (!geo) {
      geo = compact(o.geometry, fit.get(mats[0]));
      ready.set(o.geometry, geo);
    }
    o.geometry = geo;
  });
  return slots;
}

// Pontos repetidos viram um só, e as coordenadas de textura passam pro sentido do glTF.
function compact(src: THREE.BufferGeometry, fit?: THREE.Matrix3): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  const count = src.getAttribute("position").count;
  const keep = ["position", "normal", "uv", "skinIndex", "skinWeight", "color"].filter((k) => src.getAttribute(k));
  const lists = keep.map((k) => {
    const a = src.getAttribute(k);
    const data = new Float32Array(count * a.itemSize);
    for (let i = 0; i < count; i++) for (let c = 0; c < a.itemSize; c++) data[i * a.itemSize + c] = a.getComponent(i, c);
    if (k === "uv") {
      const v = new THREE.Vector2();
      for (let i = 0; i < count; i++) {
        v.set(data[i * 2], data[i * 2 + 1]);
        if (fit) v.applyMatrix3(fit);
        data[i * 2] = v.x;
        data[i * 2 + 1] = 1 - v.y;
      }
    }
    return { data, size: a.itemSize };
  });
  const { map, first } = dedupe(count, ...lists);
  keep.forEach((k, n) => {
    const { data, size } = lists[n];
    const flat = new Float32Array(first.length * size);
    first.forEach((from, to) => {
      for (let c = 0; c < size; c++) flat[to * size + c] = data[from * size + c];
    });
    out.setAttribute(k, k === "skinIndex" ? new THREE.Uint16BufferAttribute(flat, size) : new THREE.BufferAttribute(flat, size));
  });
  const total = src.index?.count ?? count;
  const index = new Uint32Array(total);
  for (let i = 0; i < total; i++) index[i] = map[src.index ? src.index.getX(i) : i];
  out.setIndex(new THREE.BufferAttribute(index, 1));
  for (const g of src.groups) if (g.count > 0 && Number.isFinite(g.count)) out.addGroup(g.start, g.count, g.materialIndex);
  return out;
}

// Troca cada imagem vazia pela de verdade: bytes de dentro do arquivo, ou o nome do arquivo ao lado.
async function patch(glb: ArrayBuffer, slots: Source[]): Promise<Uint8Array> {
  const { json, bin } = splitGlb(glb);
  if (!slots.length || !json.images) return new Uint8Array(glb);
  const parts: Uint8Array[] = [bin];
  let at = bin.length;
  for (const t of json.textures ?? []) {
    const src = slots[Number(/^imagem:(\d+)$/.exec(t.name ?? "")?.[1])];
    const img = json.images[t.source];
    if (!src || !img || img.done) continue;
    delete img.bufferView;
    delete img.mimeType;
    img.done = true;
    if (src.file !== undefined) {
      const name = src.file.replace(/^file:\/+/i, "/").replace(/\\/g, "/");
      // Caminho do computador de quem fez o arquivo não existe aqui: vale o nome.
      img.uri = encodeURI(/^([a-z]:)?\//i.test(name) || name.includes("../") ? name.split("/").pop()! : name.replace(/^\.\//, ""));
      continue;
    }
    const data = new Uint8Array(await src.blob!.arrayBuffer());
    const pad = (4 - (at % 4)) % 4;
    parts.push(new Uint8Array(pad), data);
    img.bufferView = json.bufferViews.length;
    img.mimeType = src.blob!.type || "image/png";
    json.bufferViews.push({ buffer: 0, byteOffset: at + pad, byteLength: data.length });
    at += pad + data.length;
  }
  for (const img of json.images) delete img.done;
  json.buffers[0].byteLength = at;
  const raw = new TextEncoder().encode(JSON.stringify(json));
  const text = new Uint8Array(Math.ceil(raw.length / 4) * 4).fill(32);
  text.set(raw);
  const size = Math.ceil(at / 4) * 4;
  const out = new Uint8Array(28 + text.length + size);
  const v = new DataView(out.buffer);
  [0x46546c67, 2, out.length, text.length, 0x4e4f534a].forEach((n, i) => v.setUint32(i * 4, n, true));
  out.set(text, 20);
  v.setUint32(20 + text.length, size, true);
  v.setUint32(24 + text.length, 0x004e4942, true);
  let to = 28 + text.length;
  for (const p of parts) {
    out.set(p, to);
    to += p.length;
  }
  return out;
}
