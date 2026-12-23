import * as THREE from "three";
import { packScene } from "./changes.js";
import { boxUV } from "./meshops.js";

// Converter uma malha pesada pra JSON custa caro, e a cena é convertida a cada mudança (desfazer e janela).
// Malha que não mudou devolve o mesmo JSON de antes: fica rápido e o histórico não guarda cópias repetidas.
interface Entry {
  attrs: unknown[];
  versions: number[];
  json: any;
}
const cache = new WeakMap<THREE.BufferGeometry, Entry>();

function parts(geo: THREE.BufferGeometry) {
  const list = Object.values(geo.attributes) as THREE.BufferAttribute[];
  if (geo.index) list.push(geo.index);
  return { attrs: list as unknown[], versions: list.map((a) => a.version ?? 0) };
}

// A lista de números é a própria lista da malha, sem cópia: nenhuma ferramenta muda uma malha que já está na cena,
// todas trocam por outra. No arquivo do projeto sai como sempre.
const packed = new WeakMap<object, { version: number; json: any }>();
function pack(attr: THREE.BufferAttribute): any {
  const hit = packed.get(attr);
  if (hit && hit.version === attr.version) return hit.json;
  // Pedaço de um arquivo maior ganha lista própria: mandar o pedaço levaria o arquivo inteiro junto.
  const array = attr.array.byteLength === attr.array.buffer.byteLength ? attr.array : attr.array.slice();
  if (!Object.hasOwn(array, "toJSON")) Object.defineProperty(array, "toJSON", { value: () => Array.from(array) });
  const json = { itemSize: attr.itemSize, type: array.constructor.name, array, normalized: attr.normalized, name: attr.name, usage: attr.usage, gpuType: attr.gpuType };
  packed.set(attr, { version: attr.version, json });
  return json;
}
// Forma pronta que foi virada ou movida (plano, contorno) já não é só as medidas: vale a malha.
const byNumbers = (geo: THREE.BufferGeometry) => !(geo as { parameters?: unknown }).parameters || (geo as { _transformed?: boolean })._transformed === true;
const simple = (geo: THREE.BufferGeometry) =>
  byNumbers(geo) && !Object.keys(geo.morphAttributes).length && Object.values(geo.attributes).every((a) => a.constructor !== THREE.InterleavedBufferAttribute && !("data" in a) && !("meshPerAttribute" in a));

const original = THREE.BufferGeometry.prototype.toJSON;
const plain = THREE.BufferAttribute.prototype.toJSON;

// Os números ficam em lista compacta (4 bytes cada) em vez de lista comum: menos memória e viagem mais rápida até a janela.
function compact(geo: THREE.BufferGeometry): any {
  THREE.BufferAttribute.prototype.toJSON = function (this: THREE.BufferAttribute) {
    return { itemSize: this.itemSize, type: this.array.constructor.name, array: this.array.slice(), normalized: this.normalized };
  } as unknown as typeof plain;
  try {
    const json = original.call(geo) as any;
    if (json.data?.index && geo.index) json.data.index = { type: geo.index.array.constructor.name, array: geo.index.array.slice() };
    return json;
  } finally {
    THREE.BufferAttribute.prototype.toJSON = plain;
  }
}

// Pro arquivo .creator, que é texto: as listas compactas viram listas comuns.
export function plainGeometries<T>(data: T): T {
  const list = (data as any)?.geometries as any[] | undefined;
  if (!list) return data;
  const open = (a: any) => (a && ArrayBuffer.isView(a.array) ? { ...a, array: Array.from(a.array as Float32Array) } : a);
  const all = (o: any) => o && Object.fromEntries(Object.entries(o).map(([k, a]) => [k, Array.isArray(a) ? a.map(open) : open(a)]));
  const geometries = list.map((g) => (g.data ? { ...g, data: { ...g.data, attributes: all(g.data.attributes), ...(g.data.index ? { index: open(g.data.index) } : {}), ...(g.data.morphAttributes ? { morphAttributes: all(g.data.morphAttributes) } : {}) } } : g));
  return { ...data, geometries };
}
THREE.BufferGeometry.prototype.toJSON = function (this: THREE.BufferGeometry) {
  const now = parts(this);
  const hit = cache.get(this);
  if (hit && hit.json.uuid === this.uuid && hit.attrs.length === now.attrs.length && hit.attrs.every((a, i) => a === now.attrs[i] && hit.versions[i] === now.versions[i])) return hit.json;
  let json: any;
  if (simple(this)) {
    const data: any = { attributes: Object.fromEntries(Object.entries(this.attributes).map(([k, a]) => [k, pack(a as THREE.BufferAttribute)])) };
    // Estas sempre foram gravadas só com os números, sem os outros campos.
    if ((this as { parameters?: unknown }).parameters) for (const k in data.attributes) data.attributes[k] = (({ itemSize, type, array, normalized }) => ({ itemSize, type, array, normalized }))(data.attributes[k]);
    if (this.index) data.index = { type: this.index.array.constructor.name, array: pack(this.index).array };
    if (this.groups.length) data.groups = this.groups.map((g) => ({ ...g }));
    if (this.boundingSphere) data.boundingSphere = this.boundingSphere.toJSON();
    json = { metadata: { version: 4.7, type: "BufferGeometry", generator: "BufferGeometry.toJSON" }, uuid: this.uuid, type: (this as { parameters?: unknown }).parameters ? "BufferGeometry" : this.type, name: this.name, data };
    if (Object.keys(this.userData).length) json.userData = this.userData;
  } else json = compact(this);
  cache.set(this, { ...now, json });
  alive.set(json, new WeakRef(this));
  return json;
} as typeof original;

