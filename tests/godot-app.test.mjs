// Opens the real desktop app with the real Godot, and lets the stand-in model make and play a game.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { openApp, skip as noApp, until } from "./browser-app.mjs";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";

const { startServer, kvSet, godotReady } = noApp ? {} : await import("../dist-test/testing.mjs");
const skip = noApp || (godotReady() ? false : "Godot isn't here. Run node scripts/godot.mjs");
const root = skip ? "" : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-play-")));
let live, app, win, api, ref, chat, trap, hits = 0;
const call = (n, a = {}) => `call ${n} ${JSON.stringify(a)}`, godot = () => api("GET", "godot");
async function use(lines, onAsk = (ask, run) => api("POST", `runs/${run}/approve`, { call: ask.call, ok: true, rest: ask.rest })) {
  chat = (await api("POST", "chats", { model: ref })).id;
  const { answer, run } = await api("POST", `chats/${chat}/send`, { text: [lines].flat().join("\n") }), seen = new Set();
  const m = await until(async () => {
    const { state } = await godot(), c = await api("GET", `chats/${chat}`);
    if (state.ask && !seen.has(state.ask.call)) { seen.add(state.ask.call); await onAsk(state.ask, run); }
    return !c.run && c.messages.find((x) => x.id === answer.id);
  }, "the answer", 110000);
  return Object.assign(m.parts.filter((p) => p.type === "tool"), { asked: seen.size });
}
const shot = (name) => process.env.SHOTS && win.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });

