// Long tasks: engine installs, training, exports and recipe runs share one table and one event stream.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { AppError, announce, bus, db, isWin, newId, notFound } from "./core.ts";

export interface Job { id: string; kind: string; name: string; status: string; config: any; state: any; error?: string; created: number; finished?: number }
const parse = (r: any): Job => ({ ...r, config: JSON.parse(r.config), state: JSON.parse(r.state), error: r.error ?? undefined, finished: r.finished ?? undefined });

export function createJob(kind: string, name: string, config: unknown, state: unknown = {}) {
  const id = newId();
  db.prepare("INSERT INTO jobs(id,kind,name,status,config,state,created) VALUES(?,?,?,?,?,?,?)").run(id, kind, name, "running", JSON.stringify(config), JSON.stringify(state), Date.now());
  announce("jobs");
  return getJob(id);
}
export function getJob(id: string) {
  const r = db.prepare("SELECT * FROM jobs WHERE id=?").get(id);
  if (!r) throw notFound("That task");
  return parse(r);
}
export const listJobs = (kind?: string) =>
  (kind ? db.prepare("SELECT * FROM jobs WHERE kind=? ORDER BY created DESC").all(kind) : db.prepare("SELECT * FROM jobs ORDER BY created DESC LIMIT 200").all()).map(parse);

/** Operational checks must see active work even when it is outside the history page. */
export function activeJob(kinds?: string[]): Job | undefined {
  if (kinds?.length === 0) return;
  const filter = kinds ? ` AND kind IN (${kinds.map(() => "?").join(",")})` : "";
  const row = db.prepare(`SELECT * FROM jobs WHERE status IN ('running','stopping','queued')${filter} LIMIT 1`).get(...(kinds ?? []));
  return row ? parse(row) : undefined;
}

export function patchJob(id: string, patch: { status?: string; state?: any; error?: string }) {
  const j = getJob(id);
  const status = patch.status ?? j.status;
  const ended = ["done", "failed", "cancelled", "stopped"].includes(status);
  const state = { ...j.state, ...patch.state };
  db.prepare("UPDATE jobs SET status=?, state=?, error=?, finished=? WHERE id=?").run(status, JSON.stringify(state), patch.error ?? j.error ?? null, ended ? (j.finished ?? Date.now()) : null, id);
  bus.emit(`job:${id}`, { type: "state", status, state, error: patch.error ?? j.error });
  if (patch.status && patch.status !== j.status) announce("jobs");
}
export function addMetric(id: string, step: number, data: unknown) {
  db.prepare("INSERT INTO metrics VALUES(?,?,?)").run(id, step, JSON.stringify(data));
  bus.emit(`job:${id}`, { type: "metric", step, data });
}
export const metrics = (id: string) => (db.prepare("SELECT step, data FROM metrics WHERE job=? ORDER BY rowid").all(id) as any[]).map((m) => ({ step: m.step, ...JSON.parse(m.data) }));

// Limit both the number of recent logs and their combined UTF-16 text size.
const logs = new Map<string, { lines: string[]; bytes: number }>();
let logBytes = 0;
export const jobLog = (id: string) => logs.get(id)?.lines ?? [];
function dropLog(id: string) {
  logBytes -= logs.get(id)?.bytes ?? 0;
  logs.delete(id);
}
export function clearJobLogs() { logs.clear(); logBytes = 0; }
export function deleteJob(id: string) {
  db.prepare("DELETE FROM jobs WHERE id=?").run(id);
  dropLog(id);
  announce("jobs");
}
export function addLog(id: string, line: string) {
  const log = logs.get(id) ?? { lines: [], bytes: 0 };
  dropLog(id);
  // A substring may otherwise keep its entire backing buffer alive.
  const text = Buffer.from(line.slice(0, 2000), "utf16le").toString("utf16le");
  log.lines.push(text);
  log.bytes += text.length * 2;
  if (log.lines.length > 1500) for (const old of log.lines.splice(0, 500)) log.bytes -= old.length * 2;
  logs.set(id, log);
  logBytes += log.bytes;
  while (logs.size > 100 || logBytes > 16 * 1024 * 1024) dropLog(logs.keys().next().value!);
  bus.emit(`job:${id}`, { type: "log", line: text });
}

const children = new Set<ChildProcess>();
export const childOf = new Map<string, ChildProcess>();
export function track(c: ChildProcess) {
  const say = () => bus.emit("children");
  children.add(c); c.once("spawn", say);
  c.once("exit", () => { children.delete(c); say(); });
  return c;
}
export function killTree(c: ChildProcess) {
  if (c.exitCode !== null || !c.pid) return;
  if (isWin) spawn("taskkill", ["/pid", String(c.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  else { try { process.kill(-c.pid, "SIGKILL"); } catch { c.kill("SIGKILL"); } }
}
export const childPids = () => [...children].flatMap((c) => (c.pid && c.exitCode === null ? [c.pid] : []));
/** For closing LocAI. Windows ends a program's own children with it, taskkill too, so this waits until taskkill is done. */
export function killAll() {
  const pids = childPids();
  if (isWin && pids.length) spawnSync("taskkill", [...pids.flatMap((p) => ["/pid", String(p)]), "/T", "/F"], { windowsHide: true, stdio: "ignore", timeout: 4000 });
  else [...children].forEach(killTree);
}

/** Runs a program, sending each output line to onLine. Rejects with the last lines when it fails. */
export function runLines(file: string, args: string[], o: { cwd?: string; env?: NodeJS.ProcessEnv; onLine?: (l: string) => void; jobId?: string; signal?: AbortSignal; noInput?: boolean }) {
  return new Promise<void>((ok, bad) => {
    const c = track(spawn(file, args, { cwd: o.cwd, env: { ...process.env, ...o.env }, windowsHide: true, detached: !isWin, stdio: ["pipe", "pipe", "pipe"] }));
    if (o.jobId) childOf.set(o.jobId, c);
    const tail: string[] = [];
    const feed = (s: NodeJS.ReadableStream) => {
      let rest = "";
      s.setEncoding("utf8" as any);
      s.on("data", (d: string) => {
        const lines = (rest + d).split(/\r?\n|\r/);
        rest = lines.pop()!;
        for (const l of lines) if (l.trim()) { tail.push(l); if (tail.length > 12) tail.shift(); o.onLine?.(l); }
      });
      s.on("end", () => { if (rest.trim()) { tail.push(rest); o.onLine?.(rest); } });
    };
    feed(c.stdout!); feed(c.stderr!);
    c.stdin!.on("error", () => {});
    if (o.noInput) c.stdin!.end();
    const stop = () => killTree(c);
    o.signal?.addEventListener("abort", stop, { once: true });
    c.once("error", (e) => bad(new AppError(`${file} couldn't start. ${e.message}`)));
    c.once("close", (code) => {
      if (o.jobId) childOf.delete(o.jobId);
      o.signal?.removeEventListener("abort", stop);
      code === 0 ? ok() : bad(new AppError(tail.slice(-4).join("\n") || `The program stopped with code ${code}.`));
    });
  });
}
