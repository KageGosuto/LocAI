// Runs the real Blender, which ships beside LocAI as a program of its own. LocAI starts it, tells it what to do over a
// connection on this computer, and keeps the projects. The part that runs inside Blender is blender/bridge.py.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { drawPattern, PATTERN_SIZE } from "../scene/pattern.ts";
import { patterns, type PatternKind } from "../scene/doc.ts";
import { AppError, announce, db, dir, errText, isWin, kvGet, kvSet, notFound, sleep, system } from "./core.ts";
import { sendToTrash } from "./files.ts";
import { killTree, track } from "./jobs.ts";
import { Program } from "./programs.ts";
import { toPng } from "./scenes.ts";
import version from "../blender/version.json";

const here = path.dirname(fileURLToPath(import.meta.url)), own = version[system];
/** The program, or for tests a Python that has Blender built in. */
const placed = () => [process.env.LOCAI_BLENDER, (process as any).resourcesPath && path.join((process as any).resourcesPath, "blender", own.exe), path.resolve(here, "../vendor/blender", system, own.exe)].find((f) => f && fs.existsSync(f));
export const blenderReady = () => !!placed();
export { version };
const home = (...p: string[]) => dir("blender", ...p);
const blind = () => !!process.env.LOCAI_BLENDER_HEADLESS || (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY);

