import { fileName, keys } from "./keys.js";
import { FIX, WRONG } from "../check.js";
import { formats, type Format } from "../formats.js";
import { icon } from "./icons.js";
import { prefs } from "./settings.js";
import type { ExportChoice, ToolResult } from "./viewer.js";

// Menu Exportar: escolhe o que sai e em que formato. Tudo vira uma chamada de export_model.
interface Hooks {
  button: HTMLElement;
  toast(text: string, err?: boolean): void;
  // Nomes do que está selecionado; vazio se for a cena inteira ou nada.
  picked(): string[];
}

// O resultado da exportação em palavras simples: o que está errado primeiro, sem os comandos que são pra IA.
export function exportMessage(text: string): { message: string; bad: boolean } {
  const lines = text.split("\n");
  const say = (l?: string) => l?.replace(/^.*?(Atenção|Dica): /, "").split(FIX)[0];
  const upper = (s: string) => s[0].toUpperCase() + s.slice(1);
  const wrong = say(lines.find((l) => l.includes(WRONG)));
  if (wrong) return { message: `${upper(wrong)} Tente exportar de novo.`, bad: true };
  const warning = say(lines.find((l) => l.includes("Atenção:")));
  if (warning) return { message: `Arquivo conferido, com um porém: ${warning}`, bad: true };
  const one = /^Exportado: (.*?\.\w+) \(.*?\bConferido: (.+?m)(\. |$)/.exec(lines[0]);
  const what = one ? `Arquivo conferido: ${fileName(one[1])}, ${one[2]}` : `${lines[0].replace(/:$/, "")}. Todos conferidos`;
  const tip = say(lines.find((l) => l.includes("Dica:")));
  return { message: `${what}${tip ? `. Dica: ${tip}` : ""}`, bad: false };
}

export function createExportMenu({ button, toast, picked }: Hooks) {
  const pop = document.createElement("div");
  pop.id = "export-pop";
  pop.className = "popover menu-pop export-pop";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Exportar");
  pop.hidden = true;
  document.body.appendChild(pop);
  // light vazio segue o que está nos Ajustes.
  const state = { only: false, each: false, light: null as boolean | null };
  const on = (key: keyof typeof state) => state[key] ?? prefs.exportLight;

  async function save(choice: ExportChoice = {}) {
    const res = await window.creator.exportDialog(choice);
    if (!res) return;
    const text = res.content[0]?.text ?? "";
    if (res.isError) return toast(text.split("\n")[0] || "Erro ao exportar", true);
    const { message, bad } = exportMessage(text);
    toast(message, bad);
  }

  const choice = (format: Format): ExportChoice => ({
    format,
    light: on("light") && format !== "stl",
    each: state.each,
    ...(state.only && picked().length ? { names: picked() } : {}),
  });

  function draw() {
    const names = picked();
    if (!names.length) state.only = false;
    const line = (key: keyof typeof state, title: string, hint: string, off = false) =>
      `<label class="export-opt${off ? " off" : ""}"><span><b>${title}</b><small>${hint}</small></span><input type="checkbox" class="set-switch" data-opt="${key}" ${on(key) ? "checked" : ""} ${off ? "disabled" : ""}></label>`;
    pop.innerHTML =
      `<div class="grp">Pra onde vai?</div>` +
      (Object.keys(formats) as Format[])
        .map((f) => `<button data-format="${f}"><span class="ic">${icon("download", 15)}</span><span class="two"><b>${formats[f].label}</b><small></small></span>${f === "glb" ? `<kbd>${keys("⌘E")}</kbd>` : ""}</button>`)
        .join("") +
      `<div class="msep"></div>` +
      line("only", "Só o selecionado", names.length ? "" : "Selecione uma peça ou grupo primeiro", !names.length) +
      line("each", "Um arquivo pra cada objeto", "Você escolhe a pasta") +
      line("light", "Versão leve pro jogo", "Mesma aparência, menos polígonos (não vale pra STL)");
    pop.querySelectorAll<HTMLElement>("[data-format] small").forEach((s, i) => (s.textContent = Object.values(formats)[i].use));
    if (names.length) pop.querySelector(".export-opt small")!.textContent = names.length === 1 ? names[0] : `${names.length} objetos`;
  }

  function open() {
    draw();
    pop.hidden = false;
    button.setAttribute("aria-expanded", "true");
    const r = button.getBoundingClientRect();
    pop.style.left = `${Math.min(r.left, innerWidth - pop.offsetWidth - 8)}px`;
    pop.style.top = `${r.bottom + 4}px`;
    pop.querySelector<HTMLButtonElement>("button")?.focus();
  }
  function close() {
    pop.hidden = true;
    button.setAttribute("aria-expanded", "false");
  }

  button.setAttribute("aria-haspopup", "dialog");
  button.addEventListener("click", () => (pop.hidden ? open() : close()));
  pop.addEventListener("change", (e) => {
    const key = (e.target as HTMLInputElement).dataset.opt as keyof typeof state | undefined;
    if (key) state[key] = (e.target as HTMLInputElement).checked;
  });
  pop.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-format]");
    if (!b) return;
    close();
    void save(choice(b.dataset.format as Format));
  });
  pop.addEventListener("keydown", (e) => {
    e.stopPropagation();
    const items = [...pop.querySelectorAll<HTMLElement>("button, input:not(:disabled)")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      close();
      button.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
    }
  });
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as Node;
    if (!pop.hidden && !pop.contains(t) && !button.contains(t)) close();
  });
  window.creator.onExportAs((f) => void save(choice(f)));

  return { save, open, choice };
}
