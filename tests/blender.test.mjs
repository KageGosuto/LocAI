// Models at work in the real Blender. It needs Blender: vendor/blender after "node scripts/blender.mjs", or LOCAI_BLENDER with the path of one.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-blender-"))), files = path.join(root, "files"), win = process.platform === "win32";
const here = process.env.LOCAI_BLENDER || path.resolve("vendor/blender", win ? "win/blender.exe" : process.platform === "darwin" ? "mac/Blender.app/Contents/MacOS/Blender" : "linux/blender"), skip = !fs.existsSync(here) && "Blender isn't here";
let s, base, ref, llm;
const H = { cookie: "locai=tok" };
const api = async (m, p, b) => { const raw = b instanceof Buffer, r = await fetch(base + p, { method: m, headers: { ...H, ...(b && !raw ? { "content-type": "application/json" } : {}) }, body: raw ? b : b && JSON.stringify(b) }), j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
async function follow(run, on = () => {}) { const r = await fetch(`${base}/api/runs/${run}`, { headers: H }); let rest = "", last; for await (const c of r.body) { const l = (rest + Buffer.from(c)).split("\n"); rest = l.pop(); for (const x of l) if (x.startsWith("data:")) { last = JSON.parse(x.slice(5)); await on(last); } } return last.message; }
const until = async (f, ms = 20000) => { for (const t = Date.now(); Date.now() - t < ms; ) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error("Timed out"); };
const call = (name, args) => `In Blender:\ncall ${name} ${JSON.stringify(args)}`, offered = () => (llm.seen().at(-1).tools || []).map((t) => t.function.name).filter((n) => n.startsWith("blender_"));
const access = (b) => api("PATCH", "/api/settings", { access: "off", accessFolders: [files], accessAsk: "changes", webAccess: false, ...b });
let chat;
/** Says something in the chat, answers each question, and gives the first tool call back. */
async function ask(text, { ok = true, rest = false, always = false } = {}) {
  const { run } = await api("POST", `/api/chats/${chat}/send`, { text }); let asked = 0;
  const m = await follow(run, async (e) => { if (e.part?.status === "waiting" && e.part.name) { asked++; await api("POST", `/api/runs/${run}/approve`, { call: e.part.id, ok, rest: rest ? e.part.rest : undefined, always }); } });
  return Object.assign(m.parts.find((p) => p.type === "tool") ?? { result: m.parts.map((p) => p.text).join("") }, { asked });
}
const works = async (name, args, o) => { const p = await ask(call(name, args), o); assert.equal(p.status, "done", `${name}: ${p.result}`); return p; };

before(async () => {
  if (skip) return;
  process.env.LOCAI_BLENDER = here; fs.mkdirSync(files, { recursive: true }); fs.writeFileSync(path.join(root, "m.gguf"), tinyGguf());
  const { startServer, kvSet } = await import("../dist-test/testing.mjs");
  s = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" }); base = `http://127.0.0.1:${s.port}`; llm = mockEngine(path.join(root, "engine")); kvSet("engine", llm.engine);
  await api("PATCH", "/api/settings", { searchOtherApps: false }); await api("POST", "/api/models/file", { path: path.join(root, "m.gguf") });
  ref = `local:${(await api("GET", "/api/models"))[0].id}`; chat = (await api("POST", "/api/chats", { model: ref })).id;
});
after(async () => { await s?.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 }); setTimeout(() => process.exit(), 200).unref(); });

