// Sees this computer's screens and moves its mouse and keys. It knows nothing about phones or models: whoever calls it decides
// whether that is allowed. Places on a screen are fractions from 0 to 1, so callers don't have to know about scaling.
import { app, desktopCapturer, screen, type Display } from "electron";
import { createRequire } from "node:module";
import path from "node:path";

export type MouseButton = "left" | "right" | "middle";
export interface Screen { id: string; name: string; width: number; height: number; main: boolean }

const real = (d: Display) => ({ width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) });
export function screens(): Screen[] {
  const main = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({ id: String(d.id), name: d.label || `Screen ${i + 1}`, ...real(d), main: d.id === main })).sort((a, b) => Number(b.main) - Number(a.main));
}
const find = (id?: string) => screen.getAllDisplays().find((d) => String(d.id) === id) || screen.getPrimaryDisplay();
/** What desktop capture calls a screen. A small thumbnail keeps this quick. */
export async function captureSource(id?: string, thumbnailSize = { width: 1, height: 1 }) {
  const list = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize }), d = find(id);
  const s = list.find((x) => x.display_id === String(d.id)) || (list.length === 1 ? list[0] : undefined);
  if (!s) throw new Error("This screen can't be captured.");
  return s;
}
/** One picture of a screen as a PNG file, no wider or taller than most. */
export async function screenshot(id?: string, most = 1600) {
  const { width, height } = real(find(id)), k = Math.min(1, most / Math.max(width, height));
  const { thumbnail } = await captureSource(id, { width: Math.round(width * k), height: Math.round(height * k) });
  if (thumbnail.isEmpty()) throw new Error("This screen can't be captured.");
  return { png: thumbnail.toPNG(), ...thumbnail.getSize() };
}

// Mouse and keys go through Windows' SendInput, called directly so that no helper program is needed.
interface Win { SendInput(n: number, data: Buffer, size: number): number; GetSystemMetrics(i: number): number; MapVirtualKeyW(k: number, how: number): number; VkKeyScanW(c: number): number;
  GetForegroundWindow(): bigint | number; SetForegroundWindow(h: bigint): number; ShowWindow(h: bigint, how: number): number; IsIconic(h: bigint): number; WindowFromPoint(p: bigint): bigint | number; GetAncestor(h: bigint, how: number): bigint | number; GetWindowThreadProcessId(h: bigint, pid: Buffer): number }
let win: Win | null | undefined, failed = "";
function windows(): Win | null {
  if (win !== undefined) return win;
  win = null;
  if (process.platform !== "win32") { failed = "Mouse and keys can only be controlled on Windows."; return win; }
  try {
    const require = createRequire(__filename), arch = `win32_${process.arch}`;
    const native = require(app.isPackaged ? path.join(process.resourcesPath, "koffi", arch, "koffi.node") : path.resolve(__dirname, `../node_modules/@koromix/koffi-win32-${process.arch}/${arch}/koffi.node`));
    const lib = native.load("user32.dll");
    win = {
      SendInput: lib.func("__stdcall", "SendInput", "uint32", ["uint32", "void *", "int"]), GetSystemMetrics: lib.func("__stdcall", "GetSystemMetrics", "int", ["int"]),
      MapVirtualKeyW: lib.func("__stdcall", "MapVirtualKeyW", "uint32", ["uint32", "uint32"]), VkKeyScanW: lib.func("__stdcall", "VkKeyScanW", "int16", ["uint16"]),
      GetForegroundWindow: lib.func("__stdcall", "GetForegroundWindow", "int64", []), SetForegroundWindow: lib.func("__stdcall", "SetForegroundWindow", "int", ["int64"]), ShowWindow: lib.func("__stdcall", "ShowWindow", "int", ["int64", "int"]), IsIconic: lib.func("__stdcall", "IsIconic", "int", ["int64"]),
      WindowFromPoint: lib.func("__stdcall", "WindowFromPoint", "int64", ["int64"]), GetAncestor: lib.func("__stdcall", "GetAncestor", "int64", ["int64", "uint32"]), GetWindowThreadProcessId: lib.func("__stdcall", "GetWindowThreadProcessId", "uint32", ["int64", "void *"]),
    };
  } catch (e) { failed = `LocAI couldn't reach the mouse and keyboard. ${e instanceof Error ? e.message : e}`; }
  return win;
}
/** Why the mouse and keyboard can't be used here, or nothing. */
export const inputProblem = () => (windows() ? "" : failed);

const heldKeys = new Set<number>(), heldButtons = new Set<MouseButton>();
const SIZE = 40; // One INPUT record on 64-bit Windows.
function mouseRecord(flags: number, dx = 0, dy = 0, data = 0) {
  const b = Buffer.alloc(SIZE);
  b.writeInt32LE(dx, 8); b.writeInt32LE(dy, 12); b.writeInt32LE(data, 16); b.writeUInt32LE(flags, 20);
  return b;
}
function keyRecord(vk: number, scan: number, flags: number) {
  const b = Buffer.alloc(SIZE);
  b.writeUInt32LE(1, 0); b.writeUInt16LE(vk, 8); b.writeUInt16LE(scan, 10); b.writeUInt32LE(flags, 12);
  return b;
}
/** Windows takes the whole list or part of it. It takes none while a program with administrator rights is in front. */
const push = (list: Buffer[]) => { const w = windows(); return !w || !list.length ? false : w.SendInput(list.length, Buffer.concat(list), SIZE) === list.length; };

