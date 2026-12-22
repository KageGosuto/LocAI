// Finds passages that mean the same thing as a question, even when they share no words with it. A small model turns each
// passage into a list of numbers, and passages about the same thing get similar numbers.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AppError, announce, bus, db, dir, errText, isWin, sleep } from "./core.ts";
import { listDownloads, removeDownload, startDownload } from "./downloads.ts";
import { engineFile, freePort } from "./engine.ts";
import { asFile, tree } from "./hub.ts";
import { killTree, track } from "./jobs.ts";

const model = { name: "Qwen3 Embedding 0.6B", by: "Qwen", license: "Apache-2.0", page: "https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF", repo: "Qwen/Qwen3-Embedding-0.6B-GGUF", file: "Qwen3-Embedding-0.6B-Q8_0.gguf", size: 639150592 };
/** The model packs the most important numbers first, so half of them are nearly as good and take half the space. */
const WIDTH = 512, BATCH = 16, IDLE = 3 * 60000;
/** Below this, a passage is about something else. */
const NEAR = 0.4;

const folder = () => dir("meaning");
const file = () => path.join(folder(), model.file);
export const here = () => fs.existsSync(file());
const download = () => listDownloads().find((d) => d.folder === folder() && d.status !== "done");

let problem = "", failed = 0, busy = 0, indexing: Promise<void> | null = null;
const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
export function about() {
  if (here()) void catchUp();
  const d = download();
  return { ...model, here: here(), download: d && { id: d.id, status: d.status, received: d.received, size: d.size, error: d.error }, passages: count("SELECT count(*) AS n FROM passages"), done: count("SELECT count(*) AS n FROM vectors"), working: !!indexing, problem };
}
export async function get() {
  if (here()) return about();
  const hit = (await tree(model.repo)).find((x) => x.path === model.file);
  if (!hit) throw new AppError(`${model.file} is no longer at ${model.repo}.`, 404);
  startDownload(model.name, folder(), [asFile(model.repo, hit)]);
  return about();
}
export async function remove() {
  const d = download();
  if (d) await removeDownload(d.id);
  stop();
  for (const n of [0, 200, 800]) { await sleep(n); try { fs.rmSync(file(), { force: true }); break; } catch (e) { if (n === 800) throw e; } }
  db.exec("DELETE FROM vectors"); problem = ""; failed = 0;
  announce("meaning");
}
bus.on("event", (e: { topic: string }) => { if (e.topic === "downloads" && !indexing && fs.existsSync(path.join(dir("meaning"), model.file))) void catchUp(); });

