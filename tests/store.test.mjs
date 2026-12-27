// Choosing where models are saved: moving them, stopping halfway, a drive that is gone, and going back.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { mockHub } from "./mock-hub.mjs";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-store-"))), data = path.join(root, "data"), H = { cookie: "locai=tok" };
// Another file system where there is one, because a move inside one drive goes a different way.
const shm = "/dev/shm", other = !process.env.ONE_DRIVE && fs.existsSync(shm) && fs.statSync(shm).dev !== fs.statSync(root).dev ? fs.mkdtempSync(path.join(shm, "locai-store-")) : path.join(root, "other");
fs.mkdirSync(other, { recursive: true });
let t, s, base, hub, llm, id;
const api = async (m, p, b) => {
  const r = await fetch(`${base}/api/${p}`, { method: m, headers: { ...H, ...(b ? { "content-type": "application/json" } : {}) }, body: b && JSON.stringify(b) }), j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.error);
  return j;
};
const until = async (f, ms = 15000) => { for (const at = Date.now(); Date.now() - at < ms; ) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 40)); } throw new Error("Timed out"); };
const move = async (folder) => { const j = await api("POST", "store/move", { folder }); if (!j?.id) return null; return until(async () => { const x = await api("GET", `jobs/${j.id}`); const job = x.job || x; return job.status !== "running" && job; }); };
const start = async () => { s = await t.startServer({ dataDir: data, port: 0, token: "tok" }); base = `http://127.0.0.1:${s.port}`; t.kvSet("engine", llm.engine); };
const models = () => api("GET", "models?fresh"), store = (f) => path.join(f, "LocAI models");
const chat = async () => {
  const c = await api("POST", "chats", { model: `local:${id}` }), { run } = await api("POST", `chats/${c.id}/send`, { text: "hello" }), r = await fetch(`${base}/api/runs/${run}`, { headers: H });
  let rest = "", last; for await (const x of r.body) { const l = (rest + Buffer.from(x)).split("\n"); rest = l.pop(); for (const y of l) if (y.startsWith("data:")) last = JSON.parse(y.slice(5)); }
  return last.message.parts.map((p) => p.text || "").join("");
};

before(async () => {
  fs.mkdirSync(path.join(root, "hub/demo/m"), { recursive: true });
  fs.writeFileSync(path.join(root, "hub/demo/m/model.safetensors"), Buffer.alloc(300000, 7)); fs.writeFileSync(path.join(root, "hub/demo/m/config.json"), '{"model_type":"llama","max_position_embeddings":2048}');
  hub = await mockHub(path.join(root, "hub"));
  t = await import("../dist-test/testing.mjs"); llm = mockEngine(path.join(root, "engine"));
  fs.mkdirSync(path.join(data, "models/a/b"), { recursive: true }); fs.writeFileSync(path.join(data, "models/a/b/mock-Q4_K_M.gguf"), tinyGguf());
  fs.writeFileSync(path.join(data, "models/a/b/large.bin"), Buffer.alloc(9_000_000, 3));
  fs.mkdirSync(path.join(data, "create/models/sub"), { recursive: true }); fs.writeFileSync(path.join(data, "create/models/sub/part.safetensors"), "weights");
  fs.mkdirSync(path.join(data, "magnitude/data/blobs"), { recursive: true }); fs.writeFileSync(path.join(data, "magnitude/data/blobs/one"), "blob");
  if (process.platform !== "win32") fs.symlinkSync("../data/blobs/one", path.join(data, "magnitude/data/name"));
  fs.mkdirSync(path.join(data, "training/r1"), { recursive: true }); fs.writeFileSync(path.join(data, "training/r1/config.json"), JSON.stringify({ modelPath: path.join(data, "models/a/b"), rank: 8 }));
  await start();
  await api("PATCH", "settings", { hfEndpoint: hub.url, searchOtherApps: false });
  id = (await models())[0].id;
});
after(async () => { await s.close(); hub.close(); for (const f of [root, other]) fs.rmSync(f, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); setTimeout(() => process.exit(), 200).unref(); });

