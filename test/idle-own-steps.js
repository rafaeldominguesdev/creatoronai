// O laço para e acorda, peças iguais saem num desenho só, a memória volta e a resolução cai só quando precisa.
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const checks = [];
  const check = (name, ok, detail = "") => checks.push({ name, ok: Boolean(ok), detail: String(detail) });
  const run = (tool, args = {}) => window.creator.invoke(tool, args);
  const { renderer, composer, content, draw, camera, orbit } = window.__view;
  const idle = window.__idle;
  const read = () => {
    const t = composer.readBuffer;
    const px = new Uint16Array(t.width * t.height * 4);
    renderer.readRenderTargetPixels(t, 0, 0, t.width, t.height, px);
    return px;
  };
  // O tutorial abre sozinho na cena vazia; aberto, ele olha os botões quatro vezes por segundo.
  await wait(1500);
  document.querySelector('#tutorial [data-tut="close"]')?.click();
  await run("set_ambient", { night: false });
  await run("add_shape", { name: "um", shape: { type: "box" }, position: [0, 0.5, 0] });
  await wait(4500);
  const [loops, frames] = [idle.loops, idle.frames];
  await wait(1500);
  check("parada, o laço não dá nenhuma volta", idle.loops === loops && idle.frames === frames, `${idle.loops - loops} voltas`);
  const canvas = renderer.domElement;
  const r = canvas.getBoundingClientRect();
  for (let i = 0; i < 10; i++) {
    canvas.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: r.left + 20 + i, clientY: r.top + 200, pointerId: 1, pointerType: "mouse" }));
    await wait(16);
  }
  check("mouse passando no vazio acorda o laço sem redesenhar", idle.loops > loops && idle.frames === frames, `${idle.frames - frames} quadros`);
  orbit.target.y += 0.1;
  await run("get_project");
  canvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 40 }));
  await wait(300);
  check("mexer na câmera desenha", idle.frames > frames);

  // Memória de vídeo: muda e desfaz muitas vezes e volta ao que era.
  await run("add_shape", { name: "vaivem", shape: { type: "sphere", segments: 32 }, position: [2, 0.5, 0] });
  await wait(1200);
  const start = { ...renderer.info.memory };
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < 40; i++) {
      await run("update_shape", { name: "vaivem", shape: { type: "sphere", radius: 0.3 + i / 100, segments: 32 } });
      if (i % 5 === 0) await run("set_texture", { name: "vaivem", kind: "wood", color: `#${(0x201000 + i * 999 + k * 77).toString(16).padStart(6, "0")}` });
    }
    for (let i = 0; i < 48; i++) await run("undo");
    await wait(900);
  }
  const end = renderer.info.memory;
  check("a memória de vídeo volta depois de centenas de mudanças", end.geometries <= start.geometries + 6 && end.textures <= start.textures + 6, `malhas ${start.geometries} e ${end.geometries}, imagens ${start.textures} e ${end.textures}`);

  // Peças iguais.
  await run("new_project");
  await run("scatter", { name: "mata", center: [0, 0], size: [24, 24], seed: 3, items: [{ what: "tree", count: 60 }, { what: "rock", count: 60 }] });
  await wait(4500);
  const count = () => {
    renderer.info.autoReset = false;
    renderer.info.reset();
    draw();
    renderer.info.autoReset = true;
    return renderer.info.render.calls;
  };
  let meshes = 0;
  content.traverse((o) => (meshes += o.isMesh ? 1 : 0));
  const calls = count();
  check("peças iguais saem num desenho só", window.__view.lots() > 0 && calls < meshes / 2, `${meshes} peças, ${calls} desenhos`);
  const together = read();
  const lots = window.__view.lots;
  window.__view.apart(true);
  draw();
  const apart = read();
  window.__view.apart(false);
  let off = 0;
  for (let i = 0; i < apart.length; i += 4) if ([0, 1, 2].some((c) => Math.abs(together[i + c] - apart[i + c]) > 200)) off++;
  check("a imagem é a mesma com e sem os lotes", off < (apart.length / 4) * 0.001, `${off} pontos de ${apart.length / 4}`);
  check("as peças de verdade continuam visíveis pro clique", lots() > 0 && content.getObjectByProperty("isMesh", true).layers.mask === 1);
  // Uma peça do lote é escolhida e muda de cor: só ela muda.
  let piece = null;
  content.traverse((o) => o.isMesh && (piece ??= o));
  const before = calls;
  document.querySelector(`#outliner [data-name="${piece.name}"]`).click();
  await wait(300);
  check("a escolhida sai do lote e as outras ficam", count() > before && window.__view.lots() > 0, `${before} e ${count()} desenhos`);
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

  // Resolução: finge quadros lentos.
  const pace = window.__pace;
  // Esquece o que os quadros de verdade deste computador ensinaram.
  await wait(1000);
  pace.enable(false);
  pace.enable(true);
  pace.reset();
  const full = composer.readBuffer.width;
  let t = 1e7;
  const turn = (n, ms) => {
    for (let i = 0; i < n; i++) pace.moving((t += ms));
  };
  turn(30, 16);
  check("num computador que dá conta a resolução não muda", pace.scale === 1);
  pace.reset();
  turn(10, 40);
  check("girando devagar demais, desenha com menos pontos", pace.scale === 0.75 && composer.readBuffer.width < full, pace.scale);
  turn(9, 28);
  check("e com menos ainda se continuar pesado", pace.scale === 0.5, pace.scale);
  check("parou, volta inteira", pace.rested(t + 1000) && pace.scale === 1 && composer.readBuffer.width === full);
  pace.reset();
  turn(10, 40);
  turn(10, 40);
  check("se baixar não ajuda, fica inteira", pace.scale === 1, pace.scale);
  pace.rested(t + 1000);
  camera.updateMatrixWorld();
  return checks;
})();
