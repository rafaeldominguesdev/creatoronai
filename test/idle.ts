// O laço da área 3D para quando nada muda, e nada muda sem ele perceber.
// Roda os roteiros de janela de novo com um vigia que compara a tela parada com um desenho novo.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { electron } from "./helpers.js";
import { png } from "./png.js";

const bin = process.env.CREATORONAI_BIN;
mkdirSync("out", { recursive: true });
writeFileSync("out/ui-imagem.png", png(128, 64, (u, v) => (Math.hypot(u - 0.5, v - 0.5) < 0.45 ? [220, 60, 40, 255] : [0, 0, 0, 0])));

async function play(code: string): Promise<any> {
  const data = mkdtempSync(join(tmpdir(), "creatoronai-idle-"));
  const script = join(data, "roteiro.js");
  writeFileSync(script, code.replace("PASTA_OUT", resolve("out")));
  const child = spawn(electron, bin ? [] : ["dist/main.js"], {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, CREATORONAI_UI_SCRIPT: script, CREATORONAI_VIEWER_HIDDEN: "1", CREATORONAI_USER_DATA: data },
  });
  let err = "";
  child.stderr.on("data", (d) => (err += d));
  const timer = setTimeout(() => child.kill(), process.env.CI ? 300000 : 120000);
  await new Promise((r) => child.on("exit", r));
  clearTimeout(timer);
  rmSync(data, { recursive: true, force: true });
  const line = err.split("\n").find((l) => l.startsWith("UI-RESULT "));
  if (!line) throw new Error(`a janela não devolveu resultado\n${err}`);
  return JSON.parse(line.slice(10));
}

let failed = 0;
const say = (ok: boolean, text: string) => {
  console.log(`${ok ? "ok  " : "FALHA"} ${text}`);
  if (!ok) failed++;
};
const only = process.env.IDLE_ONLY ?? "";
if (!only) {
  const own = await play(readFileSync("test/idle-own-steps.js", "utf8"));
  if (!Array.isArray(own)) throw new Error(JSON.stringify(own));
  for (const c of own) say(c.ok, `${c.name}${c.detail ? ` (${c.detail})` : ""}`);
}
const watch = readFileSync("test/idle-steps.js", "utf8");
let rests = 0;
for (const f of ["ui-steps", "ui-scene-steps", "ui-modeling-steps", "ui-image-steps", "ui-anim-steps"].filter((n) => n.includes(only))) {
  const steps = readFileSync(`test/${f}.js`, "utf8").trim().replace(/;$/, "");
  const out = await play(`(async () => {\n${watch}\nconst steps = await ${steps};\nreturn { stale: window.__stale, rests: window.__rests, steps: Array.isArray(steps) };\n})()`);
  rests += out.rests ?? 0;
  say(Boolean(out.steps) && out.rests > 0 && !out.stale.length, `${f}: ${out.rests} paradas conferidas${out.stale?.length ? `\n   ${out.stale.slice(0, 12).join("\n   ")}` : ""}${out.error ?? ""}`);
}
if (failed) process.exit(1);
console.log(`ok: laço parado (${rests} paradas iguais a um desenho novo)`);
process.exit(0);
