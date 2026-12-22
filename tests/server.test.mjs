import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { mockHub } from "./mock-hub.mjs";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";
import { mockSources } from "./mock-sources.mjs";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-")));
const files = path.join(root, "files"), win = process.platform === "win32";
let s, base, llm, hub, src, ref;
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
  src = await mockSources(tinyGguf());
  Object.assign(process.env, { LOCAI_GITHUB: src.url, LOCAI_GITHUB_RAW: `${src.url}/raw`, LOCAI_GITHUB_LFS: `${src.url}/lfs`, LOCAI_OLLAMA: src.url, ...(win ? {} : { LOCAI_PYTHON: process.env.LOCAI_PYTHON || "/usr/bin/python3" }) });
  const { startServer, kvSet } = await import("../dist-test/testing.mjs");
  s = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" });
  base = `http://127.0.0.1:${s.port}`;
  llm = mockEngine(path.join(root, "engine"));
  kvSet("engine", llm.engine);
  fs.mkdirSync(path.join(files, "sub"), { recursive: true });
  fs.writeFileSync(path.join(files, "notes.txt"), "first line\nsecond line\n");
  fs.writeFileSync(path.join(files, "sub/plan.md"), "buy apples");
  fs.writeFileSync(path.join(root, "outside.txt"), "outside words");
  fs.symlinkSync(root, path.join(files, "escape"), "junction");
  fs.mkdirSync(path.join(root, "mine")); fs.writeFileSync(path.join(root, "mine/mock.gguf"), tinyGguf());
  await api("PATCH", "/api/settings", { hfEndpoint: hub.url, searchOtherApps: false });
  await api("POST", "/api/models/file", { path: path.join(root, "mine/mock.gguf") });
  ref = `local:${(await api("GET", "/api/models"))[0].id}`;
});
after(async () => { await s.close(); hub.close(); src.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); setTimeout(() => process.exit(), 200).unref(); });

test("only LocAI's own window gets in", async () => {
  assert.equal(await raw({ path: "/api/status" }), 401);
  assert.equal(await raw({ path: "/api/status", headers: { ...H, host: "evil.example" } }), 403);
  assert.equal(await raw({ path: "/api/status", headers: { ...H, origin: "https://evil.example" } }), 403);
  assert.equal(await raw({ path: "/open?token=wrong" }), 401);
  const page = await fetch(`${base}/..%2f..%2fpackage.json`, { headers: H }).then((r) => r.text());
  assert.ok(!page.includes("devDependencies"), "nothing outside the interface folder");
  for (const p of ["/v1/models", "/v1/chat/completions", "/api/providers", "/api/keys"]) { const r = await fetch(base + p, { headers: H }); assert.ok(r.status === 404 || r.headers.get("content-type").includes("html"), `${p} is gone`); }
});
/** Sets the access, sends a message, answers each question with ok, and returns the tool parts. */
async function use(access, text, ok = true, rest) {
  await api("PATCH", "/api/settings", { access: "off", accessFolders: [files], accessAsk: "changes", webAccess: false, ...access });
  const c = await api("POST", "/api/chats", { model: ref });
  const { run } = await api("POST", `/api/chats/${c.id}/send`, { text });
  let asked = 0;
  const m = await follow(run, async (e) => { if (e.part?.status === "waiting") { asked++; await api("POST", `/api/runs/${run}/approve`, { call: e.part.id, ok, rest: rest && e.part.name }); } });
  return Object.assign(m.parts.filter((p) => p.type === "tool"), { asked, message: m });
}
const call = (name, args) => `call ${name} ${JSON.stringify(args)}`;
const offered = () => (llm.seen().at(-1).tools || []).map((t) => t.function.name).sort();
const look = ["find_files", "list_folder", "read_file"], change = [...look, "create_folder", "delete_file", "edit_file", "move_file", "write_file"].sort();

