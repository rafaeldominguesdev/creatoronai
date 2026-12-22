import * as THREE from "three";
import { Bvh } from "./bvh.js";
import { compact, ekey, faceRings, selectedVertices, type EditResult, type Selection, type Topology } from "./topology.js";

// Modo de edição, segunda parte: faca, ligar vértices, deslizar aresta, dissolver, ponte e aumentar a seleção.
// Usado pela IA (edit_mesh) e pela janela, com os mesmos números de vértice, aresta e face.

type Rings = number[][];

const vec = (pos: ArrayLike<number>, i: number) => new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);

function sizeOf(pos: ArrayLike<number>): number {
  const box = new THREE.Box3();
  for (let i = 0; i < pos.length / 3; i++) box.expandByPoint(vec(pos, i));
  return box.isEmpty() ? 1 : box.getSize(new THREE.Vector3()).length();
}

// Normal de um contorno, na conta de Newell (serve pra polígono de qualquer forma).
function ringNormal(pos: ArrayLike<number>, ring: number[]): THREE.Vector3 {
  const n = new THREE.Vector3();
  const o = vec(pos, ring[0]);
  for (let i = 1; i < ring.length - 1; i++) n.add(vec(pos, ring[i]).sub(o).cross(vec(pos, ring[i + 1]).sub(o)));
  return n;
}

// Desenho plano de uma face: eixos e coordenadas 2D dos vértices, anti-horário visto de fora.
function flatten(pos: ArrayLike<number>, n: THREE.Vector3) {
  const u = new THREE.Vector3(Math.abs(n.x) < 0.9 ? 1 : 0, Math.abs(n.x) < 0.9 ? 0 : 1, 0).cross(n).normalize();
  const w = n.clone().cross(u);
  return (v: number) => {
    const p = vec(pos, v);
    return new THREE.Vector2(p.dot(u), p.dot(w));
  };
}

const cross2 = (a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const area2 = (l: THREE.Vector2[]) => l.reduce((s, p, i) => s + p.x * l[(i + 1) % l.length].y - l[(i + 1) % l.length].x * p.y, 0) / 2;

function insideRings(p: THREE.Vector2, rings: THREE.Vector2[][]): boolean {
  let odd = false;
  for (const r of rings)
    for (let i = 0, j = r.length - 1; i < r.length; j = i++)
      if (r[i].y > p.y !== r[j].y > p.y && p.x < ((r[j].x - r[i].x) * (p.y - r[i].y)) / (r[j].y - r[i].y) + r[i].x) odd = !odd;
  return odd;
}

// Triângulos de uma face com contorno e furos. Tenta o leque, que deixa o quadrado como quadrado.
function triangulate(pos: ArrayLike<number>, rings: Rings): number[] {
  const loop = rings[0];
  if (loop.length === 3 && rings.length === 1) return [...loop];
  const n = ringNormal(pos, loop).normalize();
  const at = flatten(pos, n);
  const flat = rings.map((r) => r.map(at));
  if (rings.length === 1) {
    const min = Math.abs(area2(flat[0])) * 1e-7;
    for (let s = 0; s < loop.length; s++) {
      const i = (k: number) => (s + k) % loop.length;
      let ok = true;
      for (let k = 1; k < loop.length - 1 && ok; k++) ok = cross2(flat[0][s], flat[0][i(k)], flat[0][i(k + 1)]) > min;
      if (ok) return Array.from({ length: loop.length - 2 }, (_, k) => [loop[s], loop[i(k + 1)], loop[i(k + 2)]]).flat();
    }
  }
  const all = rings.flat();
  const pts = flat.flat();
  return THREE.ShapeUtils.triangulateShape(flat[0].slice(), flat.slice(1).map((r) => r.slice())).flatMap(([a, b, c]) =>
    cross2(pts[a], pts[b], pts[c]) < 0 ? [all[a], all[c], all[b]] : [all[a], all[b], all[c]],
  );
}

// Malha nova: as faces que não mudaram saem como eram; as mudadas viram uma face cada.
function rebuild(t: Topology, pos: number[], changed: Map<number, Rings[]>, extra: Rings[] = []) {
  const tris: number[] = [];
  const group: number[] = [];
  const picked: number[] = [];
  let id = (t.group ?? []).reduce((m, g) => Math.max(m, g), 0);
  const add = (rings: Rings, mark = false) => {
    const own = triangulate(pos, rings);
    id++;
    for (let i = 0; i < own.length; i += 3) {
      if (mark) picked.push(tris.length / 3);
      tris.push(own[i], own[i + 1], own[i + 2]);
      group.push(own.length > 3 ? id : -1);
    }
  };
  for (let f = 0; f < t.faces.length; f++) {
    const next = changed.get(f);
    if (next) next.forEach((r) => add(r));
    else
      for (const tri of t.faces[f]) {
        tris.push(t.tris[tri * 3], t.tris[tri * 3 + 1], t.tris[tri * 3 + 2]);
        group.push(t.group?.[tri] ?? -1);
      }
  }
  extra.forEach((r) => add(r, true));
  return { pos, tris, group, picked };
}

function finish(m: { pos: number[]; tris: number[]; group: number[]; picked: number[] }, verts: Iterable<number>, info: string, faces = false): EditResult {
  if (!m.tris.length) throw new Error("Não sobraria nada da peça");
  const { mesh, remap } = compact(m.pos, m.tris, [], m.group);
  if (faces) return { mesh, selTris: m.picked, info };
  return { mesh, selVerts: [...verts].filter((v) => remap.has(v)).map((v) => remap.get(v)!), info };
}

function edgeFaces(t: Topology): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (let f = 0; f < t.faces.length; f++)
    for (const l of faceRings(t, f))
      for (let i = 0; i < l.length; i++) {
        const k = ekey(l[i], l[(i + 1) % l.length]);
        const list = out.get(k);
        if (list) list.push(f);
        else out.set(k, [f]);
      }
  return out;
}

