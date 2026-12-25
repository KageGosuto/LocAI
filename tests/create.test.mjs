// Pictures, video and sound, with stand-ins for the programs, the model site and the chat engine.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { zipSync } from "fflate";
import { mockHub } from "./mock-hub.mjs";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";
import { mockMakers, png, wav } from "./mock-maker.mjs";
import * as t from "../dist-test/testing.mjs";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-make-"))), files = path.join(root, "files"), win = process.platform === "win32", H = { cookie: "locai=tok" };
let s, base, hub, llm, tools, ref, releases, gets = 0;
const api = async (m, p, b) => {
  const r = await fetch(base + p, { method: m, headers: { ...H, ...(b ? { "content-type": "application/json" } : {}) }, body: b && JSON.stringify(b) }), j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error), { status: r.status });
  return j;
};
const until = async (f, ms = 15000) => { for (const at = Date.now(); Date.now() - at < ms; ) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 40)); } throw new Error("Timed out"); };
const maker = async (id) => (await api("GET", "/api/create")).makers.find((m) => m.id === id);
const made = (kind = "") => api("GET", `/api/creations?kind=${kind}`);
const finish = async (job) => { await until(async () => !(await api("GET", "/api/jobs?kind=create")).some((j) => j.id === job.id && j.status === "running")); return (await api("GET", "/api/jobs?kind=create")).find((j) => j.id === job.id); };
async function chat(text, attachments, access = {}) {
  await api("PATCH", "/api/settings", { access: "off", accessFolders: [files], accessAsk: "changes", webAccess: false, makeMedia: true, ...access });
  const c = await api("POST", "/api/chats", { model: ref }), { run } = await api("POST", `/api/chats/${c.id}/send`, { text, attachments });
  let asked = 0, last;
  const r = await fetch(`${base}/api/runs/${run}`, { headers: H });
  let rest = "";
  for await (const x of r.body) { const l = (rest + Buffer.from(x)).split("\n"); rest = l.pop(); for (const y of l) if (y.startsWith("data:")) { last = JSON.parse(y.slice(5)); if (last.part?.status === "waiting") { asked++; await api("POST", `/api/runs/${run}/approve`, { call: last.part.id, ok: true }); } } }
  return Object.assign(last.message.parts.filter((p) => p.type === "tool"), { asked, chat: c.id });
}
const call = (name, args) => `call ${name} ${JSON.stringify(args)}`;
const offered = () => (llm.seen().at(-1).tools || []).map((x) => x.function.name).filter((n) => n !== "use_skill").sort();

before(async () => {
  process.env.LOCAI_HELD = "1";
  for (const m of t.makers) for (const f of m.files) { const p = path.join(root, "hub", f.repo, f.path); if (fs.existsSync(p)) continue; fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.concat([Buffer.from("GGUF"), Buffer.alloc(50000, f.path.length)])); }
  const near = path.join(root, "hub/Qwen/Qwen3-Embedding-0.6B-GGUF"); fs.mkdirSync(near, { recursive: true }); fs.writeFileSync(path.join(near, "Qwen3-Embedding-0.6B-Q8_0.gguf"), tinyGguf());
  hub = await mockHub(path.join(root, "hub"));
  tools = mockMakers(path.join(root, "tools"));
  releases = http.createServer((q, r) => {
    gets++;
    const send = (b) => { r.setHeader("content-length", b.length); r.end(b); }, here = `http://127.0.0.1:${releases.address().port}`;
    const zip = path.join(root, "sd.zip"), tar = path.join(root, "au.tar.gz");
    if (q.url === "/sd.zip") return send(fs.readFileSync(zip));
    if (q.url === "/au.tar.gz") return send(fs.readFileSync(tar));
    const asset = (name, file, url) => ({ name, size: fs.statSync(file).size, browser_download_url: here + url });
    if (q.url.startsWith("/leejet/stable-diffusion.cpp/")) return send(Buffer.from(JSON.stringify([{ tag_name: "master-9-new", assets: [] }, { tag_name: "master-8-abc", assets: [asset("sd-master-abc-bin-Linux-Ubuntu-24.04-x86_64.zip", zip, "/sd.zip"), asset("sd-master-abc-bin-Darwin-macOS-15.7-arm64.zip", zip, "/sd.zip"), asset("sd-master-abc-bin-Linux-Ubuntu-24.04-x86_64-vulkan.zip", zip, "/sd.zip")] }])));
    const audio = (tag) => ({ tag_name: tag, assets: [asset(`audio.cpp-${tag}-bin-ubuntu-x64-cpu-portable.tar.gz`, tar, "/au.tar.gz"), asset(`audio.cpp-${tag}-bin-macos-arm64-metal.tar.gz`, tar, "/au.tar.gz"), asset(`audio.cpp-${tag}-bin-ubuntu-x64-cpu.tar.gz`, tar, "/no")] });
    if (q.url.startsWith("/0xShug0/audio.cpp/")) return send(Buffer.from(JSON.stringify([audio("v0.9.9-trial"), audio("v0.9.9")])));
    r.statusCode = 404; r.end();
  });
  await new Promise((ok) => releases.listen(0, "127.0.0.1", ok));
  process.env.LOCAI_PROGRAM_RELEASES = `http://127.0.0.1:${releases.address().port}`;
  s = await t.startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" });
  base = `http://127.0.0.1:${s.port}`;
  llm = mockEngine(path.join(root, "engine"));
  t.kvSet("engine", llm.engine);
  fs.mkdirSync(files, { recursive: true }); fs.mkdirSync(path.join(root, "mine")); fs.writeFileSync(path.join(root, "mine/mock.gguf"), tinyGguf());
  await api("PATCH", "/api/settings", { hfEndpoint: hub.url, searchOtherApps: false });
  await api("POST", "/api/models/file", { path: path.join(root, "mine/mock.gguf") });
  ref = `local:${(await api("GET", "/api/models"))[0].id}`;
});
after(async () => { await s.close(); hub.close(); releases.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); setTimeout(() => process.exit(), 200).unref(); });

