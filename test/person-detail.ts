// Pessoa em três detalhes: peso de cada um, expressões e pele em todos, e a troca de detalhe numa pessoa já animada.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { connect, validate } from "./helpers.js";

const { client, must, mustFail, shoot } = await connect();
const limits = { mobile: [2800, 4000], normal: [7000, 10000], high: [15000, 17000] } as const;
const faces = ["piscar", "sorrir", "triste", "bravo", "surpreso", "boca_aberta"];
const seen: string[] = [];
const draws = (json: any) => json.meshes.reduce((n: number, m: any) => n + m.primitives.length, 0);
for (const [detail, [low, high]] of Object.entries(limits)) {
  await must("new_project");
  await must("add_prefab", { kind: "person", look: { detail } });
  const file = resolve(`out/pessoa-${detail}.glb`);
  await must("export_glb", { path: file });
  const { json, info } = await validate(file);
  assert.ok(info.totalTriangleCount >= low && info.totalTriangleCount <= high, `${detail}: ${info.totalTriangleCount} triângulos`);
  assert.deepEqual([...new Set(json.meshes.flatMap((m: any) => m.extras?.targetNames ?? []))].sort(), [...faces].sort(), detail);
  assert.deepEqual(json.animations.map((a: any) => a.name), ["idle-loop", "walk-loop", "run-loop"]);
  assert.ok(!JSON.stringify(json.nodes).includes('"look"') && !JSON.stringify(json.nodes).includes('"part"') && !JSON.stringify(json.nodes).includes("#d9a27c"), "a receita não vai pro arquivo");
  const w = JSON.parse(await must("check_weight", { json: true, target: "pessoa" }));
  assert.equal(w.draws, draws(json), "check_weight conta os mesmos desenhos do arquivo");
  const fix = w.fixes.find((f: any) => f.tool === "set_person_detail");
  assert.equal(Boolean(fix), detail !== "mobile", `${detail}: ${JSON.stringify(w.fixes)}`);
  assert.ok(!w.fixes.some((f: any) => f.tool === "simplify_mesh"), JSON.stringify(w.fixes));
  seen.push(`${detail} ${info.totalTriangleCount} triângulos, ${w.draws} desenhos, ${Math.round(statSync(file).size / 1024)} KB, celular ${w.notes.mobile.note}`);
}

// Trocar o detalhe não mexe em cor, animação, expressão, osso nem no que foi editado à mão.
await must("new_project");
await must("add_prefab", { kind: "person", name: "ana", position: [1, 0, 0], look: { detail: "high", height: 1.6 } });
await must("update_object", { name: "ana_camisa", color: "#2266aa" });
await must("shape_key", { name: "ana", key: "sorrir", value: 0.5 });
await must("deform_mesh", { name: "ana_cabelo", op: "taper", amount: 0.2 }).catch(() => must("simplify_mesh", { name: "ana_cabelo", ratio: 0.9 }));
await must("duplicate_object", { name: "ana", newName: "bia", position: [2, 0, 0] });
const fix = JSON.parse(await must("check_weight", { json: true, target: "ana" })).fixes.find((f: any) => f.tool === "set_person_detail");
const said = await must(fix.tool, fix.args);
assert.match(said, /mobile .*Ficaram como estavam, porque foram editadas: ana_cabelo\./, said);
const scene = await must("describe_scene", { levels: 99 });
assert.match(scene, /- ana_camisa .*cor #2266aa.* 304 triângulos/);
assert.match(scene, /- bia_camisa .*cor #2266aa.* 1\.728 triângulos/, "a cópia não muda");
assert.match(scene, /- ana_boca .*sorrir 0\.5/);
assert.match(scene, /^- walk: /m);
assert.match(await must("set_person_detail", { name: "bia_boca", detail: "normal" }), /"bia" no detalhe normal/);
await must("undo");
assert.match(await must("describe_scene", { levels: 99 }), /- bia_camisa .* 1\.728 triângulos/);
await must("save_project", { path: resolve("out/detalhes.creator") });
await must("new_project");
await must("open_project", { path: resolve("out/detalhes.creator") });
assert.match(await must("set_person_detail", { name: "ana", detail: "normal" }), /"ana" no detalhe normal/);
assert.match(await must("describe_scene", { levels: 99 }), /- ana_boca .*sorrir 0\.5/);
await must("export_glb", { path: resolve("out/detalhes.glb") });
await validate(resolve("out/detalhes.glb"));
await must("add_shape", { name: "cubo", shape: { type: "box" } });
await mustFail("set_person_detail", { name: "cubo", detail: "mobile" }, "não é uma pessoa");

// De longe: uma malha só, com os mesmos ossos, ligada no .tscn.
await must("new_project");
await must("add_prefab", { kind: "person" });
await mustFail("set_lod", { name: "pessoa_pele" }, "personagem inteiro");
const far = await must("set_lod", { name: "pessoa", levels: 2 });
assert.match(far, /nível 1 a partir de [\d.]+ m: [\d.]+ triângulos, 1 desenho.*nível 2 .* 1 desenho/, far);
await shoot("pessoa-longe", { views: ["right"], animation: "run", time: 0.12, lod: 1, height: 700 });
await must("export_glb", { path: resolve("out/pessoa-longe.glb") });
const { json } = await validate(resolve("out/pessoa-longe.glb"));
assert.equal(json.nodes.filter((n: any) => /_LOD[12]$/.test(n.name) && n.skin !== undefined).length, 2, "os níveis têm esqueleto");
assert.match(readFileSync(resolve("out/pessoa-longe.tscn"), "utf8"), /name="pessoa_hips_LOD1" parent="pessoa\/Skeleton3D"/);
await client.close();
console.log(`ok: detalhes da pessoa (${seen.join("; ")})`);