// Parte uma face pelas linhas dadas (pares de vértices do contorno dela). Anda pelas bordas virando sempre pro lado de dentro.
function splitFace(pos: ArrayLike<number>, rings: Rings, chords: [number, number][]): Rings[] {
  const n = ringNormal(pos, rings[0]).normalize();
  const at = flatten(pos, n);
  const xy = new Map<number, THREE.Vector2>();
  for (const v of rings.flat()) xy.set(v, at(v));
  const out = new Map<number, number[]>();
  const add = (a: number, b: number) => out.set(a, [...(out.get(a) ?? []), b]);
  for (const r of rings) r.forEach((v, i) => add(v, r[(i + 1) % r.length]));
  for (const [a, b] of chords) {
    add(a, b);
    add(b, a);
  }
  const angle = (a: number, b: number) => Math.atan2(xy.get(b)!.y - xy.get(a)!.y, xy.get(b)!.x - xy.get(a)!.x);
  const used = new Set<string>();
  const loops: number[][] = [];
  for (const [from, list] of out)
    for (const to of list) {
      if (used.has(`${from}>${to}`)) continue;
      const loop: number[] = [];
      let [a, b] = [from, to];
      while (!used.has(`${a}>${b}`)) {
        used.add(`${a}>${b}`);
        loop.push(a);
        const back = angle(b, a);
        let best = -1;
        let turn = Infinity;
        for (const c of out.get(b)!) {
          let d = back - angle(b, c);
          while (d <= 1e-9) d += Math.PI * 2;
          if (d < turn) [turn, best] = [d, c];
        }
        [a, b] = [b, best];
      }
      if (loop.length > 2) loops.push(loop);
    }
  const flat = loops.map((l) => l.map((v) => xy.get(v)!));
  const outer = loops.map((_, i) => i).filter((i) => area2(flat[i]) > 0);
  const parts = new Map(outer.map((i) => [i, [loops[i]] as Rings]));
  loops.forEach((l, i) => {
    if (parts.has(i)) return;
    const home = outer.filter((o) => insideRings(flat[i][0], [flat[o]])).sort((a, b) => area2(flat[a]) - area2(flat[b]))[0];
    if (home !== undefined) parts.get(home)!.push(l);
  });
  return [...parts.values()];
}

// Pontos novos no meio de arestas: entram também nas faces vizinhas, pra não abrir fresta.
function insert(rings: Rings, points: Map<string, number>): Rings {
  return rings.map((r) =>
    r.flatMap((v, i) => {
      const p = points.get(ekey(v, r[(i + 1) % r.length]));
      return p === undefined ? [v] : [v, p];
    }),
  );
}

// Linha no espaço da peça, vista de um ponto (o olho): corta só as faces que a linha atravessa.
export interface KnifeLine {
  a: THREE.Vector3;
  b: THREE.Vector3;
  eye: THREE.Vector3;
  through: boolean;
}

