// Grava o projeto em fatias: o texto sai de malha em malha, e o app segue respondendo no meio.
// O arquivo é o mesmo .creator de sempre.
import { constants } from "node:fs";
import { copyFile, mkdir, open, rename, rm, stat, type FileHandle } from "node:fs/promises";
import { dirname } from "node:path";
import { breathe } from "./slices.js";

type Fields = Record<string, any>;
const NUMBERS = 60000;

// Uma malha em texto, aos pedaços: lista grande de números vai cortada.
function* geometryText(json: any): Generator<string> {
  const mark = `lista-${json.uuid}-`;
  const lists: ArrayLike<number>[] = [];
  const hide = (a: any): any => {
    if (Array.isArray(a)) return a.map(hide);
    if (!a || !ArrayBuffer.isView(a.array)) return a;
    lists.push(a.array as Float32Array);
    return { ...a, array: `${mark}${lists.length - 1}` };
  };
  const all = (o: any) => o && Object.fromEntries(Object.entries(o).map(([k, a]) => [k, hide(a)]));
  let text = JSON.stringify(json.data ? { ...json, data: { ...json.data, attributes: all(json.data.attributes), ...(json.data.index ? { index: hide(json.data.index) } : {}), ...(json.data.morphAttributes ? { morphAttributes: all(json.data.morphAttributes) } : {}) } } : json);
  for (const [i, list] of lists.entries()) {
    const [before, after] = text.split(`"${mark}${i}"`);
    yield `${before}[`;
    for (let k = 0; k < list.length; k += NUMBERS) yield (k ? "," : "") + JSON.stringify(Array.from((list as Float32Array).subarray(k, k + NUMBERS))).slice(1, -1);
    text = `]${after}`;
  }
  yield text;
}

const fields = (o: Fields) =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`);

// Junta os pedaços até valer a pena uma ida ao disco; cada ida devolve o processo.
class Writer {
  private wait: string[] = [];
  private size = 0;
  chars = 0;
  private start = performance.now();
  constructor(private file: FileHandle, public at = 0) {}
  async add(text: string) {
    this.wait.push(text);
    this.size += text.length;
    this.chars += text.length;
    if (this.size > 4e6 || performance.now() - this.start > 40) await this.flush();
  }
  async flush() {
    if (this.size) {
      const data = Buffer.from(this.wait.join(""));
      this.wait = [];
      this.size = 0;
      for (let done = 0; done < data.length; ) done += (await this.file.write(data, done, data.length - done, this.at + done)).bytesWritten;
      this.at += data.length;
    }
    await breathe();
    this.start = performance.now();
  }
}

// Num arquivo temporário e depois troca de nome: um erro no meio não estraga o que já existia.
async function replace<T>(path: string, prepare: (tmp: string) => Promise<FileHandle>, write: (file: FileHandle) => Promise<T>): Promise<T> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  try {
    const file = await prepare(tmp);
    let out: T;
    try {
      out = await write(file);
    } finally {
      await file.close();
    }
    await rename(tmp, path);
    return out;
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

// O que não é malha é pequeno e vira texto na hora: o resto da gravação não vê mudança feita no meio.
export function writeProject(path: string, data: Fields): Promise<number> {
  const keys = Object.keys(data);
  const at = keys.indexOf("scene");
  const pick = (list: string[], o: Fields) => fields(Object.fromEntries(list.map((k) => [k, o[k]])));
  const sceneKeys = Object.keys(data.scene);
  const geoAt = sceneKeys.indexOf("geometries");
  const list: any[] = data.scene.geometries ?? [];
  const head = `{${[...pick(keys.slice(0, at), data), ""].join(",")}"scene":{${[...pick(geoAt < 0 ? sceneKeys : sceneKeys.slice(0, geoAt), data.scene), ...(geoAt < 0 ? [] : ['"geometries":['])].join(",")}`;
  const tail = `${geoAt < 0 ? "" : ["]", ...pick(sceneKeys.slice(geoAt + 1), data.scene)].join(",")}}${["", ...pick(keys.slice(at + 1), data)].join(",")}}`;
  return replace(path, (tmp) => open(tmp, "w"), async (file) => {
    const out = new Writer(file);
    await out.add(head);
    for (const [i, g] of list.entries()) {
      if (i) await out.add(",");
      for (const text of geometryText(g)) await out.add(text);
    }
    await out.add(tail);
    await out.flush();
    return out.at;
  });
}

// Cópia automática: as malhas ficam no começo do arquivo, e a cada vez só entram as novas e o fim (peças, cores,
// animações). O começo é aproveitado do arquivo de antes, que no Mac nem chega a ser copiado de verdade.
// Malha que saiu da cena sobra no arquivo; quando sobra demais, ele é refeito.
interface Written {
  // Fim da última malha e tamanho do arquivo.
  end: number;
  size: number;
  // Pelo número da malha, e não por ela: guardar a malha aqui não deixaria a memória voltar.
  kept: Map<number, number>;
  waste: number;
}
const written = new Map<string, Written>();
const numbers = new WeakMap<object, number>();
let lastNumber = 0;
const numberOf = (g: object) => numbers.get(g) ?? (numbers.set(g, ++lastNumber), lastNumber);
let queue: Promise<unknown> = Promise.resolve();

export function writeGrowing(path: string, read: () => Fields): Promise<void> {
  const job = queue.then(() => grow(path, read()));
  queue = job.catch(() => {});
  return job;
}

async function grow(path: string, data: Fields) {
  const { scene, format, version, ...others } = data;
  const { geometries = [], ...rest } = scene;
  const tail = `],${fields(rest).join(",")}},${fields(others).join(",")}}`;
  const list = geometries as object[];
  let was = written.get(path);
  written.delete(path);
  if (was) {
    const now = new Set(list.map(numberOf));
    for (const [g, bytes] of was.kept)
      if (!now.has(g)) {
        was.waste += bytes;
        was.kept.delete(g);
      }
    const size = await stat(path).then((s) => s.size, () => -1);
    if (size !== was.size || was.waste > Math.max(8e6, was.end / 2)) was = undefined;
  }
  const next: Written = was ?? { end: 0, size: 0, kept: new Map(), waste: 0 };
  await replace(
    path,
    async (tmp) => {
      if (!was) return open(tmp, "w");
      await copyFile(path, tmp, constants.COPYFILE_FICLONE);
      const file = await open(tmp, "r+");
      await file.truncate(next.end);
      return file;
    },
    async (file) => {
      const out = new Writer(file, next.end);
      let some = next.end > 0;
      if (!some) await out.add(`{${fields({ format, version }).join(",")},"scene":{"geometries":[`);
      some &&= next.kept.size > 0 || next.waste > 0;
      for (const g of list) {
        if (next.kept.has(numberOf(g))) continue;
        const start = out.chars;
        if (some) await out.add(",");
        some = true;
        for (const text of geometryText(g)) await out.add(text);
        next.kept.set(numberOf(g), out.chars - start);
      }
      await out.flush();
      next.end = out.at;
      await out.add(tail);
      await out.flush();
      next.size = out.at;
    },
  );
  written.set(path, next);
}
