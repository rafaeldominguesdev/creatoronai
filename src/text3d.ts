import * as THREE from "three";
import * as ops from "./meshops.js";
import regular from "./fonts/letras.json" with { type: "json" };
import bold from "./fonts/letras-negrito.json" with { type: "json" };

// Texto com espessura. As letras vêm convertidas de uma fonte livre (licença em static/fontes).
export interface TextSpec {
  type: "text";
  text: string;
  // Altura da letra maiúscula, em metros.
  size: number;
  depth: number;
  bevel: number;
  weight: "regular" | "bold";
  align: "left" | "center" | "right";
  // Espaço a mais entre as letras, em metros.
  spacing: number;
  // Quantos pedaços tem cada curva da letra.
  detail: number;
}

interface FontData {
  unit: number;
  glyphs: Record<string, [number, string]>;
}
const fonts: Record<string, FontData> = { regular: regular as unknown as FontData, bold: bold as unknown as FontData };
const CAP = 1409;
const MAX_CHARS = 400;

type Ring = THREE.Vector2[];

// Contornos de uma letra, já com as curvas partidas em retas.
function rings(outline: string, k: number, dx: number, dy: number, detail: number): Ring[] {
  const out: Ring[] = [];
  const t = outline.split(" ");
  let at = new THREE.Vector2();
  let i = 0;
  const point = () => new THREE.Vector2(Number(t[i++]) * k + dx, Number(t[i++]) * k + dy);
  while (i < t.length && t[0]) {
    const cmd = t[i++];
    if (cmd === "m") out.push([(at = point())]);
    else if (cmd === "l") out.at(-1)!.push((at = point()));
    else {
      const [c, end] = [point(), point()];
      for (let s = 1; s <= detail; s++) {
        const u = s / detail;
        const [a, b, d] = [(1 - u) * (1 - u), 2 * u * (1 - u), u * u];
        out.at(-1)!.push(new THREE.Vector2(at.x * a + c.x * b + end.x * d, at.y * a + c.y * b + end.y * d));
      }
      at = end;
    }
  }
  // Degrau de décimos de milímetro no desenho da fonte só atrapalha o chanfro.
  const tiny = k * 5;
  return out
    .map((r) => {
      const clean = r.filter((p, n) => n === 0 || p.distanceTo(r[n - 1]) > tiny);
      while (clean.length > 1 && clean[0].distanceTo(clean[clean.length - 1]) <= tiny) clean.pop();
      return clean;
    })
    .filter((r) => r.length > 2);
}

function inside(p: THREE.Vector2, ring: Ring): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[i], ring[j]];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) odd = !odd;
  }
  return odd;
}

interface Letter {
  outer: Ring;
  holes: Ring[];
}

// Na fonte, contorno de fora anda no sentido do relógio e o furo no contrário; aqui sai ao contrário, como o triangulador espera.
function letters(list: Ring[]): Letter[] {
  const outer = list.filter((r) => THREE.ShapeUtils.area(r) < 0).map((r) => ({ outer: [...r].reverse(), holes: [] as Ring[] }));
  for (const hole of list.filter((r) => THREE.ShapeUtils.area(r) > 0)) {
    const home = outer.filter((l) => inside(hole[0], l.outer)).sort((a, b) => THREE.ShapeUtils.area(a.outer) - THREE.ShapeUtils.area(b.outer))[0];
    home?.holes.push([...hole].reverse());
  }
  return outer;
}

// O triangulador pula ponto em linha reta e abriria fresta com a lateral: um tremor invisível tira as retas perfeitas.
function capOf(l: Letter, size: number): number[][] {
  const count = l.outer.length + l.holes.reduce((n, h) => n + h.length, 0);
  let best: number[][] = [];
  for (let seed = 1; seed <= 6; seed++) {
    let s = seed * 7919;
    const shake = () => ((s = (s * 48271) % 2147483647) / 2147483647 - 0.5) * size * 2e-4;
    const nudge = (r: Ring) => r.map((p) => new THREE.Vector2(p.x + shake(), p.y + shake()));
    best = THREE.ShapeUtils.triangulateShape(nudge(l.outer), l.holes.map(nudge));
    if (best.length === count + 2 * l.holes.length - 2) break;
  }
  return best;
}

