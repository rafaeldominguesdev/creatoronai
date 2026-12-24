import { basename, extname, isAbsolute } from "node:path";
import { formatOf, formats, type Exported, type Format } from "./formats.js";
import { factsLine, problemLine, tipLines, type Report } from "./check.js";
import type { Only } from "./only.js";
import { find, lightStats, scene } from "./scene.js";
import * as THREE from "three";

export interface ExportRequest {
  path: string;
  format: Format;
  light?: boolean;
  only?: Only;
  sizeMm?: number;
  textures?: "png" | "webp";
  textureSize?: number;
}

export interface ExportDone extends Omit<Exported, "files" | "want"> {
  files: { path: string; bytes: number }[];
  // O que se achou lendo o arquivo gravado.
  check: Report;
  // Cena da Godot com as versões de longe ligadas.
  scene?: string;
}

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024)).toLocaleString("pt-BR")} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`);
const count = (n: number, one: string, many: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;
export const sceneNote = (out: ExportDone) => (out.scene ? `. Na Godot, use ${out.scene}: é o mesmo modelo com as versões de longe já ligadas` : "");
export const lightNote = () => `. Versão leve: ${lightStats.before} malhas viraram ${lightStats.after}, ${lightStats.hidden.toLocaleString("pt-BR")} faces escondidas tiradas`;

const hasMesh = (o: THREE.Object3D) => {
  let found = false;
  o.traverse((c) => void (found ||= c instanceof THREE.Mesh && !c.userData.light));
  return found;
};

// Uma frase quando está tudo certo; o que está errado e as dicas vão em linhas próprias.
export const checked = (out: ExportDone) => (out.check.problems.length || !out.check.facts ? `Devia ter ${count(out.meshes, "malha", "malhas")}, ${count(out.triangles, "triângulo", "triângulos")}` : `Conferido: ${factsLine(out.check.facts)}`);
export const checkNotes = (out: ExportDone) => [...(out.check.problems.length ? [problemLine(out.check)] : []), ...tipLines(out.check)];

function describe(out: ExportDone, light: boolean): string {
  const [main, ...rest] = out.files;
  const beside = rest.length ? `, mais ${count(rest.length, "arquivo", "arquivos")} ao lado (${size(rest.reduce((n, f) => n + f.bytes, 0))}): leve todos juntos` : "";
  return `Exportado: ${main.path} (${size(main.bytes)}${beside}). ${checked(out)}${light ? lightNote() : ""}${sceneNote(out)}`;
}

export async function exportTool(a: { path: string; names?: string[]; origin?: boolean; light: boolean; sizeMm?: number; textures?: "png" | "webp"; textureSize?: number }, run: (req: ExportRequest) => Promise<ExportDone>): Promise<string> {
  if (!isAbsolute(a.path)) throw new Error("Use o caminho completo do arquivo");
  const format = formatOf(a.path);
  if (!format) throw new Error(`Não sei gravar "${extname(a.path) || "sem extensão"}". Termine o caminho com ${Object.keys(formats).map((f) => `.${f}`).join(", ").replace(/, (\.\w+)$/, " ou $1")}`);
  if (a.sizeMm && format !== "stl") throw new Error("size_mm só vale pra .stl; os outros formatos saem em metros, no tamanho da cena");
  if (a.textures === "webp" && format !== "glb" && format !== "gltf") throw new Error("textures webp só vale pra .glb e .gltf");
  const pics = { textures: a.textures, textureSize: a.textureSize };
  if (a.light && format === "stl") throw new Error("A versão leve tira faces escondidas e deixaria a peça aberta pra impressora. Exporte o .stl sem light");
  if (!scene.children.length) throw new Error("A cena está vazia");
  for (const n of a.names ?? []) find(n);

  const folder = a.path.slice(0, a.path.length - basename(a.path).length);
  if (folder.includes("*")) throw new Error("O * só vale no nome do arquivo, ex.: /pasta/*.fbx");
  if (!a.path.slice(folder.length).includes("*")) {
    const only = a.names || a.origin ? { names: a.names ?? scene.children.map((o) => o.name), origin: a.origin } : undefined;
    if (a.names && !a.names.some((n) => hasMesh(find(n)))) throw new Error(`Não há malha em ${a.names.map((n) => `"${n}"`).join(", ")}`);
    const out = await run({ path: a.path, format, light: a.light, only, sizeMm: a.sizeMm, ...pics });
    return [describe(out, a.light), ...out.notes.map((n) => `${n}.`), ...checkNotes(out)].join("\n");
  }

  // Um arquivo por objeto.
  const names = a.names ?? scene.children.filter(hasMesh).map((o) => o.name);
  if (!names.length) throw new Error("A cena não tem nenhuma malha pra exportar");
  const used = new Set<string>();
  const lines: string[] = [];
  const notes = new Map<string, string[]>();
  let bytes = 0;
  let wrong = 0;
  for (const name of names) {
    const clean = name.replace(/[/\\:*?"<>|\u0000-\u001f]/g, "_").replace(/^\.+/, "_").replace(/^(con|prn|aux|nul|com\d|lpt\d)$/i, "$1_");
    let file = clean;
    // Nem o Mac nem o Windows diferenciam maiúscula de minúscula em nome de arquivo.
    for (let i = 2; used.has(file.toLowerCase()); i++) file = `${clean}_${i}`;
    used.add(file.toLowerCase());
    const path = folder + a.path.slice(folder.length).replace("*", () => file);
    const out = await run({ path, format, light: a.light, only: { names: [name], origin: a.origin ?? true }, sizeMm: a.sizeMm, ...pics });
    const total = out.files.reduce((n, f) => n + f.bytes, 0);
    bytes += total;
    lines.push(`- ${path.slice(folder.length)}: ${count(out.triangles, "triângulo", "triângulos")}, ${size(total)}`);
    if (out.check.problems.length) wrong++;
    for (const n of [...out.notes.map((x) => `${x}.`), ...checkNotes(out)]) notes.set(n, [...(notes.get(n) ?? []), file]);
  }
  const extra = [...notes].map(([n, who]) => (who.length === names.length ? n : `${who.slice(0, 5).join(", ")}${who.length > 5 ? ` e mais ${who.length - 5}` : ""}: ${n}`));
  return [`Exportados ${count(names.length, "arquivo", "arquivos")} em ${folder} (${size(bytes)}):`, ...lines, ...(wrong ? [] : ["Conferidos: todos certos."]), ...extra].join("\n");
}
