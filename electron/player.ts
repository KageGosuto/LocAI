// Plays a model's game out of sight for a few seconds: no internet, no files, only the game's own address. Keys go to the game
// alone, so nothing is typed anywhere else on the computer.
import { randomUUID } from "node:crypto";
import { BrowserWindow, session, type NativeImage } from "electron";
import type { Player } from "../server/godot-tools.ts";

const stuck = "The game stopped answering. Look for a loop that never ends.";
const width = 960, height = 540;
const named: Record<string, [string, string, number]> = {
  left: ["ArrowLeft", "ArrowLeft", 37], up: ["ArrowUp", "ArrowUp", 38], right: ["ArrowRight", "ArrowRight", 39], down: ["ArrowDown", "ArrowDown", 40],
  space: ["Space", " ", 32], enter: ["Enter", "Enter", 13], return: ["Enter", "Enter", 13], escape: ["Escape", "Escape", 27], esc: ["Escape", "Escape", 27], tab: ["Tab", "Tab", 9], backspace: ["Backspace", "Backspace", 8],
  shift: ["ShiftLeft", "Shift", 16], ctrl: ["ControlLeft", "Control", 17], control: ["ControlLeft", "Control", 17], alt: ["AltLeft", "Alt", 18],
};
function keyOf(name: string) {
  const n = name.toLowerCase().replace(/^arrow[ _]?|[ _]?(arrow|key)$/g, "");
  if (named[n]) return named[n];
  if (/^[a-z]$/.test(n)) return [`Key${n.toUpperCase()}`, n, n.toUpperCase().charCodeAt(0)] as const;
  if (/^\d$/.test(n)) return [`Digit${n}`, n, n.charCodeAt(0)] as const;
  throw new Error(`There is no key called "${name}". Use names such as Left, Space, Enter, A or 1.`);
}

export function createPlayer(base: () => string): Player {
  return async ({ url, seconds, steps, signal }) => {
    const pressed = steps.map((s) => ({ ...s, keys: s.keys.map(keyOf) }));
    const at = new URL(url, base()), root = at.href.replace(/[^/]*$/, ""), own = session.fromPartition(`play-${randomUUID()}`);
    // The game's own server is on this computer, so nothing may send it through a proxy.
    await own.setProxy({ mode: "direct" });
    own.webRequest.onBeforeRequest((r, done) => done({ cancel: !(r.url.startsWith(root) || /^(data|blob):/.test(r.url)) }));
    own.setPermissionRequestHandler((_w, _p, done) => done(false));
    own.setPermissionCheckHandler(() => false);
    const w = new BrowserWindow({ show: false, width, height, useContentSize: true, webPreferences: { session: own, offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } }), wc = w.webContents;
    wc.setAudioMuted(true);
    wc.setFrameRate(30);
    wc.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("will-navigate", (e) => e.preventDefault());
    const said: { kind: string; text: string }[] = [];
    let size = 0, last: NativeImage | null = null, gone = "";
    wc.on("console-message", (e) => { if (size < 60000) { said.push({ kind: e.level === "error" ? "error" : "log", text: e.message.slice(0, 2000) }); size += e.message.length; } });
    wc.on("paint", (_e, _r, image) => { last = image; });
    wc.on("render-process-gone", (_e, d) => { gone = d.reason === "oom" ? "The game ran out of memory." : "The game crashed."; });
    const wait = (ms: number) => new Promise<void>((ok, no) => { const t = setTimeout(done, ms); function done() { signal.removeEventListener("abort", stop); ok(); } function stop() { clearTimeout(t); no(signal.reason); } if (signal.aborted) return stop(); signal.addEventListener("abort", stop, { once: true }); });
    // A game caught in an endless loop never answers, so nothing waits for it for long.
    const send = (method: string, params: object) => Promise.race([wc.debugger.sendCommand(method, params).catch(() => {}), wait(1500)]);
    try {
      wc.debugger.attach("1.3");
      void w.loadURL(at.href).catch(() => {});
      await send("Emulation.setFocusEmulationEnabled", { enabled: true });
      // Godot takes its loading picture away when the game begins.
      let begun = false, refused = "", heard = Date.now();
      for (const from = Date.now(); !begun && !gone && !refused && Date.now() - from < 60000 && Date.now() - heard < 20000; ) { await wait(150); begun = (await Promise.race([wc.executeJavaScript("!document.getElementById('canvas') ? '' : !document.getElementById('status') ? 'begun' : document.getElementById('status-notice')?.style.display === 'block' ? document.getElementById('status-notice').innerText : ''").catch(() => ""), wait(1500)]).then((s) => { if (typeof s === "string") heard = Date.now(); if (s && s !== "begun") refused = String(s).slice(0, 600); return s === "begun"; })); }
      if (!begun) return { said, stopped: gone || (refused && `The game couldn't start. ${/WebGL/.test(refused) ? "This computer's graphics can't show it here. It isn't a mistake in the game." : refused}`) || (Date.now() - heard >= 20000 ? stuck : "The game didn't start within a minute.") };
      const end = Date.now() + seconds * 1000;
      await wait(300);
      for (const s of pressed) {
        if (gone || Date.now() > end + 30000) break;
        const click = s.click && { x: s.click[0], y: s.click[1], button: "left", clickCount: 1 };
        for (const [code, key, n] of s.keys) await send("Input.dispatchKeyEvent", { type: key.length === 1 ? "keyDown" : "rawKeyDown", code, key, windowsVirtualKeyCode: n, ...(key.length === 1 ? { text: key } : {}) });
        if (click) { await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...click }); await send("Input.dispatchMouseEvent", { type: "mousePressed", ...click }); }
        await wait(s.ms);
        for (const [code, key, n] of [...s.keys].reverse()) await send("Input.dispatchKeyEvent", { type: "keyUp", code, key, windowsVirtualKeyCode: n });
        if (click) await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...click });
      }
      while (!gone && Date.now() < end) await wait(Math.min(250, Math.max(1, end - Date.now())));
      const alive = gone ? true : (await Promise.race([wc.executeJavaScript("1").catch(() => 0), wait(2500)])) === 1;
      const image = last as NativeImage | null;
      return { said, picture: image && !image.isEmpty() ? image.toJPEG(85) : undefined, stopped: gone || (alive ? undefined : stuck) };
    } finally { if (!w.isDestroyed()) w.destroy(); }
  };
}
