import { readFile, stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, resolve } from "node:path";
import { compare, describeFile, mapName, type CheckDone, type Facts, type Report } from "./check.js";
import { formatOf } from "./formats.js";

// Lê do disco o arquivo e o que fica ao lado dele; a conferência em si roda na janela escondida.
type Files = Record<string, Uint8Array | null>;
type Work = <T>(kind: string, data: unknown) => Promise<T>;
export const checkable = ["glb", "gltf", "fbx", "obj", "stl", "ply", "usdz", "dae"];
const MAX_BYTES = 500 * 1024 * 1024;

// O que cada exportação desta sessão devia ter: check_file avisa se o arquivo mudou depois.
const sent = new Map<string, Facts>();

async function beside(path: string, kind: string, bytes: Uint8Array): Promise<Files> {
  const files: Files = {};
  const take = async (name: string) => {
    if (Object.hasOwn(files, name) || /^[a-z][a-z0-9+.-]+:/i.test(name)) return null;
    let file = name;
    try {
      file = decodeURIComponent(name);
    } catch {
      // Nome com % solto: vale como está.
    }
    // Só da pasta do modelo pra dentro, como no importador.
    const full = resolve(dirname(path), file.replace(/\\/g, "/"));
    const inside = full.startsWith(join(dirname(path), "/"));
    return (files[name] = inside ? await readFile(full).then((b) => new Uint8Array(b), () => null) : null);
  };
  if (kind === "gltf") {
    try {
      const json = JSON.parse(new TextDecoder().decode(bytes));
      for (const x of [...(json.buffers ?? []), ...(json.images ?? [])]) if (typeof x.uri === "string") await take(x.uri);
    } catch {
      // Descrição estragada: a conferência diz isso.
    }
  }
  if (kind === "obj") {
    // O mtllib vem antes das malhas: o começo do arquivo basta.
    const head = new TextDecoder().decode(bytes.subarray(0, 65536));
    for (const m of head.matchAll(/^mtllib (.+?)\s*$/gm)) {
      const mtl = await take(m[1]);
      if (!mtl) continue;
      for (const l of new TextDecoder().decode(mtl).matchAll(/^\s*(?:map_\w+|norm|bump)\s+(.+?)\s*$/gim)) await take(mapName(l[1]));
    }
  }
  return files;
}

export const plainError = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 200);

// Depois de exportar: o arquivo gravado contra o que devia ter saído. Falha da conferência não estraga a exportação.
export async function checkExport(work: Work, path: string, want: Facts): Promise<Report> {
  const kind = formatOf(path)!;
  try {
    const bytes = new Uint8Array(await readFile(path));
    const out = await work<CheckDone>("check", { kind, bytes, files: await beside(path, kind, bytes), want });
    const key = resolve(path);
    sent.delete(key);
    sent.set(key, want);
    if (sent.size > 100) sent.delete(sent.keys().next().value!);
    return { facts: out.facts, tips: out.tips, problems: [...out.problems, ...(out.facts && !out.problems.length ? compare(want, out.facts, kind) : [])] };
  } catch (err) {
    return { facts: null, tips: [], problems: [`não consegui conferir (${plainError(err)})`] };
  }
}

export async function checkOne(work: Work, path: string, views?: string[]): Promise<{ text: string; photos: string[] }> {
  if (!isAbsolute(path)) throw new Error("Use o caminho completo do arquivo (começando com /)");
  const kind = extname(path).slice(1).toLowerCase();
  if (!checkable.includes(kind)) throw new Error(`Só sei conferir ${checkable.map((k) => `.${k}`).join(", ")}`);
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) throw new Error(`Não achei o arquivo ${path}`);
  if (info.size > MAX_BYTES) throw new Error("O arquivo passa de 500 MB");
  const bytes = new Uint8Array(await readFile(path));
  const out = await work<CheckDone>("check", { kind, bytes, files: await beside(path, kind, bytes), views });
  const want = sent.get(resolve(path));
  const format = formatOf(path);
  const changed = want && format && out.facts ? compare(want, out.facts, format) : null;
  return { text: describeFile(out, path, changed) + (out.photoError ? `\nSem foto: ${out.photoError}` : ""), photos: out.photos };
}
