import * as THREE from "three";

// Malha vista como no modo de edição do Blender: vértices soldados, faces (quadrados quando dá) e arestas.
// Usado pelo app e pela janela, então os números de vértice, aresta e face batem nos dois lados.

export interface Mesh {
  pos: number[]; // x, y, z de cada vértice soldado
  tris: number[]; // 3 vértices por triângulo, sentido anti-horário
}

export interface Topology extends Mesh {
  faces: number[][]; // face -> triângulos
  loops: number[][]; // face -> vértices em ordem
  edges: [number, number][]; // arestas visíveis (sem a diagonal dos quadrados)
  triFace: number[];
  map: number[]; // vértice da geometria original -> vértice soldado
}

const key = (x: number, y: number, z: number) => `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;

// Solda vértices na mesma posição e tira triângulos que viraram ponto ou linha.
export function weld(geo: THREE.BufferGeometry): Mesh & { map: number[] } {
  const p = geo.getAttribute("position");
  const ids = new Map<string, number>();
  const pos: number[] = [];
  const map: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const k = key(p.getX(i), p.getY(i), p.getZ(i));
    let id = ids.get(k);
    if (id === undefined) {
      id = pos.length / 3;
      ids.set(k, id);
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
    }
    map.push(id);
  }
  const tris: number[] = [];
  const n = geo.index ? geo.index.count : p.count;
  for (let t = 0; t < n; t += 3) {
    const a = map[geo.index ? geo.index.getX(t) : t];
    const b = map[geo.index ? geo.index.getX(t + 1) : t + 1];
    const c = map[geo.index ? geo.index.getX(t + 2) : t + 2];
    if (a !== b && b !== c && a !== c) tris.push(a, b, c);
  }
  return { pos, tris, map };
}

export function toGeometry(m: Mesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(m.pos, 3));
  g.setIndex(m.tris.slice());
  return g;
}

const v3 = (m: Mesh, i: number) => new THREE.Vector3(m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]);

function triNormal(m: Mesh, t: number): THREE.Vector3 {
  const a = v3(m, m.tris[t * 3]);
  const b = v3(m, m.tris[t * 3 + 1]);
  const c = v3(m, m.tris[t * 3 + 2]);
  return b.clone().sub(a).cross(c.clone().sub(a)).normalize();
}

const ekey = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);

export function topology(geo: THREE.BufferGeometry): Topology {
  const w = weld(geo);
  return buildTopology(w, w.map);
}

export function buildTopology(m: Mesh, map: number[] = []): Topology {
  const nt = m.tris.length / 3;
  const edgeTris = new Map<string, number[]>();
  for (let t = 0; t < nt; t++) {
    for (let e = 0; e < 3; e++) {
      const k = ekey(m.tris[t * 3 + e], m.tris[t * 3 + ((e + 1) % 3)]);
      const list = edgeTris.get(k);
      if (list) list.push(t);
      else edgeTris.set(k, [t]);
    }
  }
  const normals = Array.from({ length: nt }, (_, t) => triNormal(m, t));
  const longest = (t: number) => {
    let best = 0;
    let len = -1;
    for (let e = 0; e < 3; e++) {
      const l = v3(m, m.tris[t * 3 + e]).distanceToSquared(v3(m, m.tris[t * 3 + ((e + 1) % 3)]));
      if (l > len + 1e-12) {
        len = l;
        best = e;
      }
    }
    return best;
  };
  // Junta pares de triângulos que formam um quadrado plano e convexo. Formas e operações gravam
  // os quadrados como dois triângulos seguidos, então o próximo triângulo tem a preferência.
  const triFace = new Array<number>(nt).fill(-1);
  const faces: number[][] = [];
  const loops: number[][] = [];
  const quadWith = (t: number, u: number): number[] | null => {
    if (u < 0 || u >= nt || u === t || triFace[u] >= 0 || normals[u].dot(normals[t]) < 0.9995) return null;
    for (let e = 0; e < 3; e++) {
      const a = m.tris[t * 3 + e];
      const b = m.tris[t * 3 + ((e + 1) % 3)];
      const c = m.tris[t * 3 + ((e + 2) % 3)];
      const uv = [0, 1, 2].map((i) => m.tris[u * 3 + i]);
      if (!uv.includes(a) || !uv.includes(b)) continue;
      // O outro triângulo percorre a aresta ao contrário (b -> a), senão a orientação não bate.
      const ia = uv.indexOf(a);
      if (uv[(ia + 2) % 3] !== b) continue;
      const d = uv.find((v) => v !== a && v !== b)!;
      const loop = [b, c, a, d];
      const pts = loop.map((v) => v3(m, v));
      const n = normals[t];
      let convex = true;
      for (let i = 0; i < 4; i++) {
        const e1 = pts[(i + 1) % 4].clone().sub(pts[i]);
        const e2 = pts[(i + 2) % 4].clone().sub(pts[(i + 1) % 4]);
        if (e1.cross(e2).dot(n) <= 1e-12) convex = false;
      }
      if (convex) return loop;
    }
    return null;
  };
  for (let t = 0; t < nt; t++) {
    if (triFace[t] >= 0) continue;
    const id = faces.length;
    triFace[t] = id;
    let partner = -1;
    let loop = quadWith(t, t + 1);
    if (loop) partner = t + 1;
    else {
      // Sem par na sequência: tenta o vizinho pela maior aresta (malhas que vieram de outro lugar).
      const e = longest(t);
      const a = m.tris[t * 3 + e];
      const b = m.tris[t * 3 + ((e + 1) % 3)];
      for (const u of edgeTris.get(ekey(a, b)) ?? []) {
        const le = triFace[u] < 0 && u !== t ? longest(u) : -1;
        if (le < 0 || ekey(m.tris[u * 3 + le], m.tris[u * 3 + ((le + 1) % 3)]) !== ekey(a, b)) continue;
        loop = quadWith(t, u);
        if (loop) {
          partner = u;
          break;
        }
      }
    }
    if (loop && partner >= 0) {
      triFace[partner] = id;
      faces.push([t, partner]);
      loops.push(loop);
    } else {
      faces.push([t]);
      loops.push([0, 1, 2].map((i) => m.tris[t * 3 + i]));
    }
  }
  const seen = new Set<string>();
  const edges: [number, number][] = [];
  for (const loop of loops) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      const k = ekey(a, b);
      if (seen.has(k)) continue;
      seen.add(k);
      edges.push(a < b ? [a, b] : [b, a]);
    }
  }
  return { pos: m.pos, tris: m.tris, faces, loops, edges, triFace, map };
}

export function faceCenter(t: Topology, f: number): THREE.Vector3 {
  const c = new THREE.Vector3();
  for (const v of t.loops[f]) c.add(v3(t, v));
  return c.divideScalar(t.loops[f].length);
}

export function faceNormal(t: Topology, f: number): THREE.Vector3 {
  const n = new THREE.Vector3();
  for (const tri of t.faces[f]) n.add(triNormal(t, tri));
  return n.normalize();
}

// O que está escolhido, em qualquer um dos três modos.
export interface Selection {
  vertices?: number[];
  edges?: [number, number][];
  faces?: number[];
}

export function selectedVertices(t: Topology, s: Selection): Set<number> {
  const out = new Set<number>(s.vertices ?? []);
  for (const [a, b] of s.edges ?? []) out.add(a).add(b);
  for (const f of s.faces ?? []) for (const v of t.loops[f]) out.add(v);
  return out;
}

// Faces escolhidas; no modo vértice, as faces com todos os vértices escolhidos.
export function selectedFaces(t: Topology, s: Selection): number[] {
  if (s.faces?.length) return [...new Set(s.faces)];
  const verts = selectedVertices(t, s);
  return t.loops.map((l, f) => (l.every((v) => verts.has(v)) ? f : -1)).filter((f) => f >= 0);
}

function checkSelection(t: Topology, s: Selection) {
  const nv = t.pos.length / 3;
  for (const v of s.vertices ?? []) if (!(v >= 0 && v < nv)) throw new Error(`Vértice ${v} não existe (a malha tem ${nv})`);
  for (const f of s.faces ?? []) if (!(f >= 0 && f < t.faces.length)) throw new Error(`Face ${f} não existe (a malha tem ${t.faces.length})`);
  const known = new Set(t.edges.map(([a, b]) => ekey(a, b)));
  for (const [a, b] of s.edges ?? []) if (!known.has(ekey(a, b))) throw new Error(`Aresta ${a}-${b} não existe`);
}

// Resultado de uma operação: a malha nova e o que fica selecionado nela (em triângulos/vértices, que sobrevivem à reconstrução).
export interface EditResult {
  mesh: Mesh;
  selTris?: number[];
  selVerts?: number[];
  info: string;
}

function compact(pos: number[], tris: number[], keepVerts: number[] = []): { mesh: Mesh; remap: Map<number, number> } {
  const remap = new Map<number, number>();
  const out: number[] = [];
  const outTris: number[] = [];
  const use = (v: number) => {
    let id = remap.get(v);
    if (id === undefined) {
      id = out.length / 3;
      remap.set(v, id);
      out.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
    }
    return id;
  };
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [tris[i], tris[i + 1], tris[i + 2]];
    if (a === b || b === c || a === c) continue;
    outTris.push(use(a), use(b), use(c));
  }
  for (const v of keepVerts) if (remap.has(v)) use(v);
  return { mesh: { pos: out, tris: outTris }, remap };
}

const facesTris = (t: Topology, faces: number[]) => faces.flatMap((f) => t.faces[f]);

// Mexer nos vértices escolhidos. falloff > 0 leva os vizinhos junto com queda suave (edição proporcional).
export function transformVerts(t: Topology, s: Selection, fn: (p: THREE.Vector3) => THREE.Vector3, falloff = 0): EditResult {
  const verts = selectedVertices(t, s);
  if (!verts.size) throw new Error("Nada selecionado");
  const pos = t.pos.slice();
  const sel = [...verts].map((v) => v3(t, v));
  const nv = pos.length / 3;
  for (let i = 0; i < nv; i++) {
    const p = v3(t, i);
    let w = verts.has(i) ? 1 : 0;
    if (!w && falloff > 0) {
      let d = Infinity;
      for (const q of sel) d = Math.min(d, p.distanceTo(q));
      if (d < falloff) {
        const x = 1 - d / falloff;
        w = x * x * (3 - 2 * x);
      }
    }
    if (!w) continue;
    const q = fn(p.clone());
    p.lerp(q, w);
    pos[i * 3] = p.x;
    pos[i * 3 + 1] = p.y;
    pos[i * 3 + 2] = p.z;
  }
  return { mesh: { pos, tris: t.tris }, selVerts: [...verts], info: `${verts.size} vértice(s) mexido(s)` };
}

export function selectionCenter(t: Topology, s: Selection): THREE.Vector3 {
  const verts = selectedVertices(t, s);
  const c = new THREE.Vector3();
  for (const v of verts) c.add(v3(t, v));
  return verts.size ? c.divideScalar(verts.size) : c;
}

// Extrudar a região: a tampa sai pela normal média, com paredes nas bordas. inset < 1 encolhe a tampa.
// individual = cada face sai pela própria normal, cada uma com as suas paredes.
export function extrude(t: Topology, s: Selection, distance: number, inset = 1, individual = false, alongNormals = false): EditResult {
  const faces = selectedFaces(t, s);
  if (!faces.length) throw new Error("Escolha faces (ou vértices que formem faces) pra extrudar");
  const groups = individual ? faces.map((f) => [f]) : [faces];
  const pos = t.pos.slice();
  const tris = t.tris.slice();
  const cap: number[] = [];
  for (const group of groups) {
    const chosen = new Set(facesTris(t, group));
    const normal = new THREE.Vector3();
    for (const f of group) normal.add(faceNormal(t, f).multiplyScalar(t.faces[f].length));
    normal.normalize();
    const used = new Set<number>();
    for (const tri of chosen) for (let i = 0; i < 3; i++) used.add(t.tris[tri * 3 + i]);
    const centroid = new THREE.Vector3();
    for (const v of used) centroid.add(v3(t, v));
    centroid.divideScalar(used.size);
    // Pelas normais: cada vértice anda pela média das normais das faces dele (acompanha parede inclinada ou curva).
    const vertexNormal = new Map<number, THREE.Vector3>();
    if (alongNormals) {
      for (const f of group) {
        const n = faceNormal(t, f);
        for (const v of t.loops[f]) vertexNormal.set(v, (vertexNormal.get(v) ?? new THREE.Vector3()).add(n));
      }
      for (const n of vertexNormal.values()) n.normalize();
    }
    const moved = new Map<number, number>();
    for (const v of used) {
      const dir = alongNormals ? vertexNormal.get(v) ?? normal : normal;
      const p = v3(t, v).sub(centroid).multiplyScalar(inset).add(centroid).addScaledVector(dir, distance);
      moved.set(v, pos.length / 3);
      pos.push(p.x, p.y, p.z);
    }
    const count = new Map<string, number>();
    const edges: [number, number][] = [];
    for (const tri of chosen) {
      for (let e = 0; e < 3; e++) {
        const a = t.tris[tri * 3 + e];
        const b = t.tris[tri * 3 + ((e + 1) % 3)];
        count.set(ekey(a, b), (count.get(ekey(a, b)) ?? 0) + 1);
        edges.push([a, b]);
      }
      for (let i = 0; i < 3; i++) tris[tri * 3 + i] = moved.get(t.tris[tri * 3 + i])!;
      cap.push(tri);
    }
    for (const [a, b] of edges) {
      if (count.get(ekey(a, b)) !== 1) continue;
      const a2 = moved.get(a)!;
      const b2 = moved.get(b)!;
      tris.push(a, b, b2, a, b2, a2);
    }
  }
  return { mesh: { pos, tris }, selTris: cap, info: `${faces.length} face(s) extrudada(s) ${distance} m` };
}

// Inserir: uma face menor dentro de cada face (ou da região), sem sair do lugar.
export function inset(t: Topology, s: Selection, amount: number, individual = false): EditResult {
  const r = extrude(t, s, 0, 1 - amount, individual);
  return { ...r, info: r.info.replace(/extrudada\(s\) 0 m/, "com inserção") };
}

export function deleteFaces(t: Topology, s: Selection): EditResult {
  let faces = selectedFaces(t, s);
  if (!faces.length && s.vertices?.length) {
    const verts = new Set(s.vertices);
    faces = t.loops.map((l, f) => (l.some((v) => verts.has(v)) ? f : -1)).filter((f) => f >= 0);
  }
  if (!faces.length) throw new Error("Nada pra apagar");
  const drop = new Set(facesTris(t, faces));
  const tris: number[] = [];
  for (let tri = 0; tri < t.tris.length / 3; tri++) if (!drop.has(tri)) tris.push(t.tris[tri * 3], t.tris[tri * 3 + 1], t.tris[tri * 3 + 2]);
  return { mesh: compact(t.pos, tris).mesh, info: `${faces.length} face(s) apagada(s)` };
}

// Juntar: os vértices escolhidos viram um só, no centro deles (ou no primeiro).
export function merge(t: Topology, s: Selection, at: "center" | "first" = "center"): EditResult {
  const verts = [...selectedVertices(t, s)];
  if (verts.length < 2) throw new Error("Escolha 2 ou mais vértices pra juntar");
  const target = at === "first" ? v3(t, verts[0]) : selectionCenter(t, s);
  const keep = verts[0];
  const pos = t.pos.slice();
  pos[keep * 3] = target.x;
  pos[keep * 3 + 1] = target.y;
  pos[keep * 3 + 2] = target.z;
  const set = new Set(verts);
  const tris = t.tris.map((v) => (set.has(v) ? keep : v));
  const { mesh, remap } = compact(pos, tris, [keep]);
  return { mesh, selVerts: remap.has(keep) ? [remap.get(keep)!] : [], info: `${verts.length} vértices juntados em 1` };
}

// Preencher: cria uma face com 3 ou 4 vértices escolhidos, virada pra fora da peça.
export function fill(t: Topology, s: Selection): EditResult {
  let verts = [...selectedVertices(t, s)];
  if (verts.length < 3 || verts.length > 4) throw new Error("Escolha 3 ou 4 vértices pra criar uma face");
  const center = selectionCenter(t, s);
  const pts = verts.map((v) => v3(t, v));
  const n = pts[1].clone().sub(pts[0]).cross(pts[2].clone().sub(pts[0])).normalize();
  if (n.lengthSq() < 1e-12) throw new Error("Os vértices estão em linha");
  // Ordena em volta do centro pra o quadrado não sair torcido.
  const u = pts[0].clone().sub(center).normalize();
  const w = n.clone().cross(u);
  verts = verts.slice().sort((a, b) => {
    const pa = v3(t, a).sub(center);
    const pb = v3(t, b).sub(center);
    return Math.atan2(pa.dot(w), pa.dot(u)) - Math.atan2(pb.dot(w), pb.dot(u));
  });
  const meshCenter = new THREE.Vector3();
  for (let i = 0; i < t.pos.length / 3; i++) meshCenter.add(v3(t, i));
  meshCenter.divideScalar(Math.max(t.pos.length / 3, 1));
  const outward = center.clone().sub(meshCenter);
  if (outward.lengthSq() > 1e-10 && n.dot(outward) < 0) verts.reverse();
  const tris = t.tris.slice();
  const first = tris.length / 3;
  tris.push(verts[0], verts[1], verts[2]);
  if (verts.length === 4) tris.push(verts[0], verts[2], verts[3]);
  return { mesh: { pos: t.pos, tris }, selTris: verts.length === 4 ? [first, first + 1] : [first], info: "Face criada" };
}

export function flip(t: Topology, s: Selection): EditResult {
  const faces = selectedFaces(t, s);
  if (!faces.length) throw new Error("Escolha faces pra virar");
  const tris = t.tris.slice();
  for (const tri of facesTris(t, faces)) [tris[tri * 3 + 1], tris[tri * 3 + 2]] = [tris[tri * 3 + 2], tris[tri * 3 + 1]];
  return { mesh: { pos: t.pos, tris }, selTris: facesTris(t, faces), info: `${faces.length} face(s) virada(s)` };
}

// Subdividir só as faces escolhidas: quadrado vira 4 quadrados, triângulo vira 4 triângulos.
// Faces vizinhas ganham os pontos novos das arestas, pra não abrir buraco.
export function subdivideFaces(t: Topology, s: Selection): EditResult {
  const faces = selectedFaces(t, s);
  if (!faces.length) throw new Error("Escolha faces pra subdividir");
  const pos = t.pos.slice();
  const mids = new Map<string, number>();
  const mid = (a: number, b: number) => {
    const k = ekey(a, b);
    let id = mids.get(k);
    if (id === undefined) {
      const p = v3(t, a).add(v3(t, b)).multiplyScalar(0.5);
      id = pos.length / 3;
      pos.push(p.x, p.y, p.z);
      mids.set(k, id);
    }
    return id;
  };
  const chosen = new Set(faces);
  const tris: number[] = [];
  const sel: number[] = [];
  const add = (a: number, b: number, c: number, mark: boolean) => {
    if (mark) sel.push(tris.length / 3);
    tris.push(a, b, c);
  };
  for (const f of faces) {
    const l = t.loops[f];
    if (l.length === 4) {
      const c = pos.length / 3;
      const cp = faceCenter(t, f);
      pos.push(cp.x, cp.y, cp.z);
      const m = [0, 1, 2, 3].map((i) => mid(l[i], l[(i + 1) % 4]));
      for (let i = 0; i < 4; i++) {
        const quad = [l[i], m[i], c, m[(i + 3) % 4]];
        add(quad[0], quad[1], quad[2], true);
        add(quad[0], quad[2], quad[3], true);
      }
    } else {
      const m = [0, 1, 2].map((i) => mid(l[i], l[(i + 1) % 3]));
      add(l[0], m[0], m[2], true);
      add(m[0], l[1], m[1], true);
      add(m[2], m[1], l[2], true);
      add(m[0], m[1], m[2], true);
    }
  }
  // Vizinhas: divide em leque a partir dos pontos novos que caíram nas arestas delas.
  for (let f = 0; f < t.faces.length; f++) {
    if (chosen.has(f)) continue;
    const l = t.loops[f];
    const ring: number[] = [];
    for (let i = 0; i < l.length; i++) {
      ring.push(l[i]);
      const m = mids.get(ekey(l[i], l[(i + 1) % l.length]));
      if (m !== undefined) ring.push(m);
    }
    if (ring.length === l.length) {
      for (const tri of t.faces[f]) add(t.tris[tri * 3], t.tris[tri * 3 + 1], t.tris[tri * 3 + 2], false);
      continue;
    }
    const c = pos.length / 3;
    const cp = faceCenter(t, f);
    pos.push(cp.x, cp.y, cp.z);
    for (let i = 0; i < ring.length; i++) add(ring[i], ring[(i + 1) % ring.length], c, false);
  }
  return { mesh: { pos, tris }, selTris: sel, info: `${faces.length} face(s) subdividida(s)` };
}

// Corte em loop: anda pelo anel de quadrados a partir de uma aresta e corta todos no meio (ou em "cuts" partes).
// position (só com 1 corte): onde o corte cai, de 0 a 1, medido a partir do primeiro vértice da aresta dada.
export function loopCut(t: Topology, edge: [number, number], cuts = 1, position = 0.5): EditResult {
  const edgeFaces = new Map<string, number[]>();
  t.loops.forEach((l, f) => {
    for (let i = 0; i < l.length; i++) {
      const k = ekey(l[i], l[(i + 1) % l.length]);
      const list = edgeFaces.get(k);
      if (list) list.push(f);
      else edgeFaces.set(k, [f]);
    }
  });
  const start = ekey(edge[0], edge[1]);
  if (!edgeFaces.has(start)) throw new Error(`Aresta ${edge[0]}-${edge[1]} não existe`);
  // Cada face do anel guarda por qual aresta entrou.
  const ring = new Map<number, number>(); // face -> índice da aresta de entrada no loop
  const crossed = new Set<string>([start]);
  // Sentido de cada aresta cruzada (de onde a posição é medida), pra o corte ficar do mesmo lado no anel todo.
  const from = new Map<string, number>([[start, edge[0]]]);
  const ends: [number, number][] = []; // triângulos no fim do anel: face, índice da aresta
  const walk = (fromEdge: string, face: number) => {
    let ek = fromEdge;
    let f = face;
    while (!ring.has(f)) {
      const l = t.loops[f];
      const i = l.findIndex((_, j) => ekey(l[j], l[(j + 1) % l.length]) === ek);
      if (l.length !== 4) {
        ends.push([f, i]);
        return;
      }
      ring.set(f, i);
      const exit = ekey(l[(i + 2) % 4], l[(i + 3) % 4]);
      crossed.add(exit);
      // O lado de l[i] na entrada corresponde ao lado de l[i+3] na saída.
      from.set(exit, from.get(ek) === l[i] ? l[(i + 3) % 4] : l[(i + 2) % 4]);
      const next = (edgeFaces.get(exit) ?? []).find((g) => g !== f);
      if (next === undefined) return;
      ek = exit;
      f = next;
    }
  };
  for (const f of edgeFaces.get(start)!) walk(start, f);
  if (!ring.size) throw new Error("Corte em loop precisa de faces de 4 lados em volta da aresta");
  const pos = t.pos.slice();
  const pts = new Map<string, number[]>(); // aresta -> pontos do menor pro maior vértice
  const fractions = cuts === 1 ? [THREE.MathUtils.clamp(position, 0.01, 0.99)] : Array.from({ length: cuts }, (_, c) => (c + 1) / (cuts + 1));
  for (const k of crossed) {
    const [a, b] = k.split("_").map(Number);
    const list: number[] = [];
    for (const frac of fractions) {
      // Fração medida a partir do vértice "from" da aresta; guardada do menor pro maior vértice.
      const s0 = from.get(k) === a ? frac : 1 - frac;
      const p = v3(t, a).lerp(v3(t, b), s0);
      list.push(pos.length / 3);
      pos.push(p.x, p.y, p.z);
    }
    pts.set(k, list);
  }
  // Pontos de uma aresta indo de "from" pra "to".
  const along = (from: number, to: number) => {
    const list = pts.get(ekey(from, to))!;
    return from < to ? list : list.slice().reverse();
  };
  const tris: number[] = [];
  const touched = new Set<number>([...ring.keys(), ...ends.map(([f]) => f)]);
  for (let f = 0; f < t.faces.length; f++) {
    if (touched.has(f)) continue;
    for (const tri of t.faces[f]) tris.push(t.tris[tri * 3], t.tris[tri * 3 + 1], t.tris[tri * 3 + 2]);
  }
  const newVerts = new Set<number>();
  for (const [f, i] of ring) {
    const l = t.loops[f];
    const [v0, v1, v2, v3_] = [l[i], l[(i + 1) % 4], l[(i + 2) % 4], l[(i + 3) % 4]];
    const entry = along(v0, v1);
    const exit = along(v3_, v2);
    const rails: [number, number][] = [[v0, v3_], ...entry.map((e, k) => [e, exit[k]] as [number, number]), [v1, v2]];
    for (let r = 0; r < rails.length - 1; r++) {
      const [A, B] = rails[r];
      const [C, D] = rails[r + 1];
      tris.push(A, C, D, A, D, B);
    }
    entry.forEach((v) => newVerts.add(v));
    exit.forEach((v) => newVerts.add(v));
  }
  for (const [f, i] of ends) {
    const l = t.loops[f];
    const [a, b, c] = [l[i], l[(i + 1) % 3], l[(i + 2) % 3]];
    const chain = [a, ...along(a, b), b];
    for (let k = 0; k < chain.length - 1; k++) tris.push(chain[k], chain[k + 1], c);
  }
  return { mesh: { pos, tris }, selVerts: [...newVerts], info: `Corte em loop em ${ring.size} face(s)` };
}

// Espelhar: fica a metade do lado escolhido e ela é copiada pro outro, soldando no meio (simetria de personagem).
export function mirror(t: Topology, axis: "x" | "y" | "z", keep: "+" | "-" = "+", at = 0): EditResult {
  const ax = { x: 0, y: 1, z: 2 }[axis];
  const sign = keep === "+" ? 1 : -1;
  const pos = t.pos.slice();
  const nv = pos.length / 3;
  let [lo, hi] = [Infinity, -Infinity];
  for (let i = 0; i < nv; i++) {
    lo = Math.min(lo, pos[i * 3 + ax]);
    hi = Math.max(hi, pos[i * 3 + ax]);
  }
  const eps = Math.min(1e-4, (hi - lo) * 1e-3);
  // Lado de cada vértice: 1 fica, -1 sai, 0 está no plano.
  const side: number[] = [];
  for (let i = 0; i < nv; i++) {
    const d = (pos[i * 3 + ax] - at) * sign;
    side.push(Math.abs(d) <= eps ? 0 : Math.sign(d));
    if (!side[i]) pos[i * 3 + ax] = at;
  }
  const cuts = new Map<string, number>();
  const cut = (a: number, b: number) => {
    const k = ekey(a, b);
    let id = cuts.get(k);
    if (id === undefined) {
      const [p, q] = a < b ? [a, b] : [b, a];
      const f = (at - pos[p * 3 + ax]) / (pos[q * 3 + ax] - pos[p * 3 + ax]);
      id = pos.length / 3;
      for (let c = 0; c < 3; c++) pos.push(c === ax ? at : pos[p * 3 + c] + (pos[q * 3 + c] - pos[p * 3 + c]) * f);
      side.push(0);
      cuts.set(k, id);
    }
    return id;
  };
  const tris: number[] = [];
  const clip = (l: number[]) => {
    const ring: number[] = [];
    l.forEach((v, i) => {
      const w = l[(i + 1) % l.length];
      if (side[v] >= 0) ring.push(v);
      if (side[v] * side[w] < 0) ring.push(cut(v, w));
    });
    for (let i = 1; i < ring.length - 1; i++) tris.push(ring[0], ring[i], ring[i + 1]);
  };
  for (let f = 0; f < t.faces.length; f++) {
    const l = t.loops[f];
    // Face em cima do plano ficaria presa dentro da peça.
    if (!l.some((v) => side[v] > 0)) continue;
    const own = t.faces[f].map((tri) => t.tris.slice(tri * 3, tri * 3 + 3));
    if (l.every((v) => side[v] >= 0)) tris.push(...own.flat());
    else clip(l);
  }
  if (!tris.length) throw new Error("Não sobra nada desse lado da peça. Escolha o outro lado");
  const copy = new Map<number, number>();
  const mirrored = (v: number) => {
    if (side[v] === 0) return v;
    let id = copy.get(v);
    if (id === undefined) {
      id = pos.length / 3;
      const p = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
      p[ax] = 2 * at - p[ax];
      pos.push(...p);
      copy.set(v, id);
    }
    return id;
  };
  const half = tris.length;
  for (let i = 0; i < half; i += 3) tris.push(mirrored(tris[i]), mirrored(tris[i + 2]), mirrored(tris[i + 1]));
  return { mesh: compact(pos, tris).mesh, info: `Espelhado no eixo ${axis.toUpperCase()}` };
}

// Chanfro nas arestas: cada aresta escolhida vira uma faixa inclinada de largura "width".
// Funciona em arestas entre duas faces (quinas de caixas, bordas de peças low-poly).
export function bevel(t: Topology, s: Selection, width: number): EditResult {
  let edges = s.edges ?? [];
  if (!edges.length && s.faces?.length) {
    // Faces escolhidas: chanfra a borda da região.
    const count = new Map<string, [number, number]>();
    const n = new Map<string, number>();
    for (const f of s.faces) {
      const l = t.loops[f];
      for (let i = 0; i < l.length; i++) {
        const k = ekey(l[i], l[(i + 1) % l.length]);
        n.set(k, (n.get(k) ?? 0) + 1);
        count.set(k, [l[i], l[(i + 1) % l.length]]);
      }
    }
    edges = [...n].filter(([, c]) => c === 1).map(([k]) => count.get(k)!);
  }
  if (!edges.length) throw new Error("Escolha arestas pra chanfrar");
  // Cada aresta chanfrada: os dois vértices "se abrem" pra dentro de cada face vizinha.
  const edgeFaces = new Map<string, number[]>();
  t.loops.forEach((l, f) => {
    for (let i = 0; i < l.length; i++) {
      const k = ekey(l[i], l[(i + 1) % l.length]);
      const list = edgeFaces.get(k);
      if (list) list.push(f);
      else edgeFaces.set(k, [f]);
    }
  });
  const pos = t.pos.slice();
  // Vértice novo por (face, vértice): o vértice andou pra dentro daquela face, ao longo da aresta da face que não é chanfrada.
  const split = new Map<string, number>();
  const bevelSet = new Set(edges.map(([a, b]) => ekey(a, b)));
  const faceVert = (f: number, v: number) => split.get(`${f}:${v}`) ?? v;
  for (const [a, b] of edges) {
    const fs = edgeFaces.get(ekey(a, b)) ?? [];
    if (fs.length !== 2) throw new Error(`Aresta ${a}-${b} não fica entre duas faces`);
    for (const f of fs) {
      const l = t.loops[f];
      for (const v of [a, b]) {
        if (split.has(`${f}:${v}`)) continue;
        const i = l.indexOf(v);
        const prev = l[(i - 1 + l.length) % l.length];
        const next = l[(i + 1) % l.length];
        const e1 = v3(t, prev).sub(v3(t, v));
        const e2 = v3(t, next).sub(v3(t, v));
        const u1 = e1.clone().normalize();
        const u2 = e2.clone().normalize();
        const theta = Math.acos(THREE.MathUtils.clamp(u1.dot(u2), -1, 1));
        const b1 = bevelSet.has(ekey(v, prev));
        const b2 = bevelSet.has(ekey(v, next));
        let p: THREE.Vector3;
        if (b1 && b2) {
          // As duas arestas do canto são chanfradas: anda pela bissetriz até ficar a "width" das duas.
          const d = u1.clone().add(u2).normalize();
          const dist = Math.min(width / Math.max(Math.sin(theta / 2), 0.05), Math.min(e1.length(), e2.length()) * 0.45);
          p = v3(t, v).addScaledVector(d, dist);
        } else {
          // Só uma: escorrega pela outra aresta da face até ficar a "width" da chanfrada.
          const slide = b1 ? e2 : e1;
          const dist = Math.min(width / Math.max(Math.sin(theta), 0.05), slide.length() * 0.45);
          p = v3(t, v).addScaledVector(slide.clone().normalize(), dist);
        }
        split.set(`${f}:${v}`, pos.length / 3);
        pos.push(p.x, p.y, p.z);
      }
    }
  }
  const tris: number[] = [];
  const sel: number[] = [];
  // Faces com vértice afastado: refaz em leque com os vértices trocados.
  t.loops.forEach((l, f) => {
    const ring = l.map((v) => faceVert(f, v));
    if (ring.every((v, i) => v === l[i])) {
      for (const tri of t.faces[f]) tris.push(t.tris[tri * 3], t.tris[tri * 3 + 1], t.tris[tri * 3 + 2]);
      return;
    }
    for (let i = 1; i < ring.length - 1; i++) tris.push(ring[0], ring[i], ring[i + 1]);
  });
  // A faixa do chanfro e os cantos onde várias arestas chanfradas se encontram.
  const cornerFaces = new Map<number, Set<number>>();
  for (const [a, b] of edges) {
    const [f1, f2] = edgeFaces.get(ekey(a, b))!;
    const l1 = t.loops[f1];
    const forward = l1[(l1.indexOf(a) + 1) % l1.length] === b;
    const [x, y] = forward ? [a, b] : [b, a];
    sel.push(tris.length / 3, tris.length / 3 + 1);
    tris.push(faceVert(f1, y), faceVert(f1, x), faceVert(f2, x), faceVert(f1, y), faceVert(f2, x), faceVert(f2, y));
    for (const v of [a, b]) {
      const set = cornerFaces.get(v) ?? new Set<number>();
      set.add(f1).add(f2);
      cornerFaces.set(v, set);
    }
  }
  // Canto: o vértice original fica de fora; os pontos que ele virou formam um polígono que tampa o buraco.
  for (const [v, fs] of cornerFaces) {
    const pts = [...fs].map((f) => faceVert(f, v)).filter((p) => p !== v);
    const uniq = [...new Set(pts)];
    if (uniq.length < 3) continue;
    const c = uniq.reduce((acc, p) => acc.add(v3({ pos, tris }, p)), new THREE.Vector3()).divideScalar(uniq.length);
    const out = v3(t, v).sub(c).normalize();
    const u = v3({ pos, tris }, uniq[0]).sub(c).normalize();
    const w = out.clone().cross(u);
    uniq.sort((p, q) => {
      const a = v3({ pos, tris }, p).sub(c);
      const b = v3({ pos, tris }, q).sub(c);
      return Math.atan2(a.dot(w), a.dot(u)) - Math.atan2(b.dot(w), b.dot(u));
    });
    for (let i = 1; i < uniq.length - 1; i++) tris.push(uniq[0], uniq[i], uniq[i + 1]);
  }
  return { mesh: compact(pos, tris).mesh, selTris: sel, info: `${edges.length} aresta(s) chanfrada(s)` };
}

// Depois de reconstruir, devolve a seleção em números de face/vértice da malha nova.
export function resolveSelection(t: Topology, r: EditResult): Selection {
  if (r.selTris?.length) return { faces: [...new Set(r.selTris.map((tri) => t.triFace[tri]).filter((f) => f >= 0))] };
  if (r.selVerts?.length) return { vertices: r.selVerts.filter((v) => v < t.pos.length / 3) };
  return {};
}

export { checkSelection, ekey };
