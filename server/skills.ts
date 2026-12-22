// Skills are short instructions for one kind of job. A model reads one when the job comes up, or the person picks it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import YAML from "yaml";
import { AppError, announce, dataDir, kvGet, kvSet } from "./core.ts";
import { github, repoFrom, githubRaw } from "./sources.ts";
import type { ToolSpec } from "./tools.ts";

export interface Skill { id: string; title: string; about: string; group: string; icon: string; words: string[]; own: boolean; edited: boolean; on: boolean; text: string; files: string[]; folder: string }
const shipped = () => path.join(path.dirname(fileURLToPath(import.meta.url)), "skills"), mine = () => path.join(dataDir, "skills");
const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

/** Splits a SKILL.md into its header and its instructions. */
export function parseSkill(raw: string, fallback = "") {
  const m = raw.replace(/^\uFEFF/, "").match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  let head: any = {};
  // Headers written by hand often have a colon in the description, which YAML refuses.
  if (m) try { head = YAML.parse(m[1]) || {}; } catch { head = Object.fromEntries([...m[1].matchAll(/^(\w[\w-]*):\s*(.+)$/gm)].map((x) => [x[1], x[2].replace(/^["']|["']$/g, "")])); }
  const text = (m ? m[2] : raw).trim(), more = head.metadata || {}, name = String(head.name || fallback || text.match(/^#\s+(.+)/)?.[1] || "").trim();
  return {
    name, text, about: String(head.description || "").trim(), title: String(more.title || (/[A-Z ]/.test(name) ? name : name.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()))),
    group: String(more.group || ""), icon: String(more.icon || ""), words: String(more.words || "").split(",").map((w) => w.trim().toLowerCase()).filter(Boolean),
  };
}
const inside = (folder: string) => {
  const out: string[] = [];
  const walk = (at: string, depth: number) => { for (const e of fs.readdirSync(path.join(folder, at), { withFileTypes: true })) { const p = path.posix.join(at, e.name); if (e.isDirectory()) { if (depth < 5) walk(p, depth + 1); } else if (e.isFile() && p !== "SKILL.md" && out.length < 200) out.push(p); } };
  walk("", 0);
  return out;
};
let cache: Skill[] | null = null;
export function skills(): Skill[] {
  if (cache) return cache;
  const off = new Set(kvGet<string[]>("skillsOff", [])), out = new Map<string, Skill>();
  for (const [base, own] of [[shipped(), false], [mine(), true]] as const) for (const id of fs.existsSync(base) ? fs.readdirSync(base) : []) {
    const folder = path.join(base, id), file = path.join(folder, "SKILL.md");
    if (!fs.existsSync(file)) continue;
    const { name, ...s } = parseSkill(fs.readFileSync(file, "utf8"), id);
    out.set(id, { ...s, id, own, edited: own && out.has(id), on: !off.has(id), group: s.group || (own ? "Yours" : "Other"), folder, files: own ? inside(folder) : [] });
  }
  return (cache = [...out.values()].sort((a, b) => a.title.localeCompare(b.title)));
}
const changed = () => { cache = null; announce("skills"); };
const find = (id: string) => { const s = skills().find((x) => x.id === id); if (!s) throw new AppError("That skill was removed."); return s; };
export const skillList = () => skills().map(({ folder, ...s }) => s);
export function setSkill(id: string, on: boolean) {
  find(id);
  kvSet("skillsOff", [...kvGet<string[]>("skillsOff", []).filter((x) => x !== id), ...(on ? [] : [id])]);
  changed();
}

/** Writes a skill of the person's own. Changing a built-in one makes their own copy, which takes its place. */
export function saveSkill(b: { id?: string; title: string; about: string; text: string }) {
  const title = String(b.title || "").trim(), about = String(b.about || "").replace(/\s+/g, " ").trim(), text = String(b.text || "").trim();
  if (!title || !about || !text) throw new AppError("A skill needs a name, a line on what it does, and instructions.");
  const old = b.id ? find(b.id) : null, id = old?.id || slug(title) || `skill-${Date.now()}`;
  if (!old && skills().some((s) => s.id === id)) throw new AppError("There is already a skill with that name.");
  const folder = path.join(mine(), id), was = old ? parseSkill(fs.readFileSync(path.join(old.folder, "SKILL.md"), "utf8")) : null;
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "SKILL.md"), `---\n${YAML.stringify({ name: id, description: about, metadata: { title, ...(was?.group ? { group: was.group, icon: was.icon, words: was.words.join(", ") } : {}) } })}---\n\n${text}\n`);
  changed();
  return { id };
}
/** Removes one of the person's own skills. A changed built-in one goes back to how it was. */
export function deleteSkill(id: string) {
  const s = find(id);
  if (!s.own) throw new AppError("This skill comes with LocAI. Turn it off instead.");
  fs.rmSync(s.folder, { recursive: true, force: true });
  changed();
}

type Files = Map<string, Buffer>;
export const tidy = (name: string) => { const p = path.posix.normalize(name.replace(/\\/g, "/")); return p.startsWith("..") || p.startsWith("/") || /[:\0]/.test(p) ? "" : p; };
/** Puts away every skill found among these files. A skill is a folder with a SKILL.md in it. */
function keep(files: Files, fallback: string) {
  const heads = [...files.keys()].filter((f) => /(^|\/)SKILL\.md$/i.test(f)), added: string[] = [];
  if (!heads.length) throw new AppError("There is no skill here. A skill is a folder with a file called SKILL.md.");
  for (const head of heads.slice(0, 60)) {
    const base = head.replace(/SKILL\.md$/i, ""), s = parseSkill(files.get(head)!.toString("utf8"), base.split("/").filter(Boolean).pop() || fallback);
    if (!s.text) continue;
    let id = slug(s.name || s.title) || "skill";
    for (let n = 2; skills().some((x) => x.id === id && !x.own); n++) id = `${slug(s.name || s.title)}-${n}`;
    const folder = path.join(mine(), id);
    fs.rmSync(folder, { recursive: true, force: true });
    for (const [name, data] of files) {
// A skill inside another skill's folder keeps its own files.
      const owner = heads.map((h) => h.replace(/SKILL\.md$/i, "")).filter((h) => name.startsWith(h)).sort((x, y) => y.length - x.length)[0];
      if (owner !== base) continue;
      const to = path.join(folder, name === head ? "SKILL.md" : tidy(name.slice(base.length)) || "file");
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, data);
    }
    cache = null;
    added.push(s.title);
  }
  changed();
  return { added };
}
const most = 25e6;
export function importZip(data: Buffer, name: string) {
  let size = 0, n = 0;
  const files: Files = new Map();
  let all: Record<string, Uint8Array>;
  try { all = unzipSync(data, { filter: (f) => { if (/\/$|(^|\/)(__MACOSX|\.git|node_modules)\//.test(f.name)) return false; if ((size += f.originalSize) > most || ++n > 2000) throw new AppError("That file is too large for a skill."); return true; } }); } catch (e) { throw e instanceof AppError ? e : new AppError("This isn't a zip file that LocAI can open."); }
  for (const [k, v] of Object.entries(all)) { const p = tidy(k); if (p) files.set(p, Buffer.from(v)); }
  return keep(files, name.replace(/\.\w+$/, ""));
}
export function importFolder(folder: string) {
  const root = path.resolve(folder.trim().replace(/^"|"$/g, "")), files: Files = new Map();
  if (!folder.trim() || !fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new AppError("That folder doesn't exist.");
  let size = 0;
  const walk = (at: string, depth: number) => { for (const e of fs.readdirSync(path.join(root, at), { withFileTypes: true })) {
    const p = path.posix.join(at, e.name);
    if (e.isDirectory()) { if (depth < 6 && !/^(\.git|node_modules)$/.test(e.name)) walk(p, depth + 1); }
    else if (e.isFile()) { const st = fs.statSync(path.join(root, p)); if ((size += st.size) > most || files.size > 2000) throw new AppError("That folder is too large for a skill. Choose the folder that holds SKILL.md."); files.set(p, fs.readFileSync(path.join(root, p))); }
  } };
  walk("", 0);
  return keep(files, path.basename(root));
}
/** Skills in a GitHub repository. Without a choice it lists them, unless there is only one. */
export async function importGithub(source: string, choice?: string[]) {
  const repo = repoFrom(source), at = source.match(/\/(?:tree|blob)\/([^/]+)\/?(.*)$/), info = await github(`/repos/${repo}`), branch = at?.[1] || info.default_branch;
  const under = decodeURIComponent(at?.[2] || "").replace(/\/?SKILL\.md$/i, "").replace(/\/$/, ""), tree = (await github(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`)).tree.filter((f: any) => f.type === "blob" && (!under || f.path.startsWith(`${under}/`)));
  const heads: string[] = tree.map((f: any) => f.path).filter((p: string) => /(^|\/)SKILL\.md$/i.test(p));
  if (!heads.length) throw new AppError("There are no skills in this repository. A skill is a folder with a file called SKILL.md.");
  const picked = choice?.length ? heads.filter((h) => choice.includes(h)) : heads.length === 1 ? heads : [];
  if (!picked.length) return { choose: heads.slice(0, 200).map((h) => ({ path: h, name: h.split("/").slice(-2, -1)[0] || info.name })), license: info.license?.spdx_id };
  const files: Files = new Map();
  let size = 0;
  for (const h of picked.slice(0, 20)) for (const f of tree.filter((x: any) => x.path.startsWith(h.replace(/SKILL\.md$/i, ""))).slice(0, 150)) {
    if (files.has(f.path) || !tidy(f.path)) continue;
    if ((size += f.size || 0) > most) throw new AppError("That is too much for one go. Choose fewer skills.");
    files.set(f.path, await githubRaw(repo, branch, f.path));
  }
  return keep(files, info.name);
}

const common = new Set("about after also and any are ask been before both but can could does each every for from give has have help how into its just let like make more most need not one only other our out over please should some such tell text than that the their them then there these they this use used user using want was what when where which who will with work would write you your".split(" "));
/** The skills that fit what the person wrote. Small models do badly with a long list, so they are offered only a few. */
export function fitting(text: string, limit = 5): Skill[] {
  // Long messages are mostly pasted text. The request is at one of the ends.
  const t = ` ${(text.length > 900 ? `${text.slice(0, 450)} ${text.slice(-450)}` : text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  const rate = (s: Skill) => {
    const said = (w: string) => t.includes(` ${w} `) || (w.length > 4 && !w.includes(" ") && t.includes(` ${w}`));
    let n = s.words.filter(said).reduce((sum, w) => sum + (w.includes(" ") ? 4 : 2), 0) + (said(s.title.toLowerCase()) ? 3 : 0);
    if (!s.words.length) n += [...new Set(`${s.title} ${s.about}`.toLowerCase().split(/[^\p{L}\p{N}]+/u))].filter((w) => w.length > 3 && !common.has(w) && said(w)).length;
    return n;
  };
  return skills().filter((s) => s.on).map((s) => ({ s, n: rate(s) })).filter((x) => x.n > 1).sort((a, b) => b.n - a.n).slice(0, limit).map((x) => x.s);
}
export function skillTool(list: Skill[]): ToolSpec[] {
  if (!list.length) return [];
  const short = (s: string) => (s.length > 160 ? `${s.slice(0, 157)}...` : s);
  return [{
    name: "use_skill", label: "Use a skill", kind: "skill",
    description: `Read the instructions for a kind of job before you do it. Use it only if one of these clearly fits the request, and once per job:\n${list.map((s) => `- ${s.id}: ${short(s.about)}`).join("\n")}`,
    parameters: { type: "object", properties: { name: { type: "string", description: "The skill", enum: list.map((s) => s.id) }, ...(list.some((s) => s.files.length) ? { file: { type: "string", description: "One of the skill's other files, to read it. Leave out to read the instructions." } } : {}) }, required: ["name"] },
  }];
}
/** What a model gets when it opens a skill. path is told only to models that may run programs. */
export function openSkill(id: string, file: string | undefined, programs: boolean) {
  const s = skills().find((x) => x.on && (x.id === id || x.title.toLowerCase() === String(id).toLowerCase()));
  if (!s) throw new AppError("There is no skill with that name.");
  if (file?.trim() && !/^SKILL\.md$/i.test(file)) {
    const f = s.files.find((x) => x === tidy(file.trim()));
    if (!f) throw new AppError(`This skill has no file called ${file}. It has: ${s.files.join(", ") || "no other files"}.`);
    const data = fs.readFileSync(path.join(s.folder, f));
    if (data.subarray(0, 4000).includes(0)) throw new AppError("That file isn't text, so it can't be read.");
    const text = data.toString("utf8");
    return text.length > 30000 ? `${text.slice(0, 30000)}\n[Cut here.]` : text;
  }
  return `Follow these instructions for the user's request.\n\n${s.text}${s.files.length ? `\n\nOther files in this skill, which you can read with use_skill: ${s.files.join(", ")}.${programs ? ` They are in ${s.folder}.` : ""}` : ""}`;
}
/** The skills a person picked for a message. One that was removed since is left out. */
export const skillParts = (ids: string[] = []) => ids.slice(0, 4).flatMap((id) => skills().filter((s) => s.id === id).map((s) => ({ type: "skill" as const, name: s.id, title: s.title, text: s.text })));
