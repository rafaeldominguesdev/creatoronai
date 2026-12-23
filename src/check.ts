import type { Format } from "./formats.js";

// Confere um arquivo pronto: compara o que foi lido do disco com o que devia ter saído e diz o que muda na Godot.
// Sem dependências: roda no processo principal, na janela escondida e nos testes.
export type V3 = [number, number, number];

export interface ClipFacts {
  name: string;
  duration: number;
  // Quantos ossos ou peças ela mexe.
  nodes: number;
  // O fim é igual ao começo.
  closed?: boolean;
  // Quem fez marcou que ela toca uma vez só.
  once?: boolean;
}

export interface Facts {
  meshes: number;
  triangles: number;
  // Limites no mundo, em metros, na pose de repouso.
  min: V3;
  max: V3;
  materials: number;
  // Quantos materiais têm cada imagem.
  maps: { color: number; relief: number; rough: number; glow: number };
  images: { name: string; width: number; height: number; piece: number }[];
  bones: number;
  animations: ClipFacts[];
  shapes: string[];
  colliders: number;
  levels: number;
  lights: number;
  names: string[];
  // Peças com escala negativa.
  mirrored: string[];
}

export interface Report {
  facts: Facts | null;
  // O que está errado no arquivo.
  problems: string[];
  // O arquivo está certo, mas isto muda alguma coisa na Godot. fix diz à IA o que chamar.
  tips: { text: string; fix: string }[];
}

// O que a janela escondida devolve, com as fotos pedidas.
export interface CheckDone extends Report {
  photos: string[];
  photoError?: string;
}

export const emptyFacts = (): Facts => ({
  meshes: 0,
  triangles: 0,
  min: [Infinity, Infinity, Infinity],
  max: [-Infinity, -Infinity, -Infinity],
  materials: 0,
  maps: { color: 0, relief: 0, rough: 0, glow: 0 },
  images: [],
  bones: 0,
  animations: [],
  shapes: [],
  colliders: 0,
  levels: 0,
  lights: 0,
  names: [],
  mirrored: [],
});

const n = (v: number) => v.toLocaleString("pt-BR");
const metres = (v: number) => (v === 0 ? "0" : v.toLocaleString("pt-BR", v < 0.1 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: v < 10 ? 2 : 1 }));
const count = (v: number, one: string, many: string) => `${n(v)} ${v === 1 ? one : many}`;
const some = (list: string[], max = 4) => `${list.slice(0, max).map((x) => `"${x}"`).join(", ")}${list.length > max ? ` e mais ${list.length - max}` : ""}`;
export const sizeOf = (f: Facts): V3 => [0, 1, 2].map((c) => Math.max(0, f.max[c] - f.min[c])) as V3;
const sizeText = (s: V3) => `${s.map(metres).join(" x ")} m`;
const loops = (name: string) => /(loop|cycle)$/i.test(name);
const plainName = (name: string) => name.replace(/[-_ ]?loop$/i, "") || name;

// Nome da imagem numa linha do .mtl: as opções (-bm 0.5, -s 1 1 1) vêm antes.
export const mapName = (raw: string) => raw.replace(/^(-\w+(\s+(-?[\d.]+|on|off))+\s+)+/i, "").trim();

// O que cada formato consegue levar. O resto se perde de propósito e já é avisado na exportação.
type Part = "meshes" | "materials" | "maps" | "bones" | "animations" | "shapes" | "game" | "lights";
const carries: Record<Format, Part[]> = {
  glb: ["meshes", "materials", "maps", "bones", "animations", "shapes", "game", "lights"],
  gltf: ["meshes", "materials", "maps", "bones", "animations", "shapes", "game", "lights"],
  fbx: ["meshes", "materials", "maps", "bones", "animations", "lights"],
  obj: ["meshes", "materials", "maps"],
  stl: [],
  ply: [],
  usdz: ["maps"],
};

