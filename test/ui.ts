// Abre o app sem IA, roda os passos dentro da janela e confere cada um. As duas metades rodam ao mesmo tempo.
import { spawn } from "node:child_process";
import { resolve, join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

const bin = process.env.CREATORONAI_BIN;

async function steps(file: string): Promise<{ ok: boolean; name: string; detail: string }[]> {
  // Pasta de dados própria: os ajustes que o teste muda não vazam pro app de quem roda.
  const userData = mkdtempSync(join(tmpdir(), "creatoronai-ui-"));
  const child = spawn(bin ?? "node_modules/.bin/electron", bin ? [] : ["dist/main.js"], {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, CREATORONAI_UI_SCRIPT: resolve(file), CREATORONAI_VIEWER_HIDDEN: "1", CREATORONAI_USER_DATA: userData },
  });
  let err = "";
  child.stderr.on("data", (d) => (err += d));
  const timer = setTimeout(() => child.kill(), 90000);
  await new Promise((r) => child.on("exit", r));
  clearTimeout(timer);
  rmSync(userData, { recursive: true, force: true });
  const line = err.split("\n").find((l) => l.startsWith("UI-RESULT "));
  if (!line) throw new Error(`${file}: a janela não devolveu resultado\n${err}`);
  const result = JSON.parse(line.slice(10));
  if (!Array.isArray(result)) throw new Error(`${file}: ${JSON.stringify(result)}`);
  return result;
}

// Espera as duas antes de reclamar, pra nenhuma janela ficar aberta sozinha.
// UI_ONLY=parte-do-nome roda um arquivo só.
const files = ["test/ui-steps.js", "test/ui-scene-steps.js", "test/ui-modeling-steps.js"].filter((f) => f.includes(process.env.UI_ONLY ?? ""));
// Duas janelas por vez: com mais que isso os passos que esperam um tempo fixo se atrasam.
const halves = [...(await Promise.allSettled(files.slice(0, 2).map(steps))), ...(await Promise.allSettled(files.slice(2).map(steps)))];
for (const h of halves) if (h.status === "rejected") throw h.reason;
const result = halves.flatMap((h) => (h.status === "fulfilled" ? h.value : []));
let failed = 0;
for (const c of result) {
  console.log(`${c.ok ? "ok  " : "FALHA"} ${c.name}${c.detail ? ` (${c.detail})` : ""}`);
  if (!c.ok) failed++;
}
if (failed) process.exit(1);
console.log(`ok: interface, ${result.length} passos`);
