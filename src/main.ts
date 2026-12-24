import { app, BrowserWindow, crashReporter, dialog, ipcMain, Menu, shell } from "electron";
import { fileURLToPath } from "node:url";
import { basename, dirname, extname, join, resolve } from "node:path";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { appendFileSync, existsSync, fstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { simplifyReady } from "./simplify.js";
import { godotScene } from "./godot-scene.js";
import { createToolbox, type Activity, type RenderRequest } from "./tools.js";
import { checkExport } from "./check-files.js";
import { animations, exportSnapshot, find, hasSmart, historyState, lightStats, scene, smartReady, snapshot, writeExport } from "./scene.js";
import { onlyNew } from "./geomcache.js";
import { hiddenWindow } from "./hidden-window.js";
import { bridge, openSession } from "./sessao.js";
import { formats, importable, type Exported, type Format } from "./formats.js";
import type { ExportRequest } from "./export-tool.js";
import { EXTENSION, countPieces, markDirty, onProjectStatus, projectData, projectStatus, writeRecovery } from "./project.js";

// Quem abriu o app (Claude Code ou teste) pode fechar antes dele: escrever num pipe fechado não é erro pra mostrar na tela.
for (const pipe of [process.stdout, process.stderr]) pipe.on("error", () => {});

const here = dirname(fileURLToPath(import.meta.url));
const staticDir = join(here, "..", "static");
// No desenvolvimento o processo é o "Electron"; o nome e o ícone certos vêm daqui.
app.setName("CreatorOnAI");
const windows = process.platform === "win32";
// Junta as janelas do app num ícone só na barra de tarefas do Windows.
if (windows) app.setAppUserModelId("dev.creatoronai.app");
// Os testes usam uma pasta própria pra não mexer nos ajustes de quem usa o app.
if (process.env.CREATORONAI_USER_DATA) app.setPath("userData", process.env.CREATORONAI_USER_DATA);
// Sem janela visível: usado nos testes.
const headless = process.env.CREATORONAI_HEADLESS === "1";
const testing = headless || process.env.CREATORONAI_VIEWER_HIDDEN === "1" || !!process.env.CREATORONAI_UI_SCRIPT;

// Erro inesperado vai pro arquivo erros.log, sem abrir a janela de erro do Electron na tela da pessoa.
function logError(err: unknown) {
  const text = err instanceof Error ? (err.stack ?? err.message) : String(err);
  try {
    mkdirSync(app.getPath("userData"), { recursive: true });
    appendFileSync(join(app.getPath("userData"), "erros.log"), `${new Date().toISOString()} ${text}\n`);
  } catch {
    // Sem onde gravar: segue pro stderr.
  }
  process.stderr.write(`ERRO ${text}\n`);
  if (testing) app.exit(1);
}
process.on("uncaughtException", logError);
process.on("unhandledRejection", logError);
// Queda durante teste não chama o aviso do macOS.
if (testing) crashReporter.start({ uploadToServer: false, ignoreSystemCrashHandler: true });

// O Claude Code fala com o app por um pipe; aberto pelo Finder, a entrada é /dev/null e não há IA do outro lado.
// No Windows a IA sempre chega pela ponte da espera leve (espera.ts).
function openedByHand(): boolean {
  if (bridge) return false;
  if (windows) return true;
  const stdin = fstatSync(0);
  return !stdin.isFIFO() && !stdin.isSocket();
}
const standalone = openedByHand();
// No pacote, quem o Claude Code chama é o lançador, que começa na espera leve (build/lancador.c).
// No Windows ele chama a espera leve direto. Sem "--", que o PowerShell engole antes de chegar no Claude Code.
const connectCmd = windows
  ? `claude mcp add creatoronai -e ELECTRON_RUN_AS_NODE=1 -s user "${process.execPath}" "${join(here, "espera.cjs")}"`
  : `claude mcp add creatoronai -- ${app.isPackaged ? `"${join(dirname(process.execPath), "CreatorOnAI")}"` : `"${process.execPath}" "${join(here, "main.js")}"`}`;

// Ajustes da janela num arquivo, porque o processo principal também precisa de alguns (abrir sozinho, pasta de exportação).
const prefsPath = join(app.getPath("userData"), "ajustes.json");
let prefs: Record<string, unknown> = {};
try {
  prefs = JSON.parse(readFileSync(prefsPath, "utf8"));
} catch {
  // Primeira abertura: sem arquivo ainda.
}
const pref = <T>(key: string, fallback: T): T => (prefs[key] === undefined ? fallback : (prefs[key] as T));

// Projetos recentes, num arquivo próprio.
const recentPath = join(app.getPath("userData"), "recentes.json");
let recentProjects: string[] = [];
try {
  recentProjects = JSON.parse(readFileSync(recentPath, "utf8")).filter((p: unknown) => typeof p === "string");
} catch {
  // Ainda sem recentes.
}
function addRecent(path: string) {
  recentProjects = [path, ...recentProjects.filter((p) => p !== path)].slice(0, 8);
  writeFile(recentPath, JSON.stringify(recentProjects, null, 2)).catch(() => {});
  buildMenu();
}

// Cópia automática: a cena é gravada alguns segundos depois de cada mudança, num arquivo por sessão.
// Cada sessão do Claude Code abre um app; com um arquivo só, uma apagaria a cópia da outra.
const recoveryDir = join(app.getPath("userData"), "recuperacao");
const recoveryFile = join(recoveryDir, `${Date.now()}-${process.pid}.creator`);
let recoveryInfo: { path: string; pieces: number; savedAt: string; project: string | null } | null = null;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Oferece a cópia mais nova de uma sessão que já fechou e guarda no máximo cinco.
function findRecovery() {
  mkdirSync(recoveryDir, { recursive: true });
  const closed = readdirSync(recoveryDir)
    .map((f) => ({ path: join(recoveryDir, f), m: /^(\d+)-(\d+)\.creator$/.exec(f) }))
    .filter((f) => f.m && !alive(Number(f.m[2])))
    .map((f) => ({ path: f.path, time: statSync(f.path).mtimeMs }))
    .sort((x, y) => y.time - x.time);
  for (const old of closed.slice(5)) rmSync(old.path, { force: true });
  for (const { path } of closed.slice(0, 5)) {
    try {
      const data = JSON.parse(readFileSync(path, "utf8"));
      if (data.pieces > 0) {
        recoveryInfo = { path, pieces: data.pieces, savedAt: data.savedAt, project: data.project ?? null };
        return;
      }
    } catch {
      // Cópia estragada: tenta a anterior.
    }
  }
}
try {
  findRecovery();
} catch {
  recoveryInfo = null;
}
const pendingRecovery = () => (recoveryInfo && existsSync(recoveryInfo.path) ? recoveryInfo : null);
let recoveryTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleRecovery() {
  if (recoveryTimer) clearTimeout(recoveryTimer);
  recoveryTimer = setTimeout(() => {
    recoveryTimer = null;
    // Cena vazia não vale guardar; apaga a cópia pra não oferecer recuperar o nada.
    if (countPieces() === 0) rm(recoveryFile, { force: true }).catch(() => {});
    else writeRecovery(recoveryFile).catch(() => {});
  }, 2000);
}

let viewer: BrowserWindow | null = null;
let selection: string | null = null;
let clientName: string | null = null;
const recent: Activity[] = [];

function makeWindow(mode: "viewer" | "render", show: boolean): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: show && process.env.CREATORONAI_VIEWER_HIDDEN !== "1",
    title: "CreatorOnAI",
    backgroundColor: "#16181c",
    titleBarStyle: windows ? "hidden" : "hiddenInset",
    // Os botões de minimizar e fechar do Windows, na cor e na altura da barra de cima (app.css).
    ...(windows ? { titleBarOverlay: { color: "#111113", symbolColor: "#a6a6ad", height: 43 } } : {}),
    icon: join(staticDir, "icon.png"),
    // Só no medidor: faz a janela que nunca abriu se comportar como a escondida de verdade.
    paintWhenInitiallyHidden: process.env.CREATORONAI_ESCONDIDA !== "1" || mode === "render",
    trafficLightPosition: { x: 14, y: 13 },
    webPreferences: {
      preload: join(staticDir, "preload.cjs"),
      // A janela das fotos trabalha escondida, e nos testes a do editor também. A de verdade, escondida ou minimizada, para.
      backgroundThrottling: mode === "viewer" && (!testing || process.env.CREATORONAI_ESCONDIDA === "1"),
    },
  });
  win.loadFile(join(staticDir, mode === "render" ? "render.html" : "index.html"));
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

