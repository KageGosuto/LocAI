// Resumable downloads with checksums. Each download is a set of files saved into one folder.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AppError, announce, db, errText, fmtBytes, newId, notFound, safeJoin, secretGet, settings } from "./core.ts";
import { forgetModels } from "./models.ts";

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
export async function fetchFile(f: DownloadFile, folder: string, signal: AbortSignal, onBytes: (n: number) => void) {
  const target = safeJoin(folder, f.name);
  while (writing.has(target)) { await Promise.race([writing.get(target), new Promise((r) => setTimeout(r, 200))]); signal.throwIfAborted(); }
  let release = () => {};
  writing.set(target, new Promise((r) => { release = r; }));
  try { await fetchTo(target, f, signal, onBytes); } finally { writing.delete(target); release(); }
}
async function fetchTo(target: string, f: DownloadFile, signal: AbortSignal, onBytes: (n: number) => void) {
  if (fs.existsSync(target) && (!f.size || fs.statSync(target).size === f.size)) return onBytes(fs.statSync(target).size);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const part = `${target}.part`;
  let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
  if (f.size && have > f.size) { fs.rmSync(part); have = 0; }
  if (!f.size || have < f.size) {
    const headers: Record<string, string> = have ? { range: `bytes=${have}-` } : {};
    const token = isHf(f.url) && secretGet("hf");
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(f.url, { headers, signal });
    if (res.status === 401 || res.status === 403) throw new AppError(isHf(f.url) ? "Hugging Face refused this download. The model may need you to accept its terms and add an access token in Settings." : `${new URL(f.url).host} refused this download.`);
    if (!res.ok || !res.body) throw new AppError(`The server answered with error ${res.status} for ${f.name}.`);
    if (have && res.status !== 206) have = 0;
    onBytes(have);
    const out = fs.createWriteStream(part, { flags: have ? "a" : "w" });
    try {
      for await (const chunk of res.body as any) {
        if (!out.write(chunk)) await new Promise((r) => out.once("drain", r));
        onBytes(chunk.length);
      }
    } finally {
      await new Promise<void>((r) => out.end(() => r()));
    }
  } else onBytes(have);
  if (f.size && fs.statSync(part).size !== f.size) throw new AppError(`${f.name} arrived incomplete. Resume to continue.`);
  if (f.sha256) {
    const hash = createHash("sha256");
    for await (const c of fs.createReadStream(part, { highWaterMark: 1 << 22 })) { signal.throwIfAborted(); hash.update(c); }
    if (hash.digest("hex") !== f.sha256) { fs.rmSync(part); throw new AppError(`${f.name} was damaged on the way. Download it again.`); }
  }
  if (/\.gguf$/i.test(f.name) && !isGguf(part)) { fs.rmSync(part); throw new AppError(`${f.name} isn't a GGUF model file. The address may lead to a web page.`); }
  fs.renameSync(part, target);
}

async function work(d: Download) {
  const ctl = new AbortController();
  active.set(d.id, ctl);
  Object.assign(d, { status: "running", error: undefined });
  try {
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
        if (now - markAt > 1000) { d.speed = ((d.received - mark) / (now - markAt)) * 1000; markAt = now; mark = d.received; }
        tick();
      });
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
  const same = [...live.values()].find((d) => d.folder === folder && d.files.map((f) => f.name).join() === files.map((f) => f.name).join());
  if (same) { if (same.status !== "running" && same.status !== "done") void work(same); if (same.status !== "done") return same; live.delete(same.id); db.prepare("DELETE FROM downloads WHERE id=?").run(same.id); }
  const d: Download = { id: newId(), title, folder, files, size: files.reduce((s, f) => s + f.size, 0), received: 0, speed: 0, status: "running" };
  live.set(d.id, d);
  save(d);
  void work(d);
  tick(true);
  return d;
}
const get = (id: string) => { const d = live.get(id); if (!d) throw notFound("That download"); return d; };
export const pauseDownload = (id: string) => { get(id); active.get(id)?.abort(); };
export const resumeDownload = (id: string) => { const d = get(id); if (!active.has(id)) void work(d); tick(true); };
export async function removeDownload(id: string) {
  const d = get(id);
  live.delete(id);
  active.get(id)?.abort();
  while (active.has(id)) await new Promise((r) => setTimeout(r, 20));
  db.prepare("DELETE FROM downloads WHERE id=?").run(id);
  if (d.status !== "done") for (const f of d.files) if (!f.done && !writing.has(safeJoin(d.folder, f.name))) fs.rmSync(`${safeJoin(d.folder, f.name)}.part`, { force: true });
  tick(true);
}
