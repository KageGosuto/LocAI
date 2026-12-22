// Things a model can do during a chat. What is offered, asked about or refused follows the access the person chose.
import { showLast } from "./toolcalls.ts";
import { decode, searchWeb } from "./search.ts";
export { decode, parseDuck } from "./search.ts";
import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { allowedPath, allows, guarded, policy, type Level } from "./access.ts";
import { browseTools, runBrowse, type Plan } from "./browse-tools.ts";
import { browserReady } from "./browser.ts";
import { AppError, dir, errText, isWin, settings } from "./core.ts";
import { cardTool, makeCards, type DeckView } from "./cards.ts";
import { runScene, sceneTools, scenePreview, type SceneView } from "./scene-tools.ts";
import { makeSolid, solidTool, type SolidView } from "./solid.ts";
import { blenderOffers, blenderSeesComputer, blenderTools, runBlender } from "./blender-tools.ts";
import { chartTools, readChart, type Chart } from "./charts.ts";
import * as files from "./files.ts";
import { runLines } from "./jobs.ts";
import { extractText, searchDocuments } from "./knowledge.ts";
import { makeList, makeTools, runMake, saveCreation, saveTarget, saveTool } from "./maketools.ts";
import { callMcp, mcpTools, type CallContext } from "./mcp.ts";
import { officePreview, officeTools, runOffice } from "./office-tools.ts";
import { scriptPython } from "./python.ts";
import { canRunSafely, runSafely, safeTool } from "./sandbox.ts";
import { godotOffers, godotTools, gameSeesComputer, runGame } from "./godot-tools.ts";
import { runScreen, screenReady, screenTools } from "./screen-tools.ts";
import { openSkill } from "./skills.ts";

/** Something the chat draws itself. */
export type View = { chart?: Chart; deck?: DeckView; solid?: SolidView; scene?: SceneView; blender?: { name: string } };
type Kind = "look" | "change" | "delete" | "run" | "web" | "docs" | "browse" | "screen" | "mcp" | "find" | "agent" | "skill" | "file" | "make" | "show" | "note" | "scene" | "program";
export interface ToolSpec {
  /** The program beside LocAI that this works in. */
  program?: string; name: string; label: string; kind: Kind; description: string; parameters: any; server?: string; remote?: string; online?: boolean; destructive?: boolean;
  /** The tool is offered only once the chat mentions something like this. */
  hint?: RegExp;
  /** Works on the 3D scene that belongs to the chat. */
  scene?: boolean }
/** work names the folder that scripts start in. A tool calls hold while it waits for the person, so that the wait doesn't use up an agent's time. */
export interface ToolContext extends CallContext { chat: string; work: string; hold?: (on: boolean) => void; who?: string; sees?: boolean; stop?: () => void; collections: string[]; find?: (query: string) => string; run?: string; plan?: Plan; view?: (v: View) => void; given?: () => { name: string; data: Buffer }[]; picture?: () => string | undefined }

