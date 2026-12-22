// Lets the stand-in model use real programs on Windows: a small window with a button, boxes and a menu, and Notepad.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { openApp, skip as noApp, until } from "./browser-app.mjs";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";

const skip = process.platform !== "win32" ? "Only on Windows" : noApp;
const root = skip ? "" : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-hands-")));
const shots = process.env.SHOTS;
let live, api, ref, chat, form;
const call = (n, a = {}) => `call ${n} ${JSON.stringify(a)}`;
/** Sends calls, says yes to every question, and returns the finished tool parts. */
async function use(text, fresh = true) {
  if (fresh) chat = (await api("POST", "chats", { model: ref })).id;
  const { answer } = await api("POST", `chats/${chat}/send`, { text: Array.isArray(text) ? text.join("\n") : text });
  const m = await until(async () => { const c = await api("GET", `chats/${chat}`); return !c.run && c.messages.find((x) => x.id === answer.id); }, "the answer", 120000);
  const parts = m.parts.filter((p) => p.type === "tool");
  console.log(parts.map((p) => `${p.name} ${p.args}: ${p.status}\n${p.result}`).join("\n\n"));
  return parts;
}
const numberOf = (text, name) => { const m = text.match(new RegExp(`\\[(\\d+)\\] [a-z ]+ "${name}"`)); assert.ok(m, `${name} is in\n${text}`); return Number(m[1]); };
const script = `
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$f = New-Object Windows.Forms.Form -Property @{ Text = 'Test form'; Width = 500; Height = 420; StartPosition = 'Manual'; Left = 200; Top = 80 }
$m = New-Object Windows.Forms.MenuStrip; $e = $m.Items.Add('Tools'); $r = $e.DropDownItems.Add('Rename it'); $r.Add_Click({ $f.Text = 'Renamed form' }); $f.Controls.Add($m)
$l = New-Object Windows.Forms.Label -Property @{ Text = 'Your name'; Left = 20; Top = 50 }; $f.Controls.Add($l)
$t = New-Object Windows.Forms.TextBox -Property @{ AccessibleName = 'Name'; Left = 20; Top = 80; Width = 300; Text = 'old' }; $f.Controls.Add($t)
$p = New-Object Windows.Forms.TextBox -Property @{ AccessibleName = 'Secret'; Left = 20; Top = 120; Width = 300; UseSystemPasswordChar = $true; Text = 'hunter2' }; $f.Controls.Add($p)
$c = New-Object Windows.Forms.CheckBox -Property @{ Text = 'Agree'; Left = 20; Top = 160 }; $f.Controls.Add($c)
$b = New-Object Windows.Forms.Button -Property @{ Text = 'Greet'; Left = 20; Top = 200 }; $b.Add_Click({ $l.Text = "Hi $($t.Text)" }); $f.Controls.Add($b)
$x = New-Object Windows.Forms.ListBox -Property @{ AccessibleName = 'Numbers'; Left = 340; Top = 50; Height = 120; Width = 120 }; 1..60 | ForEach-Object { [void]$x.Items.Add("Row $_") }; $f.Controls.Add($x)
[void]$f.ShowDialog()`;

before(async () => {
  if (skip) return;
  const { startServer, kvSet } = await import("../dist-test/testing.mjs");
  const s = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" });
  const llm = mockEngine(path.join(root, "engine")); kvSet("engine", llm.engine); kvSet("settings", { searchOtherApps: false });
  fs.writeFileSync(path.join(root, "mock.gguf"), tinyGguf());
  const h = { cookie: "locai=tok", "content-type": "application/json" }, base = `http://127.0.0.1:${s.port}/api/`;
  await fetch(`${base}models/file`, { method: "POST", headers: h, body: JSON.stringify({ path: path.join(root, "mock.gguf") }) });
  ref = `local:${(await (await fetch(`${base}models`, { headers: h })).json())[0].id}`;
  await s.close();
  live = await openApp(path.join(root, "data"), path.join(root, "profile"), {});
  api = live.api;
  await api("PATCH", "settings", { access: "full", screenAccess: true, accessAsk: "never" });
  fs.writeFileSync(path.join(root, "form.ps1"), script);
  form = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-STA", "-WindowStyle", "Hidden", "-File", path.join(root, "form.ps1")], { stdio: "ignore" });
}, { timeout: 120000 });
after(async () => {
  if (skip) return;
  form?.kill(); await live?.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); setTimeout(() => process.exit(), 300).unref();
});

test("reads a window, fills it in and presses its button", { skip, timeout: 180000 }, async () => {
  assert.equal((await api("GET", "status")).screenReady, true);
  let look;
  await until(async () => { [look] = await use(call("screen_look", { window: "Test form" })); return look.status === "done"; }, "the form", 60000);
  const see = look.result;
  assert.match(see, /"Name": old/); assert.doesNotMatch(see, /hunter2/); assert.match(see, /"Agree" \(off\)/);
  const r = await use([call("screen_type", { ref: numberOf(see, "Name"), text: "Zoë 你好", replace: true }), call("screen_click", { ref: numberOf(see, "Agree") }), call("screen_click", { ref: numberOf(see, "Greet") })], false);
  assert.match(r[2]?.result || r[0].result, /"Agree" \(on\)/); assert.match(r[2].result, /Hi Zoë 你好/);
});
test("opens a menu and scrolls a list", { skip, timeout: 120000 }, async () => {
  const [look] = await use(call("screen_look", { window: "form" }));
  const [open, menu] = await use([call("screen_click", { ref: numberOf(look.result, "Tools") }), call("screen_look")], false);
  const [pick] = await use(call("screen_click", { ref: numberOf((menu || open).result, "Rename it") }), false);
  assert.match(pick.result, /title="Renamed form"/);
  const list = await use([call("screen_scroll", { to: "down", ref: numberOf(pick.result, "Row 3") }), call("screen_look", { find: "Row" })], false);
  assert.doesNotMatch(list[1].result, /"Row 3"/); assert.match(list[1].result, /"Row \d+"/);
});
test("opens Notepad, types there, and never gets into LocAI", { skip, timeout: 120000 }, async () => {
  const r = await use([call("screen_open", { name: "Notepad" }), call("screen_type", { text: "Written by a model\nSecond line" }), call("screen_key", { keys: "ctrl+a" }), call("screen_look")]);
  assert.deepEqual(r.map((p) => p.status), ["done", "done", "done", "done"], r.map((p) => p.result).join("\n"));
  assert.match(r[0].result, /Notepad/); assert.match(r[3].result, /Written by a model Second line/);
  const mine = await use(call("screen_look", { window: "LocAI" }));
  assert.equal(mine[0].status, "failed"); assert.doesNotMatch(r[3].result, /"LocAI"/);
  // The window came back once the answer was finished.
  assert.equal(await live.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isVisible() && !w.isMinimized() && w.webContents.getURL().startsWith("http"))), true);
  spawn("taskkill", ["/im", "notepad.exe", "/f"], { stdio: "ignore" });
});
test("takes a picture of one window for models that can see", { skip, timeout: 60000 }, async () => {
  const size = await live.app.evaluate(async ({ desktopCapturer }) => { const [s] = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 800, height: 600 } }); return { empty: s.thumbnail.isEmpty(), id: s.display_id }; });
  assert.equal(size.empty, false);
  if (shots) { fs.mkdirSync(shots, { recursive: true }); await live.win.screenshot({ path: path.join(shots, "screen-chat.png") }); }
});
