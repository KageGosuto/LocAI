// The file tools a model can use. Every path goes through allowedPath first.
import fs from "node:fs";
import path from "node:path";
import { allowedPath, mayOpen, policy } from "./access.ts";
import { AppError, dir, home } from "./core.ts";
import { editOffice, officeFile, readOffice } from "./office.ts";
import { extractText } from "./knowledge.ts";

const fsp = fs.promises;
const size = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1000 ? `${Math.round(n / 1000)} KB` : `${n} bytes`);
const stat = (p: string) => { const s = fs.statSync(p, { throwIfNoEntry: false }); if (!s) throw new AppError(`${p} doesn't exist.${nearby(p)}`); return s; };
/** Small models often get the folder wrong, so point to a file with the same name. */
function nearby(p: string) {
  const want = path.basename(p).toLowerCase();
  for (const root of policy().accessFolders) {
    const list = [""].concat(sub(root)).flatMap((d) => sub(path.join(root, d), false).map((f) => path.join(d, f)));
    const hit = list.find((f) => path.basename(f).toLowerCase() === want);
    if (hit) { const full = path.join(root, hit); return mayOpen(full) ? ` There is a file with that name here: ${full}` : ""; }
  }
  return "";
}
const sub = (d: string, folders = true) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => !folders || e.isDirectory()).slice(0, 200).map((e) => e.name); } catch { return []; } };

let trash: ((p: string) => Promise<void>) | undefined;
export const setTrash = (f?: (p: string) => Promise<void>) => { trash = f; };
async function relocate(from: string, to: string) {
  try { await fsp.rename(from, to); } catch (e) {
    if ((e as any).code !== "EXDEV") throw e;
    await fsp.cp(from, to, { recursive: true, errorOnExist: true, force: false });
    await fsp.rm(from, { recursive: true });
  }
}

export async function listFolder(input?: string) {
  const s = policy();
  if (!input?.trim() || input.trim() === ".") {
    if (s.access !== "full" || s.accessFolders.length) { allowedPath(s.accessFolders[0] ?? ""); if (s.accessFolders.length > 1) return `Folders the user chose:\n${s.accessFolders.join("\n")}`; input = s.accessFolders[0]; } else input = home;
  }
  const p = allowedPath(input);
  if (!stat(p).isDirectory()) throw new AppError(`${p} is a file. Use read_file to open it.`);
  const all = (await fsp.readdir(p, { withFileTypes: true })).sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
  const rows = await Promise.all(all.slice(0, 300).map(async (e) => {
    if (e.isDirectory()) return `${e.name}${path.sep}`;
    const st = await fsp.stat(path.join(p, e.name)).catch(() => null);
    return st ? `${e.name}  ${size(st.size)}  ${st.mtime.toISOString().slice(0, 10)}` : e.name;
  }));
  return `${p}\n${rows.join("\n") || "This folder is empty."}${all.length > 300 ? `\n[${all.length - 300} more not shown. Use find_files.]` : ""}`;
}

export async function readFile(input: string, from = 1, lines = 400) {
  const p = allowedPath(input), st = stat(p);
  if (st.isDirectory()) return listFolder(input);
  if (!st.isFile()) throw new AppError("That isn't a normal file.");
  if (st.size > 5e7) throw new AppError(`${p} is ${size(st.size)}, which is too large to read.`);
  const all = (await extractText(path.basename(p), await fsp.readFile(p), true)).split(/\r?\n/);
  const at = Math.max(1, Math.floor(Number(from)) || 1), n = Math.min(2000, Math.max(1, Math.floor(Number(lines)) || 400));
  const part = all.slice(at - 1, at - 1 + n);
  if (all.length === 1 && !all[0]) return "The file is empty.";
  if (!part.length) throw new AppError(`The file has only ${all.length} lines.`);
  return part.join("\n") + (at > 1 || at - 1 + n < all.length ? `\n[Lines ${at} to ${at - 1 + part.length} of ${all.length}]` : "");
}

