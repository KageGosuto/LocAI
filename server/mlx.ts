// MLX, Apple's open source engine. It began on Macs and now also has builds for Windows and Linux, with or without an NVIDIA card.
// It runs models in its own format, and original weights as they are. LocAI keeps it in a Python folder of its own.
import fs from "node:fs";
import path from "node:path";
import { AppError, announce, dir, errText, exe, isWin, kvGet, kvSet } from "./core.ts";
import { dropMlx } from "./engine.ts";
import { hardware, type Hardware } from "./hardware.ts";
import { addLog, createJob, getJob, listJobs, patchJob, runLines } from "./jobs.ts";
import { forgetModels } from "./models.ts";
import { ensureUv, workerFile } from "./python.ts";

// These belong together: python/mlx_serve.py builds on the inside of this very version of mlx-lm.
const WANT = { mlx: "0.33.0", lm: "0.32.2", transformers: "5.27.1" };
export type MlxVariant = "metal" | "cuda" | "cpu";
export interface MlxInstalled { mlx: string; lm: string; variant: MlxVariant; types: string[]; sees: string[] }

const envDir = () => path.join(dir("mlx"), "env");
export const mlxPython = () => path.join(envDir(), isWin ? "Scripts" : "bin", exe("python"));
export const mlxInfo = () => { const m = kvGet<MlxInstalled | null>("mlx", null); return m && fs.existsSync(mlxPython()) ? m : null; };

/** Which parts to install, or why MLX isn't for this computer. Without a graphics card it writes about one word a second, so that isn't offered. */
export function mlxParts(hw: Pick<Hardware, "platform" | "arch" | "gpus" | "cuda">): { variant?: MlxVariant; parts: string[]; size: number; why: string } {
  const no = (why = "") => ({ parts: [], size: 0, why });
  if (hw.platform === "darwin") return hw.arch === "arm64" ? { variant: "metal", parts: [], size: 150e6, why: "" } : no();
  // For tests on machines without a card.
  if (process.env.LOCAI_MLX_CPU) return { variant: "cpu", parts: [`mlx-cpu==${WANT.mlx}`], size: 120e6, why: "" };
  if (hw.arch !== "x64" || !hw.gpus.some((g) => g.vendor === "nvidia")) return no();
  if (hw.cuda < 12.4) return no("The driver of your NVIDIA card is too old for MLX. Install the newest one from NVIDIA and come back.");
  // MLX's own list names these parts for Linux only, so they are asked for by name.
  return { variant: "cuda", parts: [`mlx-cuda-${hw.cuda >= 13 ? 13 : 12}==${WANT.mlx}`], size: 1.5e9, why: "" };
}

/** Programs that MLX makes for the graphics card, which takes a minute or two. In the temporary folder they could be cleaned away. */
const kernels = () => path.join(dir("mlx"), "kernels");
export const mlxEnv = () => ({ PYTHONUTF8: "1", PYTHONNOUSERSITE: "1", HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", HF_HUB_DISABLE_TELEMETRY: "1", TOKENIZERS_PARALLELISM: "false", MLX_PTX_CACHE_DIR: kernels() });

let installing = false;
export function installMlx() {
  if (installing) throw new AppError("MLX is already installing.");
  installing = true;
  const job = createJob("mlx", "Install MLX", {}, { phase: "Getting Python" });
  void (async () => {
    const log = (l: string) => addLog(job.id, l), phase = (p: string) => { log(p); patchJob(job.id, { state: { phase: p } }); };
    try {
      const pick = mlxParts(await hardware());
      if (!pick.variant) throw new AppError(pick.why || "MLX needs a Mac with an Apple chip, or an NVIDIA graphics card.");
      const uv = await ensureUv(log);
      await dropMlx();
      kvSet("mlx", null); announce("models");
      const env = { UV_CACHE_DIR: dir("python", "cache"), UV_PYTHON_INSTALL_DIR: dir("python", "runtime"), VIRTUAL_ENV: envDir() };
      const go = (...args: string[]) => runLines(uv, args, { env, onLine: log, jobId: job.id });
      for (const d of [envDir(), kernels()]) fs.rmSync(d, { recursive: true, force: true });
      await go("venv", "--no-config", "--python", "3.12", "--managed-python", envDir());
      phase(pick.variant === "cuda" ? "Downloading MLX for your NVIDIA card, about 1.5 GB" : "Downloading MLX");
      await go("pip", "install", "--no-config", `mlx==${WANT.mlx}`, `mlx-lm==${WANT.lm}`, `transformers==${WANT.transformers}`, "pillow", ...pick.parts);
      phase("Checking it works");
      let said = "";
      const tried = runLines(mlxPython(), ["-u", workerFile("mlx_serve.py"), "--check"], { env: mlxEnv(), jobId: job.id, onLine: (l) => { log(l); if (l.startsWith('{"mlx"')) said = l; } });
      let cause = "";
      await tried.catch((e) => { if (pick.variant !== "cuda") throw e; cause = errText(e).split("\n").at(-1)!; });
      const found = said ? (JSON.parse(said) as { mlx: string; lm: string; device: "gpu" | "cpu"; types: string[]; sees: string[] }) : null;
      if (!found || (found.device !== "gpu" && pick.variant !== "cpu")) {
        fs.rmSync(envDir(), { recursive: true, force: true });
        throw new AppError(pick.variant === "cuda" ? `MLX can't use your graphics card. It needs an RTX 20, GTX 16 or newer, with an up-to-date driver.${cause ? ` It said: ${cause}` : ""}` : "MLX can't reach the graphics part of this Mac.");
      }
      kvSet("mlx", { mlx: found.mlx, lm: found.lm, variant: pick.variant, types: found.types, sees: found.sees } satisfies MlxInstalled);
      patchJob(job.id, { status: "done", state: { phase: "Installed" } });
    } catch (e) {
      patchJob(job.id, { status: "failed", error: errText(e) });
    } finally {
      installing = false;
      forgetModels(); announce("engine");
    }
  })();
  return getJob(job.id);
}

export async function mlxState() {
  const job = listJobs("mlx")[0], app = mlxInfo(), pick = mlxParts(await hardware());
  return {
    offered: !!(app || pick.variant || pick.why), installed: app && { mlx: app.mlx, variant: app.variant }, newer: !!app && (app.mlx !== WANT.mlx || app.lm !== WANT.lm),
    next: { variant: pick.variant, size: pick.size, why: pick.why },
    job: job && (job.status === "running" || job.status === "failed") ? { status: job.status, state: job.state, error: job.error } : null,
  };
}