// ---- Projects
export interface Project { name: string; at: number; size: number; picture: boolean }
const plain = (n: unknown) => String(n ?? "").replace(/\.blend$/i, "").replace(/[<>:"/\\|?*%\x00-\x1f]/g, " ").replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "").slice(0, 60) || "Project";
const fileOf = (name: string, end = "blend") => path.join(home("projects"), `${name}.${end}`);
export const listProjects = (): Project[] => fs.readdirSync(home("projects")).filter((f) => f.endsWith(".blend")).map((f) => { const s = fs.statSync(path.join(home("projects"), f)), name = f.slice(0, -6); return { name, at: s.mtimeMs, size: s.size, picture: fs.existsSync(fileOf(name, "jpg")) }; }).sort((a, b) => b.at - a.at);
export const findProject = (name: unknown) => { const n = plain(name).toLowerCase(); return listProjects().find((p) => p.name.toLowerCase() === n); };
const known = (name: string) => { const p = findProject(name); if (!p) throw notFound("That project"); return p; };
const freeName = (want: unknown) => { const base = plain(want), used = new Set(listProjects().map((p) => p.name.toLowerCase())); let n = base, i = 2; while (used.has(n.toLowerCase())) n = `${base} ${i++}`; return n; };
export const pictureOf = (name: string) => fileOf(known(name).name, "jpg");
export const projectFile = (name: string) => fileOf(known(name).name);
/** The project that a chat works on. */
export const projectOf = (chat: string): string | null => { const n = kvGet<Record<string, string>>("blenderChats", {})[chat]; return n && findProject(n) ? n : null; };
export const tie = (chat: string, name: string | null) => { const all = kvGet<Record<string, string>>("blenderChats", {}); if (name) all[chat] = name; else delete all[chat]; for (const c of Object.keys(all)) if (!db.prepare("SELECT 1 FROM chats WHERE id=?").get(c)) delete all[c]; kvSet("blenderChats", all); };
const renameTies = (from: string, to: string) => { const all = kvGet<Record<string, string>>("blenderChats", {}); for (const [c, n] of Object.entries(all)) if (n === from) all[c] = to; kvSet("blenderChats", all); };

/** Gray pictures of LocAI's own patterns. Blender mixes the color in. */
export function patternPicture(kind: PatternKind) {
  const f = path.join(home("patterns"), `${kind}.png`);
  if (!fs.existsSync(f)) fs.writeFileSync(f, toPng(drawPattern(kind, "#ffffff", kind === "checks" ? "#5a5a5a" : "#8a8a8a"), PATTERN_SIZE, PATTERN_SIZE));
  return f;
}
export { patterns };

// ---- One running Blender
/** Blender's window needs a graphics driver that some computers lack. Then it works without one, and only the live picture and taking over are missing. */
class NoWindow extends AppError {}
let windowless = false;
/** What Windows' bare picture driver makes Blender print. Then Blender shows a message box and waits, so LocAI would wait with it. */
const noDriver = /missing WGL_ARB_extensions_string/;
interface Told { ok(v: any): void; no(e: Error): void; note?: (s: string) => void }
class Session {
  readonly child: ChildProcess;
  readonly tail: string[] = [];
  private line: net.Socket | null = null;
  private told = new Map<number, Told>();
  private count = 0;
  readonly gone: Promise<number | null>;
  private constructor(child: ChildProcess) {
    this.child = child;
    for (const s of [child.stdout!, child.stderr!]) s.on("data", (d) => { this.tail.push(...String(d).split(/\r?\n/).filter((l) => l.trim())); this.tail.splice(0, this.tail.length - 60); });
    this.gone = new Promise((ok) => { child.once("exit", (code) => { for (const t of this.told.values()) t.no(new AppError("Blender was closed.")); this.told.clear(); this.line?.destroy(); ok(code); }); child.once("error", () => ok(-1)); });
  }
  static async start(hidden: boolean): Promise<Session> {
    const exe = placed(); if (!exe) throw new AppError("Blender isn't part of this copy of LocAI.");
    const key = randomBytes(24).toString("hex"), script = path.join(home(), "bridge.py"), door = net.createServer();
    fs.writeFileSync(script, fs.readFileSync(path.join(here, "blender", "bridge.py")));
    await new Promise<void>((ok, no) => { door.once("error", no); door.listen(0, "127.0.0.1", ok); });
    // Blender gets a settings folder of its own, so one that the person installed keeps its settings, and no keys from LocAI's surroundings.
    const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/TOKEN|SECRET|PASSWORD|API_?KEY|CREDENTIAL|^(BLENDER|PYTHON|LOCAI)/i.test(k)));
    Object.assign(env, { BLENDER_USER_RESOURCES: home("settings"), LOCAI_PORT: String((door.address() as net.AddressInfo).port), LOCAI_KEY: key });
    const python = /^python/i.test(path.basename(exe)), quiet = hidden || blind() || windowless;
    // Scripts inside opened files never start by themselves, and Blender doesn't go online.
    const args = python ? [script] : [...(quiet ? ["--background"] : ["--no-window-focus", "--window-geometry", "60", "60", "1600", "900"]), "--disable-autoexec", "--offline-mode", "--python-exit-code", "3", "--python", script];
    // Windows applies "hidden" to the program's first window too, so it is only used when there is no window to show.
    const me = new Session(track(spawn(exe, args, { env, cwd: home(), detached: !isWin, windowsHide: quiet, stdio: ["ignore", "pipe", "pipe"] })));
    let watch: NodeJS.Timeout | undefined;
    try {
      await new Promise<void>((ok, no) => {
        // Blender may still find another way to draw, so it gets a moment.
        let seen = 0;
        if (!quiet) watch = setInterval(() => { if (me.tail.some((l) => noDriver.test(l)) && ++seen > 5) no(new NoWindow("Blender needs a graphics driver with OpenGL 4.3 or Vulkan for its window.")); }, 1000);
        const late = setTimeout(() => no(new (quiet ? AppError : NoWindow)("Blender didn't get ready within two minutes.")), 120000);
        me.child.once("error", (e) => no(new AppError(`Blender couldn't start. ${e.message}`)));
        void me.gone.then(() => { clearTimeout(late); no(new (quiet ? AppError : NoWindow)(`Blender closed while it was starting. ${quiet ? "" : "It needs a graphics driver with OpenGL 4.3 or Vulkan. "}${me.tail.filter((l) => /error|fail/i.test(l)).slice(-2).join(" ")}`.trim())); });
        door.on("connection", (line) => {
          let rest = "", up = false;
          line.setEncoding("utf8"); line.on("error", () => {});
          line.on("data", (d: string) => {
            rest += d; let i: number;
            while ((i = rest.indexOf("\n")) >= 0) {
              const text = rest.slice(0, i); rest = rest.slice(i + 1);
              let m: any; try { m = JSON.parse(text); } catch { return void line.destroy(); }
              // The first line has to carry the key, so no other program can pass for Blender.
              if (!up) { if (me.line || m.key !== key) return void line.destroy(); up = true; me.line = line; clearTimeout(late); ok(); continue; }
              const t = me.told.get(m.id); if (!t) continue;
              if (m.note) { t.note?.(m.note); continue; }
              me.told.delete(m.id); m.ok ? t.ok(m.result) : t.no(new AppError(m.error));
            }
          });
        });
      });
    } catch (e) { killTree(me.child); throw e; } finally { clearInterval(watch); door.close(); }
    return me;
  }
  ask<T = any>(what: string, args: unknown = {}, o: { label?: string; signal?: AbortSignal; ms?: number; note?: (s: string) => void } = {}): Promise<T> {
    if (!this.line || this.child.exitCode !== null) return Promise.reject(new AppError("Blender was closed."));
    const id = ++this.count, line = this.line;
    return new Promise<T>((ok, no) => {
      const done = () => { clearTimeout(late); o.signal?.removeEventListener("abort", stop); }, end = (e: any) => { this.told.delete(id); done(); no(e); };
      const late = setTimeout(() => end(new AppError("Blender didn't answer in time. It may be busy with something large.")), o.ms ?? 120000), stop = () => end(o.signal!.reason);
      if (o.signal?.aborted) return stop();
      o.signal?.addEventListener("abort", stop, { once: true });
      this.told.set(id, { ok: (v) => { done(); ok(v ?? ({} as T)); }, no: (e) => { done(); no(e); }, note: o.note });
      line.write(`${JSON.stringify({ id, do: what, args, label: o.label })}\n`);
    });
  }
  async quit() { this.line?.end(); await Promise.race([this.gone, sleep(2500)]); if (this.child.exitCode === null) { killTree(this.child); await Promise.race([this.gone, sleep(2000)]); } }
}

