import * as THREE from "three";
import { icon } from "./icons.js";

// Furar, juntar e recortar com dois cliques: escolhe a peça, clica no botão e clica na outra.
type Op = "subtract" | "union" | "intersect";
type Run = (tool: string, args: Record<string, unknown>) => Promise<{ content: { text?: string }[] } | null>;

const texts: Record<Op, { button: string; ask: string; done: (base: string, other: string) => string }> = {
  subtract: { button: "Furar com outra peça…", ask: "Agora clique na peça que vai fazer o buraco", done: (a, b) => `${a} foi furada com ${b}` },
  union: { button: "Juntar com outra peça…", ask: "Agora clique na peça que vai se juntar", done: (a, b) => `${a} e ${b} viraram uma peça só` },
  intersect: { button: "Ficar só com a parte em comum…", ask: "Agora clique na outra peça: sobra só onde as duas se cruzam", done: (a) => `${a} ficou só com a parte em comum` },
};
const icons: Record<Op, string> = { subtract: "cut", union: "join", intersect: "common" };

export function createCut(ctx: { run: Run; toast: (text: string, err?: boolean) => void; obj: (name: string) => THREE.Object3D | null; select: (name: string) => void; changed: () => void }) {
  let op: Op | null = null;
  let base = "";
  let keep = false;
  let busy = false;
  const bar = document.getElementById("cut-bar")!;

  function show() {
    bar.hidden = !op;
    if (op) document.getElementById("cut-text")!.textContent = texts[op].ask;
    ctx.changed();
  }
  function cancel() {
    if (!op) return;
    op = null;
    show();
  }
  function start(next: Op, name: string | null) {
    const o = name ? ctx.obj(name) : null;
    if (!(o instanceof THREE.Mesh)) return ctx.toast("Primeiro clique na peça que vai mudar. Se for um grupo, abra ele na lista e escolha uma peça.");
    op = next;
    base = o.name;
    show();
  }

  // Clique na área 3D ou na lista enquanto espera a outra peça. Devolve true se o clique era daqui.
  function pick(name: string | null): boolean {
    if (!op) return false;
    if (busy) return true;
    if (!name) {
      ctx.toast(`${texts[op].ask}. Esc cancela.`);
      return true;
    }
    if (name === base) {
      ctx.toast("Essa é a peça que vai mudar. Clique na outra.");
      return true;
    }
    void apply(op, name);
    return true;
  }
  async function apply(now: Op, other: string) {
    busy = true;
    const res = await ctx.run("combine", { name: base, with: other, op: now, keep });
    busy = false;
    // Com erro (não encosta, peça aberta) o aviso explica e a pessoa pode clicar em outra.
    if (!res) return;
    op = null;
    show();
    ctx.select(base);
    ctx.toast(`${texts[now].done(base, other)}. ⌘Z desfaz.`);
  }

  document.getElementById("cut-cancel")!.addEventListener("click", cancel);

  const ops = Object.keys(texts) as Op[];
  return {
    get active() {
      return op !== null;
    },
    pick,
    start,
    cancel,
    // A peça sumiu (desfazer, IA apagou): não há mais o que esperar.
    sceneChanged() {
      if (op && !busy && !ctx.obj(base)) cancel();
    },
    html(): string {
      return (
        `<div data-ptab="object"><div class="sec"><div class="sec-title">Furar e juntar</div>` +
        ops.map((o) => `<button class="btn wide-btn" data-cut="${o}">${icon(icons[o], 14)}${texts[o].button}</button>`).join("") +
        `<label class="check"><input type="checkbox" id="cut-keep" ${keep ? "checked" : ""}> Deixar a outra peça na cena</label>` +
        `<p class="note">Ponha uma peça atravessando a outra. Pra abrir uma janela, use uma caixa do tamanho dela.</p></div></div>`
      );
    },
    wire(name: string) {
      document.querySelectorAll<HTMLElement>("[data-cut]").forEach((b) => b.addEventListener("click", () => start(b.dataset.cut as Op, name)));
      const box = document.getElementById("cut-keep") as HTMLInputElement;
      box.addEventListener("change", () => (keep = box.checked));
    },
    menu: (selected: () => string | null) =>
      ops.map((o) => ({ label: texts[o].button, icon: icons[o], run: () => start(o, selected()), enabled: () => Boolean(selected()) && ctx.obj(selected()!) instanceof THREE.Mesh })),
  };
}
