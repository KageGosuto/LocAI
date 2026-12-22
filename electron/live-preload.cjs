const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("live", {
  frame: (key, n, data) => ipcRenderer.send("live-frame", key, n, data),
  size: (width, height) => ipcRenderer.send("live-size", width, height),
  onAsk: (f) => { ipcRenderer.on("live-ask", (_e, what, n) => f(what, n)); },
  failed: (why) => ipcRenderer.send("live-failed", String(why)),
});