// Diferenças entre o pedido e o arquivo, em palavras simples.
export function compare(want: Facts, got: Facts, format: Format): string[] {
  const out: string[] = [];
  const has = new Set(carries[format]);
  const less = (key: "meshes" | "materials" | "bones" | "colliders" | "levels" | "lights", one: string, many: string) => {
    if (got[key] < want[key]) out.push(`${want[key] - got[key] === 1 ? "falta" : "faltam"} ${count(want[key] - got[key], one, many)} (devia ter ${n(want[key])})`);
  };
  if (has.has("meshes")) less("meshes", "malha", "malhas");
  const gap = Math.round(want.triangles - got.triangles);
  if (gap > 0) out.push(`${gap === 1 ? "falta" : "faltam"} ${count(gap, "triângulo", "triângulos")} (devia ter ${n(want.triangles)})`);
  else if (gap < 0) out.push(`há ${count(-gap, "triângulo", "triângulos")} a mais (devia ter ${n(want.triangles)})`);
  if (got.triangles && want.triangles) {
    const [a, b] = [sizeOf(want), sizeOf(got)];
    const largest = Math.max(...a, 1e-6);
    if (a.some((v, c) => Math.abs(v - b[c]) > largest * 0.002)) out.push(`o tamanho mudou: mede ${sizeText(b)} e devia medir ${sizeText(a)}`);
    else if (format !== "stl" && want.min.some((v, c) => Math.abs(v - got.min[c]) > largest * 0.002 + 1e-4)) out.push("o modelo saiu fora do lugar em relação à origem");
  }
  if (has.has("game")) {
    // Só quando as malhas estão todas: senão a conta de cima já disse.
    const here = new Set(got.names);
    const gone = want.names.filter((x) => !here.has(x));
    if (gone.length && got.meshes >= want.meshes) out.push(`${gone.length === 1 ? "falta" : "faltam"} ${some(gone)}`);
  }
  if (has.has("materials")) less("materials", "material", "materiais");
  if (has.has("maps")) {
    const kinds = { color: "de cor", relief: "de relevo", rough: "de aspereza", glow: "de brilho" } as const;
    for (const [k, name] of Object.entries(kinds) as [keyof typeof kinds, string][]) {
      // O .usdz não diz de que material é cada imagem, e o leitor do .fbx não conhece aspereza.
      const lost = format === "usdz" || (format === "fbx" && k === "rough") ? 0 : want.maps[k] - got.maps[k];
      if (lost > 0) out.push(`${count(lost, "material ficou", "materiais ficaram")} sem a imagem ${name}`);
    }
    if (format === "usdz" && Object.values(want.maps).some(Boolean) && !Object.values(got.maps).some(Boolean)) out.push("faltam as imagens");
  }
  if (has.has("bones")) less("bones", "osso", "ossos");
  if (has.has("animations")) {
    const found = new Map(got.animations.map((a) => [a.name, a]));
    const gone = want.animations.filter((a) => !found.has(a.name));
    if (gone.length) out.push(`${gone.length === 1 ? "falta a animação" : "faltam as animações"} ${some(gone.map((a) => plainName(a.name)))}`);
    for (const a of want.animations) {
      const b = found.get(a.name);
      if (!b) continue;
      if (Math.abs(a.duration - b.duration) > 0.01) out.push(`a animação "${plainName(a.name)}" dura ${metres(b.duration)}s e devia durar ${metres(a.duration)}s`);
      else if (format !== "fbx" && b.nodes < a.nodes) out.push(`a animação "${plainName(a.name)}" mexe ${n(b.nodes)} partes e devia mexer ${n(a.nodes)}`);
    }
  }
  if (has.has("shapes")) {
    const gone = want.shapes.filter((s) => !got.shapes.includes(s));
    if (gone.length) out.push(`${gone.length === 1 ? "falta a expressão" : "faltam as expressões"} ${some(gone)}`);
  }
  if (has.has("game")) {
    less("colliders", "forma de colisão", "formas de colisão");
    less("levels", "versão de longe", "versões de longe");
  }
  if (has.has("lights")) less("lights", "luz", "luzes");
  return out;
}

