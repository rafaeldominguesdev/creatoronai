// Peso, versões de longe, colisão, malhas compartilhadas e imagem comprimida.
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { connect, validate } from "./helpers.js";

const { client, must, mustFail, shoot } = await connect();
const tmp = mkdtempSync(join(tmpdir(), "creatoronai-peso-"));
const line = async (name: string) => (await must("describe_scene", { target: name })).split("\n")[0];

await must("new_project", {});
await must("add_prefab", { kind: "house", name: "casa" });
await must("set_texture", { name: "casa_paredes", kind: "brick" });
await must("add_group", { name: "g", position: [6, 1, 0], scale: [2, 2, 2] });
await must("add_shape", { name: "bola", shape: { type: "sphere", radius: 0.5, segments: 64 }, parent: "g" });
await must("add_shape", { name: "arco", shape: { type: "box", width: 3, height: 3, depth: 0.5 }, position: [12, 1.5, 0] });
await must("add_shape", { name: "vao", shape: { type: "box", width: 1, height: 2, depth: 2 }, position: [12, 0.9, 0] });
await must("combine", { name: "arco", with: "vao", op: "subtract" });
await must("add_shape", { name: "fantasma", shape: { type: "box", width: 1, height: 1, depth: 1 }, position: [20, 0.5, 0] });
await must("set_smart_material", { name: "fantasma", preset: "rusty_iron" });

// Versões de longe
const lod = await must("set_lod", { name: "casa", levels: 2 });
assert.match(lod, /De perto: 132 triângulos, 7 desenho.*nível 2 a partir de [\d.]+ m: \d+ triângulos, 1 desenho/, lod);
await mustFail("set_lod", { name: "casa", distance: 50, hide_at: 20 }, "hide_at");
await mustFail("set_lod", { name: "casa_porta" }, "já tem versões de longe");

// Colisão
assert.match(await must("set_collision", { names: ["casa"], each: true }), /casa_paredes: caixa/);
assert.match(await must("set_collision", { names: ["bola"] }), /bola: esfera/);
assert.match(await must("set_collision", { names: ["arco"], shape: "mesh" }), /arco: .*triângulos/);

// Contagem e fotos sem colisão nem níveis; com collision true, muda.
const stats = (await must("describe_scene", { levels: 99 })).split("\n").find((l) => /triângulos/.test(l) && !l.startsWith(" ") && !l.startsWith("-"));
await shoot("jogo", { views: ["iso"], width: 900, height: 600 });
await shoot("jogo-colisao", { views: ["iso"], width: 900, height: 600, collision: true });
await shoot("jogo-longe", { views: ["iso"], width: 900, height: 600, lod: 2 });

// Sobrevive a duplicar, desfazer, salvar e abrir.
await must("duplicate_object", { name: "bola", newName: "bola2", position: [2, 0, 0] });
assert.match(await line("bola2"), /colisão auto/);
await must("set_collision", { names: ["bola"], shape: "none" });
assert.doesNotMatch(await line("bola"), /colisão/);
await must("undo", {});
assert.match(await line("bola"), /colisão auto/);
await must("save_project", { path: join(tmp, "jogo.creator") });
await must("new_project", {});
await must("open_project", { path: join(tmp, "jogo.creator") });
assert.match(await line("casa"), /2 versão\(ões\) de longe/);
assert.match(await line("casa_paredes"), /colisão auto/);
assert.match(await line("bola2"), /colisão auto/);
await must("delete_object", { name: "bola2" });

// Exportar: normal, leve e com imagem comprimida.
const names = (j: any) => (j.nodes as { name?: string }[]).map((n) => n.name ?? "");
await must("export_glb", { path: join(tmp, "png.glb") });
await must("export_glb", { path: join(tmp, "leve.glb"), light: true });
await must("export_glb", { path: resolve("out/jogo.glb"), textures: "webp" });
for (const f of [join(tmp, "png.glb"), join(tmp, "leve.glb"), resolve("out/jogo.glb")]) {
  const { json } = await validate(f);
  assert.ok(names(json).includes("casa_LOD2") && (f.includes("leve") || names(json).includes("casa_LOD1")), `${f}: faltam níveis: ${names(json).join()}`);
  assert.ok(names(json).some((n) => /bola.*-convcolonly$/.test(n)) && names(json).some((n) => /arco.*-colonly$/.test(n)), `${f}: faltam colisões`);
  assert.ok(existsSync(f.replace(".glb", ".tscn")), `${f}: falta o .tscn`);
}
const [png, webp] = [statSync(join(tmp, "png.glb")).size, statSync(resolve("out/jogo.glb")).size];
assert.ok(webp < png * 0.4, `webp ${webp} x png ${png}`);

// Sem versões de longe, não sai .tscn; e peças iguais dividem a mesma malha no arquivo.
await must("new_project", {});
for (let i = 0; i < 5; i++) await must("add_shape", { name: `pino${i}`, shape: { type: "sphere", segments: 64 }, position: [i * 2, 1, 0], color: i % 2 ? "#ff0000" : "#00ff00" });
await must("export_glb", { path: join(tmp, "iguais.glb") });
assert.ok(!existsSync(join(tmp, "iguais.tscn")));
const same = (await validate(join(tmp, "iguais.glb"))).json;
const used = new Set(same.meshes.flatMap((m: any) => m.primitives.map((p: any) => p.attributes.POSITION)));
assert.equal(used.size, 1, "as cinco bolas deviam dividir a malha");

// Raio-x: mede, lista os consertos e o conserto funciona.
const w = JSON.parse(await must("check_weight", { json: true, target: "pino0" }));
assert.equal(w.triangles, 3968);
const all = JSON.parse(await must("check_weight", { json: true }));
assert.equal(all.draws, 5);
await must("subdivide", { name: "pino0", levels: 2 }).catch(() => must("subdivide", { name: "pino0" }));
const heavy = JSON.parse(await must("check_weight", { json: true }));
assert.equal(heavy.heaviest[0].name, "pino0");
const fix = heavy.fixes.find((f: any) => f.tool === "simplify_mesh" && f.args.name === "pino0");
assert.ok(fix, JSON.stringify(heavy.fixes));
await must(fix.tool, fix.args);
const after = JSON.parse(await must("check_weight", { json: true }));
assert.ok(after.triangles < heavy.triangles * 0.6, `${heavy.triangles} -> ${after.triangles}`);
await must("new_project", {});
await mustFail("check_weight", {}, "vazia");

await client.close();
console.log(`ok: otimização (${stats?.trim() ?? ""}; imagem comprimida ${Math.round((webp / png) * 100)}% do tamanho)`);
