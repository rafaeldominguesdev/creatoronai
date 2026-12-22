import * as THREE from "three";
import { icon } from "./icons.js";
import type { ToolResult } from "./viewer.js";

// Aba Expressões: um controle de 0 a 1 pra cada forma, e o caminho pra criar uma forma nova.
interface Ctx {
  content: THREE.Object3D;
  esc(s: string): string;
  run(tool: string, args: Record<string, unknown>): Promise<ToolResult | null>;
  toast(text: string, err?: boolean): void;
  select(name: string): void;
  // No modo Animar, o valor vira um quadro da animação.
  record(name: string, key: string, value: number): Promise<unknown> | null;
}
interface Shape {
  name: string;
  value: number;
}

const COPY = "_forma";
const title = (s: string) => (s[0].toUpperCase() + s.slice(1)).replace(/_/g, " ");
const pieces = (o: THREE.Object3D, content: THREE.Object3D) => {
  const out: THREE.Mesh[] = [];
  // Peça com pele mora fora do grupo original na janela: vale o pai de verdade.
  const inside = (m: THREE.Object3D): boolean => {
    if (m === o) return true;
    const up = (m.userData.source?.parent as string | undefined) ?? "";
    const parent = up ? (content.getObjectByName(up) ?? null) : m.parent;
    return parent && parent !== content ? inside(parent) : false;
  };
  content.traverse((m) => m instanceof THREE.Mesh && (m.userData.shapes as Shape[] | undefined)?.length && inside(m) && out.push(m));
  return out;
};
const baseOf = (o: THREE.Object3D, content: THREE.Object3D) => (o instanceof THREE.Mesh && o.name.endsWith(COPY) ? (content.getObjectByName(o.name.slice(0, -COPY.length)) ?? null) : null);

export function shapesHtml(o: THREE.Object3D, ctx: Ctx): string {
  const found = new Map<string, number>();
  for (const m of pieces(o, ctx.content))
    for (const s of m.userData.shapes as Shape[]) {
      const i = m.morphTargetDictionary?.[s.name];
      const now = i === undefined ? s.value : (m.morphTargetInfluences?.[i] ?? s.value);
      found.set(s.name, Math.max(found.get(s.name) ?? 0, now));
    }
  let html = "";
  if (found.size) {
    html +=
      `<div data-ptab="face"><div class="sec"><div class="sec-title">Expressões e formas</div><p class="note">Puxe pra ver mudar. Com o Animar ligado, fica gravado no instante do marcador.</p>` +
      [...found]
        .map(([k, v]) => `<div class="shape-row"><span class="lbl">${ctx.esc(title(k))}</span><div class="slider"><input type="range" data-shape="${ctx.esc(k)}" min="0" max="1" step="0.01" value="${v}" aria-label="${ctx.esc(title(k))}"><output>${v.toFixed(2)}</output></div><button class="btn icon-only" data-shape-del="${ctx.esc(k)}" aria-label="Apagar ${ctx.esc(title(k))}" data-tip="Apagar esta forma">${icon("trash", 13)}</button></div>`)
        .join("") +
      `</div></div>`;
  }
  if (!(o instanceof THREE.Mesh)) return html;
  const base = baseOf(o, ctx.content);
  html += base
    ? `<div data-ptab="mesh"><div class="sec"><div class="sec-title">Guardar como forma</div><p class="note">Mexa nos pontos desta cópia, dê um nome e guarde. Ela some e vira um controle em ${ctx.esc(base.name)}.</p><div class="prow"><label for="shape-name">Nome</label><input id="shape-name" class="txt" placeholder="sorriso" spellcheck="false"></div><button class="btn wide-btn" id="shape-keep">${icon("check", 14)}Guardar forma</button></div></div>`
    : `<div data-ptab="mesh"><div class="sec"><div class="sec-title">Outra forma</div><p class="note">Bom pra expressão, músculo e amassado: faz uma cópia pra você mexer, e a peça passa de uma pra outra.</p><button class="btn wide-btn" id="shape-new">${icon("copy", 14)}Criar outra forma</button></div></div>`;
  return html;
}

export function wireShapes(o: THREE.Object3D, ctx: Ctx) {
  document.querySelectorAll<HTMLInputElement>("#props [data-shape]").forEach((el) => {
    const key = el.dataset.shape!;
    el.addEventListener("input", () => {
      (el.nextElementSibling as HTMLOutputElement).textContent = Number(el.value).toFixed(2);
      for (const m of pieces(o, ctx.content)) {
        const i = m.morphTargetDictionary?.[key];
        if (i !== undefined) m.morphTargetInfluences![i] = Number(el.value);
      }
    });
    el.addEventListener("change", () => void (ctx.record(o.name, key, Number(el.value)) ?? ctx.run("shape_key", { name: o.name, key, value: Number(el.value) })));
  });
  document.querySelectorAll<HTMLElement>("#props [data-shape-del]").forEach((el) => el.addEventListener("click", () => void ctx.run("shape_key", { name: o.name, op: "delete", key: el.dataset.shapeDel })));
  document.getElementById("shape-new")?.addEventListener("click", async () => {
    const name = `${o.name}${COPY}`;
    if (!(await ctx.run("duplicate_object", { name: o.name, newName: name }))) return;
    ctx.select(name);
    ctx.toast("Cópia pronta. Aperte Tab, mexa nos pontos e depois clique em Guardar forma.");
  });
  document.getElementById("shape-keep")?.addEventListener("click", async () => {
    const base = baseOf(o, ctx.content);
    const key = (document.getElementById("shape-name") as HTMLInputElement).value.trim();
    if (!base) return;
    if (!key) return ctx.toast("Dê um nome pra forma", true);
    if (!(await ctx.run("shape_key", { op: "add", name: base.name, from: o.name, key, drop: true }))) return;
    ctx.select(base.name);
    ctx.toast(`Forma guardada: ${key}. O controle dela está em Expressões.`);
  });
}
