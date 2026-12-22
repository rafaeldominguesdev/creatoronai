import * as THREE from "three";
import { toSrgb, type MaterialPics, type Pic } from "./images.js";
import { bakedUV, dedupe, type Channel, type Model } from "./model.js";
import type { OutFile } from "./simple.js";

// .fbx binário 7.4 escrito direto, sem o SDK da Autodesk. 1 unidade = 1 metro (UnitScaleFactor 100), Y pra cima.

const VERSION = 7400;
// Um segundo no relógio do formato.
const SECOND = 46186158000;
const DEG = 180 / Math.PI;

type Prop = ["Y" | "C" | "I" | "F" | "D" | "L" | "S", number | string] | ["R", Uint8Array] | ["f" | "d" | "l" | "i", ArrayLike<number>];
interface Rec {
  name: string;
  props: Prop[];
  kids: Rec[];
}
const rec = (name: string, props: Prop[] = [], kids: Rec[] = []): Rec => ({ name, props, kids });
const S = (v: string): Prop => ["S", v];
const I = (v: number): Prop => ["I", v];
const L = (v: number): Prop => ["L", v];
const D = (v: number): Prop => ["D", v];

// Propriedades com tipo, no bloco Properties70.
const P = {
  int: (n: string, v: number) => rec("P", [S(n), S("int"), S("Integer"), S(""), I(v)]),
  bool: (n: string, v: boolean) => rec("P", [S(n), S("bool"), S(""), S(""), I(v ? 1 : 0)]),
  enum: (n: string, v: number) => rec("P", [S(n), S("enum"), S(""), S(""), I(v)]),
  number: (n: string, v: number, flag = "") => rec("P", [S(n), S("Number"), S(""), S(flag), D(v)]),
  double: (n: string, v: number) => rec("P", [S(n), S("double"), S("Number"), S(""), D(v)]),
  color: (n: string, v: number[], flag = "A") => rec("P", [S(n), S("Color"), S(""), S(flag), ...v.slice(0, 3).map(D)]),
  lcl: (n: string, v: number[]) => rec("P", [S(n), S(n), S(""), S("A"), ...v.map(D)]),
  time: (n: string, v: number) => rec("P", [S(n), S("KTime"), S("Time"), S(""), L(v)]),
  text: (n: string, v: string) => rec("P", [S(n), S("KString"), S(""), S(""), S(v)]),
  float: (n: string, v: number) => rec("P", [S(n), S("Float"), S(""), S("A"), ["F", v]]),
  rgba: (n: string, v: number[]) => rec("P", [S(n), S("ColorAndAlpha"), S(""), S("A"), ...[v[0], v[1], v[2], v[3] ?? 1].map(D)]),
};
const props70 = (...list: Rec[]) => rec("Properties70", [], list);

// Bytes.

const enc = new TextEncoder();
const WIDTH = { f: 4, d: 8, l: 8, i: 4 };

async function deflate(raw: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
}

