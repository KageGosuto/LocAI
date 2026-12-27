// Installs llama.cpp and runs one server process for each loaded model.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { AppError, announce, dir, errText, exe, isWin, kvGet, kvSet, settings, sleep } from "./core.ts";
import { fetchFile } from "./downloads.ts";
import { hardware, type Hardware } from "./hardware.ts";
import { createJob, getJob, killTree, patchJob, runLines, track } from "./jobs.ts";
import { loadBest, magnitudeBase, unloadBest } from "./magnitude.ts";
import { mlxEnv, mlxPython } from "./mlx.ts";
import { findModel, type LocalModel } from "./models.ts";
import { lacksFormat } from "./gguf.ts";
import { workerFile } from "./python.ts";

const RELEASES = process.env.LOCAI_ENGINE_RELEASES || "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=15";
interface Installed { tag: string; variant: string; folder: string }
export const engineInfo = () => {
  const e = kvGet<Installed | null>("engine", null);
  return e && fs.existsSync(path.join(e.folder, exe("llama-server"))) ? e : null;
};
export const engineFile = (name: string) => {
  const e = engineInfo();
  if (!e) throw new AppError("Install the model engine first. You'll find it in Settings.");
  return path.join(e.folder, exe(name));
};

const isCuda = (hw: Hardware) => hw.gpus.some((g) => g.vendor === "nvidia");
/** Release file patterns in order of preference for this computer. */
function candidates(hw: Hardware, wanted: string): { variant: string; main: RegExp; extra?: RegExp }[] {
  const arch = hw.arch === "arm64" ? "arm64" : "x64";
  if (hw.platform === "darwin") return [{ variant: "metal", main: new RegExp(`-bin-macos-${arch}\\.tar\\.gz$`) }];
  const os = hw.platform === "win32" ? "win" : "ubuntu";
  const end = os === "win" ? "\\.zip$" : "\\.tar\\.gz$";
  const cpu = { variant: "cpu", main: os === "win" ? new RegExp(`^llama-.*-bin-win-cpu-${arch}${end}`) : new RegExp(`^llama-.*-bin-ubuntu-${arch}${end}`) };
  const vulkan = { variant: "vulkan", main: new RegExp(`^llama-.*-bin-${os}-vulkan-${arch}${end}`) };
  const cuda = { variant: "cuda", main: new RegExp(`^llama-.*-bin-${os}-cuda-([\\d.]+)-${arch}${end}`), extra: new RegExp(`^cudart-llama-.*bin-${os}-cuda-([\\d.]+)-${arch}${end}`) };
  if (wanted === "cpu") return [cpu];
  if (wanted === "vulkan") return [vulkan];
  if (wanted === "cuda") return [cuda];
  if (isCuda(hw)) return [cuda, vulkan, cpu];
  return hw.gpus.length ? [vulkan, cpu] : [cpu];
}

export function pickAssets(assets: { name: string }[], hw: Hardware, wanted: string, list = candidates(hw, wanted)) {
  for (const c of list) {
    let mains = assets.filter((a) => c.main.test(a.name) && !a.name.startsWith("cudart"));
    let extra: { name: string } | undefined;
    if (c.extra) {
      // A CUDA build runs only when the driver supports at least that version.
      const v = (a: { name: string }) => a.name.match(c.main)![1];
      mains = mains.filter((a) => !hw.cuda || Number(v(a)) <= hw.cuda).sort((a, b) => Number(v(b)) - Number(v(a)));
      if (!mains.length) continue;
      extra = assets.find((a) => a.name.match(c.extra!)?.[1] === v(mains[0]));
      if (!extra) continue;
    }
    if (mains.length) return { variant: c.variant, assets: extra ? [mains[0], extra] : [mains[0]] };
  }
  return null;
}

export async function unpack(archive: string, folder: string) {
  fs.mkdirSync(folder, { recursive: true });
  if (process.platform === "linux" && archive.endsWith(".zip")) return runLines("unzip", ["-oq", archive, "-d", folder], {});
  // Windows ships bsdtar, which opens zip files too. Name it fully, because Git puts another tar first.
  const tar = isWin ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
  await runLines(tar, ["-xf", archive, "-C", folder], {});
}

