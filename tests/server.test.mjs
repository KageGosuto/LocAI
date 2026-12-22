import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { startServer } from "../dist-test/testing.mjs";
import { mockHub } from "./mock-hub.mjs";
import { mockLlm } from "./mock-llm.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "locai-"));
let s, base, llm, hub, ref;
const H = { cookie: "locai=tok" };
const api = async (m, p, b) => {
  const raw = b instanceof Buffer;
  const r = await fetch(base + p, { method: m, headers: { ...H, ...(b && !raw ? { "content-type": "application/json" } : {}) }, body: raw ? b : b && JSON.stringify(b) });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status });
  return j;
};
async function follow(run, on = () => {}) {
  const r = await fetch(`${base}/api/runs/${run}`, { headers: H });
  let rest = "", last;
  for await (const c of r.body) { const l = (rest + Buffer.from(c)).split("\n"); rest = l.pop(); for (const x of l) if (x.startsWith("data:")) { last = JSON.parse(x.slice(5)); await on(last); } }
  return last.message;
}
const until = async (f, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms; ) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 30)); } throw new Error("Timed out"); };
const raw = (o) => new Promise((ok, bad) => http.get({ host: "127.0.0.1", port: s.port, agent: new http.Agent(), ...o }, (r) => { r.resume(); ok(r.statusCode); }).on("error", bad));

before(async () => {
  fs.mkdirSync(path.join(root, "hub/demo/m"), { recursive: true });
  fs.writeFileSync(path.join(root, "hub/demo/m/model.safetensors"), Buffer.alloc(300000, 7));
  fs.writeFileSync(path.join(root, "hub/demo/m/config.json"), '{"model_type":"llama","max_position_embeddings":2048}');
  hub = await mockHub(path.join(root, "hub"));
  llm = await mockLlm();
  s = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" });
  base = `http://127.0.0.1:${s.port}`;
  await api("PATCH", "/api/settings", { hfEndpoint: hub.url, searchOtherApps: false });
  const p = await api("POST", "/api/providers", { name: "Mock", url: llm.url, key: "k" });
  assert.deepEqual(p.models, ["mock-large"]);
  ref = `provider:${p.id}:mock-large`;
});
after(async () => { await s.close(); llm.close(); hub.close(); fs.rmSync(root, { recursive: true, force: true }); setTimeout(() => process.exit(), 200).unref(); });

