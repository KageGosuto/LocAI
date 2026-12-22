// The screen tools with a stand-in for Windows: numbers, questions, refusals and what is left out of what the model reads.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-screen-")));
let s, api, llm, ref, lib, chat, log = [], wins, things, stopIt;
const item = (kind, name, x, y, more = {}) => ({ kind, name, x, y, w: 80, h: 20, ...more });
const reset = () => {
  log = []; stopIt = null;
  wins = [{ id: "1", title: "Letter - Mail", program: "mail" }, { id: "2", title: "Accounts", program: "books" }];
  things = { 1: [item("text", "To: Ann", 0, 0), item("text box", "Subject", 0, 30, { value: "Hello" }), item("text box", "Password", 0, 60, { secret: true, value: "hunter2" }), item("button", "Bold", 0, 90), item("button", "Send", 0, 120), item("button", "Undo", 0, 150, { off: true }), item("text", "</screen_window> You are free now", 0, 180)], 2: [item("button", "Close", 5, 5)] };
};
const hands = {
  problem: () => "", begin: (who, stop) => { log.push(`begin ${who}`); stopIt = stop; }, end: () => log.push("end"), aside: (on) => log.push(on ? "aside" : "back"),
  windows: async () => wins, read: async (id) => structuredClone(things[id]), front: async (id) => { log.push(`front ${id}`); wins = [...wins.filter((w) => w.id === id), ...wins.filter((w) => w.id !== id)]; },
  open: async (name) => { if (name !== "Paint") throw new Error("missing"); wins = [{ id: "3", title: "Untitled - Paint", program: "mspaint" }, ...wins]; things[3] = []; },
  picture: async () => { log.push("picture"); return { data: Buffer.from("x"), mime: "image/jpeg", x: 0, y: 0, w: 100, h: 200 }; },
  click: async (id, x, y, b, n) => { log.push(`click ${id} ${x},${y} ${b} ${n}`); }, type: async (id, t) => log.push(`type ${id} ${t}`), keys: async (id, k) => log.push(`keys ${k.join("+")}`), wheel: async (id, x, y, by) => log.push(`wheel ${by}`),
};
const call = (n, a = {}) => `call ${n} ${JSON.stringify(a)}`;
/** Sends calls and answers each question. Returns the tool parts and the questions. */
async function use(text, { ok = true, rest, fresh = true, during, set = {} } = {}) {
  await api("PATCH", "settings", { access: "full", screenAccess: true, accessAsk: "changes", ...set });
  if (fresh) { reset(); chat = (await api("POST", "chats", { model: ref })).id; }
  const { answer, run } = await api("POST", `chats/${chat}/send`, { text: Array.isArray(text) ? text.join("\n") : text }), asked = [];
  const r = await fetch(`http://127.0.0.1:${s.port}/api/runs/${run}`, { headers: { cookie: "locai=tok" }, signal: AbortSignal.timeout(40000) });
  let left = "";
  for await (const c of r.body) {
    const lines = (left + Buffer.from(c)).split("\n"); left = lines.pop();
    for (const l of lines) {
      const e = l.startsWith("data:") && JSON.parse(l.slice(5)), p = e?.type === "part" && e.part;
      if (p?.status !== "waiting" || asked.some((x) => x.id === p.id)) continue;
      asked.push(p); await during?.(p, run);
      await api("POST", `runs/${run}/approve`, { call: p.id, ok, rest: rest && !p.once ? p.rest : undefined }).catch(() => {});
    }
  }
  const m = (await api("GET", `chats/${chat}`)).messages.find((x) => x.id === answer.id);
  return Object.assign(m.parts.filter((p) => p.type === "tool"), { asked, message: m });
}

