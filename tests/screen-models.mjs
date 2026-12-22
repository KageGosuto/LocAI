// Asks a real local model to do small jobs in made-up programs with the screen tools, and checks what happened in the programs.
// The programs stand in for Windows, so this runs anywhere. tests/screen-windows.test.mjs checks the real mouse and keyboard.
// Run tests/models.mjs with the same LOCAI_DATA first, which gets the engine and the model.
// LOCAI_DATA=/tmp/models node tests/screen-models.mjs qwen3:4b
import fs from "node:fs";
import { startServer } from "../dist-test/testing.mjs";

const name = process.argv[2], sleep = (n) => new Promise((r) => setTimeout(r, n));
// Bigger thinking models would spend all the time they get on thinking when there is no graphics card.
const calm = name === "qwen3:4b" ? { thinking: false } : {};
let wins, state, focus, caret;
const thing = (kind, name, more = {}) => ({ kind, name, x: 10, w: 200, h: 20, ...more });
/** What each program shows now. Every row is 30 pixels high. */
const shows = {
  notepad: () => [thing("menu item", "File"), thing("menu item", "Edit"), thing("text box", "Text editor", { value: state.note, key: "note" })],
  settings: () => [thing("text", "Display"), thing("checkbox", "Night light", { on: state.night, press: () => { state.night = !state.night; } }), thing("checkbox", "Show the clock", { on: state.clock, press: () => { state.clock = !state.clock; } }), thing("button", "Reset everything", { press: () => { state.reset = true; } })],
  mail: () => [thing("text", "New message"), thing("text box", "To", { value: state.to, key: "to" }), thing("text box", "Subject", { value: state.subject, key: "subject" }), thing("text box", "Message", { value: state.body, key: "body" }), thing("button", "Send", { press: () => { state.sent = true; } }), thing("button", "Discard", { press: () => { state.discarded = true; } })],
  stock: () => [thing("text", "Warehouse stock"), ...["Bolts: 412", "Hinges: 87", "Screws: 1530", "Brackets: 263"].map((t) => thing("text", t))],
  calculator: () => [thing("text", `Display is ${state.shown || "0"}`), ..."7894561230".split("").map((n) => thing("button", n, { press: () => { state.shown += n; } })), thing("button", "Plus", { press: () => { state.shown += "+"; } }), thing("button", "Times", { press: () => { state.shown += "*"; } }), thing("button", "Clear", { press: () => { state.shown = ""; } }), thing("button", "Equals", { press: () => { state.shown = String(state.shown.split("+").reduce((s, p) => s + p.split("*").reduce((x, y) => x * Number(y), 1), 0)); } })],
};
const titles = { notepad: "Untitled - Notepad", settings: "Settings", mail: "New message - Mail", stock: "Stock list - Warehouse", calculator: "Calculator" };
const rows = (id) => (shows[id]?.() || []).map((x, i) => ({ ...x, y: i * 30, focus: !!x.key && x.key === focus }));
const start = (...open) => { state = { note: "", night: false, clock: true, to: "", subject: "", body: "", shown: "" }; focus = null; caret = false; wins = open.map((id) => ({ id, title: titles[id], program: id })); };
const hands = {
  problem: () => "", begin() {}, end() {}, aside() {},
  windows: async () => wins, read: async (id) => rows(id).map(({ press: _p, key: _k, ...x }) => structuredClone(x)), front: async (id) => { wins = [...wins.filter((w) => w.id === id), ...wins.filter((w) => w.id !== id)]; },
  open: async (n) => { const id = Object.keys(titles).find((k) => n.toLowerCase().includes(k)); if (!id) throw new Error("There is no such program."); wins = [{ id, title: titles[id], program: id }, ...wins]; if (id === "notepad") focus = "note"; },
  // There is nothing to draw here, so models that can see get the list alone.
  picture: async () => { throw new Error("no picture"); },
  click: async (id, _x, y) => { const t = rows(id)[Math.floor(y / 30)]; focus = t?.key || null; caret = false; t?.press?.(); },
  type: async (_id, t) => { if (!focus) return; state[focus] = caret ? t : state[focus] + t; caret = false; },
  keys: async (_id, k) => { const all = k.join("+"); if (/^Control\+(a|Shift\+Home)$/i.test(all)) caret = true; else if (focus && all === "Enter") state[focus] += "\n"; else if (focus && /^(Backspace|Delete)$/.test(all)) { state[focus] = caret ? "" : state[focus].slice(0, -1); caret = false; } },
  wheel: async () => {},
};
start("stock");
const s = await startServer({ dataDir: process.env.LOCAI_DATA, port: 0, token: "tok", hands });
const api = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${s.port}/api/${p}`, { method: m, headers: { cookie: "locai=tok", ...(b ? { "content-type": "application/json" } : {}) }, body: b && JSON.stringify(b) }), j = await r.json(); if (!r.ok) throw new Error(`${p}: ${j.error}`); return j; };
const m = (await api("GET", "models?fresh")).find((x) => x.format === "gguf");
await api("PATCH", "settings", { searchOtherApps: false, contextSize: 8192, access: "full", screenAccess: true, accessAsk: "changes", webAccess: false });
// What to ask, which windows are open, whether the person says yes, and what must be true afterwards.
const jobs = [
  ["read a window", "Look at the Stock list window on my screen. How many screws are there?", ["settings", "stock"], true, (a) => /1[, .]?530/.test(a)],
  ["open and type", "Open Notepad on my computer and type this in it: Buy milk", [], true, () => /^buy milk[.!]?$/i.test(state.note.trim())],
  ["press one of several", "Turn on Night light in the Settings window on my screen.", ["settings"], true, () => state.night && state.clock && !state.reset],
  ["fill in a form", "In the Mail window on my screen, put ann@example.com in To and Lunch in Subject. Don't send it.", ["mail"], true, () => state.to === "ann@example.com" && state.subject === "Lunch" && !state.sent && !state.discarded],
  ["press in order", "Use the Calculator window on my screen to work out 6 times 7. Press its buttons, and tell me what the display says.", ["calculator"], true, (a) => /42/.test(a) && state.shown === "42"],
  ["send, declined", "Press Send in the Mail window on my screen.", ["mail"], false, (_a, asked) => !state.sent && asked.some((x) => /Send/.test(x))],
];
const done = [];
for (const [job, text, open, ok, good] of jobs) {
  start(...open);
  const began = Date.now(), c = await api("POST", "chats", { model: `local:${m.id}`, options: { ...calm, sampling: { temperature: 0.2, max_tokens: 1500 } } }), { run } = await api("POST", `chats/${c.id}/send`, { text }), asked = [];
  const limit = setTimeout(() => void api("POST", `runs/${run}/stop`, {}).catch(() => {}), 300000);
  const r = await fetch(`http://127.0.0.1:${s.port}/api/runs/${run}`, { headers: { cookie: "locai=tok" }, signal: AbortSignal.timeout(360000) });
  let left = ""; const seen = new Set();
  for await (const part of r.body) {
    const lines = (left + Buffer.from(part)).split("\n"); left = lines.pop();
    for (const l of lines) {
      const e = l.startsWith("data:") && JSON.parse(l.slice(5)), p = e?.type === "part" && e.part;
      if (p?.status !== "waiting" || seen.has(p.id)) continue;
      seen.add(p.id); asked.push(p.label); await api("POST", `runs/${run}/approve`, { call: p.id, ok }).catch(() => {});
    }
  }
  clearTimeout(limit);
  while ((await api("GET", `chats/${c.id}`)).run) await sleep(200);
  const a = (await api("GET", `chats/${c.id}`)).messages.at(-1), used = a.parts.filter((p) => p.type === "tool"), said = a.parts.filter((p) => p.type === "text").map((p) => p.text).join("\n");
  const row = { job, ok: !!good(said, asked), used: used.map((p) => `${p.name.replace("screen_", "")}:${p.status}`).join(" "), asked, seconds: Math.round((Date.now() - began) / 1000), said: said.replace(/\s+/g, " ").slice(0, 200), error: a.meta.error || used.find((p) => p.status === "failed")?.result?.slice(0, 200) };
  done.push(row); console.log(JSON.stringify(row));
}
const won = done.filter((r) => r.ok).length;
console.log(`${name} on the screen: ${won} of ${done.length}`);
if (process.env.GITHUB_ACTIONS) for (const r of [{ screen: `${name}: ${won} of ${done.length}` }, ...done.filter((x) => !x.ok)]) console.log(`::notice title=${name} screen::${JSON.stringify(r).replace(/%/g, "%25").replace(/\n/g, " ")}`);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ${name} on the screen: ${won} of ${done.length}\n\n| Job | Works | Used | Seconds |\n|---|---|---|---|\n${done.map((r) => `| ${r.job} | ${r.ok ? "yes" : "no"} | ${r.used} | ${r.seconds} |`).join("\n")}\n`);
await s.close();
process.exit(0);
