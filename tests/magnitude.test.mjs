// The best models for this computer, with a stand-in for Magnitude, and the check of the drives.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { mockMagnitude } from "./mock-magnitude.mjs";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-mag-"))), H = { cookie: "locai=tok" };
let t, s, base, mag, releases, bad = false;
const api = async (m, p, b) => {
  const r = await fetch(`${base}/api/${p}`, { method: m, headers: { ...H, ...(b ? { "content-type": "application/json" } : {}) }, body: b && JSON.stringify(b) }), j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.error);
  return j;
};
const until = async (f, ms = 30000) => { for (const at = Date.now(); Date.now() - at < ms; ) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 60)); } throw new Error("Timed out"); };
const best = async (id) => (await api("GET", "magnitude")).models.find((m) => m.id === id);
const say = async (model, text, options) => {
  const c = await api("POST", "chats", { model, options }), { run } = await api("POST", `chats/${c.id}/send`, { text }), r = await fetch(`${base}/api/runs/${run}`, { headers: H });
  let rest = "", last; for await (const x of r.body) { const l = (rest + Buffer.from(x)).split("\n"); rest = l.pop(); for (const y of l) if (y.startsWith("data:")) last = JSON.parse(y.slice(5)); }
  return last.message;
};

before(async () => {
  releases = http.createServer((q, r) => {
    if (q.url === "/file") return r.end(fs.readFileSync(mag.archive));
    const data = fs.readFileSync(mag.archive), asset = { name: mag.name, size: data.length, digest: `sha256:${bad ? "0".repeat(64) : createHash("sha256").update(data).digest("hex")}`, browser_download_url: `http://127.0.0.1:${releases.address().port}/file` };
    r.end(JSON.stringify([{ tag_name: "@magnitudedev/icn@9.9.9", assets: [asset] }, { tag_name: "@magnitudedev/cli@1.3.0", prerelease: true, assets: [asset] }, { tag_name: "@magnitudedev/cli@1.2.3", assets: [asset] }]));
  });
  await new Promise((ok) => releases.listen(0, "127.0.0.1", ok));
  process.env.LOCAI_MAGNITUDE_RELEASES = `http://127.0.0.1:${releases.address().port}`;
  t = await import("../dist-test/testing.mjs");
  mag = mockMagnitude(path.join(root, "mock"), t.hostName());
  s = await t.startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" }); base = `http://127.0.0.1:${s.port}`;
  await api("PATCH", "settings", { searchOtherApps: false });
});
after(async () => { await s.close(); releases.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); setTimeout(() => process.exit(), 200).unref(); });

test("Magnitude is installed from its newest finished release, and a damaged download is refused", async () => {
  assert.equal((await api("GET", "status")).magnitude, null);
  bad = true; await api("POST", "magnitude/install");
  assert.match((await until(async () => { const j = (await api("GET", "magnitude")).job; return j?.status === "failed" && j; })).error, /damaged/);
  bad = false; await api("POST", "magnitude/install"); await assert.rejects(api("POST", "magnitude/install"), /already/);
  await until(async () => { const m = await api("GET", "magnitude"); if (m.job?.status === "failed") throw new Error(m.job.error); return m.installed && !m.job; });
  assert.equal((await api("GET", "status")).magnitude.tag, "1.2.3");
  const config = JSON.parse(fs.readFileSync(path.join(root, "data/magnitude/data/config.json"), "utf8"));
  assert.equal(config.autoDownloadUpdates, false); assert.deepEqual(new Set(Object.values(config.models.locations)), new Set([false]), "it doesn't look through other apps' folders");
});

test("the list is ranked and explained for this computer", async () => {
  await api("POST", "magnitude/look");
  const { models } = await until(async () => { const m = await api("GET", "magnitude"); return !m.preparing && m.models.length === 4 && m; }), [smart, quick, large] = models;
  assert.deepEqual([smart.id, quick.id, large.id], ["smart:q4", "quick:q4", "large:q4"]);
  assert.ok(smart.sees && smart.tools && smart.smart === 61 && smart.context === 65536 && smart.page === "https://example.com/model");
  assert.equal(Math.round(smart.speed), 30, "the speed is the one for a long chat");
  assert.equal(quick.terms.title, "Free under $10M a year"); assert.equal(large.terms.name, "some-new-license"); assert.equal(large.terms.title, "Has its own conditions");
});

