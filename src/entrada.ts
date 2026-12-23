import { app } from "electron";
import { enableCompileCache, flushCompileCache } from "node:module";
import { join } from "node:path";

// Primeiro arquivo que o Electron lê. O código compilado fica guardado na pasta de dados: da segunda vez em diante o app abre bem mais rápido.
app.setName("CreatorOnAI");
if (process.env.CREATORONAI_USER_DATA) app.setPath("userData", process.env.CREATORONAI_USER_DATA);
enableCompileCache(join(app.getPath("userData"), "codigo-compilado"));

try {
  // O await segura o "ready" até o app estar carregado: o duplo clique num arquivo não se perde.
  await import("./main.js");
} catch (err) {
  // Em teste nenhum aviso pode aparecer na tela.
  if (!process.env.CREATORONAI_HEADLESS && !process.env.CREATORONAI_VIEWER_HIDDEN && !process.env.CREATORONAI_UI_SCRIPT) throw err;
  process.stderr.write(`ERRO ${err instanceof Error ? err.stack : err}\n`);
  app.exit(1);
}
// O Electron não grava isso sozinho na saída. Espera a abertura acabar pra não disputar com ela.
setTimeout(() => flushCompileCache(), 3000).unref();
