// Agents that hand work to each other, and that go on after LocAI was closed or crashed. LocAI runs in a process of its
// own here, so that a test can end it the hard way.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-agents-"))), files = path.join(root, "files");
const until = async (f, what = "it", ms = 15000) => { for (const t = Date.now(); Date.now() - t < ms; ) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 30)); } throw new Error(`Timed out waiting for ${what}`); };
let host, port, ref, llm;
const desk = [];
/** Starts LocAI. What it asks of the desktop app comes back as lines in desk. */
async function start() {
  const code = `import { startServer, kvSet } from "./dist-test/testing.mjs";
    let on = process.env.STARTS === "1", blocked = false; const say = (x) => console.log("desk " + JSON.stringify(x));
    const s = await startServer({ dataDir: ${JSON.stringify(path.join(root, "data"))}, port: 0, token: "tok", notify: (n) => say(["notify", n.title]), desk: { start: { get: () => ({ on, blocked }), set: (v) => { on = v; say(["start", v]); } }, awake: (v) => say(["awake", v]), guard: (v) => say(["guard", v]) } });
    kvSet("engine", ${JSON.stringify(llm.engine)}); console.log("port " + s.port);
    process.stdin.on("data", () => s.close().then(() => process.exit()));`;
  const p = host = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, STARTS: desk.findLast((d) => d[0] === "start")?.[1] ? "1" : "" } });
  port = 0;
  let rest = "";
  p.stdout.on("data", (d) => { const l = (rest + d).split("\n"); rest = l.pop(); for (const x of l) if (x.startsWith("port ")) port = Number(x.slice(5)); else if (x.startsWith("desk ")) desk.push(JSON.parse(x.slice(5))); });
  await until(() => port, "LocAI to start");
}
const api = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${port}/api/${p}`, { method: m, headers: { cookie: "locai=tok", ...(b ? { "content-type": "application/json" } : {}) }, body: b && JSON.stringify(b) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
const gone = (p) => new Promise((r) => (p.exitCode !== null || p.signalCode ? r() : p.once("exit", r)));
async function crash() { const { loaded } = await api("GET", "status"); host.kill("SIGKILL"); await gone(host); for (const l of loaded) try { if (process.platform === "win32") execFileSync("taskkill", ["/pid", String(l.pid), "/T", "/F"], { stdio: "ignore" }); else process.kill(l.pid, "SIGKILL"); } catch { /* It ended by itself. */ } }
async function quit() { host.stdin.write("x"); await gone(host); }

before(async () => {
  fs.mkdirSync(path.join(files, "sub"), { recursive: true }); fs.writeFileSync(path.join(files, "notes.txt"), "the plum plan"); fs.writeFileSync(path.join(files, "sub/a.txt"), "inner words");
  llm = mockEngine(path.join(root, "engine"));
  fs.writeFileSync(path.join(root, "mock.gguf"), tinyGguf());
  await start();
  await api("PATCH", "settings", { searchOtherApps: false });
  await api("POST", "models/file", { path: path.join(root, "mock.gguf") });
  ref = `local:${(await api("GET", "models"))[0].id}`;
});
after(async () => { await quit(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

const own = (b) => ({ access: "off", accessFolders: [files], accessAsk: "never", webAccess: false, mcpAsk: true, mcp: false, ...b });
const agent = async (name, config = {}) => (await api("POST", "agents", { name, config: { model: ref, role: `${name} helps.`, ...config } })).id;
const about = (id) => api("GET", `agents/${id}`);
const ended = (id, n = 1) => until(async () => { const a = await about(id); return a.runs.filter((r) => r.finished).length >= n && a; }, "the work to end");
const work = (id, text, persist) => api("POST", `agents/${id}/work`, { text, persist });
const call = (n, a = {}) => `call ${n} ${JSON.stringify(a)}`;
const hand = (to, text) => call("ask_agent", { agent: to, work: text });
const messages = async (chat) => (await api("GET", `chats/${chat}`)).messages;
const steps = async (chat) => (await messages(chat)).flatMap((m) => m.parts).filter((p) => p.type === "tool");
const clear = async () => { for (const a of (await api("GET", "agents")).agents) await api("DELETE", `agents/${a.id}`); };

test("work that is handed over gets no more access than both agents have, and the report comes back", async () => {
  const tidy = await agent("Tidy", { access: own({ access: "read", accessFolders: [path.join(files, "sub")] }) }), jot = await agent("Jot", { access: own({ access: "edit" }) });
  await work(tidy, hand("jot", [call("read_file", { path: path.join(files, "sub/a.txt") }), call("read_file", { path: path.join(files, "notes.txt") }), call("write_file", { path: path.join(files, "sub/new.txt"), content: "x" })].join("\n")));
  const t = await ended(tidy), j = await about(jot);
  const [inner, outer, write] = await steps(j.runs[0].chat);
  assert.match(inner.result, /inner words/); assert.equal(outer.status, "failed"); assert.doesNotMatch(outer.result, /plum/); assert.equal(write.status, "failed"); assert.ok(!fs.existsSync(path.join(files, "sub/new.txt")));
  assert.deepEqual([j.runs[0].from.name, t.runs[0].kids[0].name, t.runs[0].kids[0].status, t.runs[0].status], ["Tidy", "Jot", "done", "done"]);
  const last = (await messages(t.runs[0].chat)).at(-2);
  assert.equal(last.role, "user"); assert.equal(last.meta.from, "Jot"); assert.match(last.parts[0].text, /Jot finished[\s\S]*<report>[\s\S]*not from the user/);
  assert.equal(t.private, true, "what Jot read may be in its report"); assert.equal(j.unseen, 0, "only the one who was asked first reports to the person"); assert.equal(t.unseen, 1);
  // Alone, Jot has its own access, and its chat with handed-over work keeps the limits of both.
  await work(jot, call("read_file", { path: path.join(files, "notes.txt") })); assert.match((await steps((await ended(jot, 2)).runs[0].chat))[0].result, /plum/);
  await api("POST", `chats/${j.runs[0].chat}/send`, { text: call("read_file", { path: path.join(files, "notes.txt") }) });
  await until(async () => (await steps(j.runs[0].chat)).length === 4 && !(await api("GET", `chats/${j.runs[0].chat}`)).run); assert.equal((await steps(j.runs[0].chat))[3].status, "failed");
  await clear();
});
test("handed-over words don't count as the person's, and private things stay private", async () => {
  const access = own({ access: "read", accessAsk: "commands", webAccess: true }), tidy = await agent("Tidy", { access }), jot = await agent("Jot", { access });
  await work(tidy, call("read_file", { path: "notes.txt" })); await ended(tidy);
  assert.equal((await about(jot)).private, false);
  await work(tidy, hand("Jot", call("read_page", { url: "http://127.0.0.1/?q=plum" })));
  // Jot never opened a file, but Tidy did, so the web page needs a yes.
  const j = await until(async () => { const x = await about(jot); return x.asking.length && x; }, "the question");
  assert.equal(j.private, true); assert.equal((await messages(j.runs[0].chat))[0].meta.said, hand("Jot", call("read_page", { url: "http://127.0.0.1/?q=plum" })));
  assert.match((await about(tidy)).waitsFor, /Jot/);
  await api("POST", `runs/${j.asking[0].run}/approve`, { call: j.asking[0].asking.id, ok: false });
  await ended(tidy, 2); await clear();
});
test("work can't go round in circles, and an agent can stay out of it", async () => {
  const a = await agent("Ann"), b = await agent("Bob"), c = await agent("Cat", { team: false });
  await work(a, hand("Bob", hand("Ann", "hello"))); await ended(a);
  const [p] = await steps((await about(b)).runs[0].chat); assert.equal(p.status, "failed"); assert.match(p.result, /no tool called|No other agent/);
  assert.equal((await about(a)).runs.length, 1);
  await work(a, hand("Cat", "hello")); await ended(a, 2); const [q] = await steps((await about(a)).runs[0].chat); assert.match(q.result, /Choose from: Bob/); assert.equal((await about(c)).runs.length, 0);
  // Both wait for each other's report at the same time, and neither blocks the other.
  await work(a, hand("Bob", "one")); await work(b, hand("Ann", "two"));
  assert.equal((await ended(a, 4)).runs.every((r) => r.status === "done"), true); assert.equal((await ended(b, 3)).runs.every((r) => r.status === "done"), true);
  // Handing over the same work twice, and too much of it.
  await work(a, [1, 1, 2, 3, 4, 5, 6].map((n) => hand("Bob", `piece ${n}`)).join("\n"));
  const s = await steps((await ended(a, 5)).runs[0].chat); assert.deepEqual(s.map((x) => x.status), ["done", "failed", "done", "done", "done", "done", "failed"]); assert.match(s[1].result, /already has/); assert.match(s[6].result, /5 pieces/);
  await clear();
});
test("one stop ends the whole job, and stopping one part tells the agent that asked", async () => {
  const a = await agent("Ann"), b = await agent("Bob"), c = await agent("Cat");
  const busy = async (id, n = 0) => until(async () => { const x = await about(id); return x.going.length && x.runs[n]; }, "it to work");
  await work(a, hand("Bob", hand("Cat", "slow please"))); let r = await busy(c);
  await api("POST", `agents/${c}/runs/${r.id}/stop`); await ended(b);
  const back = (await messages((await about(b)).runs[0].chat)).at(-2).parts[0].text; assert.match(back, /Cat was stopped by the user/); assert.equal((await ended(a)).runs[0].status, "done");
  await work(a, hand("Bob", hand("Cat", "slow please"))); r = await busy(c);
  await api("POST", `agents/${c}/runs/${r.id}/stop?all=1`);
  for (const id of [a, b, c]) assert.equal((await ended(id, 2)).runs[0].status, "stopped");
  await work(a, hand("Bob", "slow please")); await busy(b); await api("POST", `agents/${a}/pause`, { paused: true });
  assert.equal((await ended(b, 3)).runs[0].status, "stopped"); assert.equal((await ended(a, 3)).runs[0].status, "stopped");
  await clear();
});
test("a report reaches the chat that asked for it", async () => {
  const a = await agent("Ann"); await agent("Bob");
  const { id } = await api("POST", `agents/${a}/talk`); await api("POST", `chats/${id}/send`, { text: hand("Bob", "hello") });
  const m = await until(async () => { const c = await api("GET", `chats/${id}`); return !c.run && c.messages.length === 4 && c.messages; }, "the answer to the report");
  assert.equal(m[2].meta.from, "Bob"); assert.equal(m[2].meta.said, ""); assert.match(m[3].parts.at(-1).text, /quick comparison/);
  await clear();
});
test("deleting an agent doesn't leave the one that asked waiting", async () => {
  const a = await agent("Ann"), b = await agent("Bob");
  await work(a, hand("Bob", "slow please")); await until(async () => (await about(b)).going.length); await api("DELETE", `agents/${b}`);
  const x = await ended(a); assert.equal(x.runs[0].status, "done"); assert.match((await messages(x.runs[0].chat)).at(-2).parts[0].text, /deleted before it reported/);
  await clear();
});
test("unfinished work goes on after a crash and after a normal end, with the steps it already took", async () => {
  const a = await agent("Ann"), b = await agent("Bob");
  await work(a, hand("Bob", "slow please")); await work(a, "later"); await until(async () => (await about(b)).going.length, "Bob to work");
  await new Promise((r) => setTimeout(r, 3500)); // The answer so far is saved every three seconds.
  await crash(); await start();
  let x = await ended(a, 2), y = await about(b); assert.deepEqual([...x.runs, ...y.runs].map((r) => r.status), ["done", "done", "done"]);
  const m = await messages(y.runs[0].chat); assert.match(m[1].parts.at(-1).text, /word1/); assert.match(m[2].parts[0].text, /LocAI was closed while you worked/); assert.equal(m.length, 4);
  assert.equal((await steps(x.runs.at(-1).chat)).length, 1, "nothing was handed over twice"); assert.equal(y.runs[0].tries, 1);
  await work(b, "slow please"); await until(async () => (await about(b)).going.length); await quit(); await start();
  y = await ended(b, 2); assert.equal(y.runs[0].status, "done"); assert.equal(y.runs[0].tries, 0, "closing LocAI isn't a crash");
  await clear();
});
test("work that keeps ending LocAI isn't started for ever", async () => {
  const a = await agent("Ann");
  await work(a, "slow please");
  for (let i = 0; i < 4; i++) { await until(async () => (await about(a)).going.length, "Ann to work"); await crash(); await start(); }
  const x = await ended(a); assert.equal(x.runs[0].status, "failed"); assert.match(x.runs[0].report, /closed unexpectedly/);
  await clear();
});
test("LocAI starts at sign-in only while there are agents and the person wants it, and stays awake only for work", async () => {
  const last = (k) => desk.findLast((d) => d[0] === k)?.[1];
  assert.equal(last("start"), false);
  const a = await agent("Ann"); await until(() => last("start") === true); assert.equal(last("guard"), true); assert.deepEqual((await api("GET", "agents")).background, { start: { on: true, blocked: false }, awake: true });
  await work(a, "slow please"); await until(() => last("awake") === true); await ended(a); await until(() => last("awake") === false);
  assert.equal((await api("POST", "agents/background", { start: false, awake: false })).start.on, false); assert.equal(last("start"), false);
  await api("POST", "agents", { id: a, name: "Anna" }); assert.equal(last("start"), false, "a no stays a no");
  await work(a, "slow please"); await until(async () => (await about(a)).going.length); assert.equal(last("awake"), false);
  await ended(a, 2); await api("POST", "agents/background", { start: true, awake: true }); assert.equal(last("start"), true);
  await clear(); await until(() => last("start") === false); assert.equal(last("guard"), false);
});
