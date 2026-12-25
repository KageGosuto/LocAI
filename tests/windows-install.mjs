// Installs the finished setup file silently, opens LocAI, checks that it answers, starts at sign-in and comes back after a
// crash, lets it update itself, then removes it.
import { execFileSync, spawn } from "node:child_process";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { partsId } from "../server/parts.ts";
// The real Magnitude and the real Hermes have tests of their own.
process.env.LOCAI_MAGNITUDE_RELEASES = process.env.LOCAI_HERMES_SOURCE = "none";
const { version } = JSON.parse(fs.readFileSync("package.json", "utf8"));
const at = path.join(process.env.LOCALAPPDATA, "Programs", "LocAI"), exe = path.join(at, "LocAI.exe");
const wait = async (f, s, what) => { for (let i = 0; i < s * 2; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 500)); } throw new Error(`Timed out: ${what}`); };
const began = Date.now(), took = (what, from) => console.log(`${what}: ${Math.round((Date.now() - from) / 1000)} s`);
execFileSync(path.resolve(`release/LocAI-${version}-setup.exe`), ["/S"], { stdio: "inherit" });
await wait(() => fs.existsSync(exe), 60, "install"); took("Installed", began);
const blender = path.join(at, "resources", "blender", "blender.exe"), pinned = JSON.parse(fs.readFileSync("blender/version.json", "utf8")).version;
assert.ok(execFileSync(blender, ["--version"], { encoding: "utf8" }).includes(`Blender ${pinned}`), "the official Blender is there and starts"); assert.ok(fs.existsSync(path.join(at, "resources", "blender", "license")), "with its licenses");
assert.ok(!fs.existsSync(path.join(at, "resources", "blender.zip"))); assert.ok(fs.existsSync(path.join(at, "resources", "blender-link", "LICENSE")));
const godot = JSON.parse(fs.readFileSync("godot/version.json", "utf8")), engine = path.join(at, "resources", "godot");
assert.match(execFileSync(path.join(engine, godot.editor.win.file), ["--headless", "--version"], { encoding: "utf8" }), new RegExp(`^${godot.folder}`), "Godot came along and starts");
for (const f of ["LICENSE.txt", "COPYRIGHT.txt", "web_nothreads_debug.zip", "web_nothreads_release.zip"]) assert.ok(fs.existsSync(path.join(engine, f)), f);
// Windows can't remove a file that is in use, so a copy is opened.
const copy = path.join(os.tmpdir(), `iroh-${process.pid}.node`); fs.copyFileSync(path.join(at, "resources", "iroh", "iroh.win32-x64-msvc.node"), copy);
const far = createRequire(import.meta.url)(copy); assert.equal(typeof far.Endpoint.builder, "function", "the part for connecting from anywhere came along");
const weight = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? weight(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);
console.log(`Setup file ${Math.round(fs.statSync(`release/LocAI-${version}-setup.exe`).size / 1e6)} MB. Installed ${Math.round(weight(at) / 1e6)} MB, of which Godot is ${Math.round(weight(engine) / 1e6)} MB and Blender ${Math.round(weight(path.dirname(blender)) / 1e6)} MB.`);
const data = fs.mkdtempSync(path.join(os.tmpdir(), "locai-"));
const app = spawn(exe, ["--no-sandbox"], { env: { ...process.env, LOCAI_DATA: data }, stdio: "inherit" });
await wait(() => fs.existsSync(path.join(data, "locai.db")), 60, "the app's database");
await new Promise((r) => setTimeout(r, 5000));
assert.equal(app.exitCode, null, "LocAI closed by itself");
const env = { ...process.env, LOCAI_DATA: data }, quit = async () => { spawn(exe, ["--no-sandbox", "--quit"], { env, stdio: "ignore" }); await wait(() => !main(), 30, "LocAI to end"); };
// The first process of LocAI, without its helpers.
const main = () => execFileSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='LocAI.exe'\" | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"], { encoding: "utf8" }).split(/\r?\n/).filter((l) => l.trim() && !/--type=| -e /.test(l)).map((l) => Number(l.split(" ")[0]))[0];
const run = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run", approved = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run";
const value = (key) => { try { return execFileSync("reg", ["query", key, "/v", "LocAI"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split(/\r?\n/).find((l) => l.includes("REG_")).trim(); } catch { return ""; } };
assert.equal(value(run), "", "without agents it doesn't start by itself");
await quit();
const db = new DatabaseSync(path.join(data, "locai.db")); db.prepare("INSERT INTO agents(id,name,config,created) VALUES('a','Ann','{}',1)").run(); db.close();
const start = async () => { spawn(exe, ["--no-sandbox", "--hidden"], { env, stdio: "ignore" }); await wait(main, 30, "LocAI to start"); await new Promise((r) => setTimeout(r, 6000)); };
await start();
console.log(value(run), "|", value(approved));
assert.ok(value(run).toLowerCase().includes(exe.toLowerCase()) && value(run).includes("--hidden"), "it starts at sign-in, out of sight");
const first = main(); execFileSync("taskkill", ["/PID", String(first), "/F"], { stdio: "inherit" });
await wait(() => { const p = main(); return p && p !== first; }, 40, "LocAI to come back after a crash");
await new Promise((r) => setTimeout(r, 6000)); await quit();
// Turned off under Startup apps in Windows, it stays off.
const no = "030000000000000000000000";
execFileSync("reg", ["add", approved, "/v", "LocAI", "/t", "REG_BINARY", "/d", no, "/f"], { stdio: "ignore" });
await start(); assert.ok(value(approved).endsWith(no), "a no in Windows' own settings is kept"); await quit();
await new Promise((r) => setTimeout(r, 6000)); assert.equal(main(), undefined, "after a normal end it stays closed");

// LocAI updates itself. The installed copy is made to believe that it is an older version, and a made-up release page offers this one.
const asar = path.join(at, "resources", "app.asar"), blob = fs.readFileSync(asar), old = version.replace(/\d/g, "0"), said = `VERSION = "${version}"`, aged = `VERSION = "${old}"`;
// The program is in there twice, for the window and for running without one. Both get the older number, which is just as long.
let spots = 0; for (let i = blob.indexOf(said); i >= 0; i = blob.indexOf(said, i + 1)) { blob.write(aged, i); spots++; }
assert.ok(spots > 0, "the version is in the program"); fs.writeFileSync(asar, blob);
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8")), pack = (kind) => { const name = `LocAI-${version}-${kind}.exe`, b = fs.readFileSync(`release/${name}`); return { name, size: b.length, sha256: createHash("sha256").update(b).digest("hex") }; };
const small = pack("update"), asked = [];
console.log(`Update file ${Math.round(small.size / 1e6)} MB.`);
const web = http.createServer((q, r) => { asked.push(q.url); if (q.url.endsWith("latest.json")) r.end(JSON.stringify({ version, notes: "- Newer.", parts: partsId(read("blender/version.json"), read("godot/version.json")), setup: { ...small, name: `LocAI-${version}-setup.exe` }, update: small })); else fs.createReadStream(`release/${path.basename(q.url)}`).pipe(r); });
await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
Object.assign(env, { LOCAI_UPDATES: `http://127.0.0.1:${web.address().port}`, LOCAI_UPDATE_QUIET: "1000" });
const updating = Date.now(); await start(); const before = main();
// While the files are being swapped there is a moment without this one.
const swapped = () => { try { return !fs.readFileSync(asar).includes(aged); } catch { return false; } };
await wait(swapped, 240, "the update to go in").catch((e) => {
  const d = new DatabaseSync(path.join(data, "locai.db"), { readOnly: true });
  console.log({ asked, running: main(), before, notes: d.prepare("SELECT key,value FROM kv WHERE key IN ('updating','updated')").all(), files: fs.readdirSync(path.join(data, "updates"), { recursive: true }), folder: fs.readdirSync(at) });
  throw e;
});
await wait(() => { const p = main(); return p && p !== before; }, 60, "LocAI to open again after the update"); took("Updated itself", updating);
await new Promise((r) => setTimeout(r, 6000)); assert.ok(main(), "it stays open");
assert.ok(fs.readFileSync(asar).includes(said)); assert.deepEqual(asked.map((u) => path.basename(u)).slice(0, 2), ["latest.json", small.name]);
assert.ok(execFileSync(blender, ["--version"], { encoding: "utf8" }).includes(`Blender ${pinned}`), "Blender is still there");
for (const d of ["new", "old"]) assert.ok(!fs.existsSync(path.join(at, d)), `${d} is cleared away`);
await quit();
const kept = new DatabaseSync(path.join(data, "locai.db")); assert.equal(JSON.parse(kept.prepare("SELECT value FROM kv WHERE key='updated'").get().value).from, old, "it knows that it was updated"); assert.equal(kept.prepare("SELECT name FROM agents").get().name, "Ann"); kept.close(); web.close(); web.closeAllConnections();
const leaving = Date.now(), remove = fs.readdirSync(at).find((f) => /^uninst.*\.exe$/i.test(f));
execFileSync(path.join(at, remove), ["/S"], { stdio: "inherit" });
await wait(() => !fs.existsSync(at), 180, "removal"); took("Removed", leaving);
assert.equal(value(run), "", "nothing is left that starts LocAI");
console.log("Installed, opened, brought back, updated and removed.");
process.exit();
