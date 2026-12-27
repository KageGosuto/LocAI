// Moves the models to a folder that the person chose. Nothing is deleted before every file has arrived.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AppError, announce, dataDir, db, errText, fmtBytes, kvGet, kvSet } from "./core.ts";
import { pauseWithin, relocateDownloads, resumeDownload } from "./downloads.ts";
import { unloadAll } from "./engine.ts";
import { createJob, getJob, listJobs, patchJob } from "./jobs.ts";
import { gettingBest, installingMagnitude, stopMagnitude } from "./magnitude.ts";
import { forgetModels, type MagnitudeModel } from "./models.ts";
import { chosenStore, inside, partIn, parts, setMoving, storeDir, storeMissing } from "./store.ts";

/** LocAI only ever uses a folder of its own inside the chosen one, so it can't take the person's files for its models. */
const NAME = "LocAI models";
interface Item { from: string; to: string; size: number; link?: string }

const real = (p: string) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const same = (a: string, b: string) => inside(a, b) && inside(b, a);

/** Everything below a folder. Links stay links, because Magnitude may keep one file under several names. */
function list(root: string, to: string, files: Item[], folders: string[]) {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { if ((e as any).code === "ENOENT") return; throw e; }
  for (const e of entries) {
    const from = path.join(root, e.name), at = path.join(to, e.name);
    if (e.isDirectory()) { folders.push(at); list(from, at, files, folders); }
    else if (e.isSymbolicLink()) files.push({ from, to: at, size: 0, link: fs.readlinkSync(from) });
    else if (e.isFile()) files.push({ from, to: at, size: fs.statSync(from).size });
  }
}
const weigh = () => parts.reduce((n, p) => { const f: Item[] = []; try { list(partIn(chosenStore(), p), "", f, []); } catch { /* Not readable now. */ } return n + f.reduce((s, x) => s + x.size, 0); }, 0);
const room = (p: string) => { try { const s = fs.statfsSync(p); return s.bavail * s.bsize; } catch { return 0; } };

export function storeState() {
  const chosen = chosenStore(), missing = storeMissing(), job = listJobs("move")[0];
  return {
    folder: chosen || partIn("", "chat"), chosen: !!chosen, missing, size: missing ? 0 : weigh(), free: missing ? 0 : room(storeDir("chat")),
    job: job && (job.status === "running" || (job.status === "failed" && Date.now() - job.finished! < 3600_000)) ? { id: job.id, status: job.status, state: job.state, error: job.error } : null,
  };
}

