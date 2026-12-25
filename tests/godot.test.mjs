// Games in Godot: what a model may do, and a whole game built, played sealed off and exported with the real engine.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import version from "../godot/version.json" with { type: "json" };
import { checkScript, gamePath, godot, godotReady, kvSet, programAccess, readSteps, runGame, godotTools, startServer, tidy, withPolicy, settings } from "../dist-test/testing.mjs";

process.env.LOCAI_GODOT_HEADLESS = "1";
const skip = godotReady() ? false : "Godot isn't here. Run node scripts/godot.mjs";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "locai-godot-"));
let server;
before(async () => { server = await startServer({ dataDir: data, port: 0 }); });
after(async () => { await server?.close(); fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 }); });
const signal = new AbortController().signal, ctx = (more = {}) => ({ chat: "c1", run: "r1", who: "m", work: "c1", collections: [], signal, ...more });
const use = (name, args = {}, more) => runGame(godotTools.find((t) => t.name === name), args, ctx(more));
const own = { access: "off", accessFolders: [], accessAsk: "changes", webAccess: false, browserAccess: false, mcpAsk: true };

test("scripts that would run inside the editor are refused", () => {
  for (const s of ["@tool\nextends Node", "@ tool\nextends Node", "extends ResourceFormatLoader", "class_name A extends EditorPlugin", "class B extends ResourceFormatSaver:\n\tpass", 'extends "GDExtensionManager"']) assert.throws(() => checkScript(s), /isn't allowed/);
  checkScript("extends Node\n# a toolbox, and the editor\nvar tool := 1\n");
});
test("a program is asked about first, and an agent with its own limits needs its own yes", () => {
  assert.equal(programAccess("godot"), "ask");
  assert.equal(withPolicy(() => own, () => programAccess("godot")), "off");
  assert.equal(withPolicy(() => ({ ...own, programs: { godot: "always" } }), () => programAccess("godot")), "always");
  assert.equal(withPolicy(() => ({ ...own, programs: { godot: "nonsense" } }), () => programAccess("godot")), "off");
});
// Godot can end without a word while it makes help pages for a small game's scripts, so LocAI gives it an empty list of them.
test("Godot doesn't make help pages while it opens a game", { skip: skip || (process.platform === "linux" && !process.env.DISPLAY ? "This needs a screen." : false), timeout: 120000 }, () => {
  const g = godot.createGame({ name: "Quiet", starter: "2d" }), win = process.platform === "win32", folder = path.resolve("vendor/godot", win ? "win" : process.platform === "darwin" ? "mac" : "linux");
  godot.prepare(g.folder);
  const r = spawnSync(path.join(folder, version.editor[win ? "win" : process.platform === "darwin" ? "mac" : "linux"].file), ["--editor", "--verbose", "--path", g.folder, "--quit-after", "40", "--position", "-24000,-24000"], { encoding: "utf8", timeout: 100000, maxBuffer: 5e7 }), said = r.stdout + r.stderr;
  assert.match(said, /Loading resource: \S*editor_script_doc_cache/); assert.doesNotMatch(said, /documentation cache not found|doc cache is corrupted/);
  fs.rmSync(g.folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
});
test("keys and clicks are read", () => {
  assert.deepEqual(readSteps("Right 2s, Space, Right+Space 500ms, wait 1s, click 300 200, 5"), [{ keys: ["Right"], ms: 2000 }, { keys: ["Space"], ms: 150 }, { keys: ["Right", "Space"], ms: 500 }, { keys: [], ms: 1000 }, { keys: [], ms: 150, click: [300, 200] }, { keys: ["5"], ms: 150 }]);
});
test("spaces at the start of lines become tabs", () => {
  assert.equal(tidy("func a():\n    if b:\n        c()\n"), "func a():\n\tif b:\n\t\tc()\n");
  assert.equal(tidy("func a():\n  if b:\n    c()\n"), "func a():\n\tif b:\n\t\tc()\n");
  assert.equal(tidy("func a():\n\tb()\n"), "func a():\n\tb()\n");
});
test("paths stay inside the game", () => {
  const g = godot.createGame({ name: "Paths", starter: "2d" });
  assert.equal(gamePath(g, "a/b.gd").res, "res://a/b.gd");
  for (const p of ["../x.gd", "res://../../x.gd", "a/../../x.gd", "project.godot", "addons/locai/plugin.gd", ".godot/x", "C:/x.gd", "", "a/./b.gd", "Addons/x.gd", "user://x"]) assert.throws(() => gamePath(g, p), undefined, p);
  fs.symlinkSync(os.tmpdir(), path.join(g.folder, "out"), "junction");
  assert.throws(() => gamePath(g, "out/x.gd"), /outside/);
  for (const n of ["x.tscn", "x.tres", "x.gdextension", "x.cfg", "x.cs"]) assert.throws(() => godot.writeText(g, n, "x"));
  assert.throws(() => godot.createGame({ name: "paths" }), /already/);
});

test("a model builds a game from nothing", { skip, timeout: 120000 }, async () => {
  let r = await use("game_open", { name: "Pebble", start: "2d" });
  assert.match(r, /Started a new game "Pebble"/); assert.match(r, /Top node \. \(Node2D\)/);
  assert.match(await use("game_scene", { path: "stone", type: "CharacterBody2D" }), /res:\/\/stone\.tscn/);
  assert.match(await use("game_add", { type: "CollisionShape2D", name: "Shape", properties: { shape: { type: "CircleShape2D", radius: 12 } } }), /Added .*Shape/);
  assert.match(await use("game_write", { path: "stone.gd", text: "extends CharacterBody2D\n\nfunc _ready():\n    prin(1)\n" }), /doesn't work yet:\nres:\/\/stone\.gd, line 4/);
  assert.match(await use("game_write", { path: "stone.gd", text: "extends CharacterBody2D\n\nfunc _ready():\n    print('hello stone')\n", node: "." }), /no errors and is attached/);
  await assert.rejects(use("game_write", { path: "bad.gd", text: "@tool\nextends Node" }), /isn't allowed/);
  assert.match(await use("game_add", { scene: "res://main.tscn", type: "res://stone.tscn", name: "Stone", properties: { position: [100, 50] } }), /Stone .*stone\.tscn.*100/);
  assert.match(await use("game_change", { scene: "res://main.tscn", node: "Stone", name: "Pebble", properties: '{"position":[20,30]}' }), /Pebble.*20/);
  await assert.rejects(use("game_change", { node: "Pebble", properties: { positon: [1, 2] } }), /positon/);
  await use("game_add", { type: "Node2D", name: "Group" });
  assert.match(await use("game_change", { node: "Pebble", parent: "Group" }), /Group\/Pebble/);
  await use("game_add", { type: "Label", name: "Extra" });
  assert.match(await use("game_remove", { node: "Extra" }), /Removed/);
  r = await use("game_setup", { title: "Pebble", keys: { jump: ["Space", "W"], fire: ["Left mouse"] }, width: 800, height: 450, main_scene: "main.tscn" });
  assert.match(r, /jump is Space or W/);
  await assert.rejects(use("game_setup", { keys: { jump: ["Spacebar!"] } }));
  r = await use("game_look");
  assert.match(r, /800 by 450/); assert.match(r, /jump: Space, W/); assert.match(r, /Group\/Pebble/); assert.doesNotMatch(r, /Extra/);
  assert.match(await use("game_help", { name: "CharacterBody2D", find: "slide" }), /move_and_slide/);
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  assert.match(await use("game_import", { from: "attached", path: "art/dot" }, { picture: () => png }), /res:\/\/art\/dot\.png/);
  assert.match(await use("game_add", { type: "Sprite2D", name: "Dot", properties: { texture: "res://art/dot.png" } }), /Dot/);
  assert.equal(godot.program.state.chat, "c1");
  await assert.rejects(use("game_look", {}, { run: "r2", chat: "c2" }), /Another chat/);
});
test("the model waits while the person has Godot", { skip }, async () => {
  await godot.program.take();
  let done = false; const held = [];
  const w = use("game_look", {}, { hold: (on) => held.push(on) }).then((r) => { done = true; return r; });
  await new Promise((ok) => setTimeout(ok, 300));
  assert.equal(done, false); assert.equal(godot.program.state.waiting, true);
  await godot.program.give();
  assert.match(await w, /^The user used Godot meanwhile/); assert.deepEqual(held, [true, false]);
});
test("free code runs only with whole computer access", { skip }, async () => {
  await assert.rejects(use("game_code", { code: "return 1" }), /access/i);
  kvSet("settings", { ...settings(), access: "full" });
  assert.match(await use("game_code", { code: "return 6 * 7" }), /42/);
  await assert.rejects(use("game_code", { code: "return nope" }), /nope/);
  kvSet("settings", { ...settings(), access: "off" });
});
test("projects from elsewhere need whole computer access for models", { skip }, async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "own-game-"));
  fs.writeFileSync(path.join(out, "project.godot"), 'config_version=5\n\n[application]\n\nconfig/name="Mine"\n');
  assert.throws(() => godot.addFolder(data), /no Godot project/);
  const g = godot.addFolder(out);
  assert.equal(g.name, "Mine"); assert.equal(g.outside, true);
  await assert.rejects(use("game_open", { name: "Mine" }), /whole computer/);
  await godot.removeGame(g.id);
  assert.ok(fs.existsSync(path.join(out, "project.godot")));
  fs.rmSync(out, { recursive: true });
});
test("a starter game plays from a sealed address and exports for the web", { skip, timeout: 120000 }, async () => {
  for (const s of ["lanterns", "buoys", "3d"]) {
    const g = godot.createGame({ name: `Try ${s}`, starter: s }), { url } = await godot.playGame(g.id);
    const at = `http://127.0.0.1:${server.port}${url}`, r = await fetch(at), html = await r.text();
    assert.equal(r.status, 200); assert.match(r.headers.get("content-security-policy"), /^sandbox allow-scripts allow-pointer-lock; default-src 'none'/); assert.match(html, /locaiGame/);
    assert.equal((await fetch(at.replace("index.html", "index.pck"))).status, 200);
    for (const bad of ["../index.html", "%2e%2e%2findex.html", "index.txt", "nothing.js"]) assert.notEqual((await fetch(at.replace("index.html", bad))).status, 200, bad);
  }
  assert.equal((await fetch(`http://127.0.0.1:${server.port}/api/godot`)).status, 401);
  const e = godot.exportGame(godot.findGame("Try lanterns").id, "web"), folder = await e.done;
  for (const f of ["index.html", "index.wasm", "index.pck", "GODOT-LICENSES.txt"]) assert.ok(fs.existsSync(path.join(folder, f)), f);
  assert.doesNotMatch(fs.readFileSync(path.join(folder, "index.pck"), "latin1"), /addons\/locai\/plugin\.gd/);
  await assert.rejects(use("game_play"), /only in the LocAI app/);
});
test("reloading a project inside Godot opens it again in LocAI", { skip, timeout: 60000 }, async () => {
  const g = godot.createGame({ name: "Again", starter: "2d" });
  await godot.startGodot(g.id); kvSet("settings", { ...settings(), access: "full" });
  const running = () => { try { return execFileSync(process.platform === "win32" ? "tasklist" : "ps", process.platform === "win32" ? ["/fi", "imagename eq godot*", "/fo", "csv", "/nh"] : ["-eo", "args"], { encoding: "utf8" }).split("\n").filter((l) => /godot[^ ]*(\.exe|x86_64)/i.test(l) && !/node/.test(l)).length; } catch { return 0; } }, before = running();
  const wait = async (f, what) => { for (const end = Date.now() + 25000; !f(); await new Promise((r) => setTimeout(r, 100))) assert.ok(Date.now() < end, what); };
  await use("game_code", { code: "editor.get_tree().create_timer(0.5).timeout.connect(func(): EditorInterface.restart_editor(true))\nreturn 1" });
  await wait(() => !godot.program.state.running, "Godot closes"); await wait(() => godot.program.state.running, "Godot is back");
  assert.equal(godot.openGame().id, g.id); await new Promise((r) => setTimeout(r, 2000)); assert.equal(running(), before, "there is still only one Godot");
  kvSet("settings", { ...settings(), access: "off" });
});
test("closing leaves nothing running", { skip }, async () => {
  await godot.closeGodot();
  assert.equal(godot.program.state.running, false); assert.equal(godot.openGame(), null);
  await assert.rejects(use("game_look"), /No game is open/);
});
test("the version is pinned with checksums", () => { for (const e of Object.values(version.editor)) assert.match(e.sha512, /^[0-9a-f]{128}$/); });
