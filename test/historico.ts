// Motor sem Electron: desfazer exato, janela que só recebe o que mudou, projeto igual em disco e memória que volta.
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "creatoronai-historico-"));
const out = join(dir, "passos.mjs");
await build({
  entryPoints: ["test/historico-passos.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outfile: out,
  loader: { ".wasm": "binary" },
  logLevel: "error",
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
});
const run = spawnSync(process.execPath, ["--expose-gc", out, dir], { stdio: "inherit" });
rmSync(dir, { recursive: true, force: true });
process.exit(run.status ?? 1);