function send(channel: string, data: unknown) {
  if (viewer && !viewer.isDestroyed()) viewer.webContents.send(channel, data);
}

// Malhas que a janela já recebeu: não vão de novo.
let sentGeometries = new Map<string, unknown>();
// Escondida, a janela não recebe a cena; quando volta, recebe uma vez só, a mais nova.
let awake = true;
let missed = false;
ipcMain.on("awake", (e, on: boolean) => {
  if (e.sender !== viewer?.webContents) return;
  awake = on;
  if (on && missed) pushScene();
});
let sceneNumber = 0;
function pushScene() {
  // Vários nomes vêm um por linha.
  if (selection && selection !== "*") selection = selection.split("\n").filter((n) => scene.getObjectByName(n)).join("\n") || null;
  // Montar a cena é caro (material inteligente); sem janela aberta não há pra quem mandar.
  if (!viewer || viewer.isDestroyed()) return;
  missed = !awake;
  if (missed) return;
  const light = onlyNew(snapshot(), sentGeometries);
  sentGeometries = light.sent;
  send("scene", { data: light.data, history: historyState(), selection, number: ++sceneNumber });
}

// Contas do material inteligente primeiro, em fatias. Mudança que chega no meio vai junto: a cena só é lida no fim.
let pushing: Promise<void> | null = null;
function pushSceneReady(): Promise<void> | null {
  if (pushing) return pushing;
  if (!viewer || viewer.isDestroyed() || !hasSmart()) {
    pushScene();
    return null;
  }
  return (pushing = smartReady().catch(() => {}).then(() => {
    pushing = null;
    pushScene();
  }));
}

