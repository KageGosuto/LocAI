// Optional offline integration check using a tiny local causal LM. Only uses a temporary profile.
import { startServer } from "../dist/server.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const [python, model, method = "full"] = process.argv.slice(2);
if (!python || !model) throw Error("Provide Python and a tiny local model");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "locai-checkpoint-"));
const token = randomUUID();
fs.cpSync(model, path.join(root, "models", "tiny"), { recursive: true });
Object.assign(process.env, { LOCAI_PYTHON: python, CUDA_VISIBLE_DEVICES: "", HF_HOME: path.join(root, "hf"),
  OMP_NUM_THREADS: "2", HF_HUB_OFFLINE: "1", PYTHONDONTWRITEBYTECODE: "1" });
const start = () => startServer({ dataDir: root, port: 0, token });
let s = await start();
async function api(url, body) {
  const r = await fetch("http://127.0.0.1:" + s.port + "/api/" + url, {
    method: body ? "POST" : "GET", headers: { cookie: "locai=" + token, "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body)
  });
  const j = await r.json();
  if (!r.ok) throw Error(j.error);
  return j;
}
async function finish(job, stop = false) {
  let sent = false;
  for (let i = 0; i < 6000; ++i) {
    const j = await api("jobs/" + job.id);
    if (stop && !sent && j.status === "running" && j.state.step >= 3) {
      await api("jobs/" + job.id + "/stop", { keep: true });
      sent = true;
    }
    if (!["running", "stopping"].includes(j.status)) {
      assert.equal(j.status, stop ? "stopped" : "done", j.error || j.status);
      return j;
    }
    await delay(15);
  }
  throw Error("Timed out");
}
try {
  const m = (await api("models")).find(x => x.path.endsWith("tiny"));
  const rows = Array.from({ length: 250 }, (_, i) => JSON.stringify({ text: "one two " + ["three", "four", "five"][i % 3] })).join("\n");
  const d = await api("datasets?name=demo.jsonl", rows + "\n");
  const config = { model: m.id, dataset: d.id, method, optimizer: "adamw_torch", maxSteps: 40, saveSteps: 0,
    evalPercent: 10, gradAccum: 2, batchSize: 2, contextLength: 128, warmupSteps: 0, logSteps: 1 };
  const a = await finish(await api("train", config), true);
  console.log("Stopped at", a.state.step, a.checkpoints);
  assert.deepEqual(a.checkpoints, [a.state.step]);
  await s.close();
  s = await start();
  const url = "train/resume/" + a.id;
  await assert.rejects(api(url, { step: 0 }), /complete checkpoint/);
  const b = await finish(await api(url, { step: a.state.step }));
  assert.equal(b.state.resumedFrom, a.id);
  assert.equal(b.state.resumedStep, a.state.step);
  assert(b.metrics[0].step > a.state.step);
  assert.equal(b.state.step, config.maxSteps);
  assert.deepEqual(b.checkpoints, []);
  const c = await finish(await api("train", config));
  function weights(id) {
    return fs.readFileSync(path.join(root, "training", id, "output", method === "full" ? "model.safetensors" : "adapter_model.safetensors"));
  }
  assert(weights(c.id).equals(weights(b.id)), "Resumed weights differ from the uninterrupted control");
  assert.deepEqual((await api("jobs/" + a.id)).checkpoints, a.checkpoints);
  console.log(method, "resume after restart matches uninterrupted weights");
} finally {
  await s.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
