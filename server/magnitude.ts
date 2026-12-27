// Magnitude, an open source engine that knows which of the strongest open models this computer can run, and how fast.
// It spreads a model over graphics memory, main memory and the disk, so it runs larger ones than llama.cpp alone.
// It is a separate program with its own folder inside LocAI's. LocAI starts it when it is needed and closes it afterwards.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { contain } from "./contain.ts";
import { AppError, announce, dir, errText, exe, fmtBytes, isWin, kvGet, kvSet, sleep } from "./core.ts";
import { fetchFile } from "./downloads.ts";
import { space } from "./drives.ts";
import { dropBest, freePort, holdsBest, unpack } from "./engine.ts";
import { createJob, getJob, killTree, listJobs, patchJob, track } from "./jobs.ts";
import { licenses, type License } from "./licenses.ts";
import type { Suits } from "./makers.ts";
import { isMoving, needStore, notMoving, storeDir, storeMissing } from "./store.ts";
import { forgetModels, magnitudeId, type MagnitudeModel } from "./models.ts";

const RELEASES = process.env.LOCAI_MAGNITUDE_RELEASES || "https://api.github.com/repos/magnitudedev/magnitude/releases?per_page=30";
interface Installed { tag: string; folder: string }
export const magnitudeInfo = () => { const m = kvGet<Installed | null>("magnitude", null); return m && fs.existsSync(path.join(m.folder, exe("magnitude"))) ? m : null; };

/** The name Magnitude gives to computers like this one, or nothing when it has no build for it. */
export const hostName = (platform: string = process.platform, arch: string = process.arch) => {
  const cpu = arch === "arm64" ? "arm64" : arch === "x64" ? "x64" : "";
  return !cpu ? "" : platform === "win32" ? `windows-${cpu}-msvc` : platform === "darwin" ? `darwin-${cpu}` : platform === "linux" ? `linux-${cpu}-gnu` : "";
};
/** The newest finished release with a build for this computer. Magnitude's repository has releases of other parts too. */
export function pickRelease(all: any[], host = hostName()) {
  for (const r of all) {
    const tag = String(r.tag_name).match(/^@magnitudedev\/cli@(\d+\.\d+\.\d+)$/)?.[1], file = tag && !r.prerelease && !r.draft && r.assets.find((a: any) => a.name === `magnitude-cli-only-${host}.tar.gz`);
    if (file) return { tag, file };
  }
  return null;
}

