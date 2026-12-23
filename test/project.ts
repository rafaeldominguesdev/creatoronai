// Salvar e abrir projeto: a cena volta igual, dá pra desfazer, erros claros e recuperação depois de fechar sem salvar.
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "./helpers.js";

const dir = await mkdtemp(join(tmpdir(), "creatoronai-projeto-"));
process.env.CREATORONAI_USER_DATA = join(dir, "dados");

let app = await connect();
assert.match(await app.must("get_project"), /"Sem título" \(sem arquivo\), nada salvo ainda/);
await app.mustFail("save_project", {}, "ainda não tem arquivo");

// Um pouco de tudo: malha editada, textura, material inteligente, grupo, osso e animação.
await app.must("add_group", { name: "robo" });
await app.must("add_shape", { name: "corpo", parent: "robo", shape: { type: "box", width: 0.6, height: 0.8, depth: 0.4 }, position: [0, 1, 0], color: "#5a6470" });
await app.must("edit_mesh", { name: "corpo", op: "extrude", faces: [0], distance: 0.1 });
await app.must("set_texture", { name: "corpo", kind: "metal" });
await app.must("add_shape", { name: "cabeca", parent: "robo", shape: { type: "sphere", radius: 0.2 }, position: [0, 1.6, 0] });
await app.must("set_smart_material", { name: "cabeca", preset: "painted_metal" });
await app.must("add_bone", { name: "pescoco", parent: "robo", position: [0, 1.4, 0] });
await app.must("bind_to_bone", { target: "cabeca", bone: "pescoco" });
await app.must("add_animation", { name: "olhar", duration: 1, tracks: [{ bone: "pescoco", keyframes: [{ time: 0, rotation: [0, -30, 0] }, { time: 1, rotation: [0, 30, 0] }] }] });
assert.match(await app.must("get_project"), /com alterações não salvas/);
const before = await app.must("describe_scene", { levels: 99 });

await app.mustFail("save_project", { path: "relativo.creator" }, "caminho absoluto");
const saved = await app.must("save_project", { path: join(dir, "robo") });
assert.match(saved, /robo\.creator \(3 peças|robo\.creator \(\d+ peças/, saved);
assert.match(await app.must("get_project"), /"robo" .*robo\.creator\), tudo salvo/);
const file = JSON.parse(await readFile(join(dir, "robo.creator"), "utf8"));
assert.equal(file.format, "creatoronai-projeto");
assert.equal(file.animations.length, 1);

// Mudou depois de salvar: volta a ter alteração; salvar sem caminho grava no mesmo arquivo.
await app.must("update_object", { name: "corpo", position: [0, 1.1, 0] });
assert.match(await app.must("get_project"), /com alterações não salvas/);
await app.must("update_object", { name: "corpo", position: [0, 1, 0] });
assert.match(await app.must("save_project"), /robo\.creator/);

await app.must("new_project");
assert.match(await app.must("get_project"), /"Sem título" \(sem arquivo\), nada salvo ainda/);
assert.doesNotMatch(await app.must("describe_scene", { levels: 99 }), /corpo/);

assert.match(await app.must("open_project", { path: join(dir, "robo.creator") }), /Projeto aberto: .*robo\.creator \(\d+ peças, 1 animação/);
assert.equal(await app.must("describe_scene", { levels: 99 }), before, "a cena aberta tem que ser igual à salva");
assert.match(await app.must("get_project"), /tudo salvo/);

// Desfazer o abrir volta pra cena anterior (vazia).
await app.must("undo");
assert.doesNotMatch(await app.must("describe_scene", { levels: 99 }), /corpo/);
await app.must("redo");
assert.match(await app.must("describe_scene", { levels: 99 }), /corpo/);

await app.mustFail("open_project", { path: join(dir, "nao-existe.creator") }, "não encontrado");
await writeFile(join(dir, "estragado.creator"), "{ nada disso");
await app.mustFail("open_project", { path: join(dir, "estragado.creator") }, "Não é um projeto");
await writeFile(join(dir, "outro.creator"), JSON.stringify({ format: "outra-coisa" }));
await app.mustFail("open_project", { path: join(dir, "outro.creator") }, "Não é um projeto");
await app.mustFail("recover_last_scene", {}, "Não há cena");

// Fecha sem salvar: a cópia automática guarda a cena e a próxima sessão recupera.
await app.must("add_shape", { name: "nao_salvo", shape: { type: "cone", radius: 0.3, height: 0.6 } });
await new Promise((r) => setTimeout(r, process.env.CI ? 9000 : 2600));
await app.client.close();

app = await connect();
// Outra sessão aberta ao mesmo tempo, com a própria cena, não apaga a cópia da que fechou nem a de ninguém.
const other = await connect();
await other.must("add_shape", { name: "da_outra", shape: { type: "box" } });
await new Promise((r) => setTimeout(r, process.env.CI ? 9000 : 2600));
assert.match(await app.must("recover_last_scene"), /Cena recuperada \(\d+ peças\)/);
assert.match(await app.must("describe_scene", { levels: 99 }), /nao_salvo/);
assert.match(await app.must("get_project"), /"Sem título" \(sem arquivo\), com alterações não salvas/);
// Recuperou: não oferece a mesma cópia de novo. A da outra sessão só vale depois que ela fechar.
await app.mustFail("recover_last_scene", {}, "Não há cena");
await app.client.close();
await other.client.close();

console.log("ok: salvar e abrir projeto");
