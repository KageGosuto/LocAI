// Resolve only checkpoints written by this app inside the original run directory.
import fs from "node:fs";
import path from "node:path";
import { AppError, dir } from "./core.ts";
import type { Job } from "./jobs.ts";

type Saved = { step: number; folder: string };

function complete(folder: string, job: Job, step: number) {
  const file = (name: string) => {
    const s = fs.lstatSync(path.join(folder, name), { throwIfNoEntry: false });
    return s?.isFile() && s.size > 0;
  };
  const read = (name: string) => JSON.parse(fs.readFileSync(path.join(folder, name), "utf8"));
  if (!["optimizer.pt", "scheduler.pt", "rng_state.pth", "trainer_state.json"].every(file)) return false;
  const state = read("trainer_state.json");
  if (state.global_step !== step || !Number.isSafeInteger(state.max_steps) || step >= state.max_steps) return false;
  const marker = file("locai-ready.json") ? "locai-ready.json" : null;
  if (!marker) return false;
  const saved = read(marker);
  if (saved.config?.dataset !== job.config.dataset || saved.config?.model !== job.config.model) return false;
  if (marker === "locai-ready.json" && (saved.version !== 1 || saved.step !== step)) return false;
  if (job.config.method !== "full") return file("adapter_config.json") && file("adapter_model.safetensors");
  if (file("model.safetensors")) return true;
  if (!file("model.safetensors.index.json")) return false;
  const shards = Object.values(read("model.safetensors.index.json").weight_map);
  return shards.length > 0 && [...new Set(shards)].every(x =>
    typeof x === "string" && /^model-\d+-of-\d+\.safetensors$/.test(x) && file(x));
}

function available(job: Job): Saved[] {
  if (job.kind !== "train" || !/^[0-9a-f]{16}$/.test(job.id) || job.state.cancelled ||
      !["stopped", "failed", "interrupted"].includes(job.status)) return [];
  const run = path.join(dir("training"), job.id);
  const folder = path.join(run, "checkpoints");
  try {
    if (![run, folder].every(p => fs.lstatSync(p).isDirectory())) return [];
    const items: Saved[] = [];
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^checkpoint-[1-9]\d*$/.test(entry.name)) continue;
      const step = Number(entry.name.slice("checkpoint-".length));
      const sub = path.join(folder, entry.name);
      try {
        if (Number.isSafeInteger(step) && complete(sub, job, step)) items.push({ step, folder: sub });
      } catch { /* A partial write must not hide an earlier complete save. */ }
    }
    return items.sort((a, b) => b.step - a.step);
  } catch { return []; }
}

export const checkpointSteps = (job: Job) => available(job).map(c => c.step);
export function selectCheckpoint(job: Job, step?: number) {
  const items = available(job);
  const saved = step === undefined ? items[0] : items.find(c => c.step === step);
  if (!saved) throw new AppError("No complete checkpoint is available for that unfinished run and step.");
  return { id: job.id, checkpoint: saved.folder, step: saved.step };
}
