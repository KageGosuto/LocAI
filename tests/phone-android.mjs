// Installs the real app in an Android emulator, pairs it with the real desktop app on this machine, chats, opens the screen
// and checks the lock. Needs a running emulator and a debug build, whose pages can be driven from here.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { _android } from "playwright-core";
import { openApp, until } from "./browser-app.mjs";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";

const adb = (...a) => execFileSync("adb", a, { maxBuffer: 5e7 }), sh = (c) => adb("shell", c).toString(), pkg = "app.locai.phone", out = process.env.SHOTS || "shots";
fs.mkdirSync(out, { recursive: true });
const shot = (n) => fs.writeFileSync(path.join(out, `${n}.png`), adb("exec-out", "screencap", "-p"));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "locai-android-")), step = (t) => console.log(`- ${t}`);
// This one does use the public relays.
process.env.LOCAI_RELAY = "";
let live;
try {
  const { startServer, kvSet } = await import("../dist-test/testing.mjs");
  const s = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" });
  kvSet("engine", mockEngine(path.join(root, "engine")).engine); kvSet("settings", { searchOtherApps: false });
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
  const pages = async () => { const v = await device.webView({ pkg }, { timeout: 60000 }), p = await v.page(); p.setDefaultTimeout(45000); return p; };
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
  console.log("Passed.");
} catch (e) { console.error(e); try { shot("failed"); } catch { /* No emulator. */ } try { console.log(sh("logcat -d -t 400 *:W | grep -iE 'locai|AndroidRuntime|chromium' | tail -60")); } catch { /* Nothing to show. */ } process.exitCode = 1; }
await live?.close(); process.exit();
