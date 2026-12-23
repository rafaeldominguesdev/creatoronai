// Roda os conjuntos de teste em paralelo, quatro por vez (dois no GitHub). Cada um abre o próprio app, com pasta de dados própria.
import { spawn } from "node:child_process";

const suites = ["ui", "smart", "project", "prefabs", "scatter", "lights", "character", "skin", "ready", "person", "person-detail", "e2e", "mesh", "editmode", "textures", "usage", "mirror", "combine", "leve", "import", "paint", "modifiers", "optimize", "together", "export", "import-formats", "images", "unwrap", "bake", "reach", "faces", "importrig", "fine", "curve", "text", "sculpt", "fit", "conferir", "espera", "summary", "size", "historico", "idle"];
let failed = 0;

function run(name) {
  return new Promise((done) => {
    const p = spawn("node_modules/.bin/tsx", [`test/${name}.ts`], { env: process.env });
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

const queue = [...suites];
await Promise.all(
  Array.from({ length: process.env.CI ? 2 : 4 }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) await run(s);
  }),
);
process.exit(failed ? 1 : 0);