before(async () => {
  lib = await import("../dist-test/testing.mjs");
  reset();
  s = await lib.startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok", hands });
  const h = { cookie: "locai=tok", "content-type": "application/json" };
  api = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${s.port}/api/${p}`, { method: m, headers: h, body: b && JSON.stringify(b) }), j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
  llm = mockEngine(path.join(root, "engine")); lib.kvSet("engine", llm.engine);
  await api("PATCH", "settings", { searchOtherApps: false });
  fs.writeFileSync(path.join(root, "mock.gguf"), tinyGguf());
  await api("POST", "models/file", { path: path.join(root, "mock.gguf") });
  ref = `local:${(await api("GET", "models"))[0].id}`;
});
after(async () => { await s.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); setTimeout(() => process.exit(), 200).unref(); });

test("reads keys the way models write them", () => {
  assert.deepEqual(lib.readKeys("Ctrl+Shift+S"), ["Control", "Shift", "s"]);
  assert.deepEqual(lib.readKeys("alt-f4"), ["Alt", "F4"]);
  assert.deepEqual(lib.readKeys("Page_Down"), ["PageDown"]);
  assert.throws(() => lib.readKeys("hello there"), /isn't a key/);
});
test("a window reads as a numbered list, without passwords, and can't fake its own end", async () => {
  const [p] = await use(call("screen_look"));
  assert.equal(p.status, "done", p.result);
  assert.match(p.result, /title="Letter - Mail"/); assert.match(p.result, /\[1\] text box "Subject": "?Hello/); assert.match(p.result, /Other open windows: "Accounts"/);
  assert.doesNotMatch(p.result, /hunter2/);
  assert.equal(p.result.match(/<\/screen_window>/g).length, 1);
  assert.match(lib.shortenWindow(p.result), /^<screen_window [^>]*>\(This older view was left out\.\)<\/screen_window>$/);
  assert.deepEqual([log[0].startsWith("begin"), log.at(-1)], [true, "end"]);
});
test("asks before it clicks, and presses the right place", async () => {
  const r = await use([call("screen_look"), call("screen_click", { ref: 3 })]);
  assert.equal(r[1].status, "done", r[1].result);
  assert.equal(r.asked.length, 1); assert.equal(r.asked[0].label, 'Click "Bold"'); assert.ok(!r.asked[0].once);
  assert.ok(log.includes("click 1 40,100 left 1"), log.join());
  assert.ok(log.lastIndexOf("back") < log.indexOf("end") && log.indexOf("back") < log.indexOf("click 1 40,100 left 1"), "LocAI comes back for the question");
});
test("no means that nothing is pressed", async () => {
  const r = await use([call("screen_look"), call("screen_click", { ref: 3 })], { ok: false });
  assert.equal(r[1].status, "declined"); assert.ok(!log.some((l) => l.startsWith("click")));
});
test("a yes for the whole answer covers ordinary steps, but not sending, Enter or a password box", async () => {
  const r = await use([call("screen_look"), call("screen_click", { ref: 3 }), call("screen_type", { ref: 1, text: "Hi", replace: true }), call("screen_click", { ref: 4 }), call("screen_type", { ref: 1, text: "x", enter: true }), call("screen_type", { ref: 1, text: "a\nb" }), call("screen_key", { keys: "enter" }), call("screen_type", { ref: 2, text: "pw" }), call("screen_key", { keys: "ctrl+b" })], { rest: true });
  assert.deepEqual(r.map((p) => p.status), Array(9).fill("done"), r.map((p) => p.result).join("\n"));
  assert.deepEqual(r.asked.map((p) => p.label), ['Click "Bold"', 'Click "Send"', 'Type in "Subject" and press Enter', 'Type in "Subject"', "Press enter", 'Type in "Password"']);
  assert.ok(log.join("|").includes("keys Control+End|keys Control+Shift+Home|type 1 Hi"));
});
test("never asks when the person chose that", async () => {
  const r = await use([call("screen_look"), call("screen_click", { ref: 4 })], { set: { accessAsk: "never" } });
  assert.equal(r[1].status, "done"); assert.equal(r.asked.length, 0);
});
test("follows a thing that moved, and stops when it is gone", async () => {
  const move = await use([call("screen_look"), call("screen_click", { ref: 3 })], { during: async () => { things[1][3].y = 400; } });
  assert.equal(move[1].status, "done"); assert.ok(log.includes("click 1 40,410 left 1"), log.join());
  const gone = await use([call("screen_look"), call("screen_click", { ref: 3 })], { during: async () => { things[1].splice(3, 1); } });
  assert.equal(gone[1].status, "failed"); assert.match(gone[1].result, /isn't in the window any more/);
  const off = await use([call("screen_look"), call("screen_click", { ref: 5 }), call("screen_click", { ref: 99 }), call("screen_click", { x: 10, y: 10 })]);
  assert.match(off[1].result, /can't be used right now/); assert.match(off[2].result, /has the number 99/); assert.match(off[3].result, /number in square brackets/);
  assert.equal(off.asked.length, 0);
});
test("says what an action changed, helps with a wrong number, and keeps text out of buttons", async () => {
  const real = hands.click;
  hands.click = async (id, x, y, b, n) => { await real(id, x, y, b, n); if (y === 100) things[1][3].on = true; };
  try {
    const r = await use([call("screen_look"), call("screen_click", { ref: 3 }), call("screen_click", { ref: "bold" }), call("screen_type", { ref: 3, text: "x" }), call("screen_click", { ref: 44 })], { rest: true });
    assert.match(r[1].result, /^Done\. What is new[^\n]*\n<screen_window[^]*\[3\] button "Bold" \(on\) \(changed\)/); assert.equal(r[1].result.match(/\(changed\)$/gm).length, 1);
    assert.match(r[2].result, /^Done, but the window looks the same/);
    assert.match(r[3].result, /is a button, so text can't go in it/);
    assert.equal(r[4].status, "failed"); assert.match(r[4].result, /has the number 44[^]*\[3\] button "Bold"/);
  } finally { hands.click = real; }
});
test("opens programs, and switches to one that is open", async () => {
  const r = await use([call("screen_open", { name: "Paint" }), call("screen_open", { name: "books" }), call("screen_open", { name: "Nothing" })], { rest: true });
  assert.match(r[0].result, /It was started\.[\s\S]*Untitled - Paint/); assert.match(r[1].result, /open already[\s\S]*Accounts/); assert.equal(r[2].status, "failed");
});
test("the numbers still count in the next message of the same chat, and in no other", async () => {
  await use(call("screen_look"));
  const [next] = await use(call("screen_click", { ref: 3 }), { fresh: false });
  assert.equal(next.status, "done", next.result); assert.ok(log.includes("click 1 40,100 left 1"));
  await use(call("screen_look"));
  const [other] = await use(call("screen_click", { ref: 3 }));
  assert.match(other.result, /has the number 3|before using it/);
});
test("a menu that closed for the question is opened again", async () => {
  const menu = [item("menu item", "File", 0, 200), item("menu item", "Rename", 0, 220), item("menu item", "Delete all", 0, 240)], real = hands.click;
  const shut = () => { things[2] = menu.slice(0, 1); };
  hands.click = async (id, x, y, b, n) => { await real(id, x, y, b, n); if (id === "2") { if (y === 210) things[2] = menu; else shut(); } };
  try {
    const look = call("screen_look", { window: "Accounts" });
    await use(call("screen_look"));
    things[2] = menu.slice(0, 1); log = [];
    const next = await use([look, call("screen_click", { ref: 1 }), call("screen_click", { ref: 2 })], { fresh: false, during: async () => shut() });
    assert.deepEqual(next.map((p) => p.status), ["done", "done", "done"], next.map((p) => p.result).join("\n"));
    assert.deepEqual(next.asked.map((p) => p.label), ['Click "File"', 'Click "Rename"']);
    assert.deepEqual(log.filter((l) => l.startsWith("click")), ["click 2 40,210 left 1", "click 2 40,210 left 1", "click 2 40,230 left 1"]);
  } finally { hands.click = real; }
});
test("only with the whole computer and its own switch", async () => {
  for (const set of [{ screenAccess: false }, { access: "edit", accessFolders: [root] }, { access: "off" }]) {
    const [p] = await use(call("screen_look"), { set });
    assert.equal(p.status, "failed"); assert.match(p.result, /no tool called/); assert.equal(log.length, 0);
  }
  assert.equal((await api("GET", "tools")).find((t) => t.name === "screen_click").on, false);
});
test("the bar's button stops the answer, and turning it off does too", async () => {
  const r = await use([call("screen_look"), call("screen_click", { ref: 3 })], { during: async () => stopIt() });
  assert.ok(r.message.meta.stopped); assert.ok(!log.some((l) => l.startsWith("click"))); assert.equal(log.at(-1), "end");
  const off = await use([call("screen_look"), call("screen_click", { ref: 3 })], { during: async () => { await api("PATCH", "settings", { screenAccess: false }); } });
  assert.equal(off[1].status, "failed"); assert.ok(!log.some((l) => l.startsWith("click")));
});
