import * as THREE from "three";

// O .glb pronto é o ponto de partida de todos os outros formatos: o que vale pra ele vale pra todos.
// Aqui ele vira listas simples, com as imagens ainda em bytes.

type Any = any;

export interface Prim {
  position: Float32Array;
  normal?: Float32Array;
  uv?: Float32Array;
  tangent?: Float32Array;
  joints?: ArrayLike<number>;
  weights?: Float32Array;
  index: Uint32Array;
  material: number;
}

export interface MeshDef {
  name: string;
  prims: Prim[];
}

export interface TextureRef {
  image: number;
  // Encaixe da imagem na peça: já vai aplicado nas coordenadas.
  offset: [number, number];
  scale: [number, number];
  rotation: number;
  clamp: boolean;
}

export interface MaterialDef {
  name: string;
  // Cor linear, como no glTF.
  color: [number, number, number, number];
  metal: number;
  rough: number;
  emissive: [number, number, number];
  strength: number;
  doubleSided: boolean;
  alpha: "OPAQUE" | "BLEND" | "MASK";
  map?: TextureRef;
  orm?: TextureRef;
  normal?: TextureRef;
  normalScale: number;
  emissiveMap?: TextureRef;
}

export interface LightDef {
  type: "point" | "spot" | "directional";
  color: [number, number, number];
  intensity: number;
  range?: number;
  inner: number;
  outer: number;
}

export interface NodeDef {
  name: string;
  parent: number;
  children: number[];
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
  world: THREE.Matrix4;
  mesh?: number;
  skin?: number;
  light?: LightDef;
}

export interface Channel {
  node: number;
  path: "translation" | "rotation" | "scale";
  times: Float32Array;
  values: Float32Array;
  step: boolean;
}

export interface Model {
  nodes: NodeDef[];
  // Pai sempre antes do filho.
  order: number[];
  meshes: MeshDef[];
  materials: MaterialDef[];
  images: { bytes: Uint8Array<ArrayBuffer>; mime: string }[];
  skins: { joints: number[]; inverse: THREE.Matrix4[] }[];
  animations: { name: string; duration: number; channels: Channel[] }[];
  morphs: boolean;
}

const SIZES: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const ARRAYS: Record<number, Any> = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const MAX: Record<number, number> = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

export function splitGlb(glb: ArrayBuffer): { json: Any; bin: Uint8Array<ArrayBuffer> } {
  const head = new DataView(glb);
  const size = head.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, size)));
  const at = 20 + size;
  const bin = at + 8 <= glb.byteLength ? new Uint8Array(glb, at + 8, head.getUint32(at, true)) : new Uint8Array(0);
  return { json, bin };
}

// Partes da mesma malha dividem uma lista grande de pontos no .glb: cada uma fica só com os seus.
function onlyUsed(p: Prim): Prim {
  const total = p.position.length / 3;
  const to = new Int32Array(total).fill(-1);
  const from: number[] = [];
  const index = p.index.map((v) => {
    if (to[v] < 0) to[v] = from.push(v) - 1;
    return to[v];
  });
  if (from.length === total) return p;
  const pick = <T extends ArrayLike<number> | undefined>(src: T, size: number): T => {
    if (!src) return src;
    const out = new (src.constructor as Any)(from.length * size);
    for (let i = 0; i < from.length; i++) for (let c = 0; c < size; c++) out[i * size + c] = src[from[i] * size + c];
    return out;
  };
  return { ...p, index, position: pick(p.position, 3), normal: pick(p.normal, 3), uv: pick(p.uv, 2), tangent: pick(p.tangent, 4), joints: pick(p.joints, 4), weights: pick(p.weights, 4) };
}