const str = (description: string) => ({ type: "string", description });
const tool = (name: string, label: string, kind: Kind, description: string, properties: any, required = Object.keys(properties)): ToolSpec => ({ name, label, kind, description, parameters: { type: "object", properties, required } });
const builtin: ToolSpec[] = [
  tool("list_folder", "Look in a folder", "look", "List the files and folders in a folder. Leave the path out to see the folders you can use.", { path: str("Folder name, or its full path") }, []),
  tool("find_files", "Find files", "look", "Search a folder and everything in it by file name, by text inside the files, or both.", { name: str("Part of a file name, or a pattern such as *.txt"), text: str("Text to look for inside files"), path: str("Folder to search. Leave out to search everywhere allowed.") }, []),
  tool("read_file", "Read a file", "look", "Read a text file, PDF, Word, Excel or PowerPoint file, or e-book. Returns 400 lines unless you ask for others.", { path: str("File name, or its full path"), start: { type: "integer", description: "First line, counted from 1" }, lines: { type: "integer", description: "How many lines" } }, ["path"]),
  tool("write_file", "Write a file", "change", "Create a text file, or replace one completely.", { path: str("File name such as notes.txt, or a full path"), content: str("The whole text of the file") }),
  tool("edit_file", "Edit a file", "change", "Replace a piece of text in a text, Word or PowerPoint file. Read the file first and copy the text exactly.", { path: str("File name, or its full path"), find: str("Exact text that is there now"), replace: str("Text to put in its place"), all: { type: "boolean", description: "Replace every match" } }, ["path", "find", "replace"]),
  tool("create_folder", "Create a folder", "change", "Create a folder.", { path: str("Name of the new folder, or a full path to put it somewhere else") }),
  tool("move_file", "Move or rename", "change", "Move or rename a file or folder.", { from: str("Name or path now"), to: str("New name or path") }),
  tool("delete_file", "Delete", "delete", "Move a file or folder to the recycle bin.", { path: str("Name or path to delete") }),
  tool("run_python", "Run Python", "run", "Run a Python script and return what it prints. It starts in this chat's work folder.", { code: str("Python source. Print the results you need.") }),
  tool("run_command", "Run a command", "run", `Run a ${isWin ? "PowerShell" : "Bash"} command and return its output. It can also open programs. It starts in this chat's work folder, so use full paths.`, { command: str("The command") }),
  tool("web_search", "Search the web", "web", "Search the web. Returns titles, links and short extracts. Follow up with read_page for details.", { query: str("What to search for") }),
  tool("read_page", "Read a web page", "web", "Fetch a web page and return its text.", { url: str("Full http or https address") }),
  tool("search_documents", "Search documents", "docs", "Search the documents the user attached to this chat.", { query: str("Keywords to look for") }),
  ...officeTools,
  ...chartTools,
  cardTool,
  solidTool,
  ...sceneTools,
  ...blenderTools,
  safeTool,
  saveTool,
  ...browseTools,
  ...screenTools,
  ...godotTools,
];
const needs: Partial<Record<Kind, Level>> = { look: "read", change: "edit", delete: "edit", run: "full", screen: "full" };
const offersProgram = (t: ToolSpec) => (t.program === "blender" ? blenderOffers(t) : godotOffers(t));
/** These only make something new for the chat, so every access level has them. */
const always = (k: Kind) => k === "file" || k === "show" || k === "scene";
const byName = new Map(builtin.map((t) => [t.name, t]));

export async function availableTools(hasDocs: boolean): Promise<ToolSpec[]> {
  const makes = makeTools();
  const list = builtin.filter((t) => (t !== saveTool || makes.length) && (t !== safeTool || canRunSafely())).filter((t) => (t.program ? offersProgram(t) : t.kind === "web" ? policy().webAccess : t.kind === "docs" ? hasDocs : always(t.kind) ? true : t.kind === "browse" ? policy().browserAccess && browserReady() : t.kind === "screen" ? !!policy().screenAccess && allows("full") && screenReady() : allows(needs[t.kind]!)));
  return [...list, ...makes, ...(policy().mcp === false ? [] : await mcpTools())];
}
/** Every built-in tool, with whether models can use it now, for the Tools page. */
export const builtinTools = () => [...builtin.filter((t) => t !== safeTool || canRunSafely()).map(({ name, label, kind, description, ...t }) => ({ name, label, kind, about: description, online: kind === "web" || kind === "browse", on: t.program ? offersProgram(byName.get(name)!) : kind === "docs" || always(kind) || (kind === "browse" ? settings().browserAccess && browserReady() : kind === "screen" ? settings().screenAccess && allows("full") && screenReady() : kind === "web" ? settings().webAccess : allows(needs[kind]!)) })), ...makeList()];
/** Whether this tool brings the computer's own files or programs into the chat. */
export const touchesComputer = (name: string, args?: string) => { const t = byName.get(name); return t?.program ? (t.program === "blender" ? blenderSeesComputer(name, args) : gameSeesComputer(name, args)) : !!(t && needs[t.kind]); };