const skip = new Set(["node_modules", ".git", "$recycle.bin", "system volume information", "__pycache__", ".venv"]);
/** Looks for exactly what was asked, then more loosely, because small models often describe a file instead of naming it. */
export async function findFiles(name: string | undefined, text: string | undefined, input: string | undefined, signal: AbortSignal) {
  const first = await scan(name, text, input, signal);
  if (first !== none) return first;
  const words = [...new Set(`${name ?? ""} ${text ?? ""}`.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3))].slice(0, 5), found: string[] = [];
  if (name?.trim() && text?.trim()) found.push(await scan(undefined, text, input, signal));
  for (const w of words) found.push(await scan(w, undefined, input, signal), await scan(undefined, w, input, signal));
  const lines = [...new Set(found.filter((f) => f !== none).flatMap((f) => f.split("\n").filter((l) => l && !l.startsWith("["))))].slice(0, 40);
  return lines.length ? `Nothing matches exactly. These are close:\n${lines.join("\n")}` : none;
}
const none = "Nothing matches.";
async function scan(name: string | undefined, text: string | undefined, input: string | undefined, signal: AbortSignal) {
  if (!name?.trim() && !text?.trim()) throw new AppError("Give part of a file name, some text to look for, or both.");
  const s = policy();
  const start = input?.trim() ? [allowedPath(input)] : s.accessFolders.length ? s.accessFolders.map((f) => allowedPath(f)) : [allowedPath(s.access === "full" ? home : "")];
  if ((name?.length ?? 0) > 120) throw new AppError("That name is too long to search for.");
  const wild = name?.trim() && new RegExp(/[*?]/.test(name) ? `^${name.trim().replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*").replace(/\?/g, ".")}$` : name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const want = text?.trim().toLowerCase();
  const out: string[] = [], until = Date.now() + 20000;
  let seen = 0, cut = false;
  const queue = start.map((p) => ({ p, depth: 0 }));
  while (queue.length && !cut) {
    const { p, depth } = queue.shift()!;
    const list = await fsp.readdir(p, { withFileTypes: true }).catch(() => []);
    for (const e of list) {
      signal.throwIfAborted();
      if (++seen > 100000 || Date.now() > until || out.length >= 100) { cut = true; break; }
      if (e.isSymbolicLink()) continue;
      const f = path.join(p, e.name);
      if (e.isDirectory()) { if (depth < 15 && !skip.has(e.name.toLowerCase()) && mayOpen(f)) queue.push({ p: f, depth: depth + 1 }); }
      if (wild && !wild.test(e.name)) continue;
      if (!want) { if (mayOpen(f)) out.push(e.isDirectory() ? f + path.sep : f); continue; }
      if (!e.isFile() || !mayOpen(f)) continue;
      const st = await fsp.stat(f).catch(() => null);
      if (!st || st.size > 2e6) continue;
      const data = await fsp.readFile(f).catch(() => null);
      let words = "";
      if (data && officeFile(f)) { try { words = readOffice(e.name, data); } catch { continue; } } else if (!data || data.subarray(0, 4000).includes(0)) continue;
      const lines = (words || data.toString("utf8")).split(/\r?\n/);
      const i = lines.findIndex((l) => l.toLowerCase().includes(want));
      if (i >= 0) out.push(`${f}, line ${i + 1}: ${lines[i].trim().slice(0, 160)}`);
    }
  }
  return (out.join("\n") || none) + (cut ? "\n[The search stopped early. Narrow it with a folder or a longer name.]" : "");
}

export async function writeFile(input: string, content: unknown) {
  if (typeof content !== "string") throw new AppError("The call is missing \"content\".");
  if (content.length > 5e6) throw new AppError("That is too much text for one file.");
  const p = allowedPath(input, true), st = fs.statSync(p, { throwIfNoEntry: false });
  if (/\.(docx|xlsx|pptx|pdf)$/i.test(p)) throw new AppError(`This tool writes plain text only. Use ${/xlsx$/i.test(p) ? "create_spreadsheet" : /pptx$/i.test(p) ? "create_slides" : "create_document"} for this kind of file.`);
  if (st && !st.isFile()) throw new AppError(`${p} is a folder.`);
  await fsp.mkdir(path.dirname(p), { recursive: true });
  await fsp.writeFile(p, content);
  return `${st ? "Replaced" : "Created"} ${p}, ${size(Buffer.byteLength(content))}.`;
}
/** Works out an edit without making it, so the person can see exactly what would change. */
export function planEdit(input: string, find: unknown, replace: unknown, all = false) {
  if (typeof find !== "string" || !find || typeof replace !== "string") throw new AppError("Give the exact text to find and what to replace it with.");
  const p = allowedPath(input, true), st = stat(p);
  const office = /\.(docx|pptx)$/i.test(p);
  if (!st.isFile() || st.size > (office ? 5e7 : 5e6)) throw new AppError("Only text files under 5 MB can be edited.");
  const data = fs.readFileSync(p);
  if (office) { const e = editOffice(path.basename(p), data, find, replace, all); return { p, n: e.n, text: e.data }; }
  if (/\.xls[xm]$/i.test(p)) throw new AppError("Use edit_spreadsheet for Excel files.");
  if (data.includes(0) || !Buffer.from(data.toString("utf8")).equals(data)) throw new AppError("That isn't a plain UTF-8 text file.");
  const old = data.toString("utf8"), crlf = old.includes("\r\n") && !find.includes("\r\n");
  const a = crlf ? find.replace(/\n/g, "\r\n") : find, b = crlf ? replace.replace(/\r?\n/g, "\r\n") : replace;
  const n = old.split(a).length - 1;
  if (!n) throw new AppError("That text isn't in the file. Read the file again and copy the text exactly.");
  if (n > 1 && !all) throw new AppError(`That text appears ${n} times. Include more of the text around it, or set "all" to true.`);
  return { p, n, text: old.split(a).join(b) };
}
export async function editFile(input: string, find: unknown, replace: unknown, all = false) {
  const e = planEdit(input, find, replace, all);
  await fsp.writeFile(e.p, e.text);
  return `Changed ${e.n === 1 ? "one place" : `${e.n} places`} in ${e.p}.`;
}
export async function createFolder(input: string) {
  const p = allowedPath(input, true);
  if (fs.existsSync(p)) throw new AppError(`${p} already exists.`);
  await fsp.mkdir(p, { recursive: true });
  return `Created ${p}.`;
}
export function planMove(from: string, to: string) {
  const a = allowedPath(from, true, true);
  stat(a);
  let b = allowedPath(to, true);
  if (fs.statSync(b, { throwIfNoEntry: false })?.isDirectory() && a.toLowerCase() !== b.toLowerCase()) b = allowedPath(path.join(b, path.basename(a)), true);
  if (fs.existsSync(b) && a.toLowerCase() !== b.toLowerCase()) throw new AppError(`${b} already exists. Choose another name.`);
  if (policy().access !== "full" && fs.statSync(a).isDirectory()) checkContents(a, b);
  return { a, b };
}
/** Moving a folder must not carry closed files somewhere they would be open. */
function checkContents(a: string, b: string) {
  let n = 0;
  for (const e of fs.readdirSync(a, { recursive: true }) as string[]) {
    if (++n > 50000) throw new AppError("That folder holds too many files to move safely at this access level.");
    const link = fs.lstatSync(path.join(a, e), { throwIfNoEntry: false })?.isSymbolicLink();
    if (link) continue;
    allowedPath(path.join(a, e), true); allowedPath(path.join(b, e), true);
  }
}
export async function moveFile(from: string, to: string) {
  const { a, b } = planMove(from, to);
  await fsp.mkdir(path.dirname(b), { recursive: true });
  await relocate(a, b);
  return `Moved ${a} to ${b}.`;
}
export function planDelete(input: string) { const p = allowedPath(input, true, true); stat(p); return p; }
export const deleteFile = (input: string) => sendToTrash(planDelete(input));
/** For something that has been checked already. */
export async function sendToTrash(p: string) {
  if (trash) { await trash(p); return `Moved ${p} to the recycle bin.`; }
  const to = path.join(dir("trash"), `${Date.now()}-${path.basename(p)}`);
  await relocate(p, to);
  return `Moved ${p} to LocAI's trash folder.`;
}