export function readModel(glb: ArrayBuffer): Model {
  const { json, bin } = splitGlb(glb);
  const cache = new Map<number, Any>();
  const list = (i: number): Any => {
    const hit = cache.get(i);
    if (hit) return hit;
    const a = json.accessors[i];
    const n = SIZES[a.type];
    const Type = ARRAYS[a.componentType];
    const v = json.bufferViews[a.bufferView];
    const start = bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const step = (v.byteStride ?? 0) / Type.BYTES_PER_ELEMENT;
    let out: Any;
    if (!step || step === n) out = new Type(bin.buffer.slice(start, start + a.count * n * Type.BYTES_PER_ELEMENT));
    else {
      const raw = new Type(bin.buffer.slice(start, start + ((a.count - 1) * step + n) * Type.BYTES_PER_ELEMENT));
      out = new Type(a.count * n);
      for (let e = 0; e < a.count; e++) for (let c = 0; c < n; c++) out[e * n + c] = raw[e * step + c];
    }
    if (a.normalized && MAX[a.componentType]) out = Float32Array.from(out, (x: number) => Math.max(-1, x / MAX[a.componentType]));
    cache.set(i, out);
    return out;
  };
  const texture = (info: Any): TextureRef | undefined => {
    if (!info) return undefined;
    const t = json.textures[info.index];
    const x = info.extensions?.KHR_texture_transform ?? {};
    const s = json.samplers?.[t.sampler] ?? {};
    const image = t.source ?? t.extensions?.EXT_texture_webp?.source;
    return { image, offset: x.offset ?? [0, 0], scale: x.scale ?? [1, 1], rotation: x.rotation ?? 0, clamp: s.wrapS === 33071 && s.wrapT === 33071 };
  };

  const materials: MaterialDef[] = (json.materials ?? []).map((m: Any, i: number) => {
    const pbr = m.pbrMetallicRoughness ?? {};
    return {
      name: m.name || `material_${i}`,
      color: pbr.baseColorFactor ?? [1, 1, 1, 1],
      metal: pbr.metallicFactor ?? 1,
      rough: pbr.roughnessFactor ?? 1,
      emissive: m.emissiveFactor ?? [0, 0, 0],
      strength: m.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1,
      doubleSided: Boolean(m.doubleSided),
      alpha: m.alphaMode ?? "OPAQUE",
      map: texture(pbr.baseColorTexture),
      orm: texture(pbr.metallicRoughnessTexture),
      normal: texture(m.normalTexture),
      normalScale: m.normalTexture?.scale ?? 1,
      emissiveMap: texture(m.emissiveTexture),
    } satisfies MaterialDef;
  });
  const plain = (): number => {
    materials.push({ name: "material", color: [0.8, 0.8, 0.8, 1], metal: 0, rough: 0.8, emissive: [0, 0, 0], strength: 1, doubleSided: false, alpha: "OPAQUE", normalScale: 1 });
    return materials.length - 1;
  };

  let morphs = false;
  const meshes: MeshDef[] = (json.meshes ?? []).map((m: Any, i: number) => ({
    name: m.name || `malha_${i + 1}`,
    prims: m.primitives
      .filter((p: Any) => (p.mode ?? 4) === 4)
      .map((p: Any): Prim => {
        if (p.targets?.length) morphs = true;
        const a = p.attributes;
        const position = list(a.POSITION) as Float32Array;
        return onlyUsed({
          position,
          normal: a.NORMAL === undefined ? undefined : list(a.NORMAL),
          uv: a.TEXCOORD_0 === undefined ? undefined : list(a.TEXCOORD_0),
          tangent: a.TANGENT === undefined ? undefined : list(a.TANGENT),
          joints: a.JOINTS_0 === undefined ? undefined : list(a.JOINTS_0),
          weights: a.WEIGHTS_0 === undefined ? undefined : list(a.WEIGHTS_0),
          index: p.indices === undefined ? Uint32Array.from({ length: position.length / 3 }, (_, k) => k) : Uint32Array.from(list(p.indices)),
          material: p.material ?? plain(),
        });
      }),
  }));

  const lights = json.extensions?.KHR_lights_punctual?.lights ?? [];
  const nodes: NodeDef[] = (json.nodes ?? []).map((n: Any, i: number) => {
    const [position, quaternion, scale] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)];
    if (n.matrix) new THREE.Matrix4().fromArray(n.matrix).decompose(position, quaternion, scale);
    if (n.translation) position.fromArray(n.translation);
    if (n.rotation) quaternion.fromArray(n.rotation);
    if (n.scale) scale.fromArray(n.scale);
    const l = lights[n.extensions?.KHR_lights_punctual?.light];
    return {
      name: n.name || `objeto_${i + 1}`,
      parent: -1,
      children: n.children ?? [],
      position,
      quaternion,
      scale,
      world: new THREE.Matrix4(),
      mesh: n.mesh,
      skin: n.skin,
      light: l && { type: l.type, color: l.color ?? [1, 1, 1], intensity: l.intensity ?? 1, range: l.range, inner: l.spot?.innerConeAngle ?? 0, outer: l.spot?.outerConeAngle ?? Math.PI / 4 },
    };
  });
  nodes.forEach((n, i) => n.children.forEach((c) => (nodes[c].parent = i)));
  const order: number[] = [...(json.scenes?.[json.scene ?? 0]?.nodes ?? [])];
  for (let q = 0; q < order.length; q++) {
    const n = nodes[order[q]];
    n.world.compose(n.position, n.quaternion, n.scale);
    if (n.parent >= 0) n.world.premultiply(nodes[n.parent].world);
    order.push(...n.children);
  }

  const skins = (json.skins ?? []).map((s: Any) => {
    const raw = s.inverseBindMatrices === undefined ? null : list(s.inverseBindMatrices);
    return { joints: s.joints, inverse: s.joints.map((_: number, k: number) => (raw ? new THREE.Matrix4().fromArray(raw, k * 16) : new THREE.Matrix4())) };
  });

  const animations = (json.animations ?? []).map((a: Any, i: number) => {
    let duration = 0;
    const channels: Channel[] = [];
    for (const c of a.channels) {
      const { node, path } = c.target;
      if (path === "weights") {
        morphs = true;
        continue;
      }
      const s = a.samplers[c.sampler];
      const times = list(s.input) as Float32Array;
      let values = list(s.output) as Float32Array;
      const size = path === "rotation" ? 4 : 3;
      if (s.interpolation === "CUBICSPLINE") {
        const flat = new Float32Array(times.length * size);
        for (let k = 0; k < times.length; k++) flat.set(values.subarray((k * 3 + 1) * size, (k * 3 + 2) * size), k * size);
        values = flat;
      }
      duration = Math.max(duration, times[times.length - 1] ?? 0);
      channels.push({ node, path, times, values, step: s.interpolation === "STEP" });
    }
    return { name: a.name || `animacao_${i + 1}`, duration, channels };
  });

  const images = (json.images ?? []).map((img: Any) => {
    const v = json.bufferViews[img.bufferView];
    return { bytes: bin.slice(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength), mime: img.mimeType as string };
  });
  return { nodes, order, meshes, materials, images, skins, animations, morphs };
}