// Faca: corta a malha por um plano. Com line, só onde a linha passa: na frente, ou atravessando até o outro lado.
export function knife(t: Topology, s: Selection, plane: { point: THREE.Vector3; normal: THREE.Vector3 } | null, line?: KnifeLine): EditResult {
  const size = sizeOf(t.pos);
  const point = plane?.point ?? line!.eye;
  const normal = (plane ? plane.normal.clone() : line!.b.clone().sub(line!.a).cross(line!.eye.clone().sub(line!.a))).normalize();
  if (normal.lengthSq() < 0.5) throw new Error(plane ? "normal não pode ser zero" : "Os dois pontos da linha são o mesmo, ou estão na direção de quem olha");
  const nv = t.pos.length / 3;
  const side = new Float64Array(nv);
  const eps = size * 1e-5;
  for (let v = 0; v < nv; v++) {
    const d = (t.pos[v * 3] - point.x) * normal.x + (t.pos[v * 3 + 1] - point.y) * normal.y + (t.pos[v * 3 + 2] - point.z) * normal.z;
    side[v] = Math.abs(d) < eps ? 0 : d;
  }
  const only = s.faces?.length ? new Set(s.faces) : null;
  const pos = t.pos.slice();
  const points = new Map<string, number>();
  const temp = new Map<string, THREE.Vector3>();
  const crossing = (a: number, b: number) => {
    const k = ekey(a, b);
    let p = temp.get(k);
    if (!p) {
      const [i, j] = a < b ? [a, b] : [b, a];
      temp.set(k, (p = vec(t.pos, i).lerp(vec(t.pos, j), side[i] / (side[i] - side[j]))));
    }
    return p;
  };

  // Onde um ponto do plano cai na linha, de 0 (a) a 1 (b), visto do olho.
  let where: ((p: THREE.Vector3) => number) | null = null;
  let bvh: Bvh | null = null;
  if (line) {
    const along = line.b.clone().sub(line.a);
    const up = normal.clone().cross(along).normalize();
    const eyeUp = line.eye.clone().sub(line.a).dot(up);
    const eyeAlong = line.eye.clone().sub(line.a).dot(along) / along.lengthSq();
    where = (p) => {
      const q = p.clone().sub(line.a);
      const h = q.dot(up);
      const x = q.dot(along) / along.lengthSq();
      return eyeAlong + ((x - eyeAlong) * eyeUp) / (eyeUp - h || 1e-12);
    };
    if (!line.through) bvh = new Bvh(t.pos, t.tris);
  }

  const touched: number[] = [];
  for (let f = 0; f < t.faces.length; f++) {
    if (only && !only.has(f)) continue;
    const rings = faceRings(t, f);
    let up = false;
    let down = false;
    for (const r of rings) for (const v of r) side[v] > 0 ? (up = true) : side[v] < 0 && (down = true);
    if (!up || !down) continue;
    if (line && where) {
      const on: THREE.Vector3[] = [];
      for (const r of rings)
        r.forEach((v, i) => {
          const w = r[(i + 1) % r.length];
          if (side[v] === 0) on.push(vec(t.pos, v));
          else if (side[v] * side[w] < 0) on.push(crossing(v, w));
        });
      const spots = on.map((p) => ({ p, s: where!(p) })).sort((x, y) => x.s - y.s);
      const [lo, hi] = [spots[0].s, spots.at(-1)!.s];
      const overlap = Math.min(hi, 1) - Math.max(lo, 0);
      if (overlap < 1e-4 * Math.min(1, hi - lo)) continue;
      if (!line.through) {
        const n = ringNormal(t.pos, rings[0]).normalize();
        const mid = (Math.max(lo, 0) + Math.min(hi, 1)) / 2;
        const k = hi - lo > 1e-9 ? (mid - lo) / (hi - lo) : 0.5;
        const p = spots[0].p.clone().lerp(spots.at(-1)!.p, k);
        const dir = p.clone().sub(line.eye);
        const far = dir.length();
        dir.divideScalar(far);
        if (n.dot(dir) >= -1e-6) continue;
        if (bvh!.raycast(line.eye.toArray(), dir.toArray(), far - size * 1e-4, (tri) => t.triFace[tri] !== f)) continue;
      }
    }
    touched.push(f);
    for (const r of rings)
      r.forEach((v, i) => {
        const w = r[(i + 1) % r.length];
        const k = ekey(v, w);
        if (side[v] * side[w] >= 0 || points.has(k)) return;
        points.set(k, pos.length / 3);
        pos.push(...crossing(v, w).toArray());
      });
  }
  if (!touched.length) throw new Error(line ? "A linha não passa por cima da peça. Ligue dois pontos que atravessem a superfície dela" : "O plano não atravessa a peça. Confira point e normal, no espaço da peça (get_mesh mostra os limites)");

  const isCut = new Set(touched);
  const changed = new Map<number, Rings[]>();
  const marked = new Set<number>();
  for (let f = 0; f < t.faces.length; f++) {
    const rings = faceRings(t, f);
    const next = insert(rings, points);
    if (!isCut.has(f)) {
      if (next.some((r, i) => r.length !== rings[i].length)) changed.set(f, [next]);
      continue;
    }
    changed.set(f, cutByLine(pos, next, (v) => v >= nv || side[v] === 0, normal, marked));
  }
  return finish(rebuild(t, pos, changed), marked, `Corte feito em ${touched.length} face(s)`);
}