// A IA manda várias mudanças de uma vez: a janela recebe a cena uma vez só por leva.
// Cena cara de montar espera mais entre uma leva e outra, pra sobrar tempo pra IA trabalhar.
let pushCost = 0;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
function pushSceneSoon() {
  pushTimer ??= setTimeout(async () => {
    pushTimer = null;
    const start = performance.now();
    await pushSceneReady();
    pushCost = performance.now() - start;
  }, Math.min(3000, Math.max(80, pushCost * 3)));
}

function pushStatus() {
  send("status", { standalone, client: clientName, connectCmd });
}

function openViewer() {
  if (headless || (viewer && !viewer.isDestroyed())) return;
  viewer = makeWindow("viewer", true);
  awake = true;
  viewer.webContents.once("did-finish-load", () => {
    pushStatus();
    for (const a of recent) send("activity", a);
    sentGeometries = new Map();
    pushScene();
    pushProject();
  });
  viewer.on("closed", () => {
    viewer = null;
    // Aberto pelo Finder, a janela escondida sozinha seguraria o app aberto pra sempre.
    if (standalone) renderer.close();
  });
  guardClose(viewer);
  // Teste da interface: CREATORONAI_UI_SCRIPT roda um script dentro da janela, imprime o resultado e fecha o app.
  const uiScript = process.env.CREATORONAI_UI_SCRIPT;
  if (uiScript) {
    const win = viewer;
    win.webContents.once("did-finish-load", async () => {
      try {
        const code = await readFile(uiScript, "utf8");
        const result = await win.webContents.executeJavaScript(code, true);
        process.stderr.write(`UI-RESULT ${JSON.stringify(result)}\n`);
      } catch (err) {
        process.stderr.write(`UI-RESULT ${JSON.stringify({ error: String(err) })}\n`);
      }
      app.quit();
    });
  }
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

// Malhas que a janela das fotos já tem. Se ela perder alguma, a cena vai inteira de novo.
let sentToRenderer = new Map<string, unknown>();
const renderer = hiddenWindow(() => makeWindow("render", false), () => (sentToRenderer = new Map()), Number(process.env.CREATORONAI_DESCANSO ?? 60));
async function render(req: RenderRequest): Promise<string[]> {
  try {
    return await renderOnce(req);
  } catch (err) {
    if (!sentToRenderer.size) throw err;
    sentToRenderer = new Map();
    if (!/não chegou na janela/.test(String(err))) throw err;
    return renderOnce(req);
  }
}

function renderOnce(req: RenderRequest): Promise<string[]> {
  if (req.target) find(req.target);
  return renderer.use((win) => shoot(win, req));
}

async function shoot(win: BrowserWindow, req: RenderRequest): Promise<string[]> {
  await ready(win);
  const id = ++renderSeq;
  // Montar a cena trava o processo: vem antes do relógio, senão o prazo estoura sem a foto nem ter começado.
  await smartReady();
  const { data, sent } = onlyNew(snapshot(), sentToRenderer);
  sentToRenderer = sent;
  const result = new Promise<string[]>((res, rej) => {
    const timer = setTimeout(() => rej(new Error("A foto passou de 60 segundos. Tente com target (uma peça ou grupo) e menos vistas, ou simplifique as malhas pesadas (describe_scene mostra os triângulos).")), 60000);
    ipcMain.once(`rendered:${id}`, (_e, pngs: string[] | { error: string }) => {
      clearTimeout(timer);
      if (Array.isArray(pngs)) res(pngs);
      else rej(new Error(pngs.error));
    });
  });
  win.webContents.send("render", { id, scene: data, ...req });
  return result;
}

// Conta pesada (abrir malha, passar detalhe) na janela escondida.
const work = <T>(kind: string, data: unknown): Promise<T> => renderer.use((win) => workIn<T>(win, kind, data));

async function workIn<T>(win: BrowserWindow, kind: string, data: unknown): Promise<T> {
  await ready(win);
  const id = ++renderSeq;
  const result = new Promise<T>((res, rej) => {
    const timer = setTimeout(() => rej(new Error("A conta passou de 5 minutos. Simplifique a malha ou diminua a imagem e tente de novo.")), 300000);
    ipcMain.once(`worked:${id}`, (_e, out: { ok: T } | { error: string }) => {
      clearTimeout(timer);
      if ("error" in out) rej(new Error(out.error));
      else res(out.ok);
    });
  });
  win.webContents.send("work", { id, kind, data });
  return result;
}

// Pede um trabalho pra janela escondida e espera a resposta.
const ask = <T extends object>(channel: string, reply: string, data: object, seconds: number, late: string): Promise<T> =>
  renderer.use((win) => askIn<T>(win, channel, reply, data, seconds, late));

async function askIn<T extends object>(win: BrowserWindow, channel: string, reply: string, data: object, seconds: number, late: string): Promise<T> {
  await ready(win);
  const id = ++renderSeq;
  const answer = new Promise<T>((res, rej) => {
    const timer = setTimeout(() => {
      ipcMain.removeAllListeners(`${reply}:${id}`);
      // Pode ter travado com um arquivo ruim: a próxima chamada abre outra.
      if (!win.isDestroyed()) win.destroy();
      rej(new Error(late));
    }, seconds * 1000);
    ipcMain.once(`${reply}:${id}`, (_e, out: T | { error: string }) => {
      clearTimeout(timer);
      if ("error" in out) rej(new Error(out.error));
      else res(out);
    });
  });
  win.webContents.send(channel, { id, ...data });
  return answer;
}

// O arquivo é montado na janela escondida, que desenha as texturas e sabe todos os formatos; aqui só grava.
async function exportModel({ path, format, light, only, sizeMm, textures, textureSize }: ExportRequest) {
  await simplifyReady;
  const base = basename(path, extname(path));
  await smartReady(only);
  const out = await ask<Exported>("export", "exported", { scene: exportSnapshot(light, only), light, format, base, sizeMm, textures, textureSize }, 120, "A exportação passou de 2 minutos. Simplifique as malhas pesadas ou exporte por partes com names.");
  if (light) lightStats.after = out.meshes;
  const files: Awaited<ReturnType<typeof writeExport>>[] = [];
  // O .stl junta pontos e tira triângulo sem área: vale a conta de quem gravou.
  const want = { ...out.want, ...(format === "stl" ? { triangles: out.triangles } : {}) };
  // Animação que se perdeu antes de a cena chegar na janela escondida também conta.
  if (!only) for (const c of animations.values()) if (!want.animations.some((a) => a.name.replace(/-loop$/, "") === c.name)) want.animations.push({ name: c.name, duration: c.duration, nodes: 1 });
  const done = async () => ({ ...out, files, check: await checkExport(work, files[0].path, want) });
  for (const f of out.files) files.push(await writeExport(f.name ? join(dirname(resolve(path)), f.name) : path, f.data));
  // Com níveis de longe, vai junto a cena da Godot que liga cada um na distância certa.
  const godot = format === "glb" ? godotScene(new Uint8Array(out.files[0].data).buffer, basename(files[0].path)) : null;
  if (!godot) return done();
  const file = `${files[0].path.replace(/\.glb$/i, "")}.tscn`;
  await writeFile(file, godot);
  return { ...(await done()), scene: file };
}

// .fbx, .stl, .ply e .dae viram .glb na janela escondida, e o importador segue dele.
const convertModel = (kind: string, bytes: Uint8Array) => ask<{ glb: Uint8Array; notes: string[] }>("convert", "converted", { kind, bytes }, 60, "O arquivo demorou mais de 1 minuto pra abrir. Simplifique no programa de origem ou exporte como .glb.");

const toolbox = createToolbox({
  exportModel,
  convertModel,
  work,
  changed: (source) => {
    // A janela só aparece quando alguém começa a modelar, não a cada sessão nova do Claude Code.
    if (pref("autoOpen", true)) openViewer();
    markDirty();
    scheduleRecovery();
    if (source === "voce") pushSceneReady();
    else pushSceneSoon();
  },
  projectSaved: addRecent,
  recoveryPath: () => pendingRecovery()?.path ?? null,
  // A cena recuperada passa a ter a cópia desta sessão; a antiga sai pra não ser oferecida de novo.
  recovered: async () => {
    const old = pendingRecovery();
    await writeRecovery(recoveryFile);
    if (old) await rm(old.path, { force: true });
    recoveryInfo = null;
    pushProject();
  },
  render,
  activity: (a) => {
    recent.push(a);
    if (recent.length > 200) recent.shift();
    send("activity", a);
  },
  getSelection: () => selection,
  setSelection: (name) => {
    selection = name;
    if (pref("autoOpen", true)) openViewer();
    send("select", name);
  },
});

// A janela usa as mesmas ferramentas da IA: o que a pessoa faz, a IA também consegue.
ipcMain.handle("invoke", async (_e, req: { tool: string; args: unknown }) => {
  const out = await toolbox.invoke(req.tool, req.args, "voce");
  // O número da cena vai junto: a janela só entrega a resposta depois que essa cena chegar.
  await pushing;
  return { out, number: sceneNumber };
});

ipcMain.on("selection", (_e, name: string | null) => {
  selection = name;
});

// Projeto: título da janela, ponto de "não salvo" do macOS e a barra da janela acompanham.
function pushProject() {
  const st = projectStatus();
  send("project", { ...st, recent: recentProjects, recovery: pendingRecovery() });
  if (viewer && !viewer.isDestroyed()) {
    viewer.setTitle(`${st.name} — CreatorOnAI`);
    if (!windows) {
      viewer.setDocumentEdited(st.dirty);
      viewer.setRepresentedFilename(st.path ?? "");
    }
  }
}
onProjectStatus(pushProject);

function parentWin() {
  return viewer && !viewer.isDestroyed() ? viewer : undefined;
}

function projectsDir() {
  const st = projectStatus();
  return st.path ? dirname(st.path) : app.getPath("documents");
}

async function openDialog() {
  const opts = {
    title: "Abrir projeto",
    defaultPath: projectsDir(),
    filters: [{ name: "Projeto do CreatorOnAI", extensions: [EXTENSION] }],
    properties: ["openFile"] as "openFile"[],
  };
  const win = parentWin();
  const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  if (res.canceled || !res.filePaths[0]) return null;
  return openPath(res.filePaths[0]);
}

async function openPath(path: string) {
  openViewer();
  const out = await toolbox.invoke("open_project", { path }, "voce");
  if (out.isError) {
    recentProjects = recentProjects.filter((p) => p !== path);
    buildMenu();
    pushProject();
  }
  return out;
}

async function saveAsDialog() {
  const st = projectStatus();
  const opts = {
    title: "Salvar projeto",
    defaultPath: join(projectsDir(), `${st.path ? st.name : "projeto"}.${EXTENSION}`),
    filters: [{ name: "Projeto do CreatorOnAI", extensions: [EXTENSION] }],
  };
  const win = parentWin();
  const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (res.canceled || !res.filePath) return null;
  return toolbox.invoke("save_project", { path: res.filePath }, "voce");
}

async function save() {
  return projectStatus().path ? toolbox.invoke("save_project", {}, "voce") : saveAsDialog();
}

// A janela (e o menu nativo) chamam as mesmas ferramentas da IA.
async function projectCommand(cmd: string, arg?: string) {
  switch (cmd) {
    case "new":
      return toolbox.invoke("new_project", {}, "voce");
    case "open":
      return openDialog();
    case "open-path":
      return arg ? openPath(arg) : null;
    case "save":
      return save();
    case "save-as":
      return saveAsDialog();
    case "recover":
      return toolbox.invoke("recover_last_scene", {}, "voce");
    case "status":
      pushProject();
      return null;
    case "export":
      return exportDialog();
  }
  return null;
}
ipcMain.handle("project", (_e, cmd: string, arg?: string) => projectCommand(cmd, arg));

// O que a janela pede ao exportar: formato, versão leve, só alguns objetos, e um arquivo por objeto numa pasta.
interface ExportChoice {
  format?: Format;
  light?: boolean;
  names?: string[];
  each?: boolean;
  textures?: "png" | "webp";
  texture_size?: number;
}

async function exportDialog({ format = "glb", light, names, each = false, textures, texture_size }: ExportChoice = {}) {
  if (!Object.hasOwn(formats, format)) return null;
  // O que a pessoa não escolheu agora vem dos Ajustes.
  light ??= format !== "stl" && pref("exportLight", false);
  if (format === "glb" || format === "gltf") {
    textures ??= pref<"png" | "webp">("exportTextures", "png");
    texture_size ??= pref("exportTextureSize", 0) || undefined;
  }
  const win = parentWin();
  const dir = pref("exportDir", "") || app.getPath("documents");
  let path: string;
  if (testing) {
    // Teste não abre a janela de salvar na tela: grava na pasta de dados dele.
    path = join(app.getPath("userData"), "exportados", `${each ? "*" : "modelo"}.${format}`);
  } else if (each) {
    const opts = { title: "Escolha a pasta: cada objeto vira um arquivo", buttonLabel: "Exportar aqui", defaultPath: dir, properties: ["openDirectory", "createDirectory"] as ("openDirectory" | "createDirectory")[] };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || !res.filePaths[0]) return null;
    path = join(res.filePaths[0], `*.${format}`);
  } else {
    const name = names?.length === 1 ? names[0].replace(/[/\\:*?"<>|]/g, "_") : "modelo";
    const opts = {
      title: `Exportar ${formats[format].label}: ${formats[format].use}`,
      defaultPath: join(dir, `${name}${light ? "-leve" : ""}.${format}`),
      filters: [{ name: formats[format].label, extensions: [format] }],
    };
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return null;
    path = res.filePath;
  }
  return toolbox.invoke("export_model", { path, light, names, textures, texture_size }, "voce");
}
ipcMain.handle("export-dialog", (_e, choice?: ExportChoice) => exportDialog(choice));

ipcMain.handle("choose-model", async () => {
  const win = parentWin();
  const opts = { title: "Trazer modelo", filters: [{ name: "Modelos 3D", extensions: importable }], properties: ["openFile"] as "openFile"[] };
  const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return res.canceled ? null : res.filePaths[0] ?? null;
});

ipcMain.handle("choose-image", async () => {
  const win = parentWin();
  const opts = { title: "Usar uma imagem", filters: [{ name: "Imagens", extensions: ["png", "jpg", "jpeg", "webp"] }], properties: ["openFile"] as "openFile"[] };
  const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return res.canceled ? null : res.filePaths[0] ?? null;
});

ipcMain.handle("prefs-get", () => prefs);
ipcMain.handle("prefs-set", async (_e, next: Record<string, unknown>) => {
  prefs = { ...prefs, ...next };
  await writeFile(prefsPath, JSON.stringify(prefs, null, 2));
  return prefs;
});

ipcMain.handle("choose-folder", async (_e, current: string) => {
  const win = viewer && !viewer.isDestroyed() ? viewer : undefined;
  const opts = { title: "Pasta padrão de exportação", defaultPath: current || app.getPath("documents"), properties: ["openDirectory", "createDirectory"] as ("openDirectory" | "createDirectory")[] };
  const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
  return res.canceled ? null : res.filePaths[0] ?? null;
});

// No desenvolvimento app.getVersion() devolve a versão do Electron; o package.json do projeto é a fonte certa.
function appVersion(): string {
  try {
    return JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")).version;
  } catch {
    return app.getVersion();
  }
}

ipcMain.handle("app-info", () => ({
  version: appVersion(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
  // O SDK não expõe a lista; o registro interno é a contagem real das ferramentas.
  tools: Object.keys((toolbox.server as unknown as { _registeredTools: object })._registeredTools ?? {}).length,
  userData: app.getPath("userData"),
}));

ipcMain.handle("clear-recent", async () => {
  recentProjects = [];
  await writeFile(recentPath, "[]");
  buildMenu();
  pushProject();
});
ipcMain.handle("open-copies", async () => {
  await mkdir(recoveryDir, { recursive: true });
  if (!testing) await shell.openPath(recoveryDir);
});

// Só abre o repositório do projeto: a janela não ganha um jeito de abrir qualquer endereço.
ipcMain.handle("open-repo", () => shell.openExternal("https://github.com/rafaeldominguesdev/creatoronai"));

// Menu nativo: o do app ganha Ajustes (⌘,), e Editar faz copiar e colar funcionar nos campos.
function openSettings() {
  if (!viewer || viewer.isDestroyed()) {
    openViewer();
    viewer?.webContents.once("did-finish-load", () => send("open-settings", null));
  } else {
    viewer.show();
    viewer.focus();
    send("open-settings", null);
  }
}

const macApp: Electron.MenuItemConstructorOptions[] = [
  { role: "services", label: "Serviços" },
  { type: "separator" },
  { role: "hide", label: "Ocultar CreatorOnAI" },
  { role: "hideOthers", label: "Ocultar outros" },
  { role: "unhide", label: "Mostrar tudo" },
  { type: "separator" },
];

// No Windows este menu não aparece (a janela tem o dela), mas os atalhos dele valem.
function buildMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "CreatorOnAI",
        submenu: [
          { role: "about", label: "Sobre o CreatorOnAI" },
          { type: "separator" },
          { label: "Ajustes…", accelerator: "CommandOrControl+,", click: openSettings },
          { type: "separator" },
          ...(windows ? [] : macApp),
          { role: "quit", label: "Encerrar CreatorOnAI" },
        ],
      },
      {
        label: "Arquivo",
        submenu: [
          { label: "Novo projeto", accelerator: "CommandOrControl+N", click: () => projectCommand("new") },
          { label: "Abrir…", accelerator: "CommandOrControl+O", click: () => projectCommand("open") },
          {
            label: "Abrir recente",
            enabled: recentProjects.length > 0,
            submenu: recentProjects.map((p) => ({ label: basename(p), click: () => projectCommand("open-path", p) })),
          },
          { type: "separator" },
          { label: "Salvar", accelerator: "CommandOrControl+S", click: () => projectCommand("save") },
          { label: "Salvar como…", accelerator: "Shift+CommandOrControl+S", click: () => projectCommand("save-as") },
          { type: "separator" },
          { label: "Trazer modelo…", accelerator: "CommandOrControl+I", click: () => send("import", null) },
          { label: "Exportar .glb…", accelerator: "CommandOrControl+E", click: () => projectCommand("export") },
          {
            label: "Exportar em outro formato",
            submenu: (Object.keys(formats) as Format[]).filter((f) => f !== "glb").map((f) => ({ label: `${formats[f].label}: ${formats[f].use}`, click: () => send("export-as", f) })),
          },
        ],
      },
      {
        label: "Editar",
        submenu: [
          { role: "cut", label: "Recortar" },
          { role: "copy", label: "Copiar" },
          { role: "paste", label: "Colar" },
          { label: "Selecionar tudo", accelerator: "CommandOrControl+A", click: () => send("select-all", null) },
        ],
      },
      {
        label: "Janela",
        submenu: [
          { role: "minimize", label: "Minimizar" },
          ...(windows ? [] : [{ role: "zoom", label: "Zoom" } as const]),
          { role: "close", label: "Fechar" },
          ...(windows ? [] : [{ type: "separator" } as const, { role: "front", label: "Trazer tudo pra frente" } as const]),
        ],
      },
    ]),
  );
}

