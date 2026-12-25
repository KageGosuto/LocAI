// The real Hermes inside LocAI, with a stand-in for the model: install, an answer with LocAI's tools and limits, skills
// that it writes by itself, stopping, and clean closing. Set LOCAI_HERMES_SOURCE to get it from somewhere else.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";

const root = process.env.KEEP || fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-hermes-"))), files = path.join(root, "files"), win = process.platform === "win32", began = Date.now();
const log = (...a) => console.log(`${((Date.now() - began) / 1000).toFixed(1).padStart(6)}s`, ...a);
const until = async (f, seconds, what) => { for (const at = Date.now(); Date.now() - at < seconds * 1000; ) { const v = await f(); if (v) return v; await new Promise((ok) => setTimeout(ok, 200)); } throw new Error(`Timed out waiting for ${what}`); };
fs.mkdirSync(files, { recursive: true }); fs.writeFileSync(path.join(files, "notes.txt"), "the plum plan"); fs.writeFileSync(path.join(files, "AGENTS.md"), "secret house rules"); fs.writeFileSync(path.join(root, "outside.txt"), "far away");
const t = await import("../dist-test/testing.mjs"), s = await t.startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" }), base = `http://127.0.0.1:${s.port}/api`;
const api = async (m, p, b) => { const r = await fetch(`${base}/${p}`, { method: m, headers: { cookie: "locai=tok", ...(b ? { "content-type": "application/json" } : {}) }, body: b && JSON.stringify(b) }), j = await r.json().catch(() => null); if (!r.ok) throw new Error(`${p}: ${j?.error}`); return j; };
const mine = () => (win ? spawnSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | % CommandLine"]).stdout : spawnSync("ps", ["-eo", "pid,args"]).stdout).toString().split("\n").filter((l) => l.includes(path.basename(root)) && /python(\.exe)?"? .*hermes\.py/.test(l) && !l.includes("bash"));
const llm = mockEngine(path.join(root, "engine"));
const call = (n, a = {}) => `then ${n} ${JSON.stringify(a)}`;
let failed = false;
try {
  t.kvSet("engine", llm.engine);
  fs.writeFileSync(path.join(root, "big.gguf"), tinyGguf(undefined, 131072)); fs.writeFileSync(path.join(root, "small.gguf"), tinyGguf());
  await api("PATCH", "settings", { searchOtherApps: false });
  for (const n of ["big", "small"]) await api("POST", "models/file", { path: path.join(root, `${n}.gguf`) });
  const models = await api("GET", "models"), ref = (n) => `local:${models.find((m) => m.name.includes(n) || m.id.includes(n)).id}`;
  if (!(await api("GET", "hermes")).installed) await api("POST", "hermes/install");
  let was = "";
  await until(async () => { const h = await api("GET", "hermes"), now = h.job && `${h.job.state.phase} ${h.job.error || ""}`; if (now !== was) log("INSTALL", (was = now)); if (h.job?.status === "failed") throw new Error(h.job.error); return !h.job && h.installed; }, 1500, "the install");
  const app = path.join(root, "data/hermes"), size = (d) => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).reduce((n, f) => n + fs.lstatSync(path.join(f.parentPath, f.name)).size, 0);
  log("SIZE", `${(size(app) / 1e6).toFixed(0)} MB, with its Python ${(size(path.join(root, "data/python")) / 1e6).toFixed(0)} MB more`);
  // Counting held everything up, so connections that ran out meanwhile have to be noticed first.
  await new Promise((ok) => setTimeout(ok, 500));

  const access = { access: "read", accessFolders: [files], accessAsk: "never", webAccess: false, mcpAsk: true, mcp: false };
  const agent = async (name, config) => (await api("POST", "agents", { name, config: { model: ref("big"), role: "Helps.", access, engine: "hermes", ...config } })).id;
  const talk = async (id, text, chat) => { chat ??= (await api("POST", `agents/${id}/talk`)).id; const { run } = await api("POST", `chats/${chat}/send`, { text }); return { chat, run }; };
  const said = async ({ chat, run }) => { const r = await fetch(`${base}/runs/${run}`, { headers: { cookie: "locai=tok" } }); let rest = "", last; for await (const x of r.body) { const l = (rest + Buffer.from(x)).split("\n"); rest = l.pop(); for (const y of l) if (y.startsWith("data:")) last = JSON.parse(y.slice(5)); } log("ANSWER", JSON.stringify(last.message.parts).slice(0, 700), JSON.stringify(last.message.meta)); return { chat, ...last.message }; };
  const say = async (...a) => said(await talk(...a)), text = (m) => m.parts.filter((p) => p.type === "text").map((p) => p.text).join("");
  const id = await agent("Sorter");

  const hello = await say(id, "Compare the two sorts."); assert.match(text(hello), /quick comparison/); assert.ok(hello.parts.some((p) => p.type === "reasoning")); assert.ok(!hello.meta.error && hello.meta.output > 0);
  const ask = llm.seen().at(-1), names = ask.tools.map((x) => x.function.name), system = ask.messages[0].content;
  log("PROMPT", system.length, "letters", names.join(" ")); fs.writeFileSync(path.join(root, "prompt.txt"), system);
  assert.ok(names.includes("read_file") || names.includes("locai_read_file")); assert.ok(["skill_manage", "skill_view", "skills_list"].every((n) => names.includes(n))); assert.ok(!names.some((n) => /terminal|execute_code|web_search|memory|delegate/.test(n)));
  assert.match(system, /You are Sorter/); assert.ok(!/terminal tool|hermes setup/i.test(system));

  const read = names.find((n) => /read_file$/.test(n)), second = await say(id, [call(read, { path: path.join(files, "notes.txt") }), call(read, { path: path.join(root, "outside.txt") }), call("write_file", { path: path.join(files, "new.txt"), content: "x" })].join("\n"), hello.chat);
  const [a, b, c] = second.parts.filter((p) => p.type === "tool"); assert.equal(a.name, "read_file"); assert.match(a.result, /plum plan/); assert.equal(b.status, "failed"); assert.doesNotMatch(b.result, /far away/); if (c) assert.notEqual(c.status, "done"); assert.ok(!fs.existsSync(path.join(files, "new.txt")));
  assert.ok(!JSON.stringify(llm.seen()).includes("house rules"), "it must not read files by itself"); assert.match(JSON.stringify(llm.seen().at(-1).messages), /quick comparison/);

  // Eleven steps are enough for it to look back.
  const long = await say(id, Array.from({ length: 11 }, (_, i) => call(names.find((n) => /list_f/.test(n)), { path: files, note: String(i) })).join("\n"));
  assert.ok(!long.meta.error); const about = await until(async () => { const x = await api("GET", `agents/${id}`); return x.skills.length && x; }, 60, "a skill");
  log("SKILLS", JSON.stringify(about.skills)); assert.equal(about.skills[0].id, "count-files"); assert.match(about.skills[0].about, /Count the files/);
  await until(() => !mine().length, 30, "it to end after looking back");
  const used = await say(id, call("skill_view", { name: "count-files" })), step = used.parts.find((p) => p.type === "tool"); assert.equal(step.kind, "skill"); assert.equal(step.status, "done"); assert.match(step.result, /Count the lines/); assert.match(llm.seen().at(-1).messages[0].content, /count-files/);

  const slow = await talk(id, "slow please"); await until(() => mine().length, 30, "it to start"); await new Promise((ok) => setTimeout(ok, 5000)); await api("POST", `runs/${slow.run}/stop`);
  const cut = await said(slow); assert.ok(cut.meta.stopped); await until(() => !mine().length, 10, "it to stop");
  const tiny = await say(await agent("Tiny", { model: ref("small") }), "Hello"); assert.match(tiny.meta.error, /64,000/);

  const at = path.join(root, "data/hermes/agents", id); log("KEEPS", fs.readdirSync(at, { recursive: true }).filter((f) => fs.statSync(path.join(at, f)).isFile()).slice(0, 40).join(" "));
  const all = fs.readdirSync(at, { recursive: true }).map((f) => path.join(at, f)).filter((f) => fs.statSync(f).isFile()); assert.deepEqual(all.filter((f) => fs.readFileSync(f).includes("Compare the two sorts")), [], "chats must not be kept twice");
  await api("POST", `agents/${id}/skills/share`, { id: "count-files" }); assert.match(JSON.stringify(await api("GET", "skills")), /count-files/);
  await api("DELETE", `agents/${id}/skills?id=count-files`); assert.equal((await api("GET", `agents/${id}`)).skills.length, 0);
  await api("DELETE", `agents/${id}`); assert.ok(!fs.existsSync(at));
  const left = await agent("Late"), run = await talk(left, "slow please"); await until(() => mine().length, 30, "it to start"); void run;
} catch (e) { failed = true; console.error(e); } finally {
  await s.close(); await new Promise((ok) => setTimeout(ok, 1000));
  if (mine().length) { failed = true; console.error("Still running:", mine()); }
  if (!process.env.KEEP) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
log(failed ? "FAILED" : "ALL GOOD"); process.exit(failed ? 1 : 0);