// Liga os pontos de uma face que estão em cima do corte, dois a dois, por dentro dela.
function cutByLine(pos: number[], rings: Rings, onCut: (v: number) => boolean, normal: THREE.Vector3, marked: Set<number>): Rings[] {
  const n = ringNormal(pos, rings[0]).normalize();
  const dir = n.clone().cross(normal).normalize();
  const on = [...new Set(rings.flat().filter(onCut))].sort((a, b) => vec(pos, a).dot(dir) - vec(pos, b).dot(dir));
  const at = flatten(pos, n);
  const flat = rings.map((r) => r.map(at));
  const beside = new Set(rings.flatMap((r) => r.map((v, i) => ekey(v, r[(i + 1) % r.length]))));
  const chords: [number, number][] = [];
  for (let i = 0; i < on.length - 1; i++) {
    const [a, b] = [on[i], on[i + 1]];
    if (beside.has(ekey(a, b)) || !insideRings(at(a).add(at(b)).multiplyScalar(0.5), flat)) continue;
    chords.push([a, b]);
  }
  for (const [a, b] of chords) marked.add(a).add(b);
  return chords.length ? splitFace(pos, rings, chords) : [rings];
}

// Ligar: uma aresta nova entre dois vértices. Na mesma face ela parte a face; longe, corta em linha reta até lá.
export function connect(t: Topology, s: Selection): EditResult {
  const verts = [...selectedVertices(t, s)];
  if (verts.length !== 2) throw new Error("Escolha 2 vértices pra ligar");
  const [a, b] = verts;
  const key = ekey(a, b);
  if (t.edges.some(([x, y]) => ekey(x, y) === key)) throw new Error(`Os vértices ${a} e ${b} já são ligados por uma aresta`);
  const around = (v: number) => t.faces.map((_, f) => f).filter((f) => faceRings(t, f).some((r) => r.includes(v)));
  const fa = around(a);
  const fb = around(b);
  for (const f of fa.filter((x) => fb.includes(x))) {
    const rings = faceRings(t, f);
    const at = flatten(t.pos, ringNormal(t.pos, rings[0]).normalize());
    const [pa, pb] = [at(a), at(b)];
    const crosses = rings.some((r) =>
      r.some((v, i) => {
        const w = r[(i + 1) % r.length];
        if ([v, w].some((x) => x === a || x === b)) return false;
        const [pv, pw] = [at(v), at(w)];
        return cross2(pa, pb, pv) * cross2(pa, pb, pw) <= 0 && cross2(pv, pw, pa) * cross2(pv, pw, pb) <= 0;
      }),
    );
    if (crosses || !insideRings(pa.clone().add(pb).multiplyScalar(0.5), rings.map((r) => r.map(at)))) continue;
    return finish(rebuild(t, t.pos, new Map([[f, splitFace(t.pos, rings, [[a, b]])]])), [a, b], "Vértices ligados");
  }
  const out = new THREE.Vector3();
  for (const f of [...fa, ...fb]) out.add(ringNormal(t.pos, faceRings(t, f)[0]).normalize());
  if (out.length() < 0.1) throw new Error("Esses vértices estão em lados opostos da peça. Ligue por partes, ou corte com a faca");
  const [pa, pb] = [vec(t.pos, a), vec(t.pos, b)];
  const eye = pa.clone().add(pb).multiplyScalar(0.5).addScaledVector(out.normalize(), sizeOf(t.pos) * 20);
  const r = knife(t, {}, null, { a: pa, b: pb, eye, through: false });
  return { ...r, info: "Vértices ligados com um corte reto entre eles" };
}

// Bordas de um conjunto de faces, em voltas orientadas (a face fica à esquerda). null = as faces só se tocam num ponto.
function outlineOf(t: Topology, faces: number[]): Rings | null {
  const directed = new Set<string>();
  for (const f of faces) for (const r of faceRings(t, f)) r.forEach((v, i) => directed.add(`${v}>${r[(i + 1) % r.length]}`));
  const next = new Map<number, number>();
  for (const k of directed) {
    const [a, b] = k.split(">").map(Number);
    if (directed.has(`${b}>${a}`)) continue;
    if (next.has(a)) return null;
    next.set(a, b);
  }
  const loops: Rings = [];
  while (next.size) {
    const loop: number[] = [];
    let v = next.keys().next().value!;
    while (next.has(v)) {
      loop.push(v);
      const w = next.get(v)!;
      next.delete(v);
      v = w;
    }
    loops.push(loop);
  }
  return loops;
}

