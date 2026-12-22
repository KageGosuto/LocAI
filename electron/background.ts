// Keeps LocAI going while the computer is on: starting at sign-in, staying awake and coming back after a crash.
import { app, powerMonitor, powerSaveBlocker } from "electron";
import { type ChildProcess, spawn } from "node:child_process";

/** Started by Windows or after a crash, so only the icon near the clock shows. */
export const hidden = (args = process.argv) => args.includes("--hidden");

// Windows keeps this list for each user, so it needs no administrator rights. The uninstaller removes the entry again.
const name = "LocAI";
const start = {
  get() {
    const mine = app.getLoginItemSettings().launchItems.find((i) => i.name === name && i.path.toLowerCase() === process.execPath.toLowerCase());
    return { on: !!mine, blocked: !!mine && !mine.enabled };
  },
  set(on: boolean) { app.setLoginItemSettings({ openAtLogin: on, name, args: ["--hidden"] }); },
};

// ---- Staying awake. The screen may still turn off, and a laptop on battery may sleep.
const reasons = new Set<string>();
let block = -1, watching = false;
export function awake(on: boolean, why = "agents") {
  if (on) reasons.add(why); else reasons.delete(why);
  if (!watching) { watching = true; powerMonitor.on("on-battery", hold); powerMonitor.on("on-ac", hold); }
  hold();
}
function hold() {
  const want = reasons.size > 0 && !powerMonitor.isOnBatteryPower(), has = block >= 0;
  if (want && !has) block = powerSaveBlocker.start("prevent-app-suspension");
  if (!want && has) { powerSaveBlocker.stop(block); block = -1; }
}

// ---- Coming back after a crash. A small helper waits at the other end of a pipe. If the pipe closes without a goodbye,
// it ends the model programs that were left behind and starts LocAI again, at most three times in ten minutes.
const helper = `
let said = "", bye = false, pids = [];
const { spawn, spawnSync } = require("child_process"), win = process.platform === "win32";
process.stdin.on("data", (d) => { const l = (said + d).split("\\n"); said = l.pop(); for (const x of l) if (x === "bye") bye = true; else pids = JSON.parse(x); });
process.stdin.on("error", () => {});
process.stdin.on("close", () => {
  if (bye) return process.exit();
  for (const p of pids) try { win ? spawnSync("taskkill", ["/pid", String(p), "/T", "/F"], { windowsHide: true }) : process.kill(-p, "SIGKILL"); } catch {}
  const env = { ...process.env }, now = Date.now(), before = (env.LOCAI_RESTARTS || "").split(",").map(Number).filter((t) => now - t < 600000);
  if (before.length >= 3) return process.exit();
  delete env.ELECTRON_RUN_AS_NODE;
  env.LOCAI_RESTARTS = [...before, now].join();
  // Signing out also ends LocAI like this. By then this helper is gone before the wait is over.
  setTimeout(() => { spawn(process.execPath, JSON.parse(env.LOCAI_ARGS), { env, detached: true, stdio: "ignore" }).unref(); process.exit(); }, 4000);
});`;
let guard: ChildProcess | null = null, pids: number[] = [];
const say = (text: string) => { if (guard?.stdin?.writable) guard.stdin.write(`${text}\n`); };
function setGuard(on: boolean) {
  if (on === !!guard) return;
  if (!on) { say("bye"); guard?.stdin?.end(); guard = null; return; }
  const args = [...process.argv.slice(1).filter((a) => a !== "--hidden"), "--hidden"];
  const g = guard = spawn(process.execPath, ["-e", helper], { detached: true, windowsHide: true, stdio: ["pipe", "ignore", "ignore"], env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", LOCAI_ARGS: JSON.stringify(args) } });
  g.stdin!.on("error", () => {});
  g.on("error", () => { guard = null; });
  g.on("exit", () => { if (guard === g) guard = null; });
  g.unref();
  say(JSON.stringify(pids));
}
/** A normal end, after which nothing should start again. */
export const goodbye = () => setGuard(false);

/** Only the installed or unpacked app starts at sign-in, not one that is run from its source. */
export const desk = {
  start: process.platform === "win32" && app.isPackaged ? start : undefined,
  awake: (on: boolean) => awake(on),
  guard: setGuard,
  children: (list: number[]) => { pids = list; say(JSON.stringify(pids)); },
};