// Aberto pelo Finder, fechar a janela encerra o app: pergunta antes de perder o que não foi salvo.
function guardClose(win: BrowserWindow) {
  win.on("close", (e) => {
    if (!standalone || !projectStatus().dirty || process.env.CREATORONAI_UI_SCRIPT || headless) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: "question",
      buttons: ["Salvar", "Cancelar", "Não salvar"],
      defaultId: 0,
      cancelId: 1,
      message: `Salvar as alterações em "${projectStatus().name}"?`,
      detail: "Se não salvar, a cena ainda pode ser recuperada da cópia automática na próxima abertura.",
    });
    if (choice === 2) return;
    e.preventDefault();
    if (choice === 0) {
      save().then((out) => {
        if (out && !out.isError) win.destroy();
      });
    }
  });
}

// Sem cena pra guardar, a cópia automática não precisa ficar.
app.on("will-quit", () => {
  if (recoveryTimer) {
    clearTimeout(recoveryTimer);
    if (projectStatus().dirty && countPieces() > 0) {
      try {
        writeFileSync(recoveryFile, JSON.stringify({ ...projectData(), pieces: countPieces(), project: projectStatus().path }));
      } catch {
        // Sem espaço ou sem permissão: não há o que fazer na saída.
      }
    }
  }
  if (!projectStatus().dirty) rmSync(recoveryFile, { force: true });
});

