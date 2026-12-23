import { redraw } from "./idle.js";
import * as THREE from "three";
import { activeMods, MAX_MODIFIERS, modLabels, modTypes, type Modifier, type ModType } from "../mod-specs.js";
import { evaluate } from "../modifiers.js";
import type { ToolResult } from "./viewer.js";
import { icon } from "./icons.js";
import { shown, stored, unitTag, type Unit } from "./settings.js";
import { sentGeometry } from "./stage.js";

// Seção "Modificadores" da aba Malha. Arrastar um campo mostra a prévia calculada aqui mesmo;
// soltar manda a lista pro app com set_modifiers, a mesma ferramenta da IA.

interface Ctx {
  run(tool: string, args: Record<string, unknown>): Promise<ToolResult | null>;
  look(): THREE.MeshStandardMaterial;
  unit(): Unit;
  redraw(): void;
}

const icons: Record<ModType, string> = {
  mirror: "mirror",
  array: "copy",
  radial: "turntable",
  bevel: "bevel",
  solidify: "layers",
  subdivide: "subdivide",
  bend: "wave",
  twist: "rotate",
  taper: "cone",
  decimate: "simplify",
};

type Field =
  | { key: string; label: string; kind: "number"; min: number; max: number; step: number; int?: boolean; times?: number }
  | { key: string; label: string; kind: "length"; min?: "both" | "zero"; reach: number }
  | { key: string; label: string; kind: "vec" }
  | { key: string; label: string; kind: "choice"; options: [string, string][] };

const axes: [string, string][] = [["x", "Pro lado (X)"], ["y", "Pra cima (Y)"], ["z", "Pra frente (Z)"]];
const angle = (label: string, max: number): Field => ({ key: "angle", label, kind: "number", min: -max, max, step: 1 });
const pivot: Field = { key: "pivot", label: "Ponto fixo", kind: "choice", options: [["0", "No começo"], ["0.5", "No meio"], ["1", "No fim"]] };
const fields: Record<ModType, Field[]> = {
  mirror: [
    { key: "axis", label: "Direção", kind: "choice", options: axes },
    { key: "keep", label: "Lado bom", kind: "choice", options: [["+", "Positivo (+)"], ["-", "Negativo (−)"]] },
    { key: "at", label: "Lugar do meio", kind: "length", min: "both", reach: 0.5 },
  ],
  array: [
    { key: "count", label: "Quantas", kind: "number", min: 1, max: 30, step: 1, int: true },
    { key: "offset", label: "Distância", kind: "vec" },
  ],
  radial: [
    { key: "count", label: "Quantas", kind: "number", min: 1, max: 40, step: 1, int: true },
    { key: "radius", label: "Raio", kind: "length", min: "both", reach: 4 },
    { key: "axis", label: "Roda", kind: "choice", options: [["y", "Deitada"], ["z", "Em pé, de frente"], ["x", "Em pé, de lado"]] },
    { key: "angle", label: "Volta °", kind: "number", min: -360, max: 360, step: 5 },
  ],
  bevel: [
    { key: "width", label: "Largura", kind: "length", reach: 0.3 },
    { key: "segments", label: "Cortes", kind: "number", min: 1, max: 8, step: 1, int: true },
    { key: "angle", label: "Ângulo mín. °", kind: "number", min: 1, max: 120, step: 1 },
  ],
  solidify: [
    { key: "thickness", label: "Espessura", kind: "length", reach: 0.3 },
    { key: "side", label: "Pra onde", kind: "choice", options: [["in", "Pra dentro"], ["out", "Pra fora"], ["center", "Os dois lados"]] },
  ],
  subdivide: [
    { key: "levels", label: "Níveis", kind: "number", min: 1, max: 4, step: 1, int: true },
    { key: "smooth", label: "Jeito", kind: "choice", options: [["true", "Arredondar"], ["false", "Manter forma"]] },
  ],
  bend: [angle("Ângulo °", 360), { key: "along", label: "Comprimento", kind: "choice", options: axes }, { key: "toward", label: "Entorta", kind: "choice", options: axes }, pivot],
  twist: [angle("Ângulo °", 720), { key: "along", label: "Comprimento", kind: "choice", options: axes }, pivot],
  taper: [
    { key: "factor", label: "Ponta (%)", kind: "number", min: 1, max: 200, step: 1, times: 100 },
    { key: "along", label: "Comprimento", kind: "choice", options: axes },
    { key: "flip", label: "Qual ponta", kind: "choice", options: [["false", "A do fim"], ["true", "A do começo"]] },
  ],
  decimate: [{ key: "ratio", label: "Fica (%)", kind: "number", min: 1, max: 100, step: 1, times: 100 }],
};

