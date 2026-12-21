// Tropeços vistos em sessões reais do Claude Code: cada bloco segura uma correção.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "./helpers.js";

const dir = await mkdtemp(join(tmpdir(), "creatoronai-uso-"));
const { client, must, mustFail } = await connect();

// A resposta de cada mudança fala só da peça mexida e do total, não da cena inteira.
await must("add_group", { name: "bau" });
for (let i = 0; i < 12; i++) await must("add_shape", { name: `tabua_${i}`, parent: "bau", shape: { type: "box", width: 1, height: 0.1, depth: 0.03 }, position: [0, 0.05 + i * 0.1, 0] });
const added = await must("add_shape", { name: "rebite", parent: "bau", shape: { type: "sphere", radius: 0.02 }, position: [0, 0.5, 0.03] });
assert.match(added, /^"rebite" criado\.\n- rebite \(sphere\).*tamanho/);
assert.match(added, /Cena inteira: 13 peças, [\d.]+ triângulos, tamanho \[1, 1\.2,/);
assert.doesNotMatch(added, /tabua_/, "as outras peças não voltam na resposta");
for (const [tool, args] of [
  ["update_object", { name: "rebite", position: [0.1, 0.5, 0.03] }],
  ["update_shape", { name: "rebite", changes: { radius: 0.03 } }],
  ["duplicate_object", { name: "rebite", newName: "rebite_b" }],
  ["add_bone", { name: "dobradica", parent: "bau" }],
  ["delete_object", { name: "rebite_b" }],
] as const) assert.doesNotMatch(await must(tool, args), /tabua_/, tool);

// describe_scene de um grupo só.
await must("add_group", { name: "outro" });
const only = await must("describe_scene", { target: "bau" });
assert.match(only, /tabua_11/);
assert.doesNotMatch(only, /outro/);
await mustFail("describe_scene", { target: "nada" }, "Não existe objeto");

// Modelo da biblioteca já responde com o tamanho.
assert.match(await must("add_prefab", { kind: "pine", position: [3, 0, 0] }), /^Criado "pinheiro" \(Pinheiro\)\.\n- pinheiro \(grupo\).*tamanho \[/);

// Sem janela aberta, pôr material inteligente não monta a cena: responde na hora.
const t0 = Date.now();
await must("set_smart_material", { name: "bau", preset: "old_wood" });
const ms = Date.now() - t0;
assert.ok(ms < 500, `set_smart_material sem janela levou ${ms} ms`);

// Salvar em pasta que ainda não existe cria a pasta, como o export_glb.
const file = join(dir, "nova", "pasta", "bau.creator");
await must("save_project", { path: file });
assert.ok(existsSync(file));

await client.close();
await rm(dir, { recursive: true, force: true });
console.log("ok: tropeços de uso real");