// Duplo clique num .creator: no Mac vem num aviso; no Windows, na linha de comando.
let pendingOpen: string | null = (windows && process.argv.slice(1).find((a) => a.toLowerCase().endsWith(`.${EXTENSION}`))) || null;
app.on("open-file", (e, path) => {
  e.preventDefault();
  if (app.isReady()) openPath(path);
  else pendingOpen = path;
});

// Sem isto o app sai quando a pessoa fecha a janela, e o Claude perde a cena.
app.on("window-all-closed", () => {
  if (standalone) app.quit();
});
app.on("activate", openViewer);

// Sem await no topo: no ESM do Electron o "ready" só dispara depois que este arquivo termina de carregar.
app.whenReady().then(async () => {
  buildMenu();
  if (process.platform === "darwin" && testing) app.dock?.hide();
  else if (!app.isPackaged) app.dock?.setIcon(join(staticDir, "icon.png"));
  if (standalone) {
    openViewer();
    const last = pref("reopenLast", false) ? recentProjects[0] : null;
    if (pendingOpen) openPath(pendingOpen);
    else if (last && existsSync(last)) openPath(last);
    return;
  }
  const { transport, input } = openSession();
  transport.onclose = () => app.quit();
  input.on("end", () => app.quit());
  if (bridge) input.on("close", () => app.quit());
  toolbox.server.server.oninitialized = () => {
    clientName = toolbox.server.server.getClientVersion()?.name ?? "IA";
    pushStatus();
  };
  await toolbox.server.connect(transport);
  // O app foi atualizado enquanto a sessão esperava: a lista de ferramentas que o cliente tem é a antiga.
  if (process.env.CREATORONAI_LISTA && process.env.CREATORONAI_LISTA !== appVersion()) toolbox.server.sendToolListChanged();
});
