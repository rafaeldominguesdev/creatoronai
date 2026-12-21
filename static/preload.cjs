const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("creator", {
  onScene: (fn) => ipcRenderer.on("scene", (_e, data) => fn(data)),
  onRender: (fn) => ipcRenderer.on("render", (_e, req) => fn(req)),
  onActivity: (fn) => ipcRenderer.on("activity", (_e, a) => fn(a)),
  onStatus: (fn) => ipcRenderer.on("status", (_e, s) => fn(s)),
  onSelect: (fn) => ipcRenderer.on("select", (_e, name) => fn(name)),
  rendered: (id, result) => ipcRenderer.send(`rendered:${id}`, result),
  onExport: (fn) => ipcRenderer.on("export", (_e, req) => fn(req)),
  exported: (id, result) => ipcRenderer.send(`exported:${id}`, result),
  invoke: (tool, args) => ipcRenderer.invoke("invoke", { tool, args }),
  setSelection: (name) => ipcRenderer.send("selection", name),
  exportDialog: () => ipcRenderer.invoke("export-dialog"),
});
