import * as THREE from "three";
import { USDLoader } from "three/examples/jsm/loaders/USDLoader.js";
import { tipsFor, type CheckDone, type Facts } from "../../check.js";
import { read } from "../formats/bring.js";
import { Broken, cutText, dataUri, readGltf, type Files } from "./gltf.js";
import { readObjFacts } from "./obj.js";
import { photograph } from "./photo.js";
import { factsOfRoot } from "./root.js";
import type { View } from "../stage.js";

export interface CheckJob {
  // Extensão do arquivo, sem o ponto.
  kind: string;
  bytes: Uint8Array<ArrayBuffer>;
  // O que fica ao lado dele (.bin, .mtl, imagens); null = não existe.
  files: Files;
  want?: Facts;
  views?: View[];
}

const loaded: { validate?: (data: Uint8Array, options: object) => Promise<any> } = {};

// Roda na janela escondida: o app continua respondendo enquanto confere.
export async function checkFile({ kind, bytes, files, want, views }: CheckJob): Promise<CheckDone> {
  const problems: string[] = [];
  let facts: Facts | null = null;
  try {
    if (!bytes.length) throw new Broken("está vazio");
    facts = await readFacts(kind, bytes, files, problems);
    if (!facts.triangles) problems.push("não tem nenhuma malha dentro");
  } catch (err) {
    // O motivo sai em palavras simples; a mensagem do leitor vai junto porque ajuda a IA.
    problems.push(err instanceof Broken ? err.message : `não abre: está estragado (${(err instanceof Error ? err.message : String(err)).slice(0, 160)})`);
  }
  const tips = facts?.triangles && !problems.length && ["glb", "gltf", "fbx"].includes(kind) ? tipsFor(facts, want) : [];
  const out: CheckDone = { facts, problems, tips, photos: [] };
  if (views?.length && facts?.triangles) {
    try {
      out.photos = await photograph(kind, bytes, files, views);
    } catch (err) {
      out.photoError = (err instanceof Error ? err.message : String(err)).slice(0, 200);
    }
  }
  return out;
}

async function readFacts(kind: string, bytes: Uint8Array<ArrayBuffer>, files: Files, problems: string[]): Promise<Facts> {
  if (kind === "glb" || kind === "gltf") {
    const facts = readGltf(bytes, kind === "glb", files, problems);
    // O que o leitor já achou explica melhor que o código do validador.
    if (!problems.length) problems.push(...(await official(kind, bytes, files)));
    return facts;
  }
  if (kind === "obj") return readObjFacts(bytes, files, problems);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (kind === "stl" && bytes.length >= 84 && new TextDecoder().decode(bytes.subarray(0, 5)) !== "solid") {
    const size = 84 + v.getUint32(80, true) * 50;
    if (size > bytes.length) throw new Broken(cutText(size, bytes.length));
  }
  if (kind === "fbx" && !new TextDecoder("latin1").decode(bytes.subarray(0, 20)).startsWith("Kaydara FBX Binary") && !/FBXHeaderExtension/.test(new TextDecoder("latin1").decode(bytes.subarray(0, 4096)))) throw new Broken("não é um .fbx de verdade, ou está estragado");
  const root = kind === "usdz" ? quiet(() => new USDLoader().parse(bytes.buffer) as THREE.Group) : quiet(() => read(kind, bytes, []));
  // Estes formatos partem ou juntam as peças: o número de malhas deles não quer dizer nada.
  const facts = factsOfRoot(root, root.animations ?? []);
  return kind === "fbx" || kind === "dae" ? facts : { ...facts, meshes: 0 };
}

// Os leitores do three.js começam a abrir as imagens: aqui basta saber que elas existem.
export function quiet<T>(run: () => T): T {
  const load = THREE.TextureLoader.prototype.load;
  THREE.TextureLoader.prototype.load = () => new THREE.Texture<HTMLImageElement>();
  try {
    return run();
  } finally {
    THREE.TextureLoader.prototype.load = load;
  }
}

async function official(kind: string, bytes: Uint8Array, files: Files): Promise<string[]> {
  // Endereço montado na hora: o esbuild deixa como está e o arquivo sai de dist/ ao lado deste.
  if (!loaded.validate) loaded.validate = (await import(new URL("./validator.js", import.meta.url).href)).validateBytes;
  const report = await loaded.validate!(bytes, {
    format: kind,
    maxIssues: 200,
    writeTimestamp: false,
    externalResourceFunction: async (uri: string) => {
      const data = files[uri] ?? files[decodeURIComponent(uri)] ?? dataUri(uri);
      if (!data) throw new Error(`falta ${uri}`);
      return data;
    },
  });
  if (!report.issues.numErrors) return [];
  const kinds = new Map<string, { n: number; where: string; message: string }>();
  for (const m of report.issues.messages) {
    if (m.severity !== 0) continue;
    const k = kinds.get(m.code);
    if (k) k.n++;
    else kinds.set(m.code, { n: 1, where: m.pointer ?? "", message: m.message });
  }
  const list = [...kinds].slice(0, 3).map(([code, k]) => `${code}${k.n > 1 ? ` (${k.n} vezes)` : ""} em ${k.where}: ${k.message}`);
  return [`o validador oficial do glTF achou ${report.issues.numErrors} ${report.issues.numErrors === 1 ? "erro" : "erros"}, e a Godot pode recusar o arquivo (${list.join("; ")})`];
}
