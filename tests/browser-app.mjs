// Starts the real desktop app with made-up websites behind a small proxy, so that browser tests never touch the internet.
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";

let exe = "";
try { exe = createRequire(import.meta.url)("electron"); } catch { /* Not installed. */ }
export const skip = !exe || !fs.existsSync(exe) ? "Electron isn't installed" : !fs.existsSync("dist/ui/index.html") ? "The interface isn't built. Run npm run build" : process.platform === "linux" && !process.env.DISPLAY ? "There is no screen. Use xvfb-run" : false;

export const posted = [];
export const page = (title, body) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title><body>${body}</body></html>`;
export const until = async (f, what = "it", ms = 15000) => { for (const t = Date.now(); Date.now() - t < ms; ) { const v = await f(); if (v) return v; await new Promise((ok) => setTimeout(ok, 60)); } throw new Error(`Timed out waiting for ${what}`); };

/** Each person's first start opens with the check of the computer. It has to finish before Continue works. */
export async function pastCheck(win) {
  await win.waitForSelector(".side, .first .btn.main:enabled");
  // The check, and after it the models that this computer can run.
  const go = win.locator(".first .row.end .btn").last(); for (let i = 0; i < 2 && (await go.count()); i++) await go.click();
  await win.waitForSelector(".side");
}

/** sites maps "host/path" to a page or a function(response, url). stay leaves the first check of the computer open. visits lists every address that was asked for. */
export async function openApp(dataDir, profile, sites, stay = false) {
  const visits = [];
  const proxy = http.createServer(async (q, r) => {
    const u = new URL(q.url); let b = ""; for await (const c of q) b += c;
    visits.push(u.href);
    if (q.method === "POST") posted.push(`${u.pathname} ${b}`);
    const s = sites[u.host + u.pathname];
    if (typeof s === "function") return s(r, u);
    r.writeHead(200, { "content-type": "text/html" }); r.end(s || page(`Page ${u.pathname}${u.search}`, `<p>You are at ${u.pathname}${u.search}</p>`));
  });
  await new Promise((ok) => proxy.listen(0, "127.0.0.1", ok));
  const { _electron } = await import("playwright-core");
  const app = await _electron.launch({ executablePath: exe, args: [...(process.platform === "linux" ? ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : []), `--proxy-server=http://127.0.0.1:${proxy.address().port}`, `--user-data-dir=${profile}`, "."], env: { ...process.env, LOCAI_RELAY: process.env.LOCAI_RELAY ?? "none", LOCAI_DATA: dataDir } });
  const win = await until(() => app.windows().find((w) => w.url().startsWith("http://127.0.0.1")), "the window", 30000);
  if (!stay) await pastCheck(win);
  const api = (m, p, b) => win.evaluate(async ([m, p, b]) => { const r = await fetch(`/api/${p}`, { method: m, headers: b ? { "content-type": "application/json" } : {}, body: b && JSON.stringify(b) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; }, [m, p, b]);
  return { app, win, api, visits, close: async () => { proxy.close(); proxy.closeAllConnections(); await app.close().catch(() => {}); } };
}
