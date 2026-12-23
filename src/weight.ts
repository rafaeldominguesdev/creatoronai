import { hasMods } from "./modifiers.js";
import * as THREE from "three";
import { compile, find, removeHiddenFaces, scene } from "./scene.js";
import { getPicture, pictureSlots, picturesOf } from "./pictures.js";
import type { SmartSpec } from "./smart-presets.js";
import { lodOf, triCount } from "./lod.js";
import { shareGeometries } from "./share.js";
import { lighter } from "./simplify.js";
import { lookOf } from "./merge-looks.js";
import { detailTriangles } from "./person-detail.js";
import { personOf } from "./person-swap.js";
import type { Fix, Target, Weight } from "./weight-types.js";

// O que está pesado: mede como a cena sai no arquivo, dá uma nota por alvo e lista os consertos por ordem de ganho.
type Numbers = { triangles: number; draws: number; textures: number; file: number };
// Quanto cabe com folga: um objeto sozinho, ou a cena inteira na tela.
const BUDGET: Record<"objeto" | "cena", Record<Target, Numbers>> = {
  objeto: { mobile: { triangles: 10_000, draws: 10, textures: 16, file: 5 }, pc: { triangles: 60_000, draws: 40, textures: 64, file: 20 } },
  cena: { mobile: { triangles: 150_000, draws: 150, textures: 100, file: 30 }, pc: { triangles: 1_500_000, draws: 1500, textures: 800, file: 200 } },
};
const labels: Record<keyof Numbers, string> = { triangles: "triângulos", draws: "peças pra desenhar", textures: "memória das imagens", file: "tamanho do arquivo" };
// Mudança de forma que ninguém percebe, em % do tamanho da peça.
export const SAFE_TOLERANCE = 0.3;

// Dentro de metade do limite, nota 10; no limite, 7; a cada dobro, 3 pontos a menos.
const noteOf = (used: number) => Math.min(10, Math.max(0, 7 - 3 * Math.log2(Math.max(used, 1e-6))));
const word = (n: number) => (n >= 8.5 ? "leve" : n >= 6.5 ? "bom" : n >= 4 ? "pesado" : "pesado demais");
const MB = 1024 * 1024;

