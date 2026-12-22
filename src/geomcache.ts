import * as THREE from "three";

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
  const json = compact(this);
  cache.set(this, { ...now, json });
  return json;
} as typeof original;

// Malhas lidas de um ponto do histórico já têm o JSON pronto.
export function seedGeometryJson(root: THREE.Object3D, data: any) {
  const byId = new Map<string, any>((data?.geometries ?? []).map((g: any) => [g.uuid, g]));
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const json = byId.get(o.geometry.uuid);
    if (json) cache.set(o.geometry, { ...parts(o.geometry), json });
  });
}

// Troca as malhas que a janela já tem por um aviso curto. Devolve a cena leve e a lista do que a janela passa a ter.
export function onlyNew(data: any, sent: Map<string, unknown>): { data: any; sent: Map<string, unknown> } {
  const list = (data.geometries ?? []) as any[];
  // Imagens de modelo importado também só vão uma vez.
  const pictures = Object.entries(data.pictures ?? {});
  return {
    data: { ...data, geometries: list.map((g) => (sent.get(g.uuid) === g ? { uuid: g.uuid, known: true } : g)), pictures: Object.fromEntries(pictures.filter(([id, p]) => sent.get(`imagem ${id}`) !== p)) },
    sent: new Map([...list.map((g) => [g.uuid, g] as [string, unknown]), ...pictures.map(([id, p]) => [`imagem ${id}`, p] as [string, unknown])]),
  };
}
