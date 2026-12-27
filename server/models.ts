// Finds models already on this computer, including ones other apps downloaded.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AppError, announce, db, home, kvGet, notFound, settings } from "./core.ts";
import { type GgufInfo, lacksFormat, quantFromName, readGguf } from "./gguf.ts";
import { mlxInfo } from "./mlx.ts";
import { chosenStore, inside, needStore, notMoving, partIn, storeDir } from "./store.ts";

export interface LocalModel {
  id: string; name: string; path: string; size: number; format: "gguf" | "safetensors"; source: string;
  quant?: string; projector?: string; info?: GgufInfo; owned: boolean; modified: number; adapter?: boolean; problem?: string;
  /** Magnitude's own name for a model that it runs. The others run in llama.cpp. */
  magnitude?: string;
  /** Weights that MLX can run as they are. */
  mlx?: boolean;
  /** Saved in MLX's own smaller form, which nothing else here can use. */
  onlyMlx?: boolean;
}
export const canChat = (m: LocalModel) => (m.format === "gguf" || !!m.mlx) && !m.info?.embedding;
/** A model that Magnitude downloaded, as it was when LocAI last asked. */
export interface MagnitudeModel { ref: string; name: string; size: number; context: number; max: number; arch: string; sees: boolean; tools: boolean; thinks: boolean; path: string }

export const modelsDir = () => storeDir("chat");
const idOf = (p: string) => createHash("sha1").update(p).digest("hex").slice(0, 16);

function cachedInfo(file: string, st: fs.Stats): GgufInfo {
  const info = storedInfo(file, st);
  return lacksFormat(info) ? { ...info, tools: true, thinking: true } : info;
}
function storedInfo(file: string, st: fs.Stats): GgufInfo {
  const stamp = `${st.size}:${st.mtimeMs}:3`;
  const row = db.prepare("SELECT stamp, info FROM gguf_cache WHERE path=?").get(file) as any;
  if (row?.stamp === stamp) return JSON.parse(row.info);
  const info = readGguf(file);
  db.prepare("INSERT OR REPLACE INTO gguf_cache VALUES(?,?,?)").run(file, stamp, JSON.stringify(info));
  return info;
}

function* walk(root: string, depth = 7): Generator<string> {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(root, e.name);
    let isDir = e.isDirectory();
    if (e.isSymbolicLink()) { try { isDir = fs.statSync(full).isDirectory(); } catch { continue; } if (isDir) continue; }
    if (isDir) { if (depth > 0 && !e.name.startsWith(".") && e.name !== "node_modules") yield* walk(full, depth - 1); }
    else yield full;
  }
}

function label(root: string, file: string, source: string) {
  const hf = file.split(path.sep).find((p) => p.startsWith("models--"));
  if (hf) return hf.slice(8).replace("--", "/");
  const rel = path.relative(root, path.dirname(file)).split(path.sep).filter(Boolean);
  return rel.length ? rel.slice(0, 2).join("/") : source === "Your folder" ? path.basename(root) : path.basename(file).replace(/\.gguf$/i, "");
}

/** What MLX can do with a folder of weights. Without MLX only its own kind of model is told apart. */
function forMlx(folder: string, config: any, files: string[], onlyMlx: boolean): Partial<LocalModel> {
  const app = mlxInfo(), has = (f: RegExp) => files.some((x) => path.dirname(x) === folder && f.test(path.basename(x)));
  const whole = has(/^model.*\.safetensors$/) && has(/^(tokenizer(_config)?\.json|tokenizer\.model)$/);
  // Other ways of making weights smaller, such as GPTQ, are named in quantization_config.
  const plain = onlyMlx || !config.quantization_config, mlx = !!app && whole && plain && app.types.includes(config.model_type) && !config.model_file;
  return { onlyMlx, mlx, ...(mlx && config.vision_config && app!.sees.includes(config.model_type) ? { projector: folder } : {}),
    ...(onlyMlx && !mlx ? { problem: !app ? "This model needs MLX, which runs on NVIDIA cards and on Macs with an Apple chip. If this computer has one, set MLX up on the MLX tab." : whole ? "MLX doesn't know this type of model yet." : "Some files of this model are missing." } : {}) };
}
function readTemplate(folder: string) {
  const read = (f: string) => { try { return fs.readFileSync(path.join(folder, f), "utf8"); } catch { return ""; } };
  let t = read("chat_template.jinja") || read("chat_template.json");
  if (!t) try { t = JSON.stringify(JSON.parse(read("tokenizer_config.json")).chat_template || ""); } catch { /* No template. */ }
  return { template: t.length > 2, tools: /tool_call|tools/.test(t), thinking: /enable_thinking|<think>|thinking/.test(t) };
}

