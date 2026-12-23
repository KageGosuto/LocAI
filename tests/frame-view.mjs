// Looks at a program's own window on a page of LocAI from outside, the way Windows sees it, and uses the real mouse and keyboard.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { until } from "./browser-app.mjs";

export const frames = process.platform === "win32";
export function frameView({ app, win }) {
  const lib = createRequire(import.meta.url)(path.resolve(`node_modules/@koromix/koffi-win32-${process.arch}/win32_${process.arch}/koffi.node`)).load("user32.dll"), f = (n, back, takes) => lib.func("__stdcall", n, back, takes);
  const rectOf = f("GetWindowRect", "int", ["int64", "void *"]), longOf = f("GetWindowLongPtrW", "int64", ["int64", "int"]), cursor = f("SetCursorPos", "int", ["int", "int"]), mouse = f("mouse_event", "void", ["uint32", "int", "int", "uint32", "int64"]), keys = f("keybd_event", "void", ["uint8", "uint8", "uint32", "int64"]);
  const ask = f("SendMessageTimeoutW", "int64", ["int64", "uint32", "int64", "int64", "uint32", "uint32", "void *"]);
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const rect = (h) => { const b = Buffer.alloc(16); rectOf(BigInt(h), b); const [x, y, r, d] = [0, 4, 8, 12].map((i) => b.readInt32LE(i)); return { x, y, width: r - x, height: d - y }; };
  /** Where the page keeps room for the program, in pixels of the screen. */
  const room = async () => { const b = await win.locator(".stage.inside").evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }); return app.evaluate(({ BrowserWindow, screen }, b) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("127.0.0.1")), c = w.getContentBounds(); return screen.dipToScreenRect(w, { x: Math.round(c.x + b.x), y: Math.round(c.y + b.y), width: Math.round(b.width), height: Math.round(b.height) }); }, b); };
  const near = (a, b) => ["x", "y", "width", "height"].every((k) => Math.abs(a[k] - b[k]) <= 2);
  return {
    rect, sleep, style: (h) => BigInt.asUintN(64, BigInt(longOf(BigInt(h), -16))), look: (h) => BigInt.asUintN(64, BigInt(longOf(BigInt(h), -20))), owner: (h) => String(longOf(BigInt(h), -8)),
    main: () => app.evaluate(({ BrowserWindow }) => String(BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("127.0.0.1")).getNativeWindowHandle().readBigInt64LE(0))),
    size: (x, y, width, height) => app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("127.0.0.1")).setBounds(b), { x, y, width, height }),
    onPage: (h, what) => until(async () => near(rect(h), await room()), what, 15000).catch(async (e) => { throw new Error(`${e.message}: ${JSON.stringify([rect(h), await room()])}`); }),
    away: (h, what) => until(() => rect(h).x < -20000 || rect(h).x > 5000, what, 15000),
    /** Waits until the program has dealt with what it got so far. Drawing without a graphics card can hold it up for many seconds. */
    calm: async (h) => { for (let i = 0; i < 3; i++) { assert.ok(ask(BigInt(h), 0, 0n, 0n, 0, 60000, Buffer.alloc(8)), "the program answers"); await sleep(700); } },
    press: async (x, y) => { cursor(Math.round(x), Math.round(y)); await sleep(300); mouse(2, 0, 0, 0, 0n); await sleep(80); mouse(4, 0, 0, 0, 0n); await sleep(300); },
    move: async (x, y) => { cursor(Math.round(x), Math.round(y)); await sleep(300); },
    key: async (code) => { keys(code, 0, code === 0x2e ? 1 : 0, 0n); await sleep(60); keys(code, 0, code === 0x2e ? 3 : 2, 0n); await sleep(400); },
    /** The whole screen, because LocAI's own pictures of its page don't show another program's window. */
    photo: async (name) => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, `${name}.jpg`), Buffer.from(await app.evaluate(async ({ desktopCapturer }) => (await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1280, height: 960 } }))[0].thumbnail.toJPEG(65).toString("base64")), "base64")); },
  };
}