async function packProp([kind, value]: Prop): Promise<Uint8Array> {
  const code = kind.charCodeAt(0);
  if (kind === "S" || kind === "R") {
    const body = kind === "S" ? enc.encode(value as string) : (value as Uint8Array);
    const out = new Uint8Array(5 + body.length);
    out[0] = code;
    new DataView(out.buffer).setUint32(1, body.length, true);
    out.set(body, 5);
    return out;
  }
  if (kind === "f" || kind === "d" || kind === "l" || kind === "i") {
    const list = value as ArrayLike<number>;
    const raw = new Uint8Array(list.length * WIDTH[kind]);
    const v = new DataView(raw.buffer);
    for (let i = 0; i < list.length; i++) {
      if (kind === "f") v.setFloat32(i * 4, list[i], true);
      else if (kind === "d") v.setFloat64(i * 8, list[i], true);
      else if (kind === "i") v.setInt32(i * 4, list[i], true);
      else v.setBigInt64(i * 8, BigInt(list[i]), true);
    }
    // Lista curta não ganha nada comprimida.
    const small = raw.length > 256 ? await deflate(raw) : raw;
    const packed = small.length < raw.length;
    const body = packed ? small : raw;
    const out = new Uint8Array(13 + body.length);
    out[0] = code;
    const head = new DataView(out.buffer);
    head.setUint32(1, list.length, true);
    head.setUint32(5, packed ? 1 : 0, true);
    head.setUint32(9, body.length, true);
    out.set(body, 13);
    return out;
  }
  const size = { Y: 2, C: 1, I: 4, F: 4, D: 8, L: 8 }[kind as "Y"];
  const out = new Uint8Array(1 + size);
  out[0] = code;
  const v = new DataView(out.buffer);
  const n = value as number;
  if (kind === "Y") v.setInt16(1, n, true);
  else if (kind === "C") v.setUint8(1, n);
  else if (kind === "I") v.setInt32(1, n, true);
  else if (kind === "F") v.setFloat32(1, n, true);
  else if (kind === "D") v.setFloat64(1, n, true);
  else v.setBigInt64(1, BigInt(n), true);
  return out;
}

interface Packed {
  name: Uint8Array;
  props: Uint8Array[];
  kids: Packed[];
  propBytes: number;
  size: number;
  end: boolean;
}

async function pack(r: Rec): Promise<Packed> {
  const [props, kids] = await Promise.all([Promise.all(r.props.map(packProp)), Promise.all(r.kids.map(pack))]);
  const name = enc.encode(r.name);
  const propBytes = props.reduce((n, p) => n + p.length, 0);
  // Quem tem filhos (ou não tem nada) termina com um registro vazio.
  const end = kids.length > 0 || !props.length || r.name === "AnimationStack" || r.name === "AnimationLayer";
  return { name, props, kids, propBytes, end, size: 13 + name.length + propBytes + kids.reduce((n, k) => n + k.size, 0) + (end ? 13 : 0) };
}

const MAGIC = enc.encode("Kaydara FBX Binary  \0\x1a\0");
const FILE_ID = [0x28, 0xb3, 0x2a, 0xeb, 0xb6, 0x24, 0xcc, 0xc2, 0xbf, 0xc8, 0xb0, 0x2a, 0xa9, 0x2b, 0xfc, 0xf1];
const FOOT_ID = [0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e];
const FOOT_MAGIC = [0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e, 0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b];

async function encode(top: Rec[]): Promise<Uint8Array<ArrayBuffer>> {
  const packed = await Promise.all(top.map(pack));
  const body = 27 + packed.reduce((n, p) => n + p.size, 0) + 13 + 16 + 4;
  const pad = 16 - (body % 16);
  const out = new Uint8Array(body + pad + 4 + 120 + 16);
  const v = new DataView(out.buffer);
  out.set(MAGIC);
  v.setUint32(23, VERSION, true);
  let at = 27;
  const put = (p: Packed) => {
    v.setUint32(at, at + p.size, true);
    v.setUint32(at + 4, p.props.length, true);
    v.setUint32(at + 8, p.propBytes, true);
    out[at + 12] = p.name.length;
    out.set(p.name, at + 13);
    at += 13 + p.name.length;
    for (const b of p.props) {
      out.set(b, at);
      at += b.length;
    }
    p.kids.forEach(put);
    if (p.end) at += 13;
  };
  packed.forEach(put);
  out.set(FOOT_ID, at + 13);
  v.setUint32(body + pad, VERSION, true);
  out.set(FOOT_MAGIC, body + pad + 4 + 120);
  return out;
}

// Giro em graus, na ordem do formato (X, depois Y, depois Z).
const turn = new THREE.Euler();
const euler = (q: THREE.Quaternion): [number, number, number] => {
  turn.setFromQuaternion(q, "ZYX");
  return [turn.x * DEG, turn.y * DEG, turn.z * DEG];
};

