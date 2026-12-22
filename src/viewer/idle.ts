import type * as THREE from "three";

// Desenha só quando algo muda: parada, a janela gasta quase nada, por mais pesada que seja a cena.
// Quem não avisa que mudou ainda aparece: de tempos em tempos sai um quadro de qualquer jeito.
const SLOW = 400;
const AWAKE = 700;

export function createIdle(renderer: THREE.WebGLRenderer, camera: THREE.Camera, dom: HTMLElement) {
  let until = 0;
  let last = 0;
  let frames = 0;
  let shadows = true;
  const seen = new Float64Array(32);
  const wake = (ms = AWAKE) => (until = Math.max(until, performance.now() + ms));
  for (const type of ["pointerdown", "pointerup", "pointermove", "wheel", "keydown", "keyup", "input", "change", "click", "drop"]) addEventListener(type, () => wake(), { capture: true, passive: true });
  addEventListener("focus", () => wake());
  new ResizeObserver(() => wake()).observe(dom);
  // A sombra só depende das peças: girar a câmera não precisa refazer.
  renderer.shadowMap.autoUpdate = false;

  function moved(): boolean {
    let any = false;
    const now = [camera.matrixWorld.elements, (camera as THREE.PerspectiveCamera).projectionMatrix.elements];
    camera.updateMatrixWorld();
    for (let i = 0; i < 32; i++) {
      const v = now[i >> 4][i & 15];
      if (seen[i] !== v) [seen[i], any] = [v, true];
    }
    return any;
  }

  return {
    wake,
    // As peças mudaram de lugar ou de forma: a sombra também.
    changed() {
      shadows = true;
      wake();
    },
    // Diz se este quadro precisa ser desenhado. busy = algo se mexe sozinho (animação, setas na mão).
    needed(busy: boolean): boolean {
      const now = performance.now();
      const slow = now - last > SLOW;
      if (!moved() && !busy && now > until && !slow) return false;
      if (shadows || busy || slow) renderer.shadowMap.needsUpdate = true;
      shadows = false;
      last = now;
      frames++;
      return true;
    },
    get frames() {
      return frames;
    },
  };
}
