// Lets a model use other programs on Windows. Reading goes through a helper (eyes.ps1), and the mouse and keys through
// screen.ts. Nothing here can press or type into LocAI itself, so a model can never answer its own questions.
import { type BrowserWindow, powerMonitor, screen } from "electron";
import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import type { Hands, Item, Win } from "../server/screen-tools.ts";
import { bar } from "./remote.ts";
import * as pc from "./screen.ts";

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
interface Top extends Win { pid: number; small: boolean; x: number; y: number; w: number; h: number }

export function createHands(window: () => BrowserWindow | null, folder: () => string): Hands {
  let helper: ChildProcess | null = null, waiting: ((line: string) => void) | null = null, turn: Promise<unknown> = Promise.resolve(), idle: NodeJS.Timeout | undefined;
  function stop() { const h = helper; helper = null; h?.kill(); waiting?.(""); }
  const answer = (ms: number) => new Promise<string>((ok) => { const late = setTimeout(() => { waiting = null; ok(""); }, ms); waiting = (l) => { clearTimeout(late); waiting = null; ok(l); }; });
  async function start() {
    // PowerShell can't open a file inside the packed app, so it gets a copy.
    const file = path.join(folder(), "eyes.ps1");
    fs.writeFileSync(file, `\ufeff${fs.readFileSync(path.join(__dirname, "eyes.ps1"), "utf8")}`);
    const h = helper = spawn(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let wrong = "";
    h.stderr!.on("data", (d) => { wrong = (wrong + d).slice(-1500); });
    h.stdin!.on("error", () => {});
    createInterface({ input: h.stdout! }).on("line", (l) => { if (helper === h) waiting?.(l); });
    const gone = () => { if (helper === h) { helper = null; waiting?.(""); } };
    h.on("error", gone); h.on("exit", gone);
    if (!(await answer(40000)).includes("ready")) { stop(); throw new Error(`LocAI couldn't start the part that reads windows. ${wrong.trim().split("\n")[0]}`.trim()); }
  }
  /** One request at a time. A program that hangs can hold up the reading, so there is a limit. */
  function request<T>(what: Record<string, unknown>): Promise<T> {
    const next = turn.then(async () => {
      clearTimeout(idle);
      if (!helper) await start();
      const got = answer(15000);
      helper!.stdin!.write(`${JSON.stringify(what)}\n`);
      const line = await got;
      if (!line) { stop(); throw new Error("The program didn't say what is in its window. It may be busy. Try again."); }
      idle = setTimeout(stop, 300000); idle.unref();
      return JSON.parse(line) as T;
    });
    turn = next.catch(() => {});
    return next;
  }

  let tops: Top[] = [];
  const list = async () => (tops = await request<Top[]>({ do: "list", own: process.pid })).filter((t) => !t.small).concat(tops.filter((t) => t.small));
  const known = async (id: string) => { const t = (await list()).find((x) => x.id === id); if (!t) throw new Error("That window was closed. Use screen_look to see what is open."); return t; };
  const awake = () => { if (powerMonitor.getSystemIdleState(3600) === "locked") throw new Error("The computer is locked, so nothing can be pressed or typed."); };
  const did = (ok: boolean) => { if (!ok) throw new Error("Windows didn't accept that. The program in front may run as administrator, which LocAI can't control."); };
  /** Makes sure that the keys and presses that follow reach the right program and never LocAI. */
  async function ready(id: string) {
    awake();
    const t = await known(id);
    for (let i = 0; pc.frontOwner() !== t.pid; i++) {
      if (i === 5) throw new Error(`"${t.title}" couldn't be brought to the front.`);
      pc.toFront(id);
      await sleep(200);
    }
    return t;
  }
  function at(t: Top, x: number, y: number) {
    const owner = pc.ownerAt(x, y);
    if (owner === process.pid) throw new Error("A window of LocAI covers this place, so nothing was pressed.");
    if (owner !== t.pid) throw new Error("Another window covers this place, so nothing was pressed. Use screen_look to see what is in front.");
    did(pc.moveToPixel(x, y));
  }

  let sign: BrowserWindow | null = null, moved = false;
  return {
    problem: pc.inputProblem,
    begin(who, end) { sign?.destroy(); sign = bar(who, end, true); },
    end() { if (sign && !sign.isDestroyed()) sign.destroy(); sign = null; pc.releaseAll(); },
    aside(on) {
      const w = window();
      if (!w || w.isDestroyed()) return;
      if (on && w.isVisible() && !w.isMinimized()) { moved = true; w.minimize(); }
      if (!on && moved) { moved = false; w.restore(); w.show(); w.focus(); }
    },
    windows: async () => (await list()).map(({ id, title, program }) => ({ id, title, program })),
    async read(id) {
      const got = await request<Item[] | { gone?: boolean; error?: string }>({ do: "read", id, most: 700 });
      if (!Array.isArray(got)) throw new Error(got.gone ? "That window was closed. Use screen_look to see what is open." : got.error || "This window can't be read.");
      return got;
    },
    async front(id) { await ready(id); },
    async open(name) {
      awake();
      const r = await request<{ error?: string }>({ do: "open", name });
      if (r.error) throw new Error(r.error === "missing" ? `There is no program called "${name}" on this computer. Use the name it has in the Start menu.` : r.error);
    },
    async picture(id) {
      const t = await ready(id);
      await sleep(150);
      const d = screen.getDisplayMatching(screen.screenToDipRect(null, { x: t.x, y: t.y, width: t.w, height: t.h })), all = screen.dipToScreenRect(null, d.bounds);
      const { thumbnail } = await pc.captureSource(String(d.id), { width: all.width, height: all.height }), size = thumbnail.getSize();
      const x = Math.max(all.x, t.x), y = Math.max(all.y, t.y), w = Math.min(all.x + all.width, t.x + t.w) - x, h = Math.min(all.y + all.height, t.y + t.h) - y;
      if (thumbnail.isEmpty() || w < 1 || h < 1) throw new Error("This window can't be captured.");
      const k = size.width / all.width, cut = thumbnail.crop({ x: Math.round((x - all.x) * k), y: Math.round((y - all.y) * k), width: Math.round(w * k), height: Math.round(h * k) });
      const most = Math.max(w, h) * k, small = most > 1280 ? cut.resize({ width: Math.round((w * k * 1280) / most), quality: "good" }) : cut;
      return { data: small.toJPEG(78), mime: "image/jpeg", x, y, w, h };
    },
    async click(id, x, y, button, times) { at(await ready(id), x, y); await sleep(60); did(pc.click(button, times)); },
    async type(id, text) { await ready(id); did(pc.typeText(text)); },
    async keys(id, names) {
      await ready(id);
      let ok = true;
      try { for (const k of names) ok = pc.key(k, true) && ok; } finally { for (const k of [...names].reverse()) pc.key(k, false); }
      did(ok);
    },
    async wheel(id, x, y, by) { at(await ready(id), x, y); did(pc.wheel(0, by)); },
  };
}