// O mesmo giro tem dois jeitos de escrever e voltas inteiras de sobra: fica o mais perto do anterior.
function near(e: [number, number, number], last: number[]): [number, number, number] {
  const wrap = (v: number, ref: number) => v + Math.round((ref - v) / 360) * 360;
  const one = e.map((v, i) => wrap(v, last[i])) as [number, number, number];
  const two = [e[0] + 180, 180 - e[1], e[2] + 180].map((v, i) => wrap(v, last[i])) as [number, number, number];
  const far = (p: number[]) => p.reduce((n, v, i) => n + Math.abs(v - last[i]), 0);
  return far(two) < far(one) - 1e-6 ? two : one;
}

// Os quadros de origem mais todos os de 1/30 de segundo, como o .glb chega na Godot: com poucos quadros,
// a limpeza que ela faz ao importar come parte do movimento. De quebra, os ângulos seguem o mesmo caminho do .glb.
const FPS = 30;
function keyTimes(c: Channel): number[] {
  const { times, values } = c;
  const [first, last] = [times[0], times[times.length - 1]];
  const size = values.length / times.length;
  if (values.every((v, i) => Math.abs(v - values[i % size]) < 1e-6)) return times.length > 1 ? [first, last] : [first];
  const all = Array.from(times);
  if (!c.step) for (let f = Math.ceil(first * FPS); f / FPS < last; f++) all.push(f / FPS);
  all.sort((x, y) => x - y);
  return all.filter((t, i) => i === 0 || t - all[i - 1] > 1e-4);
}

function sampler(c: Channel): (t: number) => number[] {
  const size = c.path === "rotation" ? 4 : 3;
  const [a, b] = [new THREE.Quaternion(), new THREE.Quaternion()];
  let k = 0;
  return (t) => {
    if (c.times[k] > t) k = 0;
    while (k + 1 < c.times.length && c.times[k + 1] <= t) k++;
    const next = Math.min(k + 1, c.times.length - 1);
    const f = c.step || next === k ? 0 : Math.max(0, (t - c.times[k]) / (c.times[next] - c.times[k]));
    if (size === 4) return a.fromArray(c.values, k * 4).normalize().slerp(b.fromArray(c.values, next * 4).normalize(), f).toArray();
    return [0, 1, 2].map((i) => c.values[k * 3 + i] + (c.values[next * 3 + i] - c.values[k * 3 + i]) * f);
  };
}

function channelKeys(c: Channel): { times: number[]; values: number[][] } {
  const at = sampler(c);
  const times = keyTimes(c);
  if (c.path !== "rotation") return { times, values: times.map(at) };
  const q = new THREE.Quaternion();
  const values: number[][] = [];
  for (const t of times) {
    const e = euler(q.fromArray(at(t)));
    values.push(values.length ? near(e, values[values.length - 1]) : e);
  }
  return { times, values };
}