// Dissolver: some com os vértices, arestas ou divisões escolhidas sem abrir buraco. As faces em volta viram uma só.
export function dissolve(t: Topology, s: Selection): EditResult {
  const parent = t.faces.map((_, f) => f);
  const root = (f: number): number => (parent[f] === f ? f : (parent[f] = root(parent[f])));
  const join = (list: number[]) => list.forEach((f) => (parent[root(f)] = root(list[0])));
  const near = edgeFaces(t);
  const loose = new Set<number>();
  let what = "";
  if (s.faces?.length) {
    const set = new Set(s.faces);
    for (const list of near.values()) join(list.filter((f) => set.has(f)));
    what = `${set.size} faces juntadas`;
  } else if (s.edges?.length) {
    for (const [a, b] of s.edges) {
      const fs = near.get(ekey(a, b)) ?? [];
      if (fs.length !== 2) throw new Error(`A aresta ${a}-${b} fica na borda: dissolver precisa de uma face de cada lado`);
      join(fs);
      loose.add(a).add(b);
    }
    what = `${s.edges.length} aresta(s) dissolvida(s)`;
  } else if (s.vertices?.length) {
    const set = new Set(s.vertices);
    const held = new Map<number, number[]>();
    t.loops.forEach((_, f) => {
      for (const v of faceRings(t, f).flat()) if (set.has(v)) held.set(v, [...(held.get(v) ?? []), f]);
    });
    for (const [v, fs] of held) {
      // Vértice que só emenda duas arestas sai do contorno; as faces dos dois lados continuam separadas.
      if (t.edges.reduce((n, [a, b]) => n + (a === v || b === v ? 1 : 0), 0) > 2) join(fs);
      loose.add(v);
    }
    what = `${set.size} vértice(s) dissolvido(s)`;
  } else throw new Error("Escolha vértices, arestas ou faces pra dissolver");

  const parts = new Map<number, number[]>();
  t.faces.forEach((_, f) => {
    const r = root(f);
    const list = parts.get(r);
    if (list) list.push(f);
    else parts.set(r, [f]);
  });
  const rings: { f: number; rings: Rings }[] = [];
  const joined = new Set<number>();
  for (const [r, fs] of parts) {
    if (fs.length === 1) {
      rings.push({ f: r, rings: faceRings(t, fs[0]) });
      continue;
    }
    const loops = outlineOf(t, fs);
    if (!loops?.length) throw new Error(loops ? "Isso fecharia a peça inteira numa face só. Escolha menos" : "As faces escolhidas só se encostam por um canto. Escolha faces vizinhas de lado");
    const n = new THREE.Vector3();
    for (const f of fs) n.add(ringNormal(t.pos, t.loops[f]));
    const big = loops.map((l) => ringNormal(t.pos, l).dot(n));
    const main = big.indexOf(Math.max(...big));
    fs.forEach((f) => joined.add(f));
    rings.push({ f: r, rings: [loops[main], ...loops.filter((_, i) => i !== main)] });
  }
  // Quem ficou com só duas arestas não divide mais nada: sai das duas faces.
  const links = new Map<number, Set<number>>();
  for (const p of rings) for (const r of p.rings) r.forEach((v, i) => {
    if (!loose.has(v)) return;
    const set = links.get(v) ?? new Set<number>();
    set.add(r[(i + 1) % r.length]).add(r[(i - 1 + r.length) % r.length]);
    links.set(v, set);
  });
  const drop = new Set([...links].filter(([, l]) => l.size <= 2).map(([v]) => v));
  const changed = new Map<number, Rings[]>();
  for (const f of joined) changed.set(f, []);
  for (const p of rings) {
    const next = p.rings.map((r) => r.filter((v) => !drop.has(v)));
    if (next.every((r, i) => r.length === p.rings[i].length) && !joined.has(p.f)) continue;
    const kept = next.filter((r) => r.length > 2);
    changed.set(p.f, next[0].length > 2 ? [kept] : []);
  }
  if (!changed.size) throw new Error("Nada pra dissolver aí: escolha uma aresta entre duas faces, ou duas faces vizinhas");
  return finish(rebuild(t, t.pos, changed), [...joined].flatMap((f) => (changed.get(f) ?? []).flat(2)), what);
}

