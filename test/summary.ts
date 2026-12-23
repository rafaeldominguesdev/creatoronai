// A lista resumida da cena: junta o que é igual e nunca esconde o que foge do padrão, tem defeito ou está selecionado.
import assert from "node:assert/strict";
import { connect } from "./helpers.js";

const { client, must } = await connect();
const lines = async () => (await must("describe_scene")).split("\n");
const own = (list: string[], name: string) => list.find((l) => l.trimStart().startsWith(`- ${name} (`) && !/ (iguais|parecidos)\)/.test(l));
const box = (name: string, extra: Record<string, unknown> = {}, size = [1, 1, 1]) => must("add_shape", { name, shape: { type: "box", width: size[0], height: size[1], depth: size[2] }, ...extra });

// Fila inteira numa linha, com o bastante pra saber onde está cada uma.
await box("tabua", {}, [0.25, 0.06, 2]);
await must("duplicate_object", { name: "tabua", count: 39, step: [0.3, 0, 0] });
let list = await lines();
assert.match(list[0], /^- tabua a tabua_39 \(40 box iguais\) em fila de pos \[0, 0, 0\] a \[11\.7, 0, 0\], passo \[0\.3, 0, 0\]/);
assert.match(list.join("\n"), /Detalhe: target .* levels 99/);
assert.equal((await must("describe_scene", { levels: 99 })).match(/^- tabua/gm)!.length, 40, "levels traz peça por peça");

// Fora do lugar, girada, de outra cor, de outro tamanho e selecionada: cada uma na própria linha.
await must("update_object", { name: "tabua_7", position: [2.1, 0.2, 0] });
await must("update_object", { name: "tabua_12", rotation: [0, 0, 20] });
await must("update_object", { name: "tabua_20", color: "#ff0000" });
await must("update_shape", { name: "tabua_25", changes: { depth: 5 } });
await must("select_object", { name: "tabua_30" });
list = await lines();
for (const [n, why] of [["tabua_7", /0\.2, 0\]/], ["tabua_12", /rot \[0, 0, 20\]/], ["tabua_20", /#ff0000/], ["tabua_25", /, 5\]/], ["tabua_30", /selecionada na janela/]] as const) assert.match(own(list, n) ?? "", why, `${n} sumiu no resumo`);
assert.match(list[0], /^- 35 box iguais entre tabua e tabua_39 em fila/);
await must("select_object", { name: "" });
assert.equal(own(await lines(), "tabua_30"), undefined, "sem seleção, volta pra fila");

// Piso em grade com um azulejo levantado, e pedras em roda com uma fora.
await must("clear_scene");
for (let i = 0; i < 48; i++) await box(`piso_${i + 1}`, { position: [i % 8, 0, Math.floor(i / 8)] }, [1, 0.1, 1]);
await must("update_object", { name: "piso_20", position: [3, 0.3, 2] });
list = await lines();
assert.match(list[0], /47 box iguais entre piso_1 e piso_48 em grade 8 x 1 x 6 .*passo \[1, 0, 1\], 1 lugar vazio/);
assert.match(own(list, "piso_20") ?? "", /0\.3, 2\]/);
await must("clear_scene");
await box("pedra", { position: [4, 0, 0] });
await must("duplicate_object", { name: "pedra", count: 23, turn: 15 });
await must("update_object", { name: "pedra_5", position: [0, 2, 4] });
list = await lines();
assert.match(list[0], /23 box iguais .*em curva/);
assert.ok(own(list, "pedra_5"));

// Floresta: árvores parecidas juntas; a que voou e a gigante aparecem.
await must("clear_scene");
await must("scatter", { items: [{ what: "tree", count: 40 }], name: "floresta", radius: 20 });
await must("update_object", { name: "arvore_3", position: [0, 90, 0] });
await must("update_object", { name: "arvore_9", scale: [7, 7, 7] });
list = await lines();
assert.match(list.join("\n"), /38 grupos parecidos entre arvore_1 e arvore_40 espalhados/);
assert.ok(own(list, "arvore_3") && own(list, "arvore_9"), list.join("\n"));

// Defeito e seleção lá no fundo de cópias iguais ou de um personagem também aparecem.
await must("clear_scene");
await must("add_prefab", { kind: "character", name: "heroi" });
await must("duplicate_object", { name: "heroi", count: 5, step: [2, 0, 0] });
list = await lines();
assert.match(list[0], /^- heroi a heroi_5 \(6 personagens iguais\) em fila/);
assert.ok(list.filter((l) => /walk/.test(l)).length <= 2, "a mesma animação em cópias é uma linha só");
await must("select_object", { name: "heroi_2_cabeca" });
assert.match((await lines()).join("\n"), /heroi_2_cabeca \(box\).*selecionada na janela, dentro de heroi_2/);
await must("select_object", { name: "" });
await box("bolsa", { parent: "heroi" }, [0.1, 0.1, 0.1]);
assert.match((await lines()).join("\n"), /- heroi \(personagem\).*não presas a osso: bolsa, esqueleto heroi_hips com 7 ossos/);
await must("delete_object", { name: "heroi_3_neck" });
list = await lines();
assert.match(own(list, "heroi_3_cabeca") ?? "", /que não existe mais.*dentro de heroi_3/, list.join("\n"));

// Grupo grande de peças todas diferentes: conta, triângulos, limites e os nomes de dentro.
await must("clear_scene");
await must("add_group", { name: "maquina" });
for (let i = 0; i < 40; i++) await box(`peca_${String.fromCharCode(97 + (i % 26))}${i < 26 ? "x" : "y"}`, { parent: "maquina", position: [i, 0, 0] }, [0.1 + i, 1, 1]);
await must("update_object", { name: "peca_cy", scale: [1, 0, 1] });
list = await lines();
assert.match(list[0], /- maquina \(grupo\).*tamanho .*dentro 40 peças com 480 triângulos: peca_ax, .* e mais 32/);
assert.match(own(list, "peca_cy") ?? "", /escala zero, não aparece, dentro de maquina/);
assert.equal(own(list, "peca_ax"), undefined);

// Desfazer conta o que mudou, sem repetir a cena.
await must("delete_object", { name: "peca_cy" });
await must("delete_object", { name: "peca_ax" });
assert.equal(await must("undo"), "Desfeito: delete_object peca_ax. Voltou à cena: peca_ax.");
assert.equal(await must("redo"), "Refeito: delete_object peca_ax. Saiu da cena: peca_ax.");
await must("update_object", { name: "peca_bx", color: "#123456" });
assert.equal(await must("undo"), "Desfeito: update_object peca_bx. Mudou: peca_bx.");

await client.close();
console.log("ok: lista resumida da cena");