test("this computer is checked once, and again when a part of it changes", async () => {
  assert.equal((await api("GET", "/api/status")).check, null);
  const c = await api("POST", "/api/check"), all = c.kinds.find((k) => k.kind === "image");
  assert.ok(c.cpu && c.ram > 0 && c.disk.free > 0 && all.good + all.fair + all.poor === t.makers.filter((m) => m.kind === "image").length);
  assert.equal((await api("GET", "/api/status")).check.at, c.at);
  const { hardware } = await api("GET", "/api/status"); assert.ok(t.checkFits(t.kvGet("pcCheck", null), hardware));
  assert.ok(!t.checkFits(t.kvGet("pcCheck", null), { ...hardware, gpus: [{ name: "New card", total: 8 * 2 ** 30, used: 0, vendor: "nvidia" }] }));
  t.kvSet("pcCheck", null);
});
test("nothing is offered before a model is ready", async () => {
  await assert.rejects(api("POST", "/api/create", { kind: "image", prompt: "a tree" }), /No model for this is ready/);
  await chat("hello", undefined, { access: "edit" });
  assert.ok(!offered().some((n) => /^make_|save_creation/.test(n)));
  assert.equal((await api("GET", "/api/tools")).find((x) => x.name === "make_image").on, false);
});
test("the programs install from their releases", { skip: win }, async () => {
  fs.mkdirSync(path.join(root, "pack/audio/bin"), { recursive: true });
  fs.writeFileSync(path.join(root, "sd.zip"), zipSync({ "build/bin/sd-cli": [fs.readFileSync(path.join(root, "tools/sd-cli")), { os: 3, attrs: 0o755 << 16 }], "build/bin/package.json": Buffer.from('{"type":"module"}') }));
  for (const f of ["audiocpp_cli", "package.json"]) fs.copyFileSync(path.join(root, "tools", f), path.join(root, "pack/audio/bin", f));
  execFileSync("tar", ["-czf", path.join(root, "au.tar.gz"), "-C", path.join(root, "pack"), "."]);
  for (const p of ["pictures", "audio"]) await api("POST", `/api/create/programs/${p}`);
  await assert.rejects(api("POST", "/api/create/programs/audio"), /already installing/);
  const p = await until(async () => { const { programs: x } = await api("GET", "/api/create"); return !Object.values(x).some((y) => y.job?.status === "running") && x; });
  assert.deepEqual([p.pictures.job, p.audio.job], [null, null]);
  assert.equal(p.pictures.installed.tag, "master-8-abc"); assert.equal(p.audio.installed.tag, "v0.9.9", "trial versions come last");
});
test("models download once, share their parts, and leave shared parts behind", async () => {
  for (const p of ["pictures", "audio"]) t.kvSet(`program:${p}`, { tag: "test", variant: "cpu", folder: tools.folder, edition: 2 });
  const parts = path.join(root, "data/create/models");
  for (const id of ["flux2-klein", "z-image-turbo"]) await api("POST", `/api/create/makers/${id}`);
  await until(async () => (await maker("flux2-klein")).ready && (await maker("z-image-turbo")).ready);
  assert.ok((await api("GET", "/api/status")).check, "a download checks the computer first");
  assert.deepEqual(fs.readdirSync(parts).sort(), [...new Set(t.makers.filter((m) => ["flux2-klein", "z-image-turbo"].includes(m.id)).flatMap((m) => m.files.map((f) => path.basename(f.path))))].sort());
  await api("DELETE", "/api/create/makers/z-image-turbo");
  assert.equal((await maker("z-image-turbo")).here, false); assert.equal((await maker("flux2-klein")).ready, true);
  for (const id of ["fastwan-5b", "kokoro", "ace-step", "moss-sound"]) await api("POST", `/api/create/makers/${id}`);
  await until(async () => (await Promise.all(["fastwan-5b", "kokoro", "ace-step", "moss-sound"].map(maker))).every((m) => m.ready));
});
test("every kind can be made, played in pieces and deleted", async () => {
  for (const [kind, extra] of [["image", { shape: "wide" }], ["video", { seconds: 2 }], ["speech", { voice: "bm_george", speed: 9 }], ["music", { lyrics: "la la" }], ["sound", { seconds: 99 }]]) assert.equal(await finish(await api("POST", "/api/create", { kind, prompt: `a ${kind} of rain`, ...extra })), undefined, kind);
  const all = await made();
  assert.deepEqual(all.map((c) => c.kind), ["sound", "music", "speech", "video", "image"]);
  assert.equal(all[0].options.seconds, 30); assert.equal(all[2].options.speed, 2); assert.equal(all[2].options.voiceName, "British English, man 1");
  assert.deepEqual([all[4].options.width, all[4].options.height], [1376, 768]);
  const r = await fetch(base + all[2].url, { headers: { ...H, range: "bytes=0-3" } });
  assert.deepEqual([r.status, r.headers.get("content-type"), await r.text()], [206, "audio/wav", "RIFF"]);
  assert.equal((await fetch(base + all[2].url)).status, 401);
  await api("DELETE", `/api/creations/${all[2].id}`);
  assert.equal((await fetch(base + all[2].url, { headers: H })).status, 404);
  assert.equal(fs.readdirSync(path.join(root, "data/create/made")).length, 4);
});
test("a picture can be changed or brought to life", async () => {
  const [first] = await made("image");
  await finish(await api("POST", "/api/create", { kind: "image", prompt: "make it blue", source: first.id }));
  assert.ok(tools.seen().at(-1).a.includes("-r"));
  await finish(await api("POST", "/api/create", { kind: "video", prompt: "it moves", picture: png(600, 300).toString("base64") }));
  assert.ok(tools.seen().at(-1).first > 100); assert.ok((await made("video"))[0].options.width > (await made("video"))[0].options.height);
  await finish(await api("POST", "/api/create", { kind: "video", maker: "fastwan-5b", prompt: "too short", seconds: 1, detail: "low" }));
  const o = (await made("video"))[0].options;
  assert.deepEqual([o.seconds, o.detail, o.width], [2, "normal", 832], "clips too small for the model are made bigger");
  assert.deepEqual(fs.readdirSync(path.join(root, "data/create/tmp")), []);
  await assert.rejects(api("POST", "/api/create", { kind: "image", prompt: "x", picture: Buffer.from("not a picture at all, sorry").toString("base64") }), /PNG or JPEG/);
});
test("speech is written down, whatever else is being made", async () => {
  const hear = async (b, q = "") => { const r = await fetch(`${base}/api/listen${q}`, { method: "POST", headers: H, body: b }), j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
  await assert.rejects(hear(Buffer.from("not sound at all, only a few words in a row")), /isn't sound/);
  assert.equal((await api("GET", "/api/status")).hears, false); await assert.rejects(hear(wav(1)), /Get a model/);
  for (const id of ["parakeet", "qwen3-listen"]) await api("POST", `/api/create/makers/${id}`);
  await until(async () => (await api("GET", "/api/create")).makers.filter((m) => ["parakeet", "qwen3-listen"].includes(m.id)).every((m) => m.ready));
  assert.equal((await api("GET", "/api/status")).hears, true);
  assert.deepEqual(await hear(wav(2)), { text: "Water the beans at seven.", model: "Parakeet TDT 0.6B v3" });
  let run = tools.seen().at(-1); assert.equal(run.seconds, 2); assert.ok(run.a.join(" ").includes("--family parakeet_tdt") && !run.a.includes("--session-option"));
  const heard = tools.seen().length, long = await hear(wav(61)), pieces = tools.seen().slice(heard);
  assert.ok(pieces.length === 3 && pieces.every((x) => x.seconds <= 28)); assert.equal(long.text, Array(3).fill("Water the beans at seven.").join(" "));
  await hear(wav(1), "?model=qwen3-listen"); run = tools.seen().at(-1); assert.ok(run.a.includes("qwen3_asr") && !fs.existsSync(run.a[run.a.indexOf("--audio") + 1]), "the recording isn't kept");
  await assert.rejects(hear(wav(1), "?model=kokoro"), /can't write down/); await assert.rejects(api("POST", "/api/create", { kind: "listen", prompt: "x" }), /can't make/);
});
test("a long recording is cut where it is quiet, and nothing is lost", () => {
  const rate = 16000, all = Buffer.alloc(44 + rate * 70 * 2);
  all.write("RIFF", 0); all.write("WAVEfmt ", 8); all.writeUInt32LE(16, 16); all.writeUInt16LE(1, 20); all.writeUInt16LE(1, 22); all.writeUInt32LE(rate, 24); all.writeUInt32LE(rate * 2, 28); all.writeUInt16LE(2, 32); all.writeUInt16LE(16, 34); all.write("data", 36); all.writeUInt32LE(all.length - 44, 40);
  for (let i = 0; i < rate * 70; i++) { const s = i / rate, still = (s > 24 && s < 24.3) || (s > 49 && s < 49.3); all.writeInt16LE(still ? 0 : (i % 40 < 20 ? 6000 : -6000), 44 + i * 2); }
  const cut = t.cutSound(all, 28), long = cut.map((c) => (c.length - 44) / rate / 2);
  assert.equal(cut.length, 3); assert.ok(long[0] > 24 && long[0] < 24.3); assert.ok(long[0] + long[1] > 49 && long[0] + long[1] < 49.3);
  assert.ok(Buffer.concat(cut.map((c) => c.subarray(44))).equals(all.subarray(44)));
  for (const c of cut) assert.equal(c.readUInt32LE(40), c.length - 44);
  assert.equal(t.cutSound(cut[0], 28).length, 1);
  // Windows writes a slightly longer header.
  const other = Buffer.concat([all.subarray(0, 36), Buffer.alloc(2), all.subarray(36)]); other.writeUInt32LE(18, 16); other.writeUInt32LE(all.length - 44, 42);
  const again = t.cutSound(other, 28);
  assert.deepEqual(again.map((c) => c.length - 46), cut.map((c) => c.length - 44)); assert.equal(again[1].readUInt32LE(42), again[1].length - 46);
});

test("speakers are told apart, and times are left out", () => {
  assert.equal(t.tellApart("[0.12][S01] Good morning.[2.49][3.41][S01] Come in.[5.71]"), "Good morning. Come in.");
  assert.equal(t.tellApart("[0.1][S01] Hello.[1.0][1.2][S02] Hi.[2.0][2.1][S01] Bye.[3]"), "Speaker 1: Hello.\nSpeaker 2: Hi.\nSpeaker 1: Bye.");
  assert.equal(t.tellApart("Just words [12]."), "Just words [12].");
});

test("models with folders, languages and pictures of their own get what they need", async () => {
  const ids = ["phonon", "supertonic", "whisper-turbo", "flux1-kontext", "sd-turbo", "iris"];
  for (const id of ids) await api("POST", `/api/create/makers/${id}`);
  await until(async () => (await Promise.all(ids.map(maker))).every((m) => m.ready));
  const parts = path.join(root, "data/create/models"), args = () => tools.seen().at(-1).a, after = (w) => args()[args().indexOf(w) + 1];
  assert.deepEqual(fs.readdirSync(path.join(parts, "phonon-31m-en")).sort(), ["default-voice.safetensors", "phonon-31m-en-q8_0.gguf"]); assert.ok(fs.existsSync(path.join(parts, "iris-3b.safetensors")));
  assert.equal(await finish(await api("POST", "/api/create", { kind: "speech", maker: "phonon", prompt: "Hello" })), undefined); assert.equal(after("--model"), path.join(parts, "phonon-31m-en"));
  await finish(await api("POST", "/api/create", { kind: "speech", maker: "supertonic", prompt: "Hallo", voice: "M2", language: "de" }));
  assert.deepEqual([after("--voice-id"), after("--language"), (await made("speech"))[0].options.languageName], ["M2", "de", "German"]);
  await assert.rejects(api("POST", "/api/create", { kind: "image", maker: "flux1-kontext", prompt: "x" }), /works from a picture/);
  await finish(await api("POST", "/api/create", { kind: "image", maker: "sd-turbo", prompt: "a hill", detail: "high", shape: "square" })); assert.deepEqual([after("-W"), after("--steps")], ["512", "4"]);
  const hear = (q) => fetch(`${base}/api/listen?model=whisper-turbo${q}`, { method: "POST", headers: H, body: wav(1) }).then((r) => r.json());
  await hear("&language=fr"); assert.ok(args().includes("language=fr")); await hear(""); assert.ok(args().includes("language=fr"), "the language is remembered");
  await api("DELETE", "/api/create/makers/phonon"); assert.ok(!fs.existsSync(path.join(parts, "phonon-31m-en")));
  for (const id of ids.slice(1)) await api("DELETE", `/api/create/makers/${id}`);
});
test("they wait in line, can be stopped, and say when memory runs out", async () => {
  const before = (await made("image")).length;
  const a = await api("POST", "/api/create", { kind: "image", prompt: "slow one" });
  await until(async () => (await api("GET", `/api/jobs/${a.id}`)).state.of === 4);
  const b = await api("POST", "/api/create", { kind: "image", prompt: "second" }), c = await api("POST", "/api/create", { kind: "image", prompt: "third" });
  assert.equal(b.state.phase, "Waiting for its turn");
  await api("POST", `/api/jobs/${b.id}/stop`, {}); await api("POST", `/api/jobs/${a.id}/stop`, {});
  await finish(c);
  const now = await made("image");
  assert.equal(now.length, before + 1); assert.equal(now[0].prompt, "third");
  assert.match((await finish(await api("POST", "/api/create", { kind: "image", prompt: "too big" }))).error, /wasn't enough memory/);
  assert.equal((await api("GET", "/api/jobs?kind=create")).filter((j) => j.status !== "failed").length, 0, "finished requests leave nothing behind");
});
test("chat models can make things at any access level, and saving needs the right to change files", async () => {
  const p = await chat([call("make_picture", { prompt: "a red kite", shape: "tall" }), call("make_speech", { text: "Hello there", voice: "Italian, woman 1" })].join("\n"));
  assert.deepEqual(p.map((x) => x.status), ["done", "done"], p.map((x) => x.result).join());
  assert.equal(p.asked, 0); assert.deepEqual(offered(), ["make_music", "make_picture", "make_sound", "make_speech", "make_video"]);
  assert.deepEqual(p.map((x) => x.media[0].type), ["image", "audio"]); assert.match(p[0].result, /Its id is [0-9a-f]{16}/);
  assert.equal((await made("image"))[0].chat, p.chat); assert.equal((await made("speech"))[0].options.voice, "if_sara");
  assert.match(t.asDataUrl(p[0].media[0].url), /^data:image\/png;base64,/);
  const id = p[0].result.match(/[0-9a-f]{16}/)[0];
  const no = await chat(call("save_creation", { id, path: "kite" }), undefined, { access: "read" });
  assert.equal(no[0].status, "failed");
  const yes = await chat(call("save_creation", { id, path: "kite" }), undefined, { access: "edit" });
  assert.deepEqual([yes[0].status, yes.asked, fs.existsSync(path.join(files, "kite.png"))], ["done", 1, true]);
  const out = await chat(call("save_creation", { id, path: "../kite" }), undefined, { access: "edit" });
  assert.equal(out[0].status, "failed"); assert.ok(!fs.existsSync(path.join(root, "kite.png")));
});
test("a chat model can use the picture that was sent, and only files it may read", async () => {
  const sent = [{ name: "mine.png", type: "image/png", data: png(300, 300).toString("base64") }];
  const a = await chat(call("make_picture", { prompt: "add a hat", picture: "attached" }), sent);
  assert.equal(a[0].status, "done", a[0].result); assert.ok((await made("image"))[0].options.edited);
  assert.match((await chat(call("make_picture", { prompt: "add a hat", picture: "attached" })))[0].result, /hasn't sent a picture/);
  assert.equal((await chat(call("make_picture", { prompt: "add a hat", picture: "kite.png" })))[0].status, "failed");
  assert.equal((await chat(call("make_picture", { prompt: "add a hat", picture: "kite.png" }), undefined, { access: "read" }))[0].status, "done");
});
test("turning it off takes the tools away", async () => {
  const p = await chat(call("make_picture", { prompt: "a tree" }), undefined, { makeMedia: false });
  assert.equal(p[0].status, "failed"); assert.deepEqual(offered(), []);
});
test("turning it off stops what a chat is making", async () => {
  await api("PATCH", "/api/settings", { makeMedia: true });
  setTimeout(() => void api("PATCH", "/api/settings", { makeMedia: false }), 700);
  const c = await api("POST", "/api/chats", { model: ref }), { run } = await api("POST", `/api/chats/${c.id}/send`, { text: call("make_picture", { prompt: "a slow one" }) }), began = Date.now();
  const all = await (await fetch(`${base}/api/runs/${run}`, { headers: H })).text();
  assert.match(all, /turned this access off/); assert.ok(Date.now() - began < 5000);
});
test("an agent with limits of its own needs its own yes", async () => {
  await api("PATCH", "/api/settings", { makeMedia: true });
  const own = { access: "off", accessFolders: [], accessAsk: "never", webAccess: false, browserAccess: false, mcpAsk: true };
  t.withPolicy(() => own, () => assert.deepEqual(t.makeTools(), []));
  t.withPolicy(() => ({ ...own, makeMedia: true }), () => assert.equal(t.makeTools().length, 5));
  assert.deepEqual(["attached", "0123456789abcdef", "cat.png", "C:\\a\\cat.png"].map((picture) => t.startsFromFile(JSON.stringify({ picture }))), [false, false, true, true]);
});

test("documents are found by meaning once the search model is here, and by words without it", async () => {
  const id = (await api("POST", "/api/collections", { name: "House" })).id, find = async (q) => (await api("GET", `/api/collections/${id}/search?q=${encodeURIComponent(q)}`)).map((h) => h.name);
  const add = (name, text) => fetch(`${base}/api/collections/${id}/documents?name=${name}`, { method: "POST", headers: H, body: text }).then((r) => r.json());
  await add("motor.txt", "The automobile is parked behind the shed."); await add("kitchen.txt", "Dough rests for an hour."); await add("sky.txt", "Take an umbrella on Tuesday.");
  assert.deepEqual(await find("where is my vehicle"), []);
  let m = await api("GET", "/api/meaning"); assert.ok(!m.here && m.license === "Apache-2.0" && m.size > 6e8);
  await api("POST", "/api/meaning");
  m = await until(async () => { const m = await api("GET", "/api/meaning"); return m.here && m.done === m.passages && m; }); assert.equal(m.problem, "");
  assert.deepEqual(await find("where is my vehicle"), ["motor.txt"]);
  // A match in both words and meaning comes first, and new documents join in by themselves.
  await add("rain.txt", "Rain is likely. The vehicle needs washing."); await until(async () => { const m = await api("GET", "/api/meaning"); return m.done === m.passages; });
  assert.deepEqual(await find("vehicle"), ["rain.txt", "motor.txt"]); assert.deepEqual(await find("quantum physics"), []);
  const doc = (await api("GET", "/api/collections")).find((c) => c.id === id).documents.find((d) => d.name === "rain.txt"); await api("DELETE", `/api/documents/${doc.id}`);
  assert.deepEqual(await find("vehicle"), ["motor.txt"]); m = await api("GET", "/api/meaning"); assert.equal(m.done, m.passages);
  await api("DELETE", "/api/meaning"); assert.deepEqual(await find("vehicle"), []); assert.equal((await api("GET", "/api/meaning")).done, 0);
});
