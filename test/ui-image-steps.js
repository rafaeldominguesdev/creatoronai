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
  const file = decodeURIComponent(new URL("../out/ui-imagem.png", location.href).pathname);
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
  check("soltar a imagem em cima da peça põe a cor", (await text("describe_scene")).includes("imagem em cor 128x64"));
  check("o painel mostra o encaixe", $("#img-fit") && $("#img-choose").textContent.includes("Trocar"));
  set("#img-fit", "repeat");
  await until(() => $("#img-size"));
  set("#img-size", "0.5");
  await wait(300);
  set("#img-turn", "45");
  await wait(300);
  check("tamanho e giro pelo painel", /repete a cada 0\.5 m, giro 45°/.test(await text("describe_scene")), await text("describe_scene"));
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
  check("tirar as imagens devolve a cor", !(await text("describe_scene")).includes("repete a cada"));

  return checks;
})();
