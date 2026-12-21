// Abre o app sem IA, roda test/ui-steps.js dentro da janela e confere cada passo.
import { spawn } from "node:child_process";
import { resolve } from "node:path";

const bin = process.env.CREATORONAI_BIN;
const child = spawn(bin ?? "node_modules/.bin/electron", bin ? [] : ["dist/main.js"], {
  stdio: ["ignore", "ignore", "pipe"],
  env: { ...process.env, CREATORONAI_UI_SCRIPT: resolve("test/ui-steps.js"), CREATORONAI_VIEWER_HIDDEN: "1" },
});
let err = "";
child.stderr.on("data", (d) => (err += d));
const timer = setTimeout(() => child.kill(), 60000);
await new Promise((r) => child.on("exit", r));
clearTimeout(timer);

const line = err.split("\n").find((l) => l.startsWith("UI-RESULT "));
if (!line) {
  console.log(err);
  throw new Error("a janela não devolveu resultado");
}
const result = JSON.parse(line.slice(10));
if (!Array.isArray(result)) throw new Error(JSON.stringify(result));
let failed = 0;
for (const c of result) {
  console.log(`${c.ok ? "ok  " : "FALHA"} ${c.name}${c.detail ? ` (${c.detail})` : ""}`);
  if (!c.ok) failed++;
}
if (failed) process.exit(1);
console.log(`ok: interface, ${result.length} passos`);
