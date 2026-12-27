// Resumable downloads with checksums. Each download is a set of files saved into one folder.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { AppError, announce, db, errText, fmtBytes, newId, notFound, safeJoin, secretGet, settings } from "./core.ts";
import { forgetModels } from "./models.ts";
import { chosenStore, inside, needStore, notMoving } from "./store.ts";

export interface DownloadFile { url: string; name: string; size: number; sha256?: string; done?: boolean }
export interface Download {
  id: string; title: string; folder: string; files: DownloadFile[]; size: number; received: number; speed: number;
  status: "running" | "paused" | "done" | "failed"; error?: string;
}

const active = new Map<string, AbortController>();
const live = new Map<string, Download>();
let lastTick = 0;

const save = (d: Download) => {
  db.prepare("INSERT INTO downloads VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data").run(d.id, JSON.stringify(d), Date.now());
};
const tick = (force = false) => {
  if (!force && Date.now() - lastTick < 400) return;
  lastTick = Date.now();
  announce("downloads", listDownloads());
};

export function restoreDownloads() {
  live.clear();
  for (const row of db.prepare("SELECT data FROM downloads ORDER BY created").all() as any[]) {
    const d = JSON.parse(row.data) as Download;
    if (d.status === "running") d.status = "paused";
    live.set(d.id, { ...d, speed: 0 });
  }
}
export const listDownloads = () => [...live.values()].reverse();

const isGguf = (p: string) => { const b = Buffer.alloc(4), h = fs.openSync(p, "r"); try { fs.readSync(h, b, 0, 4, 0); } finally { fs.closeSync(h); } return b.toString() === "GGUF"; };
const isHf = (url: string) => new URL(url).host === new URL(settings().hfEndpoint).host;

// Two downloads can need the same file. The second waits, then finds it there.
const writing = new Map<string, Promise<void>>();
/** Fetches one file to disk, continuing a partial copy when there is one. */
export async function fetchFile(f: DownloadFile, folder: string, signal: AbortSignal, onBytes: (n: number) => void, onStall = () => {}) {
  const target = safeJoin(folder, f.name);
  while (writing.has(target)) { await Promise.race([writing.get(target), setTimeout(200)]); signal.throwIfAborted(); }
  let release = () => {};
  writing.set(target, new Promise((r) => { release = r; }));
  try { await fetchTo(target, f, signal, onBytes, onStall); } finally { writing.delete(target); release(); }
}
/**
 * When to give up on a connection: nothing arrives for `quiet` ms, or less than `rate` bytes per ms over `slow` ms.
 * GitHub's download servers hand out connections that crawl at 7 to 26 KB/s beside ones that run at full speed.
 * Tests make these shorter.
 */
export const patience = { quiet: 30000, slow: 10000, rate: 100, pause: 1000, tries: 5 };
class Dropped extends Error {}
class Slow extends Dropped { constructor(readonly wasFast: boolean) { super("Too slow"); } }
async function fetchTo(target: string, f: DownloadFile, signal: AbortSignal, onBytes: (n: number) => void, onStall: () => void) {
  if (fs.existsSync(target) && (!f.size || fs.statSync(target).size === f.size)) return onBytes(fs.statSync(target).size);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const part = `${target}.part`;
  const size = () => (fs.existsSync(part) ? fs.statSync(part).size : 0);
  if (f.size && size() > f.size) fs.rmSync(part);
  // A server that can't continue a file sends it from the start, so the count can also go down.
  let told = 0;
  const tell = (at: number) => { onBytes(at - told); told = at; };
  if (f.size && size() === f.size) tell(f.size);
  // A connection can stay open while nothing arrives. A new one usually works, and continues where the last one stopped.
  else for (let failed = 0, slow = 0; ; ) {
    const before = size();
    try { await receive(part, f, signal, tell, patience.slow * 2 ** Math.min(slow, 5)); break; } catch (e) {
      signal.throwIfAborted();
      if (!(e instanceof Dropped)) throw e;
      // On a line that is slow all the time a new connection doesn't help, so each one gets longer. Slow alone never fails.
      if (e instanceof Slow) { slow = e.wasFast ? 1 : slow + 1; failed = 0; } else failed = size() - before >= 65536 ? 1 : failed + 1;
      if (failed >= patience.tries) throw new AppError(`The connection to ${new URL(f.url).host} keeps stopping. Check your internet connection, then try again. (${e.message})`);
      onStall();
      await setTimeout(patience.pause * 2 ** Math.max(0, failed - 1), undefined, { signal });
    }
  }
  if (f.size && fs.statSync(part).size !== f.size) throw new AppError(`${f.name} arrived incomplete. Resume to continue.`);
  if (f.sha256) {
    const hash = createHash("sha256");
    for await (const c of fs.createReadStream(part, { highWaterMark: 1 << 22 })) { signal.throwIfAborted(); hash.update(c); }
    if (hash.digest("hex") !== f.sha256) { fs.rmSync(part); throw new AppError(`${f.name} was damaged on the way. Download it again.`); }
  }
  if (/\.gguf$/i.test(f.name) && !isGguf(part)) { fs.rmSync(part); throw new AppError(`${f.name} isn't a GGUF model file. The address may lead to a web page.`); }
  fs.renameSync(part, target);
}

