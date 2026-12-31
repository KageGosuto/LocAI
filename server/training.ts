import { selectCheckpoint, checkpointSteps } from "./checkpoints.ts";
// Starts training runs and follows their progress. The work itself happens in python/train.py.
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import YAML from "yaml";
import { AppError, announce, dir, errText } from "./core.ts";
import { convert, getDataset, readRows } from "./datasets.ts";
import { unloadAll } from "./engine.ts";
import { hardware } from "./hardware.ts";
import { activeJob, addLog, addMetric, childOf, createJob, getJob, killTree, patchJob, runLines } from "./jobs.ts";
import { notMoving } from "./store.ts";
import { findModel, forgetModels } from "./models.ts";
import { trainingPython, workerFile } from "./python.ts";

export const trainDefaults = {
  model: "", dataset: "", evalDataset: "", name: "", method: "qlora" as "qlora" | "lora" | "full",
  rowStart: 0, rowEnd: 0, evalPercent: 0, contextLength: 2048, epochs: 1, maxSteps: 0, learningRate: 2e-4, batchSize: 2, gradAccum: 4, weightDecay: 0.01,
  warmupSteps: 5, scheduler: "linear", optimizer: "auto", seed: 3407, gradientCheckpointing: true, answersOnly: true, saveSteps: 0, evalSteps: 0, logSteps: 1,
  rank: 16, alpha: 16, dropout: 0, rslora: false, dora: false, targets: "all" as string,
};
export type TrainConfig = typeof trainDefaults;

export function checkConfig(input: any): TrainConfig {
  const c: any = { ...trainDefaults };
  for (const [k, d] of Object.entries(trainDefaults)) {
    if (input[k] === undefined || input[k] === null) continue;
    if (typeof input[k] !== typeof d || (typeof d === "number" && !Number.isFinite(input[k]))) throw new AppError(`The value for ${k} isn't valid.`);
    c[k] = input[k];
  }
  const range = (k: string, lo: number, hi: number, label: string) => { if (c[k] < lo || c[k] > hi) throw new AppError(`${label} must be between ${lo} and ${hi}.`); };
  if (!["qlora", "lora", "full"].includes(c.method)) throw new AppError("Choose a training method.");
  if (!["linear", "cosine", "constant", "constant_with_warmup"].includes(c.scheduler)) throw new AppError("Choose a learning rate schedule.");
  if (!["auto", "adamw_torch", "adamw_8bit", "sgd"].includes(c.optimizer)) throw new AppError("Choose an optimizer.");
  if (!Number.isInteger(c.contextLength)) throw new AppError("Context length must be a whole number of tokens.");
  range("contextLength", 64, 131072, "Context length"); range("learningRate", 1e-8, 1, "Learning rate"); range("batchSize", 1, 256, "Batch size"); range("gradAccum", 1, 1024, "Gradient accumulation");
  range("rank", 1, 1024, "Rank"); range("alpha", 1, 4096, "Alpha"); range("dropout", 0, 0.9, "Dropout"); range("evalPercent", 0, 50, "Test share"); range("epochs", 0.01, 1000, "Passes over the data"); range("maxSteps", 0, 1e7, "Step limit");
  if (c.evalSteps > 0 && !c.evalPercent && !c.evalDataset) throw new AppError("Testing during training needs a test share or a test dataset.");
  return c;
}

async function writeExamples(id: string, to: string, start: number, end: number, signal: AbortSignal) {
  const d = getDataset(id);
  const mapping = d.info.mapping;
  if (!mapping) throw new AppError(`Choose how to read "${d.name}" on the Datasets page first.`);
  let i = 0, used = 0, skipped = 0;
  await pipeline(async function* () {
    for await (const row of readRows(id)) {
      signal.throwIfAborted();
      if (i++ < start) continue;
      if (end > 0 && i > end) break;
      const x = convert(row, mapping);
      if (!x) { skipped++; continue; }
      used++;
      yield JSON.stringify(x) + "\n";
    }
  }, fs.createWriteStream(to), { signal });
  if (!used) throw new AppError(`No rows in "${d.name}" can be used with its current columns.`);
  return { used, skipped };
}

const runDir = (id: string) => path.join(dir("training"), id);
const runs = new Map<string, AbortController>();

export function trainingJob(id: string) {
  const job = getJob(id);
  return job.kind === "train" ? { ...job, checkpoints: checkpointSteps(job) } : job;
}

export function resumeTraining(id: string, step?: number) {
  const job = getJob(id);
  const resume = selectCheckpoint(job, step);
  return startTraining(job.config, hardware, runLines, resume);
}

