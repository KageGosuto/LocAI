// Looks for, fetches and hands over updates with a made-up release page and a stand-in for the window process.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-up-"))), data = path.join(root, "data");
const small = Buffer.alloc(200000, 5), large = Buffer.alloc(500000, 6), pack = (name, b) => ({ name, size: b.length, sha256: createHash("sha256").update(b).digest("hex") });
let t, s, web, list, asked, host, now;
const until = async (f, ms = 8000) => { for (const from = Date.now(); Date.now() - from < ms; ) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); } throw new Error("Timed out"); };
const api = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${s.port}/api/${p}`, { method: m, headers: { cookie: "locai=tok", "content-type": "application/json" }, body: b && JSON.stringify(b) }), j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
const state = () => api("GET", "updates"), start = async () => { s = await t.startServer({ dataDir: data, port: 0, token: "tok", updater: host }); };
before(async () => {
  web = http.createServer((q, r) => {
    asked.push(q.url);
    if (q.url === "/latest/download/latest.json") return list ? r.end(JSON.stringify(list)) : (r.writeHead(404), r.end());
    const b = { "/download/v99.0.0/LocAI-99.0.0-update.exe": small, "/download/v99.0.0/LocAI-99.0.0-setup.exe": large }[q.url];
    b ? r.end(b) : (r.writeHead(404), r.end());
  });
  await new Promise((ok) => web.listen(0, "127.0.0.1", ok));
  process.env.LOCAI_UPDATES = `http://127.0.0.1:${web.address().port}`;
  t = await import("../dist-test/testing.mjs");
  now = JSON.parse(fs.readFileSync("package.json", "utf8")).version;
});
beforeEach(async () => {
  await s?.close(); fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  Object.assign(t.pace, { first: 1e8, every: 1e8, quiet: 1e8, look: 1e8 }); asked = [];
  const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
  list = { version: "99.0.0", notes: "- Better.", parts: t.partsId(read("blender/version.json"), read("godot/version.json")), setup: pack("LocAI-99.0.0-setup.exe", large), update: pack("LocAI-99.0.0-update.exe", small) };
  host = { installs: true, ran: [], ended: 0, open: true, parts: true, whole: () => host.parts, away: () => !host.open, run: async (file, how) => { if (host.refuse) throw new Error("spawn UNKNOWN"); host.ran.push([path.basename(file), how]); }, quit: () => { host.ended++; } };
});
after(async () => { await s?.close(); web.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); setTimeout(() => process.exit(), 200).unref(); });
const ready = () => until(async () => { const x = await state(); return x.phase === "ready" && x; });

