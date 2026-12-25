// The real MLX inside LocAI: install, download, chat, tools, a chat that is too long, and clean closing.
// Without a graphics card set LOCAI_MLX_CPU. It is so slow then that the tools are left out.
// "node tests/mlx-real.mjs <python with mlx-lm> <model folder>" skips the install and the download, and only checks that it runs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-real-"))), H = { cookie: "locai=tok" }, win = process.platform === "win32", began = Date.now(), [python, folder] = process.argv.slice(2);
const slow = !!process.env.LOCAI_MLX_CPU, repo = `mlx-community/Qwen3-${slow ? "0.6B" : "1.7B"}-4bit`;
const log = (...a) => console.log(`${((Date.now() - began) / 1000).toFixed(0).padStart(4)}s`, ...a), wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (f, minutes, what) => { for (const at = Date.now(); Date.now() - at < minutes * 60000; ) { const v = await f(); if (v) return v; await wait(500); } throw new Error(`Timed out waiting for ${what}`); };
const t = await import("../dist-test/testing.mjs"), s = await t.startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" }), base = `http://127.0.0.1:${s.port}/api`;
// The worker is looked for beside the server.
fs.cpSync("python", "dist-test/python", { recursive: true });
const api = async (m, p, b) => { const r = await fetch(`${base}/${p}`, { method: m, headers: { ...H, ...(b ? { "content-type": "application/json" } : {}) }, body: b && JSON.stringify(b) }), j = await r.json().catch(() => null); if (!r.ok) throw new Error(`${p}: ${j?.error}`); return j; };
const mine = () => (win ? spawnSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }"]).stdout : spawnSync("ps", ["-eo", "args"]).stdout).toString().split("\n").filter((l) => /mlx_serve\.py.*--port \d/.test(l));
const text = (m) => m.parts.filter((p) => p.type === "text").map((p) => p.text).join("");
async function say(model, words, options, access) {
  await api("PATCH", "settings", { access: "off", ...access });
  const c = await api("POST", "chats", { model, options }), at = Date.now(), { run } = await api("POST", `chats/${c.id}/send`, { text: words }), r = await fetch(`${base}/runs/${run}`, { headers: H });
  let rest = "", last; for await (const x of r.body) { const l = (rest + Buffer.from(x)).split("\n"); rest = l.pop(); for (const y of l) if (y.startsWith("data:")) last = JSON.parse(y.slice(5)); }
  log("ANSWER", `${((Date.now() - at) / 1000).toFixed(1)}s`, JSON.stringify(last.message.parts).slice(0, 700), JSON.stringify(last.message.meta)); return last.message;
}
let failed = false;
try {
  await api("PATCH", "settings", { searchOtherApps: false, contextSize: 4096 });
  if (python) {
    const env = path.join(root, "data/mlx/env/bin"); fs.mkdirSync(env, { recursive: true });
    fs.writeFileSync(path.join(env, "python"), `#!/bin/sh\nexec "${path.resolve(python)}" "$@"\n`, { mode: 0o755 });
    const found = JSON.parse(spawnSync(python, ["python/mlx_serve.py", "--check"]).stdout.toString());
    t.kvSet("mlx", { ...found, variant: found.device === "gpu" ? "cuda" : "cpu" });
    await api("PATCH", "settings", { modelFolders: [path.resolve(folder)] });
  } else {
    log("NEXT", JSON.stringify(await api("GET", "mlx")));
    await api("POST", "mlx/install");
    let last = "";
    await until(async () => { const m = await api("GET", "mlx"), x = m.job && `${m.job.state.phase} ${m.job.error || ""}`; if (x !== last) log("INSTALL", (last = x)); if (m.job?.status === "failed") throw new Error(m.job.error); return m.installed && !m.job; }, 20, "the install");
    log("INSTALLED", JSON.stringify((await api("GET", "mlx")).installed));
    log("NEEDS", JSON.stringify(await api("GET", `hub/mlx?repo=${repo}`)), "FOUND", (await api("GET", "hub/models?kind=mlx&sort=downloads")).slice(0, 5).map((m) => m.id));
    await api("POST", "hub/download", { repo, weights: true });
    await until(async () => { const d = (await api("GET", "downloads"))[0]; if (d?.status === "failed" || d?.error) throw new Error(d.error); return d?.status === "done"; }, 15, "the download");
  }
  const m = (await api("GET", "models?fresh"))[0]; log("MODEL", JSON.stringify(m)); assert.ok(m.mlx && m.onlyMlx && !m.problem);
  const ref = `local:${m.id}`, sampling = { temperature: 0.2, repeat_penalty: 1.05, top_k: 40, min_p: 0.05 };
  const hello = await say(ref, "What is the capital of France? Answer in one word.", { thinking: false, sampling: { ...sampling, max_tokens: 40 } });
  const on = (await api("GET", "status")).loaded[0]; log("LOADED", JSON.stringify({ ...on, log: undefined })); assert.ok(on.mlx && on.context > 0);
  if (!python) assert.match(text(hello), /Paris/);
  if (!python && !slow) {
    fs.mkdirSync(path.join(root, "files")); fs.writeFileSync(path.join(root, "files", "code.txt"), "The secret number is 7351.");
    const used = await say(ref, `Read the file ${path.join(root, "files", "code.txt")} and tell me the secret number.`, { sampling }, { access: "read", accessFolders: [path.join(root, "files")], accessAsk: "never" });
    log(/7351/.test(text(used)) ? "TOOLS work" : "TOOLS failed, which can be the small model's fault");
    const score = await api("POST", `models/${m.id}/check-tools`); log("SCORE", JSON.stringify(score)); assert.ok(score.passed > 0, "at least one tool call gets through");
  }
  const long = await say(ref, "word ".repeat(9000)); assert.match(JSON.stringify(long), /longer than the model's context/);
  assert.equal((await api("GET", "status")).loaded.length, 1, "a chat that is too long doesn't end the model");
  await api("POST", `models/${m.id}/unload`); await until(() => !mine().length, 0.2, "MLX to end");
  await api("POST", `models/${m.id}/load`, {}); assert.ok(mine().length);
} catch (e) { failed = true; console.error(e); const j = (await api("GET", "jobs?kind=mlx").catch(() => []))[0]; if (j) console.error((await api("GET", `jobs/${j.id}`).catch(() => ({})))?.log?.slice(-60)); for (const l of (await api("GET", "status")).loaded) console.error(l.log); }
await s.close(); await wait(2000);
const left = mine(); log("LEFT", left); if (left.length) failed = true;
process.exit(failed ? 1 : 0);