// Ponte: liga dois contornos com faces. Vale pra duas faces (que somem e viram a boca do túnel) ou duas bordas abertas.
export function bridge(t: Topology, s: Selection): EditResult {
  const changed = new Map<number, Rings[]>();
  // Cada contorno no sentido das faces novas: a borda que a vizinha percorre ao contrário.
  let loops: { list: number[]; closed: boolean }[];
  if (s.faces?.length) {
    const out = outlineOf(t, s.faces);
    if (!out) throw new Error("As faces de cada ponta precisam ser vizinhas de lado");
    loops = out.map((list) => ({ list, closed: true }));
    for (const f of s.faces) changed.set(f, []);
  } else {
    const set = s.edges?.length ? new Set(s.edges.map(([a, b]) => ekey(a, b))) : null;
    const verts = new Set(s.vertices ?? []);
    const near = edgeFaces(t);
    const next = new Map<number, number>();
    for (let f = 0; f < t.faces.length; f++)
      for (const r of faceRings(t, f))
        r.forEach((v, i) => {
          const w = r[(i + 1) % r.length];
          const k = ekey(v, w);
          if (set ? !set.has(k) : !(verts.has(v) && verts.has(w))) return;
          if (near.get(k)!.length === 1) next.set(w, v);
          else if (set) throw new Error(`A aresta ${v}-${w} já tem uma face de cada lado. Escolha bordas abertas, ou as duas faces que viram a boca da ponte`);
        });
    loops = [];
    const starts = [...next.keys()].filter((v) => ![...next.values()].includes(v));
    while (next.size) {
      let v = starts.pop() ?? next.keys().next().value!;
      const list = [v];
      while (next.has(v)) {
        const w = next.get(v)!;
        next.delete(v);
        v = w;
        list.push(v);
      }
      const closed = list.length > 2 && list[0] === list.at(-1);
      if (closed) list.pop();
      loops.push({ list, closed });
    }
  }
  if (loops.length !== 2) throw new Error(`A ponte liga 2 contornos, e a seleção tem ${loops.length}. Escolha duas faces, ou as arestas de duas bordas abertas`);
  const [A, B] = loops;
  if (A.closed !== B.closed) throw new Error("Um contorno dá a volta e o outro não. Escolha os dois fechados ou os dois abertos");
  const a = A.list;
  let b = B.list.slice().reverse();
  const dist = (x: number, y: number) => vec(t.pos, x).distanceToSquared(vec(t.pos, y));
  if (A.closed) {
    // Começa pelo encaixe que dá a ponte mais curta, sem torcer.
    let best = 0;
    let least = Infinity;
    for (let o = 0; o < b.length; o++) {
      let sum = 0;
      for (let i = 0; i < a.length; i++) sum += dist(a[i], b[(o + Math.round((i * b.length) / a.length)) % b.length]);
      if (sum < least) [least, best] = [sum, o];
    }
    b = [...b.slice(best), ...b.slice(0, best)];
  }
  const [n, m] = A.closed ? [a.length, b.length] : [a.length - 1, b.length - 1];
  const at = (l: number[], i: number) => l[i % l.length];
  const quads: Rings[] = [];
  if (n === m) for (let i = 0; i < n; i++) quads.push([[at(a, i), at(a, i + 1), at(b, i + 1), at(b, i)]]);
  else {
    const walk = (l: number[], k: number) => {
      const out = [0];
      for (let i = 0; i < k; i++) out.push(out[i] + Math.sqrt(dist(at(l, i), at(l, i + 1))));
      return out.map((x) => x / (out[k] || 1));
    };
    const [la, lb] = [walk(a, n), walk(b, m)];
    let [i, j] = [0, 0];
    while (i < n || j < m) {
      const next = i < n && (j >= m || la[i + 1] <= lb[j + 1]);
      quads.push(next ? [[at(a, i), at(a, i + 1), at(b, j)]] : [[at(a, i), at(b, j + 1), at(b, j)]]);
      next ? i++ : j++;
    }
  }
  return finish(rebuild(t, t.pos, changed, quads), [], `Ponte com ${quads.length} face(s)`, true);
}

// Pra onde cada vértice das arestas escolhidas pode escorregar, de um lado e do outro.
export interface Rail {
  v: number;
  left: THREE.Vector3 | null;
  right: THREE.Vector3 | null;
}

