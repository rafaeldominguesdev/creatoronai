import * as THREE from "three";
import { emptyFacts, type Facts } from "../../check.js";
import { isCollider } from "../../collision.js";
import { sniff } from "../../sniff.js";
import { grow, usedPoints, type Skin } from "./points.js";

// Leitor próprio do .glb e do .gltf, separado de quem escreve e de quem importa: não herda o erro de nenhum dos dois.
type Any = any;
export type Files = Record<string, Uint8Array | null>;

const SIZES: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const ARRAYS: Record<number, Any> = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const MAX: Record<number, number> = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
const kb = (n: number) => `${Math.max(1, Math.round(n / 1024)).toLocaleString("pt-BR")} KB`;

export class Broken extends Error {}

export function dataUri(uri: string): Uint8Array | null {
  const m = /^data:[^,]*?(;base64)?,/.exec(uri.slice(0, 200));
  if (!m) return null;
  const body = uri.slice(m[0].length);
  return m[1] ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(body));
}

export const cutText = (want: number, have: number) => `está cortado: devia ter ${kb(want)} e só tem ${kb(have)}`;

export function openGltf(bytes: Uint8Array, binary: boolean): { json: Any; bin: Uint8Array | null } {
  let [text, bin]: (Uint8Array | null)[] = [bytes, null];
  if (binary) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 12 || v.getUint32(0, true) !== 0x46546c67) throw new Broken(bytes.length ? "não é um .glb de verdade" : "está vazio");
    if (v.getUint32(4, true) !== 2) throw new Broken("é de uma versão antiga do glTF, que a Godot não abre");
    if (v.getUint32(8, true) > bytes.length) throw new Broken(cutText(v.getUint32(8, true), bytes.length));
    text = null;
    for (let at = 12; at + 8 <= bytes.length; ) {
      const [size, type] = [v.getUint32(at, true), v.getUint32(at + 4, true)];
      if (at + 8 + size > bytes.length) throw new Broken(cutText(at + 8 + size, bytes.length));
      const part = bytes.subarray(at + 8, at + 8 + size);
      if (type === 0x4e4f534a) text ??= part;
      else if (type === 0x004e4942) bin ??= part;
      at += 8 + size;
    }
  }
  try {
    const json = JSON.parse(new TextDecoder().decode(text!));
    if (!json?.asset) throw 0;
    return { json, bin };
  } catch {
    throw new Broken("está estragado: não dá pra ler a descrição do modelo");
  }
}

