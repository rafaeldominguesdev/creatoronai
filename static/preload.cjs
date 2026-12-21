const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("creator", {
  onScene: (fn) => ipcRenderer.on("scene", (_e, data) => fn(data)),
  onRender: (fn) => ipcRenderer.on("render", (_e, req) => fn(req)),
  rendered: (id, result) => ipcRenderer.send(`rendered:${id}`, result),
  userEdit: (edit) => ipcRenderer.send("user-edit", edit),
  onStandalone: (fn) => ipcRenderer.on("standalone", (_e, bin) => fn(bin)),
});
