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
export interface MlxInstalled { mlx: string; lm: string; variant: MlxVariant; /** Why it doesn't use the graphics card, when there is one. */ note: string; types: string[]; sees: string[] }

const envDir = () => path.join(dir("mlx"), "env");
export const mlxPython = () => path.join(envDir(), isWin ? "Scripts" : "bin", exe("python"));
export const mlxInfo = () => { const m = kvGet<MlxInstalled | null>("mlx", null); return m && fs.existsSync(mlxPython()) ? m : null; };
export const mlxOffered = (platform: string = process.platform, arch: string = process.arch) => (platform === "darwin" ? arch === "arm64" : (platform === "win32" || platform === "linux") && ["x64", "arm64"].includes(arch));

/** Which parts to install. MLX's own list names the parts for Linux only, so they are asked for by name. */
export function mlxParts(hw: Pick<Hardware, "platform" | "arch" | "gpus" | "cuda">): { variant: MlxVariant; parts: string[]; size: number; note: string } {
  if (hw.platform === "darwin") return { variant: "metal", parts: [], size: 150e6, note: "" };
  const cpu = (note = "") => ({ variant: "cpu" as const, parts: [`mlx-cpu==${WANT.mlx}`], size: 120e6, note });
  if (!hw.gpus.some((g) => g.vendor === "nvidia")) return cpu();
  if (hw.arch !== "x64") return cpu("MLX has no build for the graphics card of this kind of computer.");
  if (hw.cuda < 12.4) return cpu("The driver of your NVIDIA card is too old for MLX. Install the newest one from NVIDIA, then install MLX again.");
  return { variant: "cuda", parts: [`mlx-cuda-${hw.cuda >= 13 ? 13 : 12}==${WANT.mlx}`], size: 1.5e9, note: "" };
}

export const mlxEnv = () => ({ PYTHONUTF8: "1", PYTHONNOUSERSITE: "1", HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", HF_HUB_DISABLE_TELEMETRY: "1", TOKENIZERS_PARALLELISM: "false" });

let installing = false;
export function installMlx() {
  if (installing) throw new AppError("MLX is already installing.");
  if (!mlxOffered()) throw new AppError("MLX has no version for this kind of computer.");
  installing = true;
  const job = createJob("mlx", "Install MLX", {}, { phase: "Getting Python" });
  void (async () => {
    const log = (l: string) => addLog(job.id, l), phase = (p: string) => { log(p); patchJob(job.id, { state: { phase: p } }); };
    try {
      const pick = mlxParts(await hardware()), uv = await ensureUv(log);
      await dropMlx();
      kvSet("mlx", null); announce("models");
      const env = { UV_CACHE_DIR: dir("python", "cache"), UV_PYTHON_INSTALL_DIR: dir("python", "runtime"), VIRTUAL_ENV: envDir() };
      const go = (...args: string[]) => runLines(uv, args, { env, onLine: log, jobId: job.id });
      const check = async () => {
        let said = "";
        await runLines(mlxPython(), ["-u", workerFile("mlx_serve.py"), "--check"], { env: mlxEnv(), jobId: job.id, onLine: (l) => { log(l); if (l.startsWith('{"mlx"')) said = l; } });
        return JSON.parse(said) as { mlx: string; lm: string; device: "gpu" | "cpu"; types: string[]; sees: string[] };
      };
      const put = async (parts: string[]) => {
        fs.rmSync(envDir(), { recursive: true, force: true });
        await go("venv", "--no-config", "--python", "3.12", "--managed-python", envDir());
        await go("pip", "install", "--no-config", `mlx==${WANT.mlx}`, `mlx-lm==${WANT.lm}`, `transformers==${WANT.transformers}`, "pillow", ...parts);
      };
      phase(pick.variant === "cuda" ? "Downloading MLX for your NVIDIA card, about 1.5 GB" : "Downloading MLX");
      await put(pick.parts);
      phase("Checking it works");
      let { variant, note } = pick, found: Awaited<ReturnType<typeof check>> | null = null;
      try { found = await check(); } catch (e) { if (variant !== "cuda") throw e; log(errText(e)); }
      if (variant === "cuda" && found?.device !== "gpu") {
        // Cards older than the RTX 20 and GTX 16 series can't run it.
        phase("Your graphics card can't run MLX, so LocAI gets the version for the processor");
        const cpu = mlxParts({ platform: process.platform, arch: process.arch, gpus: [], cuda: 0 });
        await put(cpu.parts);
        variant = "cpu"; note = "MLX didn't work on your graphics card, so it uses the processor."; found = await check();
      }
      if (!found) throw new AppError("MLX didn't answer.");
      if (variant === "metal" && found.device !== "gpu") note = "MLX can't reach the graphics part of this Mac, so it uses the processor.";
      kvSet("mlx", { mlx: found.mlx, lm: found.lm, variant, note, types: found.types, sees: found.sees } satisfies MlxInstalled);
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
    offered: mlxOffered(), installed: app && { mlx: app.mlx, variant: app.variant, note: app.note }, newer: !!app && (app.mlx !== WANT.mlx || app.lm !== WANT.lm),
    next: { variant: pick.variant, size: pick.size, note: pick.note },
    job: job && (job.status === "running" || job.status === "failed") ? { status: job.status, state: job.state, error: job.error } : null,
  };
}