export function weigh(name: string | undefined, target: Target): Weight {
  if (name) find(name);
  const out = compile();
  const root = name ? out.getObjectByName(name)! : out;
  const only = new Set<string>();
  if (name) find(name).traverse((o) => only.add(o.name));
  const inside = (o: THREE.Object3D) => !name || only.has(o.name);
  const meshes: THREE.Mesh[] = [];
  out.traverse((o) => o instanceof THREE.Mesh && inside(o) && meshes.push(o));
  if (!meshes.length) throw new Error(name ? `"${name}" não tem peças pra pesar` : "A cena está vazia");
  const tops = name ? 1 : scene.children.filter((o) => { let any = false; o.traverse((c) => (any ||= c instanceof THREE.Mesh)); return any; }).length;
  const what = name || tops === 1 ? "objeto" : "cena";
  shareGeometries(root);

  const images = new Map<string, { pixels: number; perPixel: number; piece?: string }>();
  const looks = new Set<string>();
  const geos = new Map<THREE.BufferGeometry, number>();
  let triangles = 0;
  let draws = 0;
  let bytes = 0;
  const topOf = (o: THREE.Object3D) => {
    const src = scene.getObjectByName(o.name) ?? o;
    let p = src;
    while (p.parent && p.parent !== scene && p.name !== name) p = p.parent;
    return p.name;
  };
  // Por objeto: desenhos agora e depois de juntar as peças de mesmo material (o que a exportação leve faz).
  const perTop = new Map<string, { draws: number; keys: Set<string>; triangles: number; meshes: THREE.Mesh[] }>();
  // As peças de um personagem saem juntas: um desenho por material no corpo e outro no rosto que se mexe.
  const skins = new Set<string>();
  const drawsOf = (m: THREE.Mesh) => {
    if (!(m instanceof THREE.SkinnedMesh) || Array.isArray(m.material) || m.userData.smartMaps || m.userData.paintMaps) return [m.material].flat().length;
    const before = skins.size;
    const key = `${m.skeleton.uuid}|${lookOf(m.material)}`;
    if (m.geometry.morphAttributes.position) skins.add(`rosto|${key}`);
    if (!m.geometry.morphAttributes.position || m.userData.skin) skins.add(`corpo|${key}`);
    return skins.size - before;
  };
  for (const m of meshes) {
    const n = triCount(m);
    triangles += n;
    const mats = [m.material].flat() as THREE.MeshStandardMaterial[];
    const one = drawsOf(m);
    draws += one;
    const top = topOf(m);
    const t = perTop.get(top) ?? { draws: 0, keys: new Set<string>(), triangles: 0, meshes: [] };
    perTop.set(top, t);
    t.draws += one;
    t.triangles += n;
    t.meshes.push(m);
    let textured = false;
    for (const mat of mats) {
      const u = mat.userData ?? {};
      const maps = (m.userData.smartMaps ?? m.userData.paintMaps) as { size: number } | undefined;
      const recipe = u.texture as { kind: string; color: string; color2: string; seed: number } | undefined;
      const look = maps ? m.name : JSON.stringify([mat.color.getHex(), mat.metalness, mat.roughness, mat.emissive.getHex(), mat.opacity, u.texture, u.pictures]);
      looks.add(look);
      t.keys.add(m instanceof THREE.SkinnedMesh ? (maps ? m.name : `pele|${m.skeleton.uuid}|${look}`) : u.smart ? "smart" : look);
      if (maps) {
        textured = true;
        images.set(m.name, { pixels: maps.size * maps.size * 3, perPixel: 0.3, piece: m.name });
      } else if (recipe) {
        textured = true;
        images.set([recipe.kind, recipe.color, recipe.color2, recipe.seed].join(), { pixels: 512 * 512 * 3, perPixel: 0.75 });
      }
      const set = picturesOf(m);
      if (set)
        for (const slot of pictureSlots) {
          const id = set[slot]?.id;
          const p = id && getPicture(id);
          if (!id || !p) continue;
          textured = true;
          images.set(id, { pixels: p.width * p.height, perPixel: p.data.byteLength / (p.width * p.height) });
        }
    }
    const g = m.geometry as THREE.BufferGeometry;
    if (!geos.has(g)) {
      const verts = g.getAttribute("position").count;
      const size = verts * (24 + (textured ? 24 : 0) + (m instanceof THREE.SkinnedMesh ? 24 : 0)) + (g.index ? g.index.count * (verts > 65535 ? 4 : 2) : 0);
      geos.set(g, size);
      bytes += size;
    }
  }
  let pixels = 0;
  for (const i of images.values()) {
    pixels += i.pixels;
    bytes += i.pixels * i.perPixel;
  }
  // 4 bytes por pixel, mais um terço das cópias menores que a placa de vídeo guarda.
  const mbOf = (px: number) => (px * 4 * 1.333) / MB;
  const numbers: Numbers = { triangles, draws, textures: mbOf(pixels), file: bytes / MB };
  const keys = Object.keys(labels) as (keyof Numbers)[];
  const notes = Object.fromEntries(
    (["mobile", "pc"] as Target[]).map((t) => {
      const used = keys.map((k) => ({ k, u: numbers[k] / BUDGET[what][t][k] })).sort((a, b) => b.u - a.u)[0];
      const note = Number(noteOf(used.u).toFixed(1));
      return [t, { note, word: word(note), worst: labels[used.k] }];
    }),
  ) as Weight["notes"];

  const limit = BUDGET[what][target];
  const fixes: Fix[] = [];
  const pt = (n: number) => Math.round(n).toLocaleString("pt-BR");
  // Ganho = quanto do limite deixa de ser usado.
  const add = (kind: keyof Numbers, saved: number, fix: Omit<Fix, "gain">) => {
    const gain = saved / limit[kind];
    if (gain > 0.02 && numbers[kind] > limit[kind] * 0.25) fixes.push({ ...fix, gain });
  };

  // Pessoa da biblioteca: a receita com menos detalhe é melhor que simplificar peça por peça.
  const people: THREE.Object3D[] = [];
  (name ? find(name) : scene).traverse((o) => personOf(o) && people.push(o));
  const light = target === "mobile" ? "mobile" : "normal";
  const recipes = new Set<string>();
  for (const p of people) {
    let now = 0;
    p.traverse((o) => o instanceof THREE.Mesh && (now += triCount(o)));
    const after = detailTriangles[light];
    if (now < after * 1.5) {
      recipes.add(topOf(p));
      continue;
    }
    if (detailTriangles[personOf(p)!.detail] <= after) continue;
    recipes.add(topOf(p));
    add("triangles", now - after, { text: `Menos detalhe na pessoa "${p.name}": de ${pt(now)} pra uns ${pt(after)} triângulos, com o mesmo rosto, expressões e animações`, tool: "set_person_detail", args: { name: p.name, detail: light }, name: p.name });
  }

  // Triângulos sobrando: simplifica de verdade, sem mexer na cena, e vê quanto cai.
  const tried = new Map<THREE.BufferGeometry, number>();
  let budget = 3_000_000;
  for (const [top, t] of [...perTop].sort((a, b) => b[1].triangles - a[1].triangles).slice(0, 12)) {
    if (t.triangles < 300 || recipes.has(top)) continue;
    let after = 0;
    for (const m of t.meshes) {
      const g = m.geometry as THREE.BufferGeometry;
      let n = tried.get(g);
      if (n === undefined) {
        const now = triCount(m);
        n = now;
        // O desgaste do material inteligente é desenhado pela forma: a peça original é a que conta.
        const src = scene.getObjectByName(m.name);
        const own = src instanceof THREE.Mesh ? (src.geometry as THREE.BufferGeometry) : g;
        // Com modificadores, o peso vem da lista: simplificar a malha original não diz quanto cai.
        if (now >= 60 && budget > 0 && !(src && hasMods(src))) {
          budget -= now;
          own.boundingSphere ?? own.computeBoundingSphere();
          const small = lighter(own, { error: (own.boundingSphere!.radius * 2 * SAFE_TOLERANCE) / 100, flat: Boolean(src?.userData.flat) });
          n = Math.min(now, (small.index ? small.index.count : small.getAttribute("position").count) / 3 || now);
        }
        tried.set(g, n);
      }
      after += n;
    }
    if (after < t.triangles * 0.8)
      add("triangles", t.triangles - after, { text: `Tirar os triângulos sobrando de "${top}": de ${pt(t.triangles)} pra uns ${pt(after)}, com a mesma forma`, tool: "simplify_mesh", args: { name: top, tolerance: SAFE_TOLERANCE }, name: top });
  }

  // Faces que ninguém vê: conta caro numa cena enorme, então só até um tamanho.
  if (triangles < 150_000 && meshes.length > 1) {
    const group = name && !(find(name) instanceof THREE.Mesh) ? name : undefined;
    if (!name || group) {
      const { removed } = removeHiddenFaces(group, true);
      if (removed > triangles * 0.03) add("triangles", removed, { text: `Tirar ${pt(removed)} faces escondidas entre as peças`, tool: "remove_hidden_faces", args: group ? { target: group } : {}, name: group });
    }
  }

  const side = target === "mobile" ? 512 : 1024;
  for (const [, i] of [...images].filter(([, i]) => i.piece && i.pixels > side * side * 3).sort((a, b) => b[1].pixels - a[1].pixels).slice(0, 3)) {
    const m = scene.getObjectByName(i.piece!) as THREE.Mesh;
    const smart = (m.material as THREE.Material).userData?.smart as SmartSpec | undefined;
    if (smart) add("textures", mbOf(i.pixels - side * side * 3), { text: `Imagem menor em "${m.name}": de ${Math.sqrt(i.pixels / 3)} pra ${side} pixels`, tool: "set_smart_material", args: { name: m.name, ...smart, resolution: side }, name: m.name });
  }
  const joined = [...perTop.values()].reduce((n, t) => n + t.keys.size, 0);
  // Na exportação, a pessoa escolhe onde gravar: a janela abre o pedido de arquivo.
  const file = { path: `/CAMINHO/modelo-leve.glb`, light: true };
  if (joined < draws * 0.7) add("draws", draws - joined, { text: `Exportar leve: as peças de mesmo material viram uma só (de ${pt(draws)} desenhos pra uns ${pt(joined)})`, tool: "export_glb", args: file });
  const big = Math.max(0, ...[...images.values()].map((i) => i.pixels));
  if (big >= side * side && numbers.textures > limit.textures * 0.5) add("textures", numbers.textures * 0.5, { text: `Exportar com imagens de até ${side / 2} pixels e comprimidas`, tool: "export_glb", args: { ...file, textures: "webp", texture_size: side / 2 } });
  for (const [top, t] of [...perTop].sort((a, b) => b[1].draws - a[1].draws).slice(0, 5)) {
    const o = scene.getObjectByName(top)!;
    const still = t.meshes.filter((m) => !(m instanceof THREE.SkinnedMesh)).length;
    let has = false;
    o.traverse((c) => (has ||= Boolean(lodOf(c))));
    if (what === "cena" && (still >= 6 || (!still && t.draws >= 6)) && !has) add("draws", (t.draws - 2) * 0.5, { text: `Versões de longe pra "${top}": de longe, ${pt(t.draws)} desenhos viram 1 ou 2`, tool: "set_lod", args: { name: top }, name: top });
  }
  fixes.sort((a, b) => b.gain - a.gain);

  const heaviest = [...meshes]
    .map((m) => ({ name: m.name, triangles: Math.round(triCount(m)), share: triCount(m) / triangles }))
    .sort((a, b) => b.triangles - a.triangles)
    .slice(0, 6);
  return {
    target,
    what,
    triangles: Math.round(triangles),
    draws,
    materials: looks.size,
    textures: { count: images.size, mb: Number(numbers.textures.toFixed(1)) },
    fileMB: Number(numbers.file.toFixed(2)),
    notes,
    heaviest,
    fixes: fixes.slice(0, 8),
  };
}

