import { keys } from "./keys.js";
import * as THREE from "three";
import type { FitCase } from "../fit-types.js";
import { icon } from "./icons.js";
import type { ToolResult } from "./viewer.js";

// "Peças atravessadas?" na janela: lista o que check_fit acha; clicar mostra as duas peças.
export interface FitHooks {
  content: THREE.Object3D;
  run(tool: string, args: Record<string, unknown>): Promise<ToolResult | null>;
  selected(): THREE.Object3D | null;
  select(name: string | null): void;
  look(names: string[]): void;
  clips(): string[];
  pose(clip: string, time: number): void;
  toast(text: string, err?: boolean): void;
  opening(): void;
}
interface Answer {
  cases: FitCase[];
  total: number;
  pieces: number;
  inside: string[];
}

export function createFitPanel(h: FitHooks) {
  const panel = document.getElementById("fit-panel")!;
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const size = (cm: number) => (cm >= 100 ? `${(cm / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} m` : `${cm.toLocaleString("pt-BR", { maximumFractionDigits: cm < 10 ? 1 : 0 })} cm`);
  let data: Answer | null = null;
  let message = "";
  let clip = "";
  let group = "";
  let open = -1;
  let busy = false;
  let turn = 0;
  let timer = 0;

  async function measure() {
    if (panel.hidden) return;
    const mine = ++turn;
    if (clip && !h.clips().includes(clip)) clip = "";
    if (group && !h.content.getObjectByName(group)) group = "";
    if (!h.content.children.length) {
      [data, message] = [null, "A cena está vazia. Adicione ou peça um modelo primeiro."];
      return render();
    }
    // Direto, sem o run da janela: conferir não é uma ação da pessoa.
    const res = await window.creator.invoke("check_fit", { json: true, limit: 60, ...(clip ? { animation: clip } : {}), ...(group ? { target: group } : {}) });
    if (mine !== turn) return;
    const text = res.content[0]?.text ?? "";
    [data, message] = res.isError ? [null, text] : [JSON.parse(text) as Answer, ""];
    if (open >= (data?.cases.length ?? 0)) open = -1;
    render();
  }

  function phrase(c: FitCase): [string, string] {
    const [a, b] = [`<b>${esc(c.a)}</b>`, `<b>${esc(c.b ?? "")}</b>`];
    const when = c.time === undefined ? "" : ` Aos ${c.time.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s da animação.`;
    if (c.kind === "cross") return [`${a} entra em ${b}`, `${size(c.cm)} pra dentro.${when}`];
    if (c.kind === "ground") return [`${a} afundou no chão`, `${size(c.cm)} abaixo.${when}`];
    if (c.kind === "air") return [`${a} não encosta em nada`, `A ${size(c.cm)} de ${esc(c.b!)}.`];
    if (c.kind === "twin") return [`${a} e ${b} são iguais e ocupam o mesmo lugar`, "Uma cópia está sobrando."];
    return [`${a} e ${b} vão piscar no jogo`, "As faces estão no mesmo plano."];
  }

  function render() {
    if (panel.hidden) return;
    const clips = h.clips();
    const now = h.selected();
    const inside = data?.inside ?? [];
    // Só oferece olhar por dentro quando o que está escolhido é um grupo com peças que não foram comparadas.
    const offer = !group && now && inside.includes(now.name) ? now.name : "";
    const head = `<div class="sp-head"><b>Peças atravessadas?</b><button class="btn icon-only" data-do="close" aria-label="Fechar">${icon("x", 14)}</button></div>`;
    const choose =
      (clips.length ? `<label class="fp-when"><span>Conferir</span><select class="sel" id="fp-clip"><option value="">Parado</option>${clips.map((c) => `<option ${c === clip ? "selected" : ""} value="${esc(c)}">Na animação ${esc(c)}</option>`).join("")}</select></label>` : "") +
      (group ? `<button class="btn fp-scope" data-do="all">${icon("undo", 13)}<span>Voltar pra cena toda</span></button>` : offer ? `<button class="btn fp-scope" data-do="inside">${icon("overlap", 13)}<span>Conferir só dentro de ${esc(offer)}</span></button>` : "");
    if (!data) {
      panel.innerHTML = `${head}<div class="sp-body">${choose}<p class="note">${esc(message || "Conferindo...")}</p></div>`;
      return;
    }
    const item = (c: FitCase, i: number) => {
      const [title, more] = phrase(c);
      const fix = c.kind === "twin" ? "Apagar uma" : c.move && !c.body && c.time === undefined ? "Consertar" : "";
      return (
        `<li class="${i === open ? "on" : ""}"><button class="fp-case" data-case="${i}" title="Mostrar na tela"><span>${title}</span><small>${more}</small></button>` +
        `<div class="fp-acts">${fix ? `<button class="btn" data-fix="${i}" ${busy ? "disabled" : ""}>${fix}</button>` : ""}<button class="btn" data-ok="${i}" ${busy ? "disabled" : ""}>É de propósito</button></div></li>`
      );
    };
    const n = data.total;
    panel.innerHTML =
      head +
      `<div class="sp-body">${choose}` +
      (n
        ? `<p class="note">${n === 1 ? "Achei 1 caso." : `Achei ${n} casos, do pior pro menor.`} Clique pra ver na tela.</p><ol class="wp-fixes fp-list">${data.cases.map(item).join("")}</ol><p class="note">${keys("⌘Z")} desfaz.</p>`
        : `<p class="fp-good">${icon("check", 16)}<span>Tudo no lugar.</span></p><p class="note">${group ? `Conferi as peças de ${esc(group)} entre si.` : clip ? "Nenhuma parte atravessa outra nesta animação." : "Nenhuma peça atravessa outra, ficou no ar ou afundou no chão."}</p>`) +
      (!group && !clip && inside.length && !offer ? `<p class="note">Peças do mesmo grupo não contam. Pra conferir por dentro, escolha o grupo na lista da cena.</p>` : "") +
      `</div>`;
  }

  function show(i: number) {
    const c = data?.cases[i];
    if (!c) return;
    open = i;
    if (clip && c.time !== undefined) h.pose(clip, c.time);
    const names = [c.a, c.b].filter((n): n is string => Boolean(n && h.content.getObjectByName(n)));
    h.select(names.join("\n"));
    h.look(names);
    render();
  }
  async function act(tool: string, args: Record<string, unknown>, done: string) {
    if (busy) return;
    busy = true;
    render();
    try {
      const res = await h.run(tool, args);
      if (res && !res.isError) h.toast(done);
    } finally {
      busy = false;
      open = -1;
      await measure();
    }
  }

  panel.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!b) return;
    const at = (k: string) => data!.cases[Number(b.dataset[k])];
    if (b.dataset.do === "close") close();
    else if (b.dataset.do) {
      group = b.dataset.do === "inside" ? (h.selected()?.name ?? "") : "";
      open = -1;
      data = null;
      render();
      void measure();
    } else if (b.dataset.case) show(Number(b.dataset.case));
    else if (b.dataset.fix) {
      const c = at("fix");
      if (c.kind === "twin") void act("delete_objects", { names: [c.b] }, `${c.b} apagada`);
      else void act("transform_objects", { names: [c.a], move: c.move }, `Pronto: ${c.a} foi pro lugar`);
    } else if (b.dataset.ok) {
      const c = at("ok");
      void act("allow_fit", { a: c.a, ...(c.b && h.content.getObjectByName(c.b) && c.kind !== "air" ? { b: c.b } : {}) }, "Certo, não aviso mais");
    }
  });
  panel.addEventListener("change", (e) => {
    const s = e.target as HTMLSelectElement;
    if (s.id !== "fp-clip") return;
    clip = s.value;
    open = -1;
    data = null;
    render();
    void measure();
  });

  function close() {
    panel.hidden = true;
  }
  return {
    open() {
      h.opening();
      panel.hidden = false;
      [data, message, open, group] = [null, "", -1, ""];
      render();
      void measure();
    },
    close,
    get isOpen() {
      return !panel.hidden;
    },
    // Outra coisa foi escolhida: o convite pra olhar dentro do grupo muda.
    selected() {
      if (!panel.hidden && data && !busy) render();
    },
    sceneChanged() {
      clearTimeout(timer);
      if (!panel.hidden && !busy) timer = window.setTimeout(() => void measure(), 600);
    },
  };
}