test("versions compare by number, and an odd list is refused", () => {
  assert.ok(t.newer("0.10.0", "0.9.9")); assert.ok(t.newer("1.0.0", "0.99.99")); assert.ok(!t.newer("0.6.0", "0.6.0")); assert.ok(!t.newer("0.5.9", "0.6.0"));
  assert.equal(t.readLatest(list).update.name, "LocAI-99.0.0-update.exe");
  for (const bad of [{ ...list, version: "../1.0.0" }, { ...list, version: undefined }, { ...list, setup: { ...list.setup, name: "..\\evil.exe" } }, { ...list, setup: { ...list.setup, sha256: "" } }, { ...list, update: { ...list.update, name: "a/LocAI-1.exe" } }, null]) assert.throws(() => t.readLatest(bad));
});
test("a new version is found by itself, fetched as the small file and put in when asked", async () => {
  t.pace.first = 30; await start();
  const x = await ready(); assert.equal(x.latest.version, "99.0.0"); assert.equal(x.latest.size, small.length); assert.ok(asked.some((u) => u.endsWith("-update.exe"))); assert.ok(!asked.some((u) => u.endsWith("-setup.exe")));
  await api("POST", "updates/install"); assert.deepEqual(host.ran, [["LocAI-99.0.0-update.exe", "window"]]); await until(() => host.ended === 1);
});
test("the large file is used when Blender or Godot changed or is missing", async () => {
  host.parts = false; await start(); await api("POST", "updates/check"); await ready(); assert.ok(asked.some((u) => u.endsWith("-setup.exe")));
  await s.close(); fs.rmSync(data, { recursive: true, force: true }); host.parts = true; list.parts = "other"; asked = []; await start(); await api("POST", "updates/check"); await ready(); assert.ok(asked.some((u) => u.endsWith("-setup.exe")));
});
test("turned off, it looks and downloads only when asked", async () => {
  await start(); await api("PATCH", "settings", { autoUpdate: false }); await s.close(); Object.assign(t.pace, { first: 10, every: 20, quiet: 10, look: 10 }); host.open = false; await start();
  await new Promise((r) => setTimeout(r, 200)); assert.equal(asked.length, 0);
  assert.equal((await api("POST", "updates/check")).latest.version, "99.0.0"); assert.equal((await state()).phase, ""); assert.equal(asked.length, 1);
  await api("POST", "updates/get"); await ready(); await s.leaving(); await new Promise((r) => setTimeout(r, 100)); assert.equal(host.ran.length, 0, "nothing goes in by itself");
});
test("with the window closed and nothing going on it goes in out of sight", async () => {
  Object.assign(t.pace, { first: 10, quiet: 100, look: 20 }); await start(); await ready();
  await new Promise((r) => setTimeout(r, 300)); assert.equal(host.ran.length, 0, "not while the window is open");
  t.db.prepare("INSERT INTO jobs(id,kind,name,status,config,state,created) VALUES('j','train','x','running','{}','{}',1)").run();
  const add = t.db.prepare("INSERT INTO jobs(id,kind,name,status,config,state,created) VALUES(?,'create','x','done','{}','{}',?)");
  for (let i = 1; i <= 201; i++) {
    add.run("new" + i, i + 1);
    if (i < 199) continue;
    for (const status of ["running", "stopping", "queued"]) {
      t.db.prepare("UPDATE jobs SET status=? WHERE id='j'").run(status);
      assert.match((await state()).busy, /training/);
      assert.equal(t.activeJob(["export"]), undefined);
      assert.throws(() => t.startMove(root), /still going/);
    }
  }
  host.open = false;
  await new Promise((r) => setTimeout(r, 300)); assert.equal(host.ran.length, 0, "not during training"); assert.match((await state()).busy, /training/);
  t.db.prepare("DELETE FROM jobs").run(); await until(() => host.ended === 1); assert.deepEqual(host.ran, [["LocAI-99.0.0-update.exe", "hidden"]]);
});
test("job logs are bounded and released on removal or shutdown", async () => {
  await start();
  for (let i = 0; i < 101; i++) t.addLog("x" + i, "short");
  assert.deepEqual(t.jobLog("x0"), []);
  assert.deepEqual(t.jobLog("x1"), ["short"]);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 1500; j++) t.addLog("big" + i, "a".repeat(2100));
  assert.equal(t.jobLog("big0").length, 0);
  assert.equal(t.jobLog("big2")[0].length, 2000);
  t.db.prepare("INSERT INTO jobs(id,kind,name,status,config,state,created) VALUES('big2','export','x','done','{}','{}',1)").run();
  await api("DELETE", "jobs/big2");
  assert.deepEqual(t.jobLog("big2"), []);
  await s.close(); s = null;
  assert.deepEqual(t.jobLog("big1"), []);
});
test("quitting puts in what is ready, and a second start tells what is new", async () => {
  await start(); await api("POST", "updates/check"); await ready(); await s.leaving(); assert.deepEqual(host.ran, [["LocAI-99.0.0-update.exe", ""]]);
  t.kvSet("updating", { version: now, from: "0.0.1", notes: "- Better.", times: 1 }); await s.close(); list = null; await start();
  assert.deepEqual((await state()).done, { version: now, from: "0.0.1", notes: "- Better." }); await api("POST", "updates/seen"); assert.equal((await state()).done, null);
  await api("POST", "updates/check"); assert.deepEqual(fs.readdirSync(path.join(data, "updates")), [], "the setup file is cleared away");
});
test("an update that doesn't take is tried twice by itself, and by hand after that", async () => {
  await start();
  for (const n of [1, 2]) { await api("POST", "updates/check"); await ready(); await s.leaving(); assert.equal(host.ran.length, n); await s.close(); await start(); assert.match((await state()).problem, /didn't go through/); }
  await api("POST", "updates/check"); const x = await ready(); assert.ok(x.stuck); await s.leaving(); assert.equal(host.ran.length, 2);
  await api("POST", "updates/install"); assert.equal(host.ran.length, 3); await until(() => host.ended === 1);
});
test("a damaged or refused setup file never ends LocAI", async () => {
  await start(); await api("POST", "updates/check"); await ready();
  const file = path.join(data, "updates", "99.0.0", "LocAI-99.0.0-update.exe"); fs.writeFileSync(file, Buffer.alloc(small.length, 9));
  await assert.rejects(api("POST", "updates/install"), /damaged/); assert.equal((await state()).phase, ""); assert.equal(host.ran.length, 0);
  await api("POST", "updates/get"); await ready(); host.refuse = true; await assert.rejects(api("POST", "updates/install"), /Windows didn't let/); assert.equal(host.ended, 0); assert.equal((await state()).phase, "ready");
});
test("a copy from the zip file only says that there is a new version, and a release without the list is fine", async () => {
  host.installs = false; await start(); const x = await api("POST", "updates/check"); assert.equal(x.can, "tell"); assert.equal(x.latest.version, "99.0.0"); assert.equal(asked.length, 1); await assert.rejects(api("POST", "updates/get"));
  list = null; assert.equal((await api("POST", "updates/check")).latest, null); assert.equal((await state()).problem, "");
  list = { version: now }; await api("POST", "updates/check"); assert.match((await state()).problem, /can't be read/);
});