const siblings = (file: string) => { try { return fs.readdirSync(path.dirname(file)).filter((f) => /^mmproj.*\.gguf$/i.test(f)).map((f) => path.join(path.dirname(file), f)); } catch { return []; } };

function scanFolder(root: string, source: string, owned: boolean, out: Map<string, LocalModel>, only?: string) {
  // For a single file, the image readers beside it still count.
  const files = only ? [only, ...siblings(only)] : [...walk(root)];
  const projectors: string[] = [];
  const found: LocalModel[] = [], store = chosenStore();
  // Chats and agents remember models by these, so LocAI's own keep theirs when they move to another folder.
  const idFor = (p: string) => idOf(owned ? path.join(partIn("", "chat"), path.relative(root, p)) : p);
  for (const file of files) {
    // A folder of the person's can contain the one LocAI saves in, and those models are listed already.
    if (!owned && store && inside(file, store)) continue;
    const base = path.basename(file);
    if (/\.gguf$/i.test(base)) {
      const part = base.match(/-(\d{5})-of-(\d{5})\.gguf$/i);
      if (part && part[1] !== "00001") continue;
      let real: string, st: fs.Stats;
      try { real = fs.realpathSync(file); st = fs.statSync(real); } catch { continue; }
      let size = st.size;
      let problem: string | undefined;
      if (part) {
        for (let i = 2; i <= Number(part[2]); i++) {
          try { size += fs.statSync(file.replace("-00001-of-", `-${String(i).padStart(5, "0")}-of-`)).size; } catch { problem = "Some parts of this model are missing."; }
        }
      }
      let info: GgufInfo | undefined;
      try { info = cachedInfo(real, st); } catch (e) { problem = `This file can't be read. ${(e as Error).message}`; }
      if (info?.projector || /^mmproj/i.test(base)) { projectors.push(file); continue; }
      if (info?.helper) problem = info.helper === "adapter" ? "This file is an adapter. It only changes another model and can't chat by itself." : "This file only speeds up another model. It can't chat by itself.";
      const quant = quantFromName(base) || info?.quant;
      const folder = only ? base.replace(/(-00001-of-\d{5})?\.gguf$/i, "").replace(new RegExp(`[-._]?${quant || "$^"}$`, "i"), "") : label(root, file, source);
      found.push({ id: idFor(file), name: `${folder}${quant ? ` ${quant}` : ""}`, path: file, size, format: "gguf", source, quant, info, owned, modified: st.mtimeMs, problem });
    } else if (base === "config.json" || base === "adapter_config.json") {
      const folder = path.dirname(file);
      const weights = files.filter((f) => path.dirname(f) === folder && /\.(safetensors|bin)$/.test(f));
      if (!weights.length) continue;
      const adapter = base === "adapter_config.json";
      if (!adapter && fs.existsSync(path.join(folder, "adapter_config.json"))) continue;
      let config: any = {};
      try { config = JSON.parse(fs.readFileSync(file, "utf8")); } catch { continue; }
      const size = weights.reduce((s, f) => { try { return s + fs.statSync(f).size; } catch { return s; } }, 0);
      const text = config.text_config || config, onlyMlx = !adapter && !!config.quantization && !config.quantization.quant_method;
      const kind = adapter ? null : forMlx(folder, config, files, onlyMlx);
      found.push({
        id: idFor(folder), name: label(root, file, source), path: folder, size, format: "safetensors", source, owned, adapter, modified: fs.statSync(file).mtimeMs, ...kind,
        info: adapter ? undefined : { arch: config.model_type || "unknown", context: text.max_position_embeddings, layers: text.num_hidden_layers, projector: false, embedding: false, ...(kind?.mlx ? readTemplate(folder) : { template: true, tools: false, thinking: false }) },
      });
    }
  }
  for (const m of found) {
    if (m.format === "gguf") m.projector = projectors.find((p) => path.dirname(p) === path.dirname(m.path));
    if (!out.has(m.id)) out.set(m.id, m);
  }
}