let installing = false;
export const installingMagnitude = () => installing;
/** On its own, LocAI goes on with what an earlier try left, so a first start that fails doesn't cost the download again. */
export function installMagnitude(byItself = false) {
  if (installing) throw new AppError("Magnitude is already installing.");
  if (!hostName()) throw new AppError("Magnitude has no version for this kind of computer.");
  notMoving(); needStore();
  if (holdsBest()) throw new AppError("A Magnitude model is loaded. Unload it first.");
  installing = true;
  const job = createJob("magnitude", "Install Magnitude", {}, { phase: "Finding the right version" });
  void (async () => {
    try {
      const res = await fetch(RELEASES, { headers: { accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new AppError(res.status === 403 || res.status === 429 ? "GitHub is limiting requests from your network. Try again in an hour." : `GitHub answered with error ${res.status}.`);
      const pick = pickRelease((await res.json()) as any[]);
      if (!pick) throw new AppError("Magnitude has no version for this kind of computer.");
      const { tag, file } = pick, tmp = dir("magnitude", "downloads"), folder = path.join(dir("magnitude", "cli"), tag), old = magnitudeInfo();
      if (!(byItself && kvGet("magnitudeUnpacked", "") === tag && fs.existsSync(path.join(folder, exe("magnitude"))))) {
        kvSet("magnitudeUnpacked", "");
        let got = 0, last = 0;
        await fetchFile({ url: file.browser_download_url, name: file.name, size: file.size, sha256: file.digest?.replace("sha256:", "") }, tmp, new AbortController().signal, (n) => {
          got += n;
          if (Date.now() - last > 300) { last = Date.now(); patchJob(job.id, { state: { phase: "Downloading", received: got, total: file.size } }); }
        }, () => patchJob(job.id, { state: { phase: "Reconnecting", received: got, total: file.size } }));
        patchJob(job.id, { state: { phase: "Unpacking", received: file.size, total: file.size } });
        await stopMagnitude();
        fs.rmSync(folder, { recursive: true, force: true });
        await unpack(path.join(tmp, file.name), folder);
        // It only runs from a folder that is named after its version, inside one named cli.
        if (!fs.existsSync(path.join(folder, exe("magnitude")))) throw new AppError("The download doesn't contain Magnitude.");
        fs.rmSync(tmp, { recursive: true, force: true });
        kvSet("magnitudeUnpacked", tag);
      }
      kvSet("magnitude", { tag, folder });
      // On its first start Magnitude fetches the part that suits the graphics card.
      patchJob(job.id, { state: { phase: "Getting the part for your graphics card", received: 0, total: 0 } });
      try { await running(); } catch (e) { kvSet("magnitude", old); throw e; }
      if (old && old.folder !== folder) fs.rmSync(old.folder, { recursive: true, force: true });
      patchJob(job.id, { status: "done", state: { phase: "Installed", tag } });
    } catch (e) {
      patchJob(job.id, { status: "failed", error: errText(e) });
    } finally { installing = false; announce("magnitude"); announce("engine"); }
  })();
  return getJob(job.id);
}

// Everybody gets Magnitude without asking for it. It comes from its own release page, so LocAI's setup file stays as it is.
const WAITS = [2000, 60_000, 5 * 60_000, 30 * 60_000, 60 * 60_000], ROOM = 5e9;
let next: NodeJS.Timeout | undefined, times = -1, stopped = false;
export function bringMagnitude() {
  if (RELEASES === "none" || !hostName() || magnitudeInfo()) return;
  times = 0; stopped = false;
  const later = () => { next = setTimeout(() => void go(), WAITS[times]); next.unref(); };
  const go = async () => {
    next = undefined;
    if (magnitudeInfo()) return;
    if (installing || storeMissing() || isMoving() || (space()?.free ?? Infinity) < ROOM) return announce("magnitude");
    const id = installMagnitude(true).id;
    while (installing) await sleep(500);
    // It measures the computer now, so that the list is there when somebody looks. Unused, it closes again.
    if (stopped) return;
    if (getJob(id).status === "done") void lookMagnitude(); else if (!magnitudeInfo() && ++times < WAITS.length) later();
  };
  later();
}
export function leaveMagnitude() { stopped = true; clearTimeout(next); looks.clear(); }

// The running program
interface Service { child: ChildProcess; port: number; env: NodeJS.ProcessEnv; log: string[]; end(): void }
let service: Service | null = null, starting: Promise<Service> | null = null, used = 0, problem = "";
export const magnitudeBase = () => (service ? `http://127.0.0.1:${service.port}/inference/v1` : "");

const running = () => { used = Date.now(); return service ? Promise.resolve(service) : (starting ??= start().finally(() => { starting = null; })); };
async function start(): Promise<Service> {
  const app = magnitudeInfo();
  if (!app) throw new AppError("Install Magnitude first. You'll find it on the Models page, under Best for this PC.");
  notMoving(); needStore();
  // Magnitude makes the state folder itself, so that nobody else on the computer can open it. It refuses one it didn't make.
  const data = storeDir("magnitude"), state = path.join(dir("magnitude"), "state"), port = await freePort(), config = path.join(data, "config.json");
  let c: any = {};
  try { c = JSON.parse(fs.readFileSync(config, "utf8")); } catch { /* The first start. */ }
  // LocAI lists the models of other apps itself, frees memory itself, and says when Magnitude is replaced.
  fs.writeFileSync(config, JSON.stringify({ ...c, autoDownloadUpdates: false, modelIdleTimeoutMinutes: null, onboarding: "Completed", models: { ...c.models, locations: { huggingface: false, lmstudio: false, llamacpp: false, ollama: false } } }));
  // A folder and port of its own keep it apart from a Magnitude that the person installed themselves.
  const env = { ...process.env, MAGNITUDE_DEV_DATA_DIR: data, MAGNITUDE_DESKTOP_STATE_DIR: state, MAGNITUDE_DEV_PORT: String(port), MAGNITUDE_PORT: String(port) };
  const child = track(spawn(path.join(app.folder, exe("magnitude")), ["serve"], { cwd: app.folder, env, windowsHide: true, detached: !isWin, stdio: ["ignore", "pipe", "pipe"] }));
  // On Windows it only serves inside a group that ends as a whole. Its own launcher makes one, but always runs the copy in the person's home folder.
  let end: (() => void) | null;
  try { end = contain(child.pid); } catch (e) { killTree(child); throw new AppError(`Magnitude couldn't start. ${errText(e)}`); }
  const s: Service = { child, port, env, log: [], end: end || (() => killTree(child)) };
  const onData = (d: Buffer) => { s.log.push(...d.toString().split(/\r?\n/).filter(Boolean)); if (s.log.length > 200) s.log.splice(0, 100); };
  child.stdout!.on("data", onData); child.stderr!.on("data", onData);
  let dead = "";
  child.once("error", (e) => { dead = e.message; });
  child.once("exit", (code) => { dead ||= s.log.filter((l) => /error|fail|can't|cannot/i.test(l)).at(-1) || s.log.at(-1) || `code ${code}`; if (service === s) { service = null; dropBest(); announce("magnitude"); } });
  for (const until = Date.now() + 15 * 60000; Date.now() < until; await sleep(250)) {
    if (dead) throw new AppError(`Magnitude couldn't start. ${dead}`);
    try { if ((await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(3000) })).ok) { service = s; watch(); return s; } } catch { /* Not listening yet. */ }
  }
  s.end();
  throw new AppError("Magnitude took too long to start.");
}
export async function stopMagnitude() {
  if (starting) await starting.catch(() => {});
  const s = service;
  if (!s) return;
  service = null; dropBest();
  const over = new Promise((r) => (s.child.exitCode !== null ? r(0) : s.child.once("exit", r)));
  // Elsewhere it ends its own helpers when asked. Windows can't ask, so there everything it started is ended with it.
  if (isWin) s.end(); else s.child.kill("SIGTERM");
  await Promise.race([over, sleep(6000)]);
  s.end();
  announce("magnitude");
}

/** Runs one of Magnitude's own commands and reads its answer. */
export async function ask<T = any>(...args: string[]): Promise<T> {
  const s = await running();
  return new Promise((ok, bad) => execFile(path.join(magnitudeInfo()!.folder, exe("magnitude")), ["models", ...args, "--json"], { env: s.env, windowsHide: true, maxBuffer: 64e6, timeout: 120000 }, (e, out, err) => {
    if (!e) try { return ok(JSON.parse(out)); } catch { return bad(new AppError("Magnitude gave an answer that LocAI can't read. Update Magnitude in Settings.")); }
    let said = "";
    try { const j = JSON.parse(err); said = j.error?.message || j.message || ""; } catch { said = err.trim().split("\n").at(-1) || e.message; }
    bad(new AppError(said || "Magnitude couldn't do that."));
  }));
}

// What it says about models
const known: Record<string, License> = { "apache-2.0": licenses.apache, mit: licenses.mit, "lfm1.0": licenses.lfm, "openmdw-1.1": licenses.openmdw, "nvidia-open-model-license": licenses.nvidia };
export const licenseOf = (name = ""): License => known[name.toLowerCase()] || (name ? { ...licenses.own, name } : licenses.unclear);

export interface Best {
  id: string; local: string; name: string; variant: string; about: string; by: string; page: string; terms: License; size: number; context: number; smart: number | null;
  sees: boolean; tools: boolean; thinks: boolean; suits: Suits; speed: number; fits: boolean;
  state: "" | "getting" | "preparing" | "ready" | "failed"; received: number; total: number; error: string;
}
const gb = (n: number) => `${n >= 1e10 ? Math.round(n / 1e9) : (n / 1e9).toFixed(1)} GB`;
/** The light beside a model. Magnitude measured this computer, so this goes by speed and not by size alone. */
export function lightOf(fit: any): Suits & { speed: number } {
  if (fit?._tag !== "Fits") return { level: "poor", word: "Too large", text: "It doesn't fit in the memory of this computer.", speed: 0 };
  const p = fit.residency?.performance ?? fit.performance, at = Math.min(50000, fit.served?.contextLength || 50000), place = fit.placement || {};
  const speed = p?._tag === "Estimated" ? p.samples.reduce((a: any, b: any) => (Math.abs(b.contextTokens - at) < Math.abs(a.contextTokens - at) ? b : a)).estimatedTokensPerSecond : 0;
  // Without a graphics card the processor counts as the device, and a Mac has one memory for both.
  const main = fit.memory?.requiredSystemMemoryBytes >= (place.deviceBytes || 0) + (place.hostBytes || 0) ? (place.deviceBytes || 0) + (place.hostBytes || 0) : place.hostBytes, card = main === place.hostBytes ? place.deviceBytes : 0;
  // Parts of a model that answers use a little at a time, and tables that only get looked things up in.
  const disk = (place.diskBytes || 0) + (place.lookupDiskBytes || 0);
  const where = [card && `${gb(card)} on the graphics card`, main && `${gb(main)} in main memory`, disk && `${gb(disk)} read from the disk as needed`].filter(Boolean).join(", ");
  const uses = where ? ` It takes ${where}.` : "", words = `about ${speed < 10 ? speed.toFixed(1) : Math.round(speed)} tokens a second in a long chat`;
  if (!speed) return { level: "fair", word: "Fits", text: `It fits on this computer. How fast it will be isn't known${p?._tag === "Pending" ? " yet, because Magnitude is still measuring" : ""}.${uses}`, speed };
  if (speed < 1) return { level: "poor", word: "Too slow", text: `It fits, but Magnitude expects less than one word a second on this computer.${uses}`, speed };
  return speed >= 10 ? { level: "good", word: "Works well", text: `Magnitude expects ${words} on this computer.${uses}`, speed } : { level: "fair", word: "Slow", text: `It fits, but Magnitude expects only ${words} on this computer.${uses}`, speed };
}
const failures: Record<string, string> = {
  Interrupted: "The download was interrupted.", SourceUnavailable: "The model's files can't be reached right now.", HuggingFaceAccessRequired: "This model asks you to accept its terms on Hugging Face first.",
  NetworkUnavailable: "There is no connection to the internet.", ProxyAuthenticationRequired: "Your network's proxy asks for a sign-in.", LocalStorageFailure: "The files couldn't be written to the disk.", CorruptDownload: "The download was damaged on the way.",
};
const why = (f: any): string => (f?._tag === "InsufficientDiskSpace" ? `It needs ${fmtBytes(f.requiredBytes)} of free disk space, and ${fmtBytes(f.availableBytes)} is free.` : failures[f?._tag] || f?.message || "The download failed.");

export function readBest(m: any): Best {
  const a = m.acquisitionState || { _tag: "NotInstalled" }, s = m.servingState || {}, can = s.capabilities || {}, x = m.explore || {}, p = m.presentation || {}, { speed, ...suits } = lightOf(s.assessment), t = a.progress || {};
  const here = !!a.installation && a._tag !== "Unavailable" && a._tag !== "Removing", getting = a._tag === "Installing" || a._tag === "Updating";
  const pages = Object.values(p.sourceUrls || {}).flat().filter((u): u is string => typeof u === "string" && u.startsWith("https://"));
  return {
    id: m.modelId, local: here ? magnitudeId(m.modelId) : "", name: p.displayName || m.modelId, variant: p.variantLabel || x.quant?.name || "", about: x.description || p.description || "", by: x.developer?.name || "", page: pages[0] || "",
    terms: licenseOf(p.license), size: a.installation?.installedBytes || m.storageBytes || x.quant?.downloadBytes || 0, context: s.assessment?.served?.contextLength || 0, smart: x.intelligence ?? null,
    sees: !!can.vision, tools: !!can.tools, thinks: !!can.reasoning?.supported, suits, speed, fits: s.assessment?._tag === "Fits",
    state: getting ? "getting" : a._tag === "Optimizing" ? "preparing" : here ? "ready" : a._tag === "InstallFailed" ? "failed" : "",
    received: t.completedBytes || t.completed || 0, total: t.totalBytes || t.total || 0, error: a._tag === "InstallFailed" ? why(a.failure) : "",
  };
}

// The list as last read. The page shows this at once while a fresh one is on its way.
let order: string[] = [], all: Best[] = [], counted = false, changed = 0, empty = 0, preparing = "", reading: Promise<void> | null = null;
const read = () => (reading ??= (async () => {
  try {
    // The commands start a program each, so they run side by side.
    const [best, list] = await Promise.all([ask("recommend", "--limit", "40"), ask("list", "--all")]);
    const work = list.preparation?.measurement;
    preparing = best.initializing || list.initializing ? "Magnitude is getting its list of models" : work && !["Measured", "Failed"].includes(work._tag) ? "Magnitude is measuring how fast this computer is" : list.preparation?.assessment?.complete === false ? "Magnitude is working out what fits" : "";
    if (!best.initializing && !list.initializing) counted = true;
    if (!best.initializing) {
      const now = best.models.map((x: any) => x.model.modelId);
      if (now.join() !== order.join()) changed = Date.now();
      order = now;
    }
    // Its estimates come in some time after everything was measured, and it doesn't say when the last one is there.
    if (!preparing && !order.length) { preparing = Date.now() - (empty ||= Date.now()) < 5 * 60000 ? "Magnitude is working out what fits" : ""; } else if (order.length) empty = 0;
    if (!best.initializing && !list.initializing) {
      // "list" only has what is on this computer or on its way, and "recommend" doesn't say what is.
      const here = list.models.map(readBest), has = new Set(here.map((m: Best) => m.id));
      all = [...here, ...best.models.map((x: any) => readBest(x.model)).filter((m: Best) => !has.has(m.id))];
      keep(list.models);
    }
    problem = "";
  } catch (e) { problem = errText(e); } finally { reading = null; }
  announce("magnitude");
})());
/** Remembers what is installed, so that the models are listed while Magnitude itself isn't running. */
function keep(models: any[]) {
  const now: MagnitudeModel[] = models.map((m) => ({ m, b: readBest(m) })).filter(({ b }) => b.local).map(({ m, b }) => ({ ref: b.id, name: [b.name, b.variant].filter(Boolean).join(" "), size: b.size, context: b.context, max: m.servingState?.metadata?.maximumContextLength || b.context, arch: m.servingState?.metadata?.architecture || "", sees: b.sees, tools: b.tools, thinks: b.thinks, path: m.acquisitionState.installation.primaryPath || storeDir("magnitude") }));
  if (JSON.stringify(now) !== JSON.stringify(kvGet("magnitudeModels", []))) { kvSet("magnitudeModels", now); forgetModels(); }
}

// While something is going on the list is read again and again. A Magnitude that nobody uses is closed.
let timer: NodeJS.Timeout | undefined;
const going = () => !!preparing || Date.now() - changed < 60000 || all.some((m) => m.state === "getting" || m.state === "preparing");
export const gettingBest = () => all.some((m) => m.state === "getting");
function watch() {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    if (!service) return;
    if (going()) { used = Date.now(); await read(); } else if (holdsBest()) used = Date.now(); else if (Date.now() - changed < 10 * 60000) await read(); else if (Date.now() - used > 10 * 60000) return void stopMagnitude();
    if (service) watch();
  }, !going() ? 30000 : Date.now() - changed < 60000 && !preparing ? 4000 : 2000);
  timer.unref();
}

/** A model that fits in memory can still be too large for the disk. */
export function withSpace<T extends Pick<Best, "state" | "size" | "suits" | "fits">>(m: T, free: number): T {
  // Magnitude wants some room beside the model itself.
  if (m.state || free >= m.size * 1.05 + 1e9) return m;
  return { ...m, fits: false, suits: { level: "poor", word: "Disk too full", text: `It needs ${gb(m.size)} on the drive where LocAI keeps its models, and only ${gb(free)} is free there. Make some room first.` } };
}
export function magnitudeState() {
  const free = space()?.free ?? Infinity;
  const job = listJobs("magnitude")[0], rank = new Map(order.map((id, i) => [id, i]));
  return {
    offered: !!hostName(), installed: magnitudeInfo(), running: !!service, starting: !!starting, soon: times === 0 && !!next, known: counted, preparing, problem,
    job: job && (job.status === "running" || job.status === "failed") ? { status: job.status, state: job.state, error: job.error } : null,
    // The best first, as Magnitude ranks them. Others only show when they are here or on their way.
    models: all.filter((m) => rank.has(m.id) || m.state).sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9)).map((m) => withSpace(m, free)),
  };
}
/** Somebody opened the page, so Magnitude is started and asked for its list. */
export async function lookMagnitude() {
  if (!magnitudeInfo() || installing) return magnitudeState();
  problem = "";
  void running().then(read).then(watch, (e) => { problem = errText(e); announce("magnitude"); });
  return magnitudeState();
}
const listed = (id: unknown) => { const m = all.find((x) => x.id === id); if (!m) throw new AppError("That model isn't on Magnitude's list any more."); return m; };
export async function getBest(id: string) { listed(id); await ask("pull", id); await read(); watch(); }
export async function cancelBest(id: string) { listed(id); await ask("cancel", id); await read(); }
export async function removeBest(ref: string) { await ask("rm", ref); await read(); forgetModels(); }