// Nomes de movimento que no jogo se repete, em português e em inglês.
const cycles = /(^|[^a-z])(idle|walk|walking|run|running|sprint|jog|swim|swimming|fly|flying|hover|crawl|crouch|sneak|spin|breathe|breathing|parado|parada|andar|andando|anda|correr|correndo|corre|nadar|nadando|voar|voando|respirar|respirando|girar|girando|gira|agachado|flutuar|flutuando)([^a-z]|$)/i;
const clean = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

// O que muda na Godot, do que mais atrapalha pro que menos atrapalha.
export function tipsFor(got: Facts, want?: Facts): Report["tips"] {
  const tips: Report["tips"] = [];
  const size = sizeOf(got);
  const largest = Math.max(...size);
  if (got.triangles && largest > 0) {
    if (largest >= 100) tips.push({ text: `o modelo é enorme: ${metres(largest)} m no maior lado. Se não for um cenário, chega gigante no jogo`, fix: "diminua com transform_objects (scale) e exporte de novo" });
    else if (largest < 0.01) tips.push({ text: `o modelo é minúsculo: ${metres(largest * 1000)} mm no maior lado, quase não aparece no jogo`, fix: "aumente com transform_objects (scale) e exporte de novo" });
    // Distância da origem até a caixa do modelo.
    const away = Math.hypot(...[0, 1, 2].map((c) => Math.max(0, got.min[c], -got.max[c])));
    if (away > Math.max(0.5, largest)) tips.push({ text: `o modelo está a ${metres(away)} m da origem: no jogo ele aparece longe do ponto onde for posto`, fix: "export_model com at_origin true" });
  }
  const once = new Set(want?.animations.filter((a) => a.once).map((a) => a.name));
  const still = got.animations.filter((a) => a.closed && !loops(a.name) && !once.has(a.name) && cycles.test(clean(a.name).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ")));
  if (still.length) tips.push({ text: `${still.length === 1 ? "a animação" : "as animações"} ${some(still.map((a) => a.name))} ${still.length === 1 ? "vai" : "vão"} tocar uma vez e parar, em vez de repetir`, fix: "edit_animation com op loop em cada uma" });
  if (got.mirrored.length) tips.push({ text: `${got.mirrored.length === 1 ? "a peça" : "as peças"} ${some(got.mirrored)} ${got.mirrored.length === 1 ? "está virada" : "estão viradas"} do avesso com escala negativa: na Godot, mexer nela pelo código dá giro e tamanho trocados`, fix: "use mirror no lugar da escala negativa" });
  // Colisão, repetição e outros sinais que a Godot lê no fim do nome.
  const magic = got.names.filter((x) => /[-$](col|convcol|navmesh|occ|occonly|noimp|rigid|vehicle|wheel|navmesh)$/i.test(x));
  if (magic.length) tips.push({ text: `a Godot lê o fim do nome de ${some(magic)} como uma ordem (colisão, não importar...)`, fix: "troque o nome com update_object newName" });
  const big = got.images.filter((i) => Math.max(i.width, i.height) > 4096 || (i.piece > 0 && Math.max(i.width, i.height) >= 2048 && Math.max(i.width, i.height) > i.piece * 4096));
  if (big.length) {
    const top = big.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a));
    const side = Math.max(top.width, top.height);
    tips.push({ text: `${count(big.length, "imagem é maior", "imagens são maiores")} que o necessário (${n(top.width)} x ${n(top.height)}${top.piece ? ` numa peça de ${metres(top.piece)} m` : ""}) e ${big.length === 1 ? "gasta" : "gastam"} memória à toa`, fix: `exporte com texture_size ${side > 4096 ? 2048 : 1024}` });
  }
  const seen = new Map<string, number>();
  for (const x of got.names) seen.set(x, (seen.get(x) ?? 0) + 1);
  const twice = [...seen].filter(([, k]) => k > 1).map(([x]) => x);
  const swapped = [...seen.keys()].filter((x) => /[.:@/"%]/.test(x));
  if (twice.length) tips.push({ text: `há nomes repetidos (${some(twice, 3)}): a Godot põe um número no fim dos outros`, fix: "update_object newName, se o código do jogo procura pelo nome" });
  if (swapped.length) tips.push({ text: `a Godot troca ${swapped.length === 1 ? "um nome" : `${n(swapped.length)} nomes`} com ponto ou barra: "${swapped[0]}" vira "${swapped[0].replace(/[.:@/"%]/g, "_")}"`, fix: "use o nome novo no código do jogo" });
  return tips;
}

const REDO = "exporte de novo; se repetir, exporte por partes com names pra achar a peça";

// A linha de quando está tudo certo.
export function factsLine(f: Facts): string {
  const list: string[] = [];
  const add = (v: number, one: string, many: string) => void (v && list.push(count(v, one, many)));
  add(f.meshes, "malha", "malhas");
  list.push(count(f.triangles, "triângulo", "triângulos"));
  add(f.bones, "osso", "ossos");
  add(f.animations.length, "animação", "animações");
  add(f.shapes.length, "expressão", "expressões");
  add(f.colliders, "colisão", "colisões");
  add(f.levels, "versão de longe", "versões de longe");
  if (f.triangles) list.push(sizeText(sizeOf(f)));
  return list.join(", ");
}

// "Atenção" é o que a janela mostra em vermelho; "Dica" não é erro. O que vem depois de "Pra corrigir" é pra IA.
export const FIX = " Pra corrigir: ";
export const WRONG = "o arquivo não saiu certo";
export const problemLine = (r: Report, exported = true) => `Atenção: ${WRONG}: ${r.problems.join("; ")}.${exported ? `${FIX}${REDO}.` : ""}`;
export const tipLines = (r: Report) => r.tips.map((t) => `Dica: ${t.text}.${FIX}${t.fix}.`);

// Descrição completa de um arquivo, pra check_file.
export function describeFile(r: Report, path: string, changed: string[] | null): string {
  const lines: string[] = [];
  if (r.problems.length) lines.push(`${path} tem problema:`, ...r.problems.map((p) => `- ${p}`));
  else lines.push(`${path} está certo.`);
  if (changed?.length) lines.push("Diferente do que saiu daqui na exportação:", ...changed.map((p) => `- ${p}`), `${FIX.trim()} ${REDO}.`);
  const f = r.facts;
  if (!f) return lines.join("\n");
  lines.push(`Tem ${factsLine(f)}, ${count(f.materials, "material", "materiais")}${f.lights ? `, ${count(f.lights, "luz", "luzes")}` : ""}.`);
  if (f.animations.length) lines.push(`Animações: ${f.animations.slice(0, 30).map((a) => `${plainName(a.name)} ${metres(a.duration)}s${loops(a.name) ? " (repete)" : ""}`).join(", ")}${f.animations.length > 30 ? ` e mais ${f.animations.length - 30}` : ""}.`);
  if (f.shapes.length) lines.push(`Expressões: ${f.shapes.slice(0, 20).join(", ")}${f.shapes.length > 20 ? ` e mais ${f.shapes.length - 20}` : ""}.`);
  if (f.images.length) {
    const side = Math.max(...f.images.map((i) => Math.max(i.width, i.height)));
    const mb = (f.images.reduce((s, i) => s + i.width * i.height, 0) * 4 * 1.333) / 1048576;
    lines.push(`Imagens: ${n(f.images.length)}${side ? `, a maior com ${n(side)} pixels de lado, ${metres(mb)} MB na placa de vídeo` : ""}.`);
  }
  return [...lines, ...tipLines(r)].join("\n");
}
