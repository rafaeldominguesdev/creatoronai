// Quanto texto o app devolve pra IA. Cada caractere gasta a cota da pessoa, então os números têm teto.
// Com MEDIR=1 só mostra os números, sem conferir.
import assert from "node:assert/strict";
import { connect } from "./helpers.js";

const { client, must } = await connect();
const only = Boolean(process.env.MEDIR);
const sizes: Record<string, number> = {};

const { tools } = await client.listTools();
sizes["lista de ferramentas"] = tools.reduce((n, t) => n + JSON.stringify({ name: t.name, description: t.description, inputSchema: t.inputSchema }).length, 0);
if (only) for (const t of [...tools].sort((a, b) => JSON.stringify(b).length - JSON.stringify(a).length)) console.log(`  ${t.name}: descrição ${t.description?.length}, schema ${JSON.stringify(t.inputSchema).length}`);

const change = async (label: string, tool: string, args: Record<string, unknown>) => {
  const text = await must(tool, args);
  sizes[`resposta: ${label}`] = text.length;
  return text;
};

// Ponte de 40 tábuas com uma pessoa em cima, e quatro coisas que não podem sumir da lista.
await must("add_group", { name: "ponte" });
for (const z of [-1, 1]) await must("add_shape", { name: `viga${z}`, parent: "ponte", shape: { type: "box", width: 12, height: 0.2, depth: 0.2 }, position: [0, 0, z], color: "#5e3a1c" });
await change("add_shape", "add_shape", { name: "tabua", parent: "ponte", shape: { type: "box", width: 0.25, height: 0.06, depth: 2.2 }, position: [-5.85, 0.13, 0], color: "#a8743f" });
await change("duplicate_object com count", "duplicate_object", { name: "tabua", count: 39, step: [0.3, 0, 0] });
for (const [i, z] of [-1, 1].entries()) {
  await must("add_shape", { name: `poste${i}`, parent: "ponte", shape: { type: "cylinder", radiusTop: 0.06, radiusBottom: 0.06, height: 1.2 }, position: [-5.8, 0.7, z], color: "#5e3a1c" });
  await must("duplicate_object", { name: `poste${i}`, count: 9, step: [1.28, 0, 0] });
}
await change("add_prefab", "add_prefab", { kind: "person", name: "ana", position: [0.15, 0.16, 0] });
await change("update_object posição", "update_object", { name: "tabua_17", position: [-0.75, 0.4, 0] });
await change("update_object cor", "update_object", { name: "tabua_9", color: "#ff0000" });
await change("update_object rest_on", "update_object", { name: "ana", rest_on: "ponte" });
await must("select_object", { name: "tabua_30" });
const bridge = await must("describe_scene");
sizes["cena: ponte e pessoa"] = bridge.length;
sizes["cena: ponte, target"] = (await must("describe_scene", { target: "ponte" })).length;
await change("update_shape", "update_shape", { name: "viga1", changes: { height: 0.3 } });
await change("set_modifiers", "set_modifiers", { name: "viga1", modifiers: [{ type: "bevel", width: 0.02 }] });
await change("apply_modifiers", "apply_modifiers", { name: "viga1" });
await change("set_smart_material", "set_smart_material", { name: "viga1", preset: "old_wood" });
await change("add_light", "add_light", { type: "point", name: "lampada", position: [0, 3, 0], power: 8 });
await change("update_light", "update_light", { name: "lampada", power: 12 });
await change("transform_objects", "transform_objects", { names: ["ana"], move: [1, 0, 0] });
await change("mirror", "mirror", { name: "lampada", newName: "lampada2" });
await change("add_group", "add_group", { name: "extra" });
await change("group_objects", "group_objects", { names: ["lampada", "lampada2"], newName: "luzes" });
await change("add_ready_animation", "add_ready_animation", { target: "ana", kind: "jump" });
await change("pose_ik", "pose_ik", { target: "ana", animation: "aceno", goals: [{ limb: "right_hand", at: [1.3, 1.6, 0.3] }] });
await change("delete_object", "delete_object", { name: "extra" });
await change("undo", "undo", {});
await change("redo", "redo", {});
await must("select_object", { name: "" });

await must("clear_scene");
await must("add_prefab", { kind: "terrain", name: "terreno" });
const forest = { items: [{ what: "tree", count: 60 }, { what: "rock", count: 30 }, { what: "bush", count: 20 }], target: "terreno", name: "floresta" };
await change("scatter", "scatter", forest);
sizes["cena: floresta"] = (await must("describe_scene")).length;

await must("clear_scene");
await must("add_prefab", { kind: "chest", name: "bau" });
sizes["cena: baú"] = (await must("describe_scene")).length;

// Espada de 320 peças, quase todas diferentes: escamas no cabo, pedras e riscos na lâmina.
await must("clear_scene");
await must("add_group", { name: "espada" });
await must("add_shape", { name: "lamina", parent: "espada", shape: { type: "box", width: 0.08, height: 1, depth: 0.015 }, position: [0, 0.8, 0], color: "#c8ccd4", metalness: 1, roughness: 0.2 });
await must("add_group", { name: "cabo", parent: "espada" });
for (let i = 0; i < 319; i++) {
  const [ring, step] = [Math.floor(i / 16), i % 16];
  const a = (step / 16) * Math.PI * 2;
  await must("add_shape", { name: i < 200 ? `escama_${i + 1}` : `enfeite_${i + 1}`, parent: i < 200 ? "cabo" : "espada", shape: { type: i % 3 ? "box" : "sphere", ...(i % 3 ? { width: 0.01 + (i % 7) * 0.001, height: 0.012, depth: 0.004 } : { radius: 0.004 + (i % 5) * 0.0005, segments: 6 }) }, position: [Math.cos(a) * 0.02, ring * 0.013, Math.sin(a) * 0.02], color: `#${(0x806040 + i * 257).toString(16)}` });
}
const sword = await must("describe_scene");
sizes["cena: espada de 320 peças"] = sword.length;
await change("add_shape com 320 peças", "add_shape", { shape: { type: "sphere" } });

console.log(Object.entries(sizes).map(([k, v]) => `${k}: ${v}`).join("\n"));
if (only) console.log(`\n${bridge}\n\n${sword}`);
else {
  // Tetos com uns 10% de folga sobre o medido em 23/12/2026 (antes: lista 110 mil, ponte 17 mil, floresta 56 mil, espada 58 mil).
  // Passou do teto? Corte texto antes de aumentar o número.
  const scenes: Record<string, number> = { "lista de ferramentas": 90000, "cena: ponte e pessoa": 3100, "cena: floresta": 1600, "cena: baú": 1700, "cena: espada de 320 peças": 1800, "cena: ponte, target": 11500, "resposta: scatter": 350 };
  for (const [k, v] of Object.entries(sizes)) {
    const most = scenes[k] ?? 220;
    assert.ok(v <= most, `${k} tem ${v} caracteres e o teto é ${most}`);
  }
  for (const t of tools) assert.ok(JSON.stringify(t).length < 8500, `${t.name} tem ${JSON.stringify(t).length} caracteres de descrição e schema`);
}
await client.close();
console.log("ok: quanto texto a IA recebe");