// Any file on Hugging Face, not only the models on its own list
export interface HubFile { ref: string; size: number; suits: Suits; speed: number; fits: boolean; short: number; state: Best["state"] }
interface HubLook { at: number; since: number; busy: boolean; problem: string; best: string; files: Record<string, HubFile> | null; more: boolean }
const looks = new Map<string, HubLook>();
/** What Magnitude says about each version in a repository, under the name that the Hugging Face page has for it. */
export function readHub(said: any): Pick<HubLook, "best" | "files" | "more"> {
  const files: Record<string, HubFile> = {};
  let best = "", more = false;
  for (const v of said.inspection?.versions || []) {
    const a = v.assessment, key = String(v.files?.[0] || "").replace(/-\d{5}-of-\d{5}\.gguf$/i, ".gguf");
    // Without a verdict, or for a kind of model that Magnitude doesn't run, the page keeps LocAI's own words.
    if (!key || (a?._tag !== "Fits" && a?._tag !== "DoesNotFit")) continue;
    more ||= (a.residency?.performance ?? a.performance)?._tag === "Pending";
    const short = a._tag === "DoesNotFit" ? a.tightFitContext?.tokens || 0 : 0;
    let { speed, ...suits } = lightOf(a);
    if (short) {
      speed = a.tightFitContext.estimatedTokensPerSecond || 0;
      suits = speed && speed < 1 ? { level: "poor", word: "Too slow", text: "It only fits with short chats, and Magnitude expects less than one word a second on this computer." } : { level: "fair", word: "Short chats only", text: `It fits when a chat stays under ${short.toLocaleString("en")} tokens, which is about ${(Math.round((short * 0.75) / 100) * 100).toLocaleString("en")} words.` };
    }
    files[key] = { ref: v.modelId, size: v.downloadBytes || v.sizeBytes, suits, speed, fits: a._tag === "Fits" || !!short, short, state: "" };
    if (v.recommended && files[key].fits) best = key;
  }
  return { best, files, more };
}
async function askHub(repo: string, l: HubLook) {
  l.busy = true;
  try { Object.assign(l, readHub(await ask("show", repo)), { problem: "" }); } catch (e) { l.problem = errText(e); }
  l.busy = false; l.at = Date.now();
  announce("magnitude");
}
/** Asks Magnitude how the files of a repository would run here. The answer takes a while, so this says what is known so far. */
export function lookHub(repo: string) {
  if (!/^\w[\w.-]*\/[\w.-]+$/.test(repo) || repo.includes("..")) throw new AppError("Repository names look like owner/name.");
  if (!hostName()) return { offered: false, installed: false, coming: false, busy: false, problem: "", best: "", files: null };
  if (!magnitudeInfo() || installing) return { offered: true, installed: false, coming: !!installing || (times === 0 && !!next), busy: false, problem: "", best: "", files: null };
  let l = looks.get(repo);
  if (!l) looks.set(repo, (l = { at: 0, since: Date.now(), busy: false, problem: "", best: "", files: null, more: false }));
  // Right after its install Magnitude is still measuring, so the speeds come in later.
  const stale = Date.now() - l.at > (l.problem ? 60000 : l.more && Date.now() - l.since < 10 * 60000 ? 10000 : 10 * 60000);
  if (!l.busy && stale) void askHub(repo, l);
  const free = space()?.free ?? Infinity, here = new Set(kvGet<MagnitudeModel[]>("magnitudeModels", []).map((m) => m.ref));
  const files = l.files && Object.fromEntries(Object.entries(l.files).map(([k, f]) => [k, withSpace({ ...f, state: all.find((m) => m.id === f.ref)?.state || (here.has(f.ref) ? "ready" as const : "" as const) }, free)]));
  return { offered: true, installed: true, coming: false, busy: l.busy && !l.files, problem: l.files ? "" : l.problem, best: l.best, files };
}
/** Downloads one of those files with Magnitude, which then also runs it. */
export async function getHub(repo: string, key: string) {
  notMoving(); needStore();
  const f = looks.get(repo)?.files?.[key];
  if (!f?.fits) throw new AppError("Magnitude can't run that version here. Open the list again and choose another.");
  await ask("pull", f.ref, ...(f.short ? ["--context", String(f.short)] : []));
  await read(); watch();
}

