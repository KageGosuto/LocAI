// The real Magnitude inside LocAI: install, check of the computer, list of models, download, chat, tools and clean closing.
// Run it with GH_TOKEN set when GitHub limits lookups from this network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-real-"))), H = { cookie: "locai=tok" }, win = process.platform === "win32", began = Date.now();
const log = (...a) => console.log(`${((Date.now() - began) / 1000).toFixed(0).padStart(4)}s`, ...a);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (f, minutes, what) => { for (const at = Date.now(); Date.now() - at < minutes * 60000; ) { const v = await f(); if (v) return v; await wait(1000); } throw new Error(`Timed out waiting for ${what}`); };
const releases = await (await fetch("https://api.github.com/repos/magnitudedev/magnitude/releases?per_page=10", { headers: process.env.GH_TOKEN ? { authorization: `Bearer ${process.env.GH_TOKEN}` } : {} })).text();
const relay = http.createServer((q, r) => r.end(releases)); await new Promise((ok) => relay.listen(0, "127.0.0.1", ok));
process.env.LOCAI_MAGNITUDE_RELEASES = `http://127.0.0.1:${relay.address().port}`;
const t = await import("../dist-test/testing.mjs"), s = await t.startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok", magnitude: true }), base = `http://127.0.0.1:${s.port}/api`;
const api = async (m, p, b) => { const r = await fetch(`${base}/${p}`, { method: m, headers: { ...H, ...(b ? { "content-type": "application/json" } : {}) }, body: b && JSON.stringify(b) }), j = await r.json().catch(() => null); if (!r.ok) throw new Error(`${p}: ${j?.error}`); return j; };
const mine = () => (win ? spawnSync("tasklist").stdout : spawnSync("ps", ["-eo", "pid,args"]).stdout).toString().split("\n").filter((l) => /magnitude(-|\.exe|\b.*serve)|icn/i.test(l) && !/magnitude-real/.test(l));
async function say(model, text, options, access) {
  await api("PATCH", "settings", { access: "off", ...access });
  const c = await api("POST", "chats", { model, options }), at = Date.now(), { run } = await api("POST", `chats/${c.id}/send`, { text }), r = await fetch(`${base}/runs/${run}`, { headers: H });
  let rest = "", last; for await (const x of r.body) { const l = (rest + Buffer.from(x)).split("\n"); rest = l.pop(); for (const y of l) if (y.startsWith("data:")) last = JSON.parse(y.slice(5)); }
  log("ANSWER", `${((Date.now() - at) / 1000).toFixed(1)}s`, JSON.stringify(last.message.parts).slice(0, 1500), JSON.stringify(last.message.meta)); return last.message;
}
const LARGE = "unsloth/Qwen4-35B-A3B-GGUF", SMALL = "unsloth/Qwen3.5-0.8B-GGUF";
let failed = false;
try {
  const c = await api("POST", "check"); log("DRIVES", JSON.stringify(c.drives)); assert.ok(c.drives.some((d) => d.here && d.free > 0));
  await api("PATCH", "settings", { searchOtherApps: false });
  let last = "";
  await until(async () => { const m = await api("GET", "magnitude"), x = m.job && `${m.job.state.phase} ${m.job.error || ""}`; if (x !== last) log("INSTALL", (last = x)); if (m.job?.status === "failed") throw new Error(m.job.error); return m.installed && !m.job; }, 15, "the install");
  log("RUNNING", mine());
  let quiet = 0;
  const raw = async () => { for (const a of [["recommend", "--limit", "40"], ["list", "--all"]]) { const j = await t.askMagnitude(...a).catch((e) => ({ error: e.message })); log("RAW", a[0], JSON.stringify({ ...j, models: j.models?.length }).slice(0, 3000)); for (const m of (j.models || []).slice(0, 40)) log("  ", JSON.stringify([m.modelId || m.model?.modelId, m.storageBytes, m.acquisitionState?._tag, m.servingState]).slice(0, 700)); if (j.models?.[0]) log("FIRST", JSON.stringify(j.models[0]).slice(0, 6000)); } };
  let list = await until(async () => { const m = await api("POST", "magnitude/look"), x = `${m.preparing} ${m.models.length} ${m.problem}`; if (x !== last) log("LIST", (last = x)); await wait(3000); if (!m.preparing && !m.models.length && ++quiet === 8) { await raw(); throw new Error("Nothing on the list"); } return m.models.length && !m.preparing && m; }, 12, "the list");
  // The first models are listed while Magnitude is still working on the others.
  let count = 0, since = Date.now();
  await until(async () => { list = await api("GET", "magnitude"); if (list.models.length !== count) { log("GROWS", (count = list.models.length)); since = Date.now(); } return Date.now() - since > 100000; }, 12, "the whole list");
  for (const m of list.models) log("MODEL", JSON.stringify(m));
  assert.ok(list.models.every((m) => m.name && m.size > 0 && m.context > 0 && m.terms.title && m.suits.text));
  const pick = [...list.models].sort((a, b) => a.size - b.size)[0]; log("PICK", pick.id);
  await api("POST", "magnitude/get", { id: pick.id });
  const here = await until(async () => { const m = (await api("GET", "magnitude")).models.find((x) => x.id === pick.id), x = `${m?.state} ${Math.floor((m?.received / m?.total) * 4) / 4}`; if (x !== last) log("GET", (last = x), m?.error); if (m?.state === "failed") throw new Error(m.error); return m?.local && m; }, 12, "the download");
  log("HERE", JSON.stringify((await api("GET", "models"))[0]));
  const ref = `local:${here.local}`, text = (m) => m.parts.filter((p) => p.type === "text").map((p) => p.text).join("");
  assert.match(text(await say(ref, "What is the capital of France? Answer in one word.", { thinking: false, sampling: { repeat_penalty: 1.05, top_k: 40, min_p: 0.05, temperature: 0.2 } })), /Paris/);
  // The whole folder of Magnitude goes along when the person chooses another place for the models.
  const spot = path.join(root, "spot"); fs.mkdirSync(spot);
  const job = await api("POST", "store/move", { folder: spot }), moved = await until(async () => { const j = await api("GET", `jobs/${job.id}`), x = j.job || j; return x.status !== "running" && x; }, 5, "the move"); log("MOVED", JSON.stringify(moved));
  assert.equal(moved.status, "done", moved.error); assert.ok(!moved.state.phase.includes("in use"), moved.state.phase);
  const there = (await api("GET", "models")).find((m) => m.id === here.local); log("THERE", JSON.stringify(there)); assert.ok(there.path.startsWith(spot));
  assert.match(text(await say(ref, "What is the capital of Italy? Answer in one word.", { thinking: false, sampling: { temperature: 0 } })), /Rome/);
  log("LOADED", JSON.stringify((await api("GET", "status")).loaded.map(({ log, ...l }) => l)));
  fs.mkdirSync(path.join(root, "files")); fs.writeFileSync(path.join(root, "files", "code.txt"), "The secret number is 7351.");
  const used = await say(ref, `Read the file ${path.join(root, "files", "code.txt")} and tell me the secret number.`, {}, { access: "read", accessFolders: [path.join(root, "files")], accessAsk: "never" });
  log(/7351/.test(text(used)) ? "TOOLS work" : "TOOLS failed, which can be the small model's fault");
  const score = await api("POST", `models/${here.local}/check-tools`); log("SCORE", JSON.stringify(score));
  assert.ok(score.passed > 0, "at least one tool call gets through");
  const long = await say(ref, "word ".repeat(400000)); log("TOO LONG", JSON.stringify(long).slice(-400));
  await api("POST", `models/${here.local}/unload`); assert.equal((await api("GET", "status")).loaded.length, 0);
  await api("DELETE", `models/${here.local}`); assert.equal((await api("GET", "models")).length, 0);
  // Any repository on Hugging Face: a large one is judged, and a small file that isn't on Magnitude's own list is downloaded and chats.
  const judge = (repo) => until(async () => { const h = await api("GET", `hub/magnitude?repo=${encodeURIComponent(repo)}`); if (h.problem) throw new Error(`${repo}: ${h.problem}`); return h.files && Object.values(h.files).every((f) => f.speed || !f.fits) && h; }, 5, `the answer about ${repo}`);
  const names = async (repo) => (await api("GET", `hub/versions?repo=${encodeURIComponent(repo)}`)).versions.map((v) => v.key);
  for (const repo of [LARGE, SMALL]) {
    const [h, keys] = [await judge(repo), await names(repo)]; for (const [k, f] of Object.entries(h.files)) log("JUDGED", k, JSON.stringify(f));
    assert.ok(Object.keys(h.files).length > 3 && Object.keys(h.files).every((k) => keys.includes(k)), `the names match LocAI's own: ${keys.join()}`);
  }
  const key = Object.entries((await judge(SMALL)).files).filter(([k, f]) => f.fits && /Q4_K_M/.test(k))[0][0];
  await api("POST", "hub/download", { repo: SMALL, key, magnitude: true });
  const own = await until(async () => { const f = (await judge(SMALL)).files[key], m = (await api("GET", "magnitude")).models.find((x) => x.id === f.ref); if (m?.state === "failed") throw new Error(m.error); return m?.local && m; }, 12, "the file from Hugging Face"); log("OWN", JSON.stringify(own));
  assert.match(text(await say(`local:${own.local}`, "What is the capital of France? Answer in one word.", { thinking: false, sampling: { temperature: 0 } })), /Paris/);
  await api("DELETE", `models/${own.local}`); assert.equal((await api("GET", "models")).length, 0);
} catch (e) { failed = true; console.error(e); for (const f of ["data/magnitude/data", "spot/LocAI models/magnitude"].map((d) => path.join(root, d, "logs/service.log"))) if (fs.existsSync(f)) console.error(fs.readFileSync(f, "utf8").slice(-6000)); }
await s.close(); relay.close(); await wait(3000);
const left = mine(); log("LEFT", left); if (left.length) failed = true;
process.exit(failed ? 1 : 0);
