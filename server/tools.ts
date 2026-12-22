// Things a model can do during a chat. Every call passes through the policy set in Settings.
import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { AppError, dir, errText, exe, isWin, settings } from "./core.ts";
import { runLines } from "./jobs.ts";
import { searchDocuments } from "./knowledge.ts";
import { callMcp, mcpTools } from "./mcp.ts";

export interface ToolSpec { name: string; label: string; policy: string; description: string; parameters: any; server?: string; remote?: string }
export interface ToolContext { chat: string; collections: string[]; signal: AbortSignal }

const str = (description: string) => ({ type: "string", description });
const builtin: ToolSpec[] = [
  { name: "web_search", label: "Search the web", policy: "web_search", description: "Search the web. Returns titles, links and short extracts. Follow up with read_page for details.", parameters: { type: "object", properties: { query: str("What to search for") }, required: ["query"] } },
  { name: "read_page", label: "Read a web page", policy: "read_page", description: "Fetch a web page and return its text.", parameters: { type: "object", properties: { url: str("Full http or https address") }, required: ["url"] } },
  { name: "search_documents", label: "Search documents", policy: "search_documents", description: "Search the documents the user attached to this chat.", parameters: { type: "object", properties: { query: str("Keywords to look for") }, required: ["query"] } },
  { name: "run_python", label: "Run Python", policy: "run_python", description: "Run a Python script and return what it prints. Files are kept in this chat's work folder between calls.", parameters: { type: "object", properties: { code: str("Python source. Print the results you need.") }, required: ["code"] } },
  { name: "run_command", label: "Run a command", policy: "run_command", description: `Run a ${isWin ? "PowerShell" : "Bash"} command in this chat's work folder and return its output.`, parameters: { type: "object", properties: { command: str("The command") }, required: ["command"] } },
];

export async function availableTools(enabled: string[], hasDocs: boolean): Promise<ToolSpec[]> {
  const policy = settings().toolPolicy;
  const list = builtin.filter((t) => enabled.includes(t.name) && policy[t.policy] !== "off" && (t.name !== "search_documents" || hasDocs));
  if (enabled.includes("mcp") && policy.mcp !== "off") list.push(...(await mcpTools()));
  return list;
}
export const needsApproval = (t: ToolSpec) => settings().toolPolicy[t.policy] !== "allow";

