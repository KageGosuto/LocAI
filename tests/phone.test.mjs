// Pairs the app's pages with the real desktop app, chats through them and opens the screen. On Windows the phone also moves
// the real mouse and types into a window. Skipped where Electron, Chrome or a screen is missing.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { openApp, skip as noApp, until } from "./browser-app.mjs";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";
import { readLink } from "./fake-phone.mjs";
import { openPhone } from "./phone-page.mjs";

const skip = noApp || (!fs.existsSync("dist-phone/index.html") && "The phone interface isn't built. Run npm run build:phone"), win32 = process.platform === "win32";
const root = skip ? "" : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-phone-app-")));
const shots = process.env.SHOTS, shot = async (page, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
let live, app, win, api, phone, p, ref;

before(async () => {
  if (skip) return;
  const { startServer, kvSet } = await import("../dist-test/testing.mjs");
  const s = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" });
  kvSet("engine", mockEngine(path.join(root, "engine")).engine); kvSet("settings", { searchOtherApps: false });
  fs.writeFileSync(path.join(root, "mock.gguf"), tinyGguf());
  fs.mkdirSync(path.join(root, "Notes")); fs.writeFileSync(path.join(root, "Notes", "list.txt"), "milk\neggs");
  const h = { cookie: "locai=tok", "content-type": "application/json" }, base = `http://127.0.0.1:${s.port}/api/`;
  await fetch(`${base}models/file`, { method: "POST", headers: h, body: JSON.stringify({ path: path.join(root, "mock.gguf") }) });
  ref = `local:${(await (await fetch(`${base}models`, { headers: h })).json())[0].id}`;
  // Reuse the fixture’s temporary port after it closes. A real LocAI may be using 8790.
  kvSet("link", { port: s.port });
  await s.close();
  live = await openApp(path.join(root, "data"), path.join(root, "profile"), {});
  ({ app, win, api } = live);
  phone = await openPhone({ scale: shots ? 2 : 1 }); p = phone.page;
}, { timeout: 90000 });
after(async () => { await phone?.close(); await live?.close(); if (root) try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows may still hold a file. */ } }, { timeout: 30000 });

