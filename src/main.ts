import { app, BrowserWindow, ipcMain } from "electron";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { writeFile } from "node:fs/promises";
import { fstatSync } from "node:fs";
import { createServer, type RenderRequest } from "./tools.js";
import { describeScene, find, snapshot, updateObject, type Vec3 } from "./scene.js";

const here = dirname(fileURLToPath(import.meta.url));
const staticDir = join(here, "..", "static");
// Sem janela visível: usado nos testes e quando a pessoa não quer ver.
const headless = process.env.CREATORONAI_HEADLESS === "1";

// O Claude Code fala com o app por um pipe; aberto pelo Finder, a entrada é /dev/null e não há IA do outro lado.
const stdin = fstatSync(0);
const standalone = !stdin.isFIFO() && !stdin.isSocket();

let viewer: BrowserWindow | null = null;
let renderer: BrowserWindow | null = null;

function makeWindow(mode: "viewer" | "render", show: boolean): BrowserWindow {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    show,
    title: "CreatorOnAI",
    backgroundColor: "#111317",
    webPreferences: {
      preload: join(staticDir, "preload.cjs"),
      // Janela escondida continua desenhando, senão o render da IA trava.
      backgroundThrottling: false,
    },
  });
  win.loadFile(join(staticDir, "index.html"), { query: { mode } });
  // Erros da janela vão pro stderr: o stdout é exclusivo da conversa MCP.
  win.webContents.on("console-message", (e) => {
    if (e.level === "error" || e.level === "warning") process.stderr.write(`[${mode}] ${e.message}\n`);
  });
  return win;
}

function ready(win: BrowserWindow): Promise<void> {
  if (!win.webContents.isLoading()) return Promise.resolve();
  return new Promise((res) => win.webContents.once("did-finish-load", () => res()));
}

function pushScene() {
  const data = snapshot();
  for (const win of [viewer, renderer]) {
    if (win && !win.isDestroyed()) win.webContents.send("scene", data);
  }
}

function openViewer() {
  if (headless || (viewer && !viewer.isDestroyed())) return;
  viewer = makeWindow("viewer", true);
  viewer.webContents.once("did-finish-load", () => {
    if (standalone) {
      const cmd = app.isPackaged ? `"${process.execPath}"` : `"${process.execPath}" "${join(here, "main.js")}"`;
      viewer?.webContents.send("standalone", cmd);
    }
    pushScene();
  });
  viewer.on("closed", () => (viewer = null));
  // Depuração: CREATORONAI_CAPTURE=arquivo.png grava um print da janela depois de abrir.
  const capture = process.env.CREATORONAI_CAPTURE;
  if (capture) {
    const win = viewer;
    setTimeout(async () => {
      const img = await win.webContents.capturePage();
      await writeFile(capture, img.toPNG());
    }, Number(process.env.CREATORONAI_CAPTURE_DELAY ?? 3000));
  }
}

let renderSeq = 0;

async function render(req: RenderRequest): Promise<string[]> {
  if (req.target) find(req.target);
  if (!renderer || renderer.isDestroyed()) renderer = makeWindow("render", false);
  await ready(renderer);
  const id = ++renderSeq;
  const result = new Promise<string[]>((res, rej) => {
    const timer = setTimeout(() => rej(new Error("O render demorou demais")), 20000);
    ipcMain.once(`rendered:${id}`, (_e, pngs: string[] | { error: string }) => {
      clearTimeout(timer);
      if (Array.isArray(pngs)) res(pngs);
      else rej(new Error(pngs.error));
    });
  });
  renderer.webContents.send("render", { id, scene: snapshot(), ...req });
  return result;
}

// Edição com o mouse na janela: muda a mesma cena que a IA usa.
ipcMain.on("user-edit", (_e, edit: { name: string; position: Vec3; rotation: Vec3; scale: Vec3 }) => {
  try {
    updateObject(edit);
  } catch {
    // Objeto sumiu entre o arrasto e a mensagem; a próxima sincronização corrige a janela.
  }
  pushScene();
});

ipcMain.handle("describe", () => describeScene());

// Sem isto o app sai quando a pessoa fecha a janela, e o Claude perde a cena.
app.on("window-all-closed", () => {});
app.on("activate", openViewer);

// Sem await no topo: no ESM do Electron o "ready" só dispara depois que este arquivo termina de carregar.
app.whenReady().then(async () => {
  if (process.platform === "darwin" && headless) app.dock?.hide();
  if (standalone) {
    openViewer();
    app.on("window-all-closed", () => app.quit());
    return;
  }
  renderer = makeWindow("render", false);

  // A janela só aparece quando a IA começa a modelar, não a cada sessão nova do Claude Code.
  const server = createServer({
    changed: () => {
      openViewer();
      pushScene();
    },
    render,
  });
  const transport = new StdioServerTransport();
  transport.onclose = () => app.quit();
  process.stdin.on("end", () => app.quit());
  await server.connect(transport);
});
