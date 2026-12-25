// Sets up a private Python for training. Chat never needs it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError, announce, dir, errText, exe, fmtBytes, isWin, kvGet, kvSet } from "./core.ts";
import { fetchFile } from "./downloads.ts";
import { unpack } from "./engine.ts";
import { hardware } from "./hardware.ts";
import { addLog, createJob, getJob, patchJob, runLines } from "./jobs.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
/** Python can't read files inside the packed app, so the installer keeps these beside it. */
export const workerFile = (name: string) => path.join(here, "python", name).replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
const envDir = () => path.join(dir("python"), "env");
const envPython = () => process.env.LOCAI_PYTHON || path.join(envDir(), isWin ? "Scripts" : "bin", exe("python"));

export const pythonReady = () => (process.env.LOCAI_PYTHON ? { trainer: "transformers" } : kvGet<{ trainer: string } | null>("python", null)) && fs.existsSync(envPython()) ? (kvGet<any>("python", null) ?? { trainer: "transformers" }) : null;
export function trainingPython() {
  if (!pythonReady()) throw new AppError("Set up training first. The button is on the Train page.");
  return envPython();
}

const UV = "https://github.com/astral-sh/uv/releases/latest/download/";
export async function ensureUv(log: (l: string) => void) {
  const folder = dir("python", "uv");
  const target = path.join(folder, exe("uv"));
  if (fs.existsSync(target)) return target;
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  const name = isWin ? `uv-${arch}-pc-windows-msvc.zip` : process.platform === "darwin" ? `uv-${arch}-apple-darwin.tar.gz` : `uv-${arch}-unknown-linux-gnu.tar.gz`;
  const [head, sum] = await Promise.all([fetch(UV + name, { method: "HEAD" }), fetch(`${UV}${name}.sha256`)]), size = Number(head.headers.get("content-length")), sha256 = sum.ok ? (await sum.text()).match(/^[0-9a-f]{64}/)?.[0] : undefined;
  if (!head.ok || !size || !sha256) throw new AppError(`The Python installer couldn't be downloaded (error ${head.ok ? sum.status : head.status}).`);
  log(`Downloading ${name}, ${fmtBytes(size)}`);
  const archive = path.join(folder, name);
  await fetchFile({ url: UV + name, name, size, sha256 }, folder, new AbortController().signal, () => {}, () => log("The connection is slow. Trying another one."));
  await unpack(archive, folder);
  fs.rmSync(archive);
  if (!fs.existsSync(target)) {
    const sub = fs.readdirSync(folder).find((f) => fs.existsSync(path.join(folder, f, exe("uv"))));
    if (!sub) throw new AppError("The Python installer download is incomplete.");
    for (const f of [exe("uvx"), exe("uv")]) fs.renameSync(path.join(folder, sub, f), path.join(folder, f));
  }
  return target;
}

let light: Promise<string> | null = null;
/** A small Python for the model's own scripts. It uses the training one when that exists. */
export function scriptPython(log: (l: string) => void = () => {}) {
  if (process.env.LOCAI_PYTHON || pythonReady()) return Promise.resolve(envPython());
  const folder = path.join(dir("python"), "scripts-env"), file = path.join(folder, isWin ? "Scripts" : "bin", exe("python"));
  if (fs.existsSync(file) && kvGet("scriptPython", false)) return Promise.resolve(file);
  light ??= (async () => {
    const uv = await ensureUv(log);
    fs.rmSync(folder, { recursive: true, force: true });
    await runLines(uv, ["venv", "--no-config", "--python", "3.12", "--managed-python", folder], { env: { UV_CACHE_DIR: dir("python", "cache"), UV_PYTHON_INSTALL_DIR: dir("python", "runtime") }, onLine: log });
    kvSet("scriptPython", true);
    return file;
  })().catch((e) => { throw new AppError(`Python couldn't be set up. ${errText(e)}`); }).finally(() => { light = null; });
  return light;
}

let busy = false;
export function setupPython() {
  if (busy) throw new AppError("Training is already being set up.");
  busy = true;
  const job = createJob("python", "Set up training", {}, { phase: "Getting Python" });
  void (async () => {
    const log = (l: string) => addLog(job.id, l);
    const phase = (p: string) => { log(p); patchJob(job.id, { state: { phase: p } }); };
    try {
      const hw = await hardware();
      const nv = hw.gpus.some((g) => g.vendor === "nvidia");
      const uv = await ensureUv(log);
      const env = { UV_CACHE_DIR: dir("python", "cache"), UV_PYTHON_INSTALL_DIR: dir("python", "runtime"), VIRTUAL_ENV: envDir() };
      const go = (...args: string[]) => runLines(uv, args, { env, onLine: log, jobId: job.id });
      kvSet("python", null);
      fs.rmSync(envDir(), { recursive: true, force: true });
      await go("venv", "--python", "3.12", "--managed-python", envDir());
      phase(nv ? "Installing PyTorch for your NVIDIA card. This is several gigabytes." : "Installing PyTorch");
      await go("pip", "install", "torch", "--torch-backend=auto");
      phase("Installing the training libraries");
      const libs = ["transformers", "peft", "accelerate", "safetensors", "sentencepiece", "protobuf", "gguf", "numpy", "jinja2"];
      let trainer = "transformers";
      if (nv) {
        // Unsloth's core library (Apache 2.0) trains faster on NVIDIA cards. LocAI falls back when it won't install.
        try { await go("pip", "install", "unsloth", "bitsandbytes", ...libs, "--torch-backend=auto"); trainer = "unsloth"; } catch (e) { log(`Unsloth didn't install, so LocAI will use Transformers. ${errText(e)}`); await go("pip", "install", "bitsandbytes", ...libs, "--torch-backend=auto"); }
      } else await go("pip", "install", ...libs, "--torch-backend=auto");
      phase("Checking it works");
      await runLines(envPython(), ["-c", "import torch, transformers, peft; print('torch', torch.__version__, 'cuda', torch.cuda.is_available())"], { onLine: log });
      kvSet("python", { trainer });
      patchJob(job.id, { status: "done", state: { phase: "Ready", trainer } });
    } catch (e) { patchJob(job.id, { status: "failed", error: errText(e) }); } finally { busy = false; announce("python"); }
  })();
  return getJob(job.id);
}
