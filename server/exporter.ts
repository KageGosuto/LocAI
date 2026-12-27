// Turns trained or downloaded weights into files that other apps can run.
import fs from "node:fs";
import path from "node:path";
import { AppError, dir, errText } from "./core.ts";
import { engineFile, engineInfo, unpack } from "./engine.ts";
import { addLog, childOf, createJob, getJob, killTree, patchJob, runLines } from "./jobs.ts";
import { needStore, notMoving } from "./store.ts";
import { findModel, forgetModels, modelsDir } from "./models.ts";
import { trainingPython, workerFile } from "./python.ts";
import { runOutput } from "./training.ts";

export const quants = ["Q4_K_M", "Q5_K_M", "Q6_K", "Q8_0", "Q3_K_M", "Q2_K", "F16", "BF16"];

/** The converter script has to match the engine, so it comes from the same release. */
async function converter(log: (l: string) => void) {
  const e = engineInfo();
  if (!e) throw new AppError("Install the model engine first. You'll find it in Settings.");
  const root = dir("engine", "source");
  const folder = path.join(root, `llama.cpp-${e.tag}`);
  const script = path.join(folder, "convert_hf_to_gguf.py");
  if (fs.existsSync(script)) return folder;
  log(`Downloading the converter for ${e.tag}`);
  const res = await fetch(`https://github.com/ggml-org/llama.cpp/archive/refs/tags/${e.tag}.tar.gz`);
  if (!res.ok) throw new AppError(`The converter couldn't be downloaded (error ${res.status}).`);
  const file = path.join(root, "source.tar.gz");
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  await unpack(file, root);
  fs.rmSync(file);
  if (!fs.existsSync(script)) throw new AppError("The converter download is incomplete.");
  return folder;
}

export function startExport(b: { source: string; kind: "run" | "model"; format: "gguf" | "merged" | "adapter"; quants?: string[]; name: string; folder?: string }) {
  notMoving();
  if (!b.folder) needStore();
  if (b.kind === "model" && findModel(b.source).onlyMlx) throw new AppError("This model was made smaller for MLX, so it can't be exported. Download the original weights from the Models page.");
  const python = trainingPython();
  if (!["gguf", "merged", "adapter"].includes(b.format)) throw new AppError("Choose a format.");
  const name = (b.name || "").trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").replace(/^\.+|[. ]+$/g, "");
  if (!name) throw new AppError("Give the export a name.");
  const list = (b.quants || ["Q4_K_M"]).filter((q) => quants.includes(q));
  if (b.format === "gguf" && !list.length) throw new AppError("Choose at least one size.");
  const from = b.kind === "run" ? runOutput(getJob(b.source).id) : findModel(b.source).path;
  if (!fs.existsSync(path.join(from, "config.json")) && !fs.existsSync(path.join(from, "adapter_config.json"))) throw new AppError("This run has no saved weights to export.");
  if (b.format === "adapter" && !fs.existsSync(path.join(from, "adapter_config.json"))) throw new AppError("Only LoRA runs have an adapter. Export the full model instead.");
  const out = b.folder ? path.join(b.folder, name) : path.join(modelsDir(), "exports", name);
  if (fs.existsSync(out) && fs.readdirSync(out).length) throw new AppError(`There is already an export called "${name}". Choose another name.`);
  const job = createJob("export", name, { ...b, name, quants: list }, { phase: "Starting", folder: out });
  void (async () => {
    const log = (l: string) => addLog(job.id, l);
    const phase = (p: string) => patchJob(job.id, { state: { phase: p } });
    const go = (file: string, args: string[], cwd?: string) => { if (getJob(job.id).state.cancelled) throw new Error("Cancelled"); return runLines(file, args, { cwd, jobId: job.id, onLine: log, env: { PYTHONUTF8: "1", HF_HUB_OFFLINE: "1" } }); };
    const tmp = path.join(dir("engine"), `export-${job.id}`);
    try {
      fs.mkdirSync(out, { recursive: true });
      const adapter = fs.existsSync(path.join(from, "adapter_config.json"));
      if (b.format === "adapter") fs.cpSync(from, out, { recursive: true });
      else {
        let full = from;
        if (adapter || b.format === "merged") {
          phase("Merging the weights");
          full = b.format === "merged" ? out : tmp;
          await go(python, ["-u", workerFile("merge.py"), from, full]);
        }
        if (b.format === "gguf") {
          const repo = await converter(log);
          phase("Converting to GGUF");
          fs.mkdirSync(tmp, { recursive: true });
          // Convert once at full quality, then shrink that copy to each size.
          const base = path.join(tmp, "base.gguf");
          const direct = list.length === 1 && ["F16", "BF16", "Q8_0"].includes(list[0]);
          await go(python, [path.join(repo, "convert_hf_to_gguf.py"), full, "--outfile", direct ? path.join(out, `${name}-${list[0]}.gguf`) : base, "--outtype", direct ? list[0].toLowerCase() : "auto"], repo);
          if (!direct) for (const q of list) { phase(`Making the ${q} version`); await go(engineFile("llama-quantize"), [base, path.join(out, `${name}-${q}.gguf`), q]); }
        }
      }
      patchJob(job.id, { status: "done", state: { phase: "Finished", size: (fs.readdirSync(out, { recursive: true }) as string[]).reduce((s, f) => s + fs.statSync(path.join(out, f)).size, 0) } });
      forgetModels();
    } catch (e) {
      fs.rmSync(out, { recursive: true, force: true });
      if (getJob(job.id).state.cancelled) patchJob(job.id, { status: "cancelled", state: { phase: "Cancelled" } });
      else patchJob(job.id, { status: "failed", error: errText(e) });
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  })();
  return job;
}
export function cancelJob(id: string) {
  const j = getJob(id);
  if (j.status !== "running") throw new AppError("This has already ended.");
  patchJob(id, { state: { cancelled: true } });
  const c = childOf.get(id);
  if (c) killTree(c);
}
