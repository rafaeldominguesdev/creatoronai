// Roda os conjuntos de teste em paralelo, quatro por vez (dois no GitHub). Cada um abre o próprio app, com pasta de dados própria.
import { spawn } from "node:child_process";

const suites = ["ui", "smart", "project", "prefabs", "scatter", "lights", "character", "skin", "ready", "person", "person-detail", "e2e", "mesh", "editmode", "textures", "usage", "mirror", "combine", "leve", "import", "paint", "modifiers", "optimize", "together", "export", "import-formats", "images", "unwrap", "bake", "reach", "faces", "importrig", "fine", "curve", "text", "sculpt", "fit", "conferir", "espera", "ponte", "summary", "size", "historico", "idle"];
// Estes leem os processos do Mac (ps) ou convertem imagem com o sips.
const onlyMac = ["textures", "smart", "espera"];
// Nomes na linha de comando rodam só esses conjuntos.
const asked = process.argv.slice(2);
const all = asked.length ? asked : suites.filter((s) => process.platform !== "win32" || !onlyMac.includes(s));
// PARTE=2/3 roda só a segunda de três partes: no GitHub elas rodam em máquinas separadas.
const [part, parts] = (process.env.PARTE ?? "1/1").split("/").map(Number);
const chosen = all.filter((_, i) => i % parts === part - 1);
let failed = 0;

function run(name) {
  return new Promise((done) => {
    const p = spawn(process.execPath, ["node_modules/tsx/dist/cli.mjs", `test/${name}.ts`], { env: process.env });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => {
      if (code === 0) console.log(out.split("\n").filter((l) => l.startsWith("ok:")).join("\n"));
      else {
        failed++;
        console.log(`FALHA em ${name}\n${out}`);
      }
      done();
    });
  });
}

const queue = [...chosen];
await Promise.all(
  Array.from({ length: process.env.CI ? 2 : 4 }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) await run(s);
  }),
);
process.exit(failed ? 1 : 0);
