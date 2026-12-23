import * as THREE from "three";
import type { Manifold as Solid, ManifoldToplevel } from "manifold-3d";
import { deleteObject, editMesh, find, scene } from "./scene.js";
import * as ops from "./meshops.js";
import * as topo from "./topology.js";
import { bakeModifiers, shownGeometry } from "./modifiers.js";

// Furar, juntar e ficar com a parte em comum. A conta é da biblioteca manifold, que só trabalha com malha
// fechada e sempre devolve malha fechada (a three-bvh-csg deixava rachaduras nas emendas).

export type CombineOp = "subtract" | "union" | "intersect";

let lib: Promise<ManifoldToplevel> | null = null;
const load = () =>
  // Só carrega no primeiro corte: é a parte mais pesada do app.
  (lib ??= Promise.all([import("manifold-3d"), import("manifold-3d/manifold.wasm")]).then(async ([make, wasm]) => {
    const m = await make.default({ wasmBinary: wasm.default } as any);
    m.setup();
    return m;
  }));

interface Raw {
  pos: number[];
  tris: number[];
}

// Malha soldada da peça no espaço de quem vai ser cortado.
function rawIn(mesh: THREE.Mesh, inverse: THREE.Matrix4): Raw {
  const w = topo.weld(shownGeometry(mesh));
  const m = new THREE.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld);
  const v = new THREE.Vector3();
  for (let i = 0; i < w.pos.length; i += 3) v.fromArray(w.pos, i).applyMatrix4(m).toArray(w.pos, i);
  const tris = w.tris;
  if (m.determinant() < 0) for (let i = 0; i < tris.length; i += 3) [tris[i + 1], tris[i + 2]] = [tris[i + 2], tris[i + 1]];
  return { pos: w.pos, tris };
}

function assertClosed(name: string, r: Raw) {
  const edges = new Map<string, number>();
  let volume = 0;
  const at = (i: number) => new THREE.Vector3().fromArray(r.pos, r.tris[i] * 3);
  for (let t = 0; t < r.tris.length; t += 3) {
    volume += at(t).dot(at(t + 1).cross(at(t + 2)));
    for (let e = 0; e < 3; e++) {
      const [a, b] = [r.tris[t + e], r.tris[t + ((e + 1) % 3)]];
      const k = topo.ekey(a, b);
      edges.set(k, (edges.get(k) ?? 0) + (a < b ? 1 : -1));
    }
  }
  if (!r.tris.length || [...edges.values()].some((n) => n !== 0))
    throw new Error(`"${name}" é uma peça aberta (tem um lado sem tampa, como um plano ou um vaso de parede fina). Só dá pra furar e juntar peças fechadas: feche a malha com edit_mesh (fill) ou use uma peça com volume`);
  // Peça do avesso: vira pra fora antes da conta.
  if (volume < 0) for (let i = 0; i < r.tris.length; i += 3) [r.tris[i + 1], r.tris[i + 2]] = [r.tris[i + 2], r.tris[i + 1]];
}

interface Plane {
  n: THREE.Vector3;
  d: number;
  area: number;
  verts: Set<number>;
}
function planes(r: Raw, slack: number): Plane[] {
  const out = new Map<string, Plane[]>();
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let t = 0; t < r.tris.length; t += 3) {
    v.forEach((p, c) => p.fromArray(r.pos, r.tris[t + c] * 3));
    const n = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0]));
    const area = n.length();
    if (area < 1e-14) continue;
    n.divideScalar(area);
    const d = n.dot(v[0]);
    const key = n.toArray().map((c) => Math.round(c * 500)).join();
    const list = out.get(key) ?? [];
    let hit = list.find((p) => p.n.dot(n) > 1 - 1e-8 && Math.abs(p.d - d) < slack);
    if (!hit) list.push((hit = { n, d, area: 0, verts: new Set() }));
    hit.area += area;
    for (let c = 0; c < 3; c++) hit.verts.add(r.tris[t + c]);
    out.set(key, list);
  }
  return [...out.values()].flat().sort((a, b) => b.area - a.area).slice(0, 600);
}