/** One connection's worth of a file, added to the partial copy. Throws Dropped when a new connection may help. */
async function receive(part: string, f: DownloadFile, signal: AbortSignal, tell: (at: number) => void, slowAfter: number) {
  let have = fs.existsSync(part) ? fs.statSync(part).size : 0, resumes = false, wasFast = false, since = 0, from = Date.now(), last = from;
  const stalled = new AbortController();
  const watch = setInterval(() => {
    const now = Date.now();
    if (now - last >= patience.quiet) return stalled.abort(new Dropped("Nothing arrived"));
    if (now - from < slowAfter) return;
    if (since >= patience.rate * (now - from)) wasFast = true;
    else if (resumes) return stalled.abort(new Slow(wasFast));
    since = 0; from = now;
  }, Math.min(1000, patience.slow / 4));
  const net = <T>(p: Promise<T>) => p.catch((e) => { throw e instanceof Dropped ? e : new Dropped(errText(e?.cause || e)); });
  try {
    const headers: Record<string, string> = have ? { range: `bytes=${have}-` } : {};
    const token = isHf(f.url) && secretGet("hf");
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await net(fetch(f.url, { headers, signal: AbortSignal.any([signal, stalled.signal]) }));
    if (res.status === 401 || res.status === 403) throw new AppError(isHf(f.url) ? "Hugging Face refused this download. The model may need you to accept its terms and add an access token in Settings." : `${new URL(f.url).host} refused this download.`);
    if (!res.ok || !res.body) throw new AppError(`The server answered with error ${res.status} for ${f.name}.`);
    if (have && res.status !== 206) have = 0;
    // Dropping a slow connection is only worth it when the next one can continue.
    resumes = res.status === 206 || res.headers.get("accept-ranges") === "bytes";
    tell(have);
    from = last = Date.now();
    const out = await fs.promises.open(part, have ? "a" : "w"), body = res.body.getReader();
    try {
      for (let r; !(r = await net(body.read())).done; ) {
        await out.writeFile(r.value);
        since += r.value.length; last = Date.now();
        tell(have += r.value.length);
      }
    } finally {
      await out.close();
    }
  } finally {
    clearInterval(watch);
    stalled.abort();
  }
}

async function work(d: Download) {
  const ctl = new AbortController();
  active.set(d.id, ctl);
  Object.assign(d, { status: "running", error: undefined });
  try {
    if (chosenStore() && inside(d.folder, chosenStore())) needStore();
    fs.mkdirSync(d.folder, { recursive: true });
    const free = fs.statfsSync(d.folder);
    const left = d.size - d.files.filter((f) => f.done).reduce((s, f) => s + f.size, 0);
    if (free.bavail * free.bsize < left + 1e9) throw new AppError(`This needs ${fmtBytes(left)} and the disk has ${fmtBytes(free.bavail * free.bsize)} free.`);
    d.received = d.files.filter((f) => f.done).reduce((s, f) => s + f.size, 0);
    let markAt = Date.now(), mark = d.received, first = true;
    for (const f of d.files) {
      if (f.done) continue;
      await fetchFile(f, d.folder, ctl.signal, (n) => {
        d.received += n;
        const now = Date.now();
        if (first) { first = false; mark = d.received; markAt = now; }
        if (now - markAt > 1000) { d.speed = Math.max(0, (d.received - mark) / (now - markAt)) * 1000; markAt = now; mark = d.received; }
        tick();
      }, () => { d.speed = 0; tick(true); });
      f.done = true;
      save(d);
    }
    d.status = "done";
    forgetModels();
    announce("create");
  } catch (e) {
    if (ctl.signal.aborted) d.status = "paused";
    else {
      d.status = "failed";
      d.error = e instanceof AppError ? e.message : `The connection dropped. Resume to continue. (${errText((e as any)?.cause || e)})`;
    }
  } finally {
    active.delete(d.id);
    d.speed = 0;
    if (live.has(d.id)) save(d);
    tick(true);
  }
}

export function startDownload(title: string, folder: string, files: DownloadFile[]) {
  notMoving();
  const same = [...live.values()].find((d) => d.folder === folder && d.files.map((f) => f.name).join() === files.map((f) => f.name).join());
  if (same) { if (same.status !== "running" && same.status !== "done") void work(same); if (same.status !== "done") return same; live.delete(same.id); db.prepare("DELETE FROM downloads WHERE id=?").run(same.id); }
  const d: Download = { id: newId(), title, folder, files, size: files.reduce((s, f) => s + f.size, 0), received: 0, speed: 0, status: "running" };
  live.set(d.id, d);
  save(d);
  void work(d);
  tick(true);
  return d;
}
/** Pauses the downloads that go to these folders, and says which ones were running. */
export async function pauseWithin(folders: string[]) {
  const ids = [...live.values()].filter((d) => active.has(d.id) && folders.some((f) => inside(d.folder, f))).map((d) => d.id);
  for (const id of ids) active.get(id)?.abort();
  while (ids.some((id) => active.has(id))) await setTimeout(20);
  return ids;
}
/** Write inside the store transaction. The caller publishes the new paths only after COMMIT. */
export function relocateDownloads(move: (p: string) => string) {
  const changes = new Map<Download, string>();
  for (const d of live.values()) {
    const folder = move(d.folder);
    if (folder !== d.folder) { save({ ...d, folder }); changes.set(d, folder); }
  }
  return () => {
    for (const [d, folder] of changes) d.folder = folder;
    tick(true);
  };
}
const get = (id: string) => { const d = live.get(id); if (!d) throw notFound("That download"); return d; };
export const pauseDownload = (id: string) => { get(id); active.get(id)?.abort(); };
export const resumeDownload = (id: string) => { notMoving(); const d = get(id); if (!active.has(id)) void work(d); tick(true); };
export async function removeDownload(id: string) {
  notMoving();
  const d = get(id);
  live.delete(id);
  active.get(id)?.abort();
  while (active.has(id)) await setTimeout(20);
  db.prepare("DELETE FROM downloads WHERE id=?").run(id);
  if (d.status !== "done") for (const f of d.files) if (!f.done && !writing.has(safeJoin(d.folder, f.name))) fs.rmSync(`${safeJoin(d.folder, f.name)}.part`, { force: true });
  tick(true);
}
