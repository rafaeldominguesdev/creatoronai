// Imagem, adesivo, encaixe e detalhe pela janela. Roda dentro da janela do app (veja test/ui.ts).
(async () => {
  const $ = (s) => document.querySelector(s);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const checks = [];
  const check = (name, ok, detail = "") => checks.push({ ok: Boolean(ok), name, detail });
  const text = async (tool, args = {}) => (await window.creator.invoke(tool, args)).content[0].text;
  const until = async (ok, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(80)) if (await ok()) return true;
    return false;
  };
  const file = "PASTA_OUT/ui-imagem.png";
  const set = (id, value) => {
    const el = $(id);
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const canvas = $("#canvas-host canvas");
  const middle = () => {
    const r = canvas.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  };
  await until(() => $("#outliner"));

  await window.creator.invoke("add_shape", { name: "cubo", shape: { type: "box" }, position: [0, 0.5, 0] });
  await wait(400);
  $('#outliner [data-name="cubo"]').click();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", bubbles: true }));
  await wait(900);
  $('[data-ptabbtn="material"]').click();
  check("o painel oferece usar uma imagem", $("#img-choose").textContent.includes("Usar uma imagem"));
  await window.__images.drop(file, ...middle());
  await wait(400);
  check("soltar a imagem em cima da peça põe a cor", (await text("describe_scene", { levels: 99 })).includes("imagem em cor 128x64"));
  check("o painel mostra o encaixe", $("#img-fit") && $("#img-choose").textContent.includes("Trocar"));
  set("#img-fit", "repeat");
  await until(() => $("#img-size"));
  set("#img-size", "0.5");
  await wait(300);
  set("#img-turn", "45");
  await wait(300);
  check("tamanho e giro pelo painel", /repete a cada 0\.5 m, giro 45°/.test(await text("describe_scene", { levels: 99 })), await text("describe_scene", { levels: 99 }));
  await window.__images.drop(file, 2, 2);
  check("fora da peça, avisa", $("#toast").textContent.includes("em cima de uma peça"));
  window.__images.stick(file);
  const [x, y] = middle();
  canvas.dispatchEvent(new PointerEvent("pointerdown", { clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 1, bubbles: true }));
  await until(() => $("#outliner [data-name=adesivo]"));
  check("clicar na peça cola o adesivo", $("#outliner [data-name=adesivo]") && (await text("get_selection")).includes("adesivo"));
  $('#outliner [data-name="cubo"]').click();
  await wait(200);
  $("#img-clear").click();
  await wait(300);
  check("tirar as imagens devolve a cor", !(await text("describe_scene", { levels: 99 })).includes("repete a cada"));

  // Abrir a peça e costurar.
  $("#uv-way").value = "box";
  $("#uv-open").click();
  await until(() => $("#uv-map"));
  check("abrir pelos 6 lados", $("#props").textContent.includes("Aberta em 6 pedaços"));
  const ink = () => {
    const d = $("#uv-map").getContext("2d").getImageData(0, 0, 552, 552).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 130) n++;
    return n;
  };
  check("o desenho mostra os pedaços", ink() > 1500, ink());
  $("#uv-check").click();
  await wait(150);
  let map = null;
  window.__content?.getObjectByName("cubo") && (map = window.__content.getObjectByName("cubo").material.map);
  check("o xadrez aparece na peça", map?.isCanvasTexture);
  $("#uv-check").click();
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  await until(() => window.__editMode.active);
  $('[data-ptabbtn="mesh"]').click();
  $("#e-seam").click();
  await wait(150);
  check("sem aresta escolhida, explica", $("#toast").textContent.includes("Escolha arestas"));
  window.__editMode.setKind("edge");
  window.__editMode.selectAll();
  $("#e-seam").click();
  await until(async () => /pelas costuras|aberta em 6/.test(await text("describe_scene", { levels: 99 })) && $("#toast").textContent.includes("Costura marcada"));
  check("marcar costura corta a peça", $("#toast").textContent.includes("Costura marcada"), $("#toast").textContent);
  window.__editMode.exit?.();

  // Tamanho das imagens e versão leve com o detalhe.
  await window.creator.invoke("add_shape", { name: "bola", shape: { type: "sphere", radius: 0.5, segments: 48 }, position: [2, 0.5, 0] });
  await window.creator.invoke("set_smart_material", { name: "bola", preset: "rusty_iron" });
  await until(() => $('#outliner [data-name="bola"]'));
  $('#outliner [data-name="bola"]').click();
  await until(() => $("#low-make"));
  $('[data-ptabbtn="material"]').click();
  set("#tex-size", "512");
  await until(async () => /imagem de 512 px/.test(await text("describe_scene", { target: "bola" })));
  check("tamanho das imagens pelo painel", /imagem de 512 px/.test(await text("describe_scene", { target: "bola" })));
  await until(() => $("#tex-size")?.value === "512");
  $("#tex-check").click();
  await until(() => $("#tex-report")?.textContent);
  check("conferir as imagens responde sem nome de ferramenta", /placa de vídeo/.test($("#tex-report").textContent) && !/_/.test($("#tex-report").textContent), $("#tex-report").textContent);
  set("#low-count", "300");
  set("#low-size", "256");
  $("#low-make").click();
  check("avisa que está fazendo", $("#low-make").disabled);
  await until(() => $("#outliner [data-name=bola_leve]") && $("#toast").textContent.includes("Pronto"), 20000);
  check("faz a versão leve com o detalhe", $("#toast").textContent.includes("ao lado da original"), $("#toast").textContent);
  check("a leve fica escolhida, com imagens de 256", (await text("get_selection")).includes("bola_leve") && (await text("describe_scene", { target: "bola_leve" })).includes("imagens de 256x256"));
  await until(() => window.__content.getObjectByName("bola_leve")?.material.normalMap);
  const low = window.__content.getObjectByName("bola_leve");
  check("a janela mostra o relevo assado", low?.material.normalMap && low.geometry.getAttribute("tangent") && low.material.normalScale.y > 0);

  return checks;
})();