// Faces que encostam exatas (a porta que acaba rente ao chão) em peça girada ficam a um nada uma da outra,
// e sobraria uma película. A ferramenta passa um tiquinho da face, pro lado em que isso não muda o resultado.
function overlap(tool: Raw, base: Raw, op: CombineOp, size: number) {
  const slack = size * 2e-5;
  const step = size * 1e-4;
  const mine = planes(base, slack);
  const move = new Map<number, THREE.Vector3>();
  for (const p of planes(tool, slack)) {
    for (const q of mine) {
      const same = p.n.dot(q.n);
      if (Math.abs(same) < 1 - 1e-8 || Math.abs(p.d * Math.sign(same) - q.d) > slack) continue;
      for (const i of p.verts) {
        const v = new THREE.Vector3().fromArray(tool.pos, i * 3);
        const off = q.d - q.n.dot(v);
        const by = op !== "union" ? off + step : same < 0 ? off - step : off;
        move.set(i, (move.get(i) ?? new THREE.Vector3()).addScaledVector(q.n, by));
      }
      break;
    }
  }
  for (const [i, d] of move) d.add(new THREE.Vector3().fromArray(tool.pos, i * 3)).toArray(tool.pos, i * 3);
}

// Triângulos vizinhos no mesmo plano formam uma face só no modo de edição.
function flatFaces(m: topo.Mesh): topo.Mesh {
  const nt = m.tris.length / 3;
  const at = (i: number) => new THREE.Vector3().fromArray(m.pos, i * 3);
  const box = new THREE.Box3().setFromArray(m.pos);
  const slack = Math.max(2e-5, box.getSize(new THREE.Vector3()).length() * 2e-5);
  const edges = new Map<string, number[]>();
  const normals: THREE.Vector3[] = [];
  const area: number[] = [];
  for (let t = 0; t < nt; t++) {
    const v = m.tris.slice(t * 3, t * 3 + 3);
    for (let e = 0; e < 3; e++) {
      const k = topo.ekey(v[e], v[(e + 1) % 3]);
      edges.set(k, [...(edges.get(k) ?? []), t]);
    }
    const n = at(v[1]).sub(at(v[0])).cross(at(v[2]).sub(at(v[0])));
    area.push(n.length());
    normals.push(n.normalize());
  }
  const group = new Array<number>(nt).fill(-1);
  const parts: number[][] = [];
  // Começa pelo maior triângulo de cada face, que tem a direção mais certa.
  for (const seed of area.map((_, t) => t).sort((a, b) => area[b] - area[a])) {
    if (group[seed] >= 0) continue;
    const id = parts.length;
    group[seed] = id;
    const part = [seed];
    const n = normals[seed];
    const d = n.dot(at(m.tris[seed * 3]));
    for (const t of part)
      for (let e = 0; e < 3; e++)
        for (const u of edges.get(topo.ekey(m.tris[t * 3 + e], m.tris[t * 3 + ((e + 1) % 3)]))!) {
          if (group[u] >= 0 || n.dot(normals[u]) < 0.99) continue;
          if ([0, 1, 2].some((c) => Math.abs(n.dot(at(m.tris[u * 3 + c])) - d) > slack)) continue;
          group[u] = id;
          part.push(u);
        }
    parts.push(part);
  }
  const order = parts.flat();
  return { pos: m.pos, tris: order.flatMap((t) => m.tris.slice(t * 3, t * 3 + 3)), group: parts.flatMap((p, id) => p.map(() => (p.length > 1 ? id : -1))) };
}

export interface CombineResult {
  used: string[];
  missed: string[];
  parts: number;
  baked: boolean; // a peça tinha modificadores, que foram aplicados antes
}