export function readGltf(bytes: Uint8Array, binary: boolean, files: Files, problems: string[]): Facts {
  const { json, bin } = openGltf(bytes, binary);
  const bad = new Set<string>();
  const f = emptyFacts();
  const missing = (uri: string) => bad.add(`falta o arquivo "${uri}", que fica ao lado dele`);
  const outside = (uri: string) => dataUri(uri) ?? files[uri] ?? null;

  const buffers = (json.buffers ?? []).map((b: Any, i: number): Uint8Array | null => {
    const data = b.uri === undefined ? (i === 0 ? bin : null) : outside(b.uri);
    if (!data) {
      if (b.uri !== undefined) missing(b.uri);
      // Reserva da compressão Meshopt: vem vazia de propósito.
      else if (!Object.keys(b.extensions ?? {}).length) bad.add("faltam os dados da malha dentro do arquivo");
    } else if (data.length < b.byteLength) bad.add(`${b.uri ? `o arquivo "${b.uri}" ` : ""}${cutText(b.byteLength, data.length)}`);
    return data;
  });
  const view = (i: number): Uint8Array | null => {
    const v = json.bufferViews?.[i];
    const data = v && !v.extensions?.EXT_meshopt_compression && !v.extensions?.KHR_meshopt_compression && buffers[v.buffer];
    if (!data) return null;
    const at = v.byteOffset ?? 0;
    if (at + v.byteLength > data.length) {
      bad.add("há dados que passam do fim do arquivo");
      return null;
    }
    return data.subarray(at, at + v.byteLength);
  };
  // null = comprimido ou estragado: valem os limites que o próprio arquivo declara.
  const cache = new Map<number, ArrayLike<number> | null>();
  const load = (i: number): ArrayLike<number> | null => {
    const a = json.accessors?.[i];
    if (!a || a.sparse || a.bufferView === undefined) return null;
    const data = view(a.bufferView);
    const Type = ARRAYS[a.componentType];
    const size = SIZES[a.type];
    if (!data || !Type || !size) return null;
    const width = Type.BYTES_PER_ELEMENT;
    const step = json.bufferViews[a.bufferView].byteStride || size * width;
    const start = a.byteOffset ?? 0;
    if (a.count && start + (a.count - 1) * step + size * width > data.length) {
      bad.add("há listas de pontos que passam do fim dos dados");
      return null;
    }
    const copy = data.slice(start, start + (a.count ? (a.count - 1) * step + size * width : 0));
    let out = new Type(copy.buffer, 0, Math.floor(copy.length / width));
    if (step !== size * width) {
      const packed = new Type(a.count * size);
      for (let e = 0; e < a.count; e++) for (let c = 0; c < size; c++) packed[e * size + c] = out[(e * step) / width + c];
      out = packed;
    }
    return a.normalized && MAX[a.componentType] ? Float32Array.from(out, (x: number) => Math.max(-1, x / MAX[a.componentType])) : out;
  };
  const list = (i: number | undefined) => {
    if (i === undefined) return null;
    if (!cache.has(i)) cache.set(i, load(i));
    return cache.get(i)!;
  };

  // Árvore: cada objeto uma vez, mesmo num arquivo com volta.
  const nodes: Any[] = json.nodes ?? [];
  const world = new Map<number, THREE.Matrix4>();
  const queue: { i: number; up: THREE.Matrix4 }[] = (json.scenes?.[json.scene ?? 0]?.nodes ?? nodes.map((_, i) => i).filter((i) => !nodes.some((o) => o.children?.includes(i)))).map((i: number) => ({ i, up: new THREE.Matrix4() }));
  for (let q = 0; q < queue.length; q++) {
    const { i, up } = queue[q];
    const node = nodes[i];
    if (!node || world.has(i)) continue;
    const m = new THREE.Matrix4();
    if (node.matrix) m.fromArray(node.matrix);
    else m.compose(new THREE.Vector3(...((node.translation ?? [0, 0, 0]) as [number, number, number])), new THREE.Quaternion(...((node.rotation ?? [0, 0, 0, 1]) as [number, number, number, number])), new THREE.Vector3(...((node.scale ?? [1, 1, 1]) as [number, number, number])));
    m.premultiply(up);
    world.set(i, m);
    for (const c of node.children ?? []) queue.push({ i: c, up: m });
  }

  const shapes = new Set<string>();
  const joints = new Set<number>();
  const used = new Map<Any, Uint32Array | null>();
  const pieces = new Map<number, number>();
  for (const [i, m] of world) {
    const node = nodes[i];
    if (node.name) f.names.push(node.name);
    if (node.extensions?.KHR_lights_punctual) f.lights++;
    const mesh = json.meshes?.[node.mesh];
    if (!mesh) continue;
    if (isCollider(node.name ?? "")) {
      f.colliders++;
      f.names.pop();
      continue;
    }
    if (node.extras?.lodLevel) {
      f.levels++;
      continue;
    }
    const skinned = json.skins?.[node.skin];
    if (!skinned && m.determinant() < 0) f.mirrored.push(node.name ?? `objeto ${i + 1}`);
    let mats: ArrayLike<number>[] | undefined;
    if (skinned) {
      const back = list(skinned.inverseBindMatrices);
      mats = skinned.joints.map((j: number, k: number) => {
        joints.add(j);
        const out = (world.get(j) ?? new THREE.Matrix4()).clone();
        return (back ? out.multiply(new THREE.Matrix4().fromArray(back as number[], k * 16)) : out).elements;
      });
    }
    let any = false;
    for (const p of mesh.primitives ?? []) {
      const mode = p.mode ?? 4;
      const accessor = json.accessors?.[p.attributes?.POSITION];
      if (mode < 4 || !accessor) continue;
      const total = p.indices === undefined ? accessor.count : (json.accessors?.[p.indices]?.count ?? 0);
      if (!total) continue;
      any = true;
      f.triangles += mode === 4 ? Math.floor(total / 3) : Math.max(0, total - 2);
      const packed = p.extensions?.KHR_draco_mesh_compression;
      const xyz = packed ? null : list(p.attributes.POSITION);
      const index = p.indices === undefined || packed ? null : list(p.indices);
      let side: number | null = 0;
      if (xyz && (p.indices === undefined || index)) {
        if (!used.has(p)) used.set(p, usedPoints(index, 0, total, accessor.count));
        const points = used.get(p);
        if (!points) {
          bad.add(`há triângulos que apontam pra pontos que não existem${node.name ? ` em "${node.name}"` : ""}`);
          continue;
        }
        const [j, w] = [mats && list(p.attributes.JOINTS_0), mats && list(p.attributes.WEIGHTS_0)];
        const skin: Skin | undefined = mats && j && w ? { joints: j, weights: w, mats } : undefined;
        side = grow(f, xyz, points, m.elements, skin);
        if (side === null) bad.add(`há pontos sem posição válida${node.name ? ` em "${node.name}"` : ""}`);
      } else if (accessor.min && accessor.max) {
        const k = accessor.normalized ? 1 / MAX[accessor.componentType] : 1;
        const corners = Array.from({ length: 8 }, (_, c) => [0, 1, 2].map((a) => (c & (1 << a) ? accessor.max[a] : accessor.min[a]) * k)).flat();
        side = grow(f, corners, Uint32Array.from({ length: 8 }, (_, c) => c), mats?.[0] ?? m.elements);
      }
      if (p.material !== undefined) pieces.set(p.material, Math.max(pieces.get(p.material) ?? 0, side ?? 0));
      p.targets?.forEach((_: Any, k: number) => shapes.add(mesh.extras?.targetNames?.[k] ?? `forma ${k + 1}`));
    }
    if (any) f.meshes++;
  }
  f.bones = joints.size;
  f.shapes = [...shapes];

  const materials: Any[] = json.materials ?? [];
  f.materials = materials.length;
  const uses = new Map<number, number>();
  const picture = (info: Any, m: number) => {
    const t = info && json.textures?.[info.index];
    const image = t && (t.extensions?.EXT_texture_webp?.source ?? t.extensions?.KHR_texture_basisu?.source ?? t.source);
    if (image === undefined || !json.images?.[image]) return 0;
    uses.set(image, Math.max(uses.get(image) ?? 0, pieces.get(m) ?? 0));
    return 1;
  };
  materials.forEach((m, i) => {
    f.maps.color += picture(m.pbrMetallicRoughness?.baseColorTexture, i);
    f.maps.rough += picture(m.pbrMetallicRoughness?.metallicRoughnessTexture, i);
    f.maps.relief += picture(m.normalTexture, i);
    f.maps.glow += picture(m.emissiveTexture, i);
    picture(m.occlusionTexture, i);
  });
  (json.images ?? []).forEach((img: Any, i: number) => {
    const name = img.name || img.uri?.slice(0, 60) || `imagem ${i + 1}`;
    const data = img.uri !== undefined ? outside(img.uri) : view(img.bufferView);
    if (!data) {
      if (img.uri !== undefined) missing(img.uri);
      return;
    }
    const wrong = badPicture(data);
    if (wrong) bad.add(`a imagem "${name}" ${wrong}`);
    const info = sniff(data);
    f.images.push({ name, width: info?.width ?? 0, height: info?.height ?? 0, piece: uses.get(i) ?? 0 });
  });

  for (const [i, a] of (json.animations ?? []).entries()) {
    let duration = 0;
    let [closed, moves] = [true, false];
    const targets = new Set<number>();
    for (const c of a.channels ?? []) {
      const s = a.samplers?.[c.sampler];
      const [times, values] = [list(s?.input), list(s?.output)];
      if (c.target?.node !== undefined) targets.add(c.target.node);
      if (!times?.length || !values) {
        duration = Math.max(duration, json.accessors?.[s?.input]?.max?.[0] ?? 0);
        closed = false;
        continue;
      }
      duration = Math.max(duration, times[times.length - 1]);
      const cubic = s.interpolation === "CUBICSPLINE";
      const size = values.length / times.length / (cubic ? 3 : 1);
      const at = (k: number, e: number) => values[(cubic ? k * 3 + 1 : k) * size + e];
      let [same, flipped] = [true, c.target.path === "rotation"];
      for (let e = 0; e < size; e++) {
        const [first, last] = [at(0, e), at(times.length - 1, e)];
        if (Math.abs(first - last) > 2e-3) same = false;
        if (Math.abs(first + last) > 2e-3) flipped = false;
        for (let k = 1; k < times.length && !moves; k++) moves = Math.abs(at(k, e) - first) > 1e-3;
      }
      if (!same && !flipped) closed = false;
    }
    f.animations.push({ name: a.name || `animação ${i + 1}`, duration, nodes: targets.size, closed: closed && moves });
  }
  problems.push(...bad);
  return f;
}

// Imagem cortada no meio: abre como quadrado preto no jogo.
export function badPicture(b: Uint8Array): string | null {
  if (!b.length) return "está vazia";
  if (b[0] === 0xab && b[1] === 0x4b && b[2] === 0x54) return null; // KTX2
  const info = sniff(b);
  if (!info) return "está estragada ou é de um tipo que o jogo não lê";
  const tail = b.subarray(Math.max(0, b.length - 65536));
  if (info.mime === "image/png" && !find(tail, [0x49, 0x45, 0x4e, 0x44])) return "está cortada";
  if (info.mime === "image/jpeg" && !find(tail, [0xff, 0xd9])) return "está cortada";
  if (info.mime === "image/webp" && new DataView(b.buffer, b.byteOffset).getUint32(4, true) + 8 > b.length + 1) return "está cortada";
  return null;
}

function find(b: Uint8Array, mark: number[]): boolean {
  for (let i = b.length - mark.length; i >= 0; i--) if (mark.every((v, k) => b[i + k] === v)) return true;
  return false;
}
