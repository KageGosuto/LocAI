// The web pages of the shared browser. Each tab is a Chromium view inside LocAI's window, with its own profile that is
// separate from LocAI's interface. Who may do what is decided in server/browser.ts. This file only carries it out.
import { BaseWindow, clipboard, dialog, Menu, session, WebContentsView, type BrowserWindow, type Session, type WebContents } from "electron";
import path from "node:path";
import type { Driver, Hooks } from "../server/browser.ts";

interface View { id: string; view: WebContentsView; wc: WebContents; acting: number; touched: number; model: boolean; attached: boolean; said: string[] }
const WORLD = 4100;
const web = (u: string) => /^https?:\/\//i.test(u);

export function createBrowser(o: { window: () => BrowserWindow | null; folder: () => string }) {
  const views = new Map<string, View>();
  let hooks: Hooks, ses: Session, park: BaseWindow | null = null, front: string | null = null, box: Electron.Rectangle | null = null, full = false;
  const of = (id: string) => { const v = views.get(id); if (!v) throw new Error("That tab is closed."); return v; };
  const byContents = (id?: number) => [...views.values()].find((v) => v.wc.id === id);
  // Pages nobody is looking at stay in a window that is never shown, so that they keep working.
  const parking = () => (park && !park.isDestroyed() ? park : (park = new BaseWindow({ show: false, width: 1280, height: 860 })));

  function profile() {
    if (ses) return ses;
    ses = session.fromPath(path.join(o.folder(), "browser"));
    // Sites treat an unknown browser name as broken, so say only which Chromium this is.
    ses.setUserAgent(ses.getUserAgent().replace(/\s(LocAI|locai|Electron)\/\S+/g, ""));
    ses.webRequest.onBeforeRequest((d, done) => {
      if (!/^(https?|wss?):/i.test(d.url)) return done({});
      const v = byContents(d.webContentsId);
      // A request without a tab comes from a site's background worker.
      if (v ? !v.model : ![...views.values()].some((x) => x.model)) return done({});
      hooks.allow(v?.id || "", { url: d.url, method: d.method, page: d.resourceType === "mainFrame" }).then((ok) => done({ cancel: !ok }), () => done({ cancel: true }));
    });
    const safe = new Set(["fullscreen", "clipboard-sanitized-write", "pointerLock"]);
    const asks: Record<string, string> = { media: "use your camera or microphone", geolocation: "know where you are", "clipboard-read": "read what you copied", openExternal: "open another program" };
    ses.setPermissionCheckHandler((_w, p) => safe.has(p));
    ses.setPermissionRequestHandler((w, p, done, d) => {
      const v = byContents(w.id), win = o.window();
      if (safe.has(p)) return done(true);
      if (!v || v.model || !asks[p] || !win || front !== v.id) return done(false);
      const site = (() => { try { return new URL(d.requestingUrl || w.getURL()).host; } catch { return "This page"; } })();
      void dialog.showMessageBox(win, { type: "question", message: `Let ${site} ${asks[p]}?`, detail: p === "openExternal" ? String((d as any).externalURL || "").slice(0, 200) : undefined, buttons: ["Don't allow", "Allow"], defaultId: 0, cancelId: 0 }).then((r) => done(r.response === 1));
    });
    ses.on("will-download", (e, item, w) => {
      const v = byContents(w?.id);
      if (!v || v.model) { e.preventDefault(); v?.said.push(`The page tried to download "${item.getFilename()}". Only the user can save files, so it was stopped.`); return; }
      item.once("done", (_e, state) => hooks.note(v.id, state === "completed" ? `Saved ${path.basename(item.getSavePath())}` : state === "cancelled" ? "" : "The download didn't finish"));
    });
    return ses;
  }

  /** A site's small picture, fetched the way its page is. LocAI's own window loads nothing from the internet. */
  async function siteIcon(url: string) {
    try {
      const r = await profile().fetch(url, { credentials: "omit", signal: AbortSignal.timeout(10000) }), type = (r.headers.get("content-type") || "").split(";")[0].trim(), chunks: Uint8Array[] = [];
      if (!r.ok || !r.body || !/^image\/[\w.+-]+$/.test(type)) return "";
      let size = 0;
      for await (const c of r.body as any as AsyncIterable<Uint8Array>) { if ((size += c.length) > 100_000) return ""; chunks.push(c); }
      return `data:${type};base64,${Buffer.concat(chunks).toString("base64")}`;
    } catch { return ""; }
  }

  function wire(v: View) {
    const { wc, id } = v;
    const tell = (extra = {}) => { if (!wc.isDestroyed()) hooks.changed(id, { url: web(wc.getURL()) ? wc.getURL() : undefined, title: wc.getTitle(), loading: wc.isLoadingMainFrame(), back: wc.navigationHistory.canGoBack(), forward: wc.navigationHistory.canGoForward(), ...extra }); };
    wc.on("did-start-navigation", (d) => { if (d.isMainFrame && !d.isSameDocument) tell({ error: "", icon: "" }); });
    wc.on("did-navigate", () => { tell(); hooks.visited(id); });
    wc.on("did-navigate-in-page", (_e, _u, main) => { if (main) { tell(); hooks.visited(id); } });
    wc.on("page-title-updated", () => { tell(); hooks.visited(id); });
    wc.on("page-favicon-updated", (_e, list) => { const u = list.find((x) => /^https:/.test(x)), site = () => URL.parse(wc.getURL())?.host, at = site(); void (u ? siteIcon(u) : Promise.resolve("")).then((icon) => { if (!wc.isDestroyed() && site() === at) tell({ icon }); }); });
    for (const e of ["did-start-loading", "did-stop-loading"] as const) wc.on(e as any, () => tell());
    wc.on("did-fail-load", (_e, code, text, url, main) => { if (main && code !== -3) tell({ url, error: code === -20 ? "LocAI blocked this address for models." : reason(code, text) }); });
    wc.on("render-process-gone", (_e, d) => { if (d.reason !== "clean-exit") tell({ error: "This page crashed. Reload it to try again." }); });
    wc.on("found-in-page", (_e, r) => { if (r.finalUpdate) hooks.found(id, r.matches ? `${r.activeMatchOrdinal} of ${r.matches}` : "Not found"); });
    // A click or a key from the person takes a tab over from a model. Clicks sent for the model look the same, so those are marked.
    wc.on("before-mouse-event", (e, m) => {
      if (m.type !== "mouseDown" || v.acting) return;
      v.touched = Date.now();
      if (v.model) { e.preventDefault(); hooks.touched(id); }
    });
    wc.on("before-input-event", (e, k) => {
      if (k.type !== "keyDown") return;
      v.touched = Date.now();
      const c = shortcut(k);
      if (c) { e.preventDefault(); o.window()?.webContents.send("browser-key", c); if (c === "address" || c === "find") o.window()?.webContents.focus(); return; }
      if (v.model && !["Control", "Shift", "Alt", "Meta"].includes(k.key)) { e.preventDefault(); hooks.touched(id); }
    });
    // Links that open other programs are asked about below when the person has the tab, and never followed for a model.
    wc.on("will-navigate", (e) => { if (v.model && !web(e.url) && !/^(about|blob|data):/.test(e.url)) e.preventDefault(); });
    wc.setWindowOpenHandler(({ url, disposition }) => {
      // Chromium's own pop-up blocker isn't part of Electron: a page may open a tab only right after someone used it.
      if ((url && url !== "about:blank" && !web(url)) || Date.now() - v.touched > 1500) return { action: "deny" };
      const child = hooks.opened(id, disposition === "background-tab");
      if (!child) return { action: "deny" };
      return { action: "allow", outlivesOpener: true, createWindow: (opts) => adopt(child, new WebContentsView({ webContents: (opts as any).webContents, webPreferences: opts.webPreferences })).wc };
    });
    // A video that fills the screen gets the whole window until it ends.
    wc.on("enter-html-full-screen", () => { if (front === id) { full = true; fit(); setTimeout(fit, 300); } });
    wc.on("leave-html-full-screen", () => { full = false; fit(); });
    wc.on("context-menu", (_e, p) => {
      if (v.model) return;
      const items: Electron.MenuItemConstructorOptions[] = [];
      if (web(p.linkURL)) items.push({ label: "Open link in a new tab", click: () => hooks.wants(p.linkURL) }, { label: "Copy link", click: () => clipboard.writeText(p.linkURL) }, { type: "separator" });
      if (p.mediaType === "image" && web(p.srcURL)) items.push({ label: "Save picture", click: () => wc.downloadURL(p.srcURL) }, { type: "separator" });
      if (p.isEditable) items.push({ role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" });
      else if (p.selectionText) items.push({ role: "copy" }, { label: "Search for this", click: () => hooks.wants(p.selectionText) });
      if (!items.length) items.push({ label: "Back", enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() }, { label: "Forward", enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() }, { label: "Reload", click: () => wc.reload() }, { type: "separator" }, { label: "Print", click: () => wc.print() });
      Menu.buildFromTemplate(items).popup({ window: o.window() || undefined });
    });
    wc.on("destroyed", () => { if (views.get(id) === v) { views.delete(id); if (front === id) front = null; hooks.closed(id); } });
    wc.debugger.on("detach", () => { v.attached = false; });
    wc.debugger.on("message", (_e, m, p) => {
      if (m !== "Page.javascriptDialogOpening") return;
      // A page's own question could confirm something real, so for a model the answer is always no.
      const yes = p.type === "alert" || p.type === "beforeunload";
      void wc.debugger.sendCommand("Page.handleJavaScriptDialog", { accept: yes }).catch(() => {});
      if (p.type !== "beforeunload") v.said.push(yes ? `The page showed a message: "${String(p.message).slice(0, 300)}"` : `The page asked "${String(p.message).slice(0, 300)}" and LocAI answered no. If the answer should be yes, use browse_handoff so the user can do it.`);
    });
  }
  function adopt(id: string, view: WebContentsView) {
    const v: View = { id, view, wc: view.webContents, acting: 0, touched: 0, model: false, attached: false, said: [] };
    views.set(id, v);
    view.setBackgroundColor("#ffffff");
    parking().contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, width: 1280, height: 860 });
    wire(v);
    driver.setModel(id, hooks.isModel(id));
    return v;
  }
  async function attach(v: View) {
    if (v.attached) return;
    v.wc.debugger.attach("1.3");
    v.attached = true;
    const c = (m: string, p?: any) => v.wc.debugger.sendCommand(m, p);
    await c("Page.enable");
    await c("Page.setInterceptFileChooserDialog", { enabled: true });
    await c("Emulation.setFocusEmulationEnabled", { enabled: true });
  }
  async function act(id: string, f: (send: (m: string, p?: any) => Promise<any>) => Promise<void>) {
    const v = of(id);
    await attach(v);
    if (!v.model) throw new Error("The user has this tab.");
    v.acting++; v.touched = Date.now();
    try { await f((m, p) => v.wc.debugger.sendCommand(m, p)); } finally { setTimeout(() => v.acting--, 30); }
  }

  const driver: Driver = {
    start: (h) => { hooks = h; },
    create: (id) => { if (!views.has(id)) adopt(id, new WebContentsView({ webPreferences: { session: profile(), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })); },
    has: (id) => views.has(id),
    close: (id) => { const v = views.get(id); if (!v) return; views.delete(id); if (front === id) front = null; v.view.setVisible(false); v.wc.close(); },
    load: (id, url) => { void of(id).wc.loadURL(url).catch(() => { /* Reported by did-fail-load. */ }); },
    move: (id, to) => { const w = of(id).wc, h = w.navigationHistory; if (to === "back") h.goBack(); else if (to === "forward") h.goForward(); else if (to === "reload") w.reload(); else w.stop(); },
    loading: (id) => of(id).wc.isLoadingMainFrame(),
    run: (id, code) => of(id).wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]),
    click: (id, x, y) => act(id, async (c) => {
      await c("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      for (const type of ["mousePressed", "mouseReleased"]) await c("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    }),
    insert: (id, text) => act(id, async (c) => { text ? await c("Input.insertText", { text }) : await press(c, "Delete", 46); }),
    enter: (id) => act(id, (c) => press(c, "Enter", 13, "\r")),
    said: (id) => { const v = views.get(id); return v ? v.said.splice(0) : []; },
    setModel: (id, on) => {
      const v = views.get(id);
      if (!v) return;
      v.model = on;
      if (on) void attach(v).catch(() => {});
      else if (v.attached) { v.attached = false; try { v.wc.debugger.detach(); } catch { /* Already gone. */ } }
    },
    find: (id, text, next) => { const w = of(id).wc; if (text) w.findInPage(text, { findNext: !next, forward: next !== "back" }); else w.stopFindInPage("clearSelection"); },
    zoom: (id, by) => { const w = of(id).wc; w.zoomFactor = by ? Math.min(3, Math.max(0.3, Math.round((w.zoomFactor + by) * 10) / 10)) : 1; return w.zoomFactor; },
    addresses: async (url) => {
      if ((await profile().resolveProxy(url)) !== "DIRECT") return [];
      return (await profile().resolveHost(new URL(url).hostname.replace(/^\[|\]$/g, "")).catch(() => ({ endpoints: [] as any[] }))).endpoints.map((e) => e.address);
    },
    clear: async () => { await profile().clearStorageData(); await profile().clearCache(); await profile().clearAuthCache(); },
  };
  const press = async (c: (m: string, p?: any) => Promise<any>, key: string, code: number, text?: string) => {
    await c("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, code: key, windowsVirtualKeyCode: code, text });
    await c("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: code });
  };

  /** Puts one tab over the space the interface keeps for it, or takes it away. */
  function place(id: string | null, r?: { x: number; y: number; width: number; height: number }) {
    const win = o.window();
    if (front && front !== id) { const old = views.get(front); if (old) parking().contentView.addChildView(old.view); old?.view.setBounds({ x: 0, y: 0, width: 1280, height: 860 }); front = null; full = false; }
    const v = id ? views.get(id) : null;
    if (!v || !win || !r) return;
    if (front !== id) { win.contentView.addChildView(v.view); front = id; }
    const z = win.webContents.zoomFactor;
    box = { x: Math.round(r.x * z), y: Math.round(r.y * z), width: Math.max(1, Math.round(r.width * z)), height: Math.max(1, Math.round(r.height * z)) };
    fit();
  }
  function fit() {
    const v = front ? views.get(front) : null, win = o.window();
    if (!v || !win || !box) return;
    const [width, height] = win.getContentSize();
    v.view.setBounds(full ? { x: 0, y: 0, width, height } : box);
  }
  return { driver, place, focus: () => { if (front) views.get(front)?.wc.focus(); }, shutdown: () => { for (const v of [...views.values()]) driver.close(v.id); if (park && !park.isDestroyed()) park.destroy(); } };
}

const reason = (code: number, text: string) => (code === -105 || code === -137 ? "This site can't be found. Check the address." : code === -106 ? "This computer is offline." : code === -102 ? "The site refused the connection." : code === -118 || code === -7 ? "The site took too long to answer." : code <= -200 && code > -300 ? "This site's security certificate isn't valid, so the page wasn't opened." : `The page couldn't be opened (${text || code}).`);
export function shortcut(k: { key: string; control: boolean; meta: boolean; alt: boolean; shift: boolean }) {
  const key = k.key.toLowerCase();
  if (k.alt && !k.control) return key === "arrowleft" ? "back" : key === "arrowright" ? "forward" : "";
  if (key === "f5") return "reload";
  if (!(k.control || k.meta) || k.alt) return "";
  if (key === "tab") return k.shift ? "previous" : "next";
  return ({ t: "new", w: "close", l: "address", f: "find", r: "reload", "+": "in", "=": "in", "-": "out", 0: "reset" } as Record<string, string>)[key] || "";
}