test("pairs by code, with a yes on the computer", { skip, timeout: 60000 }, async () => {
  await win.click('a[href="#/phone"]');
  await win.click("text=Let paired phones connect");
  await win.click("text=Add a phone");
  await win.waitForSelector(".qr svg");
  await shot(win, "pc-code");
  const link = (await win.evaluate(() => fetch("/api/phone/pair", { method: "POST" }).then((r) => r.json()))).link;
  // The part for connecting from anywhere loads inside the desktop app too.
  assert.match(readLink(link).far, /^[0-9a-f]{64}$/); assert.equal((await api("GET", "phone")).far.problem, "");
  await p.waitForSelector("text=Scan the code"); await shot(p, "phone-start");
  await p.click("text=Can't scan?"); await p.fill("textarea", link); await p.click("text=Connect >> nth=-1");
  const code = (await p.waitForSelector(".pair-code")).textContent();
  await win.waitForSelector("text=Let Pixel 9 in?");
  assert.equal(await win.textContent(".pair-code"), await code);
  await shot(p, "phone-code"); await shot(win, "pc-asks");
  await win.click("text=Also let it see and control the screen"); await win.click("text=Let it in >> nth=-1");
  await p.waitForSelector(".composer");
  await win.waitForSelector("text=Paired phones"); await shot(win, "pc-paired"); await shot(p, "phone-home");
});
test("chats with the computer's model, which reads and writes files there after a yes on the phone", { skip, timeout: 60000 }, async () => {
  await api("PATCH", "settings", { access: "edit", accessFolders: [path.join(root, "Notes")] });
  await p.click(".picker .btn"); await p.click(".picker [role=option]");
  const send = async (t) => { await p.fill(".composer textarea", t); await p.click(".composer >> text=Send"); };
  await send('call read_file {"path":"list.txt"}');
  await until(async () => (await p.locator(".tool.done").count()) === 1, "the file to be read");
  await p.locator(".composer >> text=Send").waitFor();
  await send('call write_file {"path":"new.txt","content":"from the phone"}');
  await p.click(".tool.waiting >> text=Allow >> nth=-1");
  // The file is there a moment before its text is.
  const made = path.join(root, "Notes", "new.txt");
  await until(() => fs.existsSync(made) && fs.readFileSync(made, "utf8") === "from the phone", "the file and its text");
  await p.locator(".composer >> text=Send").waitFor(); await shot(p, "phone-chat");
  await p.click(".composer .access"); await p.waitForSelector("text=Do this in LocAI on the computer.");
  await p.click('[aria-label="Chats"]'); await p.waitForSelector(".drawer .chats li"); await shot(p, "phone-chats");
  await p.click('.drawer [aria-label="Close"]');
});
test("shows the screen, and on Windows controls it", { skip, timeout: 90000 }, async () => {
  await p.click(".phone-bar >> text=Screen");
  await p.waitForSelector(".glass canvas:not([hidden])", { timeout: 30000 });
  const picture = () => p.evaluate(() => { const c = document.querySelector("canvas"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4000) n += d[i] + d[i + 1] + d[i + 2]; return { w: c.width, h: c.height, n }; });
  assert.ok((await picture()).w >= 640);
  await until(async () => (await picture()).n > 1000, "a picture that isn't black");
  // The sign on the computer.
  const sign = await until(() => app.windows().find((w) => w.url().startsWith("data:")), "the sign on the computer");
  assert.equal((await api("GET", "phone")).phones[0].watching, true);
  // What changes on the computer appears on the phone.
  await app.evaluate(({ BrowserWindow, screen }) => { const a = screen.getPrimaryDisplay().workArea; globalThis.pad = new BrowserWindow({ x: a.x, y: a.y, width: a.width, height: a.height, title: "Pad" }); return globalThis.pad.loadURL("data:text/html,<title>Pad</title><body style='margin:0;background:rgb(0,200,0)'><textarea autofocus style='width:100vw;height:100vh;border:0;background:rgb(0,200,0);font:30px sans-serif'></textarea>"); });
  await until(() => p.evaluate(() => { const c = document.querySelector("canvas"), [r, g, b] = c.getContext("2d").getImageData(c.width / 2, c.height * 0.8, 1, 1).data; return g > 150 && r < 90 && b < 90; }), "the green window");
  await shot(p, "phone-screen");
  if (win32) {
    const pad = app.windows().find((w) => w.url().includes("Pad")), box = await p.locator(".glass").boundingBox(), c = await p.locator("canvas").boundingBox(), middle = [c.x + c.width / 2, c.y + c.height / 2];
    await p.click('footer >> text=Touchpad');
    await p.touchscreen.tap(...middle);
    await until(() => app.evaluate(({ screen }) => { const q = screen.getCursorScreenPoint(), b = screen.getPrimaryDisplay().bounds; return Math.abs(q.x - b.width / 2) < 8 && Math.abs(q.y - b.height / 2) < 8; }), "the pointer in the middle");
    await p.click("footer >> text=Keyboard");
    const text = () => pad.evaluate(() => document.querySelector("textarea").value);
    await p.keyboard.type("Hello from the phone"); await p.keyboard.insertText(" é漢👍");
    await until(async () => (await text()) === "Hello from the phone é漢👍", "the text").catch(async (e) => { throw new Error(`${e.message}, got ${JSON.stringify(await text())}`); });
    await p.keyboard.press("Backspace");
    await until(async () => (await text()) === "Hello from the phone é漢", "a deleted letter");
    await p.click(".hotkeys >> text=Ctrl"); await p.keyboard.type("a"); await p.click(".hotkeys >> text=Del");
    await until(async () => (await text()) === "", "Ctrl+A and Delete");
    await p.click('footer >> text=Direct touch');
    void box;
  } else assert.ok(await p.isVisible("text=You can only look."));
  await app.evaluate(() => globalThis.pad.destroy());
  await sign.evaluate(() => 0).catch(() => {});
  // The Stop button ends it and keeps it off.
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith("data:") && x.getTitle() === "LocAI"); const [width, height] = w.getContentSize(); for (const type of ["mouseDown", "mouseUp"]) w.webContents.sendInputEvent({ type, x: width - 34, y: height / 2, button: "left", clickCount: 1 }); });
  await p.waitForSelector("text=Screen control was stopped on the computer.");
  assert.equal((await api("GET", "phone")).phones[0].screen, false);
  await until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length === 1), "the sign to go");
  await p.click("text=Back to chats");
});
test("the app notices when the link goes away and comes back", { skip, timeout: 60000 }, async () => {
  await api("PUT", "phone", { on: false });
  await p.waitForSelector("text=Connecting to >> text=again");
  await api("PUT", "phone", { on: true });
  await p.waitForSelector(".offline", { state: "detached" });
  await p.waitForSelector(".composer");
});
test("removing the phone on the computer locks it out", { skip, timeout: 30000 }, async () => {
  await win.click('[aria-label="Remove Pixel 9"]'); await win.click("dialog >> text=Remove >> nth=-1");
  await win.waitForSelector("text=No phone is paired");
  const { page } = phone;
  await page.waitForSelector("text=no longer knows this phone"); await shot(page, "phone-removed");
  assert.deepEqual(phone.errors.filter((e) => !/Failed to load resource/.test(e)), []);
});
