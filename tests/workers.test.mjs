// Training and scheduling at the points where another request or a restart can intervene.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { db, fromYaml, toYaml, kvSet, scheduleDue, startMove, startServer, startTraining, stopMove, stopTraining } from "../dist-test/testing.mjs";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-workers-")));
const dataDir = path.join(root, "data"), other = path.join(root, "other");
const start = () => startServer({ dataDir, port: 0, token: "tok" });
const python = process.env.LOCAI_PYTHON;
const gpu = { gpus: [{ vendor: "nvidia" }] };
let s, config;
before(async () => {
  process.env.LOCAI_PYTHON = process.execPath; // The runner below replaces Python and never loads real weights.
  const model = path.join(dataDir, "models/demo");
  for (const d of [model, other, path.join(dataDir, "datasets")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(model, "config.json"), '{"model_type":"llama"}');
  fs.writeFileSync(path.join(model, "model.safetensors"), "weights");
  fs.writeFileSync(path.join(dataDir, "datasets/set.jsonl"), '{"text":"example"}\n{"text":"two"}\n');
  s = await start();
  kvSet("settings", { searchOtherApps: false });
  db.prepare("INSERT INTO datasets VALUES(?,?,?,?)").run("set", "Set", JSON.stringify({ mapping: { kind: "text", text: "text" } }), Date.now());
  const models = await (await fetch(`http://127.0.0.1:${s.port}/api/models?fresh`, { headers: { cookie: "locai=tok" } })).json();
  config = { model: models[0].id, dataset: "set", method: "qlora" };
});
after(async () => {
  await s?.close();
  if (python === undefined) delete process.env.LOCAI_PYTHON; else process.env.LOCAI_PYTHON = python;
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});
async function finished(id) {
  for (let i = 0; i < 500; i++) {
    const job = db.prepare("SELECT status, state, error FROM jobs WHERE id=?").get(id);
    if (!["running", "stopping"].includes(job.status)) return { ...job, state: JSON.parse(job.state) };
    await delay(10);
  }
  throw Error("Training did not finish");
}

test("training preserves presets and custom context lengths through YAML, jobs and the Python configuration", async () => {
  for (const contextLength of [64, 2048, 4096, 8192, 16384, 32768, 65000, 65536, 131072]) {
    const input = fromYaml(toYaml({ ...config, contextLength }));
    assert.equal(input.contextLength, contextLength);
    const job = await startTraining(input, async () => gpu, async (_, args, options) => {
      assert.equal(JSON.parse(fs.readFileSync(args.at(-1), "utf8")).contextLength, contextLength);
      options.onLine('@@{"type":"result","outcome":"done"}');
    });
    const result = await finished(job.id);
    assert.equal(result.status, "done", result.error);
    assert.equal(JSON.parse(db.prepare("SELECT config FROM jobs WHERE id=?").get(job.id).config).contextLength, contextLength);
  }
  for (const contextLength of [63, 2048.5, 131073]) {
    assert.throws(() => fromYaml(`contextLength: ${contextLength}`), /Context length/);
    await assert.rejects(startTraining({ ...config, contextLength }), /Context length/);
  }
});

test("two simultaneous GPU checks admit one training run, and discard during preparation never starts Python", async () => {
  const { promise, resolve } = Promise.withResolvers();
  let starts = 0;
  const submit = () => startTraining(config, () => promise, async () => { starts++; });
  const first = submit(), second = submit();
  resolve(gpu);
  const job = await first;
  await assert.rejects(second, /Another training run/);
  assert.throws(() => startMove(other), /still going/);
  stopTraining(job.id, false);
  const result = await finished(job.id);
  assert.equal(result.status, "cancelled", result.error);
  assert.equal(result.state.saved, false);
  assert.equal(starts, 0);
  assert.equal(fs.existsSync(path.join(dataDir, "training", job.id)), false);
});

test("a move that started during GPU discovery prevents training", async () => {
  const pending = startTraining(config, async () => gpu);
  startMove(other);
  try { await assert.rejects(pending, /moving your models/); } finally { await stopMove(); }
});

test("discard wins even if the worker exits successfully, and the next run can save", async () => {
  const job = await startTraining(config, async () => gpu, async (_, args, options) => {
    fs.mkdirSync(path.join(options.cwd, "output"));
    stopTraining(options.jobId, false);
    options.onLine('@@{"type":"result","outcome":"done"}');
  });
  assert.equal((await finished(job.id)).status, "cancelled");
  assert.equal(fs.existsSync(path.join(dataDir, "training", job.id)), false);
  const next = await startTraining({ ...config, method: "lora", evalDataset: "set", rowStart: 1 }, undefined, async (_, args, options) => {
    const read = (f) => fs.readFileSync(path.join(options.cwd, f), "utf8");
    assert.equal(read("train.jsonl"), '{"text":"two"}\n');
    assert.equal(read("eval.jsonl"), '{"text":"example"}\n{"text":"two"}\n');
    options.onLine('@@{"type":"result","outcome":"done"}');
  });
  const result = await finished(next.id);
  assert.equal(result.status, "done", result.error);
  assert.equal(result.state.saved, true);
  assert.deepEqual(fs.readdirSync(path.join(dataDir, "training", next.id)), ["config.json"]);
});


test("resume lists only complete saves from unfinished training runs and rejects an arbitrary step", async () => {
  const job = await startTraining({ ...config, method: "full" }, undefined, async (_, args, o) => {
    const cfg = JSON.parse(fs.readFileSync(args.at(-1), "utf8"));
    assert.equal(cfg.resumeCheckpoint, undefined);
    for (const step of [2, 4, 6, 8]) {
      const folder = path.join(o.cwd, "checkpoints", "checkpoint-" + step);
      fs.mkdirSync(folder, { recursive: true });
      for (const part of ["optimizer.pt", "scheduler.pt", "rng_state.pth", "model.safetensors"]) {
        if (step !== 6 || part !== "optimizer.pt") fs.writeFileSync(path.join(folder, part), "test");
      }
      fs.writeFileSync(path.join(folder, "locai-ready.json"), JSON.stringify({ version: 1, step, config: cfg }));
      fs.writeFileSync(path.join(folder, "trainer_state.json"), JSON.stringify({ global_step: step, max_steps: 8 }));
    }
    o.onLine('@@{"type":"result","outcome":"stopped"}');
  });
  await finished(job.id);
  const get = async () => {
    const resp = await fetch("http://127.0.0.1:" + s.port + "/api/jobs/" + job.id, { headers: { cookie: "locai=tok" } });
    return (await resp.json()).checkpoints;
  };
  for (const status of ["stopped", "failed", "interrupted", "cancelled", "done"]) {
    db.prepare("UPDATE jobs SET status=? WHERE id=?").run(status, job.id);
    assert.deepEqual(await get(), ["done", "cancelled"].includes(status) ? [] : [4, 2]);
  }
  db.prepare("UPDATE jobs SET status='interrupted' WHERE id=?").run(job.id);
  const resume = await fetch("http://127.0.0.1:" + s.port + "/api/train/resume/" + job.id, {
    method: "POST", headers: { cookie: "locai=tok", "content-type": "application/json" },
    body: JSON.stringify({ step: "../checkpoint-2" }),
  });
  assert(!resume.ok);
  assert.match((await resume.json()).error, /complete checkpoint/);
  fs.writeFileSync(path.join(dataDir, "training", job.id, "checkpoints/checkpoint-4/locai-ready.json"), "{");
  assert.deepEqual(await get(), [2]);
});

test("a failed schedule claim survives restart, and a committed claim never runs twice", async () => {
  // Hold the background worker so we can inspect persisted work between scheduling and execution.
  kvSet("agentsPaused", true);
  const now = Date.now(), at = now - 300000;
  db.prepare("INSERT INTO agents(id,name,config,created) VALUES('a','A','{}',?)").run(now);
  const task = db.prepare("INSERT INTO agent_tasks(id,agent,title,prompt,schedule,late,next,created) VALUES(?,'a','Check','Go',?,?,?,?)");
  task.run("once", JSON.stringify({ kind: "once", at }), 1, at, at);
  task.run("repeat", JSON.stringify({ kind: "every", minutes: 5 }), 0, at, at);
  const times = () => db.prepare("SELECT id,next,active FROM agent_tasks ORDER BY id").all().map((t) => [t.id, t.next, t.active]);
  const work = () => db.prepare("SELECT task,status FROM agent_runs ORDER BY task").all().map((w) => [w.task, w.status]);
  const restart = async () => { await s.close(); s = await start(); };
  db.exec("CREATE TEMP TRIGGER fail_insert BEFORE INSERT ON agent_runs BEGIN SELECT RAISE(ABORT,'interrupted'); END");
  assert.throws(() => scheduleDue(now), /interrupted/);
  await restart();
  assert.deepEqual(times(), [["once", at, 1], ["repeat", at, 1]]);
  assert.deepEqual(work(), []);
  scheduleDue(now);
  await restart();
  assert.equal(scheduleDue(now).size, 0);
  assert.deepEqual(times(), [["once", null, 0], ["repeat", now + 300000, 1]]);
  assert.deepEqual(work(), [["once", "queued"], ["repeat", "missed"]]);
  scheduleDue(now + 300000);
  scheduleDue(now + 600000);
  assert.deepEqual(work(), [["once", "queued"], ["repeat", "missed"], ["repeat", "queued"]]);
});
