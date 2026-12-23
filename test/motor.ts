// Mede o motor (cena, ferramentas, desfazer, cópia automática e o que vai pra janela), sem Electron e sem janela. Não entra no npm test.
// Uso: npx tsx test/motor.ts [espada,floresta,pessoa,milhao] [--perfil] [--json arquivo]
// MOTOR_RAIZ aponta pra outra cópia do código (o antes). As cenas prontas ficam em MOTOR_CENAS (padrão out/motor).
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(process.env.MOTOR_RAIZ ?? ".");
const cenas = resolve(process.env.MOTOR_CENAS ?? "out/motor");
mkdirSync(cenas, { recursive: true });
const out = join(cenas, `motor-${process.pid}.mjs`);
await build({
  entryPoints: [resolve("test/motor-passos.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outfile: out,
  loader: { ".wasm": "binary" },
  logLevel: "error",
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
  alias: { "@motor": join(root, "src") },
});
const names = process.argv[2]?.startsWith("--") ? undefined : process.argv[2];
const extra = process.argv.includes("--perfil") ? ["--cpu-prof", `--cpu-prof-dir=${cenas}/perfil`] : [];
// Uma cena por processo: a memória de uma não entra na conta da outra.
for (const name of (names ?? "espada,floresta,pessoa,milhao").split(",")) spawnSync(process.execPath, ["--expose-gc", ...extra, out, name, cenas], { stdio: "inherit" });
