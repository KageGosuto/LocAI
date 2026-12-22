// Ways to get a model besides Hugging Face: GitHub, the Ollama library, a direct link, or a file already here.
import fs from "node:fs";
import path from "node:path";
import { AppError, saveSettings, settings } from "./core.ts";
import { startDownload, type DownloadFile } from "./downloads.ts";
import { quantFromName, readGguf } from "./gguf.ts";
import { fit, hardware } from "./hardware.ts";
import { forgetModels, localModels, modelsDir } from "./models.ts";

const GITHUB = process.env.LOCAI_GITHUB || "https://api.github.com";
const GITHUB_RAW = process.env.LOCAI_GITHUB_RAW || "https://raw.githubusercontent.com";
const GITHUB_LFS = process.env.LOCAI_GITHUB_LFS || "https://media.githubusercontent.com/media";
const OLLAMA = process.env.LOCAI_OLLAMA || "https://registry.ollama.ai";

const clean = (s: string) => s.replace(/[^\w.-]+/g, "-").replace(/^\.+/, "");
const ask = async (url: string, init: RequestInit, who: string) => {
  try { return await fetch(url, { ...init, signal: AbortSignal.timeout(20000) }); } catch { throw new AppError(`${who} can't be reached. Check your internet connection.`, 502); }
};