// ---- The one that the person sees
let now: Session | null = null, project = "", turn: Promise<unknown> = Promise.resolve(), timer: NodeJS.Timeout | undefined, idle: NodeJS.Timeout | undefined;
/** Steps that a model did since the person last had Blender. Only these may be undone by a model. */
let mine = 0;
/** When the project's file last changed before the person got Blender. */
let before = 0;
const changedAt = () => fs.statSync(fileOf(project), { throwIfNoEntry: false })?.mtimeMs ?? 0;
/** One thing at a time, in the order it was asked for. */
const queue = <T,>(f: () => Promise<T>): Promise<T> => { const p = turn.catch(() => {}).then(f); turn = p; return p; };

export const program = new Program("blender", "Blender", {
  embeds: true,
  show: (on, inside) => queue(async () => {
    if (!now) return;
    if (on) { await now.ask("save", { path: fileOf(project) }).catch(() => {}); before = changedAt(); }
    // Somebody who only looked leaves the file and the model's steps as they were.
    else if (changedAt() !== before || (await now.ask<{ changed: boolean; file: string }>("where").then((w) => w.changed || path.basename(w.file).toLowerCase() !== path.basename(fileOf(project)).toLowerCase(), () => true))) { await settle(); mine = 0; }
    await now.ask("stage", { front: on, inside }).catch(() => {}); watchPerson(); if (!on) await snap();
  }),
  watch: (on) => { watchPerson(); if (on) void queue(snap).catch(() => {}); },
});
export const openProject = () => (now ? project : null);
const setProject = (n: string) => { project = n; program.update({ project: n }); };

/** Makes a new picture of Blender's window. */
async function snap() {
  if (!now) return;
  const file = path.join(home(), "window.jpg");
  const r = await now.ask<{ path?: string }>("screen", { path: file, width: 1600 }, { ms: 20000 }).catch(() => ({ path: undefined }));
  if (!r.path) return;
  const b = fs.readFileSync(file); program.pictured(b);
  if (project) fs.writeFileSync(fileOf(project, "jpg"), b);
}
let looking: NodeJS.Timeout | undefined;
/** While the person works in Blender's own window, somebody watching on a phone gets a picture now and then. */
function watchPerson() { clearInterval(looking); looking = undefined; if (now && program.watched && program.state.by === "you") looking = setInterval(() => void queue(snap).catch(() => {}), 2000); }

/** Keeps what is there. A file of the person's own that they opened in Blender goes on as a copy, so LocAI never writes over it. */
async function settle(): Promise<void> {
  clearTimeout(timer); timer = undefined;
  if (!now || !project) return;
  const { file } = await now.ask<{ file: string }>("where"), same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  if (file && !same(file, fileOf(project))) setProject(freeName(path.basename(file)));
  await now.ask("save", { path: fileOf(project) }, { ms: 300000 });
  announce("blenderProjects");
}
const saveSoon = () => { clearTimeout(timer); timer = setTimeout(() => void queue(settle).catch(() => {}), 1500); };
/** An unused Blender takes a lot of memory, so it closes after half an hour. The project is kept. */
const stayAwake = () => { clearTimeout(idle); idle = setTimeout(() => { if (program.state.by === "you" || program.state.run || program.watched) stayAwake(); else void closeBlender(); }, 30 * 60000); idle.unref(); };

