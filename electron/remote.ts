// Shows this computer's screen to a phone and does what the phone asks, using screen.ts. A bar at the top of the screen says
// who is connected for as long as it lasts, with a button that ends it.
import { BrowserWindow, ipcMain, powerMonitor, powerSaveBlocker, screen, session } from "electron";
import path from "node:path";
import type { ScreenSource } from "../server/link.ts";
import * as pc from "./screen.ts";

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
export function bar(who: string, stop: () => void, low = false) {
  const area = screen.getPrimaryDisplay().workArea, width = 440, height = 44;
  const w = new BrowserWindow({ width, height, x: Math.round(area.x + (area.width - width) / 2), y: low ? area.y + area.height - height : area.y, frame: false, resizable: false, movable: true, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, focusable: false, show: false, alwaysOnTop: true, backgroundColor: "#17324a", title: "LocAI", webPreferences: { javascript: false, sandbox: true } });
  w.setAlwaysOnTop(true, "screen-saver");
  w.webContents.on("will-navigate", (e, url) => { e.preventDefault(); if (url.startsWith("locai://stop")) stop(); });
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.once("ready-to-show", () => w.showInactive());
  void w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8"><title>LocAI</title><style>body{margin:0;height:44px;display:flex;align-items:center;gap:10px;padding:0 6px 0 14px;font:14px "Segoe UI",system-ui,sans-serif;color:#fff;background:#17324a;-webkit-app-region:drag;box-sizing:border-box;overflow:hidden}i{width:9px;height:9px;border-radius:50%;background:#e8a33d;flex:none}span{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}a{-webkit-app-region:no-drag;color:#17324a;background:#fff;border-radius:6px;padding:6px 14px;text-decoration:none;font-weight:600}</style><i></i><span>${escape(who)} is using this computer</span><a href="locai://stop">Stop</a>`)}`);
  return w;
}

const number = (v: unknown, most: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(-most, Math.min(most, v)) : 0);
export function createRemote(connected: (names: string[]) => void): ScreenSource {
  return {
    connected,
    problem: () => "",
    open(o) {
      let display = pc.screens()[0]?.id, over = false, most = 1600;
      const own = session.fromPartition("live");
      own.setDisplayMediaRequestHandler((_r, done) => void pc.captureSource(display).then((video) => done({ video }), () => done({})));
      own.setPermissionRequestHandler((_w, p, done) => done((p as string) === "display-capture" || p === "media"));
      const w = new BrowserWindow({ show: false, webPreferences: { session: own, preload: path.join(__dirname, "live-preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
      const sign = bar(o.who, o.stop), awake = powerSaveBlocker.start("prevent-display-sleep");
      const say = (m: unknown) => { if (!over) o.send(JSON.stringify(m)); };
      const mine = (e: Electron.IpcMainEvent) => e.sender === w.webContents;
      const onFrame = (e: Electron.IpcMainEvent, key: boolean, n: number, data: ArrayBuffer) => {
        if (!mine(e) || over) return;
        const head = Buffer.alloc(5);
        head[0] = key ? 1 : 0; head.writeUInt32BE(n, 1);
        o.send(Buffer.concat([head, Buffer.from(data)]));
      };
      const onSize = (e: Electron.IpcMainEvent, width: number, height: number) => { if (mine(e)) say({ t: "video", codec: "vp8", width, height }); };
      const onFailed = (e: Electron.IpcMainEvent, why: string) => { if (mine(e)) o.end(why); };
      ipcMain.on("live-frame", onFrame); ipcMain.on("live-size", onSize); ipcMain.on("live-failed", onFailed);
      const list = () => { const all = pc.screens(); if (!all.some((s) => s.id === display)) { display = all[0]?.id; film(); } say({ t: "screens", list: all, now: display, control: pc.inputProblem() }); };
      let ready = false;
      const film = () => { if (ready && !w.isDestroyed()) void w.webContents.executeJavaScript(`begin(${JSON.stringify({ most, fps: 30 })})`, true).catch(() => {}); };
      const locked = () => say({ t: "locked", on: true }), unlocked = () => { say({ t: "locked", on: false }); film(); };
      powerMonitor.on("lock-screen", locked); powerMonitor.on("unlock-screen", unlocked);
      screen.on("display-added", list); screen.on("display-removed", list); screen.on("display-metrics-changed", list);
      void w.loadFile(path.join(__dirname, "live.html")).then(() => { ready = true; list(); film(); }).catch((e) => o.end(String(e)));
      w.webContents.on("render-process-gone", () => o.end("Showing the screen stopped by itself. Open it again."));

      return {
        message(m) {
          switch (m?.t) {
            case "ack": if (ready) w.webContents.send("live-ask", "ack", number(m.n, 2 ** 32)); return;
            case "refresh": if (ready) w.webContents.send("live-ask", "refresh"); return;
            case "show": if (m.id !== undefined && pc.screens().some((s) => s.id === m.id)) display = m.id; if (m.most) most = Math.max(640, Math.abs(number(m.most, 2560))); film(); return list();
            case "at": pc.moveTo(display, number(m.x, 1), number(m.y, 1)); return;
            case "by": pc.moveBy(number(m.dx, 4000), number(m.dy, 4000)); return;
            case "button": if (["left", "right", "middle"].includes(m.b)) pc.button(m.b, !!m.down); return;
            case "click": if (["left", "right", "middle"].includes(m.b)) pc.click(m.b, m.times === 2 ? 2 : 1); return;
            case "wheel": pc.wheel(number(m.dx, 2400), number(m.dy, 2400)); return;
            case "key": if (typeof m.k === "string" && m.k.length < 20) pc.key(m.k, !!m.down); return;
            case "text": if (typeof m.s === "string") pc.typeText(m.s.slice(0, 5000)); return;
          }
        },
        close() {
          over = true;
          pc.releaseAll();
          ipcMain.off("live-frame", onFrame); ipcMain.off("live-size", onSize); ipcMain.off("live-failed", onFailed);
          powerMonitor.off("lock-screen", locked); powerMonitor.off("unlock-screen", unlocked);
          screen.off("display-added", list); screen.off("display-removed", list); screen.off("display-metrics-changed", list);
          powerSaveBlocker.stop(awake);
          if (!w.isDestroyed()) w.destroy();
          if (!sign.isDestroyed()) sign.destroy();
        },
      };
    },
  };
}
