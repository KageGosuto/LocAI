// Pairs the app's pages with the real desktop app and watches the real Godot and Blender from the phone while the stand-in model works in them.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { openApp, skip as noApp, until } from "./browser-app.mjs";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";
import { openPhone } from "./phone-page.mjs";

const isWin = process.platform === "win32", blenderAt = process.env.LOCAI_BLENDER || path.resolve("vendor/blender", isWin ? "win/blender.exe" : process.platform === "darwin" ? "mac/Blender.app/Contents/MacOS/Blender" : "linux/blender");
const { startServer, kvSet, godotReady } = noApp ? {} : await import("../dist-test/testing.mjs");
const skip = noApp || (!fs.existsSync("dist-phone/index.html") && "The phone interface isn't built. Run npm run build:phone") || (!godotReady() && "Godot isn't here. Run node scripts/godot.mjs");
const root = skip ? "" : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-watch-")));
const shots = process.env.SHOTS, shot = async (page, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
const it = (name, f) => test(name, { skip, timeout: 120000 }, f), call = (n, a) => `call ${n} ${JSON.stringify(a)}`;
let live, win, api, phone, p;

before(async () => {
  if (skip) return;
  const s = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" });
  kvSet("engine", mockEngine(path.join(root, "engine")).engine); kvSet("settings", { searchOtherApps: false });
  fs.writeFileSync(path.join(root, "mock.gguf"), tinyGguf());
  await fetch(`http://127.0.0.1:${s.port}/api/models/file`, { method: "POST", headers: { cookie: "locai=tok", "content-type": "application/json" }, body: JSON.stringify({ path: path.join(root, "mock.gguf") }) });
  // Reuse the fixture’s temporary port after it closes. A real LocAI may be using 8790.
  kvSet("link", { port: s.port });
  await s.close();
  live = await openApp(path.join(root, "data"), path.join(root, "profile"), {});
  ({ win, api } = live);
  phone = await openPhone({ scale: shots ? 2 : 1 }); p = phone.page;
  await api("PUT", "phone", { on: true });
  const { link } = await api("POST", "phone/pair");
  await p.click("text=Can't scan?"); await p.fill("textarea", link); await p.click("text=Connect >> nth=-1");
  const { asking } = await until(async () => { const x = await api("GET", "phone"); return x.asking && x; }, "the phone to ask");
  await api("POST", "phone/answer", { ok: true, screen: false, code: asking.code });
  await p.waitForSelector(".composer");
}, { timeout: 120000 });
after(async () => { await phone?.close(); await live?.close(); if (root) try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 }); } catch { /* Windows may still hold a file. */ } }, { timeout: 60000 });
const godot = async () => (await api("GET", "godot")).state;

