// Tropeços vistos em sessões reais do Claude Code: cada bloco segura uma correção.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { connect, validate } from "./helpers.js";

const dir = await mkdtemp(join(tmpdir(), "creatoronai-uso-"));
const { client, call, must, mustFail } = await connect();

// A resposta de cada mudança fala só da peça mexida e do total, não da cena inteira.
await must("add_group", { name: "bau" });
for (let i = 0; i < 12; i++) await must("add_shape", { name: `tabua_${i}`, parent: "bau", shape: { type: "box", width: 1, height: 0.1, depth: 0.03 }, position: [0, 0.05 + i * 0.1, 0] });
const added = await must("add_shape", { name: "rebite", parent: "bau", shape: { type: "sphere", radius: 0.02 }, position: [0, 0.5, 0.03] });
assert.match(added, /^"rebite" criado: tamanho \[0\.04, 0\.04, 0\.04\] de \[-0\.02, 0\.48, 0\.01\]/);
assert.match(added, /224 triângulos, cena com 368 triângulos/);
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
assert.match(await must("add_prefab", { kind: "pine", position: [3, 0, 0] }), /^Criado "pinheiro" \(Pinheiro\): tamanho \[2\.069, 3\.1,/);

// Sem janela aberta, pôr material inteligente não monta a cena: responde na hora.
const t0 = Date.now();
await must("set_smart_material", { name: "bau", preset: "old_wood" });
const ms = Date.now() - t0;
assert.ok(ms < 1500, `set_smart_material sem janela levou ${ms} ms`);

// Salvar em pasta que ainda não existe cria a pasta, como o export_glb.
const file = join(dir, "nova", "pasta", "bau.creator");
await must("save_project", { path: file });
assert.ok(existsSync(file));

// Peça de um ponto a outro, sem a IA calcular ângulo.
await must("clear_scene");
const limits = (text: string, name: string) => {
  const m = new RegExp(`(?:- ${name} \\([^)]*\\)|"${name}" [^:]*:).*de \\[([^\\]]+)\\] a \\[([^\\]]+)\\]`).exec(text)!;
  return [m[1], m[2]].map((p) => p.split(",").map(Number));
};
const near = (a: number, b: number, tol: number, msg: string) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} longe de ${b}`);
const rope = await must("add_shape", { name: "corda", shape: { type: "cylinder", radiusTop: 0.01, radiusBottom: 0.01 }, from: [-1.3, 0, 2], to: [0, 1.6, 1.3] });
const [lo, hi] = limits(rope, "corda");
[-1.3, 0, 1.3].forEach((v, i) => near(lo[i], v, 0.02, "corda, canto de baixo"));
[0, 1.6, 2].forEach((v, i) => near(hi[i], v, 0.02, "corda, canto de cima"));
const down = await must("add_shape", { name: "estaca", shape: { type: "cone", radius: 0.05 }, from: [0, 1, 0], to: [0, 0, 0] });
assert.match(down, /tamanho \[[\d.]+, 1,/);
await mustFail("add_shape", { shape: { type: "sphere" }, from: [0, 0, 0], to: [0, 1, 0] }, "valem pra box");
await mustFail("add_shape", { shape: { type: "box" }, from: [0, 0, 0] }, "andam juntos");

// Cópias em círculo e em fila numa chamada só.
await must("clear_scene");
await must("add_group", { name: "fogueira", position: [5, 0, 0] });
await must("add_shape", { name: "pedra_0", parent: "fogueira", shape: { type: "box", width: 0.1, height: 0.1, depth: 0.2 }, position: [1, 0, 0] });
const ring = await must("duplicate_object", { name: "pedra_0", count: 7, turn: 45 });
assert.match(ring, /^7 cópia\(s\) de "pedra_0": pedra_1 a pedra_7\./);
const wheel = await must("describe_scene", { levels: 99 });
assert.match(wheel, /pedra_4 \(box\) pos \[-1, 0, 0\]/);
assert.match(wheel, /pedra_2 \(box\) pos \[0, 0, -1\]/);
await must("add_shape", { name: "poste", shape: { type: "box", width: 0.1, height: 1, depth: 0.1 }, position: [0, 0.5, 3] });
await must("duplicate_object", { name: "poste", count: 3, step: [0.5, 0, 0] });
assert.match(await must("describe_scene", { levels: 99 }), /poste_3 \(box\) pos \[1\.5, 0\.5, 3\]/);
await mustFail("duplicate_object", { name: "poste", count: 3 }, "diga o espaçamento");

// A cópia de um grupo troca o nome do grupo no começo dos nomes de dentro.
await must("add_group", { name: "tronco_1" });
await must("add_shape", { name: "tronco_1_casca", parent: "tronco_1", shape: { type: "cylinder" } });
await must("duplicate_object", { name: "tronco_1", newName: "tronco_2", position: [2, 0, 0] });
assert.match(await must("describe_scene", { target: "tronco_2" }), /- tronco_2_casca \(cylinder\)/);

// Apoiar no terreno: a base encosta no chão, mesmo com relevo; se não dá, nada fica pela metade.
await must("clear_scene");
await must("add_prefab", { kind: "terrain", seed: 3 });
await must("add_shape", { name: "marco", shape: { type: "box", width: 0.02, height: 1, depth: 0.02 }, position: [2, 9, 2], rest_on: "terreno" });
const ground = limits(await must("describe_scene", { levels: 99 }), "marco")[0][1];
const pine = await must("add_prefab", { kind: "pine", position: [2, 50, 2], rest_on: "terreno" });
near(limits(pine, "pinheiro")[0][1], ground, 0.02, "base do pinheiro");
assert.ok(ground < 1 && ground > -1);
const before = await must("describe_scene", { levels: 99 });
await mustFail("add_prefab", { kind: "pine", position: [40, 0, 0], rest_on: "terreno" }, "não passa por ali");
await mustFail("update_object", { name: "marco", position: [40, 0, 0], rest_on: "terreno" }, "não passa por ali");
assert.equal(await must("describe_scene", { levels: 99 }), before, "erro no meio volta a cena");
await must("undo");
assert.doesNotMatch(await must("describe_scene", { levels: 99 }), /pinheiro/, "o erro não estraga o desfazer");

// Pedra da biblioteca encosta no chão em qualquer variação.
await must("clear_scene");
for (let seed = 1; seed <= 4; seed++) near(limits(await must("add_prefab", { kind: "rock", name: `rocha${seed}`, seed }), `rocha${seed}`)[0][1], -0.03, 0.001, `pedra ${seed}`);

// Luz própria e transparência vão no .glb.
await must("clear_scene");
await must("add_shape", { name: "chama", shape: { type: "cone" }, color: "#ff8800", emissive: "#ff6600" });
assert.match(await must("describe_scene", { target: "chama" }), /luz própria #ff6600/);
await must("add_shape", { name: "vidro", shape: { type: "box" }, position: [2, 0, 0] });
await must("update_object", { name: "vidro", opacity: 0.4 });
assert.match(await must("describe_scene", { target: "vidro" }), /opacidade 0\.4/);
const glb = join(dir, "luz.glb");
await must("export_glb", { path: glb });
const { json } = await validate(glb);
assert.ok(json.materials.some((m: any) => m.emissiveFactor?.[0] === 1), "emissiveFactor no .glb");
assert.ok(json.materials.some((m: any) => m.alphaMode === "BLEND"), "transparência no .glb");

// Cena larga e baixa ocupa a foto, e a grade não risca um chão feito em y=0.
await must("clear_scene");
await must("add_shape", { name: "piso", shape: { type: "box", width: 3, height: 0.05, depth: 3 }, position: [0, -0.025, 0], color: "#ffffff" });
const shot = await call("render_view", { views: ["iso"], width: 400, height: 400 });
const px = pixels(Buffer.from(shot.content[1].data!, "base64"));
const row = Array.from({ length: 400 }, (_, x) => px(x, 200));
const lit = row.filter((v) => v > 110);
assert.ok(lit.length > 330, `o piso ocupa ${lit.length} de 400 pixels de largura`);
const middle = row.slice(100, 300);
assert.ok(Math.max(...middle) - Math.min(...middle) < 25, `a grade risca o piso (${Math.min(...middle)} a ${Math.max(...middle)})`);

// Tamanho de peça girada é o de verdade (um cilindro girado em Y continua com o mesmo diâmetro).
await must("clear_scene");
await must("add_group", { name: "giro", rotation: [0, 25, 0] });
const base = await must("add_shape", { name: "base", parent: "giro", shape: { type: "cylinder", radiusTop: 0.5, radiusBottom: 0.5, height: 0.1, segments: 64 } });
const [b0, b1] = limits(base, "base");
near(b1[0] - b0[0], 1, 0.01, "diâmetro da base girada");

// Lista resumida de uma cena grande.
await must("clear_scene");
await must("add_prefab", { kind: "house" });
const brief = await must("describe_scene", { levels: 0 });
assert.match(brief, /- casa \(grupo\).*, 7 dentro/);
assert.doesNotMatch(brief, /casa_paredes/);
assert.match(await must("describe_scene", { levels: 1 }), /casa_paredes/);

// Virar a frente pra outro objeto, também dentro de um grupo girado.
await must("clear_scene");
await must("add_shape", { name: "fogo", shape: { type: "sphere", radius: 0.2 }, position: [3, 0, 3] });
assert.match(await must("add_prefab", { kind: "chest", face_to: "fogo" }), /rot \[0, 45, 0\]/);
await must("add_group", { name: "giro", rotation: [0, 30, 0] });
await must("add_shape", { name: "seta", parent: "giro", shape: { type: "box" } });
assert.match(await must("update_object", { name: "seta", face_to: [5, 0, 0] }), /rot \[0, 60, 0\]/);
await mustFail("update_object", { name: "seta", face_to: [0, 4, 0] }, "em cima do ponto");

// Exportar juntando: 12 peças de 2 materiais viram 2 malhas, com os mesmos triângulos; o objeto vizinho não se mistura.
await must("new_project", { discard: true });
await must("add_group", { name: "cerca", position: [1, 0, 0], rotation: [0, 30, 0] });
for (let i = 0; i < 12; i++) await must("add_shape", { name: `t${i}`, parent: "cerca", shape: { type: "box", width: 0.1, height: 1, depth: 0.1 }, position: [i * 0.2, 0.5, 0], color: i % 2 ? "#884422" : "#eeeeee" });
await must("add_shape", { name: "vaso", shape: { type: "box" }, color: "#884422", position: [-3, 0.5, 0] });
const solto = join(dir, "solto.glb");
const junto = join(dir, "junto.glb");
await must("export_glb", { path: solto });
await must("export_glb", { path: junto, light: true });
const [a1, a2] = [await validate(solto), await validate(junto)];
assert.equal(a1.json.nodes.filter((n: any) => n.mesh !== undefined).length, 13);
assert.equal(a1.json.meshes.length, 3, "peças iguais dividem a malha: ripa clara, ripa escura e vaso");
assert.equal(a2.json.meshes.length, 3, "2 malhas da cerca e o vaso");
// O validador conta cada malha uma vez; aqui conta cada vez que ela aparece.
const drawn = (j: any) => j.nodes.filter((n: any) => n.mesh !== undefined).reduce((sum: number, n: any) => sum + j.meshes[n.mesh].primitives.reduce((t: number, p: any) => t + j.accessors[p.indices ?? p.attributes.POSITION].count / 3, 0), 0);
assert.equal(drawn(a2.json), drawn(a1.json));
assert.match(await must("describe_scene", { levels: 99 }), /t11/, "a cena no app continua com as peças");
// Faces escondidas: caixas iguais empilhadas perdem as 4 do encosto; a enterrada some; atrás de vidro nada some; a só encostada em parte fica.
const caixa = (name: string, y: number, w: number, o: object = {}) => must("add_shape", { name, parent: "pilha", shape: { type: "box", width: w, height: 1, depth: w }, position: [0, y, 0], ...o });
const conta = async () => {
  const text = await must("export_glb", { path: junto, light: true });
  return [(await validate(junto)).info.totalTriangleCount, text];
};
await must("new_project", { discard: true });
await must("add_group", { name: "pilha" });
await caixa("a", 0.5, 1);
await caixa("b", 1.5, 1, { color: "#884422" });
assert.equal((await conta())[0], 20);
await must("add_shape", { name: "dentro", parent: "pilha", shape: { type: "sphere", radius: 0.3 }, position: [0, 0.5, 0] });
const [semEsfera, texto] = await conta();
assert.equal(semEsfera, 20, "a esfera enterrada some");
assert.match(String(texto), /3 malhas viraram 2, \d+ faces escondidas/);
await must("update_object", { name: "a", opacity: 0.5 });
assert.ok(Number((await conta())[0]) > 100, "dentro de peça transparente nada some");
await must("new_project", { discard: true });
await must("add_group", { name: "pilha" });
await caixa("grande", 0.5, 1);
await caixa("pequena", 1.5, 0.4);
assert.equal((await conta())[0], 22, "só o fundo da pequena sai; o topo da grande ainda aparece em volta");
// A mesma conta como ferramenta, direto na cena: apaga a enterrada, desfaz e avisa quando não há nada.
await must("add_shape", { name: "enterrada", parent: "pilha", shape: { type: "box", width: 0.2, height: 0.2, depth: 0.2 }, position: [0, 0.5, 0] });
assert.match(await must("remove_hidden_faces"), /14 faces escondidas tiradas: de 36 pra 22 triângulos.*enterrada/);
assert.match(await must("remove_hidden_faces"), /Nada pra tirar/);
await must("undo");
await must("undo");
assert.match(await must("describe_scene", { levels: 99 }), /36 triângulos/);

// Várias peças de uma vez, inclusive dentro de grupo girado: andam o mesmo tanto no mundo, e a ordem e o lugar dos outros não mudam.
await must("new_project", { discard: true });
await must("add_group", { name: "girado", position: [2, 0, 0], rotation: [0, 90, 0] });
for (const [name, parent, x] of [["p1", "girado", 0], ["p2", "girado", 1], ["p3", undefined, -2], ["p4", undefined, -4]] as const)
  await must("add_shape", { name, parent, shape: { type: "box" }, position: [x, 0.5, 0] });
const lugar = async (n: string) => (await must("describe_scene", { target: n })).match(/ de (\[[^\]]+\]) a/)![1];
assert.equal(await lugar("p2"), "[1.5, 0, -1.5]");
await must("transform_objects", { names: ["p2", "p3"], move: [1, 0, 2] });
assert.equal(await lugar("p2"), "[2.5, 0, 0.5]");
assert.equal(await lugar("p3"), "[-1.5, 0, 1.5]");
assert.equal(await lugar("p1"), "[1.5, 0, -0.5]");
const antes = await must("describe_scene", { levels: 99 });
await must("duplicate_objects", { names: ["p1", "p3"], newName: "par" });
await must("delete_objects", { names: ["par"] });
assert.equal(await must("describe_scene", { levels: 99 }), antes, "copiar e apagar a cópia não mexe nos originais");
await must("group_objects", { names: ["p1", "p3", "girado"], newName: "junto" });
assert.equal(await lugar("p2"), "[2.5, 0, 0.5]", "agrupar não tira do lugar, e p1 vai dentro do grupo dele");
await must("paint_objects", { names: ["junto"], color: "#00ff00" });
assert.equal((await must("describe_scene", { levels: 99 })).match(/cor #00ff00/g)!.length, 3);
await must("delete_objects", { names: ["p4", "p3"] });
assert.doesNotMatch(await must("describe_scene", { levels: 99 }), /p3|p4/);
await mustFail("delete_objects", { names: ["p1", "nada"] }, "Não existe");
assert.match(await must("describe_scene", { levels: 99 }), /p1/, "nome errado não apaga nada");
await must("select_object", { names: ["p1", "p2"] });
assert.equal(await must("get_selection"), "Selecionados (2): p1, p2");

await client.close();
await rm(dir, { recursive: true, force: true });
console.log("ok: tropeços de uso real");

// Lê um PNG de 8 bits (RGB ou RGBA) e devolve o verde de cada pixel.
function pixels(png: Buffer) {
  const width = png.readUInt32BE(16);
  const bpp = png[25] === 6 ? 4 : 3;
  const parts: Buffer[] = [];
  for (let p = 8; p < png.length; p += 12 + png.readUInt32BE(p)) {
    if (png.toString("latin1", p + 4, p + 8) === "IDAT") parts.push(png.subarray(p + 8, p + 8 + png.readUInt32BE(p)));
  }
  const raw = inflateSync(Buffer.concat(parts));
  const line = width * bpp;
  const out = Buffer.alloc((raw.length / (line + 1)) * line);
  for (let y = 0; y * (line + 1) < raw.length; y++) {
    const filter = raw[y * (line + 1)];
    for (let i = 0; i < line; i++) {
      const a = i >= bpp ? out[y * line + i - bpp] : 0;
      const b = y ? out[(y - 1) * line + i] : 0;
      const c = y && i >= bpp ? out[(y - 1) * line + i - bpp] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      out[y * line + i] = raw[y * (line + 1) + 1 + i] + [0, a, b, (a + b) >> 1, paeth][filter];
    }
  }
  return (x: number, y: number) => out[y * line + x * bpp + 1];
}
