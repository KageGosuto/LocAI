// Opens the real desktop app with the real Godot, and lets the stand-in model make and play a game.
import assert from "node:assert/strict";
import fs from "node:fs";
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
const it = (name, f) => test(name, { skip, timeout: 150000 }, f);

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
it("closing Godot from the page ends it", async () => { await api("POST", "godot/close"); assert.equal((await godot()).state.running, false); });