export function slideRails(t: Topology, s: Selection): Rail[] {
  const picked = new Set((s.edges ?? []).map(([a, b]) => ekey(a, b)));
  if (!picked.size) throw new Error("Escolha as arestas que vão deslizar (edges)");
  const links = new Map<number, number[]>();
  for (const k of picked) {
    const [a, b] = k.split("_").map(Number);
    links.set(a, [...(links.get(a) ?? []), b]);
    links.set(b, [...(links.get(b) ?? []), a]);
  }
  if ([...links.values()].some((l) => l.length > 2)) throw new Error("As arestas se cruzam num vértice. Deslize uma linha de arestas por vez");
  // Cada linha de arestas anda num sentido só, pra "esquerda" ser o mesmo lado nela inteira.
  const steps: [number, number][] = [];
  const done = new Set<string>();
  const starts = [...links.keys()].sort((x, y) => links.get(x)!.length - links.get(y)!.length || x - y);
  for (const start of starts) {
    let v = start;
    for (;;) {
      const w = links.get(v)!.find((x) => !done.has(ekey(v, x)));
      if (w === undefined) break;
      done.add(ekey(v, w));
      steps.push([v, w]);
      v = w;
    }
  }
  const sides = new Map<number, { left: number[]; right: number[] }>();
  const put = (v: number, side: "left" | "right", to: number) => {
    if (picked.has(ekey(v, to))) return;
    const o = sides.get(v) ?? { left: [], right: [] };
    if (!o[side].includes(to)) o[side].push(to);
    sides.set(v, o);
  };
  const ahead = new Map<string, [number, number]>(); // aresta percorrida pela face -> vértice antes e depois dela
  for (let f = 0; f < t.faces.length; f++)
    for (const r of faceRings(t, f))
      r.forEach((v, i) => {
        const w = r[(i + 1) % r.length];
        if (picked.has(ekey(v, w))) ahead.set(`${v}>${w}`, [r[(i - 1 + r.length) % r.length], r[(i + 2) % r.length]]);
      });
  for (const [a, b] of steps) {
    const l = ahead.get(`${a}>${b}`);
    if (l) {
      put(a, "left", l[0]);
      put(b, "left", l[1]);
    }
    const r = ahead.get(`${b}>${a}`);
    if (r) {
      put(b, "right", r[0]);
      put(a, "right", r[1]);
    }
  }
  const mean = (l: number[]) => (l.length ? l.reduce((c, v) => c.add(vec(t.pos, v)), new THREE.Vector3()).divideScalar(l.length) : null);
  return [...links.keys()].map((v) => ({ v, left: mean(sides.get(v)?.left ?? []), right: mean(sides.get(v)?.right ?? []) }));
}

// Deslizar: as arestas andam por cima das faces vizinhas. amount de -1 a 1: 0 fica, 1 chega na aresta de um lado, -1 na do outro.
export function slide(t: Topology, s: Selection, amount: number): EditResult {
  const pos = t.pos.slice();
  const rails = slideRails(t, s);
  let moved = 0;
  for (const r of rails) {
    const to = amount > 0 ? r.left : r.right;
    if (!to) continue;
    vec(t.pos, r.v).lerp(to, Math.abs(amount)).toArray(pos, r.v * 3);
    moved++;
  }
  if (!moved) throw new Error("Desse lado não tem face pra deslizar. Troque o sinal de amount");
  return { mesh: { pos, tris: t.tris, group: t.group }, selVerts: rails.map((r) => r.v), info: `${s.edges!.length} aresta(s) deslizada(s)` };
}

export const expandKinds = ["loop", "ring", "face_loop", "grow", "shrink"] as const;
export type Expand = (typeof expandKinds)[number];

// Aumenta a seleção: linha de arestas (loop), arestas paralelas em volta (ring), tira de faces (face_loop), mais ou menos um passo.
export function expand(t: Topology, s: Selection, how: Expand): Selection {
  if (how === "grow" || how === "shrink") return step(t, s, how === "grow");
  let edges = s.edges ?? [];
  if (!edges.length && s.faces?.length) {
    const own = s.faces.map((f) => new Set(faceRings(t, f).flatMap((r) => r.map((v, i) => ekey(v, r[(i + 1) % r.length])))));
    const shared = own.length > 1 ? [...own[0]].find((k) => own[1].has(k)) : undefined;
    if (!shared) throw new Error(`Pra ${how}, mande uma aresta em edges, ou duas faces vizinhas na direção da volta`);
    edges = [shared.split("_").map(Number) as [number, number]];
  }
  if (!edges.length && s.vertices?.length === 2) edges = t.edges.filter(([a, b]) => s.vertices!.includes(a) && s.vertices!.includes(b));
  if (!edges.length) throw new Error(`${how} precisa de uma aresta em edges`);
  const near = edgeFaces(t);
  if (how === "loop") {
    const links = new Map<number, number[]>();
    for (const [a, b] of t.edges) {
      links.set(a, [...(links.get(a) ?? []), b]);
      links.set(b, [...(links.get(b) ?? []), a]);
    }
    const out = new Set<string>();
    for (const [a, b] of edges) {
      const border = near.get(ekey(a, b))?.length === 1;
      out.add(ekey(a, b));
      for (let [from, v] of [[a, b], [b, a]]) {
        for (;;) {
          const list = links.get(v)!;
          const beside = new Set(near.get(ekey(from, v)));
          // Segue em frente: a aresta que não divide nenhuma face com esta. Na borda, continua pela borda.
          const on = border
            ? list.filter((w) => w !== from && near.get(ekey(v, w))!.length === 1)
            : list.length === 4
              ? list.filter((w) => w !== from && !near.get(ekey(v, w))!.some((f) => beside.has(f)))
              : [];
          if (on.length !== 1 || out.has(ekey(v, on[0]))) break;
          out.add(ekey(v, on[0]));
          [from, v] = [v, on[0]];
        }
      }
    }
    return { edges: [...out].map((k) => k.split("_").map(Number) as [number, number]) };
  }
  const ring = new Set<string>();
  const faces = new Set<number>();
  for (const [a, b] of edges) {
    ring.add(ekey(a, b));
    for (const first of near.get(ekey(a, b)) ?? []) {
      let k = ekey(a, b);
      let f: number | undefined = first;
      while (f !== undefined && !faces.has(f) && t.loops[f].length === 4 && !t.holes[f]) {
        faces.add(f);
        const l: number[] = t.loops[f];
        const i = l.findIndex((v, j) => ekey(v, l[(j + 1) % 4]) === k);
        k = ekey(l[(i + 2) % 4], l[(i + 3) % 4]);
        ring.add(k);
        const here: number = f;
        f = near.get(k)?.find((g) => g !== here);
      }
    }
  }
  if (how === "face_loop") {
    if (!faces.size) throw new Error("Essa aresta não tem faces de 4 lados em volta");
    return { faces: [...faces] };
  }
  return { edges: [...ring].map((k) => k.split("_").map(Number) as [number, number]) };
}

