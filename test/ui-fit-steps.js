// Painel "Peças atravessadas?": acha, mostra as duas peças, conserta e aceita o que é de propósito.
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s) => document.querySelector(s);
  const all = (s) => [...document.querySelectorAll(s)];
  const text = async (tool, args = {}) => (await window.creator.invoke(tool, args)).content[0].text;
  const checks = [];
  const check = (name, ok, detail = "") => checks.push({ name, ok: Boolean(ok), detail });
  const until = async (f, ms = 8000) => {
    for (let t = 0; t < ms && !f(); t += 100) await wait(100);
    return Boolean(f());
  };
  const box = (name, [width, height, depth], position, color, parent) => text("add_shape", { name, shape: { type: "box", width, height, depth }, position, color, parent });

  await wait(1200);
  $("#btn-fit").click();
  check("cena vazia explica o que fazer", await until(() => $("#fit-panel").textContent.includes("vazia")));
  await box("chao", [5, 0.1, 4], [0, -0.05, 0], "#6b6f78");
  await box("parede", [5, 2.6, 0.15], [0, 1.3, -1.2], "#b9b2a4");
  await text("add_group", { name: "banco", position: [-0.9, 0, -0.93] });
  await box("banco_assento", [1.2, 0.08, 0.5], [0, 0.46, 0], "#8a5a34", "banco");
  for (const [i, [x, z]] of [[-0.5, -0.2], [0.5, -0.2], [-0.5, 0.2], [0.5, 0.2]].entries()) await box(`banco_pe_${i}`, [0.07, 0.42, 0.07], [x, 0.21, z], "#6d4526", "banco");
  await box("quadro", [0.7, 0.5, 0.04], [0.9, 1.6, -0.9], "#c8653a");
  await box("caixote", [0.5, 0.5, 0.5], [1.3, 0.1, 0.4], "#a7794a");
  check("a lista acompanha a cena", await until(() => all("#fit-panel [data-case]").length === 3), $("#fit-panel").textContent);
  const row = (word) => all("#fit-panel .fp-list li").find((l) => l.textContent.includes(word));
  row("banco").querySelector("[data-case]").click();
  await wait(900);
  check("clicar escolhe as duas peças", (await text("get_selection")).includes("banco") && (await text("get_selection")).includes("parede"), await text("get_selection"));
  check("o caso aberto fica marcado", row("banco").classList.contains("on"));
  row("caixote").querySelector("[data-fix]").click();
  check("Consertar tira o caso da lista", await until(() => !row("caixote") && all("#fit-panel [data-case]").length === 2), $("#fit-panel").textContent);
  check("e o caixote subiu pro chão", /caixote .*pos \[1\.3, 0\.25, 0\.4\]/.test(await text("describe_scene")), await text("describe_scene", { target: "caixote" }));
  row("quadro").querySelector("[data-ok]").click();
  check("É de propósito tira o aviso", await until(() => !row("quadro") && all("#fit-panel [data-case]").length === 1));
  row("banco").querySelector("[data-fix]").click();
  check("sem casos, diz que está tudo no lugar", await until(() => $("#fit-panel").textContent.includes("Tudo no lugar")), $("#fit-panel").textContent);
  await window.creator.invoke("undo", {});
  check("desfazer traz o caso de volta", await until(() => all("#fit-panel [data-case]").length === 1));
  await window.creator.invoke("group_objects", { names: ["parede", "banco"], newName: "canto" });
  await wait(600);
  $('#outliner [data-name="canto"]').click();
  check("grupo escolhido oferece conferir por dentro", await until(() => $('#fit-panel [data-do="inside"]')), $("#fit-panel").textContent);
  $('#fit-panel [data-do="inside"]')?.click();
  check("e acha o banco na parede lá dentro", await until(() => row("banco") && $('#fit-panel [data-do="all"]')), $("#fit-panel").textContent);
  $("#btn-weight").click();
  check("abrir outro painel fecha este", $("#fit-panel").hidden && !$("#weight-panel").hidden);
  $("#btn-fit").click();
  // O primeiro Esc fecha o tutorial, se ele estiver aberto.
  for (let i = 0; i < 2 && !$("#fit-panel").hidden; i++) document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  check("Esc fecha o painel", $("#fit-panel").hidden && $("#weight-panel").hidden);
  return checks;
})();