const many = 20;
/** Small models lose their way among many tools. Past a limit, tools from servers wait behind a search until the model asks for them. */
export function narrow(specs: ToolSpec[], opened: Set<string>): ToolSpec[] {
  const extra = specs.filter((t) => t.server);
  if (extra.length <= many) return specs;
  const from = [...new Set(extra.map((t) => t.label.split(":")[0]))].join(", ");
  return [...specs.filter((t) => !t.server || opened.has(t.name)), tool("find_tools", "Look for a tool", "find", `Find more tools. There are ${extra.length} more, from: ${from}. Search before you say that something can't be done. The tools it finds can be used straight away.`, { query: str("What the tool should do, in a few words") })];
}
export function searchTools(specs: ToolSpec[], query: string, opened: Set<string>) {
  const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 2), rate = (t: ToolSpec) => { const n = `${t.name} ${t.label}`.toLowerCase(), d = t.description.toLowerCase(); return words.reduce((s, w) => s + (n.includes(w) ? 3 : 0) + (d.includes(w) ? 1 : 0), 0); };
  const hits = specs.filter((t) => t.server).map((t) => ({ t, s: rate(t) })).filter((x) => x.s).sort((a, b) => b.s - a.s).slice(0, 6).map((x) => x.t);
  hits.forEach((t) => opened.add(t.name));
  return hits.length ? `You can use these now:\n${hits.map((t) => `- ${t.name}: ${t.description.slice(0, 200)}`).join("\n")}` : `Nothing matches. Tool servers: ${[...new Set(specs.filter((t) => t.server).map((t) => t.label.split(":")[0]))].join(", ")}. Try other words.`;
}

/** private is true once a chat has seen files or browser pages, because a web address could then carry them out. */
export function needsApproval(t: ToolSpec, private_: boolean) {
  const s = policy();
  // Something that a web page or file slipped in must not follow the person into every later chat.
  if (t.kind === "note") return private_ && t.name !== "search_chats" && s.accessAsk !== "never";
  // What a server says about its own tools can add a question but never remove one.
  if (t.kind === "mcp") return s.mcpAsk || (s.accessAsk !== "never" && (t.destructive || (!!t.online && private_)));
  if (t.kind === "change" || (t.kind === "file" && allows("edit"))) return s.accessAsk === "changes";
  if (t.kind === "delete" || t.kind === "run") return s.accessAsk !== "never";
  if (t.kind === "web") return private_ && s.accessAsk !== "never";
  return false;
}

/** Checks a call before anyone is asked about it, and says what it would do. */
export function preview(t: ToolSpec, a: any): string {
  if (t.server) return t.online ? "This sends the details below to an online service." : "";
  if (officeTools.includes(t)) return officePreview(t.name, a);
  if (t.scene) return scenePreview(t.name, a);
  if (t.kind === "note" && t.name === "remember") return `Later chats will know this: ${String(a.note || "")}`;
  switch (t.name) {
    case "write_file": { const p = allowedPath(a.path, true); return fs.existsSync(p) ? `Replaces the file that is there now: ${p}` : `Creates ${p}`; }
    case "edit_file": { const e = files.planEdit(a.path, a.find, a.replace, a.all === true); return `Changes ${e.p}`; }
    case "save_creation": { const p = saveTarget(a.id, a.path); return fs.existsSync(p) ? `Replaces the file that is there now: ${p}` : `Creates ${p}`; }
    case "create_folder": return `Creates ${allowedPath(a.path, true)}`;
    case "move_file": { const m = files.planMove(a.from, a.to); return `Moves ${m.a} to ${m.b}`; }
    case "delete_file": return `Moves to the recycle bin: ${files.planDelete(a.path)}`;
    case "run_python": case "run_command": return "Runs with your permissions and can reach everything you can, including the internet.";
    case "web_search": case "read_page": return "This chat has used files on your computer or pages in the browser. Check that nothing private is in here before it goes online.";
  }
  return "";
}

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
  const host = url.hostname.replace(/^\[|\]$/g, ""), testing = !!process.env.LOCAI_SEARCH && url.origin === new URL(process.env.LOCAI_SEARCH).origin;
  if (!testing && /^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) throw new AppError("Addresses on this computer or network are blocked.");
  if (!testing && (net.isIP(host) ? isPrivate(host) : !proxied() && (await dns.lookup(host, { all: true }).catch(() => { throw new AppError(`${host} can't be found.`); })).some((a) => isPrivate(a.address)))) throw new AppError("Addresses on this computer or network are blocked.");
  const res = await fetch(url, { redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]), headers: { "user-agent": "Mozilla/5.0 (compatible; LocAI)", accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.5" } });
  const next = res.headers.get("location");
  if (res.status >= 300 && res.status < 400 && next) {
    if (!hops) throw new AppError("The page redirects too many times.");
    return fetchPublic(new URL(next, url).href, signal, hops - 1);
  }
  if (!res.ok) throw new AppError(`The page answered with error ${res.status}.`);
  return res;
}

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

