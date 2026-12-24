// Temporary: what Windows and Godot do around leaving the page.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { createRequire } from "node:module";
import { openApp, until } from "./browser-app.mjs"; import { frameView } from "./frame-view.mjs"; import { startServer } from "../dist-test/testing.mjs";
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-diag-"))); process.env.DIAG = path.join(root, "log.txt");
const s = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" }); await s.close();
const live = await openApp(path.join(root, "data"), path.join(root, "profile"), {}), { win, api, app } = live, v = frameView(live);
const u = createRequire(import.meta.url)(path.resolve(`node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node`)).load("user32.dll"), front = u.func("__stdcall", "GetForegroundWindow", "int64", []), focus = u.func("__stdcall", "SetForegroundWindow", "int", ["int64"]);
const own = (f) => app.evaluate(({ BrowserWindow }, f) => { BrowserWindow.getAllWindows()[0][f](); }, f), log = (t) => fs.appendFileSync(process.env.DIAG, `${Date.now()} ${t}\n`);
const spot = async (l) => { const b = await l.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }); const r = await app.evaluate(({ BrowserWindow, screen }, b) => { const w = BrowserWindow.getAllWindows()[0], c = w.getContentBounds(); return screen.dipToScreenRect(w, { x: Math.round(c.x + b.x), y: Math.round(c.y + b.y), width: Math.round(b.width), height: Math.round(b.height) }); }, b); return [r.x + r.width / 2, r.y + r.height / 2]; };
const state = async (h) => { const s = (await api("GET", "godot")).state; return `rect ${JSON.stringify(v.rect(h))} look ${v.look(h).toString(16)} style ${v.style(h).toString(16)} owner ${v.owner(h)} front ${String(front()) === String(h) ? "GODOT" : String(front())} by ${s.by} inside ${s.inside} lent ${s.lent}`; };
const go = (h) => win.evaluate((x) => { location.hash = x; }, h);
const g = await api("POST", "godot/games", { name: "Diag", starter: "2d" });
const watch = async (h, what) => { for (const t of [100, 400, 1000, 2500]) { await v.sleep(t); log(`   ${what} +${t}: ${await state(h)}`); } };
const main = await v.main(); log(`LocAI is ${main}`);
for (const big of [false, true]) {
  if (big) await own("maximize");
  for (const quick of [true, false]) for (const click of [false, true]) for (const way of ["back", "side", "play", "minimize", "hash"]) try {
    await go("/access"); await v.sleep(300); if (quick) { await api("POST", "godot/close"); } if ((await api("GET", "godot")).open !== g.id) await api("POST", `godot/games/${g.id}/open`);
    await go(`/godot/${g.id}`); const h = (await api("GET", "godot")).state.handle; log(`\n## big=${big} fresh=${quick} click=${click} way=${way} godot=${h}`);
    await win.locator(".stage.inside").waitFor({ timeout: 8000 }); if (!quick) await v.sleep(4000); else await v.sleep(300);
    if (click) { const r = v.rect(h); await v.press(r.x + r.width / 2, r.y + r.height / 2); } log(`   on page: ${await state(h)}`);
    if (way === "minimize") { await own("minimize"); await watch(h, "minimized"); await own("restore"); await own("focus"); await watch(h, "restored"); }
    else if (way === "hash") { await go("/access"); await watch(h, "left"); u.func("__stdcall", "keybd_event", "void", ["uint8", "uint8", "uint32", "int64"])(0x12, 0, 0, 0n); focus(BigInt(h)); u.func("__stdcall", "keybd_event", "void", ["uint8", "uint8", "uint32", "int64"])(0x12, 0, 2, 0n); await watch(h, "forced"); await own("focus"); }
    else { await v.press(...await spot(way === "back" ? win.getByRole("button", { name: "All games" }) : way === "play" ? win.getByRole("tab", { name: "Play" }) : win.locator("nav").getByText("Models", { exact: true }).first())); await watch(h, "left"); }
  } catch (e) { const d = await api("GET", "godot"); log(`   FAILED ${String(e.message).split("\n")[0]} open=${d.open} at ${await win.evaluate(() => location.hash)} ${JSON.stringify(d.state)}`); await own("restore").catch(() => {}); }
}
console.log(fs.readFileSync(process.env.DIAG, "utf8")); await live.close(); process.exit(0);
