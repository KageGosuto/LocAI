// Tool servers that come as one file (.mcpb, once .dxt). The file is a zip with the program and a manifest that says how to start it and what to ask the person.
import { strFromU8, unzipSync } from "fflate";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AppError, db, dir, isWin, newId, secretGet } from "./core.ts";
import { ensureUv } from "./python.ts";
import { tidy } from "./skills.ts";

export type Values = Record<string, string>;
const home = (id: string) => { if (!/^[\w-]+$/.test(id)) throw new AppError("That tool server was removed."); return path.join(dir("bundles"), id); };
const read = (id: string): any => { try { return JSON.parse(fs.readFileSync(path.join(home(id), "manifest.json"), "utf8").replace(/^\uFEFF/, "")); } catch { throw new AppError("The files of this tool server are gone. Add its file again."); } };
const words = (x: any, n: number) => (typeof x === "string" ? x.trim().slice(0, n) : "");
const places = (): Values => { const h = os.homedir(), at = (n: string) => path.join(h, n); return { HOME: h, DESKTOP: at("Desktop"), DOCUMENTS: at("Documents"), DOWNLOADS: at("Downloads"), pathSeparator: path.sep, "/": path.sep }; };
const put = (s: string, v: Values) => s.replace(/\$\{([^}]+)\}/g, (all, k) => v[k] ?? all);
const several = (v: string) => v.split("\n").map((x) => x.trim()).filter(Boolean);

/** What the person sees before adding a server, and the questions it asks. */
export function bundleAbout(id: string) {
  const m = read(id), row = used().find((r) => r.bundle === id), saved: Values = row ? JSON.parse(secretGet(`mcp:${row.id}`) || "{}") : {}, link = [m.homepage, m.repository?.url, m.author?.url].find((u) => /^https:\/\//.test(u || ""));
  return {
    bundle: id, name: row?.name || words(m.display_name, 80) || words(m.name, 80), version: words(m.version, 40), about: words(m.description, 500), by: words(m.author?.name, 100), license: words(m.license, 60), home: link,
    online: row ? row.web : !!m.privacy_policies?.length, everywhere: !!row?.everywhere, tools: (Array.isArray(m.tools) ? m.tools : []).map((t: any) => words(t?.name, 80)).filter(Boolean).slice(0, 100),
    fields: Object.entries<any>(m.user_config || {}).map(([key, f]) => {
      const first = [f.default ?? ""].flat().map((x) => put(String(x), places())).join("\n"), secret = f.sensitive === true;
      return { key, title: words(f.title, 100) || key, help: words(f.description, 400), type: ["number", "boolean", "directory", "file"].includes(f.type) ? f.type : "string", many: f.multiple === true, secret, need: f.required === true, saved: secret && !!saved[key], value: secret ? "" : saved[key] ?? first };
    }),
  };
}
const used = () => (db.prepare("SELECT * FROM mcp").all() as any[]).map((r) => ({ id: r.id as string, name: r.name as string, ...JSON.parse(r.config) })).filter((r) => r.bundle);

export function openBundle(data: Buffer) {
  // Files that were opened but never added.
  const keep = new Set(used().map((r) => r.bundle));
  for (const e of fs.readdirSync(dir("bundles"))) if (!keep.has(e)) fs.rmSync(path.join(dir("bundles"), e), { recursive: true, force: true });
  let size = 0, n = 0, all: Record<string, Uint8Array>;
  try { all = unzipSync(data, { filter: (f) => { if (f.name.endsWith("/")) return false; if ((size += f.originalSize) > 1.5e9 || ++n > 100000) throw new AppError("That file is too large for a tool server."); return true; } }); } catch (e) { throw e instanceof AppError ? e : new AppError("LocAI can't open this file. A tool server file ends in .mcpb or .dxt."); }
  let m: any;
  try { m = JSON.parse(strFromU8(all["manifest.json"]).replace(/^\uFEFF/, "")); } catch { throw new AppError("This isn't a tool server file. It has no manifest."); }
  if (!m.server || !(m.server.mcp_config?.command || m.server.type === "uv" && m.server.entry_point)) throw new AppError("This file doesn't say how to start its tool server.");
  const runs = m.compatibility?.platforms;
  if (Array.isArray(runs) && runs.length && !runs.includes(process.platform)) throw new AppError(`This tool server doesn't run on ${isWin ? "Windows" : process.platform === "darwin" ? "a Mac" : "Linux"}.`);
  const id = newId(), root = home(id);
  try {
    for (const [name, bytes] of Object.entries(all)) { const p = tidy(name); if (!p) continue; const to = path.join(root, p); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, bytes); }
    return bundleAbout(id);
  } catch (e) { fs.rmSync(root, { recursive: true, force: true }); throw e; }
}
export const dropBundle = (id: string) => fs.rmSync(home(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

/** Checks the answers. A secret left empty keeps what was saved. */
export function bundleValues(id: string, given: Values, saved: Values = {}): Values {
  const out: Values = {};
  for (const f of bundleAbout(id).fields) {
    const v = String(given[f.key] ?? "").trim() || (f.secret ? saved[f.key] || "" : "");
    if (f.need && !v) throw new AppError(`Fill in ${f.title}.`);
    if (f.type === "number" && v && !Number.isFinite(Number(v))) throw new AppError(`${f.title} should be a number.`);
    if (v) out[f.key] = v;
  }
  return out;
}

/** The program to start, with the answers filled in. */
export async function bundleStart(id: string, values: Values, log: (l: string) => void) {
  const m = read(id), root = home(id), base = m.server.mcp_config || {}, own = base.platform_overrides?.[process.platform] || m.server.platform_overrides?.[process.platform] || {}, c = { ...base, ...own, env: { ...base.env, ...own.env } };
  const all: Values = { __dirname: root, ...places(), ...Object.fromEntries(Object.entries(values).map(([k, v]) => [`user_config.${k}`, v])) };
  // An answer that was left out takes its argument or variable with it.
  const open = /\$\{user_config\.[^}]+\}/, args: string[] = [];
  for (const a of (c.args || []).map(String)) {
    const whole = a.match(/^\$\{user_config\.([^}]+)\}$/)?.[1];
    if (whole && m.user_config?.[whole]?.multiple) args.push(...several(values[whole] || ""));
    else if (!open.test(put(a, all))) args.push(put(a, all));
  }
  const env = Object.fromEntries(Object.entries<any>(c.env).map(([k, v]) => [k, put(String(v), all)]).filter(([, v]) => !open.test(v)));
  if (!c.command) { c.command = "uv"; args.push("run", "--directory", root, m.server.entry_point); }
  let command = put(String(c.command), all);
  if (/^(python3?|py)(\.exe)?$/i.test(command)) {
    // uv finds a fitting Python or gets one, so nothing has to be installed first.
    const wants = m.compatibility?.runtimes?.python;
    args.unshift("run", "--no-project", ...(wants ? ["--python", String(wants)] : []), "python");
    command = await ensureUv(log);
  } else {
    const inside = [command, ...(isWin ? [`${command}.exe`, `${command}.cmd`] : [])].map((x) => path.resolve(root, x)).find((x) => x.startsWith(root + path.sep) && fs.statSync(x, { throwIfNoEntry: false })?.isFile());
    if (inside) { command = inside; if (!isWin) fs.chmodSync(inside, 0o755); }
  }
  return { command, args, env, cwd: root };
}
