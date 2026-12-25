// Agents that run on Hermes, with a stand-in for its Python. The real one runs in tests/hermes-real.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-hermes-"))), files = path.join(root, "files"), H = { cookie: "locai=tok" };
const until = async (f, what = "it", ms = 15000) => { for (const t = Date.now(); Date.now() - t < ms; ) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 30)); } throw new Error(`Timed out waiting for ${what}`); };
let s, base, source, big, small, llm;
const api = async (m, p, b) => { const r = await fetch(`${base}/${p}`, { method: m, headers: { ...H, ...(b ? { "content-type": "application/json" } : {}) }, body: b && JSON.stringify(b) }), j = await r.json().catch(() => null); if (!r.ok) throw new Error(j?.error); return j; };
const own = (b) => ({ access: "off", accessFolders: [files], accessAsk: "never", webAccess: false, mcpAsk: true, mcp: false, ...b });
const agent = async (config = {}) => (await api("POST", "agents", { name: "Sorter", config: { model: big, role: "Sorts notes.", engine: "hermes", access: own(), ...config } })).id;
const start = async (id, text, chat) => { chat ??= (await api("POST", `agents/${id}/talk`)).id; return { chat, run: (await api("POST", `chats/${chat}/send`, { text })).run }; };
const end = async ({ chat, run }) => { const r = await fetch(`${base}/runs/${run}`, { headers: H }); let last; for (const l of (await r.text()).split("\n")) if (l.startsWith("data:")) last = JSON.parse(l.slice(5)); return { chat, ...last.message }; };
const say = async (...a) => end(await start(...a)), text = (m) => m.parts.filter((p) => p.type === "text").map((p) => p.text).join(""), steps = (m) => m.parts.filter((p) => p.type === "tool");
const call = (n, a = {}) => `call ${n} ${JSON.stringify(a)}`, home = (id) => path.join(root, "data/hermes/agents", id);

