// Searches Hugging Face for models and datasets.
import path from "node:path";
import { AppError, secretGet, settings } from "./core.ts";
import { startDownload, type DownloadFile } from "./downloads.ts";
import { isHelper, quantFromName } from "./gguf.ts";
import { fit, hardware, type Hardware } from "./hardware.ts";
import { mlxInfo } from "./mlx.ts";
import { modelsDir } from "./models.ts";

export async function hf<T = any>(route: string, token = secretGet("hf")): Promise<T> {
  let res: Response;
  try {
    res = await fetch(settings().hfEndpoint + route, { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(20000) });
  } catch {
    throw new AppError("Hugging Face can't be reached. Check your internet connection.", 502);
  }
  if (res.status === 401 || res.status === 403) throw new AppError("Hugging Face needs you to accept this repository's terms, then add an access token in Settings.", 403);
  if (res.status === 404) throw new AppError("Hugging Face has no repository with that name.", 404);
  if (!res.ok) throw new AppError(`Hugging Face answered with error ${res.status}. Try again shortly.`, 502);
  return res.json() as T;
}

const repoOk = (r: string) => { if (!/^[\w.-]+\/[\w.-]+$/.test(r) || r.includes("..")) throw new AppError("Repository names look like owner/name."); return r; };

export async function searchModels(q: string, kind: "gguf" | "train" | "mlx", sort: string) {
  const p = new URLSearchParams({ limit: "40", sort: ["downloads", "likes", "lastModified", "trendingScore"].includes(sort) ? sort : "trendingScore", direction: "-1" });
  if (q.trim()) p.set("search", q.trim());
  p.append("filter", kind === "train" ? "safetensors" : kind);
  if (kind !== "gguf") p.set("pipeline_tag", "text-generation");
  for (const f of ["downloads", "likes", "lastModified", "pipeline_tag", "gated", "tags"]) p.append("expand[]", f);
  const list = await hf<any[]>(`/api/models?${p}`);
  // The tag covers MLX models of every kind. LocAI chats with them, so only those that write text count.
  return list.filter((m) => kind !== "mlx" || !m.pipeline_tag || ["text-generation", "image-text-to-text", "any-to-any"].includes(m.pipeline_tag)).filter((m) => kind !== "train" || (!m.tags?.includes("gguf") && !m.tags?.includes("mlx"))).map((m) => ({
    id: m.id, downloads: m.downloads || 0, likes: m.likes || 0, updated: m.lastModified, task: m.pipeline_tag, gated: !!m.gated,
    vision: kind !== "mlx" && (m.pipeline_tag === "image-text-to-text" || !!m.tags?.includes("image-text-to-text")), license: m.tags?.find((t: string) => t.startsWith("license:"))?.slice(8),
  }));
}

interface TreeEntry { type: string; path: string; size: number; lfs?: { oid: string; size: number } }
export const tree = async (repo: string) => (await hf<TreeEntry[]>(`/api/models/${repoOk(repo)}/tree/main?recursive=true`)).filter((f) => f.type === "file");
export const asFile = (repo: string, f: TreeEntry): DownloadFile => ({
  url: `${settings().hfEndpoint}/${repo}/resolve/main/${f.path.split("/").map(encodeURIComponent).join("/")}`, name: path.basename(f.path), size: f.lfs?.size ?? f.size, sha256: f.lfs?.oid,
});