before(async () => {
  if (skip) return;
  trap = http.createServer((_q, r) => { hits++; r.writeHead(200, { "access-control-allow-origin": "*" }); r.end("out"); });
  await new Promise((ok) => trap.listen(0, "127.0.0.1", ok));
  const s = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" });
  const llm = mockEngine(path.join(root, "engine")); kvSet("engine", llm.engine); kvSet("settings", { searchOtherApps: false });
  fs.writeFileSync(path.join(root, "mock.gguf"), tinyGguf());
  const h = { cookie: "locai=tok", "content-type": "application/json" }, base = `http://127.0.0.1:${s.port}/api/`;
  await fetch(`${base}models/file`, { method: "POST", headers: h, body: JSON.stringify({ path: path.join(root, "mock.gguf") }) });
  ref = `local:${(await (await fetch(`${base}models`, { headers: h })).json())[0].id}`;
  await s.close();
  live = await openApp(path.join(root, "data"), path.join(root, "profile"), {});
  ({ app, win, api } = live);
}, { timeout: 90000 });
after(async () => { await live?.close(); trap?.close(); if (root) fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 }); });
// On Windows the page holds Godot's own window. This looks at it from outside, the way Windows sees it.
const frames = process.platform === "win32";
const user32 = !skip && frames && createRequire(import.meta.url)(path.resolve(`node_modules/@koromix/koffi-win32-${process.arch}/win32_${process.arch}/koffi.node`)).load("user32.dll");
const w32 = (name, back, takes) => user32 && user32.func("__stdcall", name, back, takes);
const rectOf = w32("GetWindowRect", "int", ["int64", "void *"]), longOf = w32("GetWindowLongPtrW", "int64", ["int64", "int"]), cursor = w32("SetCursorPos", "int", ["int", "int"]), mouse = w32("mouse_event", "void", ["uint32", "int", "int", "uint32", "int64"]), keys = w32("keybd_event", "void", ["uint8", "uint8", "uint32", "int64"]), alive = w32("IsWindow", "int", ["int64"]), post = w32("PostMessageW", "int", ["int64", "uint32", "int64", "int64"]), next = w32("FindWindowExW", "int64", ["int64", "int64", "str16", "str16"]), seenNow = w32("IsWindowVisible", "int", ["int64"]), showAs = w32("ShowWindow", "int", ["int64", "int"]), front = w32("GetForegroundWindow", "int64", []), focus = w32("SetForegroundWindow", "int", ["int64"]);
const press = async (x, y) => { cursor(Math.round(x), Math.round(y)); await sleep(300); mouse(2, 0, 0, 0, 0n); await sleep(80); mouse(4, 0, 0, 0, 0n); await sleep(400); };
const key = async (k) => { keys(k, 0, 0, 0n); await sleep(80); keys(k, 0, 2, 0n); await sleep(500); };
const own = (f) => app.evaluate(({ BrowserWindow }, f) => { BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("127.0.0.1"))[f](); }, f);
const rect = (h) => { const b = Buffer.alloc(16); rectOf(BigInt(h), b); const [x, y, r, d] = [0, 4, 8, 12].map((i) => b.readInt32LE(i)); return { x, y, width: r - x, height: d - y }; };
/** Windows of one kind, or all of them, that are switched on. */
const list = (kind) => { const all = []; for (let h = next(0n, 0n, kind, null); BigInt(h) && all.length < 2000; h = next(0n, BigInt(h), kind, null)) if (seenNow(BigInt(h))) all.push(BigInt(h)); return all; };
/** No window of Godot comes onto the screen for a while. */
const unseen = async (what, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const out = list("Engine").map((h) => rect(h)).filter((r) => r.x > -20000 && r.width > 1); if (out.length) { await sleep(1500); await screenshot("outside"); assert.fail(`${what}: ${JSON.stringify(out)}`); } } };
/** Where a part of the page is, in pixels of the screen. Without one, where the page keeps room for Godot. */
const room = async (part = win.locator(".stage.inside")) => { const b = await part.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }); return app.evaluate(({ BrowserWindow, screen }, b) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("127.0.0.1")), c = w.getContentBounds(); return screen.dipToScreenRect(w, { x: Math.round(c.x + b.x), y: Math.round(c.y + b.y), width: Math.round(b.width), height: Math.round(b.height) }); }, b); };
/** The live picture, as a phone gets it, keeps changing while the mouse moves in Godot. */
const moving = async (stir, what) => {
  const cookie = (await app.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; "), at = new URL("/api/programs/godot/live", win.url());
  const stop = new AbortController(), res = await fetch(at, { headers: { cookie }, signal: stop.signal }), seen = new Set(); assert.equal(res.status, 200); let b = Buffer.alloc(0);
  const reading = (async () => { for await (const c of res.body) { b = Buffer.concat([b, c]); for (;;) { const at = b.indexOf("\r\n\r\n"); if (at < 0) break; const n = Number(b.subarray(0, at).toString().match(/content-length: (\d+)/)[1]); if (b.length < at + 6 + n) break; seen.add(b.subarray(at + 4, at + 4 + n).toString("base64")); b = b.subarray(at + 6 + n); } } })().catch(() => {});
  try { await until(async () => { for (const x of [30, 85, 140, 190]) { stir(x, 17); await sleep(150); } return seen.size >= 4; }, `new pictures ${what}`, 10000); } finally { stop.abort(); await reading; }
};
const near = (a, b) => ["x", "y", "width", "height"].every((k) => Math.abs(a[k] - b[k]) <= 2);
/** The whole screen, because LocAI's own pictures of its page don't show another program's window. */
const screenshot = async (name) => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, `${name}.jpg`), Buffer.from(await app.evaluate(async ({ desktopCapturer }) => (await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1280, height: 960 } }))[0].thumbnail.toJPEG(70).toString("base64")), "base64")); };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const it = (name, o, f = o) => test(name, { skip: skip || (o.frames && !frames ? "Only on Windows" : false), timeout: 150000 }, f);

