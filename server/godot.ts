// Godot, the game engine that ships with LocAI. This file finds it, keeps the projects, runs the editor and talks to the
// small add-on inside it (godot/bridge), and turns projects into games that play sealed off or stand on their own.
//
// What keeps this safe: Godot's editor is an ordinary program that can reach the whole computer. A script only runs in it when
// it is marked as a tool or extends one of a few engine classes, so scripts that do are refused (see checkScript). Everything
// else that a model makes runs only in the sealed player, as a web page without internet, files or LocAI's own addresses.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import type { ServerResponse } from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import godot from "../godot/version.json" with { type: "json" };
import { AppError, announce, dir, errText, isWin, kvGet, kvSet, newId, notFound, safeJoin, sleep, system } from "./core.ts";
import { sendToTrash } from "./files.ts";
import { addLog, childOf, createJob, killTree, patchJob, runLines, track } from "./jobs.ts";
import { Program } from "./programs.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const editor = godot.editor[system];
/** Where Godot is: beside LocAI's own program when installed, or in vendor/ after "node scripts/godot.mjs". */
const placed = () => [process.env.LOCAI_GODOT, (process as any).resourcesPath && path.join((process as any).resourcesPath, "godot"), path.resolve(here, "../vendor/godot", system)].find((d) => d && fs.existsSync(path.join(d, editor.file)));
export const godotReady = () => !!placed();
const found = () => { const d = placed(); if (!d) throw new AppError("Godot is missing from this copy of LocAI. Install LocAI again to get it back."); return d; };
const parts = (name: string) => path.join(here, "godot", name);

/** Godot keeps its settings here, apart from a Godot that the person installed themselves. */
const home = (...p: string[]) => dir("godot", "home", ...p);
const own = () => (isWin ? { APPDATA: home("roaming"), LOCALAPPDATA: home("local") } : system === "mac" ? { HOME: home("mac") } : { XDG_DATA_HOME: home("data"), XDG_CONFIG_HOME: home("config"), XDG_CACHE_HOME: home("cache") });
const templates = () => (isWin ? home("roaming", "Godot", "export_templates", godot.folder) : system === "mac" ? home("mac", "Library", "Application Support", "Godot", "export_templates", godot.folder) : home("data", "godot", "export_templates", godot.folder));

// ---- Projects
export interface Game { id: string; name: string; folder: string; /** A project of the person's own that lives somewhere else. */ outside: boolean; at: number }
const base = () => dir("games");
const outsiders = () => kvGet<{ id: string; folder: string }[]>("godotProjects", []);
const titleOf = (folder: string) => { try { return JSON.parse(fs.readFileSync(path.join(folder, "project.godot"), "utf8").match(/^config\/name=(".*")$/m)?.[1] || '""'); } catch { return ""; } };
export function games(): Game[] {
  const list = [...fs.readdirSync(base()).map((id) => ({ id, folder: path.join(base(), id), outside: false })), ...outsiders().map((o) => ({ ...o, outside: true }))];
  return list.flatMap((g) => { const st = fs.statSync(path.join(g.folder, "project.godot"), { throwIfNoEntry: false }); return st ? [{ ...g, name: titleOf(g.folder) || path.basename(g.folder), at: Math.max(st.mtimeMs, fs.statSync(g.folder).mtimeMs) }] : []; }).sort((a, b) => b.at - a.at);
}
export const getGame = (id: string) => { const g = games().find((x) => x.id === id); if (!g) throw notFound("That game"); return g; };
export const findGame = (name: string) => { const n = name.trim().toLowerCase(); return games().find((g) => g.id === n || g.name.toLowerCase() === n); };