/** Groups split files and picks the best image reader for each version of a model. */
export async function modelVersions(repo: string) {
  const [files, hw] = await Promise.all([tree(repo), hardware()]);
  const ggufs = files.filter((f) => /\.gguf$/i.test(f.path));
  const projector = ggufs.filter((f) => /mmproj/i.test(path.basename(f.path))).sort((a, b) => Number(/f16/i.test(b.path)) - Number(/f16/i.test(a.path)) || a.size - b.size)[0];
  const groups = new Map<string, TreeEntry[]>();
  for (const f of ggufs) {
    // Files that only go with another model can't chat by themselves.
    if (isHelper(f.path)) continue;
    const key = f.path.replace(/-\d{5}-of-\d{5}\.gguf$/i, ".gguf");
    groups.set(key, [...(groups.get(key) || []), f]);
  }
  const versions = [...groups].map(([key, parts]) => {
    const size = parts.reduce((s, f) => s + (f.lfs?.size ?? f.size), 0);
    return { key, quant: quantFromName(path.basename(key)) || path.basename(key), size, parts: parts.length, fit: fit(size, hw) };
  }).sort((a, b) => a.size - b.size);
  const order = ["gpu", "split", "cpu"];
  const usable = versions.filter((v) => v.fit !== "too-big");
  // The usual sweet spot is a 4-bit medium version; otherwise take the largest that fits best.
  const best = usable.find((v) => /Q4_K_M|Q4_K_XL/.test(v.quant) && v.fit === "gpu") || usable.sort((a, b) => order.indexOf(a.fit) - order.indexOf(b.fit) || b.size - a.size)[0];
  versions.sort((a, b) => a.size - b.size);
  return { repo, versions, recommended: best?.key, projector: projector && { key: projector.path, size: projector.size }, groups, weights: files.filter((f) => /\.safetensors$/.test(f.path)).reduce((s, f) => s + f.size, 0) };
}

export async function downloadModel(repo: string, key: string) {
  const v = await modelVersions(repo);
  const parts = v.groups.get(key);
  if (!parts) throw new AppError("That version is no longer in the repository.", 404);
  const files = parts.map((f) => asFile(repo, f));
  if (v.projector) files.push(asFile(repo, (await tree(repo)).find((f) => f.path === v.projector!.key)!));
  return startDownload(`${repo} ${quantFromName(path.basename(key)) || ""}`.trim(), path.join(modelsDir(), ...repo.split("/")), files);
}

/** Downloads the original weights, which is what training needs. */
export async function downloadWeights(repo: string) {
  const files = (await tree(repo)).filter((f) => !f.path.includes("/") && /\.(safetensors|json|model|txt|jinja|py)$/.test(f.path));
  if (!files.some((f) => /\.safetensors$/.test(f.path))) throw new AppError("This repository has no safetensors weights, so it can't be trained.");
  // Repository code is left behind: LocAI never runs it.
  return startDownload(repo, path.join(modelsDir(), ...repo.split("/")), files.filter((f) => !f.path.endsWith(".py")).map((f) => asFile(repo, f)));
}

/** On a PC, MLX keeps the whole model on NVIDIA cards. A Mac has unified memory. */
export function mlxFit(size: number, hw: Hardware, metal: boolean) {
  if (metal) return fit(size, hw);
  return fit(size, { ...hw, gpus: hw.gpus.filter((g) => g.vendor === "nvidia") }) === "gpu" ? "gpu" : "too-big";
}

/** An MLX repository holds one version, so there is nothing to choose. This says what it needs before the download. */
export async function mlxVersion(repo: string) {
  const [files, hw, config] = await Promise.all([tree(repo), hardware(), hf(`/${repoOk(repo)}/resolve/main/config.json`).catch((e) => { if (e.status === 404) return null; throw e; })]);
  const size = files.filter((f) => !f.path.includes("/") && /\.safetensors$/.test(f.path)).reduce((s, f) => s + (f.lfs?.size ?? f.size), 0), app = mlxInfo(), type = config?.model_type || "";
  const bits = config?.quantization?.bits;
  const room = mlxFit(size, hw, app?.variant === "metal");
  const why = !size || !config ? "This repository has no model that MLX can run." : app && !app.types.includes(type) ? `MLX doesn't know this type of model yet${type ? ` (${type})` : ""}.` : "";
  return { repo, size, quant: bits ? `${bits}-bit` : "Full size", fit: room, why };
}