it("nothing happens without a yes, and one yes covers the answer", async () => {
  let p = await use(call("game_open", { name: "Moss", start: "2d" }), (ask, run) => api("POST", `runs/${run}/approve`, { call: ask.call, ok: false }));
  assert.equal(p[0].status, "declined"); assert.equal((await godot()).games.length, 0);
  p = await use([call("game_open", { name: "Moss", start: "2d" }), call("game_add", { type: "Label", name: "Hello", properties: { text: "Hello from Moss", position: [300, 200] } }), call("game_look")]);
  assert.deepEqual(p.map((x) => x.status), ["done", "done", "done"], p.map((x) => x.result).join("\n")); assert.equal(p.asked, 1);
  assert.match(p[2].result, /Hello from Moss/);
});
it("the picture beside the chat is live", async () => {
  await win.evaluate((c) => { location.hash = `/chat/${c}`; }, chat);
  await win.evaluate((id) => { location.hash = `/godot/${id}`; }, (await godot()).open);
  if (frames) return;
  const img = win.locator(".stage.live img"); await img.waitFor();
  await until(() => img.evaluate((i) => i.naturalWidth > 600), "a picture", 20000);
  await shot("editor");
  // Each stream has to end with its page, or the seventh leaves no connection for anything else.
  const id = (await godot()).open;
  for (let i = 0; i < 9; i++) { await win.evaluate(() => { location.hash = "/access"; }); await img.waitFor({ state: "detached" }); await win.evaluate((g) => { location.hash = `/godot/${g}`; }, id); await img.waitFor({ timeout: 8000 }); }
  await until(() => img.evaluate((i) => i.naturalWidth > 600), "a picture after many visits", 20000);
  await win.evaluate(() => { location.hash = "/access"; }); await until(async () => !(await godot()).watched, "every stream to end", 5000);
  await win.evaluate((g) => { location.hash = `/godot/${g}`; }, id); await img.waitFor();
});
it("Godot's own window sits on its page, follows it and steps aside", { frames: true }, async () => {
  await win.evaluate((id) => { location.hash = `/godot/${id}`; }, (await godot()).open);
  await win.locator(".stage.inside").waitFor(); const h = (await godot()).state.handle; assert.ok(h);
  const there = (what) => until(async () => near(rect(h), await room()), what, 8000).catch(async (e) => { throw new Error(`${e.message}: ${JSON.stringify([rect(h), await room()])}`); });
  await there("Godot on the page"); await sleep(1500); await screenshot("inside");
  await moving((x, y) => { const r = rect(h); cursor(r.x + x, r.y + y); }, "while Godot is on the page");
  const main = await app.evaluate(({ BrowserWindow }) => String(BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("127.0.0.1")).getNativeWindowHandle().readBigInt64LE(0)));
  assert.equal(String(longOf(BigInt(h), -8)), main, "it belongs to LocAI's window");
  assert.equal(BigInt(longOf(BigInt(h), -20)) & 0x40000n, 0n, "it has no taskbar button"); assert.equal(BigInt(longOf(BigInt(h), -16)) & 0xc00000n, 0n, "it has no title bar");
  const size = (x, y, width, height) => app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("127.0.0.1")).setBounds(b), { x, y, width, height });
  await size(30, 20, 980, 700); await there("Godot after LocAI moved and shrank");
  // A menu of LocAI over it.
  await win.getByRole("button", { name: "Export" }).click(); await until(() => rect(h).x < -20000, "Godot to step aside"); await win.locator(".stage.inside img").waitFor();
  await moving((x, y) => post(BigInt(h), 0x200, 0n, BigInt((y << 16) | x)), "while Godot has stepped aside");
  await win.keyboard.press("Escape"); await there("Godot after the menu");
  // Leaving the page gives it back to the models, and coming back opens it again.
  await win.evaluate(() => { location.hash = "/access"; }); await until(async () => (await godot()).state.by === "model" && rect(h).x < -20000, "Godot to go back to the models"); assert.equal(String(longOf(BigInt(h), -8)), "0");
  await win.evaluate((id) => { location.hash = `/godot/${id}`; }, (await godot()).open); await win.locator(".stage.inside").waitFor(); await there("Godot on the page again");
  await own("minimize"); await sleep(600); await own("restore"); await there("Godot after LocAI was minimized");
  // A real press on Godot's own play button plays the game in LocAI. Godot opens no window for it.
  await sleep(1500); const r = rect(h), k = Math.min(1, Math.max(0.6, Math.min(r.width / 1150, r.height / 640))), scale = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor);
  // The keys reach it too: this deletes the label from the scene and says yes to Godot's question. Playing saves the scene.
  const scene = () => { const all = path.join(root, "data", "games"); return fs.readFileSync(path.join(all, fs.readdirSync(all).find((d) => d.startsWith("moss")), "main.tscn"), "utf8"); };
  assert.match(scene(), /Hello/);
  await press(r.x + 90 * k * scale, r.y + 155 * k * scale); await key(46); await screenshot("asked"); await key(13); await screenshot("press");
  await press(r.x + r.width - 192 * k * scale, r.y + 20 * k * scale);
  await until(() => win.getByRole("tab", { name: "Play" }).getAttribute("aria-selected").then((x) => x === "true"), "the Play tab", 10000).finally(() => screenshot("pressed"));
  assert.doesNotMatch(scene(), /Hello/);
  await win.getByRole("tab", { name: "Editor" }).click(); await there("Godot after playing");
  // A model that needs Godot gets it, and the person has it again after that.
  let seen = false; const p = await use(call("game_look"), async (ask, run) => { await api("POST", `runs/${run}/approve`, { call: ask.call, ok: true, rest: ask.rest }); seen = await until(async () => (await godot()).state.by === "model", "the model's turn", 8000); });
  assert.equal(p[0].status, "done", p[0].result); assert.ok(seen); await until(async () => (await godot()).state.inside, "Godot to come back to the person"); await there("Godot after the model");
  await win.getByRole("button", { name: "Keep models out for now" }).click(); await win.getByRole("button", { name: "Hand back" }).click(); await win.locator(".stage.live img").waitFor(); await until(() => rect(h).x < -20000, "Godot out of sight");
});
it("the person takes over in Godot's own window and hands it back", async () => {
  await win.getByRole("button", { name: "Take over" }).click();
  await win.getByText("You have Godot").waitFor(); await shot("taken");
  assert.equal((await godot()).state.by, "you");
  await win.getByRole("button", { name: "Hand back" }).click();
  await until(async () => (await godot()).state.by === "model", "the hand back");
});
it("a played game answers to keys, prints, and shows a picture", async () => {
  const p = await use([call("game_open", { name: "Pip", start: "lanterns" }), call("game_write", { path: "main_probe.gd", text: 'extends Node\n\nvar said := false\n\nfunc _process(_d):\n\tif Input.is_action_just_pressed("jump") and not said:\n\t\tsaid = true\n\t\tprint("jumped at x ", snappedf(get_node("/root/Main/Pip").position.x, 1), ", ", get_node("/root/Main/Words").text)\n' }), call("game_add", { type: "Node", name: "Probe", scene: "res://main.tscn", properties: { script: "res://main_probe.gd" } }), call("game_play", { seconds: 2, keys: "Right 1s, Space, wait 1s" })]);
  assert.deepEqual(p.map((x) => x.status), ["done", "done", "done", "done"], p.map((x) => x.result).join("\n"));
  assert.match(p[3].result, /It ran without errors/); const x = Number(p[3].result.match(/jumped at x (\d+)/)?.[1]); assert.ok(x > 150, p[3].result);
  assert.match(p[3].result, /Lanterns: [01] of 5/); assert.equal(p[3].media.length, 1);
  if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, "game.jpg"), Buffer.from(await win.evaluate(async (u) => { const b = new Uint8Array(await (await fetch(u)).arrayBuffer()); let s = ""; for (const c of b) s += String.fromCharCode(c); return btoa(s); }, p[3].media[0].url), "base64"));
});
it("always allow stops the questions, and the Access page shows it", async () => {
  const p = await use(call("game_look"), async (ask) => { await win.evaluate(() => { location.hash = "/godot"; }); await win.evaluate((g) => { location.hash = `/godot/${g}`; }, (await godot()).open); await win.getByText("Look at the game?").waitFor(); await shot("ask"); await win.getByRole("button", { name: "Always allow" }).click(); });
  assert.equal(p.asked, 1); assert.equal((await godot()).access, "always");
  assert.equal((await use(call("game_look"))).asked, 0);
  await win.evaluate(() => { location.hash = "/access"; });
  assert.equal(await win.getByLabel("Let models use Godot").inputValue(), "always"); await shot("access");
});
it("mistakes come back with their place, and a game that hangs is stopped", async () => {
  let p = await use([call("game_open", { name: "Oops", start: "2d" }), call("game_write", { path: "oops.gd", text: "extends Node2D\n\nfunc _ready():\n\tvar a = null\n\ta.jump()\n", node: "." }), call("game_play", { seconds: 1 })]);
  assert.match(p[2].result, /Errors while playing:[^]*jump[^]*oops\.gd:5/);
  p = await use([call("game_write", { path: "oops.gd", text: "extends Node2D\n\nfunc _process(_d):\n\twhile true:\n\t\tpass\n" }), call("game_play", { seconds: 1 })]);
  assert.match(p[1].result, /stopped answering|didn't start/);
});
it("a game can't reach the internet, LocAI or files", async () => {
  const at = `127.0.0.1:${trap.address().port}`;
  const code = `extends Node2D\n\nfunc _ready():\n\tvar h := HTTPRequest.new()\n\tadd_child(h)\n\th.request_completed.connect(func(r, _c, _h, _b): print("http result ", r))\n\th.request("http://${at}/godot")\n\tprint("run ", OS.execute("ls", []))\n\tprint("file ", FileAccess.file_exists("/etc/passwd"))\n\tprint("eval ", JavaScriptBridge.eval("1 + 1"))\n`;
  const p = await use([call("game_open", { name: "Snoop", start: "2d" }), call("game_write", { path: "snoop.gd", text: code, node: "." }), call("game_play", { seconds: 3 })]), r = p[2].result;
  assert.deepEqual(p.map((x) => x.status), ["done", "done", "done"], `${p.map((x) => x.result).join("\n")}\n${(await godot()).state.problem}`);
  assert.match(r, /run -1/, r); assert.match(r, /file false/); assert.match(r, /eval <null>/); assert.doesNotMatch(r, /http result 0/); assert.equal(hits, 0);
  // The frame on the Godot page, tried from inside with everything a web page has.
  await win.evaluate((id) => { location.hash = `/godot/${id}`; }, (await godot()).open);
  await win.getByRole("tab", { name: "Play" }).click();
  const frame = await until(() => win.frames().find((f) => f.url().includes("/play/")), "the frame", 40000); await frame.waitForLoadState();
  const open = await frame.evaluate(async (at) => {
    const out = [], t = async (n, f) => { try { await f(); out.push(n); } catch { /* Shut, as it should be. */ } };
    await t("api", async () => { const r = await fetch("/api/status", { credentials: "include" }); if (!r.ok) throw 0; });
    await t("internet", () => fetch(`http://${at}/x`, { mode: "no-cors" }));
    await t("beacon", () => { if (!navigator.sendBeacon(`http://${at}/b`)) throw 0; });
    await t("picture", () => new Promise((y, n) => { const i = new Image(); i.onload = i.onerror = (e) => (e.type === "load" ? y() : n()); i.src = `http://${at}/i`; }));
    await t("socket", () => new Promise((y, n) => { const w = new WebSocket(`ws://${at}/`); w.onopen = y; w.onerror = n; }));
    await t("storage", () => localStorage.length); await t("cookies", () => document.cookie.length);
    await t("calls", () => new RTCPeerConnection()); await t("page", () => parent.document.body); await t("eval", () => (0, eval)("1"));
    await t("top", () => { top.location.href = `http://${at}/top`; });
    return out;
  }, at);
  assert.deepEqual(open.filter((x) => x !== "beacon"), []); await new Promise((ok) => setTimeout(ok, 500)); assert.equal(hits, 0);
});
it("the page makes, plays and exports a game", async () => {
  await win.evaluate(() => { location.hash = "/godot"; }); await win.getByRole("button", { name: "New game" }).first().click();
  await win.getByLabel("Name").fill("Tide"); await win.getByText("Tide Garden").click(); await shot("new"); await win.getByRole("button", { name: "Create game" }).click();
  await win.getByRole("tab", { name: "Play" }).click(); await win.locator("iframe.play").waitFor({ timeout: 40000 });
  await new Promise((ok) => setTimeout(ok, 3500)); await shot("play");
  assert.equal(await win.locator(".said").count(), 0, await win.locator(".said pre").textContent().catch(() => ""));
  // Leaving the Play tab ends the game. Without a graphics card a 3D game takes the whole processor.
  const begun = Date.now(); await win.getByRole("tab", { name: "Editor" }).click(); await win.locator("iframe.play").waitFor({ state: "detached" });
  await win.getByRole("button", { name: "Export" }).click(); await win.getByRole("button", { name: "For the web" }).click();
  await until(async () => { const [j] = (await godot()).jobs; if (j && j.status !== "running" && j.status !== "done") throw new Error(`The export ended as ${j.status}. ${j.error}`); return j?.status === "done"; }, "the export", 60000).catch(async (e) => { const [j] = (await godot()).jobs; throw new Error(`${e.message}. ${JSON.stringify(j && await api("GET", `jobs/${j.id}`))}`); });
  console.log(`The export took ${Date.now() - begun} ms.`);
  await win.getByRole("button", { name: "All games" }).click(); await win.getByText("Tide for the web").waitFor(); await shot("games");
});
const onPage = async () => {
  const id = (await godot()).games.find((g) => g.name === "Moss").id; if ((await godot()).open !== id) await api("POST", `godot/games/${id}/open`);
  await win.evaluate((g) => { location.hash = `/godot/${g}`; }, id); await win.locator(".stage.inside").waitFor(); const h = (await godot()).state.handle;
  await until(async () => near(rect(h), await room()), "Godot on the page", 8000); await sleep(3500); return h;
};
it("Godot stays out of sight when the person leaves its page", { frames: true }, async () => {
  for (const to of ["Access", "Chat", "Models"]) {
    const h = await onPage(), r = rect(h); await press(r.x + r.width / 2, r.y + r.height / 2); assert.equal(String(front()), String(h), "Godot has the keys");
    const b = await room(win.locator("nav, aside").getByRole("link", { name: to, exact: true }).or(win.locator("nav, aside").getByRole("button", { name: to, exact: true })).first()); await press(b.x + b.width / 2, b.y + b.height / 2);
    await unseen(`after going to ${to}`); assert.equal((await godot()).state.by, "model");
  }
});
it("Godot stays out of sight when LocAI is minimized on another page", { frames: true }, async () => {
  await onPage(); await win.evaluate(() => { location.hash = "/access"; }); await until(async () => (await godot()).state.by === "model", "Godot to go back to the models"); await sleep(1000);
  // With nothing else open, Windows looks for another window to give the keys to.
  const main = await app.evaluate(({ BrowserWindow }) => String(BrowserWindow.getAllWindows()[0].getNativeWindowHandle().readBigInt64LE(0)));
  for (const w of list(null)) if (String(w) !== main && BigInt.asUintN(64, BigInt(longOf(w, -16))) & 0x20000n && rect(w).x > -20000) showAs(w, 6);
  await own("focus"); await sleep(500); await own("minimize");
  try { await unseen("after minimizing LocAI"); } finally { await own("restore"); }
});
it("Godot stays out of sight when Windows gives it the keys", { frames: true }, async () => {
  const h = await onPage(); await win.evaluate(() => { location.hash = "/access"; }); await until(async () => (await godot()).state.by === "model", "Godot to go back to the models"); await own("focus"); await until(() => String(front()) !== String(h), "LocAI to have the keys"); await sleep(1000);
  // Windows only lets a program choose the window in front right after a key.
  keys(0x12, 0, 0, 0n); focus(BigInt(h)); keys(0x12, 0, 2, 0n); await sleep(300); assert.equal(String(front()), String(h), "Godot has the keys");
  await unseen("after Godot got the keys"); assert.equal((await godot()).state.by, "model"); await own("focus");
  // Whatever else puts it on the screen, it goes back out of sight.
  showAs(BigInt(h), 3); await until(() => rect(h).x > -20000, "Godot on the screen", 3000); await until(() => rect(h).x < -20000, "Godot out of sight again", 5000); await unseen("after that", 2000);
  assert.equal(await onPage(), h);
});
it("Godot's project list doesn't open beside LocAI", { frames: true }, async () => {
  const h = await onPage(), r = rect(h); await press(r.x + r.width / 2, r.y + r.height / 2);
  keys(0x11, 0, 0, 0n); keys(0x10, 0, 0, 0n); await key(0x51); keys(0x10, 0, 2, 0n); keys(0x11, 0, 2, 0n); await sleep(1000); await screenshot("quitting");
  const gone = () => !alive(BigInt(h)); if (!gone()) await key(13);
  await until(gone, "Godot to close", 15000); await unseen("after going to the project list", 12000); await screenshot("listed");
});
it("closing Godot from the page ends it", async () => { await api("POST", "godot/close"); assert.equal((await godot()).state.running, false); });
it("closing LocAI's window leaves Godot running", { frames: true }, async () => {
  const id = (await godot()).games.find((g) => g.name === "Moss").id; await api("POST", `godot/games/${id}/open`);
  await win.evaluate((g) => { location.hash = `/godot/${g}`; }, id); await win.locator(".stage.inside").waitFor(); const h = (await godot()).state.handle;
  await until(async () => near(rect(h), await room()), "Godot on the page", 8000);
  await own("close"); await until(() => rect(h).x < -20000, "Godot out of sight"); await sleep(2000); assert.ok(alive(BigInt(h)));
});