const listOf = (o: THREE.Object3D) => (o.userData.modifiers as Modifier[] | undefined) ?? [];
const args = (list: Modifier[]) => list.map(({ off, ...m }) => (off ? { ...m, on: false } : m));
const neat = (n: number) => Math.round(n * 1000) / 1000;
let menuOpen = false;
let openFor = "";

// A malha sem os modificadores, que veio junto na cena.
export function sourceGeometry(o: THREE.Mesh): THREE.BufferGeometry | undefined {
  return o.userData.modSource ? sentGeometry(o.userData.modSource) : o.geometry;
}

function plain(m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: (m.userData?.painted as { color: string } | undefined)?.color ?? m.color, roughness: m.roughness, metalness: m.metalness });
}
const baked = (m: THREE.Material) => Boolean(m.userData?.smart || m.userData?.painted);

// Modo de edição: troca o resultado pela malha de origem. Devolve como voltar, ou nada se a peça não tem modificador ligado.
export function showSource(o: THREE.Mesh): (() => void) | null {
  const source = o.userData.modSource ? sourceGeometry(o) : undefined;
  if (!source) return null;
  const [geometry, material] = [o.geometry, o.material];
  o.geometry = source;
  // Tinta e material inteligente são desenhados pra malha do resultado, e sairiam embaralhados aqui.
  if (!Array.isArray(material) && baked(material)) o.material = plain(material as THREE.MeshStandardMaterial);
  return () => {
    o.geometry = geometry;
    o.material = material;
  };
}

function extent(o: THREE.Mesh): number {
  const g = sourceGeometry(o) ?? o.geometry;
  if (!g.boundingBox) g.computeBoundingBox();
  const s = g.boundingBox!.getSize(new THREE.Vector3());
  return Math.max(s.x, s.y, s.z, 0.001);
}

export function modifiersHtml(o: THREE.Mesh): string {
  const list = listOf(o);
  if (openFor !== o.name) [openFor, menuOpen] = [o.name, false];
  const notes = (o.userData.modNotes as { index: number; text: string; failed: boolean }[] | undefined) ?? [];
  const cards = list.map((m, i) => {
    const [label] = modLabels[m.type];
    const btn = (act: string, ic: string, tip: string, off = false) => `<button class="btn icon-only" data-mod-act="${act}" data-i="${i}" aria-label="${tip}: ${label}" data-tip="${tip}" ${off ? "disabled" : ""}>${icon(ic, 14)}</button>`;
    return (
      `<div class="mod${m.off ? " off" : ""}" data-mod="${i}"><div class="mod-head"><span class="ic">${icon(icons[m.type], 14)}</span><b>${label}</b>` +
      `<label class="check"><input type="checkbox" data-mod-act="on" data-i="${i}" ${m.off ? "" : "checked"}> Ligado</label></div>` +
      (m.off ? "" : fields[m.type].map((f) => row(f, m, i, extent(o))).join("")) +
      notes.filter((n) => n.index === i + 1).map((n) => `<p class="note${n.failed ? " warn" : ""}">${n.failed ? "Sem efeito: " : ""}${n.text}.</p>`).join("") +
      `<div class="mod-foot">${btn("up", "chevronDown", "Subir", i === 0)}${btn("down", "chevronDown", "Descer", i === list.length - 1)}<button class="btn danger" data-mod-act="del" data-i="${i}">${icon("trash", 14)}Apagar</button></div></div>`
    );
  });
  const menu = modTypes.map((t) => `<button data-mod-add="${t}"><span class="ic">${icon(icons[t], 16)}</span><span><b>${modLabels[t][0]}</b><small>${modLabels[t][1]}</small></span></button>`).join("");
  return (
    `<div data-ptab="mesh"><div class="sec" id="mods"><div class="sec-title">Modificadores</div>` +
    (list.length ? `<p class="note">Valem de cima pra baixo. A malha original continua guardada.</p>${cards.join("")}` : `<p class="note">Efeitos por cima da peça. Mude ou tire quando quiser: a malha original não se perde.</p>`) +
    `<button class="btn wide-btn" id="mod-add" aria-expanded="${menuOpen}" ${list.length >= MAX_MODIFIERS ? "disabled" : ""}>${icon("plus", 14)}Adicionar</button>` +
    `<div class="mod-menu" id="mod-menu" ${menuOpen ? "" : "hidden"}>${menu}</div>` +
    (list.length ? `<button class="btn wide-btn" id="mod-apply">${icon("check", 14)}Aplicar tudo</button><p class="note">Aplicar transforma o resultado na malha da peça, pra editar as partes novas.</p>` : "") +
    `</div></div>`
  );
}

