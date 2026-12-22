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

  // Unidade: em centímetros tudo que é comprimento converte só na janela; a prova é o valor que chega na cena.
  const line = async (n) => (await describe()).split("\n").find((l) => l.includes(`- ${n} `)) ?? "";
  const setUnit = async (u) => {
    window.creatorSettings.open();
    window.creatorSettings.show("general");
    document.querySelector(`[data-pref="unit"][data-val="${u}"]`).click();
    window.creatorSettings.close();
    await wait(50);
  };
  const type = (sel, value) => {
    $(sel).value = value;
    $(sel).dispatchEvent(new Event("change", { bubbles: true }));
  };
  const labelOf = (sel) => $(sel).closest("label").textContent.trim();
  // Arrasta a letra do campo; o evento sintético não tem ponteiro de verdade pra capturar.
  const scrub = async (k, dx) => {
    const h = $(`#props [data-scrub="${k}"]`);
    h.setPointerCapture = () => {};
    const at = (type, x) => h.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: 0, bubbles: true }));
    at("pointerdown", 100);
    at("pointermove", 100 + dx);
    at("pointerup", 100 + dx);
    await wait(250);
  };
  const newBox = async (n, x) => {
    await window.creator.invoke("add_shape", { name: n, shape: { type: "box" }, position: [x, 0.5, 4] });
    await wait(200);
    $(`.row[data-name="${n}"]`).click();
    await wait(100);
  };

  await setField("position.0", "1.5*100");
  check("conta digitada em cm", / pos \[1\.5,/.test(await line("bloco")), await line("bloco"));
  await setField("position.0", "12,5");
  await scrub("position.0", 4);
  check("vírgula e arrastar em cm não arredondam a fração", / pos \[0\.135,/.test(await line("bloco")), await line("bloco"));

  check("escala da textura aparece em cm", $('#props input[data-key="tex.scale"]').value === "100", $('#props input[data-key="tex.scale"]').value);
  await setField("tex.scale", "30/4");
  check("escala da textura em cm grava em metros", /textura wood \([^)]*, 0\.075 m\)/.test(await line("bloco")), await line("bloco"));
  await scrub("tex.scale", 4);
  check("arrastar a escala da textura anda 5 cm", /textura wood \([^)]*, 0\.125 m\)/.test(await line("bloco")), await line("bloco"));
  await setUnit("m");
  check("escala da textura volta em metros", $('#props input[data-key="tex.scale"]').value === "0.125");
  await setUnit("cm");

  await newBox("cubo_cm", 0);
  check("aba Malha em cm", labelOf("#m-ex-dist") === "Distância cm" && $("#m-ex-dist").value === "10" && $("#m-ex-dist").step === "1" && labelOf("#m-det-amount") === "Altura cm" && $("#m-det-amount").value === "4", `${labelOf("#m-ex-dist")} ${$("#m-ex-dist").value}`);
  $("#m-ex").click();
  await wait(400);
  check("extrudar 10 cm na aba Malha move a face 0,1 m", /tamanho \[1, 1\.1, 1\]/.test(await line("cubo_cm")), await line("cubo_cm"));
  $("#m-ex-dist").value = "12.345";
  $("#m-ex-inset").value = "0.5";
  $("#m-det-freq").value = "4";
  await setUnit("m");
  const inM = [$("#m-ex-dist").value, $("#m-ex-inset").value, $("#m-det-freq").value].join(" ");
  await setUnit("cm");
  const back = [$("#m-ex-dist").value, $("#m-ex-inset").value, $("#m-det-freq").value].join(" ");
  check("trocar a unidade guarda o digitado na aba Malha", inM === "0.12345 0.5 4" && back === "12.345 0.5 4", `${inM} | ${back}`);

  // Relevo: o mesmo resultado que a ferramenta da IA dá com o valor em metros.
  await newBox("relevo_ia", 2);
  await newBox("relevo_cm", 2);
  for (const n of ["relevo_ia", "relevo_cm"]) await window.creator.invoke("subdivide", { name: n, levels: 2, smooth: false });
  await window.creator.invoke("add_detail", { name: "relevo_ia", amount: 0.1, frequency: 3, seed: 1 });
  await wait(300);
  $("#m-det-amount").value = "10";
  $("#m-det").click();
  await wait(400);
  const verts = async (n) => (await window.creator.invoke("get_mesh", { name: n, limit: 2000 })).content[0].text.match(/^v\d+ .*$/gm).join("\n");
  const [vIa, vCm] = [await verts("relevo_ia"), await verts("relevo_cm")];
  check("relevo de 10 cm é o mesmo que 0,1 m da IA", vCm === vIa && !/^v0 \(-?0\.5, -?0\.5, -?0\.5\)/.test(vCm), vCm.split("\n")[0]);

  // Modo de edição em cm.
  await newBox("edit_cm", 4);
  key("Tab");
  key("3");
  const topFace = async () => Number((await window.creator.invoke("get_mesh", { name: "edit_cm", limit: 2000, direction: [0, 1, 0] })).content[0].text.match(/\nf(\d+) \[/)[1]);
  key("f");
  key("7");
  await wait(1300);
  click(...ed.debug.screenOf("face", await topFace()));
  await wait(100);
  check("painel de edição em cm", labelOf("#e-distance") === "Distância cm" && $("#e-distance").value === "10" && labelOf("#e-width") === "Largura cm" && $("#e-width").value === "5" && labelOf("#e-amount") === "Quanto encolhe (0 a 1)", `${labelOf("#e-distance")} ${$("#e-distance").value}`);
  type("#e-distance", "10");
  $("#e-extrude").click();
  await wait(500);
  check("extrudar 10 cm no modo de edição move a face 0,1 m", /tamanho \[1, 1\.1, 1\]/.test(await line("edit_cm")), await line("edit_cm"));
  type("#e-width", "2");
  $("#e-bevel").click();
  await wait(500);
  const bev = await verts("edit_cm");
  check("chanfro de 2 cm grava 0,02 m", /\(0\.48, 0\.6, 0\.48\)/.test(bev), bev.replace(/\n/g, " "));
  type("#e-width", "0.01");
  check("mínimo do chanfro continua 1 mm", $("#e-width").value === "0.1", $("#e-width").value);
  type("#e-width", "");
  check("campo vazio volta ao valor anterior", $("#e-width").value === "0.1", $("#e-width").value);
  type("#e-width", "2.5");
  type("#e-distance", "-7.25");
  const sceneBefore = await describe();
  const seenM = [];
  for (let i = 0; i < 3; i++) {
    await setUnit("m");
    seenM.push(`${$("#e-distance").value} ${$("#e-width").value} ${labelOf("#e-width")}`);
    await setUnit("cm");
  }
  check("ida e volta de unidade no modo de edição", seenM.every((x) => x === "-0.0725 0.025 Largura m") && $("#e-distance").value === "-7.25" && $("#e-width").value === "2.5", seenM.join(" | "));
  check("trocar de unidade não mexe na cena", (await describe()) === sceneBefore);
  await setUnit("m");
  type("#e-distance", "0.2");
  const h0 = Number((await line("edit_cm")).match(/tamanho \[[^,]+, ([^,]+)/)[1]);
  click(...ed.debug.screenOf("face", await topFace()));
  $("#e-extrude").click();
  await wait(500);
  const h1 = Number((await line("edit_cm")).match(/tamanho \[[^,]+, ([^,]+)/)[1]);
  check("em metros o modo de edição segue igual", Math.abs(h1 - h0 - 0.2) < 1e-6, `${h0} -> ${h1}`);
  key("Tab");
  await setUnit("cm");

  // Passo de encaixe nos Ajustes.
  window.creatorSettings.open();
  window.creatorSettings.show("editing");
  check("passo de encaixe em cm", $("#s-snapMove-step").value === "5" && $("#s-snapMove-step").nextElementSibling.textContent === "cm", $("#s-snapMove-step").value);
  type("#s-snapMove-step", "2.5");
  check("passo de 2,5 cm chega no gizmo como 0,025 m", window.creatorSettings.live().translationSnap === 0.025, String(window.creatorSettings.live().translationSnap));
  type("#s-snapMove-step", "0.01");
  check("passo abaixo de 1 mm é recusado", $("#s-snapMove-step").value === "2.5" && window.creatorSettings.live().translationSnap === 0.025, $("#s-snapMove-step").value);
  window.creatorSettings.show("viewport");
  check("texto da grade em cm", /10 cm e a cada 100 cm/.test($("#s-showGrid-h").textContent), $("#s-showGrid-h").textContent);
  window.creatorSettings.close();
  await setUnit("m");
  window.creatorSettings.open();
  window.creatorSettings.show("editing");
  check("passo de encaixe volta em metros sem mudar", $("#s-snapMove-step").value === "0.025" && window.creatorSettings.live().translationSnap === 0.025, $("#s-snapMove-step").value);
  window.creatorSettings.close();
  await setUnit("cm");
  $('.row[data-name="bloco"]').click();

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

  // Modo foco: esconde o resto, gira, sobe e desce, e volta tudo ao sair.
  await window.creator.invoke("new_project", { discard: true });
  await window.creator.invoke("add_shape", { name: "torre", shape: { type: "box", width: 0.4, height: 3, depth: 0.4 }, position: [0, 1.5, 0] });
  await window.creator.invoke("add_shape", { name: "vizinha", shape: { type: "box" }, position: [2, 0.5, 0] });
  await wait(300);
  document.querySelector('.row[data-name="torre"]').click();
  await wait(100);
  $("#tool-focus").click();
  await wait(900);
  const view = () => window.__focusState();
  const f0 = view();
  check("foco mostra só o elemento", !$("#focus-bar").hidden && $("#focus-name").textContent === "torre" && f0.shown.join() === "torre" && !f0.floor, JSON.stringify(f0));
  const hold = async (k, ms) => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
    await wait(ms);
    document.dispatchEvent(new KeyboardEvent("keyup", { key: k, bubbles: true }));
    await wait(60);
  };
  await hold("ArrowUp", 350);
  const f1 = view();
  check("seta pra cima sobe no elemento", f1.targetY > f0.targetY + 0.1 && Math.abs(f1.angle - f0.angle) < 0.01, `${f0.targetY} -> ${f1.targetY}`);
  await hold("ArrowDown", 2500);
  const f2 = view();
  check("seta pra baixo desce e para na base", f2.targetY < f1.targetY && f2.targetY >= -0.001, String(f2.targetY));
  await hold("ArrowRight", 300);
  const f3 = view();
  check("seta pro lado gira em volta", Math.abs(f3.angle - f2.angle) > 0.1 && Math.abs(f3.distance - f2.distance) < 0.01);
  $("#focus-spin").click();
  await wait(400);
  check("360° gira sozinho", Math.abs(view().angle - f3.angle) > 0.05);
  await window.creator.invoke("add_shape", { name: "nova", shape: { type: "box" }, position: [-2, 0.5, 0] });
  await wait(300);
  check("peça nova da IA não invade o foco", view().shown.join() === "torre");
  key("Escape");
  await wait(200);
  const f4 = view();
  check("Esc sai e mostra tudo de volta", $("#focus-bar").hidden && f4.shown.length === 3 && f4.floor, JSON.stringify(f4));

  // Botão Otimizar: tira as faces do encosto e avisa quantas.
  await window.creator.invoke("new_project", { discard: true });
  await window.creator.invoke("add_shape", { name: "baixo", shape: { type: "box" }, position: [0, 0.5, 0] });
  await window.creator.invoke("add_shape", { name: "alto", shape: { type: "box" }, position: [0, 1.5, 0] });
  await wait(300);
  $("#btn-optimize").click();
  await wait(400);
  check("Otimizar tira as faces que se encostam", $("#vp-stats").textContent.includes("20 triângulos") && document.body.textContent.includes("4 faces escondidas"), $("#vp-stats").textContent);

  // Selecionar tudo: a tecla A pega a cena, a barra explica, e arrastar move tudo junto num passo só.
  const text = async (tool, args = {}) => (await window.creator.invoke(tool, args)).content[0].text;
  key("Escape");
  await wait(100);
  check("sem seleção, a barra ensina o que fazer", !$("#sel-bar").hidden && $("#sel-hint").textContent.includes("Clique numa peça") && $("#sel-actions").hidden);
  key("a");
  await wait(200);
  check("A seleciona tudo", $("#sel-name").textContent === "Tudo selecionado" && document.querySelectorAll("#outliner .row.sel").length === 2);
  check("a IA fica sabendo", (await text("get_selection")).includes("Tudo selecionado"));
  canvas.setPointerCapture = canvas.releasePointerCapture = () => {};
  const dragPivot = async (dx, dy) => {
    await wait(900);
    const [cx, cy] = window.__focusState().pivot;
    const [x, y] = [cx + Math.sign(dx) * 3, cy + Math.sign(dy) * 3];
    const at = (type, px, py, buttons) => canvas.dispatchEvent(new PointerEvent(type, { clientX: px, clientY: py, button: type === "pointermove" ? -1 : 0, buttons, pointerId: 1, pointerType: "mouse", bubbles: true }));
    at("pointermove", x, y, 0);
    at("pointerdown", x, y, 1);
    for (let i = 1; i <= 5; i++) at("pointermove", x + (dx * i) / 5, y + (dy * i) / 5, 1);
    at("pointerup", x + dx, y + dy, 0);
    await wait(500);
  };
  const places = async () => [...(await text("describe_scene")).matchAll(/- (baixo|alto) .*?pos \[([^\]]+)\]/g)].map((m) => m[2].split(",").map(Number));
  const p0 = await places();
  await dragPivot(120, 0);
  const p1 = await places();
  const moved = p1.map((p, i) => p.map((n, c) => n - p0[i][c]));
  check("arrastar move as duas peças juntas", Math.hypot(...moved[0]) > 0.1 && moved[0].every((n, c) => Math.abs(n - moved[1][c]) < 0.002), JSON.stringify(moved));
  check("continua tudo selecionado", $("#sel-name").textContent === "Tudo selecionado");
  $("#sel-bar [data-tool=scale]").click();
  await dragPivot(6, -6);
  const whole = await text("describe_scene");
  const scales = [...whole.matchAll(/escala \[([^\]]+)\]/g)].map((m) => m[1]);
  check("Tamanho muda tudo por igual", scales.length === 2 && scales[0] === scales[1] && new Set(scales[0].split(", ")).size === 1, JSON.stringify(scales));
  await window.creator.invoke("undo", {});
  await window.creator.invoke("undo", {});
  check("dois desfazer voltam ao começo", JSON.stringify(await places()) === JSON.stringify(p0));
  await wait(300);
  $("#sel-dup").click();
  await wait(500);
  check("Copiar com tudo selecionado cria a cópia ao lado", $("#sel-name").textContent === "copia" && $("#vp-stats").textContent.startsWith("4 peças"), $("#vp-stats").textContent);
  document.querySelector('#outliner [data-name="alto (copia)"]').click();
  await wait(100);
  check("a barra oferece pegar o grupo da peça", $("#sel-parent").textContent === "Pegar o grupo todo: copia");
  $("#sel-parent").click();
  await wait(100);
  check("e o botão pega o grupo", $("#sel-name").textContent === "copia");
  $("#sel-all").click();
  $("#sel-del").click();
  await wait(400);
  check("Apagar com tudo selecionado limpa a cena", !$("#empty").hidden && $("#sel-bar").hidden);
  await window.creator.invoke("undo", {});
  await wait(300);

  // Várias peças: Shift soma, o retângulo pega, arrastar move só as escolhidas, juntar vira grupo.
  await window.creator.invoke("new_project", { discard: true });
  for (const [name, x] of [["um", -2], ["dois", 0], ["tres", 2]]) await window.creator.invoke("add_shape", { name, shape: { type: "box" }, position: [x, 0.5, 0] });
  await wait(300);
  const row = (n, o = {}) => document.querySelector(`#outliner [data-name="${n}"]`).dispatchEvent(new MouseEvent("click", { bubbles: true, ...o }));
  row("um");
  row("dois", { shiftKey: true });
  await wait(100);
  check("Shift + clique soma peças", $("#sel-name").textContent === "2 selecionados" && !$("#sel-group").hidden, $("#sel-name").textContent);
  $("#sel-bar [data-tool=translate]").click();
  const xs = async () => [...(await text("describe_scene")).matchAll(/- (um|dois|tres) .*?pos \[([^,]+),/g)].map((m) => Number(m[2]));
  const x0 = await xs();
  await dragPivot(100, 0);
  const x1 = await xs();
  check("arrastar move só as escolhidas", x1[0] !== x0[0] && Math.abs(x1[0] - x0[0] - (x1[1] - x0[1])) < 0.002 && x1[2] === x0[2], JSON.stringify([x0, x1]));
  row("dois", { shiftKey: true });
  await wait(100);
  check("Shift + clique de novo tira a peça", $("#sel-name").textContent === "um");
  key("Escape");
  $("#sel-many").click();
  row("dois");
  row("tres");
  await wait(100);
  check("Escolher várias funciona sem teclado", $("#sel-name").textContent === "2 selecionados" && $("#sel-hint").textContent.includes("Clique em cada peça"));
  key("Escape");
  const area = canvas.getBoundingClientRect();
  const pt = (type, x, y) => canvas.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, button: 0, buttons: 1, shiftKey: true, pointerId: 1, pointerType: "mouse", bubbles: true }));
  pt("pointerdown", area.left + 5, area.top + 5);
  pt("pointermove", area.left + 60, area.top + 60);
  pt("pointermove", area.right - 5, area.bottom - 5);
  pt("pointerup", area.right - 5, area.bottom - 5);
  await wait(200);
  check("retângulo com Shift pega as peças", $("#sel-name").textContent === "3 selecionados" && $("#boxsel").hidden, $("#sel-name").textContent);
  $("#sel-group").click();
  await wait(400);
  check("Juntar vira um grupo só", $("#sel-name").textContent === "grupo" && /grupo \(grupo\)/.test(await text("describe_scene")) && document.querySelectorAll("#outliner .row").length === 4, $("#sel-name").textContent);
  // Espalhar: abre pela Biblioteca, escolhe a quantidade, espalha e troca por outra combinação.
  await window.creator.invoke("new_project", { discard: true });
  await window.creator.invoke("add_shape", { name: "campo", shape: { type: "plane", width: 30, depth: 30, segments: 60 } });
  await window.creator.invoke("add_detail", { name: "campo", amount: 1.2, frequency: 0.08 });
  await wait(300);
  document.querySelector('.tabs [data-tab="library"]').click();
  $("#lib-scatter").click();
  await wait(100);
  check("Espalhar abre e já escolhe o terreno", !$("#scatter-panel").hidden && $("#scatter-panel [data-where]").value === "campo");
  const slide = $('#scatter-panel [data-range="n:tree"]');
  slide.value = "12";
  slide.dispatchEvent(new Event("input", { bubbles: true }));
  check("o botão conta os itens", $('#scatter-panel [data-do="go"]').textContent === "Espalhar 22 itens", $('#scatter-panel [data-do="go"]').textContent);
  $('#scatter-panel [data-do="go"]').click();
  await wait(900);
  const where1 = [...(await text("describe_scene", { target: "espalhados", levels: 1 })).matchAll(/pos \[([^\]]+)\]/g)].map((m) => m[1]);
  check("12 árvores e 10 pedras no grupo, selecionado", where1.length === 23 && $("#sel-name").textContent === "espalhados" && $("#toast").textContent.startsWith("Pronto: 22 itens"), `${where1.length} ${$("#toast").textContent}`);
  $('#scatter-panel [data-do="again"]').click();
  await wait(900);
  const where2 = [...(await text("describe_scene", { target: "espalhados", levels: 1 })).matchAll(/pos \[([^\]]+)\]/g)].map((m) => m[1]);
  check("outra combinação troca a anterior", where2.length === 23 && where2.join() !== where1.join() && !(await text("describe_scene", { levels: 0 })).includes("espalhados.001"));
  key("Escape");
  await wait(100);
  check("Esc fecha o painel", $("#scatter-panel").hidden);
  document.querySelector('.tabs [data-tab="scene"]').click();

  // Luz: entra pelo menu Adicionar, tem ícone clicável só na janela, painel simples e modo Noite.
  await window.creator.invoke("new_project", { discard: true });
  await window.creator.invoke("add_shape", { name: "piso", shape: { type: "box", width: 4, height: 0.2, depth: 4 } });
  await wait(300);
  key("Escape");
  const piecesBefore = $("#vp-stats").textContent;
  key("A", { shiftKey: true });
  await wait(100);
  [...document.querySelectorAll("#add-menu button")].find((b) => b.textContent.startsWith("Ponto de luz")).click();
  await wait(500);
  check("luz criada e selecionada, com ícone na área 3D", $("#p-name")?.value === "luz" && $('.light-mark.on[data-light="luz"]'));
  check("luz não conta como peça", $("#vp-stats").textContent === piecesBefore, $("#vp-stats").textContent);
  const strong = $("#l-power");
  strong.value = "100";
  strong.dispatchEvent(new Event("input", { bubbles: true }));
  strong.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(300);
  check("força muda pelo controle", (await text("describe_scene", { target: "luz" })).includes("força 300"));
  $('[data-light-color="#9db8ff"]').click();
  await wait(300);
  check("cor pronta muda a luz", (await text("describe_scene", { target: "luz" })).includes("luz #9db8ff"));
  $("[data-night]").click();
  await wait(300);
  check("Noite escurece o ambiente pra IA também", (await text("describe_scene")).includes("(noite)") && $("[data-night]").checked);
  key("Escape");
  await wait(100);
  const mark = $('.light-mark[data-light="luz"]');
  const spot = mark.getBoundingClientRect();
  check("ícone fica dentro da área 3D e recebe o clique", document.elementFromPoint(spot.x + spot.width / 2, spot.y + spot.height / 2)?.closest(".light-mark") === mark, JSON.stringify(spot));
  mark.click();
  await wait(150);
  check("clicar no ícone seleciona a luz", $("#sel-name").textContent === "luz");
  $("#l-type").value = "spot";
  $("#l-type").dispatchEvent(new Event("change", { bubbles: true }));
  await wait(300);
  check("trocar pra Foco mostra a abertura e a direção", $("#l-angle") && $(".light-ray"));
  key("D", { shiftKey: true });
  await wait(400);
  key("x");
  await wait(400);
  check("luz copia e apaga como peça", document.querySelectorAll(".light-mark").length === 1);
  // Espelhar pelo painel: a cópia sai do outro lado e a peça fica igual dos dois lados.
  await window.creator.invoke("new_project", { discard: true });
  await window.creator.invoke("add_shape", { name: "asa_esq", shape: { type: "box" }, position: [2, 0.5, 0] });
  await wait(300);
  document.querySelector('#outliner [data-name="asa_esq"]').click();
  await wait(100);
  $("#mir-copy").click();
  await wait(400);
  check("Copiar espelhado cria a asa do outro lado", /asa_dir \(box\) pos \[-2, 0\.5, 0\]/.test(await describe()) && $('.row.sel[data-name="asa_dir"]'));
  await window.creator.invoke("extrude_faces", { name: "asa_dir", direction: [1, 0, 0], distance: 0.5 });
  await wait(300);
  $("#mir-keep").value = "+";
  $("#mir-keep").dispatchEvent(new Event("change", { bubbles: true }));
  $("#mir-same").click();
  await wait(400);
  check("Deixar igual dos dois lados", /asa_dir .*tamanho \[2, 1, 1\]/.test(await describe()), await describe());

  // Furar em dois cliques: o botão pede a outra peça, o clique nela na área 3D faz o buraco.
  await window.creator.invoke("new_project", { discard: true });
  await window.creator.invoke("add_shape", { name: "parede", shape: { type: "box", width: 3, height: 2, depth: 0.2 }, position: [0, 1, 0] });
  await window.creator.invoke("add_shape", { name: "vao", shape: { type: "box", width: 1, height: 1, depth: 1 }, position: [0, 1, 0] });
  await window.creator.invoke("add_shape", { name: "longe", shape: { type: "box" }, position: [6, 0.5, 0] });
  await wait(300);
  document.querySelector('#outliner [data-name="parede"]').click();
  await wait(100);
  $('[data-cut="subtract"]').click();
  await wait(100);
  check("Furar pede a outra peça", !$("#cut-bar").hidden && $("#cut-text").textContent === "Agora clique na peça que vai fazer o buraco" && $("#sel-bar").hidden);
  key("Escape");
  check("Esc cancela o furo", $("#cut-bar").hidden && !$("#sel-bar").hidden && $("#sel-name").textContent === "parede");
  $('[data-cut="subtract"]').click();
  document.querySelector('#outliner [data-name="longe"]').click();
  await wait(400);
  check("peça que não encosta avisa e continua esperando", !$("#cut-bar").hidden && $("#toast").textContent.includes("não encosta"), $("#toast").textContent);
  document.querySelector('#outliner [data-name="vao"]').dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await wait(1200);
  {
    const r = canvas.getBoundingClientRect();
    const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, pointerId: 1, pointerType: "mouse", bubbles: true };
    canvas.dispatchEvent(new PointerEvent("pointerdown", { ...at, buttons: 1 }));
    canvas.dispatchEvent(new PointerEvent("pointerup", at));
  }
  await wait(600);
  const walled = await describe();
  check("clicar na outra peça fura", /parede \(malha editada de box\)/.test(walled) && !/vao/.test(walled) && $("#cut-bar").hidden, walled);
  check("a peça furada continua selecionada", $("#sel-name").textContent === "parede");
  key("Tab");
  await wait(300);
  key("3");
  check("modo de edição abre com faces grandes", $("#e-count") && document.querySelector("#props .stat-line b").textContent.includes("10 faces"), document.querySelector("#props .stat-line b")?.textContent);
  key("Escape");
  await wait(200);
  // Pintar com o mouse
  await window.creator.invoke("select_object", { name: "parede" });
  key("f");
  await wait(1200);
  $("#sel-paint").click();
  await wait(200);
  check("botão Pintar abre o pincel e esconde a outra barra", !$("#paint-bar").hidden && $("#sel-bar").hidden);
  {
    const r = canvas.getBoundingClientRect();
    const at = (dx, buttons) => ({ clientX: r.left + r.width / 2 + dx, clientY: r.top + r.height * 0.42, button: 0, buttons, pointerId: 1, pointerType: "mouse", bubbles: true, cancelable: true });
    canvas.dispatchEvent(new PointerEvent("pointerdown", at(-60, 1)));
    for (let d = -50; d <= -20; d += 10) canvas.dispatchEvent(new PointerEvent("pointermove", at(d, 1)));
    canvas.dispatchEvent(new PointerEvent("pointerup", at(-20, 0)));
  }
  await wait(900);
  check("arrastar em cima da peça pinta", /pintada à mão/.test(await describe()), $("#toast").textContent);
  $("#paint-undo").click();
  await wait(600);
  check("Desfazer tira o traço", !/pintada à mão/.test(await describe()));
  key("Escape");
  await wait(200);
  check("Esc fecha o pincel e volta a barra", $("#paint-bar").hidden && !$("#sel-bar").hidden, `pincel ${$("#paint-bar").hidden} barra ${$("#sel-bar").hidden} foco ${$("#focus-bar").hidden} corte ${$("#cut-bar").hidden} edição ${$("#edit-modes").hidden}`);
  // Trazer modelo: no menu, na Biblioteca e soltando o arquivo na janela.
  const glb = `${(await window.creator.appInfo()).userData}/ida-e-volta.glb`;
  await window.creator.invoke("export_glb", { path: glb });
  const pieces = () => Number($("#vp-stats").textContent.match(/^(\d+) peças?/)?.[1]);
  const had = pieces();
  await window.creator.invoke("import_model", { path: glb, name: "trazido" });
  await wait(500);
  check("o modelo trazido entra na lista e na conta de peças", Boolean(document.querySelector('#outliner [data-name="trazido"]')) && pieces() === had * 2, $("#vp-stats").textContent);
  $('[data-menu="file"]').click();
  await wait(100);
  check("o menu Arquivo tem Trazer modelo", [...document.querySelectorAll('[role="menuitem"]')].some((b) => b.offsetParent && b.textContent.includes("Trazer modelo")));
  key("Escape");
  check("a Biblioteca também", $("#lib-import").textContent === "Trazer modelo…");
  const drag = (type, name) => {
    const data = new DataTransfer();
    data.items.add(new File(["x"], name));
    const e = new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true });
    document.body.dispatchEvent(e);
    return e.defaultPrevented;
  };
  check("arrastar um arquivo mostra onde soltar", drag("dragover", "a.glb") && !$("#drop-veil").hidden);
  check("arquivo que não é modelo é recusado com explicação", drag("drop", "foto.jpg") && $("#drop-veil").hidden && $("#toast").textContent.includes("não é um modelo"), $("#toast").textContent);

  return checks;
})();
