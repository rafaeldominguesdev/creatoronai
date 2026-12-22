// Salvar e abrir projeto: a cena de origem e as animações num arquivo .creator (JSON).
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, resolve } from "node:path";
import { modifiersReady } from "./modifiers.js";
import { loadProjectState, projectState, scene } from "./scene.js";

export const EXTENSION = "creator";
const FORMAT = "creatoronai-projeto";
const VERSION = 1;

export interface ProjectStatus {
  path: string | null;
  name: string;
  dirty: boolean;
  savedAt: number | null;
}

let current: string | null = null;
let dirty = false;
let savedAt: number | null = null;
let listener: (s: ProjectStatus) => void = () => {};
// Abrir ou começar um projeto também passa pelo aviso de "cena mudou"; esse aviso não pode marcar alteração.
let skipDirty = false;

export function onProjectStatus(f: (s: ProjectStatus) => void) {
  listener = f;
}

export function projectStatus(): ProjectStatus {
  return { path: current, name: current ? basename(current, extname(current)) : "Sem título", dirty, savedAt };
}

function emit() {
  listener(projectStatus());
}

// Qualquer mudança na cena deixa o projeto com alterações não salvas.
export function markDirty() {
  if (skipDirty) {
    skipDirty = false;
    return;
  }
  if (dirty) return;
  dirty = true;
  emit();
}

export function countPieces(): number {
  let n = 0;
  scene.traverse((o) => {
    if ((o as { isMesh?: boolean }).isMesh) n++;
  });
  return n;
}

function normalize(path: string): string {
  if (!isAbsolute(path)) throw new Error("Use um caminho absoluto pro projeto");
  const p = resolve(path);
  return extname(p).toLowerCase() === `.${EXTENSION}` ? p : `${p}.${EXTENSION}`;
}

export function projectData() {
  return { format: FORMAT, version: VERSION, savedAt: new Date().toISOString(), ...projectState() };
}

// Grava num arquivo temporário e troca de nome: um erro no meio não estraga o projeto que já existia.
async function writeAtomic(path: string, text: string) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  await writeFile(tmp, text);
  await rename(tmp, path);
}

export async function saveProject(path?: string): Promise<{ path: string; bytes: number }> {
  const target = path ? normalize(path) : current;
  if (!target) throw new Error("O projeto ainda não tem arquivo: passe o caminho (ex.: /Users/voce/Documentos/espada.creator)");
  const text = JSON.stringify(projectData());
  await writeAtomic(target, text);
  current = target;
  dirty = false;
  savedAt = Date.now();
  emit();
  return { path: target, bytes: Buffer.byteLength(text) };
}

export async function readProject(path: string): Promise<{ scene: unknown; animations: unknown[] }> {
  let data: any;
  try {
    data = JSON.parse(await readFile(path, "utf8"));
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    throw new Error(code === "ENOENT" ? `Arquivo não encontrado: ${path}` : `Não é um projeto do CreatorOnAI: ${path}`);
  }
  if (data?.format !== FORMAT || typeof data.scene !== "object" || !Array.isArray(data.animations)) {
    throw new Error(`Não é um projeto do CreatorOnAI: ${path}`);
  }
  if (data.version > VERSION) throw new Error("Projeto feito numa versão mais nova do CreatorOnAI; atualize o app");
  return data;
}

// Abre o projeto. Na recuperação a cena volta, mas o arquivo continua sem nome.
export async function openProject(path: string, opts: { recovery?: boolean } = {}): Promise<void> {
  const target = opts.recovery ? path : normalize(path);
  const data = await readProject(target);
  await modifiersReady;
  loadProjectState(data);
  current = opts.recovery ? null : target;
  dirty = !!opts.recovery;
  skipDirty = !opts.recovery;
  savedAt = opts.recovery ? null : Date.now();
  emit();
}

// Cena nova: o projeto volta a ser "Sem título".
export function resetProject() {
  current = null;
  dirty = false;
  skipDirty = true;
  savedAt = null;
  emit();
}

// Cópia de segurança automática, pra recuperar a cena se o app fechar sem salvar.
export async function writeRecovery(path: string) {
  await writeAtomic(path, JSON.stringify({ ...projectData(), pieces: countPieces(), project: current }));
}
