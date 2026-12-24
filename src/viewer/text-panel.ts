import type * as THREE from "three";
import type { TextSpec } from "../text3d.js";

// Painel do texto 3D: o que está escrito, a grossura da letra e o alinhamento.
const specOf = (o: THREE.Object3D) => (o.userData.spec?.type === "text" ? (o.userData.spec as TextSpec) : null);

export function textHtml(o: THREE.Object3D, esc: (s: string) => string): string {
  const s = specOf(o);
  if (!s) return "";
  const pick = (id: string, label: string, now: string, all: [string, string][]) =>
    `<div class="prow"><span class="lbl">${label}</span><select class="sel" id="${id}">${all.map(([v, l]) => `<option value="${v}" ${v === now ? "selected" : ""}>${l}</option>`).join("")}</select></div>`;
  return (
    `<div data-ptab="mesh"><div class="sec"><div class="sec-title">Escrito</div>` +
    `<textarea id="tx-text" class="text-area" rows="3" spellcheck="false" aria-label="Texto">${esc(s.text)}</textarea>` +
    pick("tx-weight", "Letra", s.weight, [["regular", "Normal"], ["bold", "Negrito"]]) +
    pick("tx-align", "Alinhar", s.align, [["left", "Esquerda"], ["center", "Meio"], ["right", "Direita"]]) +
    `</div></div>`
  );
}

export function wireText(o: THREE.Object3D, run: (tool: string, args: Record<string, unknown>) => Promise<unknown>) {
  const s = specOf(o);
  if (!s) return;
  const set = (changes: Partial<TextSpec>) => run("update_shape", { name: o.name, changes });
  const area = document.getElementById("tx-text") as HTMLTextAreaElement | null;
  area?.addEventListener("change", async () => {
    if (area.value !== s.text && !(await set({ text: area.value }))) area.value = s.text;
  });
  // Enter quebra a linha; ⌘Enter ou clicar fora aplica.
  area?.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") area.value = s.text;
    if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) area.blur();
  });
  document.getElementById("tx-weight")?.addEventListener("change", (e) => void set({ weight: (e.target as HTMLSelectElement).value as TextSpec["weight"] }));
  document.getElementById("tx-align")?.addEventListener("change", (e) => void set({ align: (e.target as HTMLSelectElement).value as TextSpec["align"] }));
}
