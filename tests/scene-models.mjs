// Lets a real local model build in a 3D scene and checks the scene itself, not what the model says about it.
// node tests/scene-models.mjs granite4:3b
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sceneDoc, startServer } from "../dist-test/testing.mjs";

const name = process.argv[2], root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-3d-")));
const s = await startServer({ dataDir: process.env.LOCAI_DATA || path.join(root, "data"), port: 0, token: "tok" });
const api = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${s.port}/api/${p}`, { method: m, headers: { cookie: "locai=tok", ...(b ? { "content-type": "application/json" } : {}) }, body: b && JSON.stringify(b) }); const j = await r.json(); if (!r.ok) throw new Error(`${p}: ${j.error}`); return j; };
const until = async (f, min, what) => { for (const t = Date.now(); Date.now() - t < min * 60000; ) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 1000)); } throw new Error(`Timed out: ${what}`); };
const job = await api("POST", "engine/install"), engine = await until(async () => { const j = await api("GET", `jobs/${job.id}`); return j.status !== "running" && j; }, 10, "engine"); if (engine.status !== "done") throw new Error(engine.error);
await api("PATCH", "settings", { searchOtherApps: false, contextSize: 8192, access: "off" });
if (!(await api("GET", "models?fresh")).length) { await api("POST", "ollama/download", { name }); const d = await until(async () => { const x = (await api("GET", "downloads"))[0]; return x.status !== "running" && x; }, 25, "download"); if (d.status !== "done") throw new Error(d.error); }
const m = (await api("GET", "models?fresh"))[0];

const box = (n, w, d, h, at, color) => ({ name: n, shape: { kind: "box", width: w, depth: d, height: h }, at, look: { color } });
const table = [box("Table top", 1.6, 0.8, 0.05, [0, 0, 0.7], "brown"), ...[[-0.7, -0.3], [0.7, -0.3], [-0.7, 0.3], [0.7, 0.3]].map(([x, y], i) => box(`Leg ${i + 1}`, 0.08, 0.08, 0.7, [x, y, 0], "brown"))];
const by = (d, n) => d.things.find((t) => t.name.toLowerCase().includes(n)), color = (d, t) => { const c = d.skins.find((x) => x.id === t?.skins?.[0])?.color ?? "#000000"; return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); }, high = (d, t) => sceneDoc.world(d, t.id)[14];
const jobs = [
  ["start", "Make a 3D scene with a red box that is 1 metre wide, deep and high.", null, (d) => { const t = d.things.find((x) => x.shape?.kind === "box"), c = color(d, t); return t?.shape.width === 1 && t.shape.height === 1 && c[0] > c[2] + 40; }],
  ["on top", "Put a yellow ball, 0.3 wide, on top of the table.", table, (d) => { const t = d.things.find((x) => ["sphere", "capsule"].includes(x.shape?.kind)); return t && Math.abs(high(d, t) - 0.75) < 0.06; }],
  ["recolor", "Paint the table top blue.", table, (d) => { const c = color(d, by(d, "top")); return c[2] > c[0] + 40 && d.things.length === 5; }],
  ["move", "Move the table top 0.5 metres higher.", table, (d) => Math.abs(high(d, by(d, "top")) - 1.2) < 0.01],
  ["build", "Build a simple snowman from three white balls, large at the bottom and small at the top, standing on each other.", [], (d) => { const b = d.things.filter((t) => t.shape?.kind === "sphere").sort((a, c) => high(d, a) - high(d, c)); return b.length >= 3 && b[0].shape.diameter >= b[1].shape.diameter && b[1].shape.diameter >= b[2].shape.diameter && high(d, b[1]) > 0.3 * b[0].shape.diameter && high(d, b[2]) > high(d, b[1]) + 0.3 * b[1].shape.diameter; }],
  ["delete", "Remove leg 3.", table, (d) => d.things.length === 4 && !by(d, "leg 3")],
  ["cut", "Cut a round hole through the wall, 0.4 metres wide.", [box("Wall", 3, 0.2, 2, [0, 0, 0], "white")], (d) => !!by(d, "wall")?.mesh],
  ["round", "Round off the edges of the crate.", [box("Crate", 1, 1, 1, [0, 0, 0], "tan")], (d) => !!by(d, "crate")?.mesh || by(d, "crate")?.shape?.round > 0],
];
const rows = [];
for (const [what, text, things, good] of jobs) {
  let scene; if (things) { scene = (await api("POST", "scenes", { name: "Test" })).id; if (things.length) await api("POST", `scenes/${scene}/changes`, { list: [{ op: "add", things }], label: "Set up" }); }
  const began = Date.now(), c = await api("POST", "chats", { model: `local:${m.id}`, scene, options: { sampling: { temperature: 0.2, max_tokens: 1500 }, thinking: false } }), { run } = await api("POST", `chats/${c.id}/send`, { text }), limit = setTimeout(() => void api("POST", `runs/${run}/stop`, {}).catch(() => {}), 240000);
  await until(async () => !(await api("GET", `chats/${c.id}`)).run, 8, "answer"); clearTimeout(limit);
  const chat = await api("GET", `chats/${c.id}`), a = chat.messages.at(-1), used = a.parts.filter((p) => p.type === "tool"), doc = chat.scene ? (await api("GET", `scenes/${chat.scene}`)).doc : null; let ok = false; try { ok = !!doc && !!good(doc); } catch { /* Not there. */ }
  const row = { what, ok, used: used.map((p) => `${p.name}:${p.status}`).join(" "), seconds: Math.round((Date.now() - began) / 1000), ...(ok ? {} : { args: used.map((p) => p.args).join(" | ").slice(0, 700), failed: used.find((p) => p.status === "failed")?.result?.slice(0, 200), said: a.parts.filter((p) => p.type === "text").map((p) => p.text).join(" ").replace(/\s+/g, " ").slice(0, 160) }) };
  rows.push(row); console.log(JSON.stringify(row));
}
const won = rows.filter((r) => r.ok).length; console.log(`${name}: ${won} of ${rows.length}`);
if (process.env.GITHUB_ACTIONS) for (const r of [{ what: `3D, ${name}: ${won} of ${rows.length}` }, ...rows.filter((x) => !x.ok)]) console.log(`::notice title=3D ${name}::${JSON.stringify(r).replace(/%/g, "%25").replace(/\n/g, " ")}`);
await s.close(); process.exit(0);