async function wake() {
  if (now) return;
  program.update({ starting: true, problem: "", by: "model", doing: "Opening Blender" });
  try {
    const s = await Session.start(false).catch((e) => { if (!(e instanceof NoWindow)) throw e; windowless = true; console.warn(`Blender works without its window. ${e.message}`); return Session.start(false); }); now = s;
    void s.gone.then((code) => { if (now !== s) return; now = null; project = ""; mine = 0; clearTimeout(timer); clearTimeout(idle); clearInterval(looking); program.ended(!code || closing ? "" : "Blender stopped unexpectedly. Your project is kept as it was after the last step."); announce("blenderProjects"); });
    const h = await s.ask<{ window?: number }>("stage", { front: false }).catch(() => ({ window: undefined }));
    program.update({ running: true, starting: false, doing: "", window: !windowless, ...(h.window ? { handle: String(h.window) } : {}) });
    stayAwake();
  } catch (e) { now = null; program.ended(errText(e)); throw e; }
}
let closing = false;
/** Opens a project, or starts one. The project that was open is saved first. */
export const useProject = (name: string, fresh = false) => queue(async () => {
  const want = fresh ? freeName(name) : known(name).name;
  if (now && project === want) return want;
  await wake(); await settle();
  // Until the new one is open nothing may be saved under either name.
  project = "";
  try {
    if (fresh) { await now!.ask("new"); await now!.ask("save", { path: fileOf(want) }); } else await now!.ask("open", { path: fileOf(want) }, { ms: 300000 });
  } catch (e) { program.update({ project: "" }); throw e; }
  setProject(want); mine = 0; await now!.ask("see").catch(() => {}); if (program.watched || fresh || !fs.existsSync(fileOf(want, "jpg"))) await snap(); announce("blenderProjects"); return want;
});
/** Takes a file from elsewhere in as a project. The file itself stays as it is. */
export function takeIn(file: string, name = path.basename(file)) {
  const b = fs.readFileSync(file).subarray(0, 12);
  // Blender files start with their name, or with the mark of one of the two ways they are packed.
  if (!(b.subarray(0, 7).toString() === "BLENDER" || b.readUInt32LE(0) === 0xfd2fb528 || b.readUInt16BE(0) === 0x1f8b)) throw new AppError("That isn't a Blender file.");
  const n = freeName(name); fs.copyFileSync(file, fileOf(n)); announce("blenderProjects"); return n;
}
export const renameProject = (name: string, to: string) => queue(async () => {
  const was = known(name).name; if (!String(to ?? "").trim()) throw new AppError("Give the project a name."); if (plain(to) === was) return { name: was };
  const n = plain(to).toLowerCase() === was.toLowerCase() ? plain(to) : freeName(to), open = now && project === was;
  if (open) await settle();
  fs.renameSync(fileOf(was), fileOf(n)); if (fs.existsSync(fileOf(was, "jpg"))) fs.renameSync(fileOf(was, "jpg"), fileOf(n, "jpg"));
  if (open) { setProject(n); await now!.ask("save", { path: fileOf(n) }); }
  renameTies(was, n); announce("blenderProjects"); return { name: n };
});
export const copyProject = (name: string) => queue(async () => { const p = known(name).name; if (project === p) await settle(); const n = freeName(`${p} copy`); fs.copyFileSync(fileOf(p), fileOf(n)); if (fs.existsSync(fileOf(p, "jpg"))) fs.copyFileSync(fileOf(p, "jpg"), fileOf(n, "jpg")); announce("blenderProjects"); return { name: n }; });
export async function deleteProject(name: string) { const p = known(name).name; if (now && project === p) { project = ""; clearTimeout(timer); await closeBlender(); } await sendToTrash(fileOf(p, "blend")); fs.rmSync(fileOf(p, "jpg"), { force: true }); announce("blenderProjects"); }

