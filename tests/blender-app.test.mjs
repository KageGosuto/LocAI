// Opens the real desktop app with the real Blender in a window, and lets the stand-in model work in it while the page shows it.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { openApp, skip as noApp, until } from "./browser-app.mjs";
import { frames, frameView } from "./frame-view.mjs";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";

const isWin = process.platform === "win32", here = process.env.LOCAI_BLENDER || path.resolve("vendor/blender", isWin ? "win/blender.exe" : process.platform === "darwin" ? "mac/Blender.app/Contents/MacOS/Blender" : "linux/blender");
const skip = noApp || (/python/i.test(path.basename(here)) ? "This Blender has no window" : fs.existsSync(here) ? false : "Blender isn't here");
const root = skip ? "" : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-blend-")));
let live, win, api, ref, chat, windowless = false;
const blender = () => api("GET", "blender"), go = (h) => win.evaluate((x) => { location.hash = x; }, h), shot = (n) => process.env.SHOTS && win.screenshot({ path: path.join(process.env.SHOTS, `${n}.png`) });
const call = (n, a = {}) => `In Blender:\ncall ${n} ${JSON.stringify(a)}`, say = async (text) => api("POST", `chats/${chat}/send`, { text });
const answered = (id) => until(async () => { const c = await api("GET", `chats/${chat}`); return !c.run && c.messages.find((x) => x.id === id); }, "the answer", 110000);
/** Blender is on its page and can be used: its own window on Windows, and Take over elsewhere. */
const opened = (timeout = 60000) => (frames && !windowless ? win.locator(".stage.inside") : win.getByRole("button", { name: "Take over" })).waitFor({ timeout });
const tools = (m) => m.parts.filter((p) => p.type === "tool");

before(async () => {
  if (skip) return;
  process.env.LOCAI_BLENDER = here;
  const { startServer, kvSet } = await import("../dist-test/testing.mjs"), s = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" });
  kvSet("engine", mockEngine(path.join(root, "engine")).engine); kvSet("settings", { searchOtherApps: false }); fs.writeFileSync(path.join(root, "mock.gguf"), tinyGguf());
  const h = { cookie: "locai=tok", "content-type": "application/json" }, base = `http://127.0.0.1:${s.port}/api/`;
  await fetch(`${base}models/file`, { method: "POST", headers: h, body: JSON.stringify({ path: path.join(root, "mock.gguf") }) });
  ref = `local:${(await (await fetch(`${base}models`, { headers: h })).json())[0].id}`; await s.close();
  live = await openApp(path.join(root, "data"), path.join(root, "profile"), {}); ({ win, api } = live);
}, { timeout: 90000 });
after(async () => { await live?.close(); if (root) fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 }); });
const it = (name, f) => test(name, { skip, timeout: 170000 }, f);