// Coordenadas de textura com o encaixe do material já aplicado, com o zero embaixo (como .obj e .fbx esperam).
export function bakedUV(p: Prim, m: MaterialDef): Float32Array | undefined {
  if (!p.uv) return undefined;
  const t = m.map ?? m.normal ?? m.orm ?? m.emissiveMap;
  const out = new Float32Array(p.uv.length);
  const [ox, oy] = t?.offset ?? [0, 0];
  const [sx, sy] = t?.scale ?? [1, 1];
  const [c, s] = [Math.cos(t?.rotation ?? 0), Math.sin(t?.rotation ?? 0)];
  for (let i = 0; i < out.length; i += 2) {
    const [u, v] = [p.uv[i] * sx, p.uv[i + 1] * sy];
    out[i] = c * u + s * v + ox;
    out[i + 1] = 1 - (-s * u + c * v + oy);
  }
  return out;
}

export interface Placed {
  node: number;
  name: string;
  mesh: MeshDef;
  // Uma por parte da malha, já no espaço do mundo.
  positions: Float32Array[];
  normals: (Float32Array | undefined)[];
  // A peça espelhada desenha os triângulos ao contrário.
  flip: boolean;
}

// Tudo no espaço do mundo, na pose de repouso: pra formato que não tem hierarquia nem ossos.
export function placed(model: Model): Placed[] {
  const out: Placed[] = [];
  const [v, sum] = [new THREE.Vector3(), new THREE.Vector3()];
  for (const i of model.order) {
    const n = model.nodes[i];
    if (n.mesh === undefined) continue;
    const mesh = model.meshes[n.mesh];
    const skin = n.skin === undefined ? undefined : model.skins[n.skin];
    const pose = skin?.joints.map((j, k) => new THREE.Matrix4().multiplyMatrices(model.nodes[j].world, skin.inverse[k]));
    const turn = pose?.map((m) => new THREE.Matrix3().getNormalMatrix(m));
    const turnAll = new THREE.Matrix3().getNormalMatrix(n.world);
    const positions: Float32Array[] = [];
    const normals: (Float32Array | undefined)[] = [];
    for (const p of mesh.prims) {
      const pos = new Float32Array(p.position.length);
      const nor = p.normal && new Float32Array(p.normal.length);
      const soft = pose && p.joints && p.weights;
      for (let k = 0; k < pos.length; k += 3) {
        const at = (k / 3) * 4;
        if (!soft) v.fromArray(p.position, k).applyMatrix4(n.world).toArray(pos, k);
        else {
          sum.set(0, 0, 0);
          for (let w = 0; w < 4; w++) if (p.weights![at + w]) sum.addScaledVector(v.fromArray(p.position, k).applyMatrix4(pose![p.joints![at + w]]), p.weights![at + w]);
          sum.toArray(pos, k);
        }
        if (!nor) continue;
        if (!soft) v.fromArray(p.normal!, k).applyMatrix3(turnAll).normalize().toArray(nor, k);
        else {
          sum.set(0, 0, 0);
          for (let w = 0; w < 4; w++) if (p.weights![at + w]) sum.addScaledVector(v.fromArray(p.normal!, k).applyMatrix3(turn![p.joints![at + w]]), p.weights![at + w]);
          sum.normalize().toArray(nor, k);
        }
      }
      positions.push(pos);
      normals.push(nor);
    }
    const base = pose ? pose[0] : n.world;
    out.push({ node: i, name: n.name, mesh, positions, normals, flip: base.determinant() < 0 });
  }
  return out;
}

