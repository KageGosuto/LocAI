// Shows the window of a program that ships with LocAI, such as Godot, inside LocAI's own window on Windows. The program keeps
// its window. It loses its frame and its place in the taskbar, belongs to LocAI's window, and follows a box on the page.
import { app, type BrowserWindow, screen } from "electron";
import { createRequire } from "node:module";
import path from "node:path";

interface Box { x: number; y: number; width: number; height: number }
interface Native { get(h: bigint, i: number): bigint | number; set(h: bigint, i: number, v: bigint): unknown; pos(h: bigint, after: bigint, x: number, y: number, w: number, hh: number, how: number): number; show(h: bigint, how: number): number; there(h: bigint): number; rect(h: bigint, r: Buffer): number; thread(h: bigint, pid: null): number; attach(a: number, b: number, on: number): number }
const OWNER = -8, LOOK = -20, STYLE = -16, FRAME = 0xcf0000n, POPUP = 0x80000000n, IN_TASKBAR = 0x40000n, TOOL = 0x80n, PASSIVE = 0x08000000n;
// Asks without waiting, because a program that is busy would hold up LocAI.
const QUIET = 0x0010 | 0x4000, AWAY = -24000;

let native: Native | null | undefined;
function windows() {
  if (native !== undefined) return native;
  native = null;
  if (process.platform !== "win32") return native;
  try {
    const require = createRequire(__filename), arch = `win32_${process.arch}`;
    const lib = require(app.isPackaged ? path.join(process.resourcesPath, "koffi", arch, "koffi.node") : path.resolve(__dirname, `../node_modules/@koromix/koffi-win32-${process.arch}/${arch}/koffi.node`)).load("user32.dll");
    const f = (name: string, back: string, takes: string[]) => lib.func("__stdcall", name, back, takes);
    native = { get: f("GetWindowLongPtrW", "int64", ["int64", "int"]), set: f("SetWindowLongPtrW", "int64", ["int64", "int", "int64"]), pos: f("SetWindowPos", "int", ["int64", "int64", "int", "int", "int", "int", "uint32"]), show: f("ShowWindowAsync", "int", ["int64", "int"]), there: f("IsWindow", "int", ["int64"]), rect: f("GetWindowRect", "int", ["int64", "void *"]), thread: f("GetWindowThreadProcessId", "uint32", ["int64", "void *"]), attach: f("AttachThreadInput", "int", ["uint32", "uint32", "int"]) };
  } catch { /* Without this the program opens in its own window. */ }
  return native;
}
export const canFrame = () => !!windows();

/** Takes away the title bar and border, for a program that can't do so itself. */
function bare(w: Native, h: bigint) {
  const s = BigInt.asUintN(64, BigInt(w.get(h, STYLE)));
  if (s & FRAME) { w.set(h, STYLE, BigInt.asIntN(64, (s & ~FRAME) | POPUP)); w.pos(h, 0n, 0, 0, 0, 0, QUIET | 0x20 | 1 | 2 | 4); }
}
/** Windows that belong out of sight now. */
const hidden = new Set<bigint>();
let looking: NodeJS.Timeout | undefined;
/** Whatever brings one of them onto a screen, such as Windows or the program itself, it goes straight back. */
function lookAfter() {
  const w = windows()!, r = Buffer.alloc(16);
  for (const h of hidden) {
    if (!w.there(h)) { hidden.delete(h); continue; }
    if (!w.rect(h, r)) continue;
    const [x, y, right, bottom] = [0, 4, 8, 12].map((i) => r.readInt32LE(i));
    if (!screen.getAllDisplays().some((d) => { const s = screen.dipToScreenRect(null, d.bounds); return x < s.x + s.width && right > s.x && y < s.y + s.height && bottom > s.y; })) continue;
    // A window that fills the screen can't be moved before it has its normal size.
    w.show(h, 4); tuckAway(String(h)); w.pos(h, 1n, AWAY, AWAY, 0, 0, QUIET | 1);
  }
  if (!hidden.size) { clearInterval(looking); looking = undefined; }
}
/** Takes a program's window out of the taskbar while it works out of sight. Windows also doesn't give it the keys by itself then,
 * as it would when LocAI is minimized or closed. */
export function tuckAway(id: string, onPage = false) {
  const w = windows(), h = BigInt(id || 0);
  if (!w || !h || !w.there(h)) return;
  if (onPage) hidden.delete(h); else { hidden.add(h); looking ??= setInterval(lookAfter, 400); }
  const look = BigInt(w.get(h, LOOK)), rest = look & ~IN_TASKBAR & ~PASSIVE, want = rest | TOOL | (onPage ? 0n : PASSIVE);
  if (look === want) return;
  if ((look & ~PASSIVE) === (rest | TOOL)) return void w.set(h, LOOK, want);
  // The taskbar only notices while a window is hidden.
  w.show(h, 0); w.set(h, LOOK, want); w.show(h, 8);
}

export function createFrame(window: () => BrowserWindow | null) {
  let held = 0n, box: Box | null = null, away = false;
  const tied = new WeakSet<BrowserWindow>();
  function follow() {
    const w = windows(), win = window();
    if (!w || !win || !held || !box || win.isMinimized()) return;
    if (!w.there(held)) { held = 0n; return; }
    if (away) return void w.pos(held, 0n, AWAY, AWAY, 0, 0, QUIET | 1 | 4);
    const z = win.webContents.zoomFactor, c = win.getContentBounds();
    const r = screen.dipToScreenRect(win, { x: Math.round(c.x + box.x * z), y: Math.round(c.y + box.y * z), width: Math.max(1, Math.round(box.width * z)), height: Math.max(1, Math.round(box.height * z)) });
    w.pos(held, 0n, r.x, r.y, r.width, r.height, QUIET | 0x40);
  }
  /** Lets go of the window. This has to happen before LocAI's window closes, or Windows closes the other one with it. */
  function release() {
    const w = windows(), h = held;
    held = 0n; box = null;
    if (!w || !h || !w.there(h)) return;
    w.set(h, OWNER, 0n);
    tuckAway(String(h));
    w.pos(h, 1n, AWAY, AWAY, 0, 0, QUIET | 1);
  }
  /** Puts the window over a box on the page. With covered, something of the page lies there now, so it steps aside. */
  function place(id: string, r: Box | null, covered = false) {
    const w = windows(), win = window(), h = BigInt(id || 0);
    if (!r || !h || !w || !win) return release();
    if (held && held !== h) release();
    if (!w.there(h)) return;
    if (!tied.has(win)) { tied.add(win); for (const e of ["move", "resize", "restore", "maximize", "unmaximize", "show"]) win.on(e as "move", follow); }
    box = r; away = covered;
    if (!held) {
      held = h;
      tuckAway(id, true); bare(w, h);
      const mine = win.getNativeWindowHandle().readBigInt64LE(0);
      w.set(h, OWNER, mine);
      // Windows ties the two programs' input together here. Then a busy Godot would make LocAI stutter.
      w.attach(w.thread(h, null), w.thread(mine, null), 0);
    }
    follow();
  }
  return { place, release };
}
