import * as THREE from "three";
import { toSrgb, type MaterialPics } from "./images.js";
import { bakedUV, dedupe, fileName, placed, splitGlb, type Model } from "./model.js";

export interface OutFile {
  // Nome ao lado do arquivo pedido; vazio é o próprio arquivo pedido.
  name: string;
  data: Uint8Array<ArrayBuffer>;
}

const text = (s: string) => new TextEncoder().encode(s) as Uint8Array<ArrayBuffer>;
const num = (v: number) => String(Math.round(v * 1e6) / 1e6 + 0);

// .gltf separado: descrição em texto, .bin com as malhas e cada imagem no seu arquivo.
export function writeGltf(glb: ArrayBuffer, base: string): OutFile[] {
  const { json, bin } = splitGlb(glb);
  const files: OutFile[] = [];
  const pictures = new Set<number>();
  for (const [i, img] of (json.images ?? []).entries()) {
    const v = json.bufferViews[img.bufferView];
    const name = `${base}_imagem_${i + 1}.${img.mimeType === "image/jpeg" ? "jpg" : img.mimeType === "image/webp" ? "webp" : "png"}`;
    files.push({ name, data: bin.slice(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength) });
    pictures.add(img.bufferView);
    delete img.bufferView;
    delete img.mimeType;
    img.uri = name;
  }
  // O .bin fica só com as malhas e animações, sem o buraco das imagens.
  const moved = new Map<number, number>();
  const views: any[] = [];
  const parts: Uint8Array[] = [];
  let at = 0;
  (json.bufferViews ?? []).forEach((v: any, i: number) => {
    if (pictures.has(i)) return;
    const part = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    moved.set(i, views.length);
    views.push({ ...v, byteOffset: at });
    parts.push(part);
    at += Math.ceil(part.length / 4) * 4;
  });
  const data = new Uint8Array(at);
  views.forEach((v, i) => data.set(parts[i], v.byteOffset));
  for (const a of json.accessors ?? []) if (a.bufferView !== undefined) a.bufferView = moved.get(a.bufferView);
  json.bufferViews = views;
  json.buffers = [{ uri: `${base}.bin`, byteLength: at }];
  return [{ name: "", data: text(JSON.stringify(json)) }, { name: `${base}.bin`, data }, ...files];
}

// .obj com .mtl e as imagens ao lado. Metros, Y pra cima.
export function writeObj(model: Model, pics: MaterialPics[], base: string): OutFile[] {
  const files: OutFile[] = [];
  const saved = new Map<object, string>();
  const names = new Set<string>();
  const unique = (raw: string, file = false) => {
    const clean = file ? fileName(raw) : raw.replace(/\s+/g, " ").trim() || "peca";
    let name = clean;
    for (let i = 2; names.has(name); i++) name = `${clean}_${i}`;
    names.add(name);
    return name;
  };
  const picture = (p?: { name: string; bytes: Uint8Array<ArrayBuffer> }) => {
    if (!p) return undefined;
    if (!saved.has(p)) {
      saved.set(p, `${base}_${p.name}`);
      files.push({ name: `${base}_${p.name}`, data: p.bytes });
    }
    return saved.get(p);
  };

  const mats = model.materials.map((m) => unique(m.name, true));
  const mtl = ["# CreatorOnAI"];
  model.materials.forEach((m, i) => {
    const p = pics[i];
    const rgb = (c: number[], k = 1) => c.slice(0, 3).map((v) => num(toSrgb(Math.min(1, v * k)))).join(" ");
    const [rough, metal] = [p.roughValue, p.metalValue];
    mtl.push("", `newmtl ${mats[i]}`, `Kd ${p.color ? "1 1 1" : rgb(m.color)}`);
    // Ns e Ks são o jeito antigo; Pr e Pm, o de hoje (Blender e outros).
    mtl.push(`Ns ${num(((1 - rough) * 30) ** 2)}`, `Ks ${[metal, metal, metal].map(num).join(" ")}`, `Pr ${num(rough)}`, `Pm ${num(metal)}`);
    if (m.emissive.some((c) => c > 0)) mtl.push(`Ke ${p.emissive ? "1 1 1" : rgb(m.emissive, Math.min(1, m.strength))}`);
    mtl.push(`d ${num(m.alpha === "BLEND" ? m.color[3] : 1)}`, "illum 2");
    const line = (key: string, name?: string) => name && mtl.push(`${key} ${name}`);
    line("map_Kd", picture(p.color));
    line("map_Pr", picture(p.rough));
    line("map_Pm", picture(p.metal));
    const relief = picture(p.normal);
    line("norm", relief);
    line("map_Bump", relief);
    line("map_Ke", picture(p.emissive));
  });

  const out: string[] = ["# CreatorOnAI: metros, Y pra cima", `mtllib ${base}.mtl`];
  let [v, vt, vn] = [1, 1, 1];
  names.clear();
  for (const piece of placed(model)) {
    out.push(`o ${unique(piece.name)}`);
    piece.mesh.prims.forEach((p, k) => {
      const [pos, nor, uv] = [piece.positions[k], piece.normals[k], bakedUV(p, model.materials[p.material])];
      const count = pos.length / 3;
      const a = dedupe(count, { data: pos, size: 3 });
      const b = uv && dedupe(count, { data: uv, size: 2 });
      const c = nor && dedupe(count, { data: nor, size: 3 });
      for (const i of a.first) out.push(`v ${num(pos[i * 3])} ${num(pos[i * 3 + 1])} ${num(pos[i * 3 + 2])}`);
      if (b) for (const i of b.first) out.push(`vt ${num(uv![i * 2])} ${num(uv![i * 2 + 1])}`);
      if (c) for (const i of c.first) out.push(`vn ${num(nor![i * 3])} ${num(nor![i * 3 + 1])} ${num(nor![i * 3 + 2])}`);
      out.push(`usemtl ${mats[p.material]}`);
      const corner = (i: number) => `${v + a.map[i]}/${b ? vt + b.map[i] : ""}/${c ? vn + c.map[i] : ""}`;
      for (let f = 0; f < p.index.length; f += 3) {
        const [x, y, z] = piece.flip ? [0, 2, 1] : [0, 1, 2];
        out.push(`f ${corner(p.index[f + x])} ${corner(p.index[f + y])} ${corner(p.index[f + z])}`);
      }
      v += a.first.length;
      vt += b?.first.length ?? 0;
      vn += c?.first.length ?? 0;
    });
  }
  return [{ name: "", data: text(out.join("\n") + "\n") }, { name: `${base}.mtl`, data: text(mtl.join("\n") + "\n") }, ...files];
}