export async function startTraining(input: any, inspect = hardware, run = runLines, resume?: ReturnType<typeof selectCheckpoint>) {
  notMoving();
  const c = checkConfig(input);
  if (!c.model) throw new AppError("Choose a model to train.");
  if (!c.dataset) throw new AppError("Choose a dataset.");
  const python = trainingPython();
  const hw = c.method === "qlora" ? await inspect() : null;
  // The computer may have started a move or another run while checking the GPU.
  // Keep all admission checks, model resolution and job creation synchronous.
  notMoving();
  if (activeJob(["train"])) throw new AppError("Another training run is going. Wait for it or stop it first.");
  // Admission may have waited for a device probe. The source must still exist.
  if (resume) resume = selectCheckpoint(getJob(resume.id), resume.step);
  const m = findModel(c.model);
  if (m.format !== "safetensors" || m.adapter) throw new AppError("GGUF models and adapters can't be trained. Download the original weights from the Models page.");
  if (m.onlyMlx) throw new AppError("This model was made smaller for MLX, so it can't be trained. Download the original weights from the Models page.");
  if (hw && !hw.gpus.some((g) => g.vendor === "nvidia")) throw new AppError("QLoRA needs an NVIDIA card. Choose LoRA instead.");
  const set = getDataset(c.dataset);
  const job = createJob("train", c.name.trim() || `${m.name.split("/").at(-1)} on ${set.name}`, { ...c, modelName: m.name, datasetName: set.name }, { phase: "Preparing data", ...(resume ? { resumedFrom: resume.id, resumedStep: resume.step } : {}) });
  const folder = runDir(job.id);
  const ctl = new AbortController(), { signal } = ctl;
  runs.set(job.id, ctl);
  void (async () => {
    try {
      fs.mkdirSync(folder, { recursive: true });
      const counts = await writeExamples(c.dataset, path.join(folder, "train.jsonl"), c.rowStart, c.rowEnd, signal);
      signal.throwIfAborted();
      if (c.evalDataset) {
        await writeExamples(c.evalDataset, path.join(folder, "eval.jsonl"), 0, 0, signal);
        signal.throwIfAborted();
      }
      patchJob(job.id, { state: { rows: counts.used, skipped: counts.skipped, phase: "Freeing memory" } });
      await unloadAll();
      signal.throwIfAborted();
      fs.writeFileSync(path.join(folder, "config.json"), JSON.stringify({ ...c, modelPath: m.path, folder, resumeCheckpoint: resume?.checkpoint }, null, 2));
      patchJob(job.id, { state: { phase: "Starting Python" } });
      let result = "";
      signal.throwIfAborted();
      await run(python, ["-u", workerFile("train.py"), path.join(folder, "config.json")], {
        jobId: job.id, cwd: folder, env: { PYTHONUTF8: "1", TOKENIZERS_PARALLELISM: "false", HF_HUB_OFFLINE: "1", PYTORCH_CUDA_ALLOC_CONF: "expandable_segments:True" },
        onLine: (l) => {
          if (signal.aborted) return;
          if (!l.startsWith("@@")) return addLog(job.id, l);
          const e = JSON.parse(l.slice(2));
          if (e.type === "metric") { addMetric(job.id, e.step, e.data); patchJob(job.id, { state: e.state }); }
          else if (e.type === "state") patchJob(job.id, { state: e.data });
          else if (e.type === "result") result = e.outcome;
          else if (e.type === "error") throw0(job.id, e.message);
        },
      });
      signal.throwIfAborted(); // The worker can exit successfully while a discard request is in flight.
      if (!["done", "stopped"].includes(result)) throw new AppError("Training exited without confirming a saved result.");
      patchJob(job.id, { status: result === "stopped" ? "stopped" : "done", state: { phase: "Finished", saved: true } });
      forgetModels();
    } catch (e) {
      const now = getJob(job.id);
      if (signal.aborted) {
        try {
          fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
          patchJob(job.id, { status: "cancelled", state: { phase: "Cancelled", saved: false } });
        } catch (error) { patchJob(job.id, { status: "failed", error: `Couldn't discard this run. ${errText(error)}` }); }
      }
      else patchJob(job.id, { status: "failed", error: now.state.reason || errText(e) });
    } finally {
      runs.delete(job.id);
      for (const f of ["train.jsonl", "eval.jsonl"]) try { fs.rmSync(path.join(folder, f), { force: true }); } catch (e) { addLog(job.id, errText(e)); }
      announce("training");
    }
  })();
  return job;
}
const throw0 = (id: string, reason: string) => patchJob(id, { state: { reason } });

export function stopTraining(id: string, keep: boolean) {
  const j = getJob(id);
  const child = childOf.get(id);
  if (j.status !== "running" && !(j.status === "stopping" && !keep)) throw new AppError("This run has already ended.");
  if (keep && !child) throw new AppError("Wait for training to start before saving a partial run.");
  if (keep && child) { child.stdin!.write("stop\n"); patchJob(id, { status: "stopping", state: { phase: "Saving" } }); }
  else { patchJob(id, { status: "stopping", state: { cancelled: true, phase: "Cancelling" } }); runs.get(id)?.abort(); if (child) killTree(child); }
}
export function deleteRun(id: string) {
  const j = getJob(id);
  if (["running", "stopping"].includes(j.status)) throw new AppError("Stop this run first.");
  if (activeJob(["train"])?.state.resumedFrom === id) throw new AppError("Another run is using this checkpoint.");
  return fs.rmSync(runDir(id), { recursive: true, force: true });
}
export const runOutput = (id: string) => path.join(runDir(id), "output");

export const toYaml = (c: any) => YAML.stringify(checkConfig(c));
export function fromYaml(text: string) {
  let v: any;
  try { v = YAML.parse(text, { maxAliasCount: 20 }); } catch (e) { throw new AppError(`This isn't valid YAML. ${errText(e).split("\n")[0]}`); }
  if (!v || typeof v !== "object") throw new AppError("This file has no training settings in it.");
  return checkConfig(v);
}