// The small model runs beside the chat models and leaves when nobody needs it.
let engine: { child: ChildProcess; url: string; key: string; ready: Promise<void> } | null = null, timer: NodeJS.Timeout | undefined;
export function stop() { clearTimeout(timer); if (engine) killTree(engine.child); engine = null; }
async function start() {
  if (engine) return engine;
  const server = engineFile("llama-server"), key = randomBytes(24).toString("hex"), port = await freePort(), at = path.dirname(server);
  if (engine) return engine;
  const child = track(spawn(server, ["-m", file(), "--host", "127.0.0.1", "--port", String(port), "--no-ui", "--embeddings", "--pooling", "last", "-c", "8192", "-np", "4", "-b", "2048", "-ub", "2048"], {
    cwd: at, windowsHide: true, detached: !isWin, stdio: "ignore", env: { ...process.env, LLAMA_API_KEY: key, ...(isWin ? {} : { LD_LIBRARY_PATH: [at, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") }) },
  }));
  const e = engine = { child, key, url: `http://127.0.0.1:${port}`, ready: Promise.resolve() };
  let dead = false;
  const gone = () => { dead = true; if (engine === e) engine = null; };
  child.once("exit", gone); child.once("error", gone);
  e.ready = (async () => {
    for (const until = Date.now() + 120000; Date.now() < until && !dead; await sleep(100)) try { if ((await fetch(`${e.url}/health`, { signal: AbortSignal.timeout(2000) })).ok) return; } catch { /* Not listening yet. */ }
    killTree(child);
    throw new AppError("The search model couldn't start. Updating the engine in Settings may help.");
  })();
  return e;
}
export async function toNumbers(texts: string[]): Promise<Float32Array[]> {
  const e = await start();
  await e.ready;
  clearTimeout(timer); busy++;
  try {
    // The model reads the end mark as "say what this was about".
    const r = await fetch(`${e.url}/v1/embeddings`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${e.key}` }, body: JSON.stringify({ input: texts.map((t) => `${t}<|endoftext|>`) }), signal: AbortSignal.timeout(300000) });
    if (!r.ok) throw new AppError(`The search model answered with error ${r.status}.`);
    const { data } = await r.json() as { data: { index: number; embedding: number[] }[] };
    return data.sort((a, b) => a.index - b.index).map(({ embedding }) => {
      const v = Float32Array.from(embedding.slice(0, WIDTH)), long = Math.hypot(...v) || 1;
      return v.map((x) => x / long);
    });
  } finally { clearTimeout(timer); if (!--busy) { timer = setTimeout(stop, IDLE); timer.unref(); } }
}

const waiting = (what: string) => `SELECT ${what} FROM passages WHERE rowid NOT IN (SELECT passage FROM vectors)`;
/** Works through the passages that have no numbers yet, a few at a time, in the background. */
export function catchUp(): Promise<void> {
  // After a failure it waits a while, so that a broken engine isn't started over and over.
  if (!here() || Date.now() - failed < 60000 || (!indexing && !count(`SELECT EXISTS(${waiting("1")}) AS n`))) return indexing || Promise.resolve();
  return indexing ??= (async () => {
    // Lets the caller finish what it is saving first.
    await sleep(0);
    const next = db.prepare(`${waiting("rowid AS id, text")} LIMIT ?`), add = db.prepare("INSERT OR REPLACE INTO vectors(passage,data) SELECT rowid, ? FROM passages WHERE rowid=? AND text=?");
    for (;;) {
      const rows = next.all(BATCH) as { id: number; text: string }[];
      if (!rows.length || !here()) break;
      const got = await toNumbers(rows.map((r) => r.text));
      rows.forEach((r, i) => add.run(new Uint8Array(got[i].buffer), r.id, r.text));
      problem = "";
      announce("meaning");
    }
  })().catch((e) => { problem = errText(e); failed = Date.now(); }).finally(() => { indexing = null; announce("meaning"); });
}

/** The passages closest in meaning, best first. Empty when the model isn't here or can't answer in time. */
export async function closest(query: string, ids: string[], limit: number): Promise<{ id: number; near: number }[]> {
  if (!here() || !ids.length || !count("SELECT count(*) AS n FROM vectors")) return [];
  let q: Float32Array;
  try {
    const asking = toNumbers([`Instruct: Given a question, find passages that answer it\nQuery:${query.slice(0, 2000)}`]);
    asking.catch(() => {});
    q = (await Promise.race([asking, sleep(20000).then(() => { throw new AppError("The search model took too long."); })]))[0];
  } catch (e) { problem = errText(e); return []; }
  const rows = db.prepare(`SELECT v.passage AS id, v.data FROM vectors v JOIN passages p ON p.rowid=v.passage WHERE p.collection IN (${ids.map(() => "?").join()})`).iterate(...ids) as Iterable<{ id: number; data: Uint8Array }>;
  const best: { id: number; near: number }[] = [];
  for (const r of rows) {
    const v = new Float32Array(r.data.buffer.slice(r.data.byteOffset, r.data.byteOffset + r.data.byteLength));
    let near = 0;
    for (let i = 0; i < v.length; i++) near += v[i] * q[i];
    if (near >= NEAR) best.push({ id: r.id, near });
  }
  return best.sort((a, b) => b.near - a.near).slice(0, limit);
}
