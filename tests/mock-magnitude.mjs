#!/usr/bin/env node
// A stand-in for Magnitude: "serve" runs a small server, and the "models" commands ask that server, like the real ones.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const GB = 1e9, LOG = "";
const model = (modelId, displayName, o = {}) => ({
  modelId, explore: { groupId: modelId.split(":")[0], description: `${displayName} is made up for this test.`, releaseDate: "2026-11-01", developer: { name: "Test Lab", country: "NO" }, quant: { name: "Q4", downloadBytes: o.size ?? 2 * GB }, intelligence: o.smart ?? 40 },
  presentation: { displayName, variantLabel: "Q4", license: o.license ?? "apache-2.0", sourceUrls: ["https://example.com/model"] }, storageBytes: o.size ?? 2 * GB,
  servingState: { _tag: "Assessed", metadata: { architecture: "test", maximumContextLength: 131072 }, capabilities: { vision: !!o.sees, tools: true, structuredOutput: true, reasoning: { supported: true, efforts: ["none", "high"], defaultEffort: "high" } },
    assessment: { _tag: "Fits", served: { contextLength: 65536 }, placement: { deviceBytes: 0, hostBytes: 2 * GB, diskBytes: o.disk ?? 0 }, residency: { _tag: "Resident", performance: { _tag: "Estimated", samples: [{ contextTokens: 25000, estimatedTokensPerSecond: (o.speed ?? 30) * 1.2 }, { contextTokens: 50000, estimatedTokensPerSecond: o.speed ?? 30 }] } } } },
});
const models = [model("smart:q4", "Smart 9B", { sees: true, smart: 61 }), model("quick:q4", "Quick 2B", { license: "lfm1.0", speed: 55 }), model("large:q4", "Large 90B", { size: 48 * GB, disk: 20 * GB, speed: 3.2, license: "some-new-license" }), model("broken:q4", "Broken 3B")];

/** Writes a release with the stand-in inside. seen() lists every chat request it got. */
export function mockMagnitude(folder, host) {
  const win = process.platform === "win32", files = path.join(folder, "files"), log = path.join(folder, "seen.jsonl"), archive = path.join(folder, "magnitude.tar.gz");
  fs.mkdirSync(files, { recursive: true });
  const self = path.join(files, win ? "magnitude.mjs" : "magnitude"), text = fs.readFileSync(fileURLToPath(import.meta.url), "utf8").replace('LOG = ""', `LOG = ${JSON.stringify(log)}`);
  fs.writeFileSync(self, text, { mode: 0o755 }); fs.writeFileSync(path.join(files, "package.json"), '{"type":"module"}');
  if (win) {
    const cs = path.join(folder, "start.cs"), node = `@"${process.execPath}"`;
    fs.writeFileSync(cs, `using System.Diagnostics; class P { static int Main(string[] a) { var here = System.AppDomain.CurrentDomain.BaseDirectory; var s = new ProcessStartInfo(${node}, "\\"" + here + "magnitude.mjs\\" \\"" + string.Join("\\" \\"", a) + "\\""); s.UseShellExecute = false; var p = Process.Start(s); p.WaitForExit(); return p.ExitCode; } }`);
    execFileSync(path.join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"), ["/nologo", `/out:${path.join(files, "magnitude.exe")}`, cs]);
  }
  const tar = win ? path.join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
  if (spawnSync(tar, ["-czf", archive, "-C", files, "."]).status !== 0) throw new Error("tar failed");
  return { archive, name: `magnitude-cli-only-${host}.tar.gz`, seen: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []) };
}