// Contorno encolhido pra dentro da letra, um ponto pra cada ponto, com a quina limitada.
function shrink(r: Ring, by: number): Ring {
  const n = r.length;
  return r.map((p, i) => {
    const a = p.clone().sub(r[(i + n - 1) % n]).normalize();
    const b = r[(i + 1) % n].clone().sub(p).normalize();
    const side = new THREE.Vector2(-a.y - b.y, a.x + b.x);
    if (side.lengthSq() < 1e-6) return p.clone();
    side.normalize();
    return p.clone().addScaledVector(side, by / Math.max(0.5, -a.y * side.x + a.x * side.y));
  });
}

function solidLetter(l: Letter, size: number, depth: number, bevel: number, pos: number[], index: number[]) {
  const all = [l.outer, ...l.holes];
  const cap = capOf(l, size);
  const flat = all.flat();
  const n = flat.length;
  const thin = bevel > 0 ? all.map((r) => shrink(r, bevel)).flat() : flat;
  const base = pos.length / 3;
  const layers: [THREE.Vector2[], number][] = bevel > 0 ? [[thin, -depth / 2], [flat, -depth / 2 + bevel], [flat, depth / 2 - bevel], [thin, depth / 2]] : [[flat, -depth / 2], [flat, depth / 2]];
  for (const [ring, z] of layers) for (const p of ring) pos.push(p.x, p.y, z);
  const top = base + n * (layers.length - 1);
  for (const [a, b, c] of cap) index.push(base + a, base + c, base + b, top + a, top + b, top + c);
  for (let k = 0; k + 1 < layers.length; k++) {
    let start = base + k * n;
    for (const r of all) {
      for (let i = 0; i < r.length; i++) {
        const [a, b] = [start + i, start + ((i + 1) % r.length)];
        index.push(a, b, b + n, a, b + n, a + n);
      }
      start += r.length;
    }
  }
}

export function buildText(spec: TextSpec): THREE.BufferGeometry {
  const text = String(spec.text ?? "").normalize("NFC").replace(/\r/g, "");
  if (!text.trim()) throw new Error("Escreva alguma coisa no texto");
  if (text.length > MAX_CHARS) throw new Error(`Texto com ${text.length} letras passa do limite de ${MAX_CHARS}: divida em mais de uma peça`);
  const font = fonts[spec.weight] ?? fonts.regular;
  const missing = [...new Set(text.replace(/[\n\t]/g, ""))].filter((c) => !font.glyphs[c]);
  if (missing.length) throw new Error(`Sem desenho pra: ${missing.join(" ")}. Vale letra com acento, número, pontuação e setas; emoji não`);
  const { size, depth, bevel } = spec;
  if (!(size > 0) || !(depth > 0)) throw new Error("size e depth precisam ser maiores que zero");
  // Chanfro come a letra por dentro: passar de meio traço viraria a borda do avesso.
  const most = Math.min(size * (spec.weight === "bold" ? 0.07 : 0.045), depth * 0.48);
  if (bevel < 0 || bevel > most) throw new Error(`Chanfro (bevel) vai de 0 a ${Math.floor(most * 1e4) / 1e4} neste tamanho de letra`);
  const k = size / CAP;
  const detail = Math.max(1, Math.min(12, Math.round(spec.detail)));
  const lines = text.replace(/\t/g, "    ").split("\n");
  const pos: number[] = [];
  const index: number[] = [];
  lines.forEach((line, row) => {
    const wide = [...line].reduce((w, c) => w + font.glyphs[c][0] * k + spec.spacing, -spec.spacing);
    let x = spec.align === "left" ? 0 : spec.align === "right" ? -wide : -wide / 2;
    const y = (lines.length - 1 - row) * size * 1.65;
    for (const c of line) {
      const [advance, outline] = font.glyphs[c];
      for (const l of letters(rings(outline, k, x, y, detail))) solidLetter(l, size, depth, bevel, pos, index);
      x += advance * k + spec.spacing;
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  return ops.creased(geo, 30);
}