// Addresses inside this computer or its network. A page must not steer the model to them.
export function isPrivate(ip: string): boolean {
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivate(mapped[1]);
    return v === "::" || v === "::1" || /^(fc|fd|fe[89ab]|ff|::ffff:|64:ff9b)/.test(v);
  }
  const [a, b] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19));
}
const proxied = () => !!(process.env.HTTPS_PROXY || process.env.https_proxy);
export async function fetchPublic(address: string, signal: AbortSignal, hops = 5): Promise<Response> {
  let url: URL;
  try { url = new URL(address); } catch { throw new AppError("That isn't a full web address."); }
  if (!/^https?:$/.test(url.protocol)) throw new AppError("Only http and https pages can be read.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) throw new AppError("Addresses on this computer or network are blocked.");
  if (net.isIP(host) ? isPrivate(host) : !proxied() && (await dns.lookup(host, { all: true }).catch(() => { throw new AppError(`${host} can't be found.`); })).some((a) => isPrivate(a.address))) throw new AppError("Addresses on this computer or network are blocked.");
  const res = await fetch(url, { redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]), headers: { "user-agent": "Mozilla/5.0 (compatible; LocAI/0.1)", accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.5" } });
  const next = res.headers.get("location");
  if (res.status >= 300 && res.status < 400 && next) {
    if (!hops) throw new AppError("The page redirects too many times.");
    return fetchPublic(new URL(next, url).href, signal, hops - 1);
  }
  if (!res.ok) throw new AppError(`The page answered with error ${res.status}.`);
  return res;
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”" };
export const decode = (s: string) => s.replace(/&(#x?[\da-f]+|\w+);/gi, (m, e: string) => {
  if (e[0] !== "#") return entities[e.toLowerCase()] ?? m;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
});
export function htmlToText(html: string) {
  const main = html.match(/<(main|article)[\s>][\s\S]*<\/\1>/i)?.[0] || html;
  return decode(main.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|noscript|svg|nav|footer|header|form|template)[\s>][\s\S]*?<\/\1>/gi, " ")
    .replace(/<h[1-6][^>]*>/gi, "\n\n## ").replace(/<li[^>]*>/gi, "\n- ").replace(/<(br|\/p|\/div|\/tr|\/h[1-6]|\/section)[^>]*>/gi, "\n").replace(/<\/t[dh]>/gi, " | ").replace(/<[^>]+>/g, " "))
    .replace(/[ \t\r\f\v]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

async function readLimited(res: Response, limit = 4e6) {
  const chunks: Uint8Array[] = [];
  let n = 0;
  for await (const c of res.body as any) { chunks.push(c); if ((n += c.length) > limit) break; }
  return Buffer.concat(chunks);
}

async function webSearch(query: string, signal: AbortSignal) {
  const own = settings().searchUrl.trim();
  let hits: { title: string; url: string; text: string }[];
  if (own) {
    const u = new URL("search", own.endsWith("/") ? own : own + "/");
    u.searchParams.set("q", query); u.searchParams.set("format", "json");
    const res = await fetch(u, { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) });
    if (!res.ok) throw new AppError(`Your SearXNG server answered with error ${res.status}.`);
    hits = ((await res.json()) as any).results.map((r: any) => ({ title: r.title, url: r.url, text: r.content || "" }));
  } else {
    const res = await fetch("https://html.duckduckgo.com/html/", { method: "POST", body: new URLSearchParams({ q: query }), headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) LocAI/0.1" }, signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) });
    hits = parseDuck(await res.text());
    if (!hits.length) throw new AppError("The search returned nothing. DuckDuckGo may be limiting requests, so try again shortly or set a SearXNG server in Settings.");
  }
  return hits.slice(0, 8).map((h, i) => `${i + 1}. ${h.title}\n${h.url}\n${h.text}`).join("\n\n");
}
export function parseDuck(html: string) {
  const strip = (s = "") => decode(s.replace(/<[^>]+>/g, "")).trim();
  return html.split(/class="result__title"/).slice(1).map((b) => {
    const href = decode(b.match(/href="([^"]+)"/)?.[1] || "");
    const target = new URL(href, "https://duckduckgo.com").searchParams.get("uddg") || href;
    return { title: strip(b.match(/class="result__a"[^>]*>([\s\S]*?)<\/a>/)?.[1]), url: target, text: strip(b.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/)?.[1]) };
  }).filter((h) => /^https?:/.test(h.url) && !/duckduckgo\.com\/y\.js/.test(h.url));
}

const clip = (s: string, n = 16000) => (s.length > n ? `${s.slice(0, n)}\n[Cut here. ${s.length - n} more characters.]` : s);

async function runCode(file: string, args: string[], cwd: string, signal: AbortSignal) {
  const lines: string[] = [];
  let size = 0;
  const limit = AbortSignal.timeout(120000);
  let failed = "";
  // Tokens and keys in this app's own environment stay out of the scripts a model writes.
  const env = Object.fromEntries(Object.keys(process.env).filter((k) => /TOKEN|SECRET|PASSWORD|API_?KEY|CREDENTIAL/i.test(k)).map((k) => [k, undefined])) as any;
  await runLines(file, args, { cwd, env: { ...env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" }, signal: AbortSignal.any([signal, limit]), onLine: (l) => { if (size < 60000) { lines.push(l); size += l.length; } } }).catch((e) => {
    failed = limit.aborted ? "It was stopped after two minutes." : signal.aborted ? "It was stopped." : /couldn't start/.test(errText(e)) ? errText(e) : "It ended with an error.";
  });
  return [lines.join("\n") || (failed ? "" : "It finished without printing anything."), failed].filter(Boolean).join("\n\n");
}

export const workFolder = (chat: string) => dir("work", chat.replace(/\W/g, "") || "scratch");
export function pythonPath() {
  const own = path.join(dir("python"), "env", isWin ? "Scripts" : "bin", exe("python"));
  return fs.existsSync(own) ? own : isWin ? "python" : "python3";
}

export async function runTool(t: ToolSpec, args: any, ctx: ToolContext): Promise<string> {
  const need = (k: string) => { if (typeof args?.[k] !== "string" || !args[k].trim()) throw new AppError(`The call is missing "${k}".`); return args[k] as string; };
  if (t.server) return clip(await callMcp(t.server, t.remote!, args, ctx.signal));
  switch (t.name) {
    case "web_search": return webSearch(need("query"), ctx.signal);
    case "read_page": {
      const res = await fetchPublic(need("url"), ctx.signal);
      const kind = res.headers.get("content-type") || "";
      const body = await readLimited(res);
      if (/pdf/.test(kind)) { const { extractText } = await import("./knowledge.ts"); return clip(await extractText("page.pdf", body)); }
      if (!/text|json|xml/.test(kind)) throw new AppError(`This is a ${kind || "binary"} file, not a page.`);
      return clip(/html/.test(kind) ? htmlToText(body.toString()) : body.toString());
    }
    case "search_documents": {
      const hits = searchDocuments(need("query"), ctx.collections, 6);
      return hits.length ? hits.map((h) => `[${h.name}]\n${h.text}`).join("\n\n---\n\n") : "Nothing in the documents matches.";
    }
    case "run_python": {
      const cwd = workFolder(ctx.chat);
      fs.writeFileSync(path.join(cwd, "_run.py"), need("code"));
      return clip(await runCode(pythonPath(), ["_run.py"], cwd, ctx.signal));
    }
    case "run_command":
      return clip(await runCode(isWin ? "powershell" : "bash", isWin ? ["-NoProfile", "-NonInteractive", "-Command", need("command")] : ["-c", need("command")], workFolder(ctx.chat), ctx.signal));
  }
  throw new AppError("There is no tool with that name.");
}