it("the page asks for a yes, then shows the model at work", async () => {
  await go("/blender"); await win.getByText("No projects yet").waitFor(); await shot("empty");
  chat = (await api("POST", "chats", { model: ref })).id;
  const { answer } = await say(call("blender_add", { objects: [{ name: "Hut", shape: "box", width: 3, depth: 2, height: 1.6, color: "brown", pattern: "planks" }, { name: "Roof", shape: "cone", sides: 4, diameter: 4.4, height: 1.4, at: [0, 0, 1.6], color: "dark red" }, { name: "Moon", shape: "sphere", diameter: 1, at: [4, 3, 0], color: "yellow" }] }));
  await go(`/chat/${chat}`); await win.getByRole("button", { name: "Always allow" }).waitFor(); await shot("ask");
  await win.getByRole("button", { name: "Always allow" }).click();
  const [p] = tools(await answered(answer.id)); assert.equal(p.status, "done", p.result);
  // On a computer whose graphics driver is too old for the window, the page says so and the model works all the same.
  windowless = (await blender()).state.window === false; console.log(windowless ? "Blender has no window here" : "Blender has a window here");
  assert.ok(!windowless || !process.env.NEEDS_WINDOW, "Blender has a window here");
  if (windowless) { await win.getByText("can't open its window on this computer").waitFor(); assert.ok(await win.getByRole("button", { name: "Take over" }).isDisabled()); await shot("windowless"); return; }
  // It opens beside the chat by itself.
  const img = win.locator(".stage.live img"); await img.waitFor(); await until(() => img.evaluate((i) => i.naturalWidth > 600), "a picture", 30000); await shot("beside");
  assert.equal((await blender()).access, "always");
});
it("the person takes over, the model waits, and hands back", async () => {
  if (windowless) return void (await assert.rejects(api("POST", "programs/blender/take"), /can't open its window/));
  if (frames) return;
  await go(`/blender/${encodeURIComponent((await blender()).open)}`); await win.getByRole("button", { name: "Take over" }).waitFor(); await win.waitForTimeout(500); await shot("page");
  await win.getByRole("button", { name: "Take over" }).click(); await win.getByText("You have Blender").waitFor();
  const { answer } = await say(call("blender_change", { objects: [{ name: "Moon", at: [4, 3, 3] }] })); await until(async () => (await blender()).state.waiting, "the model to wait"); await win.getByText("The model is waiting for you").waitFor(); await shot("taken");
  await win.getByRole("button", { name: "Hand back" }).click();
  const [p] = tools(await answered(answer.id)); assert.equal(p.status, "done", p.result); assert.match(p.result, /The user used Blender meanwhile/);
});
it("Blender's own window sits on its page, and a person can use it there", async () => {
  if (!frames || windowless) return;
  const v = frameView(live); await go(`/blender/${encodeURIComponent((await blender()).open)}`); await win.locator(".stage.inside").waitFor({ timeout: 20000 });
  const h = (await blender()).state.handle; assert.ok(h); await v.onPage(h, "Blender on the page"); await v.sleep(2500); await v.photo("inside");
  assert.equal(v.owner(h), await v.main(), "it belongs to LocAI's window"); assert.equal(v.look(h) & 0x40000n, 0n, "it has no taskbar button"); assert.equal(v.style(h) & 0xc00000n, 0n, "it has no title bar");
  await v.size(30, 20, 980, 700); await v.onPage(h, "Blender after LocAI moved and shrank"); await v.sleep(1500); await v.photo("small");
  await win.getByRole("button", { name: "Save a file or send it on" }).click(); await v.away(h, "Blender to step aside for a menu"); await v.photo("undermenu"); await win.keyboard.press("Escape"); await v.onPage(h, "Blender after the menu");
  // A model that needs Blender gets it, and the person has it again after that.
  let { answer } = await say(call("blender_change", { objects: [{ name: "Moon", at: [4, 3, 3] }] })), [p] = tools(await answered(answer.id)); assert.equal(p.status, "done", p.result); await until(async () => (await blender()).state.inside, "Blender to come back to the person"); await v.onPage(h, "Blender after the model");
  // Real keys: over the 3D view, A picks everything and Delete removes it.
  await v.calm(h); const r = v.rect(h); await v.press(r.x + r.width * 0.4, r.y + r.height * 0.5); await v.calm(h); await v.key(0x41); await v.calm(h); await v.key(0x2e); await v.calm(h); await v.photo("deleted");
  await go("/access"); await until(async () => (await blender()).state.by === "model", "Blender to go back to the models"); await v.away(h, "Blender out of sight"); assert.equal(v.owner(h), "0");
  ({ answer } = await say(call("blender_look"))); [p] = tools(await answered(answer.id)); assert.doesNotMatch(p.result, /Moon/, "what the person did in Blender is there");
  await go(`/blender/${encodeURIComponent((await blender()).open)}`); await v.onPage(h, "Blender on the page again");
});
it("projects are renamed, kept and opened again from the page", async () => {
  if (windowless || frames) await go(`/blender/${encodeURIComponent((await blender()).open)}`);
  const name = win.getByRole("textbox", { name: "Name of the project" }); await name.fill("Moon hut"); await name.press("Enter"); await until(async () => (await blender()).projects.some((p) => p.name === "Moon hut"), "the new name");
  await win.getByRole("button", { name: "Save a file or send it on" }).click(); await shot("menu"); await win.keyboard.press("Escape");
  await win.getByRole("button", { name: "Save and close Blender" }).click(); await win.getByText("This project isn't open in Blender").waitFor({ timeout: 30000 }); await shot("closed");
  await win.getByRole("button", { name: "Open in Blender" }).click(); await opened();
  if (windowless) return;
  // Leaving the page ends its live picture. Too many open ones would leave no connection for anything else.
  for (let i = 0; i < 8; i++) { await go("/blender"); await win.getByRole("link", { name: "Moon hut" }).click(); await win.locator(frames ? ".stage.live" : ".stage.live img").waitFor(); await win.waitForTimeout(150); }
  assert.ok(await Promise.race([blender(), new Promise((r) => setTimeout(() => r(null), 5000))]), "LocAI still answers");
  // A new chat starts with the project beside it.
  await win.getByRole("button", { name: "Ask a model" }).click(); await win.locator(".chat .stage.live").waitFor(); await shot("newchat");
  await go("/blender"); await win.getByRole("link", { name: "Moon hut" }).waitFor(); await win.waitForTimeout(400); await shot("list");
});
it("a scene from the 3D page goes on in Blender", async () => {
  const s = await api("POST", "scenes", { starter: (await api("GET", "scene-starters"))[0].id }); await go(`/3d/${s.id}`);
  await win.getByRole("button", { name: "Bring in or save a file" }).click(); await win.getByRole("button", { name: /^Blender/ }).click();
  await opened(); await until(async () => (await blender()).open, "the scene in Blender"); await win.waitForTimeout(3000); await shot("scene");
});
