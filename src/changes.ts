// O que vai pra janela a cada mudança: só os objetos, materiais e malhas que ela ainda não tem.
// packScene roda no app, com a cena inteira na mão; unpackScene roda na janela e remonta a mesma cena.
// Sem nada guardado de antes (janela nova), a cena vai inteira, no formato de sempre.

type Node = Record<string, any>;
// Lista: [de, quantos] = trecho igual ao da lista de antes; { item } = novo.
type Item = [number, number] | { item: any };
export interface Packed {
  changes: true;
  object: any;
  lists: Record<string, Item[] | null>;
  rest: Record<string, any>;
  // Imagens que a janela ainda não tem, no mesmo lugar em que vêm na cena inteira.
  pictures?: Record<string, any>;
}

const LISTS = ["geometries", "materials", "skeletons", "animations", "shapes"];

export function nodesOf(object: Node | undefined): Map<string, Node> {
  const out = new Map<string, Node>();
  const walk = (o: Node) => {
    out.set(o.uuid, o);
    o.children?.forEach(walk);
  };
  if (object) walk(object);
  return out;
}

function packList(next: any[], last: any[], item: (v: any) => any): Item[] {
  const at = new Map(last.map((v, i) => [v, i]));
  const out: Item[] = [];
  for (const v of next) {
    const i = at.get(v);
    const run = out.at(-1);
    if (i === undefined) out.push({ item: item(v) });
    else if (Array.isArray(run) && run[0] + run[1] === i) run[1]++;
    else out.push([i, 1]);
  }
  return out;
}
const unpackList = (items: Item[], last: any[], item: (v: any) => any): any[] => items.flatMap((x) => (Array.isArray(x) ? last.slice(x[0], x[0] + x[1]) : [item(x.item)]));

// Campos que mudaram e campos que sumiram.
function diff(next: Node, last: Node, skip: string): [Node, string[]] {
  const set: Node = {};
  for (const k of Object.keys(next)) if (k !== skip && k !== "children" && next[k] !== last[k]) set[k] = next[k];
  return [set, Object.keys(last).filter((k) => k !== "children" && !(k in next))];
}

export function packScene(next: any, last: any): Packed {
  const before = nodesOf(last.object);
  const node = (o: Node): any => {
    const old = before.get(o.uuid);
    if (old === o) return { same: o.uuid };
    if (!old) return { full: o.children ? { ...o, children: undefined } : o, ...(o.children ? { children: o.children.map((c: Node) => ({ item: node(c) })) } : {}) };
    const [set, gone] = diff(o, old, "userData");
    const data = o.userData && old.userData ? diff(o.userData, old.userData, "") : null;
    if (o.userData && !old.userData) set.userData = o.userData;
    return { from: o.uuid, set, gone, data, children: o.children === old.children ? null : packList(o.children ?? [], old.children ?? [], node) };
  };
  const lists: Packed["lists"] = {};
  const rest: Node = {};
  for (const [k, v] of Object.entries(next)) {
    if (k === "object" || k === "pictures") continue;
    if (LISTS.includes(k)) lists[k] = v === last[k] ? null : packList(v as any[], last[k] ?? [], (x) => x);
    else rest[k] = v;
  }
  return { changes: true, object: node(next.object), lists, rest, pictures: next.pictures };
}

// Devolve a cena remontada. As malhas repetidas ficam só com o número: a janela já tem.
export function unpackScene(packed: Packed, last: any): any {
  if (!last) throw new Error("A cena inteira não chegou na janela");
  const before = nodesOf(last.object);
  const node = (p: any): Node => {
    if (p.same) return before.get(p.same)!;
    if (p.full) {
      const { children: _, ...o } = p.full;
      if (p.children) o.children = p.children.map((c: { item: any }) => node(c.item));
      return o;
    }
    const old = before.get(p.from)!;
    const o: Node = { ...old, ...p.set };
    if (p.data) {
      o.userData = { ...old.userData, ...p.data[0] };
      for (const k of p.data[1]) delete o.userData[k];
    }
    for (const k of p.gone) delete o[k];
    if (p.children) o.children = unpackList(p.children, old.children ?? [], node);
    if (!o.children?.length) delete o.children;
    return o;
  };
  const out: any = { ...packed.rest, pictures: packed.pictures };
  for (const [k, items] of Object.entries(packed.lists)) out[k] = items ? unpackList(items, last[k] ?? [], (x) => x) : last[k];
  out.object = node(packed.object);
  return out;
}

// Cópia da receita pra janela usar: ela mexe nos dados das peças, e a guardada tem que ficar como veio.
function own(v: any): any {
  if (!v || typeof v !== "object" || ArrayBuffer.isView(v)) return v;
  if (Array.isArray(v)) return v.length > 2000 ? v : v.map(own);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, own(x)]));
}
const usable = (o: Node): Node => ({ ...o, ...(o.userData ? { userData: own(o.userData) } : {}), ...(o.children ? { children: o.children.map(usable) } : {}) });

let held: any = null;
// Na janela: aceita a cena inteira ou só as mudanças e devolve sempre a cena inteira.
export function receiveScene(data: any): any {
  const full = data.changes ? unpackScene(data, held) : data;
  held = { ...full, pictures: undefined, geometries: full.geometries?.map((g: any) => ({ uuid: g.uuid, known: true })) };
  return { ...full, object: usable(full.object), materials: full.materials?.map(usable) };
}