test("each access level offers its own tools", async () => {
  const none = await use({}, call("read_file", { path: "notes.txt" }));
  assert.deepEqual([none[0].status, offered()], ["failed", []]);
  await use({ access: "read" }, "hello"); assert.deepEqual(offered(), look);
  await use({ access: "edit" }, "hello"); assert.deepEqual(offered(), change);
  await use({ access: "full", webAccess: true }, "hello"); assert.deepEqual(offered(), [...change, "read_page", "run_command", "run_python", "web_search"].sort());
  assert.match(llm.seen().at(-1).messages[0].content, /run programs/);
});
test("reading works and never asks", async () => {
  const p = await use({ access: "read" }, [call("list_folder", {}), call("read_file", { path: "notes.txt" }), call("find_files", { text: "APPLES" }), call("find_files", { name: "*.txt" })].join("\n"));
  assert.equal(p.asked, 0);
  const loose = await use({ access: "read" }, [call("find_files", { name: "apples list" }), ...Array(3).fill(call("read_file", { path: "gone.txt" }))].join("\n"));
  assert.match(loose[0].result, /close:[^]*plan\.md, line 1/); assert.match(loose[3].result, /failed twice already/);
  assert.deepEqual(p.map((x) => x.status), ["done", "done", "done", "done"]);
  assert.match(p[0].result, /sub[\\/]/); assert.match(p[1].result, /second line/); assert.match(p[2].result, /plan\.md, line 1/); assert.ok(!p[3].result.includes("outside"));
});
test("nothing outside the chosen folders opens", async () => {
  fs.mkdirSync(path.join(files, ".ssh"), { recursive: true }); fs.writeFileSync(path.join(files, ".ssh/id"), "key words");
  const paths = [path.join(root, "outside.txt"), "../outside.txt", "escape/outside.txt", "escape/data/locai.db", ".ssh/id", "/etc/passwd", "~/.bashrc"];
  const p = await use({ access: "edit", accessAsk: "never" }, [...paths.map((x) => call("read_file", { path: x })), ...paths.map((x) => call("write_file", { path: x, content: "x" })), call("move_file", { from: "notes.txt", to: "../stolen.txt" }), call("delete_file", { path: "." }), call("write_file", { path: ".bashrc", content: "x" }), call("find_files", { text: "key words" })].join("\n"));
  for (const x of p.slice(0, -1)) assert.equal(x.status, "failed", x.args);
  assert.match(p.at(-1).result, /Nothing matches/);
  assert.equal(fs.readFileSync(path.join(root, "outside.txt"), "utf8"), "outside words");
  // The whole-computer level opens other files, but not keys or LocAI's own data.
  const f = await use({ access: "full" }, [call("read_file", { path: path.join(root, "outside.txt") }), call("read_file", { path: ".ssh/id" }), call("read_file", { path: path.join(root, "data/locai.db") })].join("\n"));
  assert.deepEqual(f.map((x) => x.status), ["done", "failed", "failed"]);
});
test("changes ask first and then happen", async () => {
  const p = await use({ access: "edit" }, [call("create_folder", { path: "new" }), call("write_file", { path: "new/a.txt", content: "one two two" }), call("edit_file", { path: "new/a.txt", find: "one", replace: "1" }), call("move_file", { from: "new/a.txt", to: "new/b.txt" }), call("delete_file", { path: "sub/plan.md" })].join("\n"));
  assert.equal(p.asked, 5);
  assert.deepEqual(p.map((x) => x.status), Array(5).fill("done"), JSON.stringify(p.map((x) => x.result)));
  assert.equal(fs.readFileSync(path.join(files, "new/b.txt"), "utf8"), "1 two two");
  assert.ok(!fs.existsSync(path.join(files, "sub/plan.md")));
  assert.ok((await api("GET", "/api/access/log")).some((l) => l.label === "Delete" && l.outcome === "Done"));
});
test("a declined change doesn't happen", async () => {
  const p = await use({ access: "edit" }, call("write_file", { path: "notes.txt", content: "gone" }), false);
  assert.equal(p[0].status, "declined"); assert.match(p.message.parts.at(-1).text, /declined/);
  assert.match(fs.readFileSync(path.join(files, "notes.txt"), "utf8"), /first line/);
});
test("the questions follow the setting", async () => {
  const w = (n) => call("write_file", { path: `n${n}.txt`, content: "x" }), d = (n) => call("delete_file", { path: `n${n}.txt` });
  assert.equal((await use({ access: "edit", accessAsk: "commands" }, [w(1), w(2), d(1), d(2)].join("\n"))).asked, 2);
  assert.equal((await use({ access: "edit", accessAsk: "never" }, [w(1), d(1)].join("\n"))).asked, 0);
  assert.equal((await use({ access: "edit" }, [w(1), w(2), d(1)].join("\n"), true, true)).asked, 2, "one yes covers the same tool for this answer");
});
test("a model without a tool format of its own can use tools too", async () => {
  fs.mkdirSync(path.join(root, "mine/plain")); fs.writeFileSync(path.join(root, "mine/plain/plain.gguf"), tinyGguf("{{ messages }}"));
  await api("POST", "/api/models/file", { path: path.join(root, "mine/plain/plain.gguf") });
  const m = (await api("GET", "/api/models?fresh")).find((x) => x.name.includes("plain"));
  assert.equal(m.info.tools, false);
  await api("PATCH", "/api/settings", { access: "read", accessFolders: [files], webAccess: false });
  const c = await api("POST", "/api/chats", { model: `local:${m.id}` });
  const { run } = await api("POST", `/api/chats/${c.id}/send`, { text: call("read_file", { path: "notes.txt" }) });
  const a = await follow(run);
  assert.deepEqual(a.parts.map((p) => p.type), ["text", "tool", "text"], JSON.stringify(a));
  assert.equal(a.parts[0].text.trim(), "On it."); assert.equal(a.parts[1].status, "done"); assert.match(a.parts[2].text, /The tool said: first line/);
  assert.ok(!llm.seen().at(-1).tools);
  const score = await api("POST", `/api/models/${m.id}/check-tools`);
  assert.equal(score.of, 5); assert.equal((await api("GET", "/api/models")).find((x) => x.id === m.id).score.of, 5);
  await api("PATCH", "/api/settings", { modelFiles: [path.join(root, "mine/mock.gguf")] });
});
test("several calls at once go back to the model one by one", async () => {
  const p = await use({ access: "read" }, `${call("read_file", { path: "notes.txt" })}\n${call("list_folder", {})}`);
  assert.equal(p.length, 2);
  assert.ok(llm.seen().at(-1).messages.every((m) => (m.tool_calls?.length ?? 0) < 2));
});
test("programs run only with whole computer access", async () => {
  const text = [call("run_python", {}).replace("{}", '{"code": "print(6*7)",}'), call("run_command", { command: win ? 'Write-Output (40+2); if ($env:MY_TOKEN) { "leak" } else { "none" }; Write-Output "é $PWD".Length' : "echo $((40+2)); echo ${MY_TOKEN:-none}" })].join("\n");
  process.env.MY_TOKEN = "secret";
  const no = await use({ access: "edit" }, text);
  assert.deepEqual(no.map((x) => x.status), ["failed", "failed"]);
  const p = await use({ access: "full" }, text);
  assert.equal(p.asked, 2); assert.deepEqual(p.map((x) => x.result), ["42", win ? p[1].result : "42\nnone"]); assert.match(p[1].result, /^42\r?\nnone/);
});
test("lowering the level stops what is running", async () => {
  await api("PATCH", "/api/settings", { access: "full", accessAsk: "never" });
  const c = await api("POST", "/api/chats", { model: ref });
  const { run } = await api("POST", `/api/chats/${c.id}/send`, { text: call("run_command", { command: "sleep 30" }) });
  const began = Date.now();
  let off = false;
  const m = await follow(run, async (e) => { if (e.part?.status === "running" && !off) { off = true; setTimeout(() => void api("PATCH", "/api/settings", { access: "off" }), 200); } });
  assert.match(m.parts[0].result, /turned this access off/); assert.ok(Date.now() - began < 8000);
});
test("limits of their own replace the settings, and changes apply at once", async () => {
  const { allowedPath, policy, withPolicy } = await import("../dist-test/testing.mjs");
  await api("PATCH", "/api/settings", { access: "full", accessFolders: [files] });
  const own = { access: "read", accessFolders: [path.join(files, "sub")], accessAsk: "never", webAccess: false, mcpAsk: true };
  await withPolicy(() => own, async () => {
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(policy().access, "read");
    assert.throws(() => allowedPath(path.join(files, "notes.txt")), /outside the folders/);
    assert.throws(() => allowedPath(path.join(files, "sub/x"), true), /reading files only/);
    own.access = "off";
    assert.throws(() => allowedPath(path.join(files, "sub")), /off for this agent/);
  });
  assert.equal(policy().access, "full");
});
test("pages on this computer's network can't be read", async () => {
  const p = await use({ webAccess: true }, call("read_page", { url: "http://169.254.169.254/latest" }));
  assert.equal(p[0].status, "failed"); assert.match(p[0].result, /blocked/);
  assert.equal((await use({ access: "read", webAccess: true }, [call("read_file", { path: "notes.txt" }), call("read_page", { url: "http://127.0.0.1/?q=first" })].join("\n"))).asked, 1, "asks once the chat has seen files");
});
test("a secret folder can't be chosen", async () => {
  await assert.rejects(api("PATCH", "/api/settings", { accessFolders: [path.join(files, ".ssh")] }), /passwords or keys/);
  await assert.rejects(api("PATCH", "/api/settings", { accessFolders: [path.join(root, "data")] }), /belongs to LocAI/);
  await assert.rejects(api("PATCH", "/api/settings", { access: "everything" }), /access level/);
});
test("models come from GitHub, Ollama, links and files", async () => {
  assert.equal((await api("GET", "/api/github/search?q=small"))[0].id, "ann/models");
  const v = await api("GET", "/api/github/files?repo=https://github.com/ann/models");
  assert.deepEqual(v.versions.map((x) => [x.from, x.quant]), [["Release v1", "Q4_K_M"], ["Repository files", "Q8_0"]]);
  for (const x of v.versions) await api("POST", "/api/github/download", { repo: v.repo, key: x.key });
  await api("POST", "/api/ollama/download", { name: "ollama run mini:1b" });
  await assert.rejects(api("POST", "/api/ollama/download", { name: "nothere:1b" }), /no model called/);
  await api("POST", "/api/models/link", { url: `${src.url}/direct.gguf` });
  assert.deepEqual(await api("POST", "/api/models/link", { url: "https://huggingface.co/a/b/tree/main" }), { site: "huggingface", repo: "a/b" });
  const all = await until(async () => { const d = await api("GET", "/api/downloads"); return d.length && d.every((x) => x.status !== "running") && d; });
  assert.deepEqual(all.map((d) => d.error || d.status), ["done", "done", "done", "done"]);
  const names = (await api("GET", "/api/models?fresh")).filter((m) => m.format === "gguf").map((m) => m.path);
  assert.equal(names.length, 5);
  await api("POST", "/api/models/link", { url: `${src.url}/page.gguf` });
  assert.match((await until(async () => { const d = (await api("GET", "/api/downloads")).find((x) => x.title === "page"); return d?.status === "failed" && d; })).error, /./);
  await assert.rejects(api("POST", "/api/models/file", { path: path.join(files, "notes.txt") }), /GGUF/);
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
test("several models answer in one chat and know who said what", async () => {
  fs.writeFileSync(path.join(root, "mine/second.gguf"), Buffer.concat([tinyGguf(), Buffer.alloc(32)]));
  await api("POST", "/api/models/file", { path: path.join(root, "mine/second.gguf") });
  const list = await api("GET", "/api/models"), two = `local:${list.find((m) => `local:${m.id}` !== ref && /second/.test(m.name + m.path)).id}`, nameOf = (r) => list.find((m) => `local:${m.id}` === r).name;
  const c = await api("POST", "/api/chats", { model: ref, options: { models: [ref, two] } }), path2 = async () => { const x = await api("GET", `/api/chats/${c.id}`), by = new Map(x.messages.map((m) => [m.id, m])), out = []; for (let m = by.get(x.leaf); m; m = by.get(m.parent)) out.unshift(m); return out; };
  const ask = async (b) => { const n = llm.seen().length, kinds = []; await follow((await api("POST", `/api/chats/${c.id}/send`, b)).run, (e) => { if (["start", "done", "end"].includes(e.type)) kinds.push(e.type); }); return { kinds, sent: llm.seen().slice(n) }; };
  await api("PATCH", "/api/settings", { access: "off", webAccess: false });
  let r = await ask({ text: "sorts" });
  assert.deepEqual(r.kinds, ["start", "done", "start", "end"]);
  assert.deepEqual((await path2()).map((m) => m.meta.ref), [undefined, ref, two]);
  assert.deepEqual(r.sent[1].messages.map((m) => m.role), ["system", "user"]);
  assert.match(r.sent[1].messages[1].content, new RegExp(`sorts[^]*\\[${nameOf(ref).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} replied\\][^]*your turn`)); assert.match(r.sent[1].messages[0].content, /Other models take part/);
  // Next turn: each model's own answer is its own, the other's is quoted, and roles still take turns.
  r = await ask({ text: "hello" });
  assert.deepEqual(r.sent[0].messages.map((m) => m.role), ["system", "user", "assistant", "user"]);
  assert.match(r.sent[0].messages[3].content, /replied\][^]*\[The user says\]\n\nhello/);
  // One model alone, a model added after an answer, and answers that don't see each other.
  await api("PATCH", `/api/chats/${c.id}`, { options: { models: [ref, two], answering: [two] } });
  await ask({ text: "only you" }); assert.equal((await path2()).at(-1).meta.ref, two);
  await ask({ after: (await path2()).at(-1).id, models: [ref] }); assert.deepEqual((await path2()).slice(-2).map((m) => m.meta.ref), [two, ref]);
  await api("PATCH", `/api/chats/${c.id}`, { options: { models: [ref, two], separate: true } });
  r = await ask({ text: "apart" }); assert.ok(!/your turn/.test(JSON.stringify(r.sent[1].messages)));
  await api("PATCH", `/api/chats/${c.id}`, { options: { models: [ref, two] } });
  // Answering again brings back the models that came after it.
  const before = await path2(); await ask({ retry: before.at(-2).id });
  const after2 = await path2(); assert.deepEqual(after2.slice(-2).map((m) => m.meta.ref), [ref, two]); assert.notEqual(after2.at(-1).id, before.at(-1).id); assert.equal(after2.length, before.length);
  // Stopping ends the whole turn.
  const slow = await api("POST", `/api/chats/${c.id}/send`, { text: "slow please" }); let n = 0;
  await follow(slow.run, async () => { if (++n === 5) await api("POST", `/api/runs/${slow.run}/stop`, {}); });
  assert.equal((await path2()).at(-1).meta.ref, ref);
  assert.equal(typeof (await api("GET", `/api/together?models=${ref},${two}`)).fits, "boolean");
});
test("skills are offered when they fit, picked by hand, written and imported", async () => {
  await api("PATCH", "/api/settings", { access: "off", webAccess: false });
  const ask = async (b) => { const c = await api("POST", "/api/chats", { model: ref }), m = await follow((await api("POST", `/api/chats/${c.id}/send`, b)).run); return { m, sent: llm.seen().at(-1) }; };
  // Only what fits is offered, and a model that opens one gets its instructions.
  let r = await ask({ text: "hello there" }); assert.ok(!r.sent.tools?.length);
  r = await ask({ text: `Please review my code\n${call("use_skill", { name: "code-review" })}` });
  assert.equal(r.m.parts[0].label, "Use a skill"); assert.match(r.m.parts[0].result, /Must fix/);
  await api("PATCH", "/api/settings", { autoSkills: false }); assert.ok(!(await ask({ text: "review my code" })).sent.tools?.length); await api("PATCH", "/api/settings", { autoSkills: true });
  // Picked by hand.
  r = await ask({ text: "about cats", skills: ["story", "gone"] }); assert.match(r.sent.messages.at(-1).content, /called "Story writer"[^]*<\/instructions>[^]*about cats/);
  // The person's own, and a changed built-in one that can go back.
  const { id } = await api("POST", "/api/skills", { title: "Zebra Facts", about: "Lists facts: about zebras.", text: "Give three zebra facts." });
  assert.equal(id, "zebra-facts"); await assert.rejects(api("POST", "/api/skills", { title: "zebra facts", about: "x", text: "y" }), /already/);
  await api("POST", "/api/skills", { id: "story", title: "Story writer", about: "Mine.", text: "My way." });
  const one = async (x) => (await api("GET", "/api/skills")).find((s) => s.id === x);
  assert.deepEqual([(await one("story")).text, (await one("story")).edited, (await one("zebra-facts")).about], ["My way.", true, "Lists facts: about zebras."]);
  await api("DELETE", "/api/skills/story"); assert.match((await one("story")).text, /something happening/); await assert.rejects(api("DELETE", "/api/skills/story"), /comes with LocAI/);
  // From a zip: names can't leave the skill's folder, and other files can be read.
  const { zipSync, strToU8 } = await import("fflate");
  const zip = zipSync({ "pack/one/SKILL.md": strToU8("---\nname: one-thing\ndescription: Does one thing: well\n---\nDo one thing."), "pack/one/more/list.txt": strToU8("alpha"), "../../evil.txt": strToU8("bad"), "pack/two/SKILL.md": strToU8("---\nname: story\ndescription: Another\n---\nTwo.") });
  assert.equal((await api("POST", "/api/skills-import", { name: "p.zip", data: Buffer.from(zip).toString("base64") })).added.length, 2);
  assert.deepEqual([(await one("one-thing")).files, (await one("one-thing")).about, (await one("story-2")).text], [["more/list.txt"], "Does one thing: well", "Two."]); assert.ok(!fs.existsSync(path.join(root, "data/evil.txt")) && !fs.existsSync(path.join(root, "evil.txt")));
  r = await ask({ text: `one thing well\n${call("use_skill", { name: "one-thing", file: "more/list.txt" })}\n${call("use_skill", { name: "one-thing", file: "../../../locai.db" })}` });
  assert.deepEqual(r.m.parts.filter((p) => p.type === "tool").map((p) => p.status), ["done", "failed"]); assert.equal(r.m.parts[0].result, "alpha");
  await assert.rejects(api("POST", "/api/skills-import", { folder: path.join(root, "nowhere") }), /doesn't exist/);
  for (const x of ["zebra-facts", "one-thing", "story-2"]) await api("DELETE", `/api/skills/${x}`);
});
test("the right skill comes first", async () => {
  const t = await import("../dist-test/testing.mjs");
  const first = (x) => t.fitting(x)[0]?.id;
  assert.deepEqual(["Translate this into Spanish: good morning", "Write me an email to my landlord", "Why does this crash with a stack trace?", "Give me a summary of this article", "Plan a week of dinner with a shopping list", "What is the capital of France", "hi"].map(first), ["translate", "email", "debug", "summarize", "meals", undefined, undefined]);
  for (const s of t.skills()) assert.ok(s.text.length > 300 && s.text.length < 2200 && s.words.length > 3 && s.group && s.icon, s.id);
});
test("attached documents reach the model", async () => {
  const col = await api("POST", "/api/collections", { name: "Notes" });
  await api("POST", `/api/collections/${col.id}/documents?name=a.md`, Buffer.from("The boiler pressure should stay near 1.5 bar.\n\nThe garden gate code changes monthly."));
  const c = await api("POST", "/api/chats", { model: ref, options: { collections: [col.id] } });
  await follow((await api("POST", `/api/chats/${c.id}/send`, { text: "What boiler pressure is right?", attachments: [{ name: "x.txt", type: "text/plain", data: Buffer.from("attached words").toString("base64") }] })).run);
  const sent = llm.seen().at(-1).messages.at(-1).content;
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
  const one = async () => { const d = (await api("GET", "/api/downloads")).find((x) => x.title === "demo/m"); return d.status !== "running" && d; };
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
const servers = () => api("GET", "/api/mcp"), ready = (name) => until(async () => { const m = (await servers()).find((x) => x.name === name); return m?.state === "ready" && m; }, 15000);
test("MCP servers add tools", async () => {
  const target = `"${process.execPath}" "${path.resolve("tests/mcp-server.mjs")}"`;
  await api("PATCH", "/api/settings", { access: "off" });
  const { id } = await api("POST", "/api/mcp", { name: "Pinger", type: "command", target, secrets: { WORD: "hello" } });
  assert.equal((await servers())[0].state, "needs-level", "a program needs whole computer access");
  await use({}, "hi"); assert.ok(!offered().some((n) => n.startsWith("Pinger")));
  await api("POST", "/api/mcp", { id, everywhere: true });
  const m = await ready("Pinger");
  assert.deepEqual(m.tools.map((t) => t.name), ["ping", "picture", "wipe", "fail", "book", "compose"]); assert.equal(m.prompts, 1); assert.equal(m.resources, 1);
  assert.ok(!JSON.stringify(m).includes("hello"), "secrets stay on the server");
  const p = await use({}, call("Pinger__ping", {}));
  assert.equal(p.asked, 1); assert.equal(p[0].status, "done", p[0].result); assert.match(p[0].result, /pong hello/);
  const q = await use({ mcpAsk: false }, ["ping", "wipe", "picture", "fail"].map((n) => call(`Pinger__${n}`, {})).join("\n"));
  assert.equal(q.asked, 1, "only the tool that says it destroys things asks"); assert.equal(q[3].status, "failed"); assert.match(q[3].result, /it broke/);
  assert.equal(q[2].media.length, 2); const pic = await fetch(base + q[2].media[0].url, { headers: { ...H, range: "bytes=0-3" } }); assert.equal(pic.status, 206); assert.equal(pic.headers.get("content-type"), "image/png");
  await api("POST", "/api/mcp", { id, off: ["wipe"] });
  await use({}, "hi"); assert.ok(offered().includes("Pinger__ping") && !offered().includes("Pinger__wipe"));
});
test("a tool server can ask the person, use the model, and offer items and prompts", async () => {
  const talk = async (text, action, values) => {
    await api("PATCH", "/api/settings", { mcpAsk: false });
    const c = await api("POST", "/api/chats", { model: ref }), { run } = await api("POST", `/api/chats/${c.id}/send`, { text });
    let q; const m = await follow(run, async (e) => { if (e.part?.ask && !q) { q = e.part.ask; await api("POST", `/api/runs/${run}/reply`, { call: e.part.id, action, values }); } });
    return { q, p: m.parts.find((x) => x.type === "tool") };
  };
  const a = await talk(call("Pinger__book", {}), "accept", { name: "Ann" });
  assert.equal(a.q.message, "Whose name?"); assert.ok(a.q.fields.properties.name); assert.match(a.p.result, /booked for Ann/); assert.ok(!a.p.ask);
  assert.match((await talk(call("Pinger__book", {}), "decline")).p.result, /not booked: decline/);
  assert.match((await talk(call("Pinger__compose", {}), "accept")).p.result, /wrote: Here is a/);
  assert.equal((await talk(call("Pinger__compose", {}), "decline")).p.status, "failed");
  assert.match((await talk(`${call("list_resources", { server: "Pinger" })}`, "accept")).p.result, /test:\/\/menu/);
  assert.match((await talk(`${call("read_resource", { server: "Pinger", uri: "test://menu" })}`, "accept")).p.result, /soup/);
  // The server doesn't say whose call a question is for, so with two chats using it the second question goes to nobody.
  const c1 = await api("POST", "/api/chats", { model: ref }), r1 = (await api("POST", `/api/chats/${c1.id}/send`, { text: call("Pinger__book", {}) })).run; let other;
  const m1 = await follow(r1, async (e) => { if (e.part?.ask && !other) { other = (await talk(call("Pinger__book", {}), "accept", { name: "Bob" })).p.result; await api("POST", `/api/runs/${r1}/reply`, { call: e.part.id, action: "accept", values: { name: "Ann" } }); } });
  assert.match(other, /not booked/); assert.match(m1.parts.find((x) => x.type === "tool").result, /booked for Ann/);
  const o = await api("GET", "/api/mcp-offers"); assert.equal(o.prompts[0].name, "haiku");
  assert.match((await api("POST", "/api/mcp-prompt", { server: o.prompts[0].server, name: "haiku" })).text, /haiku about rain/);
  assert.equal(Buffer.from((await api("POST", "/api/mcp-resource", { server: o.resources[0].server, uri: "test://menu" })).data, "base64").toString(), "soup and bread");
});
test("an online tool server needs the web switch and a sign-in", async () => {
  const { webServer } = await import("./mcp-server.mjs"), web = await webServer();
  await assert.rejects(api("POST", "/api/mcp", { name: "Far", type: "url", target: "http://example.com/mcp" }), /https/);
  await api("PATCH", "/api/settings", { webAccess: false, access: "read", accessAsk: "changes", mcpAsk: false });
  process.env.LOCAI_TEST_ONLINE = "1";
  const { id } = await api("POST", "/api/mcp", { name: "Web", type: "url", target: web.url }), state = async () => (await servers()).find((m) => m.id === id).state;
  assert.equal(await state(), "needs-web"); assert.equal(web.seen.calls, 0);
  await api("PATCH", "/api/settings", { webAccess: true });
  await until(async () => (await state()) === "sign-in");
  const { url } = await api("POST", `/api/mcp/${id}/sign-in`);
  const bad = new URL(url); bad.searchParams.set("state", "forged"); assert.equal((await fetch(bad)).status, 400);
  assert.match(await (await fetch(url)).text(), /signed in to Web/);
  await ready("Web"); assert.equal(web.seen.registered, 1);
  const p = await use({ access: "read", webAccess: true, mcpAsk: false }, `${call("Web__ping", {})}\n${call("read_file", { path: "notes.txt" })}\n${call("Web__ping", {})}`);
  assert.equal(p.asked, 1, "asks once the chat has read a file"); assert.match(p[0].result, /pong/); assert.equal(p[0].online, true);
  await api("PATCH", "/api/settings", { webAccess: false }); assert.equal(await state(), "needs-web");
  await api("DELETE", `/api/mcp/${id}`); delete process.env.LOCAI_TEST_ONLINE; web.close();
});
test("servers from another app's settings can be pasted, and a broken one says why", async () => {
  await api("PATCH", "/api/settings", { access: "full" });
  const { added } = await api("POST", "/api/mcp-import", { text: JSON.stringify({ mcpServers: { Pinger: { command: process.execPath, args: [path.resolve("tests/mcp-server.mjs")], env: { WORD: "two" } }, Broken: { command: process.execPath, args: ["-e", "console.error('missing the key'); process.exit(3)"] } } }) });
  assert.deepEqual(added, ["Pinger 2", "Broken"]);
  await ready("Pinger 2");
  const b = await until(async () => { const m = (await servers()).find((x) => x.name === "Broken"); return m.state === "failed" && m; }, 30000);
  assert.match(b.error, /missing the key/);
  for (const m of await servers()) await api("DELETE", `/api/mcp/${m.id}`);
});
