// Installs the real app in an Android emulator, pairs it with the real desktop app on this machine, chats, opens the screen
// and checks the lock. Needs a running emulator and a debug build, whose pages can be driven from here.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { _android } from "playwright-core";
import { openApp, until } from "./browser-app.mjs";
import { mockHub } from "./mock-hub.mjs";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";

const adb = (...a) => execFileSync("adb", a, { maxBuffer: 5e7 }), sh = (c) => adb("shell", c).toString(), pkg = "app.locai.phone", out = process.env.SHOTS || "shots";
fs.mkdirSync(out, { recursive: true });
const shot = (n) => fs.writeFileSync(path.join(out, `${n}.png`), adb("exec-out", "screencap", "-p"));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "locai-android-")), step = (t) => console.log(`- ${t}`), wait = (ms) => new Promise((r) => setTimeout(r, ms));
// This one does use the public relays.
process.env.LOCAI_RELAY = "";
let live;
try {
  const { startServer, kvSet } = await import("../dist-test/testing.mjs");
  const s = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" });
  kvSet("engine", mockEngine(path.join(root, "engine")).engine); fs.mkdirSync(path.join(root, "hub/acme/Tiny-GGUF"), { recursive: true }); fs.writeFileSync(path.join(root, "hub/acme/Tiny-GGUF/tiny-Q4_K_M.gguf"), tinyGguf());
  kvSet("settings", { searchOtherApps: false, hfEndpoint: (await mockHub(path.join(root, "hub"))).url });
  fs.writeFileSync(path.join(root, "mock.gguf"), tinyGguf()); fs.mkdirSync(path.join(root, "Notes"));
  await fetch(`http://127.0.0.1:${s.port}/api/models/file`, { method: "POST", headers: { cookie: "locai=tok", "content-type": "application/json" }, body: JSON.stringify({ path: path.join(root, "mock.gguf") }) });
  await s.close();
  live = await openApp(path.join(root, "data"), path.join(root, "profile"), {});
  const { app, api } = live;
  await api("PATCH", "settings", { access: "edit", accessFolders: [path.join(root, "Notes")] });
  await api("PUT", "phone", { on: true });
  // No address in this code leads here, so the phone has to come in over the internet, through iroh's public servers.
  await until(async () => (await api("GET", "phone")).far.ready, "a relay to answer", 60000);
  const { link } = await api("POST", "phone/pair"), j = JSON.parse(Buffer.from(link.slice(7), "base64url"));
  const code = `LOCAI1.${Buffer.from(JSON.stringify({ ...j, a: ["10.99.99.99"] })).toString("base64url")}`;

  adb("install", "-r", "android/app/build/outputs/apk/debug/app-debug.apk");
  const start = () => sh(`am start -W -n ${pkg}/.MainActivity`);
  start();
  const [device] = await _android.devices();
  const pages = async () => {
    // Right after a restart the list can still lead to the page of the app that has ended, so one counts once it stays open.
    for (let i = 0; i < 12; i++) try {
      const v = await device.webView({ pkg }, { timeout: 60000 }), p = await Promise.race([v.page(), wait(10000).then(() => null)]);
      await wait(2000); if (p && !p.isClosed()) { p.setDefaultTimeout(45000); return p; }
    } catch { await wait(1000); }
    throw new Error("The app shows no page.");
  };
  let p = await pages();
  step(`Android ${sh("getprop ro.build.version.release").trim()}, ${await p.evaluate(() => navigator.userAgent.match(/Chrome\/\S+/)[0])}`);
  await p.waitForSelector("text=Scan the code"); shot("1-start");
  await p.click("text=Can't scan?"); await p.fill("textarea", code); await p.click("text=Connect >> nth=-1");
  const number = (await p.waitForSelector(".pair-code")).textContent();
  const { asking } = await until(async () => { const x = await api("GET", "phone"); return x.asking && x; }, "the question on the computer", 40000);
  assert.equal((await number).replace(" ", ""), asking.code); shot("2-code");
  await api("POST", "phone/answer", { ok: true, screen: true, code: asking.code });
  await p.waitForSelector(".composer"); assert.equal((await api("GET", "phone")).phones[0].far, true); step(`paired over the internet as ${asking.name}`); shot("3-home");

  await p.click(".picker .btn"); await p.click(".picker [role=option]");
  await p.fill(".composer textarea", 'call write_file {"path":"new.txt","content":"from the phone"}'); await p.click(".composer >> text=Send");
  await p.click(".tool.waiting >> text=Allow >> nth=-1");
  await until(() => fs.existsSync(path.join(root, "Notes", "new.txt")), "the file");
  await p.waitForSelector(".tool.done"); step("a model wrote a file on the computer after a yes on the phone"); shot("4-chat");

  // Godot, live from the computer through the app's own connection.
  await p.fill(".composer textarea", 'call game_open {"name":"Moss","start":"2d"}\ncall game_add {"type":"Label","name":"Hello","properties":{"text":"Hello from Moss","position":[300,200]}}'); await p.click(".composer >> text=Send");
  await p.click(".live-now"); await p.click(".watch >> text=Answer"); await p.click(".tool.waiting >> text=Allow for this answer"); await p.click(".live-now");
  await p.waitForSelector(".watch canvas:not([hidden])", { timeout: 90000 });
  await until(() => p.evaluate(() => { const c = document.querySelector("canvas"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data, seen = new Set(); for (let i = 0; i < d.length; i += 4004) seen.add(`${d[i]},${d[i + 1]},${d[i + 2]}`); return c.width > 600 && seen.size > 5; }), "a picture of Godot", 40000);
  shot("5-godot");
  assert.equal(await p.evaluate(() => fetch("/api/programs/godot/take", { method: "POST", body: "{}" }).then((r) => r.status)), 403);
  await until(async () => !(await api("GET", "godot")).state.run, "the model to finish in Godot", 60000);
  await api("POST", "godot/close"); await p.waitForSelector("text=Godot isn't open on the computer"); step("the phone watches Godot live and can't take it over");
  await p.click('[aria-label="Back to chats"]');

  // TEMPORARY: looks for the press of Back that was missed once.
  if (process.env.HUNT) {
    const model = path.join(root, "data/models/acme/Tiny-GGUF/tiny-Q4_K_M.gguf"), shown = () => sh("dumpsys input_method").match(/mInputShown=\w+/)?.[0], look = async (n) => { console.log(`LOOK ${n} ${adb("exec-out", "screencap", "-p").length}`); };
    await p.evaluate(() => { window.heard = []; const at = () => Math.round(performance.now()); const f = window.native.onmessage; window.native.onmessage = (e) => { if (/"back"/.test(String(e.data).slice(0, 80))) window.heard.push(`${at()} back, open: ${document.querySelectorAll("dialog[open]").length}`); return f(e); }; for (const t of ["keydown", "cancel", "close", "focusin", "click"]) document.addEventListener(t, (e) => window.heard.push(`${at()} ${t} ${e.key || ""} ${e.target.tagName} ${e.target.ariaLabel || ""}`), true); });
    let missed = 0;
    for (let i = 0; i < 30; i++) {
      const way = ["as in the failed run", "typing first", "typing, keyboard up"][i % 3];
      await p.evaluate(() => { window.heard = []; });
      if (i % 3) { const b = await p.locator(".composer textarea").boundingBox(), k = await p.evaluate(() => devicePixelRatio), top = Number(sh("dumpsys window").match(/statusBars.*?frame=\[0,0\]\[\d+,(\d+)\]/)?.[1] || 0); sh(`input tap ${Math.round((b.x + b.width / 2) * k)} ${Math.round((b.y + b.height / 2) * k) + top}`); if (i % 3 === 2) await until(() => /true/.test(shown() || ""), "the keyboard", 5000).catch(() => {}); }
      const before = shown();
      await p.click('[aria-label="Chats"]'); await p.click(".manage a"); await p.click('[role=tab] >> text="Hugging Face"');
      await p.click("text=See versions"); await p.click("dialog >> text=Download"); await until(() => fs.existsSync(model), "the model", 40000);
      await p.click("[role=tab] >> text=On this computer"); await p.waitForSelector('[aria-label^="Delete acme"]'); shot("hunt");
      await p.click('[aria-label^="Delete acme"]'); sh("input keyevent KEYCODE_BACK");
      const ok = await p.waitForSelector("dialog", { state: "detached", timeout: 5000 }).then(() => true, () => false);
      if (!ok || i < 3) console.log(`HUNT ${i} ${way}: ${ok ? "closed" : "MISSED"}. Keyboard before ${before}, after ${shown()}. Heard ${JSON.stringify((await p.evaluate(() => window.heard)).slice(-9))}`);
      if (!ok) { missed++; await look(`missed-${i}`); shot(`missed-${i}`); console.log(sh("logcat -d -t 300 | grep -iE 'back|ime|input|focus|anr' | tail -25")); sh("input keyevent KEYCODE_BACK"); await p.waitForSelector("dialog", { state: "detached", timeout: 5000 }).then(() => console.log("the second press closed it"), () => console.log("the second press didn't either")); if (await p.locator("dialog").count()) await p.click("dialog >> text=Keep it"); }
      await p.click('[aria-label^="Delete acme"]'); await p.click("dialog >> text=Delete model"); await until(() => !fs.existsSync(model), "the model to go", 40000);
      await p.click('[aria-label="Back to chats"]'); await p.waitForSelector(".composer textarea");
    }
    console.log(`HUNT over, ${missed} of 30 missed`);
  }

  // The computer gets a model and deletes it again, both from the phone.
  await p.click('[aria-label="Chats"]'); await p.click(".manage a"); await p.click('[role=tab] >> text="Hugging Face"');
  await p.click("text=See versions"); await p.click("dialog >> text=Download");
  const model = path.join(root, "data/models/acme/Tiny-GGUF/tiny-Q4_K_M.gguf"); await until(() => fs.existsSync(model), "the model on the computer", 40000);
  await p.click("[role=tab] >> text=On this computer"); await p.waitForSelector('[aria-label^="Delete acme"]'); shot("5-models");
  // Back closes the question, however soon after it opened. Android's own keyboard would take the first press if it were open.
  await p.evaluate(() => { window.heard = []; window.native.addEventListener?.("message", (e) => window.heard.push(String(e.data).slice(0, 60))); for (const t of ["keydown", "cancel", "close"]) document.addEventListener(t, (e) => window.heard.push(`${t} ${e.key || ""}`), true); });
  let missed = 0;
  for (let i = 0; i < 12; i++) {
    await p.evaluate(() => { window.heard = []; }); await p.click('[aria-label^="Delete acme"]'); if (i % 3 === 2) await wait(700);
    sh("input keyevent KEYCODE_BACK");
    await p.waitForSelector("dialog", { state: "detached", timeout: 8000 }).catch(async () => {
      missed++; shot(`back-missed-${i}`);
      console.log(`Back ${i} was missed. The page heard ${JSON.stringify(await p.evaluate(() => window.heard))}. ${sh("dumpsys input_method").match(/mInputShown=\w+/)?.[0]}. ${sh("dumpsys window windows").match(/mCurrentFocus.*/)?.[0]}`);
      sh("input keyevent KEYCODE_BACK"); await p.waitForSelector("dialog", { state: "detached", timeout: 8000 }); console.log("The second press closed it.");
    });
    assert.ok(await p.isVisible(".phone-models"), `Back ${i} stays on the page`);
  }
  assert.equal(missed, 0, "each press of Back closes the question");
    assert.ok(fs.existsSync(model), "Back keeps the model");
  await p.click('[aria-label^="Delete acme"]'); await p.click("dialog >> text=Delete model"); await until(() => !fs.existsSync(model), "the model to go", 40000);
  step("the phone puts a model on the computer and deletes it"); await p.click('[aria-label="Back to chats"]');

  await app.evaluate(({ BrowserWindow, screen }) => { const a = screen.getPrimaryDisplay().workArea; const w = new BrowserWindow({ ...a, title: "Pad" }); return w.loadURL("data:text/html,<body style='background:rgb(0,200,0);font:60px sans-serif'>The computer's screen"); });
  await p.click(".phone-bar >> text=Screen");
  await p.waitForSelector(".glass canvas:not([hidden])");
  await until(() => p.evaluate(() => { const c = document.querySelector("canvas"), [r, g, b] = c.getContext("2d").getImageData(c.width / 2, c.height * 0.8, 1, 1).data; return g > 150 && r < 90 && b < 90; }), "the green window", 40000);
  await new Promise((r) => setTimeout(r, 1500)); step("the computer's screen shows on the phone"); shot("6-screen");
  sh("input keyevent KEYCODE_HOME");
  await until(async () => !(await api("GET", "phone")).phones[0].watching, "the screen to close in the background"); step("the screen closes when the app is left");

  // With a PIN on the phone, the app asks for it when it opens again.
  sh("locksettings set-pin 1234"); sh(`am force-stop ${pkg}`); start();
  await until(() => /Open LocAI|BiometricPrompt|ConfirmDeviceCredential|ConfirmLock/i.test(sh("dumpsys window windows")), "the lock", 30000);
  await new Promise((r) => setTimeout(r, 3000)); shot("7-lock");
  sh("input text 1234"); sh("input keyevent 66");
  await until(() => !sh("dumpsys window windows").split("\n").some((l) => /mCurrentFocus|BiometricPrompt/i.test(l) && /BiometricPrompt|ConfirmDeviceCredential|ConfirmLock/i.test(l)), "the lock to open", 30000);
  sh("locksettings clear --old 1234");
  p = await pages(); await p.waitForSelector(".composer"); step("the PIN opens the app, which connects by itself"); shot("8-again");

  await api("DELETE", `phone/${(await api("GET", "phone")).phones[0].id}`);
  await p.waitForSelector("text=no longer knows this phone", { timeout: 30000 });
  step("a removed phone is locked out"); shot("9-removed");

  // The app updates itself from a made-up release page, which the emulator reaches on its own port.
  if (process.env.NEWER_APP) {
    const b = fs.readFileSync(process.env.NEWER_APP), name = "LocAI-99.0.0-android.apk", asked = [];
    const web = http.createServer((q, r) => { asked.push(q.url); if (q.url === "/latest/download/latest.json") r.end(JSON.stringify({ version: "99.0.0", android: { name, size: b.length, sha256: createHash("sha256").update(b).digest("hex") } })); else if (q.url === `/download/v99.0.0/${name}`) { r.writeHead(200, { "content-length": b.length }); r.end(b); } else { r.writeHead(404); r.end(); } });
    await new Promise((ok) => web.listen(0, "127.0.0.1", ok)); adb("reverse", "tcp:8791", `tcp:${web.address().port}`);
    const number = () => sh(`dumpsys package ${pkg}`).match(/versionCode=(\d+)/)?.[1]; assert.notEqual(number(), "99000000");
    sh(`appops set ${pkg} REQUEST_INSTALL_PACKAGES allow`);
    // The page of the app that was ended can still be on the list for a moment.
    sh(`am force-stop ${pkg}`); await until(() => p.isClosed(), "the old page to go"); sh(`am start -W -n ${pkg}/.MainActivity --es updates http://127.0.0.1:8791`);
    p = await pages(); await p.waitForSelector("text=App version 99.0.0 is out").catch(async (e) => { console.log(`Asked for: ${asked}. The page says: ${await p.textContent("body").catch(String)}`); throw e; }); shot("10-update"); await p.click(".live-now >> text=Update >> nth=-1");
    // Android may ask. Its button is pressed where it is on the screen.
    let asks = false;
    await until(async () => {
      if (number() === "99000000") return true;
      if (sh("dumpsys window windows").match(/packageinstaller/i)) try {
        const x = sh("uiautomator dump /sdcard/w.xml >/dev/null 2>&1; cat /sdcard/w.xml").match(/text="(?:Update|Install|UPDATE|INSTALL)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
        if (x) { if (!asks) shot("11-android-asks"); asks = true; sh(`input tap ${(+x[1] + +x[3]) >> 1} ${(+x[2] + +x[4]) >> 1}`); }
      } catch { /* The screen was changing. */ }
      await new Promise((r) => setTimeout(r, 1000));
    }, `the update, after ${asked}`, 120000);
    step(`the app updated itself${asks ? " after a yes to Android" : " without a question"}`);
    await until(() => p.isClosed(), "the old page to go"); start(); p = await pages(); await p.waitForSelector("text=no longer knows this phone", { timeout: 60000 }); step("and kept what it knew"); shot("12-updated"); web.close();
  }
  console.log("Passed.");
} catch (e) { console.error(e); try { shot("failed"); } catch { /* No emulator. */ } try { console.log(sh("logcat -d -t 400 *:W | grep -iE 'locai|AndroidRuntime|chromium' | tail -60")); } catch { /* Nothing to show. */ } process.exitCode = 1; }
await live?.close(); process.exit();