/** What choosing a folder would mean. Nothing for the folder means LocAI's own one. */
export function lookStore(input: unknown) {
  const folder = String(input ?? "").trim(), now = chosenStore();
  let to = "";
  if (folder) {
    if (!path.isAbsolute(folder) || !fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new AppError(`The folder "${folder}" doesn't exist.`);
    to = path.basename(folder).toLowerCase() === NAME.toLowerCase() ? path.resolve(folder) : path.join(folder, NAME);
    if (inside(real(folder), real(dataDir))) throw new AppError("That folder belongs to LocAI. Choose another one.");
    // An update replaces the folder that LocAI itself is in, with everything inside.
    if (process.versions.electron && inside(real(folder), real(path.dirname(process.execPath)))) throw new AppError("LocAI itself is in that folder, and an update would delete your models. Choose another one.");
    if (now && !same(to, now) && inside(real(folder), real(now))) throw new AppError("That folder is inside the one with your models. Choose another one.");
  }
  if (now ? !!to && same(to, now) : !to) throw new AppError("Your models are already there.");
  const missing = storeMissing(), spot = to && fs.existsSync(to) ? to : to ? folder : dataDir, probe = path.join(spot, `.locai-${randomUUID()}`);
  let quick = false;
  try {
    fs.writeFileSync(probe, "");
    // On one drive a second name for the same file is enough, which takes no time and no space.
    if (!missing) { const other = path.join(storeDir("chat"), path.basename(probe)); try { fs.linkSync(probe, other); quick = true; fs.rmSync(other); } catch { /* Another drive, or one that can't do this. */ } }
  } catch { throw new AppError(`LocAI can't save files in "${spot}". Choose another folder.`); } finally { fs.rmSync(probe, { force: true }); }
  return { to, shown: to || partIn("", "chat"), missing, quick, size: missing ? 0 : weigh(), free: room(spot), here: !!to && fs.existsSync(to) };
}

let ctl: AbortController | null = null, ended: Promise<void> = Promise.resolve();
export const stopMove = async () => { ctl?.abort(); await ended; };

export function startMove(input: unknown) {
  if (ctl) throw new AppError("LocAI is already moving your models.");
  const o = lookStore(input), old = chosenStore();
  const working = listJobs().find((j) => ["train", "export", "create"].includes(j.kind) && ["running", "stopping", "queued"].includes(j.status));
  if (working) throw new AppError(`"${working.name}" is still going. Wait for it or stop it first.`);
  if (installingMagnitude() || gettingBest()) throw new AppError("Magnitude is still downloading. Wait for it or stop it first.");
  // The old drive is gone, so there is nothing to bring along.
  if (o.missing) { if (o.to) fs.mkdirSync(o.to, { recursive: true }); switchTo(old, o.to, []); return null; }
  if (!o.quick && o.free < o.size + 1e9) throw new AppError(`Your models take ${fmtBytes(o.size)} and only ${fmtBytes(o.free)} is free there.`);
  const job = createJob("move", "Move models", { from: old, to: o.to }, { phase: "Closing models", received: 0, total: o.size });
  ctl = new AbortController(); setMoving(true); announce("store");
  ended = work(job.id, old, o.to, ctl.signal).finally(() => { ctl = null; setMoving(false); forgetModels(); announce("store"); announce("create"); announce("magnitude"); });
  return getJob(job.id);
}

async function work(job: string, old: string, to: string, signal: AbortSignal) {
  let paused: string[] = [], switched = false;
  const back = (d: string) => { const p = parts.find((x) => inside(d, partIn(to, x)))!; return path.join(partIn(old, p), path.relative(partIn(to, p), d)); };
  const say = (state: object) => { patchJob(job, { state }); announce("store"); };
  try {
    paused = await pauseWithin(parts.map((p) => partIn(old, p)));
    await unloadAll(); await stopMagnitude();
    tidyMove();
    const files: Item[] = [], folders: string[] = [], gone: string[] = kvGet("moveLeft", []);
    for (const p of parts) {
      const at = partIn(to, p), mine: Item[] = [], deep: string[] = [at];
      list(partIn(old, p), at, mine, deep);
      // Two sets of Magnitude's records can't become one. Without models of our own, the ones that are there are used.
      if (p === "magnitude" && fs.existsSync(at) && fs.readdirSync(at).length) {
        if (!kvGet<MagnitudeModel[]>("magnitudeModels", []).length) { gone.push(...mine.map((f) => f.from)); continue; }
        throw new AppError(`There are already models from Magnitude in ${at}. Choose another folder, or delete that one first.`);
      }
      files.push(...mine); folders.push(...deep);
    }
    // Written down first, so that a crash halfway leaves nothing behind.
    const fresh = files.filter((f) => !fs.lstatSync(f.to, { throwIfNoEntry: false }));
    kvSet("moveMade", fresh.map((f) => f.to));
    for (const f of folders) fs.mkdirSync(f, { recursive: true });
    const total = files.reduce((n, f) => n + f.size, 0), isNew = new Set(fresh);
    let got = 0, last = 0;
    const tell = (n: number) => { got += n; if (Date.now() - last > 400) { last = Date.now(); say({ phase: "Moving", received: got, total }); } };
    // Links last, because Windows wants to know what they lead to.
    for (const f of [...files.filter((x) => x.link === undefined), ...files.filter((x) => x.link !== undefined)]) {
      signal.throwIfAborted();
      if (isNew.has(f)) await bring(f, signal, tell, (t) => { const p = parts.find((x) => inside(t, partIn(old, x))); return p ? path.join(partIn(to, p), path.relative(partIn(old, p), t)) : t; });
      else if (await equal(f, signal)) tell(f.size);
      else throw new AppError(`There is already another file at ${f.to}. Move or delete it first.`);
    }
    signal.throwIfAborted();
    switchTo(old, to, [...gone, ...files.map((f) => f.from)]); switched = true;
    await unloadAll();
    tidyMove();
    // Folders that were empty all along.
    for (const f of [...folders.map((d) => back(d)), ...(old ? [old] : [])].sort((a, b) => b.length - a.length)) try { fs.rmdirSync(f); } catch { /* Not empty, or gone. */ }
    const left = kvGet<string[]>("moveLeft", []).length;
    patchJob(job, { status: "done", state: { phase: left ? "Moved. Some old files are in use, and LocAI deletes them at its next start." : "Moved", received: total, total } });
  } catch (e) {
    if (!switched) undoMove();
    patchJob(job, signal.aborted ? { status: "cancelled", state: { phase: "Stopped" } } : { status: "failed", error: (e as any)?.code === "ENOSPC" ? "The drive is full. Your models are still where they were." : `${errText(e)} Your models are still where they were.` });
  } finally {
    setMoving(false);
    // LocAI may be closing, and then they wait until somebody continues them.
    if (!closing) for (const id of paused) resumeDownload(id);
  }
}
let closing = false;
export async function closeMove() { closing = true; await stopMove(); }
export const openMove = () => { closing = false; undoMove(); tidyMove(); };

/** Brings one file over under a working name first, so a file with its real name is always whole. */
async function bring(f: Item, signal: AbortSignal, tell: (n: number) => void, moved: (p: string) => string) {
  const st = fs.statSync(f.from, { throwIfNoEntry: false });
  if (f.link !== undefined) {
    const target = path.isAbsolute(f.link) ? moved(f.link) : f.link;
    try { return fs.symlinkSync(target, f.to, st?.isDirectory() ? (path.isAbsolute(target) ? "junction" : "dir") : "file"); } catch (e) { if (!st?.isFile()) throw e; /* Windows may not permit links. */ }
  } else try { fs.linkSync(f.from, f.to); return tell(f.size); } catch { /* Another drive. */ }
  const part = `${f.to}.moving`;
  try {
    const from = await fs.promises.open(f.from, "r");
    try {
      const out = await fs.promises.open(part, "w"), buf = Buffer.allocUnsafe(1 << 22);
      try {
        for (let n; (n = (await from.read(buf, 0, buf.length)).bytesRead); ) { signal.throwIfAborted(); await out.writeFile(buf.subarray(0, n)); if (f.link === undefined) tell(n); }
        await out.sync();
      } finally { await out.close(); }
    } finally { await from.close(); }
    if (fs.statSync(part).size !== st!.size) throw new AppError(`${path.basename(f.from)} didn't arrive whole.`);
    fs.utimesSync(part, st!.atime, st!.mtime);
    fs.renameSync(part, f.to);
  } catch (e) { fs.rmSync(part, { force: true }); throw e; }
}
/** Whether the file that is already there is the same one. */
async function equal(f: Item, signal: AbortSignal) {
  if (f.link !== undefined) try { return fs.readlinkSync(f.to) === f.link; } catch { return false; }
  const st = fs.statSync(f.to, { throwIfNoEntry: false });
  if (!st?.isFile() || st.size !== f.size) return false;
  const a = await fs.promises.open(f.from, "r"), b = await fs.promises.open(f.to, "r"), x = Buffer.allocUnsafe(1 << 22), y = Buffer.allocUnsafe(1 << 22);
  try {
    for (let at = 0; at < f.size; ) {
      signal.throwIfAborted();
      const want = Math.min(x.length, f.size - at), [n, m] = [(await a.read(x, 0, want, at)).bytesRead, (await b.read(y, 0, want, at)).bytesRead];
      if (!n || n !== m || !x.subarray(0, n).equals(y.subarray(0, n))) return false;
      at += n;
    }
    return true;
  } finally { await a.close(); await b.close(); }
}

/** From here on the new folder counts. Everything that remembers a path learns the new one in the same moment. */
function switchTo(old: string, to: string, left: string[]) {
  const move = (p: string) => { const part = parts.find((x) => inside(p, partIn(old, x))); return part ? path.join(partIn(to, part), path.relative(partIn(old, part), p)) : p; };
  const known = kvGet<MagnitudeModel[]>("magnitudeModels", []).map((m) => ({ ...m, path: move(m.path) }));
  db.exec("BEGIN");
  try {
    kvSet("modelStore", to);
    kvSet("magnitudeModels", left.length ? known : known.filter((m) => fs.existsSync(m.path)));
    kvSet("moveMade", []);
    kvSet("moveLeft", left);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  relocateDownloads(move);
  // A trained adapter needs the model it was made from, and its run remembers where that is.
  const runs = path.join(dataDir, "training");
  for (const r of fs.existsSync(runs) ? fs.readdirSync(runs) : []) try {
    const file = path.join(runs, r, "config.json"), c = JSON.parse(fs.readFileSync(file, "utf8"));
    if (c.modelPath && move(c.modelPath) !== c.modelPath) fs.writeFileSync(file, JSON.stringify({ ...c, modelPath: move(c.modelPath) }, null, 2));
  } catch { /* A run without one. */ }
  forgetModels(); announce("store");
}

/** Deletes files and then the folders that are empty because of it. Returns what couldn't go. */
function drop(files: string[], stay: string[]) {
  const kept = files.filter((f) => { try { fs.rmSync(f, { force: true }); return false; } catch { return true; } });
  for (const d of [...new Set(files.flatMap((f) => { const up: string[] = []; for (let p = path.dirname(f); !stay.some((s) => inside(s, p)) && p !== path.dirname(p); p = path.dirname(p)) up.push(p); return up; }))].sort((a, b) => b.length - a.length)) try { fs.rmdirSync(d); } catch { /* Something else is in it, or it is gone. */ }
  return kept;
}
const edges = () => [dataDir, ...parts.map((p) => partIn(chosenStore(), p))];
/** Takes back what a move that didn't finish has brought over. */
function undoMove() {
  const made = kvGet<string[]>("moveMade", []);
  if (!made.length) return;
  drop([...made, ...made.map((f) => `${f}.moving`)], [...edges(), ...made.map(around)]);
  kvSet("moveMade", []);
}
/** Deletes the old copies. Windows keeps files that a program has open, so what is left goes at the next start. */
function tidyMove() {
  const left = kvGet<string[]>("moveLeft", []);
  if (!left.length || storeMissing()) return;
  const now = parts.map((p) => partIn(chosenStore(), p));
  kvSet("moveLeft", drop(left.filter((f) => !now.some((n) => inside(f, n))), [...edges(), ...left.map(around)]));
}
/** The folder that stays, however empty: LocAI's own, or the one the person chose, which is around the one named after the models. */
function around(f: string) {
  if (inside(f, dataDir)) return dataDir;
  for (let p = f; p !== path.dirname(p); p = path.dirname(p)) if (path.basename(p).toLowerCase() === NAME.toLowerCase()) return path.dirname(p);
  return path.dirname(f);
}
