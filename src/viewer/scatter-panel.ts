import * as THREE from "three";
import { icon } from "./icons.js";
import type { ToolResult } from "./viewer.js";

// Painel Espalhar: escolhe o que, quantos e em que espaço, e chama a ferramenta scatter.
export interface ScatterHooks {
  content: THREE.Group;
  library: [string, string, string][];
  run(tool: string, args: Record<string, unknown>): Promise<ToolResult | null>;
  created(res: ToolResult | null): string | null;
  selected(): THREE.Object3D | null;
  select(name: string | null): void;
  look(name: string): void;
  toast(text: string): void;
}
const MAX_PIECE = 8;
const FLOOR = 60;

export function createScatterPanel(h: ScatterHooks) {
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const panel = $("scatter-panel");
  const kinds = h.library.filter(([k]) => k !== "terrain");
  const amount = new Map<string, number>([["tree", 20], ["rock", 10]]);
  let own: string | null = null;
  let where = "";
  let side = 0;
  let gap = 0;
  let last: string | null = null;
  let seed = Math.floor(Math.random() * 9000) + 1;
  let working = false;

  const sizeOf = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
  // Superfícies de verdade: peças largas e baixas. A maior vem primeiro.
  function surfaces(): { name: string; side: number }[] {
    h.content.updateMatrixWorld(true);
    const out: { name: string; side: number }[] = [];
    h.content.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || o instanceof THREE.SkinnedMesh || o.userData.scatter) return;
      const s = sizeOf(o);
      const small = Math.min(s.x, s.z);
      if (small >= 2 && s.y < small / 2) out.push({ name: o.name, side: Math.max(s.x, s.z) });
    });
    return out.sort((a, b) => b.side - a.side).slice(0, 12);
  }
  const limit = () => (where ? Math.max(1, Math.round(surfaces().find((s) => s.name === where)?.side ?? FLOOR)) : FLOOR);
  const total = () => [...amount.values()].reduce((a, b) => a + b, 0);
  const metres = (n: number) => `${n.toLocaleString("pt-BR")} m`;

  function render() {
    if (panel.hidden) return;
    const places = surfaces();
    if (where && !places.some((p) => p.name === where)) [where, side] = ["", 0];
    if (own && !h.content.getObjectByName(own)) {
      amount.delete(own);
      own = null;
    }
    if (last && !h.content.getObjectByName(last)) last = null;
    const max = limit();
    if (!side || side > max) side = where ? max : 24;
    const chosen = [...kinds.filter(([k]) => amount.has(k)).map(([k, label, ic]) => [k, label, ic]), ...(own ? [[own, own, "copy"]] : [])];
    const pick = h.selected();
    const offer = pick && pick.name !== own && pick.name !== where && !(pick instanceof THREE.Bone) && !pick.userData.scatter && !new THREE.Box3().setFromObject(pick).isEmpty() && Math.max(...sizeOf(pick).toArray()) <= MAX_PIECE ? pick.name : null;
    const range = (id: string, label: string, min: number, top: number, step: number, value: number, text: string) =>
      `<label class="sp-range"><span>${label}</span><output>${text}</output><input type="range" data-range="${esc(id)}" min="${min}" max="${top}" step="${step}" value="${value}"></label>`;
    panel.innerHTML =
      `<div class="sp-head"><b>Espalhar pelo cenário</b><button class="btn icon-only" data-do="close" aria-label="Fechar">${icon("x", 14)}</button></div>` +
      `<div class="sp-body"><p class="note">Escolha o que colocar e quantos. O app acha o lugar de cada um, apoiado no chão e sem atravessar nada.</p>` +
      `<div class="sp-title">O que espalhar</div><div class="sp-kinds">` +
      kinds.map(([k, label, ic]) => `<button data-kind="${k}" aria-pressed="${amount.has(k)}">${icon(ic, 16)}${label}</button>`).join("") +
      `</div>` +
      (offer ? `<button class="btn sp-own" data-do="own" data-name="${esc(offer)}">${icon("copy", 14)}Usar também: ${esc(offer)}</button>` : "") +
      (chosen.length
        ? `<div class="sp-title">Quantos</div>` + chosen.map(([k, label]) => range(`n:${k}`, esc(label), 1, 100, 1, amount.get(k)!, String(amount.get(k)))).join("")
        : `<p class="note">Clique em pelo menos um modelo acima.</p>`) +
      `<div class="sp-title">Onde</div><select class="sel" data-where aria-label="Onde espalhar"><option value="">No chão plano</option>${places.map((p) => `<option value="${esc(p.name)}" ${p.name === where ? "selected" : ""}>Em cima de: ${esc(p.name)}</option>`).join("")}</select>` +
      range("side", "Espaço ocupado", 2, Math.max(max, 3), 1, side, side >= max && where ? "tudo" : `${metres(side)} de lado`) +
      range("gap", "Distância entre eles", 0, 5, 0.25, gap, gap ? metres(gap) : "podem encostar") +
      `</div><div class="sp-foot"><button class="btn primary" data-do="go" ${chosen.length && !working ? "" : "disabled"}>${working ? "Espalhando..." : `Espalhar ${total()} ${total() === 1 ? "item" : "itens"}`}</button>` +
      `<button class="btn" data-do="again" ${last && chosen.length && !working ? "" : "disabled"} title="Troca o último resultado por outro, com o que está escolhido aqui">Tentar outra combinação</button></div>`;
  }

  async function go(again: boolean) {
    if (working || !amount.size) return;
    working = true;
    render();
    try {
      seed++;
      const at = where ? new THREE.Box3().setFromObject(h.content.getObjectByName(where)!).getCenter(new THREE.Vector3()) : new THREE.Vector3();
      const round = (n: number) => Math.round(n * 1000) / 1000;
      const res = await h.run("scatter", {
        items: [...amount].map(([what, count]) => ({ what, count })),
        ...(where ? { target: where } : {}),
        center: [round(at.x), round(at.z)],
        size: [side, side],
        spacing: gap,
        seed,
        ...(again && last ? { replace: last } : {}),
      });
      const name = h.created(res);
      if (!name) return;
      last = name;
      h.select(name);
      if (!again) h.look(name);
      h.toast(res!.content[0].text!.split("\n")[0].replace(/^"[^"]+" criado com/, "Pronto:"));
    } finally {
      working = false;
      render();
    }
  }

  function open() {
    const wide = surfaces()[0];
    if (wide && !where) [where, side] = [wide.name, 0];
    panel.hidden = false;
    render();
  }
  function close() {
    panel.hidden = true;
  }

  panel.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!b) return;
    const kind = b.dataset.kind;
    if (kind) {
      amount.has(kind) ? amount.delete(kind) : amount.set(kind, 10);
      return render();
    }
    if (b.dataset.do === "close") close();
    if (b.dataset.do === "go") void go(false);
    if (b.dataset.do === "again") void go(true);
    if (b.dataset.do === "own") {
      if (own) amount.delete(own);
      own = b.dataset.name!;
      amount.set(own, 10);
      render();
    }
  });
  panel.addEventListener("input", (e) => {
    const el = e.target as HTMLInputElement;
    const id = el.dataset.range;
    if (!id) return;
    const v = Number(el.value);
    if (id === "side") side = v;
    else if (id === "gap") gap = v;
    else amount.set(id.slice(2), v);
    // Só o número muda enquanto arrasta: refazer o painel soltaria o controle da mão.
    el.parentElement!.querySelector("output")!.textContent = id === "side" ? (v >= limit() && where ? "tudo" : `${metres(v)} de lado`) : id === "gap" ? (v ? metres(v) : "podem encostar") : String(v);
    panel.querySelector('[data-do="go"]')!.textContent = `Espalhar ${total()} ${total() === 1 ? "item" : "itens"}`;
  });
  panel.addEventListener("change", (e) => {
    const el = e.target as HTMLSelectElement;
    if (!el.matches("[data-where]")) return;
    [where, side] = [el.value, 0];
    render();
  });

  return { open, close, render, get isOpen() { return !panel.hidden; } };
}
