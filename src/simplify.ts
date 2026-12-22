/// <reference path="./wasm.d.ts" />
import * as THREE from "three";
import { MeshoptSimplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";
import { boxUV } from "./meshops.js";

// Menos polígonos com a mesma cara: tira primeiro o ponto que menos muda a forma (erro quadrático) e não rasga
// emenda de textura, quina viva nem borda aberta. Quem calcula é o meshoptimizer (MIT), que já vem com o three.js.
export const simplifyReady: Promise<void> = MeshoptSimplifier.ready;

// Junta vértices iguais em todos os dados pedidos. O mergeVertices do three.js monta um texto por vértice e demora demais em malha pesada.
export function weld(geo: THREE.BufferGeometry, names = Object.keys(geo.attributes)): { index: Uint32Array; from: Uint32Array } {
  const attrs = names.filter((n) => geo.getAttribute(n)).map((n) => geo.getAttribute(n) as THREE.BufferAttribute);
  const count = geo.getAttribute("position").count;
  const width = attrs.reduce((n, a) => n + a.itemSize, 0);
  const box = new THREE.Box3().setFromBufferAttribute(geo.getAttribute("position") as THREE.BufferAttribute);
  const step = Math.max(box.getSize(new THREE.Vector3()).length() * 1e-6, 1e-9);
  const keys = new Int32Array(count * width);
  let at = 0;
  for (const [k, a] of attrs.entries()) {
    const unit = names[k] === "position" ? step : 1e-4;
    for (let i = 0; i < count; i++) for (let c = 0; c < a.itemSize; c++) keys[i * width + at + c] = Math.round(a.getComponent(i, c) / unit);
    at += a.itemSize;
  }
  let size = 1024;
  while (size < count * 2) size *= 2;
  const table = new Int32Array(size).fill(-1);
  const remap = new Uint32Array(count);
  const from: number[] = [];
  for (let i = 0; i < count; i++) {
    let h = 17;
    for (let c = 0; c < width; c++) h = Math.imul(h ^ keys[i * width + c], 0x5bd1e995) ^ (h >>> 13);
    let slot = (h ^ (h >>> 15)) & (size - 1);
    for (;;) {
      const id = table[slot];
      if (id < 0) {
        table[slot] = from.length;
        remap[i] = from.length;
        from.push(i);
        break;
      }
      let same = true;
      for (let c = 0; c < width && same; c++) same = keys[from[id] * width + c] === keys[i * width + c];
      if (same) {
        remap[i] = id;
        break;
      }
      slot = (slot + 1) & (size - 1);
    }
  }
  const n = geo.index ? geo.index.count : count;
  const index = new Uint32Array(n);
  for (let i = 0; i < n; i++) index[i] = remap[geo.index ? geo.index.getX(i) : i];
  return { index, from: Uint32Array.from(from) };
}

// Fica só com os vértices que o índice usa. from diz de qual vértice da malha de origem cada um veio.
function take(geo: THREE.BufferGeometry, index: ArrayLike<number>, from: Uint32Array, names: string[]): THREE.BufferGeometry {
  const map = new Int32Array(from.length).fill(-1);
  const used: number[] = [];
  const next = new Uint32Array(index.length);
  for (let i = 0; i < index.length; i++) {
    if (map[index[i]] < 0) {
      map[index[i]] = used.length;
      used.push(from[index[i]]);
    }
    next[i] = map[index[i]];
  }
  const out = new THREE.BufferGeometry();
  for (const name of names) {
    const src = geo.getAttribute(name) as THREE.BufferAttribute;
    if (!src) continue;
    const Type = (src.array.constructor as Float32ArrayConstructor);
    const data = new Type(used.length * src.itemSize);
    for (let i = 0; i < used.length; i++) for (let c = 0; c < src.itemSize; c++) data[i * src.itemSize + c] = src.array[used[i] * src.itemSize + c];
    out.setAttribute(name, new THREE.BufferAttribute(data, src.itemSize, src.normalized));
  }
  return out.setIndex(new THREE.BufferAttribute(used.length > 65535 ? next : Uint16Array.from(next), 1));
}

// Coordenada de textura em metros, tirada da forma: dá pra refazer depois, sem prender a malha nas emendas dela.
function isBoxUV(geo: THREE.BufferGeometry): boolean {
  const uv = geo.getAttribute("uv");
  if (!uv || !geo.getAttribute("normal")) return false;
  const probe = new THREE.BufferGeometry();
  const step = Math.max(1, Math.floor(uv.count / 500));
  const [pos, nor, want]: number[][] = [[], [], []];
  for (let i = 0; i < uv.count; i += step) {
    for (const [list, name] of [[pos, "position"], [nor, "normal"]] as const) for (let c = 0; c < 3; c++) list.push(geo.getAttribute(name).getComponent(i, c));
    want.push(uv.getX(i), uv.getY(i));
  }
  probe.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  probe.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  boxUV(probe);
  const got = probe.getAttribute("uv").array;
  return want.every((v, i) => Math.abs(v - got[i]) < 1e-4);
}

export interface LighterOptions {
  // Quantos triângulos ficar; sem isto, o mínimo que o erro permitir.
  triangles?: number;
  // Quanto a superfície pode sair do lugar, em unidades da malha; sem isto, o que for preciso pra chegar em triangles.
  error?: number;
  // Peça facetada: cada face volta a ter a sua normal.
  flat?: boolean;
}

export function lighter(src: THREE.BufferGeometry, opts: LighterOptions): THREE.BufferGeometry {
  if (!src.getAttribute("normal")) src.computeVertexNormals();
  const before = (src.index ? src.index.count : src.getAttribute("position").count) / 3;
  const target = Math.max(0, Math.floor(opts.triangles ?? 0));
  if (target >= before) return src;
  const derived = isBoxUV(src);
  const all = Object.keys(src.attributes).filter((n) => n !== "tangent" && !(derived && n === "uv"));
  const kept = opts.flat ? all.filter((n) => n !== "normal") : all;
  const { index, from } = weld(src, kept);

  const pos = src.getAttribute("position");
  const xyz = new Float32Array(from.length * 3);
  for (let i = 0; i < from.length; i++) for (let c = 0; c < 3; c++) xyz[i * 3 + c] = pos.getComponent(from[i], c);
  // Normal e UV pesam na escolha do ponto que sai; pesos de osso e cor só acompanham o vértice.
  const uv = kept.includes("uv") ? src.getAttribute("uv") : null;
  const nor = kept.includes("normal") ? src.getAttribute("normal") : null;
  const color = kept.includes("color") ? src.getAttribute("color") : null;
  const parts = [...(nor ? [[nor, 3, 0.5]] : []), ...(uv ? [[uv, 2, 1]] : []), ...(color ? [[color, 3, 0.5]] : [])] as [THREE.BufferAttribute, number, number][];
  if (!parts.length) parts.push([pos as THREE.BufferAttribute, 1, 0]);
  const width = parts.reduce((n, p) => n + p[1], 0);
  const extra = new Float32Array(from.length * width);
  let at = 0;
  for (const [a, n] of parts) {
    for (let i = 0; i < from.length; i++) for (let c = 0; c < n; c++) extra[i * width + at + c] = a.getComponent(from[i], c);
    at += n;
  }
  const weights = parts.flatMap(([, n, w]) => Array.from({ length: n }, () => w));

  // Pedaços de material diferente dividem a borda: ela fica parada, senão abriria uma fresta entre eles.
  const groups = src.groups.length > 1 ? src.groups : [{ start: 0, count: index.length, materialIndex: 0 }];
  let lock: Uint8Array | null = null;
  if (groups.length > 1) {
    const place = weld(src, ["position"]);
    const owner = new Int32Array(place.from.length).fill(-1);
    const shared = new Uint8Array(place.from.length);
    groups.forEach((g, k) => {
      for (let i = g.start; i < g.start + g.count; i++) {
        const v = place.index[i];
        if (owner[v] >= 0 && owner[v] !== k) shared[v] = 1;
        owner[v] = k;
      }
    });
    lock = new Uint8Array(from.length);
    for (let i = 0; i < index.length; i++) if (shared[place.index[i]]) lock[index[i]] = 1;
  }

  const limit = opts.error ?? 1e9;
  const pieces = groups.map((g) => {
    const part = index.subarray(g.start, g.start + g.count);
    const want = Math.floor((target * part.length) / index.length) * 3;
    const run = (flags: ("ErrorAbsolute" | "Prune" | "Permissive" | "Regularize")[]) => MeshoptSimplifier.simplifyWithAttributes(part.slice(), xyz, 3, extra, width, weights, lock, want, limit, flags)[0];
    let out = run(["ErrorAbsolute", "Regularize"]);
    // Malha cheia de emendas trava antes da hora: na segunda tentativa a emenda também pode ceder.
    if (out.length > Math.max(want * 1.3, 36)) {
      const loose = run(["ErrorAbsolute", "Permissive"]);
      if (loose.length < out.length * 0.8) out = loose;
    }
    return out;
  });
  const joined = new Uint32Array(pieces.reduce((n, p) => n + p.length, 0));
  let start = 0;
  const cut: { start: number; count: number; materialIndex: number }[] = [];
  pieces.forEach((p, i) => {
    joined.set(p, start);
    cut.push({ start, count: p.length, materialIndex: groups[i].materialIndex ?? 0 });
    start += p.length;
  });
  let out = take(src, joined, from, kept);
  if (src.groups.length) for (const g of cut) out.addGroup(g.start, g.count, g.materialIndex);
  if (opts.flat && joined.length) {
    const old = out.groups;
    out = out.toNonIndexed();
    out.groups = old;
    out.computeVertexNormals();
  }
  if (derived && joined.length) boxUV(out);
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}