function row(f: Field, m: Modifier, i: number, size: number): string {
  const v = (m as unknown as Record<string, unknown>)[f.key];
  const key = `mod.${f.key}`;
  const data = `data-i="${i}" data-mod-key="${f.key}"`;
  const label = `<span class="lbl">${f.label}${f.kind === "length" || f.kind === "vec" ? unitTag(key) : ""}</span>`;
  if (f.kind === "choice") {
    const known = f.options.some(([o]) => o === String(v)) ? f.options : [...f.options, [String(v), String(v)] as [string, string]];
    return `<div class="prow">${label}<select class="sel" ${data} aria-label="${f.label}">${known.map(([o, l]) => `<option value="${o}" ${o === String(v) ? "selected" : ""}>${l}</option>`).join("")}</select></div>`;
  }
  if (f.kind === "vec") {
    const step = neat(shown(key, size / 100)) || 0.001;
    return `<div class="prow">${label}<div class="vec">${(v as number[])
      .map((n, c) => `<div class="num"><span class="ax ${"xyz"[c]}" data-mod-scrub data-step="${step}">${"XYZ"[c]}</span><input ${data} data-c="${c}" data-len value="${neat(shown(key, n))}" inputmode="decimal" aria-label="${f.label} ${"XYZ"[c]}"></div>`)
      .join("")}</div></div>`;
  }
  const n = Number(v);
  let [min, max, step, value, extra] = [0, 0, 0, 0, ""];
  if (f.kind === "length") {
    max = neat(shown(key, Math.max(size * f.reach, Math.abs(n) * 1.5)));
    min = f.min === "both" ? -max : 0;
    step = max / 200;
    value = neat(shown(key, n));
    extra = "data-len";
  } else {
    ({ min, max, step } = f);
    value = neat(n * (f.times ?? 1));
    if (value > max) max = value;
    if (value < min) min = value;
    extra = f.times ? `data-times="${f.times}"` : "";
  }
  return `<div class="prow">${label}<div class="slider"><input type="range" ${data} ${extra} min="${min}" max="${max}" step="${step}" value="${value}" aria-label="${f.label}"><input class="mod-num" ${data} ${extra} value="${value}" inputmode="decimal" aria-label="${f.label} em número"></div></div>`;
}