export function weightText(w: Weight): string {
  const n = (v: number) => v.toLocaleString("pt-BR");
  const names: Record<Target, string> = { mobile: "Celular", pc: "PC" };
  const lines = [
    `Notas (0 a 10, medido como ${w.what === "objeto" ? "um objeto do jogo" : "a cena toda"}): ${(["mobile", "pc"] as Target[]).map((t) => `${names[t]} ${n(w.notes[t].note)}, ${w.notes[t].word}${w.notes[t].note < 8.5 ? ` (pesa mais: ${w.notes[t].worst})` : ""}`).join("; ")}.`,
    `${n(w.triangles)} triângulos, ${n(w.draws)} desenhos, ${n(w.materials)} materiais, até ${n(w.textures.mb)} MB de imagem na placa de vídeo, .glb de uns ${n(w.fileMB)} MB.`,
    `Mais pesadas: ${w.heaviest.map((h) => `${h.name} ${n(h.triangles)} (${Math.round(h.share * 100)}%)`).join(", ")}.`,
  ];
  if (!w.fixes.length) lines.push(`Nada importante pra consertar pensando em ${names[w.target]}.`);
  else lines.push(`Consertos, do que mais ajuda pro que menos ajuda (${names[w.target]}):`, ...w.fixes.map((f, i) => `${i + 1}. ${f.text}. Chame ${f.tool} ${JSON.stringify(f.args)}`));
  return lines.join("\n");
}