test("folders that can't be used are refused with a reason", async () => {
  await assert.rejects(api("POST", "store/look", { folder: "models" }), /doesn't exist/);
  await assert.rejects(api("POST", "store/look", { folder: path.join(root, "nowhere") }), /doesn't exist/);
  await assert.rejects(api("POST", "store/look", { folder: path.join(data, "models") }), /belongs to LocAI/);
  await assert.rejects(api("POST", "store/look", { folder: "" }), /already there/);
  for (const [m, p] of [["GET", "store"], ["POST", "store/look"], ["POST", "store/move"]]) assert.equal(t.phoneMay(m, `/api/${p}`), false, "not from a phone");
});

test("stopping a move leaves everything as it was", async () => {
  // Called without waiting in between, because on one drive a move is over in milliseconds.
  const j = t.startMove(other); assert.throws(() => t.startMove(other), /already moving/); assert.throws(() => t.deleteModel(id), /moving your models/);
  await t.stopMove(); assert.equal((await api("GET", `jobs/${j.id}`)).status, "cancelled");
  assert.ok((await models()).some((m) => m.id === id && m.path.startsWith(data))); assert.deepEqual(fs.readdirSync(other), []);
});

test("models move to another drive and everything still finds them", async () => {
  fs.writeFileSync(path.join(other, "mine.gguf"), tinyGguf());
  await api("PATCH", "settings", { modelFolders: [other] });
  const plan = await api("POST", "store/look", { folder: other });
  assert.equal(plan.shown, store(other)); assert.equal(plan.quick, fs.statSync(other).dev === fs.statSync(root).dev); assert.ok(plan.size > 9e6);
  assert.match(await chat(), /./);
  const j = await move(other); assert.equal(j.status, "done", j.error);
  const all = await models();
  assert.deepEqual(all.map((m) => m.source).sort(), ["LocAI", "Your folder"], "each model is listed once");
  assert.equal(all.find((m) => m.source === "LocAI").id, id, "chats and agents still know it"); assert.ok(all.find((m) => m.id === id).path.startsWith(store(other)));
  assert.equal(fs.statSync(path.join(store(other), "chat/a/b/large.bin")).size, 9_000_000); assert.equal(fs.readFileSync(path.join(store(other), "create/sub/part.safetensors"), "utf8"), "weights"); assert.equal(fs.readFileSync(path.join(store(other), "magnitude/blobs/one"), "utf8"), "blob");
  if (process.platform !== "win32") assert.equal(fs.readlinkSync(path.join(store(other), "magnitude/name")), "../data/blobs/one");
  for (const f of ["models/a", "create/models/sub", "magnitude/data/blobs"]) assert.ok(!fs.existsSync(path.join(data, f)), `${f} is gone`);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, "training/r1/config.json"), "utf8")), { modelPath: path.join(store(other), "chat/a/b"), rank: 8 });
  assert.match(await chat(), /./);
  await assert.rejects(api("POST", "store/look", { folder: other }), /already there/); await assert.rejects(api("POST", "store/look", { folder: store(other) }), /already there/);
});

test("new downloads go to the chosen folder, and models can't touch it", async () => {
  await api("POST", "hub/download", { repo: "demo/m", weights: true });
  await until(async () => (await api("GET", "downloads"))[0]?.status === "done");
  assert.ok(fs.existsSync(path.join(store(other), "chat/demo/m/model.safetensors")));
  t.withPolicy(() => ({ ...t.settings(), access: "full", accessFolders: [other] }), () => { assert.throws(() => t.allowedPath(path.join(store(other), "chat/a/b/large.bin"), true), /off limits/); assert.ok(t.allowedPath(path.join(other, "mine.gguf"))); });
});

test("a missing drive is said, nothing is made in its place, and it works again afterwards", async () => {
  const away = `${other}-away`; fs.renameSync(other, away);
  try {
    assert.ok(!(await models()).some((m) => m.source === "LocAI")); assert.equal((await api("GET", "status")).storeMissing, store(other)); assert.equal((await api("GET", "store")).missing, true);
    await api("GET", "create"); await assert.rejects(api("POST", `models/${id}/load`, {}), /can't be found/);
    await api("DELETE", `downloads/${(await api("GET", "downloads"))[0].id}`); const d = await api("POST", "hub/download", { repo: "demo/m", weights: true });
    assert.match((await until(async () => (await api("GET", "downloads")).find((x) => x.id === d.id && x.status === "failed"))).error, /can't be found/); await api("DELETE", `downloads/${d.id}`);
    assert.ok(!fs.existsSync(other));
    // The drive came back under another letter.
    assert.equal(await move(away), null); assert.ok((await models()).some((m) => m.id === id));
  } finally { fs.renameSync(away, other); }
  assert.equal(await move(other), null); assert.ok((await models()).some((m) => m.id === id));
});

test("a file that is in the way stops the move and nothing changes", async () => {
  const spot = path.join(root, "spot"), clash = path.join(store(spot), "chat/a/b/large.bin");
  fs.mkdirSync(path.dirname(clash), { recursive: true }); fs.writeFileSync(clash, Buffer.alloc(9_000_000, 4));
  const j = await move(spot); assert.equal(j.status, "failed"); assert.match(j.error, /already another file/);
  assert.equal(fs.readFileSync(clash)[0], 4); assert.ok(!fs.existsSync(path.join(store(spot), "chat/a/b/mock-Q4_K_M.gguf")), "what was brought over is taken back");
  assert.ok((await models()).some((m) => m.id === id && m.path.startsWith(store(other))));
});

test("a move that a crash cut off leaves the models where they were", async () => {
  await s.close(); await start();
  const half = path.join(root, "half"), f = path.join(store(half), "chat/a/b/mock-Q4_K_M.gguf");
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, "x"); fs.writeFileSync(path.join(path.dirname(f), "large.bin.moving"), "x");
  t.kvSet("moveMade", [f, path.join(path.dirname(f), "large.bin")]);
  await s.close(); await start();
  assert.deepEqual(fs.readdirSync(half), []); assert.ok((await models()).some((m) => m.id === id));
});

test("the models go back to LocAI's own folder, and the person's files stay", async () => {
  const j = await move(""); assert.equal(j.status, "done", j.error);
  const m = (await models()).find((x) => x.id === id); assert.ok(m.path.startsWith(path.join(data, "models"))); assert.equal((await api("GET", "store")).chosen, false);
  assert.deepEqual(fs.readdirSync(other), ["mine.gguf"]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, "training/r1/config.json"), "utf8")).modelPath, path.join(data, "models/a/b"));
});