function step(t: Topology, s: Selection, more: boolean): Selection {
  const verts = selectedVertices(t, s);
  if (!verts.size) throw new Error("Escolha algo antes de aumentar ou diminuir a seleção");
  if (s.faces?.length) {
    const set = new Set(s.faces);
    if (more) return { faces: t.loops.map((_, f) => f).filter((f) => set.has(f) || faceRings(t, f).some((r) => r.some((v) => verts.has(v)))) };
    const edge = new Set<number>();
    t.loops.forEach((_, f) => !set.has(f) && faceRings(t, f).flat().forEach((v) => edge.add(v)));
    return { faces: s.faces.filter((f) => !faceRings(t, f).flat().some((v) => edge.has(v))) };
  }
  if (s.edges?.length) {
    if (more) return { edges: t.edges.filter(([a, b]) => verts.has(a) || verts.has(b)) };
    const set = new Set(s.edges.map(([a, b]) => ekey(a, b)));
    const edge = new Set(t.edges.filter(([a, b]) => !set.has(ekey(a, b))).flat());
    return { edges: s.edges.filter(([a, b]) => !edge.has(a) && !edge.has(b)) };
  }
  if (more) return { vertices: [...new Set([...verts, ...t.edges.filter(([a, b]) => verts.has(a) || verts.has(b)).flat()])] };
  const edge = new Set(t.edges.filter(([a, b]) => verts.has(a) !== verts.has(b)).flat());
  return { vertices: [...verts].filter((v) => !edge.has(v)) };
}

// Quanto cada vértice vizinho acompanha a seleção: 1 nela, caindo macio até 0 na distância radius.
export function softWeights(pos: ArrayLike<number>, picked: Iterable<number>, radius: number): Map<number, number> {
  const cell = Math.max(radius, 1e-9);
  const cells = new Map<string, number[]>();
  const out = new Map<number, number>();
  for (const v of picked) {
    out.set(v, 1);
    const k = `${Math.floor(pos[v * 3] / cell)},${Math.floor(pos[v * 3 + 1] / cell)},${Math.floor(pos[v * 3 + 2] / cell)}`;
    const list = cells.get(k);
    if (list) list.push(v);
    else cells.set(k, [v]);
  }
  if (!(radius > 0)) return out;
  for (let i = 0; i < pos.length / 3; i++) {
    if (out.has(i)) continue;
    const [x, y, z] = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    const [cx, cy, cz] = [Math.floor(x / cell), Math.floor(y / cell), Math.floor(z / cell)];
    let d = radius * radius;
    for (let a = -1; a < 2; a++)
      for (let b = -1; b < 2; b++)
        for (let c = -1; c < 2; c++)
          for (const v of cells.get(`${cx + a},${cy + b},${cz + c}`) ?? []) d = Math.min(d, (pos[v * 3] - x) ** 2 + (pos[v * 3 + 1] - y) ** 2 + (pos[v * 3 + 2] - z) ** 2);
    if (d >= radius * radius) continue;
    const k = 1 - Math.sqrt(d) / radius;
    out.set(i, k * k * (3 - 2 * k));
  }
  return out;
}
