// Mede quadros por segundo e o pior quadro, parado e enquanto peças são criadas.
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const measure = async (ms, during) => {
    const times = [];
    let last = performance.now();
    let on = true;
    const tick = (t) => { times.push(t - last); last = t; if (on) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    await Promise.all([wait(ms), during ? during() : null]);
    on = false;
    const fps = times.length / (ms / 1000);
    const worst = Math.max(...times.slice(2));
    const slow = times.filter((d) => d > 25).length;
    return { fps: Math.round(fps), worstMs: Math.round(worst), quadrosLentos: slow };
  };
  for (let i = 0; i < 25; i++) {
    await window.creator.invoke("add_shape", { shape: { type: i % 2 ? "sphere" : "box", radius: 0.2, width: 0.3, height: 0.3, depth: 0.3 }, position: [(i % 5) * 0.5, 0.2, Math.floor(i / 5) * 0.5], flat: true });
  }
  await wait(500);
  const parado = await measure(2000);
  const construindo = await measure(3000, async () => {
    for (let i = 0; i < 10; i++) {
      await window.creator.invoke("add_shape", { shape: { type: "cylinder" }, position: [i * 0.3, 1.2, -1], flat: true });
      await wait(250);
    }
  });
  return [{ name: `parado ${JSON.stringify(parado)}`, ok: true }, { name: `construindo ${JSON.stringify(construindo)}`, ok: true }];
})();