export async function writeFbx(model: Model, pics: MaterialPics[], base: string): Promise<OutFile[]> {
  const objects: Rec[] = [];
  const links: Rec[] = [];
  let id = 1000000;
  const next = () => ++id;
  const oo = (child: number, parent: number) => links.push(rec("C", [S("OO"), L(child), L(parent)]));
  const op = (child: number, parent: number, prop: string) => links.push(rec("C", [S("OP"), L(child), L(parent), S(prop)]));
  const tag = (name: string, kind: string) => S(`${name}\0\x01${kind}`);

  // Texturas: cada imagem entra uma vez, dentro do arquivo.
  const textures = new Map<Pic, number>();
  const texture = (p: Pic): number => {
    const hit = textures.get(p);
    if (hit) return hit;
    const [tex, video] = [next(), next()];
    const [name, file] = [p.name.replace(/\.\w+$/, ""), `${base}_${p.name}`];
    objects.push(
      rec("Texture", [L(tex), tag(name, "Texture"), S("")], [
        rec("Type", [S("TextureVideoClip")]),
        rec("Version", [I(202)]),
        rec("TextureName", [tag(name, "Texture")]),
        props70(P.enum("CurrentTextureBlendMode", 0), P.bool("UseMaterial", true), P.enum("WrapModeU", 0), P.enum("WrapModeV", 0)),
        rec("Media", [tag(name, "Video")]),
        rec("FileName", [S(file)]),
        rec("RelativeFilename", [S(file)]),
        rec("ModelUVTranslation", [D(0), D(0)]),
        rec("ModelUVScaling", [D(1), D(1)]),
        rec("Texture_Alpha_Source", [S("None")]),
        rec("Cropping", [I(0), I(0), I(0), I(0)]),
      ]),
      rec("Video", [L(video), tag(name, "Video"), S("Clip")], [
        rec("Type", [S("Clip")]),
        props70(P.text("Path", file)),
        rec("UseMipMap", [I(0)]),
        rec("Filename", [S(file)]),
        rec("RelativeFilename", [S(file)]),
        rec("Content", [["R", p.bytes]]),
      ]),
    );
    oo(video, tex);
    textures.set(p, tex);
    return tex;
  };

  // Materiais: as cores do jeito antigo, pra qualquer programa, e os valores de hoje (metal e aspereza) no jeito do Physical Material do 3ds Max,
  // que Godot e Unity leem.
  const materials = model.materials.map((m, i) => {
    const me = next();
    const p = pics[i];
    const [rough, metal, opacity] = [p.roughValue, p.metalValue, m.alpha === "BLEND" ? m.color[3] : 1];
    const color = p.color ? [1, 1, 1] : m.color;
    const glow = p.emissive ? [1, 1, 1] : m.emissive;
    const lit = m.emissive.some((c) => c > 0);
    const strength = lit ? m.strength : 0;
    const max = "3dsMax|Parameters|";
    objects.push(
      rec("Material", [L(me), tag(m.name, "Material"), S("")], [
        rec("Version", [I(102)]),
        // "unknown" é o que o 3ds Max grava; com "Phong", a Godot ignora metal e aspereza.
        rec("ShadingModel", [S("unknown")]),
        rec("MultiLayer", [I(0)]),
        props70(
          P.color("DiffuseColor", color),
          P.number("DiffuseFactor", 1, "A"),
          P.color("AmbientColor", [0, 0, 0]),
          P.number("AmbientFactor", 0, "A"),
          P.color("EmissiveColor", lit ? glow : [0, 0, 0]),
          P.number("EmissiveFactor", strength, "A"),
          P.color("SpecularColor", [1, 1, 1]),
          P.number("SpecularFactor", 0.25, "A"),
          P.number("Shininess", ((1 - rough) * 10) ** 2, "A"),
          P.number("ShininessExponent", ((1 - rough) * 10) ** 2, "A"),
          P.color("ReflectionColor", [1, 1, 1]),
          P.number("ReflectionFactor", metal, "A"),
          P.color("TransparentColor", [1, 1, 1]),
          P.number("TransparencyFactor", 1 - opacity, "A"),
          P.number("Opacity", opacity, "A"),
          P.int("3dsMax|ClassIDa", 0x3d6b1cec),
          P.int("3dsMax|ClassIDb", 0xdeadc001 | 0),
          P.int("3dsMax|SuperClassID", 3072),
          P.float(`${max}base_weight`, 1),
          P.rgba(`${max}base_color`, [...color.slice(0, 3), opacity]),
          P.float(`${max}reflectivity`, 1),
          P.float(`${max}roughness`, rough),
          P.bool(`${max}roughness_inv`, false),
          P.float(`${max}metalness`, metal),
          P.float(`${max}transparency`, 1 - opacity),
          P.float(`${max}emission`, strength),
          P.rgba(`${max}emit_color`, lit ? glow.slice(0, 3) : [0, 0, 0]),
        ),
      ]),
    );
    const wire = (pic: Pic | undefined, old: string | null, now: string) => {
      if (!pic) return;
      const t = texture(pic);
      if (old) op(t, me, old);
      op(t, me, max + now);
    };
    wire(p.color, "DiffuseColor", "base_color_map");
    wire(p.normal, "NormalMap", "bump_map");
    wire(p.rough, null, "roughness_map");
    wire(p.metal, null, "metalness_map");
    if (lit) wire(p.emissive, "EmissiveColor", "emit_color_map");
    return me;
  });

  // Malhas: pontos repetidos viram um só, com a normal e a textura guardadas por canto de face.
  const meshes = model.meshes.map((mesh) => {
    const used: number[] = [];
    const total = mesh.prims.reduce((n, p) => n + p.position.length / 3, 0);
    const corners = mesh.prims.reduce((n, p) => n + p.index.length, 0);
    const skinned = mesh.prims.some((p) => p.joints);
    const [position, uv] = [new Float32Array(total * 3), new Float32Array(total * 2)];
    const [joints, weights] = [new Float32Array(skinned ? total * 4 : 0), new Float32Array(skinned ? total * 4 : 0)];
    const [polygon, uvIndex] = [new Int32Array(corners), new Int32Array(corners)];
    const normals = new Float32Array(corners * 3);
    const slot = new Int32Array(corners / 3);
    const source = new Int32Array(corners);
    const hasUV = mesh.prims.some((p) => p.uv);
    let [at, c] = [0, 0];
    for (const p of mesh.prims) {
      position.set(p.position, at * 3);
      const flat = bakedUV(p, model.materials[p.material]);
      if (flat) uv.set(flat, at * 2);
      if (p.joints && p.weights) {
        joints.set(p.joints, at * 4);
        weights.set(p.weights, at * 4);
      }
      if (!used.includes(p.material)) used.push(p.material);
      const s = used.indexOf(p.material);
      for (let k = 0; k < p.index.length; k++, c++) {
        const v = p.index[k];
        source[c] = v + at;
        if (p.normal) for (let q = 0; q < 3; q++) normals[c * 3 + q] = p.normal[v * 3 + q];
        if (k % 3 === 0) slot[c / 3] = s;
      }
      at += p.position.length / 3;
    }
    const points = dedupe(total, { data: position, size: 3 }, ...(skinned ? [{ data: joints, size: 4 }, { data: weights, size: 4 }] : []));
    const coords = hasUV ? dedupe(total, { data: uv, size: 2 }) : null;
    for (let k = 0; k < corners; k++) {
      const v = points.map[source[k]];
      polygon[k] = k % 3 === 2 ? ~v : v;
      if (coords) uvIndex[k] = coords.map[source[k]];
    }
    const pickList = (first: Uint32Array, data: Float32Array, size: number) => {
      const out = new Float64Array(first.length * size);
      first.forEach((from, to) => {
        for (let q = 0; q < size; q++) out[to * size + q] = data[from * size + q];
      });
      return out;
    };
    const geo = next();
    const many = used.length > 1;
    const layer = (type: string) => rec("LayerElement", [], [rec("Type", [S(type)]), rec("TypedIndex", [I(0)])]);
    objects.push(
      rec("Geometry", [L(geo), tag(mesh.name, "Geometry"), S("Mesh")], [
        props70(),
        rec("GeometryVersion", [I(124)]),
        rec("Vertices", [["d", pickList(points.first, position, 3)]]),
        rec("PolygonVertexIndex", [["i", polygon]]),
        rec("LayerElementNormal", [I(0)], [
          rec("Version", [I(101)]),
          rec("Name", [S("")]),
          rec("MappingInformationType", [S("ByPolygonVertex")]),
          rec("ReferenceInformationType", [S("Direct")]),
          rec("Normals", [["d", normals]]),
        ]),
        ...(coords
          ? [
              rec("LayerElementUV", [I(0)], [
                rec("Version", [I(101)]),
                rec("Name", [S("UVMap")]),
                rec("MappingInformationType", [S("ByPolygonVertex")]),
                rec("ReferenceInformationType", [S("IndexToDirect")]),
                rec("UV", [["d", pickList(coords.first, uv, 2)]]),
                rec("UVIndex", [["i", uvIndex]]),
              ]),
            ]
          : []),
        rec("LayerElementMaterial", [I(0)], [
          rec("Version", [I(101)]),
          rec("Name", [S("")]),
          rec("MappingInformationType", [S(many ? "ByPolygon" : "AllSame")]),
          rec("ReferenceInformationType", [S("IndexToDirect")]),
          rec("Materials", [["i", many ? slot : [0]]]),
        ]),
        rec("Layer", [I(0)], [rec("Version", [I(100)]), layer("LayerElementNormal"), ...(coords ? [layer("LayerElementUV")] : []), layer("LayerElementMaterial")]),
      ]),
    );
    const influence = skinned ? points.first : null;
    return { geo, used, influence, joints, weights };
  });

  // Objetos da cena.
  const bones = new Set(model.skins.flatMap((s) => s.joints));
  const nodeIds = new Map<number, number>();
  for (const i of model.order) {
    const n = model.nodes[i];
    const me = next();
    nodeIds.set(i, me);
    const kind = bones.has(i) ? "LimbNode" : n.mesh !== undefined ? "Mesh" : n.light ? "Light" : "Null";
    const q = n.quaternion.clone();
    // A luz do .fbx aponta pra baixo (-Y); a do .glb, pra frente (-Z).
    if (n.light) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
    objects.push(
      rec("Model", [L(me), tag(n.name, "Model"), S(kind)], [
        rec("Version", [I(232)]),
        props70(P.bool("RotationActive", true), P.enum("InheritType", 1), P.int("DefaultAttributeIndex", 0), P.lcl("Lcl Translation", n.position.toArray()), P.lcl("Lcl Rotation", euler(q)), P.lcl("Lcl Scaling", n.scale.toArray())),
        rec("MultiLayer", [I(0)]),
        rec("MultiTake", [I(0)]),
        rec("Shading", [["C", 1]]),
        rec("Culling", [S("CullingOff")]),
      ]),
    );
    oo(me, n.parent >= 0 ? nodeIds.get(n.parent)! : 0);
    if (bones.has(i) || kind === "Null") {
      const attr = next();
      objects.push(
        rec("NodeAttribute", [L(attr), tag(n.name, "NodeAttribute"), S(kind)], [
          rec("TypeFlags", [S(kind === "Null" ? "Null" : "Skeleton")]),
          props70(P.double("Size", kind === "Null" ? 1 : 0.05)),
        ]),
      );
      oo(attr, me);
    }
    if (n.light) {
      const attr = next();
      const l = n.light;
      objects.push(
        rec("NodeAttribute", [L(attr), tag(n.name, "NodeAttribute"), S("Light")], [
          rec("TypeFlags", [S("Light")]),
          rec("GeometryVersion", [I(124)]),
          props70(
            P.enum("LightType", l.type === "point" ? 0 : l.type === "directional" ? 1 : 2),
            P.bool("CastLight", true),
            P.color("Color", l.color.map(toSrgb)),
            P.number("Intensity", l.intensity * 100, "A"),
            P.enum("DecayType", l.type === "directional" ? 0 : 2),
            P.number("InnerAngle", l.inner * 2 * DEG, "A"),
            P.number("OuterAngle", l.outer * 2 * DEG, "A"),
            P.bool("EnableFarAttenuation", l.range !== undefined),
            P.double("FarAttenuationEnd", l.range ?? 0),
            P.bool("CastShadows", false),
          ),
        ]),
      );
      oo(attr, me);
    }
    if (n.mesh !== undefined) {
      oo(meshes[n.mesh].geo, me);
      for (const m of meshes[n.mesh].used) oo(materials[m], me);
    }
  }

  // Pele: um Cluster por osso, com os pontos que ele puxa.
  for (const i of model.order) {
    const n = model.nodes[i];
    if (n.mesh === undefined || n.skin === undefined) continue;
    const mesh = meshes[n.mesh];
    const skin = model.skins[n.skin];
    if (!mesh.influence) continue;
    const pulls = skin.joints.map(() => ({ index: [] as number[], weight: [] as number[] }));
    mesh.influence.forEach((from, to) => {
      for (let w = 0; w < 4; w++) {
        const weight = mesh.weights[from * 4 + w];
        if (!(weight > 0)) continue;
        const pull = pulls[mesh.joints[from * 4 + w]];
        if (pull.index[pull.index.length - 1] === to) pull.weight[pull.weight.length - 1] += weight;
        else {
          pull.index.push(to);
          pull.weight.push(weight);
        }
      }
    });
    const deformer = next();
    objects.push(rec("Deformer", [L(deformer), tag(n.name, "Deformer"), S("Skin")], [rec("Version", [I(101)]), rec("Link_DeformAcuracy", [D(50)]), rec("SkinningType", [S("Linear")])]));
    oo(deformer, mesh.geo);
    const bind: Rec[] = [rec("PoseNode", [], [rec("Node", [L(nodeIds.get(i)!)]), rec("Matrix", [["d", n.world.elements]])])];
    skin.joints.forEach((j, k) => {
      const rest = skin.inverse[k].clone().invert().premultiply(n.world);
      bind.push(rec("PoseNode", [], [rec("Node", [L(nodeIds.get(j)!)]), rec("Matrix", [["d", rest.elements]])]));
      const cluster = next();
      objects.push(
        rec("Deformer", [L(cluster), tag(model.nodes[j].name, "SubDeformer"), S("Cluster")], [
          rec("Version", [I(100)]),
          rec("UserData", [S(""), S("")]),
          ...(pulls[k].index.length ? [rec("Indexes", [["i", pulls[k].index]]), rec("Weights", [["d", pulls[k].weight]])] : []),
          rec("Transform", [["d", skin.inverse[k].elements]]),
          rec("TransformLink", [["d", rest.elements]]),
        ]),
      );
      oo(cluster, deformer);
      oo(nodeIds.get(j)!, cluster);
    });
    objects.push(rec("Pose", [L(next()), tag(n.name, "Pose"), S("BindPose")], [rec("Type", [S("BindPose")]), rec("Version", [I(100)]), rec("NbPoseNodes", [I(bind.length)]), ...bind]));
  }

  // Animações.
  const takes: Rec[] = [];
  const ticks = (t: number) => Math.round(t * SECOND);
  for (const a of model.animations) {
    const [stack, layer] = [next(), next()];
    const stop = ticks(a.duration);
    objects.push(
      rec("AnimationStack", [L(stack), tag(a.name, "AnimStack"), S("")], [props70(P.time("LocalStart", 0), P.time("LocalStop", stop), P.time("ReferenceStart", 0), P.time("ReferenceStop", stop))]),
      rec("AnimationLayer", [L(layer), tag(a.name, "AnimLayer"), S("")]),
    );
    oo(layer, stack);
    takes.push(rec("Take", [S(a.name)], [rec("FileName", [S(`${a.name}.tak`)]), rec("LocalTime", [L(0), L(stop)]), rec("ReferenceTime", [L(0), L(stop)])]));
    for (const c of a.channels) {
      const target = nodeIds.get(c.node);
      if (target === undefined || !c.times.length) continue;
      const keys = channelKeys(c);
      const [short, long] = { translation: ["T", "Lcl Translation"], rotation: ["R", "Lcl Rotation"], scale: ["S", "Lcl Scaling"] }[c.path];
      const node = next();
      objects.push(rec("AnimationCurveNode", [L(node), tag(short, "AnimCurveNode"), S("")], [props70(...["X", "Y", "Z"].map((x, k) => P.number(`d|${x}`, keys.values[0][k], "A")))]));
      oo(node, layer);
      op(node, target, long);
      ["X", "Y", "Z"].forEach((axis, k) => {
        let [times, values] = [keys.times.map(ticks), keys.values.map((v) => v[k])];
        // Eixo que não se mexe não precisa de todos os quadros.
        if (values.every((v) => Math.abs(v - values[0]) < 1e-6) && times.length > 2) [times, values] = [[times[0], times[times.length - 1]], [values[0], values[0]]];
        const curve = next();
        objects.push(
          rec("AnimationCurve", [L(curve), tag("", "AnimCurve"), S("")], [
            rec("Default", [D(values[0])]),
            rec("KeyVer", [I(4008)]),
            rec("KeyTime", [["l", times]]),
            rec("KeyValueFloat", [["f", values]]),
            // 2 = degrau, 4 = linha reta.
            rec("KeyAttrFlags", [["i", [c.step ? 2 : 4]]]),
            rec("KeyAttrDataFloat", [["f", [0, 0, 0, 0]]]),
            rec("KeyAttrRefCount", [["i", [times.length]]]),
          ]),
        );
        op(curve, node, `d|${axis}`);
      });
    }
  }

  const counts = new Map<string, number>();
  for (const o of objects) counts.set(o.name, (counts.get(o.name) ?? 0) + 1);
  const now = new Date();
  const longest = Math.max(0, ...model.animations.map((a) => ticks(a.duration)));
  const top: Rec[] = [
    rec("FBXHeaderExtension", [], [
      rec("FBXHeaderVersion", [I(1003)]),
      rec("FBXVersion", [I(VERSION)]),
      rec("EncryptionType", [I(0)]),
      rec("CreationTimeStamp", [], [
        rec("Version", [I(1000)]),
        ...([["Year", now.getFullYear()], ["Month", now.getMonth() + 1], ["Day", now.getDate()], ["Hour", now.getHours()], ["Minute", now.getMinutes()], ["Second", now.getSeconds()], ["Millisecond", 0]] as [string, number][]).map(([n, v]) => rec(n, [I(v)])),
      ]),
      rec("Creator", [S("CreatorOnAI")]),
    ]),
    rec("FileId", [["R", Uint8Array.from(FILE_ID)]]),
    rec("CreationTime", [S("1970-01-01 10:00:00:000")]),
    rec("Creator", [S("CreatorOnAI")]),
    rec("GlobalSettings", [], [
      rec("Version", [I(1000)]),
      props70(
        P.int("UpAxis", 1), P.int("UpAxisSign", 1), P.int("FrontAxis", 2), P.int("FrontAxisSign", 1), P.int("CoordAxis", 0), P.int("CoordAxisSign", 1), P.int("OriginalUpAxis", 1), P.int("OriginalUpAxisSign", 1),
        P.double("UnitScaleFactor", 100), P.double("OriginalUnitScaleFactor", 100), P.enum("TimeMode", 6), P.time("TimeSpanStart", 0), P.time("TimeSpanStop", longest || SECOND),
      ),
    ]),
    rec("Documents", [], [rec("Count", [I(1)]), rec("Document", [L(999999), S("Scene"), S("Scene")], [props70(P.text("ActiveAnimStackName", model.animations[0]?.name ?? "")), rec("RootNode", [L(0)])])]),
    rec("References"),
    rec("Definitions", [], [rec("Version", [I(100)]), rec("Count", [I(objects.length + 1)]), rec("ObjectType", [S("GlobalSettings")], [rec("Count", [I(1)])]), ...[...counts].map(([n, v]) => rec("ObjectType", [S(n)], [rec("Count", [I(v)])]))]),
    rec("Objects", [], objects),
    rec("Connections", [], links),
    rec("Takes", [], [rec("Current", [S(model.animations[0]?.name ?? "")]), ...takes]),
  ];
  return [{ name: "", data: await encode(top) }];
}
