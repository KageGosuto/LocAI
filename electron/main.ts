// The desktop window. It starts the server in this process and shows its pages.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, Notification, safeStorage, shell, Tray, nativeImage, session, type MediaAccessPermissionRequest } from "electron";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { desk, goodbye, hidden } from "./background.ts";
import { createBrowser, shortcut } from "./browser.ts";
import { canFrame, createFrame, tuckAway } from "./frame.ts";
import { createHands } from "./hands.ts";
import { createRemote } from "./remote.ts";
import { createUpdater } from "./updater.ts";
import { createPlayer } from "./player.ts";
import { createSealed, nameScheme } from "./sandbox.ts";

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let server: { port: number; url: string; phones: { on(): boolean; off(): Promise<void> }; programs: { window(id: string): string; leave(): void }; leaving(): Promise<void>; close(): Promise<void> } | null = null;
let quitting = false;
let noticed = "";
// Somebody opened LocAI while it was still starting out of sight.
let wanted = false;
// "LocAI --quit" only ends it. Quitting by hand also puts in an update that is ready.
let justEnd = false;

/** Says that an agent finished or needs an answer. Skipped while the person is looking at LocAI. */
function notify(n: { title: string; text: string; agent: string }) {
  if (win?.isFocused()) return;
  noticed = `agents/${n.agent}`;
  const page = noticed;
  // Windows shows a tray balloon without needing a registered shortcut, which the zip version doesn't have.
  if (process.platform === "win32") return void tray?.displayBalloon({ title: n.title.slice(0, 60), content: n.text || n.title, icon: icon() });
  if (!Notification.isSupported()) return;
  const note = new Notification({ title: n.title, body: n.text, icon: icon() });
  note.on("click", () => open(page));
  note.show();
}

const stateFile = () => path.join(app.getPath("userData"), "window.json");
const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile(), "utf8")); } catch { return { width: 1280, height: 820 }; } };
const icon = () => nativeImage.createFromPath(path.join(__dirname, "icon.png"));

/** The menu of the icon near the clock. While phones are connected it names them and can cut them off. */
function trayMenu(phones: string[] = []) {
  if (!tray) return;
  tray.setToolTip(phones.length ? `LocAI, connected to ${phones.join(", ")}`.slice(0, 120) : "LocAI");
  tray.setContextMenu(Menu.buildFromTemplate([{ label: "Open LocAI", click: () => open() }, { label: "Agents", click: () => open("agents") }, { label: "Phone", click: () => open("phone") },
    ...(server?.phones.on() ? [{ label: "Turn off the phone link", click: () => void server?.phones.off().then(() => trayMenu()) }] : []), { type: "separator" as const }, { label: "Quit", click: () => app.quit() }]));
}

/** Turns a page that LocAI wrote into a PDF. It loads without scripts, and nothing in it can reach the internet or other files. */
async function print(html: string) {
  const file = path.join(app.getPath("temp"), `locai-${randomUUID()}.html`), only = session.fromPartition(`print-${randomUUID()}`);
  fs.writeFileSync(file, html);
  // Windows and Chromium can spell the folder differently, so the page is known by its random name.
  const name = `/${path.basename(file)}`, w = new BrowserWindow({ show: false, webPreferences: { session: only, javascript: false, sandbox: true } });
  only.webRequest.onBeforeRequest((r, done) => done({ cancel: !(r.url.startsWith("file:") && r.url.endsWith(name)) && !r.url.startsWith("data:") }));
  try {
    await w.loadFile(file);
    const small = "font-size:8px;width:100%;text-align:center;color:#66747f";
    return await w.webContents.printToPDF({ printBackground: true, pageSize: ["US", "CA", "MX", "PH", "CL", "CO"].includes(app.getLocaleCountryCode()) ? "Letter" : "A4", displayHeaderFooter: true, headerTemplate: "<span></span>", footerTemplate: `<div style="${small}"><span class="pageNumber"></span></div>`, margins: { top: 0.8, bottom: 0.8, left: 0.8, right: 0.8 } });
  } finally { w.destroy(); fs.rmSync(file, { force: true }); }
}

const dataDir = () => process.env.LOCAI_DATA || path.join(process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "LocAI") : app.getPath("userData"), "data");
const browser = createBrowser({ window: () => win, folder: dataDir });
const frame = createFrame(() => win);

function open(page = "") {
  if (win) { win.show(); win.focus(); if (page) void win.loadURL(`http://127.0.0.1:${server!.port}/#/${page}`); return; }
  const s = readState();
  win = new BrowserWindow({
    ...s, minWidth: 860, minHeight: 560, show: false, icon: icon(), title: "LocAI", autoHideMenuBar: true, backgroundColor: nativeTheme.shouldUseDarkColors ? "#17212b" : "#f3f6f8",
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: process.platform !== "linux" },
  });
  if (s.maximized) win.maximize();
  win.once("ready-to-show", () => win?.show());
  // The pages outlive the window, so a model can finish what it is doing.
  win.on("close", () => { browser.place(null); frame.release(); server?.programs.leave(); if (win) fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); });
  win.on("closed", () => { win = null; });
  const mine = `http://127.0.0.1:${server!.port}/`;
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) void shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith(mine)) { e.preventDefault(); if (/^https?:/.test(url)) void shell.openExternal(url); } });
  win.webContents.session.setPermissionRequestHandler((_w, p, done, d) => {
    // The microphone is for speaking instead of typing. The camera stays off.
    const kinds = (d as MediaAccessPermissionRequest).mediaTypes || [];
    done(p === "clipboard-sanitized-write" || (p === "media" && kinds.length > 0 && kinds.every((t) => t === "audio")));
  });
  win.webContents.on("before-input-event", (e, k) => {
    if (k.type !== "keyDown" || !win?.webContents.getURL().includes("#/browser")) return;
    const c = shortcut(k);
    if (c) { e.preventDefault(); win.webContents.send("browser-key", c); }
  });
  win.webContents.on("did-start-navigation", (d) => { if (d.isMainFrame && !d.isSameDocument) { browser.place(null); frame.release(); } });
  win.webContents.on("render-process-gone", (_e, d) => { frame.release(); if (d.reason !== "clean-exit" && !quitting) setTimeout(() => win?.webContents.reload(), 1000); });
  void win.loadURL(server!.url + (page ? `#/${page}` : ""));
}

