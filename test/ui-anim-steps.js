// Modo Animar e expressões, na janela: arrastar mão, pé e corpo, mexer nos quadros, criar forma.
(async () => {
  const checks = [];
  const $ = (s) => document.querySelector(s);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f, ms = 6000) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(40)) if (f()) return true;
    return false;
  };
  const check = (name, ok, detail = "") => checks.push({ name, ok: Boolean(ok), detail: ok ? "" : String(detail) });
  const text = async (tool, args = {}) => (await window.creator.invoke(tool, args)).content[0].text;
  const point = (el, type, x, y, buttons = 1) => el.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: type === "pointermove" ? -1 : 0, buttons, pointerId: 1, pointerType: "mouse", bubbles: true }));
  const mid = (el) => {
    const r = el.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  };
  Element.prototype.setPointerCapture = () => {};
  const drag = async (el, dx, dy) => {
    const [x, y] = mid(el);
    point(el, "pointerdown", x, y);
    for (let i = 1; i <= 6; i++) point(el, "pointermove", x + (dx * i) / 6, y + (dy * i) / 6);
    point(el, "pointerup", x + dx, y + dy, 0);
    await wait(500);
  };
  const spots = async (name, time) => Object.fromEntries([...(await text("get_rig", { target: "pessoa", animation: name, time })).matchAll(/^- (\w+): .*?(?:palma|sola|osso \S+) em \[([^\]]+)\]/gm)].map((m) => [m[1], m[2].split(",").map(Number)]));
  const far = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  const keys = () => [...document.querySelectorAll("#tl-keys .k")].map((k) => Number(k.dataset.t));
  document.getElementById("tutorial-spot").hidden = true;

  await window.creator.invoke("new_project", { discard: true });
  await window.creator.invoke("add_prefab", { kind: "person" });
  await until(() => $("#vp-stats").textContent.startsWith("2"));
  document.querySelector('#outliner [data-name="pessoa"]').click();
  await wait(100);
  $('[data-ptabbtn="rig"]').click();
  $("#p-animate").click();
  check("Criar animação abre o modo Animar", await until(() => $("#timeline").classList.contains("edit") && document.querySelectorAll(".handle").length >= 10), `${document.querySelectorAll(".handle").length} alças`);
  check("a animação nova fica escolhida e parada", $("#tl-clip").value === "animacao" && $("#tl-play").getAttribute("aria-label") === "Tocar");
  await wait(1300);

  // A alça está em cima da mão, e arrastar leva a mão junto.
  const rest = await spots("animacao", 0);
  const seek = async (f) => {
    const r = $("#tl-track").getBoundingClientRect();
    point($("#tl-track"), "pointerdown", r.left + r.width * f, r.top + 5);
    point($("#tl-track"), "pointerup", r.left + r.width * f, r.top + 5, 0);
    await wait(60);
  };
  await seek(0.5);
  const hand = $('[data-handle="right_hand"]');
  const from = mid(hand);
  await drag(hand, 60, -90);
  const up = await spots("animacao", 0.5);
  check("arrastar a mão grava o braço", up.right_hand[1] > rest.right_hand[1] + 0.05, JSON.stringify([rest.right_hand, up.right_hand]));
  check("os outros membros ficam onde estavam", far(up.left_foot, rest.left_foot) < 0.003 && far(up.left_hand, rest.left_hand) < 0.003);
  const now = mid($('[data-handle="right_hand"]'));
  check("a alça acompanha a mão", Math.hypot(now[0] - from[0] - 60, now[1] - from[1] + 90) < 4, JSON.stringify([from, now]));
  check("um quadro novo aparece na linha", keys().length === 2 && keys()[1] === 0.5, keys());

  // Corpo: desce com os pés no chão.
  await drag($('[data-handle="body"]'), 0, 50);
  const low = await spots("animacao", 0.5);
  check("baixar o corpo dobra os joelhos com os pés no chão", low.body[1] < rest.body[1] - 0.05 && far(low.left_foot, rest.left_foot) < 0.005 && far(low.right_foot, rest.right_foot) < 0.005, JSON.stringify(low));
  await drag($('[data-handle="left_foot"]'), 30, -30);
  check("arrastar o pé levanta a perna", (await spots("animacao", 0.5)).left_foot[1] > 0.03);
  await drag($('[data-handle="head"]'), -30, 20);
  check("arrastar o olhar vira a cabeça", /pessoa_head/.test(await text("get_animation", { name: "animacao" })));

  // Quadros: escolher, copiar, arrastar, curva e apagar.
  const k = (t) => document.querySelector(`#tl-keys .k[data-t="${t}"]`);
  const press = (el) => {
    const [x, y] = mid(el);
    point(el, "pointerdown", x, y);
    point(document.querySelector("#tl-keys .k.on") ?? el, "pointerup", x, y, 0);
  };
  press(k(0));
  await wait(60);
  check("clicar num quadro escolhe ele", k(0).classList.contains("on") && !$("#tk-copy").disabled);
  await seek(1);
  $("#tk-copy").click();
  await until(() => keys().length === 3);
  check("Copiar pra cá repete a pose no fim", keys().join() === "0,0.5,1", keys());
  press(k(0.5));
  await wait(60);
  const one = document.querySelector("#tl-keys .k.on");
  const width = $("#tl-track").getBoundingClientRect().width;
  const [x, y] = mid(one);
  point(one, "pointerdown", x, y);
  const held = document.querySelector("#tl-keys .k.on");
  point(held, "pointermove", x - width * 0.2, y);
  point(held, "pointerup", x - width * 0.2, y, 0);
  await until(() => keys()[1] !== 0.5);
  check("arrastar o quadro muda o instante", Math.abs(keys()[1] - 0.3) < 0.02 && keys().length === 3, keys());
  $('[data-curve="step"]').click();
  await wait(400);
  check("Degrau vale pro quadro escolhido", /degrau/.test(await text("get_animation", { name: "animacao", bones: ["pessoa_upper_arm_r"] })) && $('[data-curve="step"]').getAttribute("aria-pressed") === "true");
  $("#tk-dur").value = "2";
  $("#tk-dur").dispatchEvent(new Event("change"));
  await wait(400);
  check("a duração estica o movimento", keys().at(-1) === 2, keys());
  $("#tk-loop").click();
  await wait(400);
  check("Repetir fica marcado", $("#tk-loop").getAttribute("aria-pressed") === "true" && /repete/.test(await text("get_animation", { name: "animacao" })), `${$("#tk-loop").getAttribute("aria-pressed")} ${await text("get_animation", { name: "animacao" })}`);
  const count = keys().length;
  dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
  await wait(400);
  check("Delete apaga o quadro, não o personagem", keys().length === count - 1 && $('#outliner [data-name="pessoa"]'), keys());

  // Osso girado com os anéis vira quadro; o modelo parado continua igual.
  const still = await text("describe_scene", { target: "pessoa_spine" });
  // Menu Mais.
  $("#tk-more").click();
  check("Mais abre com o nome e as outras animações", !$("#tl-pop").hidden && $("#tk-name").value === "animacao" && [...$("#tk-with").options].some((o) => o.text === "walk"));
  $("#tk-name").value = "agachar um pouco";
  $("#tk-name").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await until(() => $("#tl-clip").value === "agachar um pouco");
  check("trocar o nome", $("#tl-clip").value === "agachar um pouco", $("#tl-clip").value);
  $("#tk-more").click();
  $('[data-do="mirror-copy"]').click();
  check("cópia com os lados trocados abre em seguida", await until(() => $("#tl-clip").value === "agachar um pouco_espelhada"), $("#tl-clip").value);
  check("nada disso muda o corpo parado", (await text("describe_scene", { target: "pessoa_spine" })) === still);

  // Expressões: o controle mexe no rosto e, no modo Animar, grava no instante.
  document.querySelector('#outliner [data-name="pessoa"]').click();
  await wait(150);
  $('[data-ptabbtn="face"]').click();
  const smile = $('[data-shape="sorrir"]');
  smile.value = "0.8";
  smile.dispatchEvent(new Event("input"));
  smile.dispatchEvent(new Event("change"));
  await wait(500);
  check("expressão vira quadro no modo Animar", /sorrir/.test(await text("get_animation", { name: "agachar um pouco_espelhada" })));
  $("#tl-edit").click();
  await wait(100);
  check("sair do modo some com as alças", $("#tl-tools").hidden && document.querySelector(".handles").hidden);
  $('[data-shape="bravo"]').value = "1";
  $('[data-shape="bravo"]').dispatchEvent(new Event("change"));
  await wait(500);
  check("fora dele, vale pro rosto parado", /bravo/.test(await text("describe_scene", { target: "pessoa_boca" })) && $('[data-shape="bravo"]').value === "1", await text("describe_scene", { target: "pessoa_boca" }));

  // Criar uma forma: copiar, mexer, guardar.
  await window.creator.invoke("add_shape", { name: "caixa", shape: { type: "box" }, position: [2, 0.5, 0] });
  await until(() => document.querySelector('#outliner [data-name="caixa"]'));
  document.querySelector('#outliner [data-name="caixa"]').click();
  await wait(100);
  $('[data-ptabbtn="mesh"]').click();
  $("#shape-new").click();
  await until(() => $("#shape-keep"));
  await window.creator.invoke("edit_mesh", { name: "caixa_forma", op: "move", vertices: [0], offset: [0, 0.5, 0] });
  await wait(300);
  $("#shape-name").value = "torta";
  $("#shape-keep").click();
  check("Guardar forma põe o controle na peça", await until(() => $('[data-shape="torta"]') && !document.querySelector('#outliner [data-name="caixa_forma"]')));
  const errors = $("#toast").classList.contains("err") && !$("#toast").hidden;
  check("nenhum erro na tela", !errors, $("#toast").textContent);

  // Pra foto.
  await window.creator.invoke("delete_object", { name: "caixa" });
  document.querySelector('#outliner [data-name="pessoa"]').click();
  $("#tl-clip").value = "agachar um pouco_espelhada";
  $("#tl-clip").dispatchEvent(new Event("change"));
  $("#tl-edit").click();
  await wait(1500);
  await seek(0.2);
  await wait(200);
  return checks;
})();