it("the phone follows a model in Godot and sees what it makes", async () => {
  await p.click(".picker .btn"); await p.click(".picker [role=option]");
  await p.fill(".composer textarea", [call("game_open", { name: "Moss", start: "2d" }), call("game_add", { type: "Label", name: "Hello", properties: { text: "Hello from Moss", position: [300, 200] } }), call("game_look", {})].join("\n"));
  await p.click(".composer >> text=Send");
  await p.waitForSelector(".live-now >> text=A model asks for your OK"); await shot(p, "watch-chat");
  assert.equal(await p.locator("text=Always allow").count(), 0, "a phone can't allow it for ever");
  await p.click(".tool.waiting >> text=Allow for this answer");
  await p.click(".live-now");
  await p.waitForSelector(".watch canvas:not([hidden])", { timeout: 60000 });
  await p.waitForSelector(".watch .phone-bar >> text=Godot: Moss");
  await until(() => p.evaluate(() => { const c = document.querySelector("canvas"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; const seen = new Set(); for (let i = 0; i < d.length; i += 4004) seen.add(`${d[i]},${d[i + 1]},${d[i + 2]}`); return c.width > 600 && seen.size > 5; }), "a picture of the editor", 20000);
  await until(async () => !(await godot()).run, "the model to finish", 60000);
  await new Promise((r) => setTimeout(r, 800)); await shot(p, "watch-live");
});
it("touching the picture changes nothing on the computer", async () => {
  const before = await godot(), told = phone.told.length, b = await p.locator(".glass").boundingBox(), at = [b.x + b.width / 2, b.y + b.height / 2];
  assert.equal(await p.locator(".watch button").count(), 1, "only the way back");
  await p.touchscreen.tap(...at); await p.touchscreen.tap(...at);
  await until(() => p.evaluate(() => Number(document.querySelector("canvas").style.transform.match(/scale\((.+)\)/)[1]) > 2), "the picture to grow"); await shot(p, "watch-near");
  await p.mouse.move(...at); await p.mouse.down(); await p.mouse.move(at[0] - 80, at[1] - 40, { steps: 4 }); await p.mouse.up();
  assert.deepEqual(phone.told.slice(told).filter((m) => m.t !== "http" || m.m !== "GET"), []);
  assert.equal((await godot()).by, before.by);
  for (const path of ["programs/godot/take", "programs/godot/give", "godot/close"]) assert.equal(await p.evaluate((x) => fetch(`/api/${x}`, { method: "POST", body: "{}" }).then((r) => r.status), path), 403);
});
it("the phone says when someone took over at the computer", async () => {
  await api("POST", "programs/godot/take");
  await p.waitForSelector("text=Someone is using it at the computer");
  await api("POST", "programs/godot/give");
  await p.waitForSelector("text=Open, nobody is working in it");
  await api("POST", "programs/godot/take?lent=1");
  await p.waitForSelector("text=Open on the computer");
  await api("POST", "programs/godot/give");
  await p.waitForSelector("text=Open, nobody is working in it");
  await api("POST", "godot/close");
  await p.waitForSelector("text=Godot isn't open on the computer"); await shot(p, "watch-closed");
  await p.click('[aria-label="Back to chats"]');
  await p.click('[aria-label="Chats"]'); await p.waitForSelector(".programs >> text=Not open"); await shot(p, "watch-menu");
  assert.deepEqual(phone.errors.filter((e) => !/Failed to load resource/.test(e)), []);
});

test("Blender shows the same way, and can't be changed from the phone", { skip: skip || (!fs.existsSync(blenderAt) && "Blender isn't here. Run node scripts/blender.mjs"), timeout: 280000 }, async () => {
  const blender = async () => (await api("GET", "blender")).state;
  await p.click(".drawer .icon >> nth=0"); await p.click('[aria-label="New chat"]');
  await p.fill(".composer textarea", `In Blender:\n${call("blender_add", { objects: [{ name: "Hut", shape: "box", width: 3, depth: 2, height: 1.6, color: "brown" }, { name: "Moon", shape: "sphere", diameter: 1, at: [4, 3, 0], color: "yellow" }] })}`);
  await p.click(".composer >> text=Send");
  await p.click(".tool.waiting >> text=Allow for this answer"); await p.click(".live-now >> text=Blender");
  await until(async () => (await blender()).running, "Blender to open", 150000);
  // Without a graphics driver Blender has no window here, and the phone says so instead of waiting for a picture.
  if ((await blender()).window === false) { console.log("Blender has no window here"); await p.waitForSelector("text=can't open its window on that computer"); assert.equal(await p.locator(".watch button >> text=Take over").count(), 0); return; }
  await p.waitForSelector(".watch canvas:not([hidden])", { timeout: 90000 });
  await until(async () => (await blender()).running && !(await blender()).run, "the model to finish", 60000);
  await until(() => p.evaluate(() => { const c = document.querySelector("canvas"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; const seen = new Set(); for (let i = 0; i < d.length; i += 4004) seen.add(`${d[i]},${d[i + 1]},${d[i + 2]}`); return c.width > 600 && seen.size > 5; }), "a picture of Blender", 30000);
  await new Promise((r) => setTimeout(r, 1200)); await shot(p, "watch-blender");
  for (const path of ["programs/blender/take", "programs/blender/give", "blender/close", "blender/projects"]) assert.equal(await p.evaluate((x) => fetch(`/api/${x}`, { method: "POST", body: "{}" }).then((r) => r.status), path), 403);
  await api("POST", "programs/blender/take"); await p.waitForSelector("text=Someone is using it at the computer"); await api("POST", "programs/blender/give");
});
