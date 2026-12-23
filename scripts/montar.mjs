// Monta o app em dist/. O principal e as janelas são divididos em pedaços, e o que é pesado e pouco usado só carrega na hora.
import { build } from "esbuild";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

rmSync("dist", { recursive: true, force: true });
const node = {
  bundle: true,
  platform: "node",
  target: "node22",
  external: ["electron"],
  loader: { ".wasm": "binary" },
  minifySyntax: true,
  logLevel: "warning",
  // Sem isto o pacote traz uma segunda cópia inteira do three.
  alias: { "three-subdivide": resolve("node_modules/three-subdivide/build/index.module.js") },
};
const esm = { ...node, format: "esm", splitting: true, banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" } };

await build({ ...esm, entryPoints: { main: "src/entrada.ts", app: "src/main.ts" }, outdir: "dist", chunkNames: "partes/[name]-[hash]" });
await build({ ...node, format: "cjs", entryPoints: ["src/espera.ts"], outfile: "dist/espera.cjs", minify: true });
await build({
  entryPoints: { viewer: "src/viewer/viewer.ts", render: "src/viewer/render.ts" },
  bundle: true,
  format: "esm",
  splitting: true,
  minify: true,
  outdir: "dist",
  chunkNames: "janela/[name]-[hash]",
  logLevel: "warning",
});

// O validador do glTF vai junto no app, e a licença dele pede o texto ao lado.
writeFileSync("dist/LICENCA-gltf-validator.txt", ["LICENSE", "NOTICES"].map((f) => readFileSync(`node_modules/gltf-validator/${f}`, "utf8")).join("\n"));

// A lista de ferramentas que a espera leve mostra sai do servidor de verdade.
const temp = resolve("dist/lista.mjs");
await build({ ...esm, splitting: false, entryPoints: ["src/lista.ts"], outfile: temp });
const { waitingAnswers } = await import(pathToFileURL(temp));
writeFileSync(join("dist", "espera.json"), JSON.stringify(await waitingAnswers()));
rmSync(temp);
