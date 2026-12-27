// Gets and deletes models on the computer from the app's pages, against the real desktop app and stand-ins for the model sites.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { openApp, skip as noApp, until } from "./browser-app.mjs";
import { mockHub } from "./mock-hub.mjs";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";
import { mockMagnitude } from "./mock-magnitude.mjs";
import { openPhone } from "./phone-page.mjs";

const skip = noApp || (!fs.existsSync("dist-phone/index.html") && "The phone interface isn't built. Run npm run build:phone");
const root = skip ? "" : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-phone-models-")));
const shots = process.env.SHOTS, shot = async (page, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
const it = (name, f) => test(name, { skip, timeout: 90000 }, f), tab = (n) => p.click(`[role=tab] >> text="${n}"`);
let live, win, api, phone, p, hub, web, maker;

before(async () => {
  if (skip) return;
  const { startServer, kvSet, makers, hostName } = await import("../dist-test/testing.mjs");
  const put = (repo, file, data) => { const f = path.join(root, "hub", repo, file); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
  put("acme/Tiny-GGUF", "tiny-Q4_K_M.gguf", tinyGguf());
  maker = makers.find((m) => m.kind === "speech" && !m.held);
  for (const f of maker.files) put(f.repo, f.path, Buffer.concat([Buffer.from("GGUF"), Buffer.alloc(50000, 7)]));
  hub = await mockHub(path.join(root, "hub"));
  const mag = hostName() && mockMagnitude(path.join(root, "mock"), hostName());
  web = http.createServer((q, r) => {
    if (q.url === "/file") return r.end(fs.readFileSync(mag.archive));
    if (!mag || !q.url.includes("magnitude")) return r.end("[]");
    const data = fs.readFileSync(mag.archive);
    r.end(JSON.stringify([{ tag_name: "@magnitudedev/cli@1.2.3", assets: [{ name: mag.name, size: data.length, digest: `sha256:${createHash("sha256").update(data).digest("hex")}`, browser_download_url: `http://127.0.0.1:${web.address().port}/file` }] }]));
  });
  await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
  process.env.LOCAI_MAGNITUDE_RELEASES = `http://127.0.0.1:${web.address().port}/magnitude`; process.env.LOCAI_PROGRAM_RELEASES = `http://127.0.0.1:${web.address().port}`;
  const s = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" });
  kvSet("engine", mockEngine(path.join(root, "engine")).engine); kvSet("settings", { searchOtherApps: false, hfEndpoint: hub.url });
  fs.writeFileSync(path.join(root, "mock.gguf"), tinyGguf());
  await fetch(`http://127.0.0.1:${s.port}/api/models/file`, { method: "POST", headers: { cookie: "locai=tok", "content-type": "application/json" }, body: JSON.stringify({ path: path.join(root, "mock.gguf") }) });
  // Reuse the fixture’s temporary port after it closes. A real LocAI may be using 8790.
  kvSet("link", { port: s.port });
  await s.close();
  live = await openApp(path.join(root, "data"), path.join(root, "profile"), {});
  ({ win, api } = live);
  phone = await openPhone({ scale: shots ? 2 : 1 }); p = phone.page; p.setDefaultTimeout(20000);
  await api("PUT", "phone", { on: true });
  const { link } = await api("POST", "phone/pair");
  await p.click("text=Can't scan?"); await p.fill("textarea", link); await p.click("text=Connect >> nth=-1");
  const { asking } = await until(async () => { const x = await api("GET", "phone"); return x.asking && x; }, "the phone to ask");
  await api("POST", "phone/answer", { ok: true, screen: false, code: asking.code });
  await p.waitForSelector(".composer");
}, { timeout: 120000 });
after(async () => { await phone?.close(); await live?.close(); hub?.close(); web?.close(); if (root) try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 }); } catch { /* Windows may still hold a file. */ } }, { timeout: 60000 });

