// Roteiro que roda dentro da janela: põe a cena em cada situação e avisa o medidor (gasto.ts) quando começa e quando acaba.
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const T = 2500;
  const say = (kind, name, extra = {}) => console.warn(`GASTO ${JSON.stringify({ kind, name, hidden: document.hidden, frames: window.__idle.frames, loops: window.__idle.loops, ...extra })}`);
  const { renderer, composer } = window.__view;
  const canvas = renderer.domElement;
  // Versões antigas do app não têm draw: monta o quadro como elas montavam.
  const paint = () => {
    if (window.__view.draw) return window.__view.draw();
    window.__view.world.updateMatrixWorld();
    renderer.clear();
    composer.render();
  };
  Element.prototype.setPointerCapture = Element.prototype.releasePointerCapture = () => {};
  // O pedido chega antes da cena estar montada: espera ela aparecer.
  for (let i = 0; i < 200 && !document.hidden && EMPTY !== !window.__content.children.length; i++) await wait(50);
  await wait(3500);
  const during = async (name, ms, body) => {
    say("inicio", name);
    const extra = (await Promise.all([body?.(), wait(ms)]))[0];
    say("fim", name, extra);
    await wait(1200);
  };
  // Move o mouse como a mão faria e anota o intervalo entre quadros.
  const box = canvas.getBoundingClientRect();
  const at = (type, x, y, buttons) => canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, pointerType: "mouse", clientX: box.left + x, clientY: box.top + y, button: type === "pointermove" ? -1 : 0, buttons }));
  const drag = async (ms, buttons) => {
    const gaps = [];
    const [x, y] = [box.width * 0.3, box.height * 0.45];
    if (buttons) at("pointerdown", x, y, 1);
    const end = performance.now() + ms;
    for (let last = await new Promise(requestAnimationFrame), i = 0; performance.now() < end; i++) {
      at("pointermove", x + Math.sin(i / 40) * 250, y + Math.sin(i / 70) * 40, buttons);
      const t = await new Promise(requestAnimationFrame);
      gaps.push(t - last);
      last = t;
    }
    if (buttons) at("pointerup", x, y, 0);
    gaps.sort((a, b) => a - b);
    return { fps: Math.round((gaps.length / ms) * 1000), pior: Math.round(gaps[Math.floor(gaps.length * 0.99)]) };
  };
  // Tempo de um quadro inteiro, esperando a placa de vídeo terminar.
  const cost = () => {
    const gl = renderer.getContext();
    const px = new Uint8Array(4);
    const times = [];
    for (let i = 0; i < 12; i++) {
      const t = performance.now();
      paint();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    return Math.round(times[6] * 10) / 10;
  };
  await during("parado", T);
  if (EMPTY) return [];
  // Escondida de verdade não tem quadro nenhum: mouse e câmera não fazem sentido.
  if (!document.hidden) {
    await during("mouse passando", T, () => drag(T, 0));
    await during("girando a câmera", T, () => drag(T, 1));
  }
  document.getElementById("tl-play")?.click();
  await during("tocando animação", T);
  document.getElementById("tl-play")?.click();
  await wait(500);
  await during("animação pausada", T);
  await during("IA modelando", T);
  if (document.hidden) return [];
  const ms = cost();
  renderer.info.autoReset = false;
  renderer.info.reset();
  paint();
  say("custo", "quadro", { ms, draws: renderer.info.render.calls, tris: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures });
  // Deixa o medidor ler a memória antes de fechar.
  await wait(3000);
  return [];
})();
