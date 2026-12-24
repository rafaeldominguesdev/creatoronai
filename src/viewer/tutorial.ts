import { keys } from "./keys.js";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

// Tutorial de 1 minuto: cada passo pede uma ação de verdade e só avança quando a pessoa faz.
interface Step {
  title: string;
  text: string;
  // Botão que a pessoa precisa achar agora.
  target: () => string | null;
  // Ferramentas do app que completam o passo.
  done: string[];
  enter?: () => void;
}
interface Ctx {
  orbit: OrbitControls;
  painting: () => boolean;
  pick: () => void;
  empty: () => boolean;
}

export function createTutorial(ctx: Ctx) {
  const card = document.getElementById("tutorial")!;
  const spot = document.getElementById("tutorial-spot")!;
  const libraryOpen = () => document.querySelector('[data-tab="library"]')!.getAttribute("aria-selected") === "true";
  let at = -1;
  let angle: [number, number] = [0, 0];
  let turned = false;

  const steps: Step[] = [
    { title: "Coloque um baú na cena", text: "Abra a Biblioteca, aqui do lado, e clique em Baú.", target: () => (libraryOpen() ? '[data-prefab="chest"]' : '[data-tab="library"]'), done: ["add_prefab", "add_shape"] },
    {
      title: "Olhe em volta dele",
      text: "Segure o botão do mouse num lugar vazio e arraste. A rolagem chega perto.",
      target: () => null,
      done: [],
      enter: () => {
        angle = [ctx.orbit.getAzimuthalAngle(), ctx.orbit.getPolarAngle()];
        turned = false;
      },
    },
    { title: "Mude ele de lugar", text: "Puxe uma das setas coloridas que saem do baú.", target: () => '#sel-bar [data-tool="translate"]', done: ["update_object", "transform_objects"], enter: ctx.pick },
    { title: "Pinte alguma coisa", text: "Clique em Pintar, escolha uma cor e arraste em cima do baú.", target: () => (ctx.painting() ? "#paint-bar .paint-colors" : "#sel-paint"), done: ["paint_strokes"], enter: ctx.pick },
    { title: "Errou? Dá pra voltar", text: keys("Clique na seta de desfazer, ou aperte ⌘Z. Vale pra tudo."), target: () => "#btn-undo", done: ["undo"] },
    { title: "Pronto, é isso", text: "Pra guardar, use Arquivo > Salvar. Pra levar pro jogo, clique em Exportar e escolha GLB. E o Claude Code faz tudo isto se você pedir.", target: () => "#btn-export", done: [] },
  ];

  card.addEventListener("click", (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>("[data-tut]")?.dataset.tut;
    if (act === "next") next();
    if (act === "close") close();
  });
  // Só conta como giro o que a pessoa fez com o mouse, não a câmera se ajeitando sozinha.
  ctx.orbit.addEventListener("start", () => {
    if (at === 1) angle = [ctx.orbit.getAzimuthalAngle(), ctx.orbit.getPolarAngle()];
    turned = at === 1;
  });
  ctx.orbit.addEventListener("end", () => {
    if (at !== 1 || !turned) return;
    if (Math.abs(ctx.orbit.getAzimuthalAngle() - angle[0]) + Math.abs(ctx.orbit.getPolarAngle() - angle[1]) > 0.15) next();
  });

  function show() {
    const s = steps[at];
    card.hidden = !s;
    spot.hidden = true;
    if (!s) return;
    const last = at === steps.length - 1;
    card.innerHTML =
      `<div class="tut-top"><span>Passo ${at + 1} de ${steps.length}</span>${last ? "" : `<button data-tut="close">Fechar tutorial</button>`}</div>` +
      `<b>${s.title}</b><p>${s.text}</p>` +
      (last ? `<button class="btn primary" data-tut="close">Começar a criar</button>` : `<button class="tut-skip" data-tut="next">Pular este passo</button>`);
    s.enter?.();
  }
  function next() {
    at++;
    if (at >= steps.length) return close();
    show();
  }
  function start() {
    at = 0;
    show();
  }
  function close() {
    at = -1;
    show();
    void window.creator.setPrefs({ tutorialDone: true });
  }

  return {
    start,
    close,
    get active() {
      return at >= 0;
    },
    // Ação que a pessoa acabou de fazer na janela.
    did(tool: string) {
      if (steps[at]?.done.includes(tool)) setTimeout(next, 450);
    },
    // A cada quadro: a moldura acompanha o botão do passo.
    update() {
      if (at < 0) return;
      const q = steps[at]?.target();
      const el = q ? document.querySelector<HTMLElement>(q) : null;
      const r = el?.getBoundingClientRect();
      spot.hidden = !r || !r.width;
      if (!r || !r.width) return;
      spot.style.transform = `translate(${r.left - 4}px, ${r.top - 4}px)`;
      spot.style.width = `${r.width + 8}px`;
      spot.style.height = `${r.height + 8}px`;
    },
    async firstTime() {
      const p = (await window.creator.getPrefs()) as Record<string, unknown>;
      if (!p.tutorialDone && ctx.empty() && at < 0) start();
    },
  };
}
