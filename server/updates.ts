// Keeps LocAI up to date. Each release says what it holds in one small file, latest.json. A newer version is fetched in the
// background and checked against its fingerprint. It goes in when the person says so, when LocAI is quit, or at a quiet moment.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import blender from "../blender/version.json";
import godot from "../godot/version.json";
import { getRunning } from "./chat.ts";
import { AppError, announce, dir, errText, fmtBytes, kvGet, kvSet, settings, VERSION } from "./core.ts";
import { fetchFile, listDownloads } from "./downloads.ts";
import { publicLoaded } from "./engine.ts";
import { gettingBest } from "./magnitude.ts";
import { listJobs } from "./jobs.ts";
import { linkState } from "./link.ts";
import { partsId } from "./parts.ts";
import { programs } from "./programs.ts";

/** What LocAI's window process can do for an update. Without it, as when LocAI runs from its source, nothing is looked up. */
export interface Updater {
  /** Whether this copy was put here by the setup file, so that a newer one can replace it. */
  installs: boolean;
  /** Whether Blender and Godot came through the last installation. */
  whole(): boolean;
  /** Nobody has LocAI's window open. */
  away(): boolean;
  /** Starts the setup file, which waits until LocAI has closed. reopen says how LocAI comes back. */
  run(file: string, reopen: "window" | "hidden" | ""): Promise<void>;
  quit(): void;
}
interface Pack { name: string; size: number; sha256: string }
export interface Latest { version: string; notes: string; /** Which Blender and Godot the small file counts on. */ parts: string; setup: Pack; update?: Pack }
interface Tried { version: string; from: string; notes: string; times: number }

const PAGE = "https://github.com/KageGosuto/LocAI/releases", SITE = process.env.LOCAI_UPDATES || PAGE;
/** Tests make these shorter. */
export const pace = { first: 20_000, every: 4 * 3600_000, quiet: Number(process.env.LOCAI_UPDATE_QUIET) || 5 * 60_000, look: 30_000 };
const TRIES = 2;