// Junta entradas iguais (posição, coordenada...). map diz pra onde cada uma foi; first, quem ficou.
export function dedupe(count: number, ...lists: { data: ArrayLike<number>; size: number }[]): { map: Uint32Array; first: Uint32Array } {
  let cap = 16;
  while (cap < count * 2) cap *= 2;
  const table = new Int32Array(cap).fill(-1);
  const map = new Uint32Array(count);
  const first = new Uint32Array(count);
  let used = 0;
  const f = new Float32Array(1);
  const bits = new Uint32Array(f.buffer);
  for (let i = 0; i < count; i++) {
    let h = 2166136261;
    for (const { data, size } of lists)
      for (let c = 0; c < size; c++) {
        // Soma zero: -0 e 0 são o mesmo lugar.
        f[0] = data[i * size + c] + 0;
        h = Math.imul(h ^ bits[0], 16777619);
        h ^= h >>> 15;
      }
    let at = (h >>> 0) & (cap - 1);
    for (;;) {
      const other = table[at];
      if (other < 0) {
        table[at] = used;
        first[used] = i;
        map[i] = used++;
        break;
      }
      const j = first[other];
      if (lists.every(({ data, size }) => { for (let c = 0; c < size; c++) if (data[i * size + c] !== data[j * size + c]) return false; return true; })) {
        map[i] = other;
        break;
      }
      at = (at + 1) & (cap - 1);
    }
  }
  return { map, first: first.slice(0, used) };
}

// Nome de arquivo que qualquer programa abre: sem espaço, acento nem barra.
export const fileName = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9_.-]+/g, "_").replace(/^[_.]+|_+$/g, "").slice(0, 60) || "peca";
