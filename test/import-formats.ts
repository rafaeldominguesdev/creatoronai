// Ida e volta: exporta em .fbx, .obj, .stl e .ply, traz de volta e compara. Mais .dae, .fbx em centímetros e arquivos ruins.
import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import * as THREE from "three";
import { placed, readModel } from "../src/viewer/formats/model.js";
import { connect, validate } from "./helpers.js";

const { client, must, mustFail, shoot } = await connect();
const dir = resolve("out/volta");
await rm(dir, { recursive: true, force: true });
await mkdir(dir, { recursive: true });
const at = (n: string) => join(dir, n);
const model = async (n: string) => {
  const b = await readFile(at(n));
  return readModel(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
};
type M = Awaited<ReturnType<typeof model>>;
function facts(m: M) {
  const box = new THREE.Box3();
  let tris = 0;
  const looks: string[] = [];
  for (const p of placed(m)) {
    for (const pos of p.positions) box.expandByObject(new THREE.Points(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(pos, 3))), true);
    for (const q of p.mesh.prims) {
      tris += q.index.length / 3;
      const k = m.materials[q.material];
      looks.push([...k.color.map((c) => c.toFixed(2)), k.metal.toFixed(2), k.rough.toFixed(2), k.map ? "cor" : "", k.normal ? "relevo" : ""].join(" "));
    }
  }
  return { tris, box: [...box.min.toArray(), ...box.max.toArray()], looks: looks.sort() };
}
const close = (a: number[], b: number[], tol: number, what: string) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < tol, `${what}: ${a.map((x) => x.toFixed(4))} e ${b.map((x) => x.toFixed(4))}`));

await must("add_group", { name: "banco", position: [1, 0, 0], rotation: [0, 40, 0] });
await must("add_shape", { name: "assento", parent: "banco", shape: { type: "box", width: 1.2, height: 0.1, depth: 0.4 }, position: [0, 0.5, 0], color: "#c83c28", metalness: 1, roughness: 0.3 });
await must("add_shape", { name: "perna", parent: "banco", shape: { type: "cylinder", radiusTop: 0.05, radiusBottom: 0.1, height: 0.5 }, position: [0.4, 0.25, 0], scale: [-1, 1, 1], color: "#3a7a4a", roughness: 0.6 });
await must("add_shape", { name: "vidro", parent: "banco", shape: { type: "sphere", radius: 0.2 }, position: [0, 0.75, 0], color: "#88aaff", opacity: 0.4 });
await must("add_shape", { name: "muro", shape: { type: "box", width: 2, height: 1, depth: 0.2 }, position: [-1, 0.5, 0] });
await must("set_texture", { name: "muro", kind: "brick" });
for (const f of ["glb", "fbx", "obj", "stl", "ply"]) await must("export_model", { path: at(`banco.${f}`) });
const first = facts(await model("banco.glb"));

await must("render_view", { views: ["iso"] });
await shoot("volta-original", { views: ["iso"], target: "muro" });
for (const f of ["fbx", "obj", "stl", "ply"]) {
  await must("new_project", { discard: true });
  const said = await must("import_model", { path: at(`banco.${f}`) });
  assert.match(said, /^Criado "banco"/, said);
  await must("export_glb", { path: at(`de-${f}.glb`) });
  await validate(at(`de-${f}.glb`));
  const back = facts(await model(`de-${f}.glb`));
  assert.equal(back.tris, first.tris, `${f}: triângulos`);
  if (f === "stl") {
    // O .stl centraliza e põe na mesa: vale o tamanho.
    const size = (b: number[]) => [b[3] - b[0], b[4] - b[1], b[5] - b[2]];
    close(size(back.box), size(first.box), 0.001, f);
    assert.match(said, /milímetros/);
  } else close(back.box, first.box, 0.001, f);
  const color = (l: string) => l.split(" ").slice(0, 4).join(" ");
  if (f === "fbx") {
    assert.deepEqual(back.looks.map(color), first.looks.map(color), "fbx: cores e transparência");
    assert.ok(back.looks.includes("0.58 0.05 0.02 1.00 1.00 0.30  "), `metal e aspereza do fbx: ${back.looks}`);
    assert.ok(back.looks.some((l) => l.endsWith("cor relevo")), "fbx: imagens");
    assert.match(await must("describe_scene", { levels: 99 }), /assento/);
    await shoot("volta-fbx", { views: ["iso"], target: "muro" });
    await shoot("volta-fbx-tudo", { views: ["iso"] });
    // Salvar e abrir leva as imagens junto.
    await must("save_project", { path: at("banco.creator") });
    await must("open_project", { path: at("banco.creator") });
    await must("export_glb", { path: at("reaberto.glb") });
    assert.deepEqual(facts(await model("reaberto.glb")), back);
  }
  if (f === "obj") assert.ok(back.looks.includes("0.58 0.05 0.02 1.00 1.00 0.30  ") && back.looks.some((l) => l.endsWith("cor relevo")), `obj: ${back.looks}`);
  if (f === "ply") assert.ok(back.looks.some((l) => l.startsWith("0.58 0.05 0.02")), `ply: ${back.looks}`);
}

// Personagem: a malha chega inteira e do tamanho certo.
await must("new_project", { discard: true });
await must("add_prefab", { kind: "person", name: "ana" });
await must("export_model", { path: at("ana.fbx") });
await must("export_glb", { path: at("ana.glb") });
const ana = facts(await model("ana.glb"));
await must("new_project", { discard: true });
const people = await must("import_model", { path: at("ana.fbx") });
await must("export_glb", { path: at("de-ana.glb") });
const again = facts(await model("de-ana.glb"));
assert.equal(again.tris, ana.tris);
close(again.box, ana.box, 0.002, `ana ${people}`);