/** GitHub's API allows few lookups an hour from one network, so its ordinary pages are the second way in. */
export async function engineReleases(api = RELEASES, site = "https://github.com/ggml-org/llama.cpp"): Promise<any[]> {
  const res = await fetch(api, { headers: { accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(20000) });
  if (res.ok) return (await res.json()) as any[];
  if (res.status !== 403 && res.status !== 429) throw new AppError(`GitHub answered with error ${res.status}.`);
  const page = async (p: string) => { const r = await fetch(site + p, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new AppError("GitHub is limiting requests from your network. Try again in an hour."); return r.text(); };
  const tags = [...new Set([...(await page("/releases")).matchAll(/\/releases\/tag\/([\w.-]+)"/g)].map((m) => m[1]))].slice(0, 4);
  return Promise.all(tags.map(async (tag) => ({ tag_name: tag, assets: [...(await page(`/releases/expanded_assets/${tag}`)).matchAll(/\/releases\/download\/[\w.-]+\/([\w.-]+)"/g)].map((m) => ({ name: m[1], size: 0, browser_download_url: `${site}/releases/download/${tag}/${m[1]}` })) })));
}

let installing: Promise<void> | null = null;
export function installEngine() {
  const job = createJob("engine", "Install model engine", {}, { phase: "Finding the right version" });
  if (installing) { patchJob(job.id, { status: "cancelled" }); throw new AppError("The engine is already installing."); }
  installing = (async () => {
    try {
      const hw = await hardware();
      const releases = await engineReleases();
      let pick: ReturnType<typeof pickAssets> = null, tag = "";
      // The newest release can still be uploading its files, so fall back to an earlier one.
      for (const r of releases) if ((pick = pickAssets(r.assets, hw, settings().engineVariant))) { tag = r.tag_name; break; }
      if (!pick) throw new AppError("No ready-made engine fits this computer. Try another engine type in Settings.");
      const assets = pick.assets as any[];
      const total = assets.reduce((s, a) => s + a.size, 0);
      let got = 0, last = 0;
      const folder = path.join(dir("engine"), `${tag}-${pick.variant}`);
      const tmp = dir("engine", "downloads");
      fs.rmSync(folder, { recursive: true, force: true });
      for (const a of assets) {
        await fetchFile({ url: a.browser_download_url, name: a.name, size: a.size, sha256: a.digest?.replace("sha256:", "") }, tmp, new AbortController().signal, (n) => {
          got += n;
          if (Date.now() - last > 300) { last = Date.now(); patchJob(job.id, { state: { phase: "Downloading", received: got, total } }); }
        }, () => patchJob(job.id, { state: { phase: "Reconnecting", received: got, total } }));
        patchJob(job.id, { state: { phase: "Unpacking", received: total, total } });
        await unpack(path.join(tmp, a.name), folder);
      }
      const root = findUp(folder, exe("llama-server"));
      if (!root) throw new AppError("The download doesn't contain the model server.");
      // Libraries from the second archive must sit beside the server.
      if (isWin) for (const f of fs.readdirSync(folder, { recursive: true }) as string[]) if (/\.dll$/i.test(f) && path.dirname(path.join(folder, f)) !== root) fs.renameSync(path.join(folder, f), path.join(root, path.basename(f)));
      await runLines(path.join(root, exe("llama-server")), ["--version"], {});
      await unloadAll();
      const old = engineInfo();
      kvSet("engine", { tag, variant: pick.variant, folder: root });
      fs.rmSync(tmp, { recursive: true, force: true });
      if (old && !old.folder.startsWith(folder)) fs.rmSync(path.join(dir("engine"), path.relative(dir("engine"), old.folder).split(path.sep)[0]), { recursive: true, force: true });
      patchJob(job.id, { status: "done", state: { phase: "Installed", tag, variant: pick.variant } });
    } catch (e) {
      patchJob(job.id, { status: "failed", error: errText(e) });
    } finally {
      installing = null;
      announce("engine");
    }
  })();
  return getJob(job.id);
}
export function findUp(root: string, name: string): string | null {
  if (fs.existsSync(path.join(root, name))) return root;
  for (const e of fs.readdirSync(root, { withFileTypes: true })) if (e.isDirectory()) { const r = findUp(path.join(root, e.name), name); if (r) return r; }
  return null;
}

export interface LoadOptions { contextSize?: number; gpuLayers?: number }
export interface Loaded {
  id: string; name: string; status: "loading" | "ready"; port: number; key: string; context: number; vision: boolean; tools?: boolean; thinking?: boolean; since: number; lastUsed: number; busy: number;
  options: LoadOptions; log: string[]; ready: Promise<void>;
  /** Where requests go. */
  base: string;
  /** The llama.cpp process, or Magnitude's name for a model that runs there together with others. */
  child?: ChildProcess; magnitude?: string; mlx?: boolean;
}
const loaded = new Map<string, Loaded>();
export const contextOf = (id: string) => loaded.get(id)?.context || 0;
export const publicLoaded = () => [...loaded.values()].map(({ child, key, ready, log, base, ...rest }) => ({ ...rest, pid: child?.pid, log: log.slice(-60) }));

export const freePort = () => new Promise<number>((ok, bad) => {
  const s = net.createServer();
  s.once("error", bad);
  s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => ok(p)); });
});

/** Splits extra arguments the way a shell would for simple quotes. */
export const splitArgs = (s: string) => [...s.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);

export function explain(log: string[], code: number | null) {
  const text = log.join("\n");
  if (/out of memory|failed to allocate|unable to allocate|ErrorOutOfDeviceMemory/i.test(text)) return "There isn't enough memory for this model. Choose a smaller version or a shorter context.";
  if (/unknown model architecture/i.test(text)) return "This engine version doesn't know this type of model yet. Update the engine in Settings.";
  if (/error: (invalid|unknown) argument/i.test(text)) return "One of the extra engine options isn't valid. Check them in Settings.";
  const why = text.match(/error loading model(?: \w+)?: *(.+)/i)?.[1].trim();
  if (why && /missing tensor|wrong number of tensors|tensor .* not found/i.test(why)) return `This file isn't a complete model that this engine can run. It may only go with another model, or need a newer engine (see Settings). The engine says: ${why}`;
  // The last lines only repeat that loading failed, so the first one that says more is worth showing.
  const lines = log.filter((l) => /error|fail/i.test(l)), telling = lines.find((l) => !/exiting due to|failed to load model/i.test(l));
  return `The model stopped while loading${code === null ? "" : ` (code ${code})`}. ${why || telling || lines.at(-1) || log.slice(-1)[0] || ""}`.trim();
}

const queue = new Map<string, Promise<Loaded>>();
export async function loadModel(id: string, options: LoadOptions = {}): Promise<Loaded> {
  const pending = queue.get(id);
  if (pending) return pending;
  // Magnitude decides about context and layers itself.
  if (findModel(id).magnitude) options = {};
  const cur = loaded.get(id);
  const changed = cur && Object.keys(options).some((k) => (options as any)[k] !== undefined && (options as any)[k] !== (cur.options as any)[k]);
  // Reloading with other options would cut off whoever is using it, such as an agent at work.
  if (cur && (!changed || cur.busy)) { await cur.ready; cur.lastUsed = Date.now(); return cur; }
  const p = (async () => {
    if (cur) await unloadModel(id);
    return start(findModel(id), options);
  })().finally(() => queue.delete(id));
  queue.set(id, p);
  return p;
}

/** Roughly what a model takes in memory: its file, plus room for the chat. */
const takes = (m: { size: number }) => m.size * 1.1 + 0.6e9;
/** Memory that models can share. Without a real graphics card that is most of the main memory. */
async function room() {
  const hw = await hardware(), video = hw.gpus.filter((g) => g.vendor !== "intel" || g.total > 4e9).reduce((n, g) => n + g.total, 0);
  return video > 2e9 ? video * 0.95 : hw.ram * 0.7;
}
const size = (id: string) => { try { return takes(findModel(id)); } catch { return 0; } };
export const isLoaded = (id: string) => loaded.get(id)?.status === "ready";
/** Whether these models can stay loaded side by side, or have to take turns in memory. */
export async function together(ids: string[]) {
  const need = ids.reduce((n, id) => n + takes(findModel(id)), 0), have = await room(), most = Math.max(1, settings().maxLoadedModels);
  return { fits: ids.length < 2 || (need <= have && ids.length <= most), need, have, most };
}

async function start(m: LocalModel, options: LoadOptions): Promise<Loaded> {
  if (m.problem) throw new AppError(m.problem);
  if (m.format !== "gguf" && !m.mlx) throw new AppError("Chat needs a GGUF model or one that MLX can run. Convert this one on the Export page first.");
  const server = m.magnitude || m.mlx ? "" : engineFile("llama-server");
  const s = settings();
  while (loaded.size >= Math.max(1, s.maxLoadedModels)) {
    const idle = [...loaded.values()].filter((l) => !l.busy).sort((a, b) => a.lastUsed - b.lastUsed)[0];
    if (!idle) throw new AppError("Every loaded model is busy. Wait for one to finish, or raise the limit in Settings.");
    await unloadModel(idle.id);
  }
  // Squeezing in next to an idle model would push this one onto the processor, which is slower than swapping them.
  const have = await room();
  for (const l of [...loaded.values()].filter((l) => !l.busy && l.status === "ready").sort((a, b) => a.lastUsed - b.lastUsed)) {
    if ([...loaded.keys()].reduce((n, id) => n + size(id), takes(m)) <= have) break;
    if (!l.busy) await unloadModel(l.id);
  }
  if (m.magnitude) return startBest(m, m.magnitude);
  const port = await freePort();
  const key = randomBytes(24).toString("hex");
  const wanted = options.contextSize ?? s.contextSize;
  const context = wanted > 0 && m.info?.context ? Math.min(wanted, m.info.context) : wanted;
  if (m.mlx) {
    const limit = context > 0 ? context : m.info?.context || 32768;
    return run(m, mlxPython(), ["-u", workerFile("mlx_serve.py"), "--model", m.path, "--port", String(port), "--context", String(limit)], { cwd: dir("mlx"), env: { ...process.env, ...mlxEnv(), LOCAI_MLX_KEY: key } }, { port, key, context: limit, options });
  }
  const ngl = options.gpuLayers ?? s.gpuLayers;
  const args = ["-m", m.path, "--host", "127.0.0.1", "--port", String(port), "--no-ui", "--jinja", "--alias", m.name, "-fa", s.flashAttention];
  if (context > 0) args.push("-c", String(context));
  // Leaving layers unset lets llama.cpp fit the model to the memory that is free.
  if (ngl >= 0) args.push("-ngl", String(ngl));
  if (m.projector) args.push("--mmproj", m.projector);
  if (m.info?.embedding) args.push("--embeddings");
  if (s.cacheType !== "f16") args.push("-ctk", s.cacheType, "-ctv", s.cacheType);
  if (s.threads > 0) args.push("-t", String(s.threads));
  if (lacksFormat(m.info)) args.push("--chat-template-file", workerFile("gpt-oss.jinja"));
  args.push(...splitArgs(s.extraArgs));
  const folder = path.dirname(server);
  // The key goes through the environment so that it doesn't show in the process list.
  const env = { ...process.env, LLAMA_API_KEY: key, ...(isWin ? {} : { LD_LIBRARY_PATH: [folder, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") }) };
  return run(m, server, args, { cwd: folder, env }, { port, key, context, options });
}

/** Starts the program that holds a model, and waits until it answers. Both engines are asked the same questions. */
async function run(m: LocalModel, server: string, args: string[], where: { cwd: string; env: NodeJS.ProcessEnv }, { port, key, context, options }: Pick<Loaded, "port" | "key" | "context" | "options">): Promise<Loaded> {
  const child = track(spawn(server, args, { ...where, windowsHide: true, detached: !isWin, stdio: ["ignore", "pipe", "pipe"] }));
  const l: Loaded = { id: m.id, name: m.name, status: "loading", port, key, context, vision: !!m.projector, tools: m.info?.tools, thinking: m.info?.thinking, mlx: m.mlx, since: Date.now(), lastUsed: Date.now(), busy: 0, options, base: `http://127.0.0.1:${port}/v1`, child, log: [], ready: Promise.resolve() };
  const onData = (d: Buffer) => { l.log.push(...d.toString().split(/\r?\n/).filter(Boolean)); if (l.log.length > 400) l.log.splice(0, 200); };
  child.stdout!.on("data", onData);
  child.stderr!.on("data", onData);
  let dead: string | null = null;
  child.once("error", (e) => { dead = `The engine couldn't start. ${e.message}`; });
  child.once("exit", (code) => {
    dead ??= explain(l.log, code);
    if (loaded.get(m.id) === l) { loaded.delete(m.id); announce("engine"); }
  });
  loaded.set(m.id, l);
  announce("engine");
  l.ready = (async () => {
    // The first start of a model with MLX also makes its programs for the graphics card.
    const until = Date.now() + (m.mlx ? 30 : 10) * 60000;
    while (Date.now() < until) {
      if (dead) throw new AppError(dead);
      try {
        const r = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) {
          const props: any = await fetch(`http://127.0.0.1:${port}/props`, { headers: { authorization: `Bearer ${key}` } }).then((x) => x.json()).catch(() => null);
          l.context = props?.default_generation_settings?.n_ctx || l.context;
          l.tools = props?.chat_template_caps?.supports_tools ?? l.tools;
          l.status = "ready";
          announce("engine");
          return;
        }
      } catch { /* Not listening yet. */ }
      await sleep(150);
    }
    killTree(child);
    throw new AppError("The model took too long to load.");
  })();
  await l.ready;
  return l;
}

async function startBest(m: LocalModel, ref: string): Promise<Loaded> {
  const l: Loaded = { id: m.id, name: m.name, status: "loading", port: 0, key: "", context: 0, vision: !!m.projector, tools: m.info?.tools, thinking: m.info?.thinking, since: Date.now(), lastUsed: Date.now(), busy: 0, options: {}, base: "", magnitude: ref, log: [], ready: Promise.resolve() };
  loaded.set(m.id, l);
  announce("engine");
  l.ready = (async () => {
    try {
      l.context = await loadBest(ref, () => loaded.get(m.id) === l);
      l.base = magnitudeBase();
      l.status = "ready";
    } catch (e) { if (loaded.get(m.id) === l) loaded.delete(m.id); throw e; } finally { announce("engine"); }
  })();
  await l.ready;
  return l;
}
export const holdsBest = () => [...loaded.values()].some((l) => l.magnitude);
/** Magnitude has ended, and every model it held with it. */
export function dropBest() { for (const l of loaded.values()) if (l.magnitude) loaded.delete(l.id); announce("engine"); }

/** MLX is about to be replaced. */
export const dropMlx = async () => void (await Promise.all([...loaded.values()].filter((l) => l.mlx).map((l) => unloadModel(l.id))));

export async function unloadModel(id: string) {
  const l = loaded.get(id);
  if (!l) return;
  loaded.delete(id);
  const child = l.child;
  if (l.magnitude) await unloadBest(l.magnitude);
  else if (child) {
    const gone = new Promise((r) => (child.exitCode !== null ? r(0) : child.once("exit", r)));
    killTree(child);
    await Promise.race([gone, sleep(5000)]);
  }
  announce("engine");
}
export const unloadAll = async () => void (await Promise.all([...loaded.keys()].map(unloadModel)));

/** Marks the model busy so that it isn't unloaded halfway through an answer. */
export async function withModel<T>(id: string, options: LoadOptions, f: (l: Loaded) => Promise<T>): Promise<T> {
  const l = await loadModel(id, options);
  l.busy++;
  try { return await f(l); } finally { l.busy--; l.lastUsed = Date.now(); }
}
export const fingerprint = (s: string) => createHash("sha256").update(s).digest("hex");
