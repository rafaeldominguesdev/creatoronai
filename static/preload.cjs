const { contextBridge, ipcRenderer, webFrame, webUtils } = require("electron");

// A resposta de uma ferramenta e a cena nova vêm por caminhos diferentes, sem ordem certa.
// A resposta só é entregue depois da cena dela, senão a janela procura uma peça que ainda não tem.
let last = 0;
let waiting = [];
function arrived(number) {
  last = Math.max(last, number);
  for (const w of waiting) if (w.number <= last) w.done();
  waiting = waiting.filter((w) => w.number > last);
}
function sceneAt(number) {
  if (number <= last) return;
  return new Promise((done) => {
    waiting.push({ number, done });
    setTimeout(done, 3000);
  });
}

contextBridge.exposeInMainWorld("creator", {
  onScene: (fn) =>
    ipcRenderer.on("scene", (_e, data) => {
      fn(data);
      arrived(data.number ?? 0);
    }),
  onRender: (fn) => ipcRenderer.on("render", (_e, req) => fn(req)),
  onWork: (fn) => ipcRenderer.on("work", (_e, req) => fn(req)),
  worked: (id, result) => ipcRenderer.send(`worked:${id}`, result),
  onActivity: (fn) => ipcRenderer.on("activity", (_e, a) => fn(a)),
  onStatus: (fn) => ipcRenderer.on("status", (_e, s) => fn(s)),
  onSelect: (fn) => ipcRenderer.on("select", (_e, name) => fn(name)),
  rendered: (id, result) => ipcRenderer.send(`rendered:${id}`, result),
  onExport: (fn) => ipcRenderer.on("export", (_e, req) => fn(req)),
  exported: (id, result) => ipcRenderer.send(`exported:${id}`, result),
  onConvert: (fn) => ipcRenderer.on("convert", (_e, req) => fn(req)),
  converted: (id, result) => ipcRenderer.send(`converted:${id}`, result),
  invoke: async (tool, args) => {
    const { out, number } = await ipcRenderer.invoke("invoke", { tool, args });
    await sceneAt(number);
    return out;
  },
  onSelectAll: (fn) => ipcRenderer.on("select-all", () => fn()),
  setAwake: (awake) => ipcRenderer.send("awake", awake),
  setSelection: (name) => ipcRenderer.send("selection", name),
  exportDialog: (opts) => ipcRenderer.invoke("export-dialog", opts),
  onExportAs: (fn) => ipcRenderer.on("export-as", (_e, format) => fn(format)),
  chooseModel: () => ipcRenderer.invoke("choose-model"),
  chooseImage: () => ipcRenderer.invoke("choose-image"),
  filePath: (file) => webUtils.getPathForFile(file),
  onImport: (fn) => ipcRenderer.on("import", () => fn()),
  getPrefs: () => ipcRenderer.invoke("prefs-get"),
  setPrefs: (prefs) => ipcRenderer.invoke("prefs-set", prefs),
  chooseFolder: (current) => ipcRenderer.invoke("choose-folder", current),
  appInfo: () => ipcRenderer.invoke("app-info"),
  clearRecent: () => ipcRenderer.invoke("clear-recent"),
  openCopies: () => ipcRenderer.invoke("open-copies"),
  openRepo: () => ipcRenderer.invoke("open-repo"),
  onOpenSettings: (fn) => ipcRenderer.on("open-settings", () => fn()),
  setZoom: (factor) => webFrame.setZoomFactor(factor),
  onProject: (fn) => ipcRenderer.on("project", (_e, s) => fn(s)),
  onMenu: (fn) => ipcRenderer.on("menu", (_e, cmd) => fn(cmd)),
  project: (cmd, arg) => ipcRenderer.invoke("project", cmd, arg),
});
