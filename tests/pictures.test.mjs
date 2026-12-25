// Opens the real desktop app and lets an answer try every way to load a picture from the internet.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openApp, skip } from "./browser-app.mjs";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";

test("an answer can't load anything from the internet", { skip, timeout: 90000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-pictures-")));
  const { startServer, kvSet } = await import("../dist-test/testing.mjs"), first = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "t" });
  const llm = mockEngine(path.join(root, "engine")); kvSet("engine", llm.engine); kvSet("settings", { searchOtherApps: false }); fs.writeFileSync(path.join(root, "mock.gguf"), tinyGguf()); await first.close();
  const { win, api, close } = await openApp(path.join(root, "data"), path.join(root, "profile"), {});
  try {
    await api("POST", "models/file", { path: path.join(root, "mock.gguf") }); const c = await api("POST", "chats", { model: `local:${(await api("GET", "models"))[0].id}` });
    const at = (n) => `https://leak.example/${n}`, asked = []; win.on("request", (r) => asked.push(r.url()));
    await api("POST", `chats/${c.id}/send`, { text: `say
![one](${at("a")})

<img srcset="${at("b")} 1x" alt="two"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" srcset="${at("c")} 2x">

<p style="background:url(${at("d")})">three</p><p style="background:u\\72l(${at("e")})">four</p><p style="background:image-set('${at("f")}' 1x)">five</p>

<table background="${at("g")}"><tr><td background="${at("h")}">six</td></tr></table>

<svg width="20" height="20"><image href="${at("i")}" width="9" height="9"/><image xlink:href="${at("j")}" width="9" height="9"/><rect width="9" height="9" fill="url(${at("k")}#x)" filter="url(${at("l")}#x)"/><filter id="f"><feImage href="${at("m")}"/></filter><style>rect{fill:url(${at("n")})}</style></svg>

<style>p{background:url(${at("o")})}</style><video poster="${at("p")}"></video>

$\\frac{1}{2}$ and the end.` });
    await win.evaluate((id) => { location.hash = `#/chat/${id}`; }, c.id); await win.waitForSelector("text=and the end."); await win.waitForSelector(".katex"); await win.waitForTimeout(1500);
    assert.deepEqual(asked.filter((v) => v.includes("leak.example")), []);
    // The window's own rule would stop these too, so the answer itself is checked as well.
    const left = await win.evaluate(() => [...document.querySelectorAll(".msg:not(.user) *")].flatMap((n) => [...n.attributes].filter((a) => a.value.includes("leak.example") && !(n.tagName === "A" && a.name === "href")).map((a) => `${n.tagName} ${a.name}`)));
    assert.deepEqual(left, []); assert.match(await win.evaluate(async () => (await fetch("/")).headers.get("content-security-policy")), /img-src 'self' data: blob:;/); assert.ok(await win.evaluate(() => [...document.querySelectorAll(".katex [style]")].length), "formulas keep their layout");
  } finally { await close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});
