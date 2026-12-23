import { emptyFacts, mapName, type Facts } from "../../check.js";
import { badPicture, Broken, type Files } from "./gltf.js";

// Conta o .obj direto nos bytes: transformar o texto inteiro em palavras levaria segundos num modelo pesado.
export function readObjFacts(b: Uint8Array, files: Files, problems: string[]): Facts {
  const f = emptyFacts();
  const bad = new Set<string>();
  const materials = new Set<string>();
  const decode = new TextDecoder();
  let [points, objects, worst, i] = [0, 0, 0, 0];
  const end = b.length;
  let fresh = true;
  const number = () => {
    while (b[i] === 32 || b[i] === 9) i++;
    let [sign, value, seen] = [1, 0, false];
    if (b[i] === 45) [sign, i] = [-1, i + 1];
    else if (b[i] === 43) i++;
    for (; b[i] >= 48 && b[i] <= 57; i++) [value, seen] = [value * 10 + b[i] - 48, true];
    if (b[i] === 46) {
      i++;
      let scale = 0.1;
      for (; b[i] >= 48 && b[i] <= 57; i++, scale /= 10) [value, seen] = [value + (b[i] - 48) * scale, true];
    }
    if (seen && (b[i] | 32) === 101) {
      const from = ++i;
      while (i < end && b[i] > 32) i++;
      value *= 10 ** Number(decode.decode(b.subarray(from, i)));
    }
    return seen ? sign * value : NaN;
  };
  const rest = () => {
    const from = i;
    while (i < end && b[i] !== 10 && b[i] !== 13) i++;
    return decode.decode(b.subarray(from, i)).trim();
  };
  while (i < end) {
    while (i < end && b[i] <= 32) i++;
    const [c, next] = [b[i], b[i + 1]];
    if (c === 118 && next === 32) {
      i++;
      for (let k = 0; k < 3; k++) {
        const v = number();
        if (Number.isNaN(v)) bad.add("há pontos sem posição válida");
        if (v < f.min[k]) f.min[k] = v;
        if (v > f.max[k]) f.max[k] = v;
      }
      points++;
    } else if (c === 102 && next === 32) {
      i++;
      let corners = 0;
      while (i < end && b[i] !== 10 && b[i] !== 13) {
        const v = number();
        if (Number.isNaN(v)) {
          bad.add("há triângulos estragados");
          break;
        }
        if (v < 0 ? -v > points : v > worst) worst = v < 0 ? Infinity : v;
        corners++;
        while (i < end && b[i] > 32) i++;
        while (b[i] === 32 || b[i] === 9) i++;
      }
      if (corners < 3) bad.add("a última linha está cortada");
      f.triangles += Math.max(0, corners - 2);
      if (fresh) [objects, fresh] = [objects + 1, false];
    } else if (c === 111 && next === 32) {
      i++;
      f.names.push(rest());
      fresh = true;
    } else if (c === 117 && decode.decode(b.subarray(i, i + 7)) === "usemtl ") {
      i += 7;
      materials.add(rest());
    } else if (c === 109 && decode.decode(b.subarray(i, i + 7)) === "mtllib ") {
      i += 7;
      const name = rest();
      if (files[name]) readMtl(decode.decode(files[name]!), files, f, bad, materials);
      else bad.add(`falta o arquivo "${name}", que fica ao lado dele: sem ele o modelo abre sem cor`);
    }
    while (i < end && b[i] !== 10) i++;
  }
  if (!points) throw new Broken("não é um .obj de verdade, ou está vazio");
  if (worst > points) bad.add("há triângulos que apontam pra pontos que não existem");
  f.meshes = objects;
  f.materials = materials.size;
  problems.push(...bad);
  return f;
}

function readMtl(text: string, files: Files, f: Facts, bad: Set<string>, materials: Set<string>) {
  const seen = new Set<string>();
  const kinds: Record<string, keyof Facts["maps"]> = { map_kd: "color", norm: "relief", map_pr: "rough", map_ke: "glow" };
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(\S+)\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === "newmtl") materials.add(m[2]);
    if (!/^(map_|norm$|bump$)/.test(key)) continue;
    if (kinds[key]) f.maps[kinds[key]]++;
    const name = mapName(m[2]);
    if (seen.has(name)) continue;
    seen.add(name);
    const data = files[name];
    const wrong = data ? badPicture(data) : null;
    if (!data) bad.add(`falta a imagem "${name}", que fica ao lado dele`);
    else if (wrong) bad.add(`a imagem "${name}" ${wrong}`);
  }
}