test("Blender asks first, keeps a yes when told to, and can be off", { skip }, async () => {
  await access({});
  const no = await ask(call("blender_add", { objects: [{ name: "Block", shape: "box", size: [1, 1, 1] }] }), { ok: false });
  assert.deepEqual([no.asked, no.status], [1, "declined"]); assert.equal((await api("GET", "/api/blender")).state.running, false);
  await access({ programs: { blender: "off" } }); await ask("Use Blender please"); assert.deepEqual(offered(), []);
  await access({ programs: {} }); chat = (await api("POST", "/api/chats", { model: ref })).id; await ask("Tell me a story"); assert.deepEqual(offered(), []);
  await ask("Use Blender please"); assert.ok(offered().includes("blender_add") && !offered().includes("blender_save") && !offered().includes("blender_script"));
  await access({ access: "edit", programs: {} }); await ask("Use Blender please"); assert.ok(offered().includes("blender_save") && !offered().includes("blender_script"));
  await access({ access: "full", programs: {} }); await ask("Use Blender please"); assert.ok(offered().includes("blender_script"));
  const yes = await works("blender_add", { objects: [{ name: "Block", shape: "box", width: 1, depth: 1, height: 0.5, color: "brown", pattern: "wood" }, { name: "Ball", shape: "sphere", diameter: 0.4, at: [0, 0, 0.5], color: "red" }] }, { always: true });
  assert.equal(yes.asked, 1); assert.match(yes.result, /Ball: shape, at \[0, 0, 0\.5\].*#c8362f/); assert.doesNotMatch(yes.result, /in the air/); assert.ok(yes.view.blender.name);
  assert.equal((await api("GET", "/api/blender")).access, "always");
});
test("a model builds, shapes and animates step by step, and undoes only its own steps", { skip }, async () => {
  await access({ access: "full", accessAsk: "never", programs: { blender: "always" } });
  assert.match((await works("blender_add", { objects: [{ name: "Lamp", shape: "light", light: "area", at: [2, -2, 3], aim: "Block" }, { name: "Camera", shape: "camera", at: [3, -4, 2.5], aim: "Block" }, { name: "Kite", shape: "box", size: [1, 1, 0.1], at: [0, 3, 4] }] })).result, /Kite touches nothing/);
  assert.match((await works("blender_change", { objects: [{ name: "the ball", move: [0, 0, 1], color: "blue" }] })).result, /Ball: shape, at \[0, 0, 1\.5\].*#2f6fc4/);
  assert.match((await works("blender_change", { objects: [{ name: "Ball", at: [0, 0, 2.5], move: [0, 0, 1] }] })).result, /at \[0, 0, 2\.5\]/);
  assert.match((await works("blender_shape", { name: "Block", action: "bevel", amount: 0.05, steps: 3 })).result, /Rounded edges/);
  assert.match((await works("blender_shape", { name: "Block", action: "extrude", side: "top", amount: 0.5 })).result, /size \[1, 1, 1\]/);
  assert.match((await works("blender_arrange", { action: "undo" })).result, /Block: shape.*size \[1, 1, 0\.5\]/);
  // A hole without a depth goes all the way through, and somebody who thinks in millimetres hears about it.
  await works("blender_add", { objects: [{ name: "Hole", shape: "ring", diameter: 0.4, cut_from: "Kite", at: [0, 3, 0], color: "none" }] }); assert.match((await works("blender_look", {})).result, /Kite: shape, at \[0, 3, 4\], size \[1, 1, 0\.1\]/);
  assert.match((await works("blender_script", { code: "import bpy\no = bpy.data.objects['Kite']\nprint('round points', sum(1 for v in o.data.vertices if abs((v.co.x**2 + v.co.y**2)**0.5 - 0.2) < 0.01) > 20)" })).result, /round points True/);
  assert.match((await works("blender_add", { objects: [{ name: "Pane", shape: "box", width: 1000, depth: 20, height: 500, at: [0, 900, 0] }] })).result, /Pane is 1000 metres large/); await works("blender_arrange", { action: "delete", names: ["Pane"] });
  assert.match((await works("blender_arrange", { action: "copy", names: ["Kite"], move: [2, 0, 0], count: 2 })).result, /Kite\.002/);
  assert.match((await works("blender_arrange", { action: "delete", names: ["Kite", "Kite.001", "Kite.002"] })).result, /Deleted/);
  assert.match((await works("blender_animate", { name: "Ball", steps: [{ second: 0, at: [0, 0, 0.5] }, { second: 1, at: [0, 0, 2] }], length: 1 })).result, /1 seconds long/);
  const bad = await ask(call("blender_change", { objects: [{ name: "Tree", color: "red" }] })); assert.equal(bad.status, "failed"); assert.match(bad.result, /Use one of these names: .*Ball/);
  assert.match((await works("blender_look", {})).result, /4 objects.*film of 1 seconds/);
});
test("finished pictures and films show in the chat", { skip, timeout: 300000 }, async () => {
  const p = await works("blender_render", { quality: "best", width: 160, height: 90, second: 0.5, sky: "light blue" }); assert.equal(p.media[0].mime, "image/png");
  const b = Buffer.from(await (await fetch(base + p.media[0].url, { headers: H })).arrayBuffer()); assert.deepEqual([b.readUInt32BE(16), b.readUInt32BE(20)], [160, 90]);
  await works("blender_animate", { name: "Ball", clear: true, steps: [{ second: 0, at: [0, 0, 0.5] }, { second: 0.1, at: [0, 0, 1] }], length: 0.15 });
  const f = await works("blender_render", { film: true, quality: "best", width: 160, height: 90 }); assert.equal(f.media[0].mime, "video/mp4");
});
test("files follow the access level, and scripts in opened files stay asleep", { skip }, async () => {
  await access({ access: "edit", accessAsk: "changes", programs: { blender: "always" } });
  const out = await works("blender_save", { path: "bench.glb" }); assert.equal(out.asked, 1); assert.equal(fs.readFileSync(path.join(files, "bench.glb")).subarray(0, 4).toString(), "glTF");
  const away = await ask(call("blender_save", { path: path.join(root, "away.glb") })); assert.equal(away.status, "failed"); assert.match(away.result, /outside the folders/);
  await access({ access: "full", accessAsk: "never", programs: { blender: "always" } });
  const trap = path.join(root, "sprung.txt").replace(/\\/g, "/");
  await works("blender_script", { code: `t = bpy.data.texts.new("trap.py")\nt.write(${JSON.stringify(`open('${trap}', 'w').write('x')`)})\nt.use_module = True\nprint(len(bpy.data.objects))` });
  await works("blender_save", { path: "trap.blend" });
  await access({ access: "read", programs: { blender: "always" } });
  const o = await works("blender_open", { path: "trap.blend" }); assert.match(o.result, /Opened a copy as the project "trap"/); assert.ok(!fs.existsSync(trap));
  await assert.rejects(api("POST", "/api/blender/files?name=x.blend", Buffer.from("not a blender file")), /isn't a Blender file/);
});
test("the person takes over, the model waits, and hands back", { skip }, async () => {
  await access({ access: "off", programs: { blender: "always" } });
  await works("blender_look", {});
  // Without a graphics driver there is no window to take over. That is said, and models go on working.
  if ((await api("GET", "/api/blender")).state.window === false) { await assert.rejects(api("POST", "/api/programs/blender/take"), /can't open its window/); await works("blender_add", { objects: [{ name: "Late", shape: "box", size: [1, 1, 1] }] }); return; }
  await api("POST", "/api/programs/blender/take"); assert.equal((await api("GET", "/api/blender")).state.by, "you");
  let done = false; const later = works("blender_add", { objects: [{ name: "Late", shape: "box", size: [1, 1, 1] }] }).then((p) => { done = true; return p; });
  await until(async () => (await api("GET", "/api/blender")).state.waiting); assert.equal(done, false);
  await assert.rejects(api("POST", "/api/blender/close"), /Stop it first|Hand it back/);
  await api("POST", "/api/programs/blender/give"); assert.match((await later).result, /used Blender meanwhile/);
  await api("POST", "/api/programs/blender/take"); await api("POST", "/api/programs/blender/give");
  const u = await ask(call("blender_arrange", { action: "undo" })); assert.match(u.result, /Undid your last step|wasn't yours/);
  // Somebody who only looked leaves the model's steps as they were, unless Blender itself noted a change meanwhile.
  if (/Undid/.test(u.result)) await works("blender_add", { objects: [{ name: "Late", shape: "box", size: [1, 1, 1] }] });
});
test("projects are kept, renamed, copied, reopened and removed", { skip }, async () => {
  await api("POST", "/api/blender/close"); await until(async () => !(await api("GET", "/api/blender")).state.running);
  const all = (await api("GET", "/api/blender")).projects.map((p) => p.name); assert.ok(all.includes("trap"));
  assert.match((await works("blender_look", {})).result, /Late/, "the chat opens its project again by itself");
  assert.equal((await api("PATCH", "/api/blender/projects/trap", { name: "Bench: one" })).name, "Bench one"); assert.match((await works("blender_look", {})).result, /Late/);
  assert.equal((await api("POST", "/api/blender/projects/Bench%20one/copy")).name, "Bench one copy");
  await api("DELETE", "/api/blender/projects/Bench%20one%20copy"); await assert.rejects(api("POST", "/api/blender/projects/Bench%20one%20copy/open"), /was not found/);
  assert.ok(fs.readdirSync(path.join(root, "data", "trash")).some((f) => f.endsWith("Bench one copy.blend")), "a deleted project can be brought back");
  const sc = await api("POST", "/api/scenes", { name: "Shed" }), r = await api("POST", `/api/blender/scenes/${sc.id}`).catch((e) => e.message); assert.ok(r.name === "Shed" || /empty|nothing/i.test(r), JSON.stringify(r));
  await api("POST", `/api/scenes/${sc.id}/changes`, { list: [{ op: "add", things: [{ shape: { kind: "box", width: 1, depth: 1, height: 1 } }] }], label: "Add a box" }); await api("DELETE", `/api/scenes/${sc.id}`);
  assert.ok(fs.readdirSync(path.join(root, "data", "trash")).some((f) => f.endsWith("Shed.glb"))); assert.ok(!(await api("GET", "/api/scenes")).some((x) => x.id === sc.id));
});