/** Loads a model and answers with how long a chat it was given room for. */
export async function loadBest(ref: string, wanted: () => boolean): Promise<number> {
  notMoving();
  await running();
  await ask("load", ref);
  for (const until = Date.now() + 20 * 60000; Date.now() < until; await sleep(500)) {
    if (!wanted()) throw new AppError("Loading was stopped.");
    const list = await ask("list"), m = list.models.find((x: any) => x.modelId === ref), r = m?.acquisitionState?.residencyState;
    // Right after its start it doesn't know its own models yet.
    if (!r && list.initializing) continue;
    if (!r) throw new AppError("This model isn't on this computer any more. Get it again on the Models page.");
    if (r._tag === "Ready") return r.allocation.contextWindowTokens;
    if (r._tag === "Failed") throw new AppError(r.failure._tag === "MemoryShortage" ? "There isn't enough free memory for this model. Close other programs, or choose a smaller model." : `The model couldn't be loaded. ${r.failure.message}`);
    if (r._tag === "Stopped" && r.reason !== "replacement" && r.reason !== "user_stop") throw new AppError("The model stopped while loading. There may not be enough free memory.");
  }
  throw new AppError("The model took too long to load.");
}
export async function unloadBest(ref: string) { if (service) await ask("stop", ref).catch(() => {}); }
