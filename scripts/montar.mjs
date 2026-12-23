// Monta o app em dist/. O principal e as janelas são divididos em pedaços, e o que é pesado e pouco usado só carrega na hora.
import { build } from "esbuild";
import { rmSync } from "node:fs";
import { resolve } from "node:path";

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
