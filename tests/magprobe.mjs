// Temporary: shows how the real Magnitude behaves.
import { spawn, execFile, spawnSync } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const win = process.platform === "win32", host = win ? "windows-x64-msvc" : "linux-x64-gnu";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "mag-")), log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const rel = await (await fetch("https://api.github.com/repos/magnitudedev/magnitude/releases?per_page=10", { headers: { authorization: `Bearer ${process.env.GH_TOKEN}` } })).json();
for (const r of rel) log(r.tag_name, r.prerelease, r.published_at, r.assets.length);
const r = rel.find((x) => !x.prerelease && x.assets.some((a) => a.name === `magnitude-cli-only-${host}.tar.gz`));
for (const a of r.assets) log(a.name, a.size, a.digest);
const a = r.assets.find((x) => x.name === `magnitude-cli-only-${host}.tar.gz`);
fs.writeFileSync(path.join(root, "a.tgz"), Buffer.from(await (await fetch(a.browser_download_url)).arrayBuffer()));
const bin = path.join(root, "bin"); fs.mkdirSync(bin);
spawnSync(win ? "C:\\Windows\\System32\\tar.exe" : "tar", ["-xf", path.join(root, "a.tgz"), "-C", bin], { stdio: "inherit" });
log(fs.readdirSync(bin).map((f) => `${f} ${fs.statSync(path.join(bin, f)).size}`));
const data = path.join(root, "data"), state = path.join(root, "state"); fs.mkdirSync(data); fs.mkdirSync(state, { mode: 0o700 });
fs.writeFileSync(path.join(data, "config.json"), JSON.stringify({ autoDownloadUpdates: false, onboarding: "Completed" }));
const env = { ...process.env, GH_TOKEN: "", MAGNITUDE_DEV_DATA_DIR: data, MAGNITUDE_DESKTOP_STATE_DIR: state, MAGNITUDE_DEV_PORT: "18123", MAGNITUDE_PORT: "18123" };
const exe = path.join(bin, win ? "magnitude.exe" : "magnitude");
const cli = (...x) => new Promise((ok) => execFile(exe, x, { env, maxBuffer: 1e8, timeout: 120000 }, (e, out, err) => ok({ code: e?.code ?? 0, out, err })));
log(await cli("--version"), await cli("models", "recommend", "--json"));
const c = spawn(exe, ["serve"], { env, stdio: ["ignore", "pipe", "pipe"] }); c.stdout.on("data", (d) => log("OUT", String(d))); c.stderr.on("data", (d) => log("ERR", String(d))); c.on("exit", (x) => log("EXIT", x));
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), base = "http://127.0.0.1:18123";
for (let i = 0; i < 300; i++) { try { const h = await fetch(base + "/health"); if (h.ok) { log("healthy", await h.text()); break; } } catch {} await wait(1000); }
let last = "", rec;
for (let i = 0; i < 60; i++) { const x = await cli("models", "recommend", "--json", "--limit", "30"); let j; try { j = JSON.parse(x.out); } catch { log("rec", x.code, x.err.slice(0, 500), x.out.slice(0, 300)); await wait(5000); continue; }
  const l = await cli("models", "list", "--all", "--json"); let p; try { p = JSON.parse(l.out); } catch { log("list", l); }
  const s = JSON.stringify({ init: j.initializing, n: j.models.length, prep: p?.preparation }); if (s !== last) log(last = s); rec = j; if (!j.initializing && p?.preparation?.measurement?._tag === "Measured" && p.preparation.assessment.complete) break; await wait(5000); }
log("RECOMMEND", JSON.stringify(rec, null, 1).slice(0, 9000)); log((await cli("models", "recommend", "--limit", "30")).out);
const pick = rec.models.map((m) => m.model).sort((x, y) => x.storageBytes - y.storageBytes)[0]; log("PICK", pick?.modelId, pick?.storageBytes);
log("PULL", await cli("models", "pull", pick.modelId, "--json")); last = "";
for (let i = 0; i < 400; i++) { const l = await cli("models", "list", "--json"), m = JSON.parse(l.out).models.find((x) => x.modelId === pick.modelId), s = JSON.stringify(m?.acquisitionState ?? null); if (s !== last && (i % 5 === 0 || !/downloading/.test(s))) log("STATE", (last = s).slice(0, 700)); if (m?.acquisitionState._tag === "Installed") { log("LIST", JSON.stringify(m, null, 1).slice(0, 5000)); break; } await wait(2000); }
log("MODELS", await (await fetch(base + "/inference/v1/models")).text());
const ask = async (extra) => { const t = Date.now(), q = await fetch(base + "/inference/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: pick.modelId, messages: [{ role: "user", content: "What is the weather in Oslo? Use the tool." }], max_tokens: 200, stream: true, stream_options: { include_usage: true }, ...extra }) }); const x = await q.text(); log("CHAT", q.status, Date.now() - t, "ms", x.length > 3500 ? x.slice(0, 1700) + "\n ... \n" + x.slice(-1800) : x); };
const tools = [{ type: "function", function: { name: "weather", description: "Gets the weather", parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] } } }];
await ask({ tools }); await ask({ chat_template_kwargs: { enable_thinking: false }, repeat_penalty: 1.1, repetition_penalty: 1.1, seed: 5 }); await ask({ messages: [{ role: "user", content: "Give a colour." }], response_format: { type: "json_schema", json_schema: { name: "answer", schema: { type: "object", properties: { colour: { type: "string" } }, required: ["colour"] } } } }); await ask({ messages: [{ role: "user", content: "word ".repeat(300000) }] });
log("STATUS", (await cli("models", "list", "--json")).out.slice(0, 6000)); log("STOP", await cli("models", "stop", pick.modelId, "--json"));
const walk = (d, n = 0) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) { log(" ".repeat(n) + e.name + "/"); if (n < 7) walk(f, n + 1); } else if (fs.statSync(f).size > 1e6) log(" ".repeat(n) + e.name, fs.statSync(f).size); } }; walk(data);
log("RM", await cli("models", "rm", pick.modelId, "--json"));
if (win) spawnSync("taskkill", ["/pid", String(c.pid), "/T", "/F"]); else c.kill("SIGTERM"); await wait(4000); log(win ? spawnSync("tasklist").stdout.toString().split("\n").filter((l) => /magn|icn/i.test(l)) : spawnSync("ps", ["aux"]).stdout.toString().split("\n").filter((l) => /magn|icn/i.test(l)));
process.exit(0);
