// Takes LocAI out of the finished dmg file, opens it, gets both engines and a small model for each, chats, and quits.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { pastCheck } from "./browser-app.mjs";

process.env.LOCAI_MAGNITUDE_RELEASES = process.env.LOCAI_HERMES_SOURCE = "none";
const { version } = JSON.parse(fs.readFileSync("package.json", "utf8")), began = Date.now(), log = (...a) => console.log(`${Math.round((Date.now() - began) / 1000)}s`, ...a);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), until = async (f, s, what) => { for (const at = Date.now(); Date.now() - at < s * 1000; await wait(500)) { const v = await f(); if (v) return v; } throw new Error(`Timed out: ${what}`); };
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-mac-"))), disk = path.join(root, "disk"), at = path.join(root, "LocAI.app"), exe = path.join(at, "Contents", "MacOS", "LocAI"), dmg = path.resolve(`release/LocAI-${version}-mac-arm64.dmg`);
execFileSync("hdiutil", ["attach", dmg, "-nobrowse", "-readonly", "-mountpoint", disk], { stdio: "ignore" });
assert.ok(fs.lstatSync(path.join(disk, "Applications")).isSymbolicLink(), "the dmg shows where to drag LocAI");
execFileSync("ditto", [path.join(disk, "LocAI.app"), at]); execFileSync("hdiutil", ["detach", disk, "-force"], { stdio: "ignore" });
// Without a whole signature, macOS calls a downloaded app damaged and offers no way to open it.
execFileSync("codesign", ["--verify", "--deep", "--strict", at], { stdio: "inherit" });
const inside = path.join(at, "Contents", "Resources"), read = (f) => JSON.parse(fs.readFileSync(f, "utf8")), blender = read("blender/version.json"), godot = read("godot/version.json");
assert.ok(execFileSync(path.join(inside, "blender", blender.mac.exe), ["--background", "--version"], { encoding: "utf8" }).includes(`Blender ${blender.version}`));
assert.match(execFileSync(path.join(inside, "godot", godot.editor.mac.file), ["--headless", "--version"], { encoding: "utf8" }), new RegExp(`^${godot.folder}`));
for (const a of ["blender/Blender.app", "godot/Godot.app"]) assert.match(spawnSync("codesign", ["-dv", path.join(inside, a)], { encoding: "utf8" }).stderr, /TeamIdentifier=\w{10}/, `${a} keeps its maker's signature`);
log(`dmg ${Math.round(fs.statSync(dmg).size / 1e6)} MB, app ${execFileSync("du", ["-sh", at], { encoding: "utf8" }).split("\t")[0]}`);

const data = path.join(root, "data"), args = ["--remote-debugging-port=9344", `--user-data-dir=${path.join(root, "profile")}`, "--use-mock-keychain"], env = { ...process.env, LOCAI_DATA: data };
const app = spawn(exe, args, { env, stdio: "inherit" });
const mine = () => execFileSync("ps", ["-axo", "pid,args"], { encoding: "utf8" }).split("\n").filter((l) => l.includes(root) && !l.includes("mac-app.mjs"));
fs.mkdirSync("shots", { recursive: true });
let bad = false;
try {
  const b = await until(() => chromium.connectOverCDP("http://127.0.0.1:9344").catch(() => null), 60, "the app"), page = await until(() => b.contexts()[0].pages().find((p) => p.url().startsWith("http://127.0.0.1")), 30, "the window");
  const shot = (n) => page.screenshot({ path: `shots/${n}.png` });
  await page.waitForSelector(".first .btn.main:enabled", { timeout: 60000 }); await shot("1-check"); await pastCheck(page); log("Past the first check");
  const api = (m, p, x) => page.evaluate(async ([m, p, x]) => { const r = await fetch(`/api/${p}`, { method: m, headers: x ? { "content-type": "application/json" } : {}, body: x && JSON.stringify(x) }), j = await r.json().catch(() => null); if (!r.ok) throw new Error(`${p}: ${j?.error}`); return j; }, [m, p, x]);
  const hw = (await api("GET", "status")).hardware; log(JSON.stringify(hw)); assert.equal(hw.platform, "darwin");
  await api("PATCH", "settings", { searchOtherApps: false, contextSize: 4096 });
  const job = (kind, minutes) => until(async () => { const j = (await api("GET", `jobs?kind=${kind}`))[0]; if (j?.status === "failed") throw new Error(j.error); return j?.status === "done"; }, minutes * 60, `installing ${kind}`);
  const get = async (what) => { const n = (await api("GET", "downloads")).length; await api("POST", "hub/download", what); await until(async () => { const d = await api("GET", "downloads"); for (const x of d) if (x.error) throw new Error(x.error); return d.length > n && d.every((x) => x.status === "done"); }, 600, "a download"); };
  const chat = async (m) => {
    const c = await api("POST", "chats", { model: `local:${m.id}`, options: { thinking: false, sampling: { temperature: 0.2, max_tokens: 60 } } }), t = Date.now(); await api("POST", `chats/${c.id}/send`, { text: "What is the capital of France? Answer in one word." });
    const done = await until(async () => { const x = await api("GET", `chats/${c.id}`); return !x.run && x; }, 300, "an answer"), last = done.messages.at(-1); log(m.name, `${((Date.now() - t) / 1000).toFixed(1)}s`, JSON.stringify(last.parts), JSON.stringify(last.meta));
    assert.match(JSON.stringify(last.parts), /Paris/); await page.goto(`${new URL(page.url()).origin}/#/chat/${c.id}`); await wait(1500); await shot(`2-chat-${m.mlx ? "mlx" : "llama"}`); await api("POST", `models/${m.id}/unload`);
  };
  await api("POST", "engine/install"); await until(async () => (await api("GET", "status")).engine, 300, "llama.cpp"); log("llama.cpp is here", JSON.stringify((await api("GET", "status")).engine));
  await get({ repo: "Qwen/Qwen3-1.7B-GGUF", key: "Qwen3-1.7B-Q8_0.gguf" }); await chat((await api("GET", "models?fresh")).find((m) => m.format === "gguf"));
  await api("POST", "mlx/install"); await job("mlx", 10); log("MLX is here");
  await get({ repo: "mlx-community/Qwen3-1.7B-4bit", weights: true }); await chat((await api("GET", "models?fresh")).find((m) => m.mlx));
  for (const p of ["models", "models/mlx", "create", "blender", "godot", "phone", "access", "settings/engine", "settings/updates"]) { await page.goto(`${new URL(page.url()).origin}/#/${p}`); await wait(1200); await shot(`3-${p.replace("/", "-")}`); }
} catch (e) { bad = true; console.error(e); }
spawn(exe, [...args, "--quit"], { env, stdio: "ignore" });
await until(() => app.exitCode !== null || app.signalCode, 40, "LocAI to end").catch((e) => { bad = true; console.error(e.message); app.kill("SIGKILL"); });
await wait(3000); const left = mine(); log("Left running:", left); if (left.length) bad = true;
process.exit(bad ? 1 : 0);