/** Puts the pointer on a pixel, counted over all screens together. */
export function moveToPixel(x: number, y: number) {
  const w = windows();
  if (!w) return false;
  const at = (p: number, from: number, all: number) => Math.round(((p - from) * 65535) / Math.max(1, all - 1));
  return push([mouseRecord(0x0001 | 0x8000 | 0x4000, at(x, w.GetSystemMetrics(76), w.GetSystemMetrics(78)), at(y, w.GetSystemMetrics(77), w.GetSystemMetrics(79)))]);
}
/** Which program a window belongs to. */
export function ownerOf(h: bigint | number) { const b = Buffer.alloc(4); windows()?.GetWindowThreadProcessId(BigInt(h), b); return b.readUInt32LE(0); }
/** The program that gets the keys now. */
export const frontOwner = () => { const h = windows()?.GetForegroundWindow(); return h ? ownerOf(h) : 0; };
/** The program whose window is at a pixel. */
export function ownerAt(x: number, y: number) {
  const w = windows();
  if (!w) return 0;
  // Windows takes the two halves of the place as one number.
  const h = w.WindowFromPoint(BigInt.asIntN(64, (BigInt.asUintN(32, BigInt(y)) << 32n) | BigInt.asUintN(32, BigInt(x))));
  return h ? ownerOf(w.GetAncestor(BigInt(h), 2) || h) : 0;
}
/** Brings a window to the front. */
export function toFront(id: string) {
  const w = windows(), h = BigInt(id);
  if (!w) return;
  if (w.IsIconic(h)) w.ShowWindow(h, 9);
  // Windows lets a program do this only right after some input, and an empty mouse event counts.
  push([mouseRecord(0)]);
  w.SetForegroundWindow(h);
}

/** Puts the pointer somewhere on a screen. */
export function moveTo(id: string | undefined, x: number, y: number) {
  const w = windows();
  if (!w) return false;
  const d = find(id), r = screen.dipToScreenRect(null, d.bounds), left = w.GetSystemMetrics(76), top = w.GetSystemMetrics(77), wide = w.GetSystemMetrics(78), high = w.GetSystemMetrics(79);
  const part = (v: number) => Math.min(1, Math.max(0, v)), at = (p: number, from: number, all: number) => Math.round(((p - from) * 65535) / Math.max(1, all - 1));
  // Absolute, over all screens together.
  return push([mouseRecord(0x0001 | 0x8000 | 0x4000, at(r.x + part(x) * (r.width - 1), left, wide), at(r.y + part(y) * (r.height - 1), top, high))]);
}
/** Moves the pointer from where it is, in pixels. */
export const moveBy = (dx: number, dy: number) => push([mouseRecord(0x0001, Math.round(dx), Math.round(dy))]);
const buttonFlags: Record<MouseButton, [number, number]> = { left: [0x0002, 0x0004], right: [0x0008, 0x0010], middle: [0x0020, 0x0040] };
export function button(name: MouseButton, down: boolean) {
  if (down) heldButtons.add(name); else heldButtons.delete(name);
  return push([mouseRecord(buttonFlags[name][down ? 0 : 1])]);
}
export function click(name: MouseButton = "left", times = 1) {
  const [down, up] = buttonFlags[name];
  return push(Array.from({ length: times }, () => [mouseRecord(down), mouseRecord(up)]).flat());
}
/** Turns the wheel. 120 is one notch, and a positive dy scrolls down. */
export const wheel = (dx: number, dy: number) => push([...(dy ? [mouseRecord(0x0800, 0, 0, -Math.round(dy))] : []), ...(dx ? [mouseRecord(0x1000, 0, 0, Math.round(dx))] : [])]);

/** Keys by the names that browsers use. */
const keys: Record<string, number> = {
  Backspace: 8, Tab: 9, Enter: 13, Shift: 16, Control: 17, Alt: 18, Pause: 19, CapsLock: 20, Escape: 27, " ": 32, PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
  PrintScreen: 44, Insert: 45, Delete: 46, Meta: 91, ContextMenu: 93, ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, 112 + i])),
};
const extended = new Set([33, 34, 35, 36, 37, 38, 39, 40, 44, 45, 46, 91, 93]);
const keyCode = (name: string) => {
  if (keys[name]) return keys[name];
  const w = windows(), k = w && name.length === 1 ? w.VkKeyScanW(name.toLowerCase().charCodeAt(0)) : -1;
  return k === -1 ? 0 : k & 0xff;
};
/** Presses or lets go of one key, such as "Enter" or "c". Hold "Control" first for a shortcut. */
export function key(name: string, down: boolean) {
  const vk = keyCode(name), w = windows();
  if (!vk || !w) return false;
  if (down) heldKeys.add(vk); else heldKeys.delete(vk);
  return push([keyRecord(vk, w.MapVirtualKeyW(vk, 0), (down ? 0 : 2) | (extended.has(vk) ? 1 : 0))]);
}
/** Types text as it is, in any language and whatever the keyboard layout. */
export function typeText(text: string) {
  const list: Buffer[] = [];
  for (const line of text.replace(/\r\n?/g, "\n").split(/(\n|\t)/)) {
    if (line === "\n" || line === "\t") { const vk = line === "\n" ? 13 : 9; list.push(keyRecord(vk, 0, 0), keyRecord(vk, 0, 2)); continue; }
    for (let i = 0; i < line.length; i++) { const c = line.charCodeAt(i); list.push(keyRecord(0, c, 4), keyRecord(0, c, 6)); }
  }
  let ok = true;
  for (let i = 0; i < list.length; i += 100) ok = push(list.slice(i, i + 100)) && ok;
  return ok;
}
/** Lets go of everything that is held down. */
export function releaseAll() {
  for (const b of [...heldButtons]) button(b, false);
  const w = windows();
  if (w && heldKeys.size) push([...heldKeys].map((vk) => keyRecord(vk, w.MapVirtualKeyW(vk, 0), 2 | (extended.has(vk) ? 1 : 0))));
  heldKeys.clear();
}