/** One step in the open project. After it the project is saved and the picture is new. */
export const step = <T = any>(what: string, args: unknown, label: string, o: { signal?: AbortSignal; ms?: number; show?: string[]; quiet?: boolean } = {}): Promise<T> => queue(async () => {
  if (!now || !project) throw new AppError("No project is open in Blender.");
  o.signal?.throwIfAborted(); stayAwake();
  const r = await now.ask<T>(what, args, { label, signal: o.signal, ms: o.ms });
  if (!o.quiet) { mine++; saveSoon(); await now.ask("see", { names: o.show }).catch(() => {}); await snap(); }
  return r;
});
export const undoStep = (signal?: AbortSignal) => queue(async () => {
  if (!now || !project) throw new AppError("No project is open in Blender.");
  if (mine < 1) throw new AppError("The last step wasn't yours. Leave undoing it to the user.");
  const r = await now.ask("undo", {}, { signal }); mine--; saveSoon(); await snap(); return r;
});
/** Writes the open project, or a copy in another format. */
export const writeTo = (file: string, signal?: AbortSignal) => queue(async () => { if (!now || !project) throw new AppError("No project is open in Blender."); await settle(); if (/\.blend$/i.test(file)) fs.copyFileSync(fileOf(project), file); else await now.ask("send", { path: file }, { signal, ms: 600000 }); });

export const asGlb = async () => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "locai-glb-")), "model.glb"); try { await writeTo(f); return fs.readFileSync(f); } finally { fs.rmSync(path.dirname(f), { recursive: true, force: true }); } };
/** Starts a project from a file that the person dropped in. */
export async function bringFile(name: string, data: Buffer) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "locai-bring-")), ext = path.extname(name).toLowerCase(), file = path.join(folder, `model${ext}`), title = path.basename(name, path.extname(name));
  if (![".blend", ".glb", ".fbx", ".obj", ".stl", ".ply"].includes(ext)) throw new AppError("Choose a .blend, .glb, .fbx, .obj, .stl or .ply file.");
  try {
    fs.writeFileSync(file, data);
    // Only what this made is tidied away after a mistake. The project that was open may still be the open one.
    const taken = ext === ".blend" ? takeIn(file, title) : ""; let made = taken;
    try { const n = await useProject(taken || title, !taken); made = n; if (!taken) await step("bring", { path: file }, `Bring in ${title}`, { ms: 600000 }); mine = 0; return n; } catch (e) { if (made) await deleteProject(made).catch(() => {}); throw e; }
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
}

export interface RenderJob { video?: boolean; quality?: "quick" | "best"; width?: number; height?: number; second?: number }
/** Makes a finished picture or film in a second Blender out of sight, so that the first one stays usable and stopping is safe. */
export async function render(name: string, j: RenderJob, signal: AbortSignal, note: (s: string) => void = () => {}): Promise<{ data: Buffer; mime: string }> {
  const p = known(name).name, folder = fs.mkdtempSync(path.join(os.tmpdir(), "locai-render-")), copy = path.join(folder, "scene.blend"), out = path.join(folder, j.video ? "film.mp4" : "picture.png");
  try {
    await queue(async () => { if (project === p) await settle(); fs.copyFileSync(fileOf(p), copy); });
    const go = async (quality: string) => {
      const s = await Session.start(true), stop = () => killTree(s.child); signal.addEventListener("abort", stop, { once: true });
      try { signal.throwIfAborted(); await s.ask("open", { path: copy }, { signal }); await s.ask("render", { ...j, quality, path: out }, { signal, note, ms: j.video ? 6 * 3600000 : 1800000 }); } finally { signal.removeEventListener("abort", stop); await s.quit(); }
    };
    note(j.video ? "Making the film" : "Making the picture");
    // The quick way needs a graphics card that Blender knows. The other way works everywhere.
    try { await go(j.quality === "best" ? "best" : "quick"); } catch (e) { if (signal.aborted || j.quality === "best") throw e; await go("best"); }
    return { data: fs.readFileSync(out), mime: j.video ? "video/mp4" : "image/png" };
  } finally { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}

export async function closeBlender() {
  const s = now; if (!s) return;
  closing = true;
  try { await Promise.race([queue(settle).catch(() => {}), sleep(8000)]); await s.quit(); } finally { closing = false; }
}
export const blenderState = () => ({ state: program.seen(), open: openProject() || "", pictures: !blind() && !windowless, ready: blenderReady(), version: version.version, source: version.source, projects: listProjects() });