export const starters = [
  { id: "2d", name: "Empty, flat", about: "Nothing but a scene for a 2D game." },
  { id: "3d", name: "Empty, with depth", about: "A floor, light and a camera for a 3D game." },
  { id: "lanterns", name: "Pip and the Lanterns", about: "A small finished 2D game. Pip hops along ledges and lights five lanterns." },
  { id: "buoys", name: "Tide Garden", about: "A small finished 3D game. A round buoy rolls between floating gardens and rings four bells." },
];
function copy(from: string, to: string) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) e.isDirectory() ? copy(path.join(from, e.name), path.join(to, e.name)) : fs.writeFileSync(path.join(to, e.name), fs.readFileSync(path.join(from, e.name)));
}
const cleanName = (n: unknown) => String(n ?? "").replace(/[\x00-\x1f"\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
export function createGame(b: { name?: unknown; starter?: unknown }): Game {
  const name = cleanName(b.name);
  if (!name) throw new AppError("Give the game a name.");
  const starter = starters.find((s) => s.id === (b.starter || "2d"));
  if (!starter) throw new AppError(`Choose how to start: ${starters.map((s) => s.id).join(", ")}.`);
  if (findGame(name)) throw new AppError(`There is already a game called "${name}".`);
  const id = `${name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "game"}-${newId().slice(0, 6)}`, folder = path.join(base(), id);
  copy(parts(`starters/${starter.id}`), folder);
  const file = path.join(folder, "project.godot");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/^config\/name=.*$/m, () => `config/name=${JSON.stringify(name)}`));
  announce("godot");
  return getGame(id);
}
export function addFolder(folder: string): Game {
  if (!path.isAbsolute(folder) || !fs.existsSync(path.join(folder, "project.godot"))) throw new AppError("That folder has no Godot project in it. Choose the folder that holds project.godot.");
  const real = fs.realpathSync.native(folder), old = games().find((g) => fs.realpathSync.native(g.folder) === real);
  if (old) return old;
  const id = newId();
  kvSet("godotProjects", [...outsiders(), { id, folder: real }]);
  announce("godot");
  return getGame(id);
}
/** A game made in LocAI goes to the recycle bin. A project from elsewhere only leaves the list. */
export async function removeGame(id: string) {
  const g = getGame(id);
  if (now?.game.id === id) await closeGodot();
  if (g.outside) kvSet("godotProjects", outsiders().filter((o) => o.id !== id)); else await sendToTrash(g.folder);
  announce("godot");
}

