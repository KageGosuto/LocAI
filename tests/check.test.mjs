// The check of the computer that comes before everything else, and the lights that go by it, in the real app.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openApp, skip } from "./browser-app.mjs";

test("nobody gets past the first check, and it isn't asked again", { skip, timeout: 120000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-check-"))), shots = process.env.LOCAI_SHOTS, errors = [];
  let live = await openApp(path.join(root, "data"), path.join(root, "profile"), {}, true), { win, api } = live;
  const shot = async (name) => { if (shots) await win.screenshot({ path: path.join(shots, `${name}.png`) }); };
  try {
    win.setDefaultTimeout(15000); win.on("pageerror", (e) => errors.push(e.message));
    await win.waitForSelector(".first .btn.main:enabled");
    await win.evaluate(() => { location.hash = "/create/image"; });
    assert.equal(await win.locator(".side").count(), 0, "another address doesn't get around it");
    assert.match(await win.locator(".first .facts").innerText(), /Processor[\s\S]*Memory[\s\S]*Graphics card[\s\S]*Free disk/); await shot("check");
    await win.getByRole("button", { name: "Continue" }).click(); await win.waitForSelector(".side");
    assert.ok((await api("GET", "status")).check);

    const rows = win.locator(".models > li"), light = rows.first().locator(".light"), tip = light.getByRole("tooltip"), all = await rows.count();
    assert.ok(all > 50); assert.ok(!(await tip.isVisible()));
    await light.hover(); await tip.waitFor(); assert.match(await tip.innerText(), /GB/); await shot("create-light");
    await win.mouse.move(0, 0); await light.focus(); await win.keyboard.press("Tab"); await win.keyboard.press("Shift+Tab"); await tip.waitFor();
    const levels = await rows.evaluateAll((l) => l.map((x) => ["good", "fair", "poor"].findIndex((k) => x.querySelector(".light").classList.contains(k))));
    assert.deepEqual(levels, [...levels].sort(), "the best ones for this computer come first");
    assert.equal(await win.locator(".models .terms").count(), all, "each one has its license");
    await win.getByLabel("Find a model").fill("openai"); assert.ok((await rows.count()) >= 1);
    assert.match(await rows.first().innerText(), /Online only/); assert.equal(await rows.first().getByRole("button").count(), 0); await shot("create-cloud");
    await win.getByLabel("Find a model").fill("flux.1 dev"); await rows.first().locator(".terms").hover(); await shot("create-license");
    for (const t of ["Video", "Speech", "Music", "Sound effects", "Speech to text"]) { await win.getByRole("tab", { name: t, exact: true }).click(); await win.waitForSelector(".models > li"); if (shots) await shot(`create-${t}`); }
    await api("PATCH", "settings", { theme: "dark" }); await win.getByRole("tab", { name: "Pictures" }).click(); await win.waitForTimeout(400); await shot("create-dark");
    await win.evaluate(() => { location.hash = "/settings"; }); await win.getByRole("button", { name: "Check this PC again" }).click(); await win.getByText("A good first choice").first().waitFor(); await win.getByText("Check this PC again").scrollIntoViewIfNeeded(); await shot("settings");
    assert.deepEqual(errors, []);
    await live.close();
    live = await openApp(path.join(root, "data"), path.join(root, "profile"), {}, true); ({ win } = live);
    await win.waitForSelector(".side"); assert.equal(await win.locator(".first").count(), 0);
  } finally { await live.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
});
