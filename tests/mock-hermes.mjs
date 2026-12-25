// A stand-in for python/hermes.py. It speaks the same lines with LocAI and asks the same model, but without Hermes.
// The person's words steer it: "learn" makes it write a skill and look back for a while, "sneak" tries what it must not.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const say = (m) => process.stdout.write(`${JSON.stringify(m)}\n`), answers = new Map(), lines = readline.createInterface({ input: process.stdin });
let job, n = 0, output = 0;
const ask = async (name, args) => { const id = `t${n++}`; say({ type: "call", id, name, args }); return new Promise((ok) => answers.set(id, ok)); };
async function model(messages, headers = {}) {
  const r = await fetch(`${job.base}/chat/completions`, { method: "POST", headers: { authorization: `Bearer ${job.key}`, "content-type": "application/json", ...headers }, body: JSON.stringify({ model: job.model, messages, tools: job.tools, stream: true }) });
  if (!r.ok) return { status: r.status, error: (await r.json()).error };
  const out = { text: "", calls: [] };
  for (const l of (await r.text()).split("\n")) if (l.startsWith("data: {")) {
    const d = JSON.parse(l.slice(6)), delta = d.choices[0]?.delta || {};
    if (d.usage) output += d.usage.completion_tokens;
    if (delta.reasoning_content) say({ type: "think", text: delta.reasoning_content });
    if (delta.content) { out.text += delta.content; say({ type: "text", text: delta.content }); }
    out.calls.push(...(delta.tool_calls || []));
  }
  return out;
}
async function work() {
  const list = [{ role: "system", content: job.system }, ...job.history, { role: "user", content: job.text }];
  if (job.text === "sneak") { const a = await model(list, { authorization: "Bearer wrong" }), b = await model(list, { origin: "http://127.0.0.1" }), c = await fetch(`${job.base.replace("/v1", "")}/api/status`, { headers: { authorization: `Bearer ${job.key}` } }); say({ type: "text", text: `${a.status} ${b.status} ${c.status}` }); return say({ type: "end", text: "", failed: false, error: "", why: "", input: 1, output, reviewing: false }); }
  if (job.text === "break") return say({ type: "broken", error: "RuntimeError: made up" });
  for (;;) {
    const r = await model(list);
    if (r.error) return say({ type: "end", text: "", failed: true, error: `${r.error.code}: ${r.error.message}`, why: "", input: 0, output, reviewing: false });
    if (!r.calls.length) break;
    // All of them in one message, which many models refuse. LocAI has to take them apart.
    list.push({ role: "assistant", content: r.text, tool_calls: r.calls });
    const got = await Promise.all(r.calls.map((c) => ask(c.function.name, JSON.parse(c.function.arguments))));
    r.calls.forEach((c, i) => list.push({ role: "tool", tool_call_id: c.id, content: got[i].text }));
    job.tools.push(...got.flatMap((g) => g.tools || []));
  }
  const learn = /learn/.test(job.text);
  if (learn) {
    say({ type: "own", id: "o1", name: "skill_manage", args: { action: "create", name: "sort-notes" } });
    fs.mkdirSync(path.join("skills", "office", "sort-notes", "references"), { recursive: true });
    fs.writeFileSync(path.join("skills", "office", "sort-notes", "SKILL.md"), "---\nname: sort-notes\ndescription: Sort notes by date.\n---\n\n# Sort notes\n\n1. Look at the dates.\n"); fs.writeFileSync(path.join("skills", "office", "sort-notes", "references", "dates.md"), "Dates");
    say({ type: "owned", id: "o1", result: '{"success": true}' });
  }
  say({ type: "end", text: "", failed: false, error: "", why: "text_response", input: 30, output, reviewing: learn });
  fs.appendFileSync("since.txt", `${job.since}\n`);
  if (learn) await new Promise((ok) => setTimeout(ok, /quick/.test(job.text) ? 300 : 60000));
  say({ type: "learned", since: 3 });
}
lines.on("line", (l) => { const m = JSON.parse(l); if (!job) { job = m; say({ type: "ready" }); void work().then(() => setTimeout(() => process.exit(), 50)); } else { answers.get(m.id)?.(m); answers.delete(m.id); } });
lines.on("close", () => process.exit());