const [cmd, sub, ...rest] = process.argv.slice(2), port = Number(process.env.MAGNITUDE_DEV_PORT);
if (cmd === "serve") {
  const file = path.join(process.env.MAGNITUDE_DEV_DATA_DIR, "mock.json"), saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  const state = Object.fromEntries(models.map((m) => [m.modelId, { _tag: "NotInstalled" }])), born = Date.now();
  const here = (id) => ({ _tag: "Installed", installation: { _tag: "Resolved", installedBytes: 2 * GB, primaryPath: `/made/up/${id}`, ownership: "Magnitude" }, residencyState: { _tag: "Unloaded" } });
  for (const id of saved) { if (!state[id]) models.push(model(id, "Big", { size: 40 * GB })); state[id] = here(id); }
  const save = () => fs.writeFileSync(file, JSON.stringify(Object.keys(state).filter((id) => state[id].installation)));
  if (process.platform === "win32") setInterval(() => { try { process.kill(process.ppid, 0); } catch { process.exit(); } }, 300);
  // Versions of a repository on Hugging Face. Pulling one makes it known, like in the real program.
  const fit = (o) => model("x", "x", o).servingState.assessment, ver = (f, o = {}) => ({ label: f.match(/Q\d\w*/)[0], modelId: `hf:test/big/${f}`, files: [f], sizeBytes: 40 * GB, downloadBytes: 40 * GB, recommended: false, assessment: fit({ speed: 4, disk: 30 * GB }), ...o });
  const hub = { inspection: { source: { _tag: "HuggingFace", repository: "test/big", commit: "0".repeat(40) }, displayName: "Big", versions: [ver("Big-Q2_K.gguf", { sizeBytes: 9, downloadBytes: 9, assessment: fit({ speed: 0.2 }) }), ver("Big-Q4_K_M.gguf", { recommended: true }), ver("Big-Q5_K_M.gguf", { assessment: { _tag: "DoesNotFit", tightFitContext: { tokens: 8192, estimatedTokensPerSecond: 2 } } }), ver("Q8/Big-Q8_0-00001-of-00002.gguf", { files: ["Q8/Big-Q8_0-00001-of-00002.gguf", "Q8/Big-Q8_0-00002-of-00002.gguf"], assessment: { _tag: "DoesNotFit" } }), ver("Big-Q6_K.gguf", { assessment: { _tag: "Unsupported", reasons: [] } })] }, drafters: [] };
  const act = { pull(id) {
    let n = 0; if (state[id]._tag === "Installing") return;
    const step = () => { if (state[id]._tag !== "Installing" && n) return; if (id === "broken:q4" && n === 2) return void (state[id] = { _tag: "InstallFailed", failure: { _tag: "InsufficientDiskSpace", requiredBytes: 9 * GB, availableBytes: GB } }); if (++n > 8) { state[id] = here(id); return save(); } state[id] = { _tag: "Installing", progress: { stage: "downloading", completedBytes: n * 0.2 * GB, totalBytes: 2 * GB } }; setTimeout(step, 300); }; step();
  }, cancel(id) { state[id] = { _tag: "NotInstalled" }; }, load(id) { state[id].residencyState = { _tag: "Loading", stage: "loading_weights", fraction: 0.5 }; setTimeout(() => { state[id].residencyState = { _tag: "Ready", allocation: { contextWindowTokens: 65536 }, device: { deviceId: "cpu", backend: "cpu" } }; }, 200); },
  stop(id) { state[id].residencyState = { _tag: "Stopped", reason: "user_stop" }; }, rm(id) { state[id] = { _tag: "NotInstalled" }; save(); } };
  http.createServer(async (q, r) => {
    if (q.url === "/health") return r.end("{}");
    let b = ""; for await (const c of q) b += c;
    if (q.url === "/mock") {
      const [name, id, ...more] = JSON.parse(b), initializing = Date.now() - born < 600, full = models.map((m) => ({ ...m, acquisitionState: state[m.modelId] }));
      if (name === "recommend") return r.end(JSON.stringify({ initializing, models: initializing ? [] : full.filter((m) => !m.modelId.startsWith("hf:")).map((m, i) => ({ base: i === 0, rungs: 1, meetsTarget: true, model: { ...m, acquisitionState: undefined } })) }));
      if (name === "list") return r.end(JSON.stringify({ initializing, models: initializing ? [] : full.filter((m) => m.acquisitionState._tag !== "NotInstalled"), preparation: { assessment: { complete: true }, measurement: { _tag: "Measured" } }, unsupported: [], hidden: [], warnings: [] }));
      if (name === "show" && id === "test/big") return setTimeout(() => r.end(JSON.stringify(hub)), 500);
      if (name === "pull" && id.startsWith("hf:test/big/") && !state[id]) { models.push(model(id, `Big ${more.join(" ")}`.trim(), { size: 40 * GB })); state[id] = { _tag: "NotInstalled" }; }
      if (!state[id]) { r.statusCode = 400; return r.end(JSON.stringify({ error: { message: `No model ${id}` } })); }
      act[name](id); return r.end("{}");
    }
    const j = JSON.parse(b);
    if (state[j.model]?.residencyState?._tag !== "Ready") { r.statusCode = 409; return r.end('{"error":{"message":"not loaded"}}'); }
    fs.appendFileSync(LOG, `${JSON.stringify(j)}\n`);
    r.writeHead(200, { "content-type": "text/event-stream" });
    for (const w of ["Hello ", "from ", "Magnitude."]) r.write(`data: ${JSON.stringify({ choices: [{ delta: { content: w } }] })}\n\n`);
    r.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  }).listen(port, "127.0.0.1");
} else if (cmd === "models") {
  const r = await fetch(`http://127.0.0.1:${port}/mock`, { method: "POST", body: JSON.stringify([sub, ...rest.filter((x) => x !== "--json")]) }), t = await r.text();
  if (r.ok) console.log(t); else { console.error(t); process.exitCode = 1; }
}