before(async () => {
  fs.mkdirSync(files); fs.writeFileSync(path.join(files, "notes.txt"), "the plum plan"); fs.writeFileSync(path.join(root, "outside.txt"), "far away");
  // An archive with nothing in it.
  source = http.createServer((q, r) => r.end(gzipSync(Buffer.alloc(1024)))); await new Promise((ok) => source.listen(0, "127.0.0.1", ok));
  process.env.LOCAI_HERMES_SOURCE = `http://127.0.0.1:${source.address().port}/x.tar.gz`;
  const t = await import("../dist-test/testing.mjs"); llm = mockEngine(path.join(root, "engine"));
  s = await t.startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" }); base = `http://127.0.0.1:${s.port}/api`; t.kvSet("engine", llm.engine);
  fs.writeFileSync(path.join(root, "big.gguf"), tinyGguf(undefined, 131072)); fs.writeFileSync(path.join(root, "small.gguf"), tinyGguf());
  await api("PATCH", "settings", { searchOtherApps: false });
  for (const n of ["big", "small"]) await api("POST", "models/file", { path: path.join(root, `${n}.gguf`) });
  const all = await api("GET", "models"); big = `local:${all.find((m) => m.name === "big").id}`; small = `local:${all.find((m) => m.name === "small").id}`;
});
after(async () => { await s.close(); source.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

test("a download that isn't Hermes is refused and cleaned up, and an agent says what is missing", async () => {
  assert.equal((await api("GET", "hermes")).installed, null);
  await api("POST", "hermes/install"); await assert.rejects(api("POST", "hermes/install"), /already installing/);
  const h = await until(async () => { const x = await api("GET", "hermes"); return x.job?.status === "failed" && x; });
  assert.match(h.job.error, /doesn't contain Hermes/); assert.equal(h.installed, null);
  assert.ok(!fs.readdirSync(path.join(root, "data/hermes")).some((f) => /^\d/.test(f)));
  assert.match((await say(await agent(), "Hello")).meta.error, /Hermes isn't installed/);
  process.env.LOCAI_HERMES_STANDIN = JSON.stringify([process.execPath, path.join(path.dirname(fileURLToPath(import.meta.url)), "mock-hermes.mjs")]);
});

test("an agent on Hermes answers with LocAI's tools and keeps to its own limits", async () => {
  const id = await agent({ access: own({ access: "read" }) }); await api("PATCH", "settings", { access: "full", accessAsk: "never" });
  const a = await say(id, "Compare them"); assert.match(text(a), /quick comparison/); assert.equal(a.parts[0].type, "reasoning"); assert.ok(a.meta.output > 0 && !a.meta.error);
  const b = await say(id, [call("read_file", { path: path.join(files, "notes.txt") }), call("read_file", { path: path.join(root, "outside.txt") }), call("write_file", { path: path.join(files, "new.txt"), content: "x" })].join("\n"), a.chat), [one, two, three] = steps(b);
  assert.match(one.result, /plum plan/); assert.equal(two.status, "failed"); assert.doesNotMatch(two.result, /far away/); assert.equal(three.status, "failed"); assert.ok(!fs.existsSync(path.join(files, "new.txt")));
  const sent = llm.seen().at(-1); assert.match(sent.messages[0].content, /You are Sorter[^]*Sorts notes/); assert.match(JSON.stringify(sent.messages), /Compare them[^]*quick comparison/);
  // Each call and its result stand on their own.
  assert.ok(sent.messages.every((m, i) => (m.tool_calls || []).length < 2 && (!m.tool_calls || sent.messages[i + 1].tool_call_id === m.tool_calls[0].id)));
  await api("PATCH", "settings", { access: "off" });
});

test("its calls wait for a yes, and a no is respected", async () => {
  const id = await agent({ access: own({ access: "edit", accessAsk: "changes" }) }), file = path.join(files, "new.txt"), go = async (ok) => {
    const r = await start(id, call("write_file", { path: file, content: "hello" })), g = await until(async () => (await api("GET", `agents/${id}`)).asking[0], "the question");
    assert.ok(!fs.existsSync(file)); await api("POST", `runs/${r.run}/approve`, { call: g.asking.id, ok }); return steps(await end(r))[0];
  };
  assert.equal((await go(false)).status, "declined"); assert.ok(!fs.existsSync(file)); assert.equal((await go(true)).status, "done"); assert.equal(fs.readFileSync(file, "utf8"), "hello");
});

test("the door to the model needs the key of this answer and leads nowhere else", async () => {
  assert.equal(text(await say(await agent(), "sneak")), "401 401 404");
});

test("problems are told in plain words", async () => {
  const id = await agent();
  assert.match((await say(id, "break")).meta.error, /RuntimeError: made up/);
  assert.match((await say(await agent({ model: small }), "Hello")).meta.error, /64,000[^]*room for 4,096/);
  assert.match((await say(id, "room for 1 messages")).meta.error, /^context_length_exceeded/);
  const r = await start(id, "slow please"); await until(() => llm.seen().some((x) => /slow please/.test(JSON.stringify(x.messages.at(-1)))), "the model"); await api("POST", `runs/${r.run}/stop`);
  assert.equal((await end(r)).meta.stopped, true);
});

test("skills it wrote can be read, shared and removed, and looking back ends for the next answer", async () => {
  const id = await agent(), a = await say(id, "learn this"), step = steps(a)[0]; assert.ok(step.label === "Write its skill" && step.kind === "skill" && step.status === "done");
  const [k] = (await api("GET", `agents/${id}`)).skills; assert.ok(k.id === "office/sort-notes" && k.title === "Sort notes" && k.about === "Sort notes by date."); assert.deepEqual(k.files, ["references/dates.md"]);
  // The first one would look back for a minute. The next answer doesn't wait for it, and makes up for it.
  const at = Date.now(); await say(id, "Hello", a.chat); assert.ok(Date.now() - at < 10000);
  await until(() => fs.readFileSync(path.join(home(id), "since.txt"), "utf8") === "0\n10\n"); await until(async () => { await say(id, "Hello", a.chat); return /3\n$/.test(fs.readFileSync(path.join(home(id), "since.txt"), "utf8")); });
  await api("POST", `agents/${id}/skills/share`, { id: k.id }); assert.match(JSON.stringify(await api("GET", "skills")), /Sort notes by date/);
  await assert.rejects(api("DELETE", `agents/${id}/skills?id=..%2F..`), /gone/); await api("DELETE", `agents/${id}/skills?id=${encodeURIComponent(k.id)}`); assert.deepEqual((await api("GET", `agents/${id}`)).skills, []);
  await say(id, "learn it again, quick"); assert.equal((await api("GET", `agents/${id}`)).skills.length, 1); await api("DELETE", `agents/${id}/notes`); assert.equal((await api("GET", `agents/${id}`)).skills.length, 0);
  await say(id, "learn once more"); await api("DELETE", `agents/${id}`); assert.ok(!fs.existsSync(home(id)));
});

test("work it does alone ends with a report, and an agent goes back to LocAI's own loop at any time", async () => {
  const id = await agent(); await api("POST", `agents/${id}/work`, { text: "say\nAll sorted." });
  const a = await until(async () => { const x = await api("GET", `agents/${id}`); return x.runs[0].finished && x; }); assert.equal(a.runs[0].status, "done"); assert.match(a.runs[0].report, /All sorted/);
  await api("POST", "agents", { id, config: { engine: "locai" } }); assert.match(text(await say(id, "learn this")), /quick comparison/); assert.deepEqual((await api("GET", `agents/${id}`)).skills, []);
});
