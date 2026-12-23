// Edição de malha pela IA: extrudar, deformar, subdividir, relevo, alisar, simplificar.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { connect, validate } from "./helpers.js";

const { client, must, mustFail, shoot } = await connect();
const tris = (text: string, name: string) => Number(new RegExp(`- ${name.replace(".", "\\.")} \\([^)]*\\).* ([\\d.]+) triângulos`).exec(text)![1].replace(/\./g, ""));

// Pedra: esfera low-poly, subdividida e com relevo.
await must("add_shape", { name: "pedra", shape: { type: "sphere", radius: 0.5, segments: 10 }, color: "#8a8f96", roughness: 0.95, flat: true, position: [-1.4, 0.45, 0], scale: [1.3, 0.8, 1] });
const before = tris(await must("describe_scene", { levels: 99 }), "pedra");
await must("subdivide", { name: "pedra", levels: 2, smooth: true });
const after = tris(await must("describe_scene", { levels: 99 }), "pedra");
assert.ok(after >= before * 15, `subdividir 2x deveria multiplicar os triângulos (${before} -> ${after})`);
await must("add_detail", { name: "pedra", amount: 0.08, frequency: 2.5, octaves: 5, seed: 7 });
assert.match(await must("describe_scene", { levels: 99 }), /pedra \(malha editada de sphere\)/);

// Caixa com botão saindo em cima e buraco na frente.
await must("add_shape", { name: "bloco", shape: { type: "box", width: 0.8, height: 0.6, depth: 0.8 }, color: "#c9a26b", roughness: 0.7, flat: true, position: [0, 0.3, 0] });
const up = await must("extrude_faces", { name: "bloco", direction: [0, 1, 0], distance: 0.15, inset: 0.5 });
assert.match(up, /2 face\(s\) de "bloco" puxadas pra fora 0.15 m/);
const box = /bloco \(malha editada de box\).*tamanho \[([\d.]+), ([\d.]+), ([\d.]+)\]/.exec(await must("describe_scene", { levels: 99 }))!;
assert.equal(Number(box[2]), 0.75, "o bloco deveria crescer 0.15 m pra cima");
await must("extrude_faces", { name: "bloco", direction: [0, 0, 1], distance: -0.12, inset: 0.6 });
await mustFail("extrude_faces", { name: "bloco", direction: [0, -1, 0], angle: 1, min: [5, 5, 5], max: [6, 6, 6], distance: 0.1 }, "Nenhuma face");
await mustFail("extrude_faces", { name: "bloco", distance: 0.1 }, "Diga quais faces");

// Morro: placa subdividida e puxada pra cima no meio.
await must("add_shape", { name: "chao", shape: { type: "box", width: 2, height: 0.05, depth: 2 }, color: "#6f8f4e", flat: false, position: [1.6, 0.025, 0] });
await must("subdivide", { name: "chao", levels: 3, smooth: false });
const pulled = await must("deform_mesh", { name: "chao", center: [1.6, 0.05, 0], radius: 0.8, offset: [0, 0.5, 0] });
assert.match(pulled, /vértices de "chao" puxados/);
const hill = /chao \(malha editada de box\).*tamanho \[[\d.]+, ([\d.]+),/.exec(await must("describe_scene", { levels: 99 }))!;
assert.ok(Number(hill[1]) > 0.5, `o morro deveria subir (altura ${hill[1]})`);
await must("smooth_mesh", { name: "chao", iterations: 2 });

// Simplificar e limite de polígonos.
const big = tris(await must("describe_scene", { levels: 99 }), "pedra");
await must("simplify_mesh", { name: "pedra", ratio: 0.3 });
const small = tris(await must("describe_scene", { levels: 99 }), "pedra");
assert.ok(small < big * 0.5, `simplificar deveria tirar polígonos (${big} -> ${small})`);
await must("add_shape", { name: "densa", shape: { type: "sphere", radius: 0.1, segments: 128 }, position: [0, 3, 0] });
await mustFail("subdivide", { name: "densa", levels: 5 }, "limite");
await must("delete_object", { name: "densa" });

// Desfazer volta a malha anterior (apagar a esfera densa, criar a densa, simplificar).
await must("undo");
await must("undo");
await must("undo");
assert.equal(tris(await must("describe_scene", { levels: 99 }), "pedra"), big);

await shoot("malha", { views: ["iso", "front"], width: 640, height: 640 });
const out = resolve("out/malha.glb");
await must("export_glb", { path: out });
const { numWarnings } = await validate(out);
console.log(`malha: pedra ${before} -> ${big} triângulos, simplificada pra ${small}; .glb com ${numWarnings} avisos`);

// Loft: tubo de 12 lados em 5 cortes, com as pontas fechadas e as faces pra fora, em qualquer sentido dos pontos.
for (const dir of [1, -1]) {
  const sections = [0, 1, 2, 3, 4].map((r) => Array.from({ length: 12 }, (_, i) => [r * 0.1, Math.cos((dir * i * Math.PI) / 6) * 0.2, Math.sin((dir * i * Math.PI) / 6) * 0.2]));
  await must("add_shape", { name: `tubo${dir}`, shape: { type: "loft", sections } });
  const mesh = await must("get_mesh", { name: `tubo${dir}`, direction: [0, 1, 0], angle: 20 });
  assert.match(mesh, /normal \(0, 0\.9/, "a face de cima olha pra cima");
  assert.match(await must("describe_scene", { target: `tubo${dir}` }), /tamanho \[0\.4, 0\.4, 0\.4\].*120 triângulos/s);
}
await mustFail("add_shape", { shape: { type: "loft", sections: [[[0, 0, 0], [0, 1, 0], [0, 0, 1]], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]] } }, "mesma quantidade");

// Torno com o perfil de cima pra baixo não sai do avesso.
for (const [name, points] of [["sobe", [[0, 0], [0.3, 0], [0.2, 0.5], [0, 0.5]]], ["desce", [[0, 0.5], [0.2, 0.5], [0.3, 0], [0, 0]]]] as const) {
  await must("add_shape", { name, shape: { type: "lathe", points } });
  assert.match(await must("get_mesh", { name, direction: [0, 1, 0], angle: 5 }), /centro \([^,]+, 0\.5, /, `${name}: a tampa de cima olha pra cima`);
}

await client.close();
console.log("ok: edição de malha");
