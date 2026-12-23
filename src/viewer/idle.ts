import type * as THREE from "three";

// Desenha só quando algo muda, e o laço para de verdade: parada, a janela não acorda nem o processador nem a placa de vídeo.
// Volta a andar com o mouse, o teclado, a cena nova ou quem chamar wake() e changed().
const AWAKE = 700;
const DRAG = 120;
const SETTLE = 1500;

// Pra quem termina um trabalho demorado longe daqui (imagem que acabou de abrir): a tela precisa sair de novo.
export const redraw = () => dispatchEvent(new Event("redraw"));

export function createIdle(renderer: THREE.WebGLRenderer, camera: THREE.Camera, dom: HTMLElement) {
  let drawUntil = 0;
  let loopUntil = 0;
  let frames = 0;
  let loops = 0;
  let shadows = true;
  let raf = 0;
  let last = 0;
  let step: ((dt: number) => boolean) | null = null;
  let hovering: () => boolean = () => false;
  let settle = 0;
  let frugal = false;
  let owed = false;
  let turned = false;
  let drawn = 0;
  const seen = new Float64Array(32);

  function tick(at: number) {
    raf = 0;
    loops++;
    // Depois de uma parada, o tempo parado não conta: a animação e a câmera continuam de onde estavam.
    const dt = last ? Math.min((at - last) / 1000, 0.1) : 1 / 60;
    last = at;
    const alive = step!(dt);
    if (alive || performance.now() < loopUntil) schedule();
    else last = 0;
  }
  function schedule() {
    if (!raf && step) raf = requestAnimationFrame(tick);
  }
  // Mantém o laço andando, sem obrigar a desenhar.
  function keep(ms: number) {
    loopUntil = Math.max(loopUntil, performance.now() + ms);
    schedule();
  }
  function wake(ms = AWAKE) {
    drawUntil = Math.max(drawUntil, performance.now() + ms);
    keep(ms);
  }
  // As peças mudaram de lugar ou de forma: a sombra também.
  function changed() {
    shadows = true;
    wake();
    // Um último quadro depois que tudo assentou, pro que chegou atrasado.
    clearTimeout(settle);
    settle = window.setTimeout(() => {
      shadows = true;
      wake(1);
    }, SETTLE);
  }

  for (const type of ["pointerdown", "pointerup", "keydown", "keyup", "input", "change", "click", "drop", "redraw"]) addEventListener(type, changed, { capture: true, passive: true });
  addEventListener("wheel", () => keep(AWAKE), { capture: true, passive: true });
  addEventListener("scroll", () => keep(DRAG), { capture: true, passive: true });
  addEventListener(
    "pointermove",
    (e) => {
      const onScene = dom.contains(e.target as Node);
      // Arrastando um campo do painel ou com uma ferramenta na mão, a peça muda junto. Só girar a câmera não mexe na sombra.
      if (e.buttons && (!onScene || hovering())) shadows = true;
      if (e.buttons || (onScene && hovering())) wake(DRAG);
      else if (onScene) keep(DRAG);
    },
    { capture: true, passive: true },
  );
  addEventListener("focus", () => wake());
  document.addEventListener("visibilitychange", () => document.hidden || changed());
  new ResizeObserver(() => wake()).observe(dom);
  // A sombra só depende das peças: girar a câmera não precisa refazer.
  renderer.shadowMap.autoUpdate = false;

  function moved(): boolean {
    let any = false;
    camera.updateMatrixWorld();
    const now = [camera.matrixWorld.elements, (camera as THREE.PerspectiveCamera).projectionMatrix.elements];
    // O amortecimento da câmera leva segundos pra chegar no zero exato: abaixo de centésimos de pixel, já parou.
    const near = (camera as THREE.PerspectiveCamera).near;
    for (let i = 0; i < 32 && !any; i++) any = Math.abs(seen[i] - now[i >> 4][i & 15]) > (i > 11 && i < 15 ? near * 0.005 : 5e-6);
    if (any) for (let i = 0; i < 32; i++) seen[i] = now[i >> 4][i & 15];
    return any;
  }

  return {
    wake,
    changed,
    keep,
    // O passo de cada quadro devolve true enquanto algo se mexe sozinho. hover diz se o mouse solto muda o desenho.
    start(fn: (dt: number) => boolean, hover: () => boolean) {
      step = fn;
      hovering = hover;
      changed();
    },
    // Diz se este quadro precisa ser desenhado. busy = as peças se mexem (animação, setas na mão).
    needed(busy: boolean): boolean {
      const now = performance.now();
      // No modo Economia saem 30 quadros por segundo. O que ficou devendo sai no próximo.
      if (frugal && now - drawn < 30) {
        owed ||= busy || now <= drawUntil;
        keep(DRAG);
        return false;
      }
      turned = moved();
      if (turned) keep(DRAG);
      if (!turned && !busy && !shadows && !owed && now > drawUntil) return false;
      if (shadows || busy) renderer.shadowMap.needsUpdate = true;
      shadows = owed = false;
      drawn = now;
      frames++;
      return true;
    },
    set frugal(yes: boolean) {
      frugal = yes;
    },
    // A câmera andou no último quadro.
    get turned() {
      return turned;
    },
    get frames() {
      return frames;
    },
    get loops() {
      return loops;
    },
  };
}