export const magnitudeId = (ref: string) => idOf(`magnitude:${ref}`);
function listMagnitude(out: Map<string, LocalModel>) {
  for (const m of kvGet<MagnitudeModel[]>("magnitudeModels", [])) {
    const id = magnitudeId(m.ref);
    out.set(id, { id, name: m.name, path: m.path, size: m.size, format: "gguf", source: "Magnitude", projector: m.sees ? m.path : undefined, owned: true, modified: 0, magnitude: m.ref,
      info: { arch: m.arch, context: m.max, layers: 0, template: true, tools: m.tools, thinking: m.thinks, projector: false, embedding: false } });
  }
}

/** Ollama keeps weights as unnamed blobs, so names come from its manifests. */
function scanOllama(out: Map<string, LocalModel>) {
  const root = process.env.OLLAMA_MODELS || path.join(home, ".ollama", "models");
  for (const file of walk(path.join(root, "manifests"))) {
    try {
      const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
      const blob = (kind: string) => {
        const l = manifest.layers?.find((x: any) => x.mediaType === `application/vnd.ollama.image.${kind}`);
        return l && path.join(root, "blobs", l.digest.replace(":", "-"));
      };
      const weights = blob("model");
      if (!weights) continue;
      const st = fs.statSync(weights);
      const info = cachedInfo(weights, st);
      const parts = file.split(path.sep);
      const id = idOf(`ollama:${file}`);
      out.set(id, { id, name: `${parts.at(-2)}:${parts.at(-1)}`, path: weights, size: st.size, format: "gguf", source: "Ollama", quant: info.quant, projector: blob("projector"), info, owned: false, modified: st.mtimeMs });
    } catch { /* A manifest without weights, such as a cloud model. */ }
  }
}

let cache: { at: number; list: LocalModel[] } | null = null;
export function forgetModels() { cache = null; announce("models"); }

export function localModels(fresh = false): LocalModel[] {
  if (!fresh && cache && Date.now() - cache.at < 30000) return cache.list;
  const s = settings();
  const out = new Map<string, LocalModel>();
  scanFolder(modelsDir(), "LocAI", true, out);
  listMagnitude(out);
  for (const f of s.modelFolders) scanFolder(f, "Your folder", false, out);
  for (const f of s.modelFiles) if (fs.existsSync(f)) scanFolder(path.dirname(f), "Your file", false, out, f);
  if (s.searchOtherApps) {
    const hf = process.env.HF_HUB_CACHE || path.join(process.env.HF_HOME || path.join(home, ".cache", "huggingface"), "hub");
    scanFolder(hf, "Hugging Face cache", false, out);
    scanFolder(path.join(home, ".lmstudio", "models"), "LM Studio", false, out);
    scanOllama(out);
  }
  const list = [...out.values()].sort((a, b) => b.modified - a.modified);
  cache = { at: Date.now(), list };
  return list;
}

export function findModel(id: string) {
  const m = localModels().find((x) => x.id === id) || localModels(true).find((x) => x.id === id);
  if (!m) { needStore(); throw notFound("That model"); }
  return m;
}

export function deleteModel(id: string) {
  notMoving();
  const m = findModel(id);
  if (!m.owned) throw new AppError(`${m.source} manages this model. Delete it there.`);
  if (m.format === "safetensors") fs.rmSync(m.path, { recursive: true });
  else {
    const base = path.basename(m.path), folder = path.dirname(m.path);
    const stem = base.replace(/-00001-of-(\d{5})\.gguf$/i, "");
    for (const f of fs.readdirSync(folder)) if (f === base || (stem !== base && f.startsWith(`${stem}-`) && /-of-\d{5}\.gguf$/i.test(f))) fs.rmSync(path.join(folder, f));
    // Drop the folder once only its image reader or nothing is left.
    if (folder !== modelsDir() && fs.readdirSync(folder).every((f) => /^mmproj/i.test(f))) fs.rmSync(folder, { recursive: true });
  }
  forgetModels();
}
