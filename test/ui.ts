// Abre o app sem IA, roda os passos dentro da janela e confere cada um. As partes rodam ao mesmo tempo.
import { spawn } from "node:child_process";
import { resolve, join } from "node:path";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { electron } from "./helpers.js";
import { png } from "./png.js";

const bin = process.env.CREATORONAI_BIN;
// Máquina lenta (a do GitHub): as esperas do roteiro esticam.
const slow = process.env.CI ? 3 : 1;

async function steps(file: string): Promise<{ ok: boolean; name: string; detail: string }[]> {
  // Pasta de dados própria: os ajustes que o teste muda não vazam pro app de quem roda.
  const userData = mkdtempSync(join(tmpdir(), "creatoronai-ui-"));
  const script = join(userData, "roteiro.js");
  writeFileSync(script, readFileSync(resolve(file), "utf8").replace("setTimeout(r, ms)", `setTimeout(r, ms * ${slow})`).replace("PASTA_OUT", resolve("out")));
  const child = spawn(electron, bin ? [] : ["dist/main.js"], {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, CREATORONAI_UI_SCRIPT: script, CREATORONAI_VIEWER_HIDDEN: "1", CREATORONAI_USER_DATA: userData },
  });
  let err = "";
  child.stderr.on("data", (d) => (err += d));
  const timer = setTimeout(() => child.kill(), 90000 * slow);
  await new Promise((r) => child.on("exit", r));
  clearTimeout(timer);
  rmSync(userData, { recursive: true, force: true });
  const line = err.split("\n").find((l) => l.startsWith("UI-RESULT "));
  if (!line) throw new Error(`${file}: a janela não devolveu resultado\n${err}`);
  const result = JSON.parse(line.slice(10));
  if (!Array.isArray(result)) throw new Error(`${file}: ${JSON.stringify(result)}`);
  return result;
}

mkdirSync("out", { recursive: true });
writeFileSync("out/ui-imagem.png", png(128, 64, (u, v) => (Math.hypot(u - 0.5, v - 0.5) < 0.45 ? [220, 60, 40, 255] : [0, 0, 0, 0])));

// Espera todas antes de reclamar, pra nenhuma janela ficar aberta sozinha.
// UI_ONLY=parte-do-nome roda um arquivo só.
const files = ["test/ui-steps.js", "test/ui-scene-steps.js", "test/ui-modeling-steps.js", "test/ui-image-steps.js", "test/ui-anim-steps.js", "test/ui-fit-steps.js"].filter((f) => f.includes(process.env.UI_ONLY ?? ""));
// Duas janelas por vez: com mais que isso os passos que esperam um tempo fixo se atrasam.
const halves: PromiseSettledResult<Awaited<ReturnType<typeof steps>>>[] = [];
for (let i = 0; i < files.length; i += 2) halves.push(...(await Promise.allSettled(files.slice(i, i + 2).map(steps))));
for (const h of halves) if (h.status === "rejected") throw h.reason;
const result = halves.flatMap((h) => (h.status === "fulfilled" ? h.value : []));
let failed = 0;
for (const c of result) {
  console.log(`${c.ok ? "ok  " : "FALHA"} ${c.name}${c.detail ? ` (${c.detail})` : ""}`);
  if (!c.ok) failed++;
}
if (failed) process.exit(1);
console.log(`ok: interface, ${result.length} passos`);
