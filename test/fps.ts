// Abre a janela visível e mede a fluidez (precisa de tela, por isso não entra no npm test).
import { spawn } from "node:child_process";
import { resolve } from "node:path";
const child = spawn("node_modules/.bin/electron", ["dist/main.js"], {
  stdio: ["ignore", "ignore", "pipe"],
  env: { ...process.env, CREATORONAI_UI_SCRIPT: resolve("test/fps-steps.js") },
});
let err = "";
child.stderr.on("data", (d) => (err += d));
await new Promise((r) => child.on("exit", r));
const line = err.split("\n").find((l) => l.startsWith("UI-RESULT "));
for (const c of JSON.parse(line!.slice(10))) console.log(c.name);
