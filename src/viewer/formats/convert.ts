import * as THREE from "three";
import { USDZExporter } from "three/examples/jsm/exporters/USDZExporter.js";
import { isCollider } from "../../collision.js";
import { glbJson } from "../../godot-scene.js";
import type { Exported, Format } from "../../formats.js";
import { writeFbx } from "./fbx.js";
import { materialPics, toSrgb, type MaterialPics, type Pic } from "./images.js";
import { bakedUV, fileName, placed, readModel, type Model } from "./model.js";
import { writeGltf, writeObj, writePly, writeStl, type OutFile } from "./simple.js";

export interface ConvertOptions {
  format: Format;
  // Nome do arquivo pedido, sem a extensão.
  base: string;
  sizeMm?: number;
}

const n = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

// Transforma o .glb pronto no formato pedido.
export async function convert(glb: ArrayBuffer, o: ConvertOptions): Promise<Omit<Exported, "want">> {
  const model = readModel(glb);
  const base = fileName(o.base);
  const notes: string[] = [];
  let [meshes, triangles] = [0, 0];
  // Formas de colisão e versões de longe não são desenhadas junto com o objeto.
  const nodes = glbJson(glb).nodes as { name?: string; extras?: { lodLevel?: unknown } }[];
  for (const [i, node] of model.nodes.entries()) {
    if (node.mesh === undefined || nodes[i]?.extras?.lodLevel || isCollider(nodes[i]?.name ?? "")) continue;
    meshes++;
    for (const p of model.meshes[node.mesh].prims) triangles += p.index.length / 3;
  }
  const lost = (what: [boolean, string][]) => {
    const gone = what.filter(([has]) => has).map(([, name]) => name);
    if (gone.length) notes.push(`O formato .${o.format} não leva ${gone.join(", ").replace(/, ([^,]*)$/, " nem $1")}`);
  };
  const [bones, moves, lights] = [model.skins.length > 0, model.animations.length > 0, model.nodes.some((x) => x.light)];
  const flat: [boolean, string][] = [[bones, "ossos (saiu na pose de repouso)"], [moves, "animações"], [lights, "luzes"]];

  let files: OutFile[];
  switch (o.format) {
    case "glb":
      files = [{ name: "", data: new Uint8Array(glb) }];
      break;
    case "gltf":
      files = writeGltf(glb, base);
      break;
    case "fbx":
      files = await writeFbx(model, await materialPics(model, true), base);
      lost([[model.morphs, "expressões (deformação de malha)"]]);
      break;
    case "obj":
      files = writeObj(model, await materialPics(model), base);
      lost(flat);
      break;
    case "ply":
      files = writePly(model, await sampler(model));
      lost([...flat, [model.images.length > 0, "imagens (a cor foi pros pontos da malha)"]]);
      break;
    case "stl": {
      if (!triangles) throw new Error("Não há malha pra imprimir");
      const out = writeStl(model, o.sizeMm);
      files = out.files;
      triangles = out.info.triangles;
      const big = Math.max(...out.info.size);
      notes.push(`Mede ${out.info.size.map(n).join(" x ")} mm (largura, fundo, altura)`);
      if (!o.sizeMm && big > 250) notes.push(`Atenção: é maior que a mesa da maioria das impressoras (cerca de 220 mm). Passe size_mm com o tamanho do maior lado, ex.: 100`);
      if (big < 5) notes.push("Atenção: ficou menor que 5 mm. Passe size_mm com o tamanho do maior lado");
      const { open } = out.info;
      if (open.length) {
        const list = open.slice(0, 5).map((p) => `"${p.name}" (${p.edges} bordas soltas)`).join(", ");
        notes.push(`Atenção: a malha não está fechada em ${list}${open.length > 5 ? ` e mais ${open.length - 5}` : ""}. A impressora precisa de peça sem buraco: feche com edit_mesh (op fill) ou dê espessura à peça`);
      } else notes.push("Malha fechada: pronta pra fatiar");
      break;
    }
    case "usdz":
      files = [{ name: "", data: await usdz(model, await materialPics(model)) }];
      lost([[bones, "ossos (saiu na pose de repouso)"], [moves, "animações"], [lights, "luzes"]]);
      break;
  }
  return { files, meshes, triangles, notes };
}

