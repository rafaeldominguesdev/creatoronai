// Roda dentro da janela: modelagem fina com o mouse e o teclado (faca, ligar, deslizar, curvas, texto e escultura).
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s) => document.querySelector(s);
  const key = (k, opts = {}) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...opts }));
  const text = async (tool, args = {}) => (await window.creator.invoke(tool, args)).content[0].text;
  const checks = [];
  const check = (name, ok, detail = "") => checks.push({ name, ok: Boolean(ok), detail });
  const canvas = $("#canvas-host canvas");
  const at = (type, x, y, buttons, opts = {}) => canvas.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: type === "pointermove" ? -1 : 0, buttons, pointerId: 1, pointerType: "mouse", bubbles: true, cancelable: true, ...opts }));
  const click = (x, y, opts) => (at("pointerdown", x, y, 1, opts), at("pointerup", x, y, 0, opts));
  const drag = async ([x0, y0], [x1, y1], steps = 6) => {
    at("pointerdown", x0, y0, 1);
    for (let i = 1; i <= steps; i++) {
      at("pointermove", x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, 1);
      await wait(16);
    }
    at("pointerup", x1, y1, 0);
  };
  canvas.setPointerCapture = canvas.releasePointerCapture = () => {};
  await window.creator.setPrefs?.({ tutorialDone: true });
  await wait(1200);
  $('#tutorial .btn[data-tut="close"]')?.click();
  const row = (name) => document.querySelector(`.row[data-name="${name}"]`);

  // Modo de edição
  const ed = window.__editMode;
  await window.creator.invoke("add_shape", { name: "dado", shape: { type: "box" }, position: [0, 0.5, 0], flat: true });
  await wait(400);
  row("dado").click();
  await wait(1300);
  key("Tab");
  await wait(200);
  const mesh = (args = {}) => text("get_mesh", { name: "dado", limit: 2000, ...args });
  const counts = async () => (await mesh()).match(/(\d+) vértices, (\d+) arestas, (\d+) faces/).slice(1).map(Number);
  const front = Number((await mesh({ direction: [0, 0, 1] })).match(/\nf(\d+) \[/)[1]);
  const [cx, cy] = ed.debug.screenOf("face", front);
  key("k");
  check("K liga a faca e explica o que fazer", !$("#edit-bar").hidden && /Arraste uma linha/.test($("#edit-ask").textContent));
  await drag([cx - 400, cy], [cx + 400, cy + 6]);
  await wait(500);
  const c1 = await counts();
  check("a faca corta só o que aparece", c1[2] === 8, JSON.stringify(c1));
  key("Escape");
  check("Esc larga a faca e continua no modo de edição", $("#edit-bar").hidden && ed.active);
  key("2");
  const seam = ed.debug.state().edges[0];
  check("o corte fica escolhido como aresta", seam, JSON.stringify(ed.debug.state()));
  key("g");
  check("G com a seta de mover já ligada vira deslizar", /deslizar/.test($("#edit-ask").textContent) && !$("#edit-bar").hidden);
  const before = await mesh();
  await drag([cx, cy], [cx, cy + 40]);
  await wait(500);
  check("arrastar desliza a aresta", (await mesh()) !== before && $("#edit-bar").hidden && (await counts())[2] === c1[2]);
  check("a atividade registra a edição", /Você editou a malha de/.test($("#activity").textContent));
  key("x", { ctrlKey: true });
  await wait(500);
  check("⌃X dissolve", (await counts())[2] < c1[2], JSON.stringify(await counts()));
  await window.creator.invoke("undo", {});
  await window.creator.invoke("undo", {});
  await window.creator.invoke("undo", {});
  await wait(500);
  check("três desfazer voltam pra caixa", (await counts()).join() === "8,12,6", (await counts()).join());

  await window.creator.invoke("subdivide", { name: "dado", levels: 1, smooth: false });
  await window.creator.invoke("subdivide", { name: "dado", levels: 1, smooth: false });
  await wait(500);
  key("1");
  const verts = [...(await mesh()).matchAll(/^v(\d+) \(([^)]*)\)/gm)].map((m) => [Number(m[1]), m[2].split(", ").map(Number)]);
  const find = (x, y, z) => verts.find(([, p]) => Math.hypot(p[0] - x, p[1] - y, p[2] - z) < 1e-3)[0];
  click(...ed.debug.screenOf("vert", find(0, 0.5, 0)));
  await wait(50);
  key("+", { ctrlKey: true });
  const grown = ed.debug.state().verts.length;
  check("⌃+ aumenta a escolha", grown > 4, String(grown));
  key("-", { ctrlKey: true });
  check("⌃− diminui", ed.debug.state().verts.length < grown);
  click(...ed.debug.screenOf("vert", find(0, 0.5, 0)));
  key("o");
  await wait(100);
  check("O liga o puxar macio e marca no painel", $("#e-soft")?.checked);
  $("#e-soft-r").value = $("#e-soft-r").closest("label").textContent.includes("cm") ? "45" : "0.45";
  $("#e-soft-r").dispatchEvent(new Event("change"));
  // O mesmo caminho das setas: começo, pedaço do arrasto e fim.
  ed.dragStart();
  ed.debug.pivot.position.y += 0.3;
  ed.dragMove();
  await ed.dragEnd();
  await wait(500);
  check("uma ponta só escolhida", ed.debug.state().verts.length === 1, JSON.stringify(ed.debug.state()));
  const top = [...(await mesh()).matchAll(/^v\d+ \(([^)]*)\)/gm)].map((m) => m[1].split(", ").map(Number)).filter((p) => p[1] > 0.5);
  check("puxar macio leva a vizinhança", top.length > 4 && top.length < 20 && Math.abs(Math.max(...top.map((p) => p[1])) - 0.8) < 0.002, JSON.stringify(top.slice(0, 5)));
  key("o");
  key("Tab");
  await wait(100);
  if (window.__stopAt === "edit") return checks;

  return checks;
})();