const parts = partsId(blender, godot);
export function newer(a: string, b: string) {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
/** Reads latest.json. A file name from it ends up in an address and on the disk, so nothing unexpected gets through. */
export function readLatest(j: any): Latest {
  const pack = (p: any): Pack => {
    if (!/^LocAI-[\w.-]+\.exe$/.test(p?.name) || !(Number.isSafeInteger(p.size) && p.size > 0) || !/^[a-f0-9]{64}$/.test(p.sha256)) throw new AppError("The list of the newest version can't be read.");
    return { name: p.name, size: p.size, sha256: p.sha256 };
  };
  if (!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(j?.version)) throw new AppError("The list of the newest version can't be read.");
  return { version: j.version, notes: String(j.notes || "").slice(0, 20000), parts: String(j.parts || ""), setup: pack(j.setup), ...(j.update ? { update: pack(j.update) } : {}) };
}

let host: Updater | undefined, timers: NodeJS.Timeout[] = [], latest: Latest | null = null, quietSince = 0;
let phase: "" | "checking" | "downloading" | "ready" | "installing" = "", problem = "", checked = 0, received = 0, size = 0;
let ctl: AbortController | null = null, going: Promise<void> | null = null;
const tell = () => announce("updates");
const tried = () => kvGet<Tried | null>("updating", null);
const stuck = () => { const t = tried(); return !!t && !!latest && t.version === latest.version && t.times >= TRIES; };
/** The small file is enough while Blender and Godot are here in the version that the new LocAI needs. */
const packOf = (l: Latest) => (l.update && l.parts === parts && host!.whole() ? l.update : l.setup);
const fileOf = (l: Latest) => path.join(dir("updates", l.version), packOf(l).name);

/** What would be cut off if LocAI closed now, or nothing. */
export function busy(): string {
  if (getRunning()) return "A model is answering or an agent is working.";
  if (listJobs().some((j) => ["running", "stopping", "queued"].includes(j.status))) return "A task is running, such as training or making a picture.";
  if (gettingBest() || listDownloads().some((d) => d.status === "running")) return "A download is running.";
  if (publicLoaded().some((l: any) => l.busy || l.status === "loading")) return "A model is working.";
  const open = programs().find((p) => p.state.running || p.state.starting);
  if (open) return `${open.state.name} is open.`;
  if (linkState().phones.some((p) => p.online)) return "A phone is connected.";
  return "";
}

export const updateState = () => ({
  version: VERSION, can: !host ? "" : host.installs ? "install" : "tell", auto: settings().autoUpdate, phase, problem, checked, received, size, page: `${PAGE}/latest`,
  latest: latest && { version: latest.version, notes: latest.notes, size: host?.installs ? packOf(latest).size : 0 }, stuck: stuck(), busy: phase === "ready" ? busy() : "",
  done: kvGet<{ version: string; from: string; notes: string } | null>("updated", null),
});
export const seenUpdate = () => { kvSet("updated", null); tell(); };

export async function checkUpdates(byHand = false) {
  if (!host) throw new AppError("This copy of LocAI runs from its source, so it isn't updated from here.");
  if (going || phase === "checking" || phase === "installing") return;
  const before = phase;
  phase = "checking"; if (byHand) problem = ""; tell();
  try {
    const res = await fetch(`${SITE}/latest/download/latest.json`, { signal: AbortSignal.timeout(30000), headers: { "cache-control": "no-cache" } });
    // Releases from before LocAI could update itself have no such file.
    if (res.status === 404) latest = null;
    else if (!res.ok) throw new AppError(`GitHub answered with error ${res.status}. Try again later.`);
    else { const l = readLatest(await res.json()); latest = newer(l.version, VERSION) ? l : null; }
    checked = Date.now(); problem = "";
    phase = latest && host.installs && here(latest) ? "ready" : "";
    tidy();
  } catch (e) {
    // Being offline is no news. The next look comes by itself.
    if (byHand) problem = e instanceof AppError ? e.message : `LocAI couldn't reach GitHub. (${errText((e as any)?.cause || e)})`;
    phase = before === "ready" ? "ready" : "";
  }
  tell();
  if (latest && host.installs && !phase && settings().autoUpdate && !stuck()) getUpdate();
}
const here = (l: Latest) => { const f = fileOf(l); return fs.existsSync(f) && fs.statSync(f).size === packOf(l).size; };
/** Removes setup files that aren't wanted any more. One that Windows still holds goes next time. */
function tidy() {
  for (const d of fs.readdirSync(dir("updates"))) if (d !== latest?.version) try { fs.rmSync(path.join(dir("updates"), d), { recursive: true, force: true }); } catch { /* In use. */ }
}

export function getUpdate() {
  if (!host?.installs || !latest) throw new AppError("There is no newer version to get.");
  if (going) return;
  if (phase) return;
  const l = latest, p = packOf(l), folder = dir("updates", l.version), stop = ctl = new AbortController();
  phase = "downloading"; problem = ""; received = 0; size = p.size; tell();
  going = (async () => {
    try {
      // Room for the file itself, the new version beside the old one, and Blender when it comes along.
      const disk = fs.statfsSync(folder), free = disk.bavail * disk.bsize, need = p.size + (p === l.setup ? 2.5e9 : 1e9);
      if (free < need) throw new AppError(`The update needs ${fmtBytes(need)} of free space and the disk has ${fmtBytes(free)}.`);
      let last = 0;
      await fetchFile({ url: `${SITE}/download/v${l.version}/${p.name}`, name: p.name, size: p.size, sha256: p.sha256 }, folder, stop.signal, (n) => { received += n; if (Date.now() - last > 400) { last = Date.now(); tell(); } });
      phase = "ready";
    } catch (e) {
      phase = "";
      if (!stop.signal.aborted) problem = `Version ${l.version} couldn't be downloaded. ${errText(e)}`;
    } finally { going = null; ctl = null; tell(); }
  })();
}
export const stopUpdate = () => ctl?.abort();

/** Starts the setup file. LocAI has to close after this. The file is checked once more, because it may have waited here for days. */
async function install(reopen: "window" | "hidden" | "") {
  if (!host?.installs || !latest || phase !== "ready") throw new AppError("No update is ready to install.");
  const l = latest, p = packOf(l), file = fileOf(l);
  phase = "installing"; problem = ""; tell();
  try {
    if (!here(l)) throw new AppError("The update has to be downloaded again.");
    const hash = createHash("sha256");
    for await (const c of fs.createReadStream(file, { highWaterMark: 1 << 22 })) hash.update(c);
    if (hash.digest("hex") !== p.sha256) { fs.rmSync(file, { force: true }); throw new AppError("The update was damaged and has to be downloaded again."); }
    const t = tried();
    kvSet("updating", { version: l.version, from: VERSION, notes: l.notes, times: (t?.version === l.version ? t.times : 0) + 1 } satisfies Tried);
    await host.run(file, reopen);
  } catch (e) {
    phase = here(l) ? "ready" : "";
    problem = e instanceof AppError ? e.message : `Windows didn't let the update start. You can get it from the download page. (${errText(e)})`;
    tell();
    throw new AppError(problem);
  }
}
/** The person asked for it, so whatever is going on is cut off. */
export async function installNow() {
  await install("window");
  // The answer still has to reach the window.
  setTimeout(() => host!.quit(), 300);
}
/** LocAI is being quit. An update that is ready goes in now, and LocAI stays closed. */
export async function leaving() {
  if (phase === "ready" && settings().autoUpdate && !stuck()) await install("").catch(() => {});
}

function look() {
  if (phase !== "ready" || !host!.away() || !settings().autoUpdate || stuck() || busy()) { quietSince = 0; return; }
  quietSince ||= Date.now();
  if (Date.now() - quietSince >= pace.quiet) void install("hidden").then(() => host!.quit(), () => { quietSince = 0; });
}

export function openUpdates(h?: Updater) {
  host = h; latest = null; phase = ""; problem = ""; checked = 0; quietSince = 0;
  const t = tried();
  if (t && !newer(t.version, VERSION)) { kvSet("updated", { version: VERSION, from: t.from, notes: t.version === VERSION ? t.notes : "" }); kvSet("updating", null); }
  else if (t) problem = `The update to ${t.version} didn't go through, so this is still ${VERSION}. Your chats and settings are untouched.`;
  if (!host) return;
  const auto = () => { if (settings().autoUpdate) void checkUpdates(); };
  timers = [setTimeout(auto, pace.first), setInterval(auto, pace.every), setInterval(look, pace.look)];
}
export function closeUpdates() { timers.forEach(clearTimeout); timers = []; ctl?.abort(); }
