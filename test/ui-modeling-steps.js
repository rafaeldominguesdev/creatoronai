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

  // Curva: arrastar um ponto, pôr e tirar pontos, grossura num ponto, e a fila que acompanha.
  await window.creator.invoke("clear_scene", {});
  await wait(300);
  $("#btn-add").click();
  [...document.querySelectorAll("#add-menu button")].find((b) => /Curva/.test(b.textContent)).click();
  await wait(1500);
  const dots = () => [...document.querySelectorAll(".curve-dot")];
  check("a curva nova mostra os pontos dela", dots().length === 4, String(dots().length));
  const spot = (d) => { const r = d.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  const pull = async (d, dx, dy) => {
    const [x, y] = spot(d);
    const fire = (el, type, px, py, buttons) => el.dispatchEvent(new PointerEvent(type, { clientX: px, clientY: py, button: 0, buttons, pointerId: 1, bubbles: true, cancelable: true }));
    fire(d, "pointerdown", x, y, 1);
    for (let i = 1; i <= 6 && (dx || dy); i++) {
      fire(window, "pointermove", x + (dx * i) / 6, y + (dy * i) / 6, 1);
      await wait(16);
    }
    fire(window, "pointerup", x + dx, y + dy, 0);
    await wait(400);
  };
  const info = async () => await text("describe_scene", { target: "curva" });
  const curve0 = await info();
  await pull(dots()[1], 0, -80);
  const curve1 = await info();
  check("arrastar um ponto muda a curva", curve1 !== curve0 && /4 pontos/.test(curve1), curve1);
  check("o ponto fica escolhido e aparece no painel", document.querySelectorAll(".curve-dot.on").length === 1);
  $('[data-ptabbtn="mesh"]').click();
  $("#cv-thick").value = "250";
  $("#cv-thick").dispatchEvent(new Event("change"));
  await wait(400);
  $("#cv-add").click();
  await wait(500);
  check("Pôr ponto", /5 pontos/.test(await info()) && dots().length === 5, await info());
  key("x");
  await wait(400);
  check("X tira o ponto, não a peça", /4 pontos/.test(await info()), await info());
  $("#cv-mode").value = "bezier";
  $("#cv-mode").dispatchEvent(new Event("change"));
  await wait(400);
  check("Com alças mostra as alças", /10 pontos \(bezier/.test(await info()) && document.querySelectorAll(".curve-dot.arm").length === 6, await info());
  await pull(dots()[1], 40, -40);
  check("arrastar uma alça muda a curva", /10 pontos/.test(await info()) && !document.querySelector("#toast.err:not([hidden])"));
  key("Escape");
  await window.creator.invoke("add_shape", { name: "elo", shape: { type: "box", width: 0.08, height: 0.2, depth: 0.03 }, color: "#c9a05a" });
  await wait(300);
  row("curva").click();
  await wait(200);
  check("o painel oferece o objeto pra repetir", $("#cv-what") && /elo/.test($("#cv-what").textContent));
  $("#cv-gap").value = $("#cv-gap").closest("label").textContent.includes("cm") ? "20" : "0.2";
  $("#cv-repeat").click();
  await wait(600);
  const rowInfo = async () => (await text("describe_scene", { target: "elo_em_fila" })).split("\n");
  const made = (await rowInfo()).length - 1;
  check("Repetir faz a fila e seleciona ela", made > 6 && $("#p-name").value === "elo_em_fila" && $("#row-spacing"), String(made));
  row("curva").click();
  await wait(200);
  const place0 = (await rowInfo()).join();
  await pull(dots().at(-1), 60, -60);
  check("a fila acompanha a curva arrastada", (await rowInfo()).join() !== place0);

  // Texto: criar pelo menu, escrever no painel, trocar a letra.
  await window.creator.invoke("clear_scene", {});
  await wait(300);
  $("#btn-add").click();
  [...document.querySelectorAll("#add-menu button")].find((b) => /^Texto/.test(b.textContent)).click();
  await wait(500);
  $('[data-ptabbtn="mesh"]').click();
  $("#tx-text").value = "Pão de açúcar";
  $("#tx-text").dispatchEvent(new Event("change"));
  await wait(400);
  check("escrever no painel muda o texto 3D", /escrito "Pão de açúcar"/.test(await text("describe_scene")), await text("describe_scene"));
  $("#tx-weight").value = "regular";
  $("#tx-weight").dispatchEvent(new Event("change"));
  await wait(400);
  $("#tx-text").value = "oi \u{1F600}";
  $("#tx-text").dispatchEvent(new Event("change"));
  await wait(400);
  check("sinal sem desenho avisa e o texto volta", $("#tx-text").value === "Pão de açúcar" && /Sem desenho/.test($("#toast").textContent), $("#tx-text").value);

  return checks;
})();