// Junta pontos a menos de tol um do outro.
export function weld(position: Float32Array, tol: number): { map: Uint32Array; points: Float32Array } {
  const cell = tol * 8;
  const cells = new Map<number, number[]>();
  const map = new Uint32Array(position.length / 3);
  const points: number[] = [];
  const key = (x: number, y: number, z: number) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0;
  const [lo, hi] = [[0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < map.length; i++) {
    const p = [position[i * 3], position[i * 3 + 1], position[i * 3 + 2]];
    for (let c = 0; c < 3; c++) [lo[c], hi[c]] = [Math.floor((p[c] - tol) / cell), Math.floor((p[c] + tol) / cell)];
    let found = -1;
    for (let x = lo[0]; x <= hi[0] && found < 0; x++)
      for (let y = lo[1]; y <= hi[1] && found < 0; y++)
        for (let z = lo[2]; z <= hi[2] && found < 0; z++)
          found = cells.get(key(x, y, z))?.find((q) => Math.abs(points[q * 3] - p[0]) <= tol && Math.abs(points[q * 3 + 1] - p[1]) <= tol && Math.abs(points[q * 3 + 2] - p[2]) <= tol) ?? -1;
    if (found < 0) {
      found = points.length / 3;
      points.push(...p);
      const k = key(...(p.map((c) => Math.floor(c / cell)) as [number, number, number]));
      const list = cells.get(k);
      if (list) list.push(found);
      else cells.set(k, [found]);
    }
    map[i] = found;
  }
  return { map, points: Float32Array.from(points) };
}

export interface StlInfo {
  size: [number, number, number];
  // Peças com buraco e quantas bordas ficaram soltas.
  open: { name: string; edges: number }[];
  triangles: number;
}

// .stl binário pra impressão: milímetros, Z pra cima, base na mesa. Cada peça é conferida: sem borda solta, está fechada.
export function writeStl(model: Model, sizeMm?: number): { files: OutFile[]; info: StlInfo } {
  const pieces = placed(model);
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  for (const piece of pieces) for (const pos of piece.positions) for (let i = 0; i < pos.length; i += 3) box.expandByPoint(p.fromArray(pos, i));
  const size = box.getSize(new THREE.Vector3());
  const largest = Math.max(size.x, size.y, size.z) || 1;
  const k = sizeMm ? sizeMm / largest : 1000;
  const open: StlInfo["open"] = [];
  const solids: { points: Float32Array; tris: number[] }[] = [];
  let triangles = 0;
  for (const piece of pieces) {
    const all = new Float32Array(piece.positions.reduce((n, q) => n + q.length, 0));
    const tris: number[] = [];
    let at = 0;
    piece.mesh.prims.forEach((prim, i) => {
      all.set(piece.positions[i], at * 3);
      for (let f = 0; f < prim.index.length; f += 3) {
        const t = [prim.index[f] + at, prim.index[f + 1] + at, prim.index[f + 2] + at];
        tris.push(t[0], piece.flip ? t[2] : t[1], piece.flip ? t[1] : t[2]);
      }
      at += piece.positions[i].length / 3;
    });
    const own = new THREE.Box3().setFromArray(all).getSize(p);
    const { map, points } = weld(all, Math.max(own.x, own.y, own.z) * 2e-6);
    const kept: number[] = [];
    const edges = new Map<number, number>();
    const count = points.length / 3;
    for (let f = 0; f < tris.length; f += 3) {
      const t = [map[tris[f]], map[tris[f + 1]], map[tris[f + 2]]];
      if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue;
      kept.push(...t);
      for (let e = 0; e < 3; e++) {
        const [a, b] = [t[e], t[(e + 1) % 3]];
        const key = a < b ? a * count + b : b * count + a;
        const next = (edges.get(key) ?? 0) + (a < b ? 1 : -1);
        if (next) edges.set(key, next);
        else edges.delete(key);
      }
    }
    if (edges.size) open.push({ name: piece.name, edges: edges.size });
    triangles += kept.length / 3;
    solids.push({ points, tris: kept });
  }

  const data = new Uint8Array(84 + triangles * 50);
  const view = new DataView(data.buffer);
  data.set(text("CreatorOnAI, milimetros"), 0);
  view.setUint32(80, triangles, true);
  const mid = box.getCenter(new THREE.Vector3());
  const [a, b, c, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let at = 84;
  for (const { points, tris } of solids) {
    const get = (v: THREE.Vector3, i: number) => v.set((points[i * 3] - mid.x) * k, -(points[i * 3 + 2] - mid.z) * k, (points[i * 3 + 1] - box.min.y) * k);
    for (let f = 0; f < tris.length; f += 3) {
      get(a, tris[f]);
      get(b, tris[f + 1]);
      get(c, tris[f + 2]);
      n.subVectors(b, a).cross(p.subVectors(c, a)).normalize();
      for (const v of [n, a, b, c]) {
        view.setFloat32(at, v.x, true);
        view.setFloat32(at + 4, v.y, true);
        view.setFloat32(at + 8, v.z, true);
        at += 12;
      }
      at += 2;
    }
  }
  return { files: [{ name: "", data }], info: { size: [size.x * k, size.z * k, size.y * k], open, triangles } };
}

// .ply binário: uma malha só, com cor em cada ponto. Metros, Y pra cima.
export function writePly(model: Model, sample: (material: number, uv: Float32Array | undefined, vertex: number) => [number, number, number]): OutFile[] {
  const pieces = placed(model);
  let [points, faces] = [0, 0];
  for (const piece of pieces) for (const p of piece.mesh.prims) [points, faces] = [points + p.position.length / 3, faces + p.index.length / 3];
  const header = [
    "ply", "format binary_little_endian 1.0", "comment CreatorOnAI: metros, Y pra cima", `element vertex ${points}`,
    ...["x", "y", "z", "nx", "ny", "nz"].map((s) => `property float ${s}`),
    ...["red", "green", "blue"].map((s) => `property uchar ${s}`),
    `element face ${faces}`, "property list uchar int vertex_indices", "end_header", "",
  ].join("\n");
  const head = text(header);
  const data = new Uint8Array(head.length + points * 27 + faces * 13);
  data.set(head);
  const view = new DataView(data.buffer);
  let at = head.length;
  for (const piece of pieces)
    piece.mesh.prims.forEach((p, k) => {
      const [pos, nor] = [piece.positions[k], piece.normals[k]];
      for (let i = 0; i < pos.length / 3; i++) {
        for (let c = 0; c < 3; c++) {
          view.setFloat32(at + c * 4, pos[i * 3 + c], true);
          view.setFloat32(at + 12 + c * 4, nor ? nor[i * 3 + c] : c === 1 ? 1 : 0, true);
        }
        data.set(sample(p.material, p.uv, i), at + 24);
        at += 27;
      }
    });
  let first = 0;
  for (const piece of pieces)
    piece.mesh.prims.forEach((p) => {
      for (let f = 0; f < p.index.length; f += 3) {
        data[at] = 3;
        const [x, y, z] = piece.flip ? [0, 2, 1] : [0, 1, 2];
        view.setInt32(at + 1, first + p.index[f + x], true);
        view.setInt32(at + 5, first + p.index[f + y], true);
        view.setInt32(at + 9, first + p.index[f + z], true);
        at += 13;
      }
      first += p.position.length / 3;
    });
  return [{ name: "", data }];
}
