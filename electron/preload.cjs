const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("desktop", {
  pickFolder: () => ipcRenderer.invoke("pick-folder"),
  pickModel: () => ipcRenderer.invoke("pick-model"),
  showFolder: (path) => ipcRenderer.invoke("show-folder", path),
});