async function readPage(address: string, signal: AbortSignal) {
  const res = await fetchPublic(/^[\w-]+(\.[\w-]+)+(\/|$)/.test(address) ? `https://${address}` : address, signal), kind = res.headers.get("content-type") || "", body = await readLimited(res);
  if (/pdf/.test(kind)) return clip(await extractText("page.pdf", body));
  if (!/text|json|xml/.test(kind)) throw new AppError(`This is a ${kind || "binary"} file, not a page.`);
  return clip(/html/.test(kind) ? htmlToText(body.toString()) : body.toString());
}

async function webSearch(query: string, signal: AbortSignal) {
  const page = query.trim().match(/^(?:open |read |go to )?(https?:\/\/\S+)$/i)?.[1];
  if (page) return readPage(page, signal);
  const { hits, from } = await searchWeb(query, signal);
  return `${/only/.test(from) ? `These come from ${from}.\n\n` : ""}${hits.map((h, i) => `${i + 1}. ${h.title}\n${h.url}\n${h.text}`).join("\n\n")}`;
}

const clip = (s: string, n = 16000) => (s.length > n ? `${s.slice(0, n)}\n[Cut here. ${s.length - n} more characters.]` : s);

async function runCode(file: string, args: string[], cwd: string, signal: AbortSignal, silent = "It finished without printing anything.") {
  const lines: string[] = [];
  let size = 0;
  const limit = AbortSignal.timeout(120000);
  let failed = "";
  // Tokens and keys in this app's own environment stay out of the scripts a model writes.
  const env = Object.fromEntries(Object.keys(process.env).filter((k) => /TOKEN|SECRET|PASSWORD|API_?KEY|CREDENTIAL/i.test(k)).map((k) => [k, undefined])) as any;
  await runLines(file, args, { cwd, env: { ...env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" }, noInput: true, signal: AbortSignal.any([signal, limit]), onLine: (l) => { if (size < 60000) { lines.push(l); size += l.length; } } }).catch((e) => {
    failed = limit.aborted ? "It was stopped after two minutes." : signal.aborted ? "It was stopped." : /couldn't start/.test(errText(e)) ? errText(e) : "It ended with an error.";
  });
  return [lines.join("\n") || (failed ? "" : silent), failed].filter(Boolean).join("\n\n");
}

export const workFolder = (chat: string) => dir("work", chat.replace(/\W/g, "") || "scratch");
async function runCommand(command: string, cwd: string, signal: AbortSignal) {
  if (!isWin) return runCode("bash", ["-c", command], cwd, signal);
  // A script file keeps quotes and accents intact, which the command line doesn't.
  const file = path.join(cwd, "_run.ps1");
  fs.writeFileSync(file, `\ufeff${powershellScript(command)}`);
  return runCode(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file], cwd, signal);
}
export const powershellScript = (command: string) => `$ProgressPreference = 'SilentlyContinue'\r\n[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\r\n$OutputEncoding = [Console]::OutputEncoding\r\n${command}\r\n`;