// .fbx de texto em centímetros, com imagem no caminho do computador de outra pessoa.
const cube = { v: [-50, 0, -50, 50, 0, -50, 50, 100, -50, -50, 100, -50, -50, 0, 50, 50, 0, 50, 50, 100, 50, -50, 100, 50], f: [3, 2, 1, -1, 4, 5, 6, -8, 0, 1, 5, -5, 2, 3, 7, -7, 1, 2, 6, -6, 0, 4, 7, -4] };
await writeFile(at("caixa.fbx"), `; FBX 7.4.0 project file
FBXHeaderExtension:  {
	FBXHeaderVersion: 1003
	FBXVersion: 7400
}
GlobalSettings:  {
	Version: 1000
	Properties70:  {
		P: "UpAxis", "int", "Integer", "",1
		P: "UnitScaleFactor", "double", "Number", "",1
	}
}
Objects:  {
	Geometry: 100, "Geometry::caixa", "Mesh" {
		Vertices: *24 {
			a: ${cube.v.join(",")}
		}
		PolygonVertexIndex: *24 {
			a: ${cube.f.join(",")}
		}
		GeometryVersion: 124
	}
	Model: 200, "Model::caixa", "Mesh" {
		Version: 232
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",200,0,0
		}
	}
	Material: 300, "Material::tinta", "" {
		Version: 102
		ShadingModel: "phong"
		Properties70:  {
			P: "DiffuseColor", "Color", "", "A",0.5,0.25,0.125
		}
	}
	Texture: 400, "Texture::foto", "" {
		Type: "TextureVideoClip"
		FileName: "C:\\\\Users\\\\outro\\\\foto.png"
		RelativeFilename: "..\\\\foto.png"
	}
	Video: 500, "Video::foto", "Clip" {
		Type: "Clip"
		FileName: "C:\\\\Users\\\\outro\\\\foto.png"
		RelativeFilename: "..\\\\foto.png"
	}
}
Connections:  {
	C: "OO",200,0
	C: "OO",100,200
	C: "OO",300,200
	C: "OP",400,300, "DiffuseColor"
	C: "OO",500,400
}
`);
await must("new_project", { discard: true });
const cm = await must("import_model", { path: at("caixa.fbx") });
assert.match(cm, /12 triângulos/);
assert.match(cm, /falta o arquivo "foto\.png"/, cm);
assert.match(cm, /tamanho \[1, 1, 1\]/, cm);

// .dae em polegadas não, em metros com Z pra cima.
await writeFile(at("placa.dae"), `<?xml version="1.0"?><COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
<asset><unit name="centimeter" meter="0.01"/><up_axis>Z_UP</up_axis></asset>
<library_effects><effect id="e"><profile_COMMON><technique sid="c"><lambert><diffuse><color>0.2 0.4 0.8 1</color></diffuse></lambert></technique></profile_COMMON></effect></library_effects>
<library_materials><material id="m" name="azul"><instance_effect url="#e"/></material></library_materials>
<library_geometries><geometry id="g" name="placa"><mesh><source id="p"><float_array id="pa" count="12">0 0 0 100 0 0 100 0 50 0 0 50</float_array><technique_common><accessor source="#pa" count="4" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source><vertices id="v"><input semantic="POSITION" source="#p"/></vertices><triangles count="2" material="mat"><input semantic="VERTEX" source="#v" offset="0"/><p>0 1 2 0 2 3</p></triangles></mesh></geometry></library_geometries>
<library_visual_scenes><visual_scene id="s"><node id="n" name="placa"><instance_geometry url="#g"><bind_material><technique_common><instance_material symbol="mat" target="#m"/></technique_common></bind_material></instance_geometry></node></visual_scene></library_visual_scenes>
<scene><instance_visual_scene url="#s"/></scene></COLLADA>`);
await must("new_project", { discard: true });
const dae = await must("import_model", { path: at("placa.dae") });
assert.match(dae, /2 triângulos/);
assert.match(dae, /tamanho \[1, 0[.,]5, 0\]/, dae);
assert.match(await must("describe_scene", { levels: 99 }), /#3366cc/);

// Arquivos ruins: erro que explica, e a cena não muda.
const before = await must("describe_scene", { levels: 99 });
const good = await readFile(at("banco.fbx"));
await writeFile(at("cortado.fbx"), good.subarray(0, good.length / 3));
await writeFile(at("lixo.fbx"), Buffer.from("isto não é um modelo"));
await writeFile(at("lixo.stl"), Buffer.alloc(200, 7));
await writeFile(at("lixo.dae"), "<a>");
await writeFile(at("pontos.ply"), "ply\nformat ascii 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n1 1 1\n");
for (const f of ["cortado.fbx", "lixo.fbx", "lixo.stl", "lixo.dae"]) await mustFail("import_model", { path: at(f) }, "estragad|nenhuma malha|não tem");
await mustFail("import_model", { path: at("pontos.ply") }, "nuvem de pontos");
await mustFail("import_model", { path: at("x.blend") }, "\\.dae");
assert.equal(await must("describe_scene", { levels: 99 }), before);

await client.close();
console.log(`ok: ida e volta, ${first.tris} triângulos iguais em fbx, obj, stl e ply; dae e fbx de fora`);