// ---- Files in a project
/** Turns "player.gd" or "res://player.gd" into both of its forms, and keeps it inside the project and away from its machinery. */
export function gamePath(g: Game, input: unknown) {
  const rel = String(input ?? "").trim().replace(/^res:\/\//, "").replace(/\\/g, "/").replace(/^\.?\/+/, "");
  if (!rel) throw new AppError("Give the path of a file in the game, such as res://player.gd.");
  if (/[\x00-\x1f:*?"<>|]/.test(rel) || rel.split("/").some((s) => !s || s.startsWith(".") || /[. ]$/.test(s))) throw new AppError(`"${rel}" can't be used as a path in a game.`);
  if (/^addons(\/|$)/i.test(rel) || /^(project\.godot|export_presets\.cfg|override\.cfg)$/i.test(rel)) throw new AppError(`${rel} belongs to Godot and can't be changed here. Use game_setup for the game's settings.`);
  const file = safeJoin(g.folder, rel), root = fs.realpathSync.native(g.folder);
  // A link inside a project could lead anywhere.
  let up = file;
  while (!fs.existsSync(up)) up = path.dirname(up);
  const real = fs.realpathSync.native(up);
  if (real !== root && !real.startsWith(root + path.sep)) throw new AppError("That path is outside the game.");
  return { res: `res://${rel}`, file };
}
const words = new Set([".gd", ".gdshader", ".gdshaderinc", ".json", ".txt", ".csv", ".md"]);
export const imports = new Set([".glb", ".obj", ".png", ".jpg", ".jpeg", ".webp", ".svg", ".wav", ".ogg", ".mp3", ".ttf", ".otf"]);
/** Refuses the few kinds of script that would run inside the editor, where nothing holds them back. */
export function checkScript(text: string) {
  const bad = text.match(/@\s*tool\b|\bResourceFormat(?:Loader|Saver)\b|\bEditor[A-Z]\w*|\bGDExtension\w*/)?.[0];
  if (bad) throw new AppError(`"${bad.trim()}" isn't allowed, because such a script runs inside the Godot editor and not only in the game. Write it without that.`);
}
export function writeText(g: Game, input: unknown, text: string) {
  const p = gamePath(g, input), ext = path.extname(p.file).toLowerCase();
  if (!words.has(ext)) throw new AppError(ext === ".tscn" ? "Scenes are made with game_scene and game_add, not as text." : `Only these files can be written as text: ${[...words].join(", ")}.`);
  if (text.length > 1e6) throw new AppError("That file is too long.");
  if (ext === ".gd") checkScript(text);
  fs.mkdirSync(path.dirname(p.file), { recursive: true });
  fs.writeFileSync(p.file, text);
  return p;
}
/** Puts a model, picture, sound or font into a game. The 3D and Blender pages use this too. */
export async function addToGame(id: string, name: string, data: Buffer) {
  const g = getGame(id), p = gamePath(g, name), ext = path.extname(p.file).toLowerCase();
  if (!imports.has(ext)) throw new AppError(`Games take these files: ${[...imports].join(", ")}.`);
  if (data.length > 500e6) throw new AppError("That file is larger than 500 MB.");
  fs.mkdirSync(path.dirname(p.file), { recursive: true });
  fs.writeFileSync(p.file, data);
  announce("godot");
  if (now?.game.id === id && now.up) { const r = await ask<{ found: string[]; errors: { text: string }[] }>({ do: "scan", paths: [p.res] }); if (!r.found.length) throw new AppError(`Godot couldn't read ${p.res}. ${r.errors[0]?.text || ""}`.trim()); }
  return { path: p.res };
}

// ---- The editor
interface Now { game: Game; child: ChildProcess; line: net.Socket | null; up: boolean; tail: string[]; asked: Map<number, { ok(v: any): void; no(e: Error): void }>; closing: boolean; /** The person reloaded the project inside Godot. */ again: boolean }
let now: Now | null = null, starting: Promise<void> | null = null, count = 0;
export const program = new Program("godot", "Godot", {
  embeds: true,
  show: async (on, inside) => { await ask({ do: "show", on, inside }).catch(() => {}); },
  watch: (on) => { if (now?.up) void ask({ do: "watch", on }).catch(() => {}); },
});
/** Takes Godot's window out of the taskbar, where the desktop app can do that. */
let tuck: ((handle: string) => void) | undefined;
export const setTuck = (f?: (handle: string) => void) => { tuck = f; };
/** How often somebody pressed Godot's own play button. The page answers with its Play tab. */
let plays = 0;
export const openGame = () => (now?.up ? now.game : null);

/** Adds LocAI's part to a project and turns it on. It stays idle when somebody opens the project without LocAI. */
export function prepare(folder: string) {
  const to = path.join(folder, "addons", "locai");
  copy(parts("bridge"), to);
  // Without this file Godot makes help pages for the game's scripts as it opens, on two threads that wait for each other. In a
  // small game the first can finish before Godot has noted it down, and then all of Godot ends without a word (code 0xC000001D,
  // https://github.com/godotengine/godot/issues/123273). An empty list of pages takes the other way, which has one thread.
  const pages = path.join(folder, ".godot", "editor", "editor_script_doc_cache.res");
  if (!fs.existsSync(pages)) { fs.mkdirSync(path.dirname(pages), { recursive: true }); fs.writeFileSync(pages, fs.readFileSync(parts("no-docs.res"))); }
  const file = path.join(folder, "project.godot"), text = fs.readFileSync(file, "utf8"), line = "res://addons/locai/plugin.cfg";
  if (text.includes(line)) return;
  const has = /^enabled=PackedStringArray\((.*)\)$/m.exec(text);
  fs.writeFileSync(file, has ? text.replace(has[0], () => `enabled=PackedStringArray(${[has[1], `"${line}"`].filter(Boolean).join(", ")})`) : /^\[editor_plugins\]/m.test(text) ? text.replace(/^\[editor_plugins\]/m, `[editor_plugins]\n\nenabled=PackedStringArray("${line}")`) : `${text.trimEnd()}\n\n[editor_plugins]\n\nenabled=PackedStringArray("${line}")\n`);
}
const blind = () => !!process.env.LOCAI_GODOT_HEADLESS || (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY);

/** Opens a project in the editor, which starts out of sight. */
export async function startGodot(id: string) {
  const g = getGame(id);
  if (starting) await starting.catch(() => {});
  if (now?.up && now.game.id === id) return;
  if (now) await closeGodot();
  starting = launch(g);
  try { await starting; } finally { starting = null; }
}
async function launch(g: Game) {
  const exe = path.join(found(), editor.file), key = randomBytes(24).toString("hex");
  prepare(g.folder);
  program.update({ starting: true, project: g.name, problem: "", by: "model", doing: "Opening Godot" });
  const door = net.createServer();
  await new Promise<void>((ok, no) => { door.once("error", no); door.listen(0, "127.0.0.1", ok); });
  const env = { ...process.env, ...own(), LOCAI_GODOT_KEY: key, LOCAI_GODOT_PORT: String((door.address() as net.AddressInfo).port) };
  const child = track(spawn(exe, ["--editor", "--path", g.folder, ...(blind() ? ["--headless"] : ["--single-window", "--windowed", "--resolution", "1500x900", "--position", "-24000,-24000"])], { env, detached: !isWin, stdio: ["ignore", "pipe", "pipe"] }));
  const me: Now = (now = { game: g, child, line: null, up: false, tail: [], asked: new Map(), closing: false, again: false });
  for (const s of [child.stdout!, child.stderr!]) s.on("data", (d) => { me.tail.push(...String(d).split(/\r?\n/).filter((l) => l.trim())); me.tail.splice(0, me.tail.length - 60); });
  try {
    await new Promise<void>((ok, no) => {
      const late = setTimeout(() => no(new AppError("Godot didn't get ready within two minutes.")), 120000);
      child.once("error", (e) => no(new AppError(`Godot couldn't start. ${e.message}`)));
      child.once("exit", (code, sign) => { clearTimeout(late); no(new AppError(`Godot closed while it was starting (${sign || `code ${code}`}). ${(me.tail.some((l) => /ERROR/.test(l)) ? me.tail.filter((l) => /ERROR/.test(l)) : me.tail).slice(-3).join(" ")}`.trim())); });
      door.on("connection", (line) => read(line, (kind, body) => {
        if (me.line && me.line !== line) return line.destroy();
        if (kind === 1) return me.line ? program.pictured(Buffer.from(body)) : line.destroy();
        const m = JSON.parse(body.toString());
        if (!me.line) {
          // The first message has to carry the key, so no other program can pass for Godot.
          if (m.key !== key) return line.destroy();
          me.line = line; me.up = true; clearTimeout(late);
          if (m.window) { program.update({ handle: String(m.window) }); tuck?.(String(m.window)); }
          return ok();
        }
        if (m.again) me.again = true;
        // Where Godot belongs on its page, it never comes up by itself.
        if (m.touched && !tuck) void program.take().catch(() => {});
        if (m.play) { plays++; announce("godot"); }
        const f = me.asked.get(m.id);
        if (f) { me.asked.delete(m.id); m.result?.error ? f.no(new AppError(m.result.error)) : f.ok(m.result); }
      }));
    });
  } catch (e) {
    killTree(child);
    if (now === me) now = null;
    program.ended(errText(e));
    throw e;
  } finally { door.close(); }
  child.once("exit", (code) => {
    const why = me.closing || code === 0 ? "" : `Godot stopped unexpectedly (code ${code}). Open the game again to go on.`;
    for (const f of me.asked.values()) f.no(new AppError(why || "Godot was closed."));
    if (now !== me) return;
    now = null;
    program.ended(why);
    if (me.again && !me.closing) void startGodot(me.game.id).catch(() => {});
  });
  program.update({ running: true, starting: false, doing: "" });
  if (program.watched) await ask({ do: "watch", on: true });
}
function read(line: net.Socket, f: (kind: number, body: Buffer) => void) {
  let rest: Buffer = Buffer.alloc(0);
  line.on("error", () => {});
  line.on("data", (d: Buffer) => {
    rest = rest.length ? Buffer.concat([rest, d]) : d;
    while (rest.length >= 5) {
      const n = rest.readUInt32LE(0);
      if (n < 1 || n > 64e6) return line.destroy();
      if (rest.length < 4 + n) break;
      const kind = rest[4], body = rest.subarray(5, 4 + n);
      rest = rest.subarray(4 + n);
      try { f(kind, body); } catch { return line.destroy(); }
    }
  });
}
/** Asks the add-on inside Godot to do something. */
export function ask<T = any>(what: Record<string, unknown>, signal?: AbortSignal, ms = 90000): Promise<T> {
  const me = now;
  if (!me?.up || !me.line) return Promise.reject(new AppError("No game is open in Godot."));
  const id = ++count, line = me.line;
  return new Promise<T>((ok, no) => {
    const end = (e: unknown) => { me.asked.delete(id); no(e); }, late = setTimeout(() => end(new AppError("Godot didn't answer in time. It may be busy.")), ms), stop = () => end(signal!.reason);
    const done = () => { clearTimeout(late); signal?.removeEventListener("abort", stop); };
    me.asked.set(id, { ok: (v) => { done(); ok(v); }, no: (e) => { done(); no(e); } });
    signal?.addEventListener("abort", stop, { once: true });
    const body = Buffer.from(JSON.stringify({ ...what, id })), head = Buffer.alloc(4);
    head.writeUInt32LE(body.length);
    line.write(Buffer.concat([head, body]));
  });
}
/** Saves everything and closes Godot. */
export async function closeGodot() {
  const me = now;
  if (!me) return;
  me.closing = true;
  const gone = new Promise<void>((ok) => { if (me.child.exitCode !== null) ok(); else me.child.once("exit", () => ok()); });
  if (me.up) await Promise.race([ask({ do: "quit" }).catch(() => {}), sleep(2500)]);
  await Promise.race([gone, sleep(3000)]);
  if (me.child.exitCode === null) { killTree(me.child); await Promise.race([gone, sleep(10000)]); }
}

// ---- Playing and exporting
const kinds = { play: { name: "LocAI Play", platform: "Web" }, web: { name: "LocAI Web", platform: "Web" }, windows: { name: "LocAI Windows", platform: "Windows Desktop" } } as const;
export type Target = "web" | "windows";
/** Adds LocAI's export settings to a project and leaves the person's own ones alone. */
function preset(folder: string, k: keyof typeof kinds) {
  const file = path.join(folder, "export_presets.cfg"), text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "", { name, platform } = kinds[k];
  if (text.includes(`name="${name}"`)) return;
  const n = Math.max(-1, ...[...text.matchAll(/^\[preset\.(\d+)\]/gm)].map((m) => Number(m[1]))) + 1;
  const options = platform === "Web" ? 'variant/extensions_support=false\nvariant/thread_support=false\nvram_texture_compression/for_desktop=true\nvram_texture_compression/for_mobile=false\nhtml/canvas_resize_policy=2\nhtml/focus_canvas_on_start=true\nprogressive_web_app/enabled=false' : 'binary_format/embed_pck=true\nbinary_format/architecture="x86_64"\ntexture_format/s3tc_bptc=true\napplication/modify_resources=false\ncodesign/enable=false';
  fs.writeFileSync(file, `${text ? `${text.trimEnd()}\n\n` : ""}[preset.${n}]\n\nname="${name}"\nplatform="${platform}"\nrunnable=false\nadvanced_options=false\nexport_filter="all_resources"\ninclude_filter="*.json, *.txt, *.csv"\nexclude_filter="addons/locai/*"\nexport_path=""\n\n[preset.${n}.options]\n\n${options}\n`);
}
/** One part of Godot's export templates. Those for the web come with LocAI. The one for Windows is large, so it is fetched the first time. */
async function template(name: keyof typeof godot.templates.parts, note?: (t: string) => void, signal?: AbortSignal) {
  const t = godot.templates.parts[name], to = path.join(templates(), name), here = path.join(found(), name);
  if (fs.statSync(to, { throwIfNoEntry: false })?.size === t.size) return;
  if (fs.existsSync(here)) return fs.copyFileSync(here, to);
  note?.(`Getting Godot's part for Windows games, ${Math.round(t.packed / 1e6)} MB. This happens once.`);
  const from = process.env.LOCAI_GODOT_PARTS || `${godot.from}/${godot.templates.file}`;
  const res = await fetch(from, { headers: { range: `bytes=${t.at}-${t.at + t.packed - 1}` }, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(900000)]) : AbortSignal.timeout(900000) }).catch((e) => { signal?.throwIfAborted(); throw new AppError(`Godot's part for Windows games couldn't be downloaded. Check the internet connection. (${errText(e?.cause || e)})`); });
  if (res.status !== 206) throw new AppError(`Godot's part for Windows games couldn't be downloaded (error ${res.status}).`);
  const b = inflateRawSync(Buffer.from(await res.arrayBuffer()));
  if (createHash("sha256").update(b).digest("hex") !== t.sha256) throw new AppError("Godot's part for Windows games was damaged on the way. Try again.");
  fs.writeFileSync(`${to}.part`, b);
  fs.renameSync(`${to}.part`, to);
}
let line: Promise<unknown> = Promise.resolve();
async function build(g: Game, k: keyof typeof kinds, file: string, o: { signal?: AbortSignal; note?: (t: string) => void; onLine?: (l: string) => void; jobId?: string }) {
  if (now?.up && now.game.id === g.id) await ask({ do: "save" }, o.signal);
  if (!/^run\/main_scene="/m.test(fs.readFileSync(path.join(g.folder, "project.godot"), "utf8"))) throw new AppError("The game doesn't say which scene comes first. Set the main scene with game_setup, or in Godot under Project, Project Settings.");
  await template(k === "play" ? "web_nothreads_debug.zip" : k === "web" ? "web_nothreads_release.zip" : "windows_release_x86_64.exe", o.note, o.signal);
  // One at a time, because Godot keeps what it prepares in the project's folder.
  const mine = line.then(async () => {
    preset(g.folder, k);
    const wrong: string[] = [];
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await runLines(path.join(found(), editor.file), ["--headless", "--path", g.folder, k === "play" ? "--export-debug" : "--export-release", kinds[k].name, file], { env: own(), signal: o.signal, jobId: o.jobId, noInput: true, onLine: (l) => { const t = l.replace(/\x1b\[[0-9;]*m/g, "").trim(); if (/^(SCRIPT )?ERROR/.test(t)) wrong.push(t); if (t) o.onLine?.(t); } }).catch((e) => { o.signal?.throwIfAborted(); throw new AppError(`Godot couldn't build the game. ${wrong.slice(-3).join("\n") || errText(e)}`); });
    if (!fs.existsSync(file)) throw new AppError(`Godot couldn't build the game. ${wrong.slice(-3).join("\n")}`.trim());
    return wrong;
  });
  line = mine.catch(() => {});
  return mine;
}

/** Games that can be played now, by the random part of their address. */
const playing = new Map<string, string>();
export async function playGame(id: string, o: { signal?: AbortSignal; note?: (t: string) => void } = {}) {
  const g = getGame(id), token = randomBytes(18).toString("base64url"), folder = path.join(dir("godot", "play"), token);
  try { await build(g, "play", path.join(folder, "index.html"), o); } catch (e) { fs.rmSync(folder, { recursive: true, force: true }); throw e; }
  playing.set(token, folder);
  while (playing.size > 3) { const [old, f] = playing.entries().next().value!; playing.delete(old); fs.rmSync(f, { recursive: true, force: true }); }
  return { url: `/play/${token}/index.html` };
}
const mimes: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".wasm": "application/wasm", ".pck": "application/octet-stream", ".png": "image/png" };
// Reports what the game prints to whoever shows it, and takes away the one way out that the rules for the page don't cover.
/** What Godot and the browser say about themselves in every game, which helps nobody. */
export const chatter = /^(Godot Engine v|OpenGL API|Build configuration:|IndexedDB not available|Failed to assign PWA callback|The AudioContext was not|WebGL: INVALID_ENUM|\[\.WebGL)/;
const helper = `<script>(()=>{const own=${chatter},say=(k,t)=>parent!==window&&!own.test(String(t).trim())&&parent.postMessage({locaiGame:k,text:String(t).slice(0,2000)},"*");
for(const k of["log","warn","error"]){const was=console[k].bind(console);console[k]=(...a)=>{was(...a);say(k,a.join(" "))}}
addEventListener("error",(e)=>e.message&&say("error",e.message));addEventListener("unhandledrejection",(e)=>say("error",e.reason&&e.reason.message||e.reason));
for(const n of["RTCPeerConnection","webkitRTCPeerConnection","WebTransport"])try{Object.defineProperty(window,n,{value:undefined})}catch{}})()</script>`;
/** Serves a game to a frame that is cut off from everything. The frame has no sign-in for LocAI, so the address itself is the secret. */
export function sendGame(res: ServerResponse, pathname: string, host: string) {
  const [, , token, name] = pathname.split("/"), folder = playing.get(token || ""), type = mimes[path.extname(name || "")];
  const file = folder && type && /^[\w.-]+$/.test(name) ? path.join(folder, name) : "";
  if (!file || !fs.existsSync(file)) { res.writeHead(404, { "content-type": "text/plain" }); return void res.end("This game isn't kept any more. Press Play again."); }
  const at = `http://${host}/play/${token}/`;
  const headers = { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "access-control-allow-origin": "*",
    "content-security-policy": `sandbox allow-scripts allow-pointer-lock; default-src 'none'; script-src ${at} 'unsafe-inline' 'wasm-unsafe-eval' blob:; connect-src ${at} data: blob:; style-src 'unsafe-inline'; img-src ${at} data: blob:; media-src data: blob:; worker-src ${at} blob:; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`,
    "permissions-policy": "camera=(), microphone=(), geolocation=(), display-capture=(), clipboard-read=()" };
  if (name === "index.html") { res.writeHead(200, headers); return void res.end(fs.readFileSync(file, "utf8").replace(/<head>/i, (m) => m + helper)); }
  res.writeHead(200, { ...headers, "content-length": fs.statSync(file).size });
  fs.createReadStream(file).pipe(res);
}

const notice = () => `This game was made with Godot Engine ${godot.version} (https://godotengine.org).\n\n${fs.readFileSync(path.join(found(), "LICENSE.txt"), "utf8").trim()}\n\nGodot contains parts by others. Their notices:\n\n${fs.readFileSync(path.join(found(), "COPYRIGHT.txt"), "utf8")}`;
/** Builds a game that runs without LocAI. It is a task, so it goes on when the page is left. */
export function exportGame(id: string, to: Target, signal?: AbortSignal) {
  const g = getGame(id);
  if (to !== "web" && to !== "windows") throw new AppError("Export for web or windows.");
  const job = createJob("godot", `${g.name} for ${to === "web" ? "the web" : "Windows"}`, { game: id, to }), plain = g.name.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "Game";
  const folder = path.join(dir("games-exported"), `${plain} (${to})`), fresh = `${folder}.new`, ctl = new AbortController();
  stops.set(job.id, ctl);
  const done = (async () => {
    try {
      fs.rmSync(fresh, { recursive: true, force: true });
      await build(g, to, path.join(fresh, to === "web" ? "index.html" : `${plain}.exe`), { jobId: job.id, signal: signal ? AbortSignal.any([signal, ctl.signal]) : ctl.signal, note: (phase) => patchJob(job.id, { state: { phase } }), onLine: (l) => addLog(job.id, l) });
      fs.writeFileSync(path.join(fresh, "GODOT-LICENSES.txt"), notice());
      fs.rmSync(folder, { recursive: true, force: true });
      fs.renameSync(fresh, folder);
      patchJob(job.id, { status: "done", state: { phase: "", folder } });
      return folder;
    } catch (e) {
      fs.rmSync(fresh, { recursive: true, force: true });
      patchJob(job.id, ctl.signal.aborted || signal?.aborted ? { status: "cancelled" } : { status: "failed", error: errText(e) });
      throw e;
    } finally { stops.delete(job.id); childOf.delete(job.id); announce("godot"); }
  })();
  done.catch(() => {});
  return { job: job.id, done };
}
const stops = new Map<string, AbortController>();
export const stopExport = (job: string) => stops.get(job)?.abort();

export function godotState() {
  return { ready: godotReady(), version: godot.version, source: godot.source, state: program.seen(), open: openGame()?.id || "", plays, pictures: !blind(), watched: program.watched, games: games(), starters };
}
/** For when LocAI closes. */
export async function shutGodot() { for (const c of stops.values()) c.abort(); await closeGodot(); fs.rmSync(path.join(dir("godot"), "play"), { recursive: true, force: true }); playing.clear(); }
