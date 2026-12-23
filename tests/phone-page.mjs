// Opens the app's pages in a desktop Chrome, with Node standing in for the Android side.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { makeCert } from "../dist-test/testing.mjs";
import { fakePhone, readLink } from "./fake-phone.mjs";

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".woff2": "font/woff2" };
const chrome = ["/opt/pw-browsers/chromium", "/usr/bin/google-chrome"].find((f) => fs.existsSync(f));
export async function openPhone({ width = 412, height = 860, scale = 1 } = {}) {
  const browser = await chromium.launch({ headless: true, ...(chrome ? { executablePath: chrome } : { channel: "chrome" }) });
  const page = await (await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: scale })).newPage();
  const cert = makeCert(), stops = new Map(), told = [], sent = [];
  let phone = null, name = "", screen = null;
  const say = (m) => page.evaluate((d) => window.native.onmessage?.({ data: d }), typeof m === "string" ? m : JSON.stringify(m)).catch(() => {});
  const does = {
    state: () => say({ t: "state", paired: !!name, name, canLock: true, lock: true, updates: true }),
    scan: () => {},
    pair: async ({ link }) => {
      try { phone = fakePhone(cert, readLink(link)); } catch { return say({ t: "pair-failed", why: "That isn't a code from LocAI." }); }
      const to = readLink(link);
      say({ t: "pairing", code: phone.code, name: to.name });
      const r = await phone.pair("Pixel 9");
      if (r.status !== 200) return say({ t: "pair-failed", why: r.json.error });
      name = r.json.name; does.state();
    },
    connect: async () => { try { const r = await phone.request("GET", "/hello"); say(r.status === 200 ? { t: "linked", hello: r.json } : { t: "down", why: r.json.error, unpaired: !!r.json.unpaired }); } catch (e) { say({ t: "down", why: "No computer answered." }); } },
    http: ({ id, m, p, b }) => phone.request(m, p, b, { head: (status, type) => say({ t: "head", id, status, type }), body: (d) => say({ t: "body", id, d }), stop: (f) => stops.set(id, f) }).then(() => say({ t: "end", id }), (e) => say({ t: "end", id, error: e.message })),
    stop: ({ id }) => stops.get(id)?.(),
    "screen-open": () => { screen?.terminate(); const w = (screen = phone.screen()); w.on("message", (d, bin) => say(bin ? `~${d.toString("base64")}` : { t: "screen", d: d.toString() })); w.on("error", () => {}); w.on("close", () => { if (w === screen) say({ t: "screen-closed", why: "" }); }); },
    "screen-send": ({ d }) => { sent.push(JSON.parse(d)); if (screen?.readyState === 1) screen.send(d); },
    "screen-close": () => { const w = screen; screen = null; w?.close(); },
    forget: () => { name = ""; does.state(); },
  };
  await page.exposeFunction("__tell", (m) => { const j = JSON.parse(m); told.push(j); return void does[j.t]?.(j); });
  await page.addInitScript(() => { window.native = { postMessage: (m) => void window.__tell(m), onmessage: null }; });
  await page.route("https://appassets.androidplatform.net/**", async (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.startsWith("/api/")) { const x = await phone.request("GET", u.pathname); return r.fulfill({ status: x.status, contentType: x.headers["content-type"], body: x.raw }); }
    const f = path.join("dist-phone", u.pathname);
    return fs.existsSync(f) ? r.fulfill({ body: fs.readFileSync(f), contentType: types[path.extname(f)] || "application/octet-stream" }) : r.fulfill({ status: 404, body: "" });
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto("https://appassets.androidplatform.net/index.html");
  return { page, told, sent, errors, say, close: async () => { phone?.close(); screen?.terminate(); await browser.close(); } };
}