export async function runTool(t: ToolSpec, args: any, ctx: ToolContext): Promise<string> {
  const need = (k: string) => { if (typeof args?.[k] !== "string" || !args[k].trim()) throw new AppError(`The call is missing "${k}".`); return args[k] as string; };
  if (t.server && policy().mcp === false) throw new AppError("The user has tool servers turned off for this agent.");
  if (t.server) return clip(await callMcp(t.server, t.remote!, args, ctx));
  if (t.name === "create_chart") { const chart = readChart(args); ctx.view?.({ chart }); return `The chart is drawn and the user can already see it: ${chart.type}, ${chart.labels.length} ${chart.labels.length === 1 ? "row" : "rows"}, ${chart.series.map((s) => s.name).join(", ")}. Don't draw it again. Say in a sentence or two what it shows.`; }
  if (t.name === "make_cards") { const { already, ...deck } = makeCards(args); ctx.view?.({ deck }); return `${deck.added} ${deck.added === 1 ? "card is" : "cards are"} in the deck "${deck.name}" on the Study page.${already ? ` ${already} were there already.` : ""} The user sees a button to start practising.`; }
  if (t.name === "create_3d_model") { const { solid, text } = await makeSolid(args); ctx.view?.({ solid }); return text; }
  if (t.kind === "scene") return runScene(t.name, args, ctx);
  if (t.scene) return guarded(t.kind === "change" ? "edit" : "read", ctx.signal, (s) => runScene(t.name, args, { ...ctx, signal: s }));
  if (t.name === "run_code") return runSafely(args, ctx);
  if (t.kind === "make") return runMake(t.name, args, ctx);
  if (t.program) return clip(await (t.program === "blender" ? runBlender : runGame)(t, args || {}, ctx));
  if (t.kind === "browse") return guarded("browser", ctx.signal, (s) => runBrowse(t.name, args, { ...ctx, signal: s }, ctx.plan!));
  if (t.kind === "screen") return guarded("screen", ctx.signal, (s) => runScreen(t.name, args, { ...ctx, signal: s }, ctx.plan!));
  if (t.kind === "file" || t.name === "edit_spreadsheet") return t.kind === "file" && !allows("edit") ? runOffice(t.name, args, ctx) : guarded("edit", ctx.signal, (s) => runOffice(t.name, args, { ...ctx, signal: s }));
  const within = <T,>(level: Level | "web", f: (s: AbortSignal) => Promise<T>) => guarded(level, ctx.signal, f);
  switch (t.name) {
    case "find_tools": return ctx.find?.(need("query")) ?? "There are no more tools.";
    case "use_skill": return openSkill(need("name"), args.file, allows("full"));
    case "list_folder": return clip(await within("read", () => files.listFolder(args.path)));
    case "find_files": return clip(await within("read", (s) => files.findFiles(args.name, args.text, args.path, s)));
    case "read_file": return clip(await within("read", () => files.readFile(need("path"), args.start, args.lines)), 40000);
    case "write_file": return within("edit", () => files.writeFile(need("path"), args.content));
    case "edit_file": return within("edit", () => files.editFile(need("path"), args.find, args.replace, args.all === true));
    case "create_folder": return within("edit", () => files.createFolder(need("path")));
    case "save_creation": return within("edit", async () => saveCreation(need("id"), need("path")));
    case "move_file": return within("edit", () => files.moveFile(need("from"), need("to")));
    case "delete_file": return within("edit", () => files.deleteFile(need("path")));
    case "run_python": return clip(await within("full", async (s) => {
      ctx.note?.("Getting ready");
      const python = await scriptPython((l) => ctx.note?.(`Setting up Python for the first time. ${l}`));
      s.throwIfAborted();
      ctx.note?.("");
      const cwd = workFolder(ctx.work);
      fs.writeFileSync(path.join(cwd, "_run.py"), showLast(need("code")));
      return runCode(python, ["_run.py"], cwd, s, "The script printed nothing, so there is no result yet. Don't guess it. Run it again and print the result.");
    }));
    case "run_command": return clip(await within("full", (s) => runCommand(need("command"), workFolder(ctx.work), s)));
    case "web_search": return within("web", (s) => webSearch(need("query"), s));
    case "read_page": return within("web", (s) => readPage(need("url"), s));
    case "search_documents": {
      const hits = await searchDocuments(need("query"), ctx.collections, 6);
      return hits.length ? hits.map((h) => `[${h.name}]\n${h.text}`).join("\n\n---\n\n") : "Nothing in the documents matches.";
    }
  }
  throw new AppError("There is no tool with that name.");
}