nameScheme();
// "LocAI --quit" ends the copy that is running, for scripts and tests.
const ends = (args: string[]) => args.includes("--quit");
if (!app.requestSingleInstanceLock() || ends(process.argv)) app.quit();
else {
  app.on("second-instance", (_e, args) => { if (ends(args)) { justEnd = true; return app.quit(); } if (hidden(args)) return; if (server) open(); else wanted = true; });
  app.on("window-all-closed", () => { /* Training and agents keep going. Quit from the tray. */ });
  app.on("activate", () => { if (server) open(); else wanted = true; });
  app.on("before-quit", (e) => {
    if (quitting) return;
    e.preventDefault();
    quitting = true;
    // Starting the setup file comes first. It waits until this program has ended.
    void (justEnd ? Promise.resolve() : Promise.race([server?.leaving(), new Promise((r) => setTimeout(r, 15000))]))
      .then(() => Promise.race([server?.close(), new Promise((r) => setTimeout(r, 6000))])).finally(() => { goodbye(); browser.shutdown(); app.quit(); });
  });
  void app.whenReady().then(async () => {
    try {
      Menu.setApplicationMenu(process.platform === "darwin" ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "windowMenu" }]) : null);
      const { startServer } = await import(pathToFileURL(path.join(__dirname, "server.mjs")).href);
      // Chromium on Linux can report encryption with the basic_text fallback.
      const locked = safeStorage.isEncryptionAvailable() && (process.platform !== "linux" ||
        ["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"].includes(safeStorage.getSelectedStorageBackend()));
      server = await startServer({
        trash: (p: string) => shell.trashItem(p),
        notify,
        print,
        desk,
        updater: createUpdater(() => !win),
        // Not when LocAI runs from its source, unless a test brings its own.
        magnitude: app.isPackaged || !!process.env.LOCAI_MAGNITUDE_RELEASES,
        hermes: app.isPackaged || !!process.env.LOCAI_HERMES_SOURCE,
        player: createPlayer(() => `http://127.0.0.1:${server!.port}`),
        sealed: createSealed(() => path.join(__dirname, "pyodide")),
        dataDir: dataDir(),
        browser: browser.driver,
        screen: createRemote(trayMenu),
        tuckAway: canFrame() ? tuckAway : undefined,
        hands: createHands(() => win, dataDir),
        cipher: locked ? { encrypt: (t: string) => safeStorage.encryptString(t).toString("base64"), decrypt: (t: string) => safeStorage.decryptString(Buffer.from(t, "base64")) } : undefined,
      });
      ipcMain.handle("pick-folder", async () => { const r = await dialog.showOpenDialog(win!, { properties: ["openDirectory"] }); return r.filePaths[0] || null; });
      ipcMain.handle("pick-model", async () => { const r = await dialog.showOpenDialog(win!, { properties: ["openFile"], filters: [{ name: "GGUF models", extensions: ["gguf"] }] }); return r.filePaths[0] || null; });
      ipcMain.handle("show-folder", (_e, p: string) => { if (typeof p === "string" && fs.existsSync(p) && fs.statSync(p).isDirectory()) void shell.openPath(p); });
      const box = (r: any) => (r && ["x", "y", "width", "height"].every((k) => Number.isFinite(r[k])) ? r : undefined);
      ipcMain.on("browser-place", (e, id, r) => { if (e.sender === win?.webContents) browser.place(typeof id === "string" ? id : null, box(r)); });
      ipcMain.on("can-frame", (e) => { e.returnValue = canFrame(); });
      ipcMain.on("program-place", (e, id, r, covered) => { if (e.sender === win?.webContents) frame.place(typeof id === "string" ? server!.programs.window(id) : "", box(r) || null, covered === true); });
      ipcMain.on("browser-focus", (e) => { if (e.sender === win?.webContents) browser.focus(); });
      if (!hidden() || wanted) open();
      const small = icon().resize({ width: 16, height: 16 });
      if (process.platform === "darwin") small.addRepresentation({ scaleFactor: 2, buffer: icon().resize({ width: 32, height: 32 }).toPNG() });
      tray = new Tray(small);
      trayMenu();
      // On a Mac a click opens the menu.
      if (process.platform !== "darwin") tray.on("click", () => open());
      tray.on("balloon-click", () => open(noticed));
    } catch (e) {
      console.error(e);
      dialog.showErrorBox("LocAI couldn't start", e instanceof Error ? e.message : String(e));
      quitting = true;
      goodbye();
      app.quit();
    }
  });
}
