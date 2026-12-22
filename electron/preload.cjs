const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("desktop", {
  pickFolder: () => ipcRenderer.invoke("pick-folder"),
  pickModel: () => ipcRenderer.invoke("pick-model"),
  placeBrowser: (id, box) => ipcRenderer.send("browser-place", id, box),
  focusBrowser: () => ipcRenderer.send("browser-focus"),
  onBrowserKey: (f) => { const g = (_e, k) => f(k); ipcRenderer.on("browser-key", g); return () => ipcRenderer.off("browser-key", g); },
  showFolder: (path) => ipcRenderer.invoke("show-folder", path),
});
