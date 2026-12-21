// Roda dentro da janela: usa o editor como uma pessoa usaria e confere o resultado pela cena do app.
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s) => document.querySelector(s);
  const key = (k, opts = {}) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...opts }));
  const describe = async () => (await window.creator.invoke("describe_scene", {})).content[0].text;
  const checks = [];
  const check = (name, ok, detail = "") => checks.push({ name, ok: Boolean(ok), detail });
  const setField = async (key, value) => {
    const inp = $(`#props input[data-key="${key}"]`);
    if (!inp) return false;
    inp.value = String(value);
    inp.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(250);
    return true;
  };

  await wait(800);
  check("cena começa vazia", $("#empty") && !$("#empty").hidden);

  key("A", { shiftKey: true });
  await wait(100);
  check("Shift+A abre o menu", !$("#add-menu").hidden);
  [...document.querySelectorAll("#add-menu button")].find((b) => b.textContent.includes("Caixa")).click();
  await wait(400);
  check("menu fecha depois de escolher", $("#add-menu").hidden);
  check("caixa aparece na lista e fica selecionada", $('.row.sel[data-name="caixa"]'));
  check("propriedades mostram a caixa", $("#p-name")?.value === "caixa");

  await setField("position.0", 2);
  check("digitar posição X move a caixa", /caixa \(box\) pos \[2, 0\.5, 0\]/.test(await describe()));

  await setField("spec.width", "1.5*2");
  check("mudar largura (com conta) muda a medida", /caixa \(box\).*tamanho \[3, 1, 1\]/.test(await describe()));

  const hex = $("#p-hex");
  hex.value = "#ff5500";
  hex.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(250);
  check("mudar a cor", /caixa \(box\).*cor #ff5500/.test(await describe()));

  $("#p-flat").click();
  await wait(250);
  check("marcar facetado", (await window.creator.invoke("describe_scene", {})).isError !== true);

  const name = $("#p-name");
  name.value = "bloco";
  name.dispatchEvent(new Event("blur"));
  await wait(300);
  check("renomear pelo painel", /bloco \(box\)/.test(await describe()) && $('.row.sel[data-name="bloco"]'));

  key("D", { shiftKey: true });
  await wait(400);
  check("Shift+D duplica", /bloco\.001 \(box\)/.test(await describe()));

  key("x");
  await wait(400);
  check("X apaga a seleção", !/bloco\.001/.test(await describe()));

  key("z", { metaKey: true });
  await wait(400);
  check("Cmd+Z desfaz o apagar", /bloco\.001/.test(await describe()));

  key("z", { metaKey: true, shiftKey: true });
  await wait(400);
  check("Cmd+Shift+Z refaz", !/bloco\.001/.test(await describe()));

  // Esqueleto na mão: osso, prender a peça pelo painel, e a lista mostra o vínculo.
  key("Escape");
  await wait(100);
  key("A", { shiftKey: true });
  await wait(100);
  [...document.querySelectorAll("#add-menu button")].find((b) => b.textContent.includes("Osso")).click();
  await wait(400);
  check("adicionar osso", /osso \(osso\)/.test(await describe()));
  document.querySelector('.row[data-name="bloco"]').click();
  await wait(200);
  const sel = $("#p-bone");
  sel.value = "osso";
  sel.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(400);
  check("prender peça no osso pelo painel", /bloco \(box\).*presa no osso osso/.test(await describe()));

  // Textura pelo painel.
  document.querySelector('.row[data-name="bloco"]').click();
  await wait(200);
  const tex = $("#p-tex");
  tex.value = "wood";
  tex.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(400);
  check("escolher textura pelo painel", /bloco \(box\).*textura wood/.test(await describe()));
  await setField("tex.scale", 0.25);
  check("mudar a escala da textura", /bloco \(box\).*textura wood \([^)]*0\.25 m\)/.test(await describe()));

  // Material inteligente pelo painel: escolher o preset e mexer no desgaste.
  document.querySelector('.row[data-name="bloco"]').click();
  await wait(200);
  const smart = $("#p-smart");
  smart.value = "painted_metal";
  smart.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(800);
  check("escolher material inteligente pelo painel", /bloco \(box\).*material inteligente painted_metal/.test(await describe()) && !/bloco \(box\).*textura wood/.test(await describe()));
  const wearRange = $("#p-smart-wear");
  check("painel mostra as intensidades", Boolean(wearRange) && Boolean($("#p-smart-top")));
  wearRange.value = "0.9";
  wearRange.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(800);
  check("mudar o desgaste pelo painel", /bloco \(box\).*painted_metal \(Metal pintado gasto; desgaste 0\.9/.test(await describe()));
  const texBack = $("#p-tex");
  texBack.value = "wood";
  texBack.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(400);
  check("textura comum volta no lugar do material inteligente", /bloco \(box\).*textura wood/.test(await describe()) && !/bloco \(box\).*material inteligente/.test(await describe()));

  // Aba Malha: subdividir e extrudar pelo painel.
  document.querySelector('.row[data-name="bloco"]').click();
  await wait(200);
  document.querySelector('[data-ptabbtn="mesh"]').click();
  await wait(100);
  check("aba Malha aparece", !document.querySelector('[data-ptab="mesh"]').hidden && document.querySelector('[data-ptab="object"]').hidden);
  $("#m-sub-levels").value = "2";
  $("#m-sub-smooth").value = "0";
  $("#m-sub").click();
  await wait(500);
  check("subdividir pelo painel", /bloco \(malha editada de box\).* 192 triângulos/.test(await describe()));
  $("#m-ex-dist").value = "0.2";
  $("#m-ex").click();
  await wait(500);
  const ex = await describe();
  check("extrudar pelo painel", /bloco \(malha editada de box\).*tamanho \[3, 1\.2, 1\]/.test(ex), ex.split("\n").find((l) => l.includes("- bloco ")));

  // Barra de menus: Malha > Alisar e Vista > Arame.
  document.querySelector('[data-menu="mesh"]').click();
  await wait(100);
  check("menu Malha abre", !$("#bar-pop").hidden && /Alisar/.test($("#bar-pop").textContent));
  [...document.querySelectorAll("#bar-pop button")].find((b) => b.textContent.includes("Alisar")).click();
  await wait(400);
  check("Alisar pelo menu", /Você alisou/.test($("#activity").textContent));
  document.querySelector('[data-menu="view"]').click();
  await wait(100);
  [...document.querySelectorAll("#bar-pop button")].find((b) => b.textContent.includes("Arame")).click();
  await wait(100);
  check("modo arame", document.querySelector('[data-shading="wire"]').getAttribute("aria-checked") === "true");
  key("z");
  await wait(100);
  check("Z troca o modo", document.querySelector('[data-shading="xray"]').getAttribute("aria-checked") === "true");
  document.querySelector('[data-shading="material"]').click();

  // Biblioteca.
  document.querySelector('.tabs [data-tab="library"]').click();
  await wait(100);
  check("aba Biblioteca", !$("#library").hidden && document.querySelectorAll(".lib-item").length === 15);
  key("Escape");
  document.querySelector('[data-prefab="tree"]').click();
  await wait(900);
  const lib = await describe();
  check("árvore da biblioteca", /- arvore \(grupo\)/.test(lib) && $("#p-name")?.value === "arvore", `${$("#p-name")?.value} | ${lib.split("\n").find((l) => l.includes("arvore"))}`);
  document.querySelector('.tabs [data-tab="scene"]').click();

  // A IA vê o que a pessoa selecionou.
  document.querySelector('.row[data-name="bloco"]').click();
  await wait(200);
  const seen = (await window.creator.invoke("get_selection", {})).content[0].text;
  check("a IA enxerga a seleção da pessoa", seen === "Selecionado: bloco", seen);

  const log = document.querySelectorAll("#activity .entry.voce").length;
  check("atividade registra as ações da pessoa", log >= 8, `${log} entradas`);
  check("botão desfazer ligado", !$("#btn-undo").disabled);

  // Modo de edição: Tab, vértice/aresta/face, clique, E, Ctrl+B, Ctrl+R, X e Tab pra sair.
  const ed = window.__editMode;
  const canvas = $("#canvas-host canvas");
  const click = (x, y, opts = {}) => {
    canvas.dispatchEvent(new PointerEvent("pointerdown", { clientX: x, clientY: y, button: 0, bubbles: true, ...opts }));
    canvas.dispatchEvent(new PointerEvent("pointerup", { clientX: x, clientY: y, button: 0, bubbles: true, ...opts }));
  };
  const mesh = async (args = {}) => (await window.creator.invoke("get_mesh", { name: "dado", limit: 2000, ...args })).content[0].text;
  const counts = async () => {
    const m = (await mesh({ limit: 1 })).match(/(\d+) vértices, \d+ arestas, (\d+) faces/);
    return { v: Number(m[1]), f: Number(m[2]) };
  };

  document.querySelector('.row[data-name="bloco"]').click();
  await wait(100);
  key("Tab");
  await wait(100);
  check("Tab recusa peça presa em osso", !ed.active && /Solte do osso/.test($("#toast").textContent), $("#toast").textContent);

  await window.creator.invoke("add_shape", { name: "dado", shape: { type: "box" }, position: [-3, 0.5, 0] });
  await wait(300);
  document.querySelector('.row[data-name="dado"]').click();
  key("f");
  await wait(1300);
  key("Tab");
  await wait(200);
  check("Tab entra no modo de edição", ed.active && ed.name === "dado" && !$("#vp-mode").hidden && !$("#edit-modes").hidden);
  key("3");
  await wait(50);
  check("3 troca pra face", ed.kind === "face" && $('#edit-modes [data-emode="face"]').getAttribute("aria-checked") === "true");

  const top = Number((await mesh({ direction: [0, 1, 0] })).match(/\nf(\d+) \[/)[1]);
  click(...ed.debug.screenOf("face", top));
  await wait(100);
  let st = ed.debug.state();
  check("clique seleciona a face de cima", st.faces.length === 1 && st.faces[0] === top && st.count === "1 face, 4 vértices", JSON.stringify(st));
  check("rótulo mostra a contagem", /1 face, 4 vértices/.test($("#vp-sel").textContent), $("#vp-sel").textContent);

  const c0 = await counts();
  key("e");
  await wait(700);
  const c1 = await counts();
  st = ed.debug.state();
  check("E extruda e deixa a tampa selecionada", c1.f === c0.f + 4 && st.faces.length === 1 && document.querySelector("[data-tool].on")?.dataset.tool === "translate", `${JSON.stringify(c0)} -> ${JSON.stringify(c1)} ${JSON.stringify(st)}`);
  check("a tampa subiu 0.1", /tamanho \[1, 1\.1, 1\]/.test((await describe()).split("\n").find((l) => l.includes("- dado "))));

  key("b", { ctrlKey: true });
  await wait(700);
  const c2 = await counts();
  check("Ctrl+B chanfra", c2.f > c1.f && c2.v > c1.v, `${JSON.stringify(c1)} -> ${JSON.stringify(c2)}`);

  // Corte em loop numa aresta de pé da lateral original (de y=-0.5 a y=0.5), escolhida com o clique no modo aresta.
  key("2");
  const txt = await mesh();
  const pos = {};
  for (const m of txt.matchAll(/^v(\d+) \(([^)]*)\)/gm)) pos[m[1]] = m[2].split(", ").map(Number);
  const side = txt
    .match(/Arestas: (.*)/)[1]
    .split(" ")
    .map((e) => e.split("-").map(Number))
    .filter(([a, b]) => Math.abs(pos[a][0] - pos[b][0]) < 1e-6 && Math.abs(pos[a][2] - pos[b][2]) < 1e-6 && Math.abs(Math.abs(pos[a][1] - pos[b][1]) - 1) < 1e-6);
  let picked = null;
  for (const e of side) {
    click(...ed.debug.screenOf("edge", e));
    await wait(30);
    const s = ed.debug.state();
    if (s.edges.length === 1 && s.edges[0].join() === [...e].sort((x, y) => x - y).join()) {
      picked = e;
      break;
    }
  }
  check("2 troca pra aresta e o clique pega a aresta", ed.kind === "edge" && picked, JSON.stringify(side));
  key("r", { ctrlKey: true });
  await wait(700);
  const c3 = await counts();
  check("Ctrl+R corta em loop", c3.v === c2.v + 4 && c3.f === c2.f + 4, `${JSON.stringify(c2)} -> ${JSON.stringify(c3)}`);

  key("3");
  click(...ed.debug.screenOf("face", Number((await mesh({ direction: [0, 1, 0] })).match(/\nf(\d+) \[/)[1])));
  await wait(100);
  key("x");
  await wait(700);
  const c4 = await counts();
  check("X apaga a face", c4.f === c3.f - 1 && ed.debug.state().count === "Nada selecionado", `${JSON.stringify(c3)} -> ${JSON.stringify(c4)}`);

  document.querySelector('[data-menu="mesh"]').click();
  await wait(100);
  check("menu Malha mostra as operações de edição", /Extrudar.*Chanfrar.*Corte em loop.*Espelhar em X/.test($("#bar-pop").textContent));
  [...document.querySelectorAll("#bar-pop button")].find((b) => b.textContent.includes("Selecionar tudo")).click();
  await wait(100);
  check("selecionar tudo pelo menu", ed.debug.state().faces.length === c4.f && $("#e-count")?.textContent.startsWith(`${c4.f} faces`), $("#e-count")?.textContent);

  $("#e-mx").click();
  await wait(700);
  check("espelhar pelo painel", /Você editou a malha de/.test($("#activity").textContent));

  // Outra fonte muda a malha (contagem diferente): a seleção velha é limpa.
  key("a");
  key("a");
  await window.creator.invoke("edit_mesh", { name: "dado", op: "subdivide", faces: [0] });
  await wait(500);
  check("mudança de fora limpa a seleção", ed.active && ed.debug.state().count === "Nada selecionado", ed.debug.state().count);

  key("Tab");
  await wait(100);
  check("Tab sai do modo de edição", !ed.active && $("#vp-mode").hidden && $("#edit-modes").hidden);

  // Ajustes: abre com ⌘, , muda cor, encaixe e unidade, fecha com Esc e confere que ficou gravado.
  $('.row[data-name="bloco"]').click();
  await wait(100);
  key(",", { metaKey: true });
  await wait(150);
  const sheet = $("#settings");
  check("⌘, abre os ajustes", sheet && !sheet.hidden && sheet.querySelector('[role="dialog"][aria-modal="true"]'));
  document.querySelector('[data-sec="appearance"]').click();
  await wait(50);
  document.querySelector('[data-pref="accent"][data-val="magenta"]').click();
  await wait(50);
  const live1 = window.creatorSettings.live();
  check("cor de destaque troca a variável e o contorno", live1.accent === "#ff3d84" && live1.outline === "#ff3d84", `${live1.accent} ${live1.outline}`);
  document.querySelector('[data-sec="editing"]').click();
  await wait(50);
  $("#s-snapMove").click();
  await wait(50);
  check("encaixe de mover chega no gizmo", window.creatorSettings.live().translationSnap === 0.05, String(window.creatorSettings.live().translationSnap));
  document.querySelector('[data-sec="general"]').click();
  await wait(50);
  document.querySelector('[data-pref="unit"][data-val="cm"]').click();
  await wait(100);
  key("Escape");
  await wait(100);
  check("Esc fecha os ajustes sem desmarcar a peça", sheet.hidden && $('.row.sel[data-name="bloco"]'));
  const px = $('#props input[data-key="position.0"]');
  check("campo de posição em centímetros", px?.value === "200", px?.value);
  await setField("position.0", 250);
  check("digitar em cm guarda em metros", /bloco \(malha editada de box\) pos \[2\.5,/.test(await describe()));
  document.querySelector('[data-menu="file"]').click();
  await wait(50);
  [...document.querySelectorAll("#bar-pop button")].find((b) => b.textContent.includes("Ajustes")).click();
  await wait(100);
  check("Arquivo > Ajustes abre a tela", !sheet.hidden);
  key("Escape");
  await wait(300);
  const local = JSON.parse(localStorage.getItem("ajustes") ?? "{}");
  const file = await window.creator.getPrefs();
  const saved = (p) => p.accent === "magenta" && p.unit === "cm" && p.snapMove === true;
  check("ajustes ficam gravados (localStorage e arquivo)", saved(local) && saved(file), JSON.stringify(file));

  // Projeto: nome na barra, ponto de alteração, Arquivo com salvar e abrir, e salvar pela mesma ferramenta da IA.
  check("barra mostra o projeto sem título com alteração", $("#proj-name").textContent === "Sem título" && !$("#proj-dot").hidden);
  document.querySelector('[data-menu="file"]').click();
  await wait(50);
  const fileItems = [...document.querySelectorAll("#bar-pop button")].map((b) => b.textContent);
  check("Arquivo tem novo, abrir, salvar e salvar como", ["Novo projeto", "Abrir", "Salvar", "Salvar como"].every((t) => fileItems.some((x) => x.includes(t))), fileItems.join(" | "));
  key("Escape");
  const info = await window.creator.appInfo();
  const savedRes = await window.creator.invoke("save_project", { path: `${info.userData}/teste-ui.creator` });
  await wait(150);
  check("salvar dá nome ao projeto e tira o ponto", !savedRes.isError && $("#proj-name").textContent === "teste-ui" && $("#proj-dot").hidden, savedRes.content[0].text);
  await window.creator.invoke("add_shape", { name: "depois_de_salvar", shape: { type: "box" } });
  await wait(150);
  check("mudar depois de salvar mostra o ponto de novo", !$("#proj-dot").hidden);
  await window.creator.invoke("open_project", { path: `${info.userData}/teste-ui.creator` });
  await wait(300);
  check("abrir volta a cena salva", !document.querySelector('.row[data-name="depois_de_salvar"]') && $("#proj-dot").hidden);

  return checks;
})();