test("a model is downloaded, chats, makes room and is deleted", async () => {
  await assert.rejects(api("POST", "magnitude/get", { id: "nope" }), /isn't on/);
  await api("POST", "magnitude/get", { id: "quick:q4" }); assert.equal((await best("quick:q4")).state, "getting");
  await api("POST", "magnitude/cancel", { id: "quick:q4" }); assert.equal((await best("quick:q4")).state, "");
  await api("POST", "magnitude/get", { id: "broken:q4" }); assert.match((await until(async () => { const m = await best("broken:q4"); return m.state === "failed" && m; })).error, /9.0 GB of free disk space/);
  await api("POST", "magnitude/get", { id: "smart:q4" });
  const m = await until(async () => { const x = await best("smart:q4"); return x.state === "ready" && x; }), mine = (await api("GET", "models")).find((x) => x.id === m.local);
  assert.ok(mine.name === "Smart 9B Q4" && mine.source === "Magnitude" && mine.projector);
  const a = await say(`local:${m.local}`, "Hi", { sampling: { repeat_penalty: 1.2 } });
  assert.match(JSON.stringify(a.parts), /Hello from Magnitude/);
  const sent = mag.seen().at(-1); assert.equal(sent.model, "smart:q4"); assert.ok(sent.repeat_penalty === undefined); assert.equal(sent.repetition_penalty, 1.2);
  const l = (await api("GET", "status")).loaded; assert.ok(l.length === 1 && l[0].context === 65536 && l[0].status === "ready");
  await assert.rejects(api("POST", "magnitude/install"), /Unload/);
  await api("POST", `models/${m.local}/unload`); assert.equal((await api("GET", "status")).loaded.length, 0);
  await api("POST", `models/${m.local}/load`, { contextSize: 1024 }); await api("POST", `models/${m.local}/load`, { contextSize: 2048 }); assert.equal((await api("GET", "status")).loaded.length, 1);
  // Its models move along when the person chooses another folder, even while one is loaded.
  const spot = path.join(root, "spot"); fs.mkdirSync(spot); const job = t.startMove(spot);
  await assert.rejects(t.loadBest("smart:q4", () => true), /moving your models/);
  await until(async () => { const j = await api("GET", `jobs/${job.id}`); if (j.status === "failed") throw new Error(j.error); return j.status === "done"; });
  assert.ok(fs.existsSync(path.join(spot, "LocAI models/magnitude/mock.json")) && !fs.existsSync(path.join(root, "data/magnitude/data"))); assert.match(JSON.stringify((await say(`local:${m.local}`, "Hi")).parts), /Hello from Magnitude/);
  await api("DELETE", `models/${m.local}`);
  assert.ok(!(await api("GET", "models")).length && !(await api("GET", "status")).loaded.length && (await best("smart:q4")).state === "");
});

test("files on Hugging Face are judged by Magnitude too, and it runs the ones that fit", async () => {
  const look = (repo) => api("GET", `hub/magnitude?repo=${encodeURIComponent(repo)}`);
  await assert.rejects(look("--all/x"), /owner\/name/);
  assert.equal((await look("test/big")).busy, true, "it answers at once and checks meanwhile");
  const h = await until(async () => { const x = await look("test/big"); return x.files && x; });
  assert.deepEqual(Object.keys(h.files), ["Big-Q2_K.gguf", "Big-Q4_K_M.gguf", "Big-Q5_K_M.gguf", "Q8/Big-Q8_0.gguf"], "parts count as one, and what Magnitude can't run is left out");
  assert.ok(h.best === "Big-Q4_K_M.gguf");
  // Without the free space of the computer that runs this test.
  const said = (key, a) => t.readHub({ inspection: { versions: [{ files: [key], modelId: "x", sizeBytes: 1, assessment: a }] } }).files[key];
  assert.equal(said("a.gguf", { _tag: "DoesNotFit" }).fits, false); assert.equal(said("a.gguf", { _tag: "DoesNotFit" }).suits.word, "Too large"); assert.equal(said("a.gguf", undefined), undefined);
  const short = said("a.gguf", { _tag: "DoesNotFit", tightFitContext: { tokens: 8192, estimatedTokensPerSecond: 2 } }); assert.ok(short.fits && short.speed === 2 && /8,192 tokens/.test(short.suits.text));
  assert.equal(h.files["Big-Q2_K.gguf"].suits.word, "Too slow"); assert.equal(h.files["Q8/Big-Q8_0.gguf"].fits, false);
  const other = await until(async () => { const x = await look("test/other"); return x.problem && x; }); assert.match(other.problem, /No model/); assert.equal(other.files, null);
  await assert.rejects(api("POST", "hub/download", { repo: "test/other", key: "a.gguf", magnitude: true }), /can't run/);
  await assert.rejects(t.getHub("test/big", "Q8/Big-Q8_0.gguf"), /can't run/);
  await api("POST", "hub/download", { repo: "test/big", key: "Big-Q5_K_M.gguf", magnitude: true });
  const id = "hf:test/big/Big-Q5_K_M.gguf", got = await until(async () => { const m = await best(id); return m?.state === "ready" && m; });
  assert.equal(got.name, "Big --context 8192", "a file that only fits with short chats is told so"); assert.equal((await look("test/big")).files["Big-Q5_K_M.gguf"].state, "ready");
  assert.match(JSON.stringify((await say(`local:${got.local}`, "Hi")).parts), /Hello from Magnitude/); assert.equal(mag.seen().at(-1).model, id);
  await api("DELETE", `models/${got.local}`); assert.equal((await look("test/big")).files["Big-Q5_K_M.gguf"].state, "");
});

test("the light goes by speed, memory and free disk space", () => {
  const fits = (n, place = {}) => ({ _tag: "Fits", served: { contextLength: 32768 }, placement: place, residency: { performance: n ? { _tag: "Estimated", samples: [{ contextTokens: 32768, estimatedTokensPerSecond: n }] } : { _tag: "Pending" } } });
  assert.equal(t.lightOf(fits(25)).level, "good"); assert.equal(t.lightOf(fits(4)).level, "fair"); assert.match(t.lightOf(fits(4, { deviceBytes: 8e9, diskBytes: 3e10 })).text, /8.0 GB on the graphics card, 30 GB read from the disk/); assert.match(t.lightOf(fits(4, { hostBytes: 11e9, diskBytes: 0, lookupDiskBytes: 12e9 })).text, /11 GB in main memory, 12 GB read from the disk/);
  assert.match(t.lightOf({ ...fits(4, { deviceBytes: 8e9 }), memory: { requiredSystemMemoryBytes: 9e9 } }).text, /8.0 GB in main memory/); assert.equal(t.lightOf(fits(0.02)).word, "Too slow"); assert.match(t.lightOf(fits(0)).text, /still measuring/); assert.equal(t.lightOf({ _tag: "DoesNotFit" }).level, "poor");
  const m = { size: 20e9, state: "", suits: { level: "good" } };
  assert.equal(t.withSpace(m, 15e9).suits.word, "Disk too full"); assert.equal(t.withSpace(m, 30e9).suits.level, "good"); assert.equal(t.withSpace({ ...m, state: "ready" }, 1e9).suits.level, "good", "one that is here already isn't affected");
});

test("every built-in drive is told apart", async () => {
  const win = t.readWindows(JSON.stringify([{ name: "Samsung SSD 990 PRO 2TB", size: 2000398934016, bus: "NVMe", kind: "SSD", parts: [{ letter: "C", free: 5e11 }] }, { name: "WDC WD40", size: 4e12, bus: "SATA", kind: "HDD", parts: [{ letter: "D", free: 1e12 }, { letter: "E", free: 2e12 }] }, { name: "Stick", size: 6e10, bus: "USB", kind: "Unspecified", parts: { letter: "F", free: 1 } }, { name: "New", size: 1e12, bus: "NVMe", kind: "Unspecified", parts: [] }]));
  assert.deepEqual(win.map((d) => [d.kind, d.at.join(), d.free]), [["SSD", "C:", 5e11], ["Hard disk", "D:,E:", 3e12], ["SSD", "", 0]]);
  assert.equal(t.readWindows('{"name":"One","size":1000,"bus":"SATA","kind":"SSD","parts":{"letter":"C","free":5}}')[0].free, 5, "a single disk isn't a list in PowerShell's answer");
  const linux = t.readLinux(JSON.stringify({ blockdevices: [{ name: "loop0", type: "loop", size: 2e9 }, { name: "nvme0n1", model: "Fast ", size: 1e12, rota: false, type: "disk", tran: "nvme", fsavail: null, mountpoints: [null], children: [{ name: "crypt", fsavail: "400", mountpoints: ["/", "/home"] }] }] }));
  assert.deepEqual(linux, [{ name: "Fast", kind: "SSD", size: 1e12, free: 400, at: ["/", "/home"] }]);
  const mac = t.readMac(JSON.stringify({ SPStorageDataType: [{ _name: "Macintosh HD", mount_point: "/", size_in_bytes: 1e12, free_space_in_bytes: 3e11, physical_drive: { device_name: "APPLE SSD", medium_type: "ssd", is_internal_disk: "yes" } }, { _name: "Data", mount_point: "/System/Volumes/Data", size_in_bytes: 1e12, free_space_in_bytes: 3e11, physical_drive: { device_name: "APPLE SSD", medium_type: "ssd", is_internal_disk: "yes" } }] }));
  assert.ok(mac.length === 1 && mac[0].free === 3e11 && mac[0].at.length === 2);
  const c = await api("POST", "check"); assert.ok(c.drives.filter((d) => d.here).length === 1 && c.drives[0].size > 0, JSON.stringify(c.drives)); console.log(JSON.stringify(c.drives));
  const { drives, ...old } = t.kvGet("pcCheck", null); t.kvSet("pcCheck", old); assert.equal((await api("GET", "status")).check, null, "a check from an older version is done again");
});

test("Magnitude comes by itself, and what was downloaded already is used again", async () => {
  await api("GET", "status"); await s.close();
  let files = 0; releases.on("request", (q) => { files += q.url === "/file"; });
  const { kvGet, kvSet } = t;
  s = await t.startServer({ dataDir: path.join(root, "fresh"), port: 0, token: "tok", magnitude: true }); base = `http://127.0.0.1:${s.port}`;
  await api("PATCH", "settings", { searchOtherApps: false });
  assert.equal((await api("GET", "magnitude")).soon, true); assert.equal(kvGet("magnitude", null), null);
  const m = await until(async () => { const x = await api("GET", "magnitude"); if (x.job?.status === "failed") throw new Error(x.job.error); return x.installed && x.models.length && x; });
  assert.equal(m.soon, false); assert.equal(files, 1); assert.equal((await api("GET", "models")).length, 0, "no model comes without asking");
  await s.close(); s = await t.startServer({ dataDir: path.join(root, "fresh"), port: 0, token: "tok", magnitude: true }); base = `http://127.0.0.1:${s.port}`;
  await new Promise((r) => setTimeout(r, 2500)); assert.equal(files, 1, "it stays installed");
  await s.close(); s = await t.startServer({ dataDir: path.join(root, "fresh"), port: 0, token: "tok" }); base = `http://127.0.0.1:${s.port}`; kvSet("magnitude", null);
  await s.close(); s = await t.startServer({ dataDir: path.join(root, "fresh"), port: 0, token: "tok", magnitude: true }); base = `http://127.0.0.1:${s.port}`;
  await until(async () => (await api("GET", "magnitude")).installed); assert.equal(files, 1, "what is there already is used");
});
