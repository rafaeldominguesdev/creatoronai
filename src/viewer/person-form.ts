import { icon } from "./icons.js";

// Escolhas da Pessoa da biblioteca: viram o campo look da ferramenta add_prefab.
const colors: [string, string, string][] = [
  ["skin", "Pele", "#d9a27c"],
  ["hair", "Cabelo", "#3b2618"],
  ["shirt", "Camisa", "#d8683f"],
  ["pants", "Calça", "#34445c"],
  ["shoes", "Sapato", "#e8e4da"],
];

export function personForm(): string {
  return (
    `<div class="person-form"><div class="sec-title">Criar uma pessoa</div>` +
    `<p class="lib-note">Escolha como ela é. Já vem andando, correndo e com o corpo que dobra.</p>` +
    `<div class="prow"><span class="lbl">Altura</span><div class="slider"><input type="range" id="pf-height" min="1" max="2.1" step="0.01" value="1.75" aria-label="Altura"><output>1,75 m</output></div></div>` +
    `<div class="prow"><span class="lbl">Corpo</span><select class="sel" id="pf-build" aria-label="Corpo"><option value="slim">Magro</option><option value="normal" selected>Normal</option><option value="strong">Forte</option></select></div>` +
    `<div class="prow"><span class="lbl">Detalhe</span><select class="sel" id="pf-detail" aria-label="Detalhe"><option value="mobile">Leve, pra celular</option><option value="normal" selected>Normal</option><option value="high">Alto, pra ver de perto</option></select></div>` +
    `<div class="pf-colors">${colors.map(([k, label, c]) => `<label><input type="color" id="pf-${k}" value="${c}">${label}</label>`).join("")}</div>` +
    `<button class="btn" id="pf-go">${icon("character", 14)}Criar pessoa</button></div>`
  );
}

export function wirePerson(create: (look: Record<string, unknown>) => void) {
  const by = (id: string) => document.getElementById(id) as HTMLInputElement;
  const height = by("pf-height");
  height.addEventListener("input", () => (height.nextElementSibling!.textContent = `${Number(height.value).toFixed(2).replace(".", ",")} m`));
  by("pf-go").addEventListener("click", () =>
    create({ height: Number(height.value), build: by("pf-build").value, detail: by("pf-detail").value, ...Object.fromEntries(colors.map(([k]) => [k, by(`pf-${k}`).value])) }),
  );
}