// Quanto a malha ocupa no histórico.
export function geometryBytes(json: any): number {
  let n = 0;
  const add = (a: any) => (n += a?.array?.byteLength ?? (a?.array?.length ?? 0) * 8);
  Object.values(json.data?.attributes ?? {}).forEach(add);
  Object.values(json.data?.morphAttributes ?? {}).forEach((list) => (list as unknown[]).forEach(add));
  add(json.data?.index);
  return n;
}

// Malha de um ponto do histórico, com as mesmas listas de números do JSON.
const alive = new WeakMap<object, WeakRef<THREE.BufferGeometry>>();
const loader = new THREE.ObjectLoader();
export function geometryFrom(json: any): THREE.BufferGeometry {
  const known = alive.get(json)?.deref();
  if (known && known.toJSON() === json) return known;
  let geo: THREE.BufferGeometry;
  if (json.type === "BufferGeometry" && !json.data.morphAttributes) {
    geo = new THREE.BufferGeometry();
    const build = (a: any) => {
      const attr = new THREE.BufferAttribute(a.array, a.itemSize ?? 1, a.normalized);
      if (a.name !== undefined) attr.name = a.name;
      if (a.usage !== undefined) attr.setUsage(a.usage);
      if (a.gpuType !== undefined) attr.gpuType = a.gpuType;
      return attr;
    };
    if (json.data.index) geo.setIndex(build(json.data.index));
    for (const [k, a] of Object.entries(json.data.attributes)) geo.setAttribute(k, build(a));
    for (const g of json.data.groups ?? []) geo.addGroup(g.start, g.count ?? Infinity, g.materialIndex);
    if (json.data.boundingSphere) geo.boundingSphere = new THREE.Sphere().fromJSON(json.data.boundingSphere);
    geo.uuid = json.uuid;
    if (json.name !== undefined) geo.name = json.name;
    if (json.userData) geo.userData = json.userData;
  } else {
    geo = ((loader as any).parseGeometries([json], {}) as Record<string, THREE.BufferGeometry>)[json.uuid];
    // Forma simples guarda só as medidas; o encaixe da textura em metros é refeito.
    if (json.type !== "BufferGeometry") boxUV(geo);
  }
  cache.set(geo, { ...parts(geo), json });
  alive.set(json, new WeakRef(geo));
  return geo;
}

// Cópia de uma malha com as mesmas listas de números da original. É seguro pelo mesmo motivo de "pack":
// quem edita uma peça cria listas novas, e trocar um atributo da cópia não mexe na original.
export function twin<T extends THREE.BufferGeometry>(geo: T): T {
  const { attributes, index } = geo;
  geo.attributes = {};
  geo.index = null;
  let out: T;
  try {
    out = geo.clone();
  } finally {
    geo.attributes = attributes;
    geo.index = index;
  }
  for (const [k, a] of Object.entries(attributes)) out.attributes[k] = a;
  out.index = index;
  return out;
}

// Projeto aberto: peças iguais dividem as mesmas listas em vez de cada uma ter a sua.
export function shareLists(root: THREE.Object3D) {
  const seen = new Map<string, ArrayLike<number>[]>();
  const done = new Set<unknown>();
  const once = (a: THREE.BufferAttribute) => {
    if (done.has(a) || !ArrayBuffer.isView(a.array) || a.array.byteLength !== a.array.buffer.byteLength) return;
    done.add(a);
    const list = a.array;
    const raw = new Uint8Array(list.buffer);
    const words = new Uint32Array(list.buffer, 0, raw.length >> 2);
    let h = 2166136261;
    for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words[i], 16777619);
    const key = `${list.constructor.name} ${list.length} ${h}`;
    const same = seen.get(key) ?? [];
    // Compara os bytes: 0 e -0 são números iguais, mas não são o mesmo arquivo.
    const hit = same.find((b) => Buffer.compare(raw, new Uint8Array((b as Float32Array).buffer as ArrayBuffer)) === 0);
    if (hit) a.array = hit as typeof a.array;
    else seen.set(key, [...same, list]);
  };
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    for (const a of Object.values(o.geometry.attributes)) if ((a as THREE.BufferAttribute).isBufferAttribute) once(a as THREE.BufferAttribute);
    if (o.geometry.index) once(o.geometry.index);
  });
}

// Deixa na cena só o que a janela ainda não tem. "sent" vazio = janela nova, que recebe tudo.
export function onlyNew(data: any, sent: Map<string, unknown>): { data: any; sent: Map<string, unknown> } {
  const last = sent.get("cena") as any;
  // Imagens de modelo importado também só vão uma vez.
  const pictures = Object.entries(data.pictures ?? {});
  const now = { ...data, pictures: Object.fromEntries(pictures.filter(([id, p]) => sent.get(`imagem ${id}`) !== p)) };
  return { data: last ? packScene(now, last) : now, sent: new Map([["cena", now] as [string, unknown], ...pictures.map(([id, p]) => [`imagem ${id}`, p] as [string, unknown])]) };
}