test("only LocAI's own window gets in", async () => {
  assert.equal(await raw({ path: "/api/status" }), 401);
  assert.equal(await raw({ path: "/api/status", headers: { ...H, host: "evil.example" } }), 403);
  assert.equal(await raw({ path: "/api/status", headers: { ...H, origin: "https://evil.example" } }), 403);
  assert.equal(await raw({ path: "/v1/models" }), 401);
  assert.equal(await raw({ path: "/open?token=wrong" }), 401);
  assert.equal(await raw({ path: "/..%2f..%2fpackage.json" }), 404, "nothing outside the interface folder");
  const { key } = await api("POST", "/api/keys", { name: "t" });
  assert.equal(await raw({ path: "/v1/models", headers: { authorization: `Bearer ${key}` } }), 200);
});
test("a tool waits for approval, runs, and feeds its result back", async () => {
  const c = await api("POST", "/api/chats", { model: ref, options: { tools: ["run_python"] } });
  const { run } = await api("POST", `/api/chats/${c.id}/send`, { text: "use python" });
  let asked = 0;
  const m = await follow(run, async (e) => { if (e.part?.status === "waiting") { asked++; await api("POST", `/api/runs/${run}/approve`, { call: e.part.id, ok: true }); } });
  assert.equal(asked, 1);
  assert.equal(m.parts[0].result, "42");
  assert.match(m.parts.at(-1).text, /The tool said: 42/);
});
test("a declined tool never runs", async () => {
  const c = await api("POST", "/api/chats", { model: ref, options: { tools: ["run_python"] } });
  const { run } = await api("POST", `/api/chats/${c.id}/send`, { text: "use python" });
  const m = await follow(run, async (e) => { if (e.part?.status === "waiting") await api("POST", `/api/runs/${run}/approve`, { call: e.part.id, ok: false }); });
  assert.equal(m.parts[0].status, "declined");
  assert.match(m.parts.at(-1).text, /declined/);
});
test("pages on this computer's network can't be read", async () => {
  const c = await api("POST", "/api/chats", { model: ref, options: { tools: ["read_page"] } });
  const m = await follow((await api("POST", `/api/chats/${c.id}/send`, { text: "private page" })).run);
  assert.equal(m.parts[0].status, "failed");
  assert.match(m.parts[0].result, /blocked/);
});
test("answers can be stopped, retried and edited into branches", async () => {
  const c = await api("POST", "/api/chats", { model: ref });
  const a = await api("POST", `/api/chats/${c.id}/send`, { text: "slow please" });
  await assert.rejects(api("POST", `/api/chats/${c.id}/send`, { text: "again" }), /still answering/);
  let n = 0;
  const m = await follow(a.run, async () => { if (++n === 5) await api("POST", `/api/runs/${a.run}/stop`, {}); });
  assert.equal(m.meta.stopped, true);
  assert.match(m.parts[0].text, /^word0/);
  await follow((await api("POST", `/api/chats/${c.id}/send`, { text: "sorts", parent: null })).run);
  const last = (await api("GET", `/api/chats/${c.id}`)).leaf;
  const b = await api("POST", `/api/chats/${c.id}/send`, { retry: last });
  await follow(b.run);
  const chat = await api("GET", `/api/chats/${c.id}`);
  assert.equal(chat.messages.filter((x) => x.parent === null).length, 2);
  assert.equal(chat.messages.filter((x) => x.parent === b.user.id).length, 2);
  assert.match((await api("GET", `/api/chats/${c.id}/export?format=md`)).text, /quick comparison/);
  assert.ok((await api("GET", "/api/chats?q=quick%20comparison")).some((x) => x.id === c.id));
});
test("attached documents reach the model", async () => {
  const col = await api("POST", "/api/collections", { name: "Notes" });
  await api("POST", `/api/collections/${col.id}/documents?name=a.md`, Buffer.from("The boiler pressure should stay near 1.5 bar.\n\nThe garden gate code changes monthly."));
  const c = await api("POST", "/api/chats", { model: ref, options: { collections: [col.id] } });
  await follow((await api("POST", `/api/chats/${c.id}/send`, { text: "What boiler pressure is right?", attachments: [{ name: "x.txt", type: "text/plain", data: Buffer.from("attached words").toString("base64") }] })).run);
  const sent = llm.seen.at(-1).messages.at(-1).content;
  assert.match(sent, /1\.5 bar/); assert.match(sent, /attached words/);
});
test("recipes write datasets and drop weak rows", async () => {
  const d = await api("POST", "/api/datasets?name=seed.csv", Buffer.from("topic\nrivers\nreject me\nhills\n"));
  const spec = { source: { kind: "dataset", id: d.id, count: 10 }, model: ref, temperature: 0.5, parallel: 2, keep: ["question", "answer"], steps: [{ id: "1", name: "pair", kind: "fields", fields: ["question", "answer"], prompt: "{{topic}}" }, { id: "2", name: "score", kind: "check", minimum: 4, prompt: "{{topic}}" }] };
  assert.equal((await api("POST", "/api/recipes/preview", spec))[1].rejected, true);
  const { id } = await api("POST", "/api/recipes", { name: "Pairs", spec });
  const job = await api("POST", `/api/recipes/${id}/run`);
  const done = await until(async () => { const j = await api("GET", `/api/jobs/${job.id}`); return j.status !== "running" && j; });
  assert.equal(done.status, "done"); assert.equal(done.state.rejected, 1);
  const out = await api("GET", `/api/datasets/${done.state.dataset}`);
  assert.equal(out.info.rows, 2); assert.equal(out.preview[0].example.messages.length, 2);
});
test("downloads continue a partial file and reject a damaged one", async () => {
  const folder = path.join(root, "data/models/demo/m");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "model.safetensors.part"), Buffer.alloc(100000, 7));
  await api("POST", "/api/hub/download", { repo: "demo/m", weights: true });
  const one = async () => { const d = (await api("GET", "/api/downloads"))[0]; return d.status !== "running" && d; };
  assert.equal((await until(one)).status, "done");
  const m = (await api("GET", "/api/models?fresh")).find((x) => x.name === "demo/m");
  assert.equal(m.info.context, 2048);
  await api("DELETE", `/api/models/${m.id}`);
  assert.ok(!fs.existsSync(folder));
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "model.safetensors.part"), Buffer.alloc(100000, 9));
  await api("POST", "/api/hub/download", { repo: "demo/m", weights: true });
  const bad = await until(one);
  assert.equal(bad.status, "failed"); assert.match(bad.error, /damaged/);
});
test("MCP servers add tools", async () => {
  await api("POST", "/api/mcp", { name: "Pinger", type: "command", target: `"${process.execPath}" "${path.resolve("tests/mcp-server.mjs")}"`, secrets: { WORD: "hello" } });
  const [m] = await api("GET", "/api/mcp");
  assert.deepEqual(m.tools, ["ping"], m.error);
  assert.ok(!JSON.stringify(m).includes("hello"), "secrets stay on the server");
});
test("a provider's key doesn't follow it to a new address", async () => {
  const [p] = await api("GET", "/api/providers");
  assert.equal(p.hasKey, true);
  await assert.rejects(api("POST", "/api/providers", { id: p.id, name: "Mock", url: "http://127.0.0.1:1/v1" }), /API key again/);
});
test("the network listener serves the public API only", async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  await api("PATCH", "/api/settings", { lanEnabled: true, lanPort: port });
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/status`, { headers: H })).status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${port}/v1/models`)).status, 401);
  await api("PATCH", "/api/settings", { lanEnabled: false });
  await assert.rejects(fetch(`http://127.0.0.1:${port}/v1/models`));
});
