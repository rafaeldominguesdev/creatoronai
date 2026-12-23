import type { Facts } from "./check.js";

// Formatos de exportação, sem dependências: o processo principal, a janela e a janela escondida importam daqui.
export const formats = {
  glb: { label: "GLB", use: "jogo na Godot e na Unity (o melhor pra maioria)" },
  gltf: { label: "GLTF separado", use: "igual ao GLB, com as imagens em arquivos soltos" },
  fbx: { label: "FBX", use: "Unity, Unreal, Maya, 3ds Max e outros programas" },
  obj: { label: "OBJ", use: "abre em qualquer programa 3D, sem ossos nem animação" },
  stl: { label: "STL", use: "impressora 3D" },
  ply: { label: "PLY", use: "uma malha só com cores, pra escaneamento e pesquisa" },
  usdz: { label: "USDZ", use: "ver no iPhone e no iPad em realidade aumentada" },
} as const;

export type Format = keyof typeof formats;

export const formatOf = (path: string): Format | null => {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1].toLowerCase() ?? "";
  return Object.hasOwn(formats, ext) ? (ext as Format) : null;
};

export interface ExportedFile {
  // Nome ao lado do arquivo pedido; vazio é o próprio arquivo pedido.
  name: string;
  data: Uint8Array;
}

export interface Exported {
  files: ExportedFile[];
  // O que o arquivo tem que ter, medido na cena pronta antes de gravar.
  want: Facts;
  meshes: number;
  triangles: number;
  notes: string[];
}

export const importable = ["glb", "gltf", "obj", "fbx", "stl", "ply", "dae"];
// Estes a janela escondida lê e transforma em .glb; os outros o importador lê direto.
export const converted = ["fbx", "stl", "ply", "dae"];