it("a chat model from Hugging Face is put on the computer and deleted again", async () => {
  await p.click('[aria-label="Chats"]'); await shot(p, "models-menu"); await p.click(".manage a");
  await p.waitForSelector("text=can only be deleted at the computer"); await p.waitForSelector(".phone-bar >> text=free");
  assert.equal(await p.locator("text=/^(Load|Train|Remove from list|Check tools)$/").count(), 0); await shot(p, "models-mine");
  await tab("Hugging Face"); await p.waitForSelector("text=acme/Tiny-GGUF"); await shot(p, "models-find");
  await p.click("li:has-text('acme/Tiny-GGUF') >> text=See versions"); await p.waitForSelector("dialog >> text=Suggested"); await shot(p, "models-versions");
  // The phone's back button closes the dialog and stays on the page.
  await phone.say({ t: "back" }); await p.waitForSelector("dialog", { state: "detached" }); assert.ok(await p.isVisible(".phone-models"));
  await p.click("li:has-text('acme/Tiny-GGUF') >> text=See versions"); await p.click("dialog >> text=Download");
  const file = path.join(root, "data", "models", "acme", "Tiny-GGUF", "tiny-Q4_K_M.gguf");
  await until(() => fs.existsSync(file), "the model on the computer"); await p.waitForSelector(".downloads >> text=Downloaded"); await shot(p, "models-got");
  await p.click("[role=tab] >> text=On this computer"); await p.click('[aria-label^="Delete acme/Tiny-GGUF"]'); await p.waitForSelector("dialog >> text=will be removed from this computer"); await shot(p, "models-delete");
  await p.click("dialog >> text=Delete model"); await until(() => !fs.existsSync(file), "the model to go"); await p.waitForSelector('[aria-label^="Delete acme"]', { state: "detached" });
});
it("one of the best models for the PC is put there and deleted again", async () => {
  if (!(await api("GET", "status")).best) return;
  await tab("Best for this PC"); await p.waitForSelector("text=Smart 9B", { timeout: 60000 }); await shot(p, "models-best");
  await p.click('[aria-label^="Get Quick 2B"]'); await p.waitForSelector('[aria-label="Delete Quick 2B"]', { timeout: 30000 });
  assert.ok((await api("GET", "models")).some((m) => m.source === "Magnitude"));
  await p.click('[aria-label="Delete Quick 2B"]'); await p.click("dialog >> text=Delete model"); await p.waitForSelector('[aria-label^="Get Quick 2B"]');
  assert.ok(!(await api("GET", "models")).some((m) => m.source === "Magnitude"));
});
it("a model of the Create page is put there and deleted again", async () => {
  await tab("Pictures, video and sound"); await p.waitForSelector(".models .light"); await shot(p, "models-make");
  await tab("Speech"); await p.fill('[aria-label="Find a model"]', maker.name); await p.click(`[aria-label="Get ${maker.name}"]`);
  await p.click(`[aria-label="Delete ${maker.name}"]`); await shot(p, "models-make-delete");
  const here = async () => (await api("GET", "create")).makers.find((m) => m.id === maker.id).here; assert.ok(await here());
  await p.click("dialog >> text=Delete model"); await p.waitForSelector(`[aria-label="Get ${maker.name}"]`); assert.ok(!(await here()));
  const wide = await p.evaluate(() => [...document.querySelectorAll(".phone-models .page > *, .phone-models .rows > li > *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).length); assert.equal(wide, 0, "nothing sticks out of the screen");
});
it("the computer can turn this off for a phone", async () => {
  await win.click('a[href="#/phone"]'); await win.waitForSelector('.switch >> text="Get and delete models"'); await shot(win, "models-pc"); await win.click('.switch >> text="Get and delete models"');
  await p.waitForSelector("text=This is off for this phone"); await shot(p, "models-off");
  await win.click('.switch >> text="Get and delete models"'); await p.waitForSelector(".phone-models .page");
  await phone.say({ t: "back" }); await p.waitForSelector(".composer");
  await p.click(".picker .btn"); await p.click("text=Get more models"); await p.waitForSelector(".phone-models .page");
  assert.deepEqual(phone.errors.filter((e) => !/Failed to load resource/.test(e)), []);
});