// Cor de cada ponto: a do material vezes a da imagem naquele lugar.
async function sampler(model: Model) {
  const images = new Map<number, ImageData>();
  for (const m of model.materials) {
    if (!m.map || images.has(m.map.image)) continue;
    const src = model.images[m.map.image];
    const bmp = await createImageBitmap(new Blob([src.bytes], { type: src.mime }));
    // 512 basta: é uma cor por ponto.
    const side = (v: number) => Math.max(1, Math.round(v * Math.min(1, 512 / Math.max(bmp.width, bmp.height))));
    const canvas = new OffscreenCanvas(side(bmp.width), side(bmp.height));
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    images.set(m.map.image, ctx.getImageData(0, 0, canvas.width, canvas.height));
  }
  const color = new THREE.Color();
  const wrap = (v: number, size: number) => Math.min(size - 1, Math.floor((v - Math.floor(v)) * size));
  const byte = (v: number) => Math.round(Math.min(1, Math.max(0, toSrgb(v))) * 255);
  return (material: number, uv: Float32Array | undefined, i: number): [number, number, number] => {
    const m = model.materials[material];
    const img = m.map && uv ? images.get(m.map.image) : undefined;
    if (!img) return [byte(m.color[0]), byte(m.color[1]), byte(m.color[2])];
    const t = m.map!;
    const [u, v] = [uv![i * 2] * t.scale[0], uv![i * 2 + 1] * t.scale[1]];
    const [c, s] = [Math.cos(t.rotation), Math.sin(t.rotation)];
    const at = (wrap(-s * u + c * v + t.offset[1], img.height) * img.width + wrap(c * u + s * v + t.offset[0], img.width)) * 4;
    color.setRGB(img.data[at] / 255, img.data[at + 1] / 255, img.data[at + 2] / 255, THREE.SRGBColorSpace);
    return [byte(color.r * m.color[0]), byte(color.g * m.color[1]), byte(color.b * m.color[2])];
  };
}

// Cena parada e simples pro iPhone, montada das mesmas listas dos outros formatos (imagens já no sentido certo).
async function usdz(model: Model, pics: MaterialPics[]): Promise<Uint8Array<ArrayBuffer>> {
  const cache = new Map<Pic, THREE.Texture>();
  const texture = async (p?: Pic, srgb = false) => {
    if (!p) return null;
    if (!cache.has(p)) {
      const t = new THREE.Texture((await createImageBitmap(new Blob([p.bytes], { type: p.mime }))) as unknown as HTMLImageElement);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      cache.set(p, t);
    }
    return cache.get(p)!;
  };
  const materials: THREE.MeshStandardMaterial[] = [];
  for (const [i, m] of model.materials.entries()) {
    const p = pics[i];
    const mat = new THREE.MeshStandardMaterial({ roughness: p.roughValue, metalness: p.metalValue, side: m.doubleSided ? THREE.DoubleSide : THREE.FrontSide });
    mat.name = m.name;
    if (!p.color) mat.color.setRGB(m.color[0], m.color[1], m.color[2], THREE.LinearSRGBColorSpace);
    const glow = p.emissive ? [1, 1, 1] : m.emissive;
    mat.emissive.setRGB(glow[0], glow[1], glow[2], THREE.LinearSRGBColorSpace);
    [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.emissiveMap] = [await texture(p.color, true), await texture(p.normal), await texture(p.rough), await texture(p.metal), await texture(p.emissive, true)];
    if (m.alpha === "BLEND") [mat.transparent, mat.opacity] = [true, m.color[3]];
    materials.push(mat);
  }
  const scene = new THREE.Scene();
  const shared = new Map<object, THREE.BufferGeometry>();
  for (const piece of placed(model)) {
    // Peça com ossos ou espelhada vai com os pontos já no lugar: o formato não aceita escala negativa.
    const skinned = model.nodes[piece.node].skin !== undefined || piece.flip;
    piece.mesh.prims.forEach((p, k) => {
      let geo = skinned ? undefined : shared.get(p);
      if (!geo) {
        geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(skinned ? piece.positions[k] : p.position, 3));
        const normal = skinned ? piece.normals[k] : p.normal;
        if (normal) geo.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
        else geo.computeVertexNormals();
        const uv = bakedUV(p, model.materials[p.material]);
        if (uv) geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
        geo.setIndex(new THREE.BufferAttribute(piece.flip ? p.index.map((_, i) => p.index[i % 3 ? i - (i % 3) + 3 - (i % 3) : i]) : p.index, 1));
        if (!skinned) shared.set(p, geo);
      }
      const mesh = new THREE.Mesh(geo, materials[p.material]);
      mesh.name = piece.name;
      if (!skinned) {
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(model.nodes[piece.node].world);
      }
      scene.add(mesh);
    });
  }
  scene.updateMatrixWorld(true);
  return (await new USDZExporter().parseAsync(scene, { quickLookCompatible: true, maxTextureSize: 2048 })) as Uint8Array<ArrayBuffer>;
}
