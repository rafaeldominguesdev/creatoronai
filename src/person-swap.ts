// Troca o detalhe de uma Pessoa que já está na cena: monta outra igual ao lado, com o detalhe pedido, e passa só as malhas.
// Lugar, ossos, animações, cores e valores das expressões ficam como estavam.
import * as THREE from "three";
import { buildPerson, type PersonLook } from "./person.js";
import type { Detail } from "./person-detail.js";
import { addGroup, find, freeName } from "./scene.js";
import { shapesOf } from "./shapes.js";

export const personOf = (o: THREE.Object3D) => o.userData.person as PersonLook | undefined;
const body = ["pele", "camisa", "calca", "sapatos", "solas"];

function pieces(look: PersonLook): Map<string, THREE.Mesh> {
  const base = freeName("pessoa_troca");
  const group = addGroup({ name: base });
  const out = new Map<string, THREE.Mesh>();
  try {
    buildPerson({ base, part: (s) => freeName(`${base}_${s}`), bone: (s) => freeName(`${base}_${s}`), clips: false }, look);
    group.traverse((o) => o instanceof THREE.Mesh && out.set(o.userData.part, o));
  } finally {
    group.removeFromParent();
  }
  return out;
}

const same = (a: THREE.BufferGeometry, b: THREE.BufferGeometry) => {
  const [p, q] = [a.getAttribute("position").array, b.getAttribute("position").array];
  return p.length === q.length && (a.index?.count ?? 0) === (b.index?.count ?? 0) && p.every((v, i) => Math.abs(v - q[i]) < 1e-5);
};

export function setPersonDetail(name: string, detail: Detail): { name: string; from: Detail; before: number; after: number; kept: string[] } {
  let base: THREE.Object3D | null = find(name);
  while (base && !personOf(base)) base = base.parent;
  if (!base) throw new Error(`"${name}" não é uma pessoa da biblioteca (ou foi criada numa versão antiga, sem a receita guardada). Crie com add_prefab kind person e look.detail, ou use simplify_mesh com tolerance 0.3`);
  const look = personOf(base)!;
  const count = () => {
    let n = 0;
    base!.traverse((o) => o instanceof THREE.Mesh && (n += (o.geometry.index ?? o.geometry.getAttribute("position")).count / 3));
    return n;
  };
  const before = count();
  if (look.detail === detail) return { name: base.name, from: detail, before, after: before, kept: [] };
  const [old, next] = [pieces(look), pieces({ ...look, detail })];
  const mine: THREE.Mesh[] = [];
  base.traverse((o) => o instanceof THREE.Mesh && next.has(o.userData.part) && mine.push(o));
  // Peça que alguém editou fica como está. O corpo troca junto, senão abriria fresta entre a roupa e a pele.
  const edited = new Set(mine.filter((m) => m.userData.uv || !same(m.geometry, old.get(m.userData.part)!.geometry)).map((m) => m.userData.part as string));
  if (body.some((p) => edited.has(p))) body.forEach((p) => edited.add(p));
  const kept: string[] = [];
  for (const m of mine) {
    const part = m.userData.part as string;
    if (edited.has(part)) {
      kept.push(m.name);
      continue;
    }
    const [was, now] = [old.get(part)!, next.get(part)!];
    m.geometry = now.geometry;
    const { polys: _, ...data } = m.userData;
    const ready = new Map(shapesOf(was).map((s) => [s.name, s.id]));
    const shapes = shapesOf(m).map((s) => (ready.get(s.name) === s.id ? { ...s, id: shapesOf(now).find((n) => n.name === s.name)?.id ?? s.id } : s));
    m.userData = { ...data, ...(now.userData.spec ? { spec: now.userData.spec } : {}), ...(shapes.length ? { shapes } : {}) };
  }
  if (kept.length < mine.length) base.userData = { ...base.userData, person: { ...look, detail } };
  return { name: base.name, from: look.detail, before, after: count(), kept };
}
