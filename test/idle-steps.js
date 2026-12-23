// Junto com cada roteiro de janela, um vigia: sempre que o laço para, o que está na tela tem que ser igual a um desenho novo.
// Diferente quer dizer que alguma coisa mudou a cena e esqueceu de avisar.
window.__stale = [];
window.__rests = 0;
{
  const { renderer, composer, draw } = window.__view;
  const idle = window.__idle;
  idle.strict();
  const read = () => {
    const t = composer.readBuffer;
    const px = new Uint16Array(t.width * t.height * 4);
    renderer.readRenderTargetPixels(t, 0, 0, t.width, t.height, px);
    return px;
  };
  let seen = -1;
  let checked = -1;
  let last = "";
  for (const type of ["click", "keydown", "pointerup", "change", "input"]) addEventListener(type, (e) => (last = `${type} ${e.key ?? e.target?.id ?? ""} ${e.target?.dataset ? JSON.stringify(e.target.dataset) : ""}`), true);
  window.creator.onActivity((a) => (last = a.summary));
  setInterval(() => {
    const now = idle.loops;
    if (now !== seen) return void (seen = now);
    if (now === checked || !idle.resting) return;
    checked = now;
    window.__rests++;
    const cam = [...window.__view.camera.matrixWorld.elements, ...window.__view.camera.projectionMatrix.elements];
    const slip = Math.max(...cam.map((v, i) => Math.abs(v - idle.seen[i])));
    const a = read();
    renderer.shadowMap.needsUpdate = true;
    draw();
    const b = read();
    let off = 0;
    // A câmera ainda escorrega centésimos de ponto quando o laço para: uns poucos na beirada das peças podem mudar.
    // Números de meia precisão: diferença de arredondamento não conta.
    if (a.length === b.length) for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 24) off++;
    if (a.length !== b.length || off > (slip > 1e-9 ? 3000 : 40)) window.__stale.push(`${off} pontos (câmera ${slip.toExponential(1)}) depois de: ${last} | ${document.querySelector("#sel-hint")?.textContent} | ${document.querySelector("#vp-sel")?.textContent}`);
  }, 45);
}