export async function combine(opts: { name: string; tools: string[]; op: CombineOp; keep: boolean }): Promise<CombineResult> {
  const { op } = opts;
  const base = find(opts.name);
  if (!(base instanceof THREE.Mesh)) throw new Error(`"${opts.name}" é um grupo. Escolha a peça de dentro dele que vai mudar`);
  const tops = [...new Set(opts.tools)].map((n) => find(n));
  if (!tops.length) throw new Error("Diga com qual peça: with");
  const cutters: THREE.Mesh[] = [];
  for (const o of tops) {
    let any = false;
    o.traverse((m) => {
      if (m === base) throw new Error(o === base ? `"${opts.name}" não combina com ela mesma. Escolha outra peça` : `"${opts.name}" está dentro de "${o.name}". Escolha outra peça`);
      if (!(m instanceof THREE.Mesh)) return;
      any = true;
      if (!cutters.includes(m)) cutters.push(m);
    });
    if (!any) throw new Error(`"${o.name}" não tem nenhuma peça dentro`);
  }

  const { Manifold, Mesh } = await load();
  scene.updateMatrixWorld(true);
  const inverse = base.matrixWorld.clone().invert();
  const live: Solid[] = [];
  const own = <T extends Solid>(m: T): T => (live.push(m), m);
  const solid = (r: Raw, name: string) => {
    const m = own(new Manifold(new Mesh({ numProp: 3, vertProperties: new Float32Array(r.pos), triVerts: new Uint32Array(r.tris) })));
    if (m.status() !== "NoError") throw new Error(`Não deu pra usar "${name}": a malha dela tem faces cruzadas ou repetidas`);
    return m;
  };
  const raw = (m: Solid): Raw => {
    const g = m.getMesh();
    return { pos: Array.from(g.vertProperties), tris: Array.from(g.triVerts) };
  };
  const count = (m: Solid) => m.decompose().map(own).filter((p) => p.volume() > 0).length;
  const crease = Math.min(80, Math.max(35, ...[base, ...cutters].map((m) => softest(m))));

  try {
    const a = rawIn(base, inverse);
    assertClosed(base.name, a);
    const size = new THREE.Box3().setFromArray(a.pos).getSize(new THREE.Vector3()).length();
    const first = solid(a, base.name);
    let cur = first;
    let curRaw = a;
    const used: string[] = [];
    let waiting = cutters.map((m) => {
      const r = rawIn(m, inverse);
      assertClosed(m.name, r);
      return { m, r };
    });
    // Juntar: uma peça pode encostar só em outra que ainda vai entrar, então tenta até ninguém mais encostar.
    for (let moved = true; moved && waiting.length; ) {
      moved = false;
      const later: typeof waiting = [];
      for (const w of waiting) {
        const r = { pos: w.r.pos.slice(), tris: w.r.tris };
        overlap(r, op === "union" ? curRaw : a, op, size);
        const tool = solid(r, w.m.name);
        if (op === "union") {
          const next = own(cur.add(tool));
          if (count(next) >= count(cur) + count(tool)) {
            later.push(w);
            continue;
          }
          cur = next;
          curRaw = raw(cur);
        } else {
          const common = own(first.intersect(tool)).volume();
          if (common <= Math.min(first.volume(), tool.volume()) * 1e-6 || common <= first.volume() * 1e-9) {
            later.push(w);
            continue;
          }
          cur = own(op === "subtract" ? cur.subtract(tool) : cur.intersect(tool));
        }
        used.push(w.m.name);
        moved = true;
      }
      waiting = later;
      if (op !== "union") break;
    }
    const missed = waiting.map((w) => w.m.name);
    const names = missed.map((n) => `"${n}"`).join(", ");
    if (missed.length && (op !== "subtract" || !used.length))
      throw new Error(`${names} não ${missed.length > 1 ? "encostam" : "encosta"} em "${opts.name}". Mova ${missed.length > 1 ? "as peças" : "a peça"} até uma entrar na outra e tente de novo`);
    if (cur.isEmpty() || cur.volume() <= first.volume() * 1e-9) throw new Error(op === "subtract" ? `Não sobraria nada de "${opts.name}": a outra peça cobre ela inteira` : "As peças não têm nenhuma parte em comum");
    if (cur.status() !== "NoError") throw new Error("A conta não fechou com essas peças. Mova uma delas um pouquinho e tente de novo");

    const parts = count(cur);
    // Junta pontos quase iguais e tira faces que viraram linha antes de guardar.
    const result = flatFaces(topo.weld(topo.toGeometry(raw(cur))));
    const baked = bakeModifiers(base);
    base.userData.crease = crease;
    await editMesh(opts.name, () => topo.toGeometry(result));
    if (!opts.keep) {
      const eaten = new Set<THREE.Object3D>(cutters.filter((m) => used.includes(m.name)));
      for (const m of eaten) {
        // Filho que não entrou na conta sobe um nível em vez de sumir junto.
        for (const c of [...m.children]) if (!eaten.has(c)) m.parent!.attach(c);
      }
      for (const m of eaten) if (scene.getObjectByName(m.name)) deleteObject(m.name);
      for (const o of tops) if (scene.getObjectByName(o.name) && !(o instanceof THREE.Mesh) && !o.children.length) deleteObject(o.name);
    }
    return { used, missed, parts, baked };
  } finally {
    for (const m of live) m.delete();
  }
}

// Maior ângulo entre faces que a peça mostra como curva: até ali a emenda continua lisa, acima é quina viva.
function softest(mesh: THREE.Mesh): number {
  if (mesh.userData.flat) return 0;
  const c = (mesh.userData.crease as number | undefined) ?? ops.creaseOf(shownGeometry(mesh));
  if (c < 180) return c;
  return ops.softAngle(shownGeometry(mesh)) + 1;
}
