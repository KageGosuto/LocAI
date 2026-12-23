// Builds small setup files around a stand-in for LocAI and runs them, to see what an update keeps, replaces and puts back.
// It installs where the real LocAI goes, so it only runs on GitHub's machines.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const nsis = [process.env.MAKENSIS, "C:\\Program Files (x86)\\NSIS\\makensis.exe"].find((f) => f && fs.existsSync(f));
const skip = process.platform !== "win32" || !process.env.CI ? "It only runs on Windows on GitHub" : !nsis ? "NSIS isn't installed" : false;
const root = skip ? "" : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-setup-"))), at = path.join(process.env.LOCALAPPDATA || "", "Programs", "LocAI"), system = path.join(process.env.SystemRoot || "", "System32");
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const until = async (f, what, s = 30) => { for (let i = 0; i < s * 10; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error(`Timed out: ${what}`); };
/** cmd.exe plays LocAI: it can stay open for a while, and leave a sign when it is started again. */
function make(v, small) {
  const app = path.join(root, `app${v}`), out = path.join(root, `${v}${small ? "-update" : "-setup"}.exe`);
  for (const f of ["resources/app.asar", "resources/godot/version.txt", "resources/godot/parts/x.zip", "resources/blender/blender.exe", "resources/blender-link/LICENSE", "locales/en.pak", `only${v}.dll`, `resources/only${v}.md`]) put(path.join(app, f), `version ${v}`);
  fs.copyFileSync(path.join(system, "cmd.exe"), path.join(app, "LocAI.exe"));
  put(path.join(root, "pack", "top", "blender.exe"), "blender");
  execFileSync(path.join(system, "tar.exe"), ["-a", "-cf", path.join(root, "blender.zip"), "-C", path.join(root, "pack"), "top"]);
  fs.copyFileSync("electron/icon-256.png", path.join(root, "i.png"));
  const png = fs.readFileSync("electron/icon-256.png"), head = Buffer.alloc(22); head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12); head.writeUInt32LE(png.length, 14); head.writeUInt32LE(22, 18);
  fs.writeFileSync(path.join(root, "i.ico"), Buffer.concat([head, png]));
  execFileSync(nsis, ["-V2", `-DVERSION=${v}.0.0`, `-DOUT=${out}`, `-DAPP=${app}`, small ? "-DPARTS_KEPT" : `-DBLENDER=${path.join(root, "blender.zip")}`, "-DSEP=\\", `-DICON=${path.join(root, "i.ico")}`, path.resolve("electron/installer.nsi")], { stdio: "inherit" });
  return out;
}
const read = (f) => { try { return fs.readFileSync(path.join(at, f), "utf8"); } catch { return ""; } };
const all = () => fs.readdirSync(at).sort().join();
const run = (file, args = ["/S"], env = {}) => spawnSync(file, args, { env: { ...process.env, ...env }, timeout: 120000 }).status;
const says = (n) => `/d /c "echo back> ${path.join(root, n)}"`;
after(() => { if (skip) return; for (let i = 0; i < 2; i++) if (fs.existsSync(path.join(at, "Uninstall LocAI.exe"))) spawnSync(path.join(at, "Uninstall LocAI.exe"), ["/S"]); });

test("the setup file installs, updates without Blender and Godot, and puts the old version back when it can't", { skip, timeout: 400000 }, async () => {
  const one = make(1), two = make(2, true), three = make(3, true), four = make(4);
  assert.notEqual(run(two), 0, "the small file alone isn't an installation"); assert.ok(!fs.existsSync(path.join(at, "LocAI.exe")));
  assert.equal(run(one), 0); assert.equal(read("resources/app.asar"), "version 1"); assert.equal(read("resources/blender/blender.exe"), "blender"); assert.equal(read("resources/godot/parts/x.zip"), "version 1");
  const desktop = path.join(execFileSync("powershell", ["-NoProfile", "-Command", "[Environment]::GetFolderPath('Desktop')"], { encoding: "utf8" }).trim(), "LocAI.lnk");
  assert.ok(fs.existsSync(desktop)); fs.rmSync(desktop);

  // LocAI is still closing when the update starts.
  const from = Date.now(), old = spawn(path.join(at, "LocAI.exe"), ["/d", "/c", "ping -n 6 127.0.0.1"], { stdio: "ignore" }); let over = false; old.once("exit", () => { over = true; }); await new Promise((r) => old.once("spawn", r));
  assert.equal(run(two, ["/S", "/UPDATE"], { LOCAI_REOPEN: says("two") }), 0);
  // The ping takes five seconds, and this test hears of its end only after the setup file is done.
  assert.ok(Date.now() - from > 4500, "it waited"); await until(() => over, "the old one to have ended", 1);
  for (const f of ["resources/app.asar", "locales/en.pak", "only2.dll", "resources/only2.md"]) assert.equal(read(f), "version 2", f);
  assert.equal(read("resources/only1.md"), "", "what the new version doesn't have is gone");
  assert.equal(read("resources/godot/version.txt"), "version 1"); assert.equal(read("resources/blender/blender.exe"), "blender");
  assert.ok(!fs.existsSync(desktop), "an icon that was taken away stays away");
  await until(() => fs.existsSync(path.join(root, "two")), "LocAI to open again");
  assert.match(execFileSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\LocAI", "/v", "DisplayVersion"], { encoding: "utf8" }), /2\.0\.0/);

  // A program that works in one of the folders keeps Windows from moving it.
  await new Promise((r) => setTimeout(r, 1000)); const before = all();
  const holds = spawn(path.join(system, "ping.exe"), ["-n", "120", "127.0.0.1"], { cwd: path.join(at, "locales"), stdio: "ignore" }); await new Promise((r) => holds.once("spawn", r));
  assert.notEqual(run(three, ["/S", "/UPDATE"], { LOCAI_REOPEN: says("three") }), 0);
  for (const f of ["resources/app.asar", "locales/en.pak", "only2.dll", "resources/only2.md"]) assert.equal(read(f), "version 2", `${f} is back`);
  assert.equal(read("resources/only3.md"), ""); assert.ok(fs.existsSync(path.join(at, "LocAI.exe")));
  await until(() => fs.existsSync(path.join(root, "three")), "the old LocAI to open again");
  holds.kill(); await new Promise((r) => holds.once("exit", r)); console.log(before, "|", all());

  // The same file goes in once nothing is in the way, and the large one brings a new Blender and Godot.
  await new Promise((r) => setTimeout(r, 1000)); assert.equal(run(three, ["/S", "/UPDATE"]), 0); assert.equal(read("locales/en.pak"), "version 3");
  assert.equal(run(four, ["/S", "/UPDATE"]), 0); assert.equal(read("resources/godot/version.txt"), "version 4"); assert.equal(read("resources/blender/blender.exe"), "blender");
  for (const d of ["new", "old", "aside"]) assert.ok(!fs.existsSync(path.join(at, d)), `${d} is cleared away`);
  spawnSync(path.join(at, "Uninstall LocAI.exe"), ["/S"]); await until(() => !fs.existsSync(at), "removal");
});