// GitHub
export async function github<T = any>(route: string): Promise<T> {
  const res = await ask(GITHUB + route, { headers: { accept: "application/vnd.github+json", "user-agent": "LocAI" } }, "GitHub");
  if (res.status === 403 && res.headers.get("x-ratelimit-remaining") !== "0" && !res.headers.has("retry-after")) throw new AppError("GitHub, or a filter on your network, refused this lookup.", 403);
  if (res.status === 403 || res.status === 429) throw new AppError("GitHub allows a limited number of lookups each hour, and they are used up. Try again later.", 429);
  if (res.status === 404 || res.status === 422) throw new AppError("GitHub has no public repository with that name.", 404);
  if (!res.ok) throw new AppError(`GitHub answered with error ${res.status}. Try again shortly.`, 502);
  return res.json() as T;
}
export async function githubRaw(repo: string, branch: string, file: string) {
  const res = await ask(`${GITHUB_RAW}/${repo}/${encodeURIComponent(branch)}/${file.split("/").map(encodeURIComponent).join("/")}`, {}, "GitHub");
  if (!res.ok) throw new AppError(`GitHub answered with error ${res.status} for ${file}.`, 502);
  return Buffer.from(await res.arrayBuffer());
}
export function repoFrom(input: string) {
  const m = input.trim().match(/^(?:https?:\/\/)?(?:www\.)?(?:github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/);
  if (!m || m[1].includes("..") || /^\.+$/.test(m[2])) throw new AppError("Repository names look like owner/name.");
  return `${m[1]}/${m[2]}`;
}
export async function searchGithub(q: string) {
  if (/^https?:|^[\w.-]+\/[\w.-]+$/.test(q.trim())) { const r = await github(`/repos/${repoFrom(q)}`); return [card(r)]; }
  const p = new URLSearchParams({ q: `${q.trim()} gguf in:name,description,topics,readme`.trim(), sort: "stars", per_page: "30" });
  return (await github<{ items: any[] }>(`/search/repositories?${p}`)).items.map(card);
}
const card = (r: any) => ({ id: r.full_name, about: r.description || "", stars: r.stargazers_count || 0, updated: r.pushed_at, license: r.license?.spdx_id && r.license.spdx_id !== "NOASSERTION" ? r.license.spdx_id : undefined });

interface Found { file: DownloadFile; from: string }
/** Model files can sit in a release, in the repository itself, or in Git LFS, which leaves only a pointer in the repository. */
export async function githubFiles(input: string) {
  const repo = repoFrom(input);
  const [info, releases, hw] = await Promise.all([github(`/repos/${repo}`), github<any[]>(`/repos/${repo}/releases?per_page=30`).catch((e) => { if (e.status === 404) return []; throw e; }), hardware()]);
  const found: Found[] = releases.flatMap((r) => (r.assets || []).filter((a: any) => /\.gguf$/i.test(a.name)).map((a: any) => ({ from: `Release ${r.tag_name}`, file: { url: a.browser_download_url, name: clean(a.name), size: a.size, sha256: a.digest?.match(/^sha256:([0-9a-f]{64})$/)?.[1] } })));
  const branch = info.default_branch;
  const tree = await github(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`).catch((e) => { if ([404, 409].includes(e.status)) return { tree: [] }; throw e; });
  const blobs = tree.tree.filter((f: any) => f.type === "blob" && /\.gguf$/i.test(f.path)).slice(0, 80);
  found.push(...(await Promise.all(blobs.map(async (f: any): Promise<Found | null> => {
    const where = `${repo}/${[branch, ...f.path.split("/")].map(encodeURIComponent).join("/")}`;
    const file: DownloadFile = { url: `${GITHUB_RAW}/${where}`, name: clean(path.posix.basename(f.path)), size: f.size };
    if (f.size < 1024) {
      const text = await ask(file.url, {}, "GitHub").then((r) => (r.ok ? r.text() : "")).catch(() => "");
      const oid = text.match(/^oid sha256:([0-9a-f]{64})$/m)?.[1], size = Number(text.match(/^size (\d+)$/m)?.[1]);
      if (!oid || !size) return null;
      Object.assign(file, { url: `${GITHUB_LFS}/${where}`, size, sha256: oid });
    }
    return { from: "Repository files", file };
  }))).filter((x) => x !== null));
  const groups = new Map<string, Found[]>();
  for (const f of found) {
    if (/mmproj|imatrix/i.test(f.file.name)) continue;
    const key = `${f.from}/${f.file.name.replace(/-\d{5}-of-\d{5}\.gguf$/i, ".gguf")}`;
    groups.set(key, [...(groups.get(key) || []), f]);
  }
  const versions = [...groups].map(([key, parts]) => {
    const size = parts.reduce((s, f) => s + f.file.size, 0), name = key.slice(parts[0].from.length + 1);
    return { key, name, quant: quantFromName(name), from: parts[0].from, size, parts: parts.length, fit: fit(size, hw) };
  });
  return { repo, versions, groups, projectors: found.filter((f) => /mmproj/i.test(f.file.name)) };
}
export async function downloadGithub(input: string, key: string) {
  const v = await githubFiles(input), parts = v.groups.get(key);
  if (!parts) throw new AppError("That file is no longer in the repository.", 404);
  const reader = v.projectors.find((p) => p.from === parts[0].from);
  const name = parts[0].file.name.replace(/(-\d{5}-of-\d{5})?\.gguf$/i, "");
  return startDownload(name, path.join(modelsDir(), clean(v.repo.split("/")[0]), name), [...parts, ...(reader ? [reader] : [])].map((f) => f.file));
}

// Ollama library
export function ollamaName(input: string) {
  const s = input.trim().replace(/^ollama\s+(run|pull)\s+/i, "").replace(/^(https?:\/\/)?(www\.)?(registry\.)?ollama\.(com|ai)\//i, "").replace(/^library\//, "");
  const m = s.match(/^(?:([\w.-]+)\/)?([\w.-]+)(?::([\w.-]+))?$/);
  if (!m || [m[1], m[2]].some((x) => x && /^\.+$/.test(x))) throw new AppError("Ollama names look like qwen3:4b or someone/model:tag.");
  return { space: m[1] || "library", model: m[2], tag: m[3] || "latest" };
}
export async function downloadOllama(input: string) {
  const n = ollamaName(input), base = `${OLLAMA}/v2/${n.space}/${n.model}`;
  const res = await ask(`${base}/manifests/${n.tag}`, { headers: { accept: "application/vnd.docker.distribution.manifest.v2+json" } }, "The Ollama library");
  if (res.status === 404) throw new AppError(`The Ollama library has no model called ${n.model}:${n.tag}. Check the name and the part after the colon.`, 404);
  if (!res.ok) throw new AppError(`The Ollama library answered with error ${res.status}. Try again shortly.`, 502);
  const layers: any[] = ((await res.json()) as any).layers || [];
  const pick = (kind: string) => layers.filter((l) => l.mediaType === `application/vnd.ollama.image.${kind}`);
  const [weights] = pick("model"), [reader] = pick("projector");
  if (!weights) throw new AppError(pick("tensor").length ? "This model is in a format LocAI's engine can't open. Look for a GGUF version on Hugging Face." : "This one runs in Ollama's cloud, so there is nothing to download.");
  const name = clean(`${n.space === "library" ? "" : `${n.space}-`}${n.model}-${n.tag}`);
  const file = (l: any, f: string): DownloadFile => { if (!/^sha256:[0-9a-f]{64}$/.test(l.digest)) throw new AppError("The Ollama library sent an unexpected answer."); return { url: `${base}/blobs/${l.digest}`, name: f, size: l.size, sha256: l.digest.slice(7) }; };
  return startDownload(`${n.model}:${n.tag}`, path.join(modelsDir(), "ollama", name), [file(weights, `${name}.gguf`), ...(reader ? [file(reader, `mmproj-${name}.gguf`)] : [])]);
}

// Direct links
/** Page addresses are turned into file addresses, because people copy what the browser shows. */
export function fileAddress(input: string) {
  let u: URL;
  try { u = new URL(input.trim()); } catch { throw new AppError("Paste a full address that starts with https://."); }
  if (u.protocol !== "https:" && !/^(localhost|127\.|10\.|192\.168\.)/.test(u.hostname)) throw new AppError("Use an address that starts with https://, so that nobody can swap the file on the way.");
  if (/^(www\.)?(huggingface\.co|hf\.co)$/.test(u.hostname)) u.pathname = u.pathname.replace(/^(\/[^/]+\/[^/]+)\/blob\//, "$1/resolve/");
  if (/^(www\.)?github\.com$/.test(u.hostname)) u.pathname = u.pathname.replace(/^(\/[^/]+\/[^/]+)\/blob\//, "$1/raw/");
  return u;
}
export async function openLink(input: string) {
  const text = String(input || "").trim();
  if (/^ollama\s|^(https?:\/\/)?(www\.)?ollama\.com\//i.test(text)) return { download: await downloadOllama(text) };
  const u = fileAddress(text);
  if (!/\.gguf$/i.test(u.pathname)) {
    const two = u.pathname.split("/").filter(Boolean).slice(0, 2).join("/");
    if (/^(www\.)?(huggingface\.co|hf\.co)$/.test(u.hostname) && two.includes("/")) return { site: "huggingface", repo: two };
    if (/^(www\.)?github\.com$/.test(u.hostname) && two.includes("/")) return { site: "github", repo: two };
  }
  const name = clean(decodeURIComponent(path.posix.basename(u.pathname)));
  if (!/\.gguf$/i.test(name)) throw new AppError("The address should end in .gguf, or lead to a Hugging Face, GitHub or Ollama page.");
  const split = name.match(/-(\d{5})-of-(\d{5})\.gguf$/i);
  if (split && Number(split[2]) > 200) throw new AppError("That model has too many parts.");
  const names = split ? Array.from({ length: Number(split[2]) }, (_, i) => name.replace(/-\d{5}-of-/i, `-${String(i + 1).padStart(5, "0")}-of-`)) : [name];
  const files = await Promise.all(names.map(async (n): Promise<DownloadFile> => {
    const at = new URL(u); at.pathname = u.pathname.replace(/-\d{5}-of-(\d{5}\.gguf)$/i, `-${n.match(/-(\d{5})-of-/i)?.[1]}-of-$1`);
    const res = await ask(at.href, { method: "HEAD" }, u.host);
    if (!res.ok && ![403, 405, 501].includes(res.status)) throw new AppError(res.status === 404 ? "There is no file at that address." : `${u.host} answered with error ${res.status}.`);
    return { url: at.href, name: n, size: res.ok ? Number(res.headers.get("content-length")) || 0 : 0 };
  }));
  const stem = name.replace(/(-\d{5}-of-\d{5})?\.gguf$/i, "");
  return { download: startDownload(stem, path.join(modelsDir(), "links", stem), files) };
}

// A file already on this computer. It stays where it is.
export function addModelFile(input: string) {
  let file = String(input || "").trim().replace(/^"(.*)"$/, "$1");
  if (!path.isAbsolute(file) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new AppError("Give the full path of a file on this computer.");
  if (!/\.gguf$/i.test(file)) throw new AppError("Chat models are GGUF files, which end in .gguf.");
  file = file.replace(/-\d{5}-of-(\d{5}\.gguf)$/i, "-00001-of-$1");
  try { if (readGguf(file).projector) throw new Error("It only reads images for another model."); } catch (e) { throw new AppError(`This file isn't a chat model. ${(e as Error).message}`); }
  if (!localModels(true).some((m) => m.path === file)) saveSettings({ modelFiles: [...settings().modelFiles, file] });
  forgetModels();
  return { name: localModels(true).find((m) => m.path === file)?.name };
}