export function wireModifiers(o: THREE.Mesh, ctx: Ctx) {
  const root = document.getElementById("mods")!;
  const list = listOf(o);
  const unit = ctx.unit();
  const send = async (next: Modifier[]) => {
    if (!(await ctx.run("set_modifiers", { name: o.name, modifiers: args(next) }))) {
      preview.undo();
      ctx.redraw();
    }
  };
  const preview = createPreview(o, ctx);

  document.getElementById("mod-add")!.addEventListener("click", (e) => {
    menuOpen = !menuOpen;
    document.getElementById("mod-menu")!.hidden = !menuOpen;
    (e.currentTarget as HTMLElement).setAttribute("aria-expanded", String(menuOpen));
  });
  root.querySelectorAll<HTMLElement>("[data-mod-add]").forEach((b) =>
    b.addEventListener("click", () => {
      menuOpen = false;
      // Os valores que faltam o app escolhe pelo tamanho da peça.
      void ctx.run("set_modifiers", { name: o.name, modifiers: [...args(list), { type: b.dataset.modAdd }] });
    }),
  );
  document.getElementById("mod-apply")?.addEventListener("click", () => void ctx.run("apply_modifiers", { name: o.name }));
  root.querySelectorAll<HTMLElement>("[data-mod-act]").forEach((b) =>
    b.addEventListener("click", () => {
      const i = Number(b.dataset.i);
      const next = list.slice();
      const act = b.dataset.modAct;
      if (act === "del") next.splice(i, 1);
      else if (act === "on") {
        const { off, ...m } = next[i];
        next[i] = (off ? m : { ...m, off: true }) as Modifier;
      } else {
        const j = act === "up" ? i - 1 : i + 1;
        [next[i], next[j]] = [next[j], next[i]];
      }
      void send(next);
    }),
  );

  // Lê o campo mexido e devolve a lista com ele trocado.
  const changed = (el: HTMLInputElement | HTMLSelectElement): Modifier[] | null => {
    const i = Number(el.dataset.i);
    const key = el.dataset.modKey!;
    const m = { ...list[i] } as unknown as Record<string, unknown>;
    const f = fields[list[i].type].find((x) => x.key === key)!;
    if (f.kind === "choice") {
      m[key] = typeof m[key] === "boolean" ? el.value === "true" : typeof m[key] === "number" ? Number(el.value) : el.value;
      // O comprimento e o lado que entorta não podem ser o mesmo eixo.
      if (m.type === "bend" && m.along === m.toward) m[key === "along" ? "toward" : "along"] = m.along === "y" ? "x" : "y";
    } else {
      let n = Number(el.value.replace(",", "."));
      if (!el.value.trim() || !Number.isFinite(n)) return null;
      if (el.dataset.len !== undefined) n = stored(`mod.${key}`, n, unit);
      if (el.dataset.times) n /= Number(el.dataset.times);
      if (f.kind === "number" && f.int) n = Math.round(n);
      if (key === "width" || key === "thickness") n = Math.max(n, 0.0001);
      if (f.kind === "vec") m[key] = (m[key] as number[]).map((x, c) => (c === Number(el.dataset.c) ? n : x));
      else m[key] = n;
    }
    return list.map((x, j) => (j === i ? (m as unknown as Modifier) : x));
  };
  root.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-mod-key]").forEach((el) => {
    const first = el.value;
    const other = el.parentElement!.classList.contains("slider") ? [...el.parentElement!.querySelectorAll("input")].find((x) => x !== el) : undefined;
    el.addEventListener("input", () => {
      const next = changed(el);
      if (!next) return;
      if (other) other.value = String(neat(Number(el.value.replace(",", "."))));
      preview.show(next);
    });
    el.addEventListener("change", () => {
      const next = changed(el);
      if (next) void send(next);
      else el.value = first;
    });
    if (el instanceof HTMLInputElement && el.type !== "range")
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter") el.blur();
      });
  });
  // Arrastar a letra do eixo muda o número.
  root.querySelectorAll<HTMLElement>("[data-mod-scrub]").forEach((h) =>
    h.addEventListener("pointerdown", (e) => {
      const el = h.parentElement!.querySelector("input")!;
      const [start, x0, step] = [Number(el.value), e.clientX, Number(h.dataset.step)];
      h.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        el.value = String(neat(start + Math.round((ev.clientX - x0) / 3) * step));
        el.dispatchEvent(new Event("input"));
      };
      const up = () => {
        h.removeEventListener("pointermove", move);
        if (Number(el.value) !== start) el.dispatchEvent(new Event("change"));
      };
      h.addEventListener("pointermove", move);
      h.addEventListener("pointerup", up, { once: true });
      h.addEventListener("pointercancel", up, { once: true });
    }),
  );
}

// Prévia: no máximo uma conta por quadro, e nenhuma se a peça for pesada demais pra acompanhar o arrasto.
const SLOW = 60;
function createPreview(o: THREE.Mesh, ctx: Ctx) {
  const [geometry, material] = [o.geometry, o.material];
  let next: Modifier[] | null = null;
  let last: THREE.BufferGeometry | null = null;
  let slow = false;
  const draw = () => {
    const list = next;
    next = null;
    const source = sourceGeometry(o);
    if (!list || !source || !o.parent) return;
    const look = ctx.look();
    const t0 = performance.now();
    const r = evaluate({ geometry: source, modifiers: list, flat: Boolean(o.userData.flat), crease: o.userData.crease, uv: look.userData?.pictures || o.userData.uv ? "image" : look.userData?.texture ? "face" : "box" });
    slow = performance.now() - t0 > SLOW;
    if (r.notes.some((n) => n.failed)) return;
    if (last && last !== r.geometry) last.dispose();
    o.geometry = last = r.geometry;
    redraw();
    if (o.material === material && baked(look)) o.material = plain(look);
  };
  return {
    show(list: Modifier[]) {
      // Pele que dobra e simplificar só dá pra calcular no app.
      if (slow || o instanceof THREE.SkinnedMesh || Array.isArray(o.material) || activeMods(list).some((m) => m.type === "decimate")) return;
      if (!next) requestAnimationFrame(draw);
      next = list;
    },
    undo() {
      next = null;
      o.geometry = geometry;
      redraw();
      o.material = material;
    },
  };
}
