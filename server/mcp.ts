// Tool servers (Model Context Protocol). A server is a program LocAI starts, or an address on this computer or online.
import { Client, SSEClientTransport, StreamableHTTPClientTransport, UnauthorizedError } from "@modelcontextprotocol/client";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/client/stdio";
import http from "node:http";
import { pathToFileURL } from "node:url";
import { bundleAbout, bundleStart, bundleValues, dropBundle } from "./bundles.ts";
import { allows, guarded, policy, withPolicy, type Policy } from "./access.ts";
import { AppError, announce, db, errText, newId, secretGet, secretSet, settings, VERSION } from "./core.ts";
import { splitArgs } from "./engine.ts";
import { playable, saveMedia, type Media } from "./media.ts";
import { resolveCommand } from "./runtimes.ts";
import { signInPage, SignIn } from "./signin.ts";
import type { ToolSpec } from "./tools.ts";

/** web marks a program on this computer that goes online, so it follows the web switch too. everywhere lets a program on this computer be used below whole computer access. off lists tools the person turned off. bundle names the folder of a server that came as one file. */
interface Config { type: "command" | "url"; target: string; everywhere?: boolean; web?: boolean; off?: string[]; clientId?: string; bundle?: string }
export interface Question { title: string; message: string; fields?: any; url?: string; confirm?: string }
export interface Reply { action: "accept" | "decline" | "cancel"; values?: any }
/** What a chat offers to a tool server while one of its tools runs. */
export interface CallContext { signal: AbortSignal; note?: (text: string) => void; attach?: (m: Media) => void; ask?: (q: Question) => Promise<Reply>; write?: (messages: any[], max: number) => Promise<{ text: string; model: string }> }
/** A call in progress, with the folders its caller may use. */
interface Call { ctx: CallContext; folders: string[] }
interface Conn { client: Client; tools: any[]; prompts: any[]; resources: any[]; calls: Call[]; told?: string; close: () => Promise<void> }
type Problem = { text: string; signIn?: boolean };

const conns = new Map<string, Promise<Conn>>(), ready = new Map<string, Conn>(), problems = new Map<string, Problem>(), notes = new Map<string, string>();
const rows = () => (db.prepare("SELECT * FROM mcp ORDER BY name").all() as any[]).map((r) => ({ id: r.id as string, name: r.name as string, enabled: !!r.enabled, everywhere: true, ...(JSON.parse(r.config) as Config) }));
type Row = ReturnType<typeof rows>[number];
const find = (id: string) => { const r = rows().find((x) => x.id === id); if (!r) throw new AppError("That tool server was removed."); return r; };

const loopback = (host: string) => !process.env.LOCAI_TEST_ONLINE && /^(127(\.\d+){3}|localhost|\[::1\])$/.test(host);
const nearby = (host: string) => /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || /\.local$/.test(host);
const isOnline = (r: Pick<Config, "type" | "target">) => r.type === "url" && !loopback(new URL(r.target).hostname);
function checkAddress(target: string) {
  let u: URL;
  try { u = new URL(target); } catch { throw new AppError("The address should look like https://example.com/mcp."); }
  if (!/^https?:$/.test(u.protocol)) throw new AppError("The address should start with https://.");
  if (u.protocol === "http:" && !loopback(u.hostname) && !nearby(u.hostname)) throw new AppError("An online tool server needs an https address, so that nobody can read what is sent to it.");
}
/** Why a server can't be used under these limits, or "". A program on this computer can do anything its author wrote, so it counts as whole computer access. */
const blocked = (r: Row, p: Policy = policy()) => ((isOnline(r) || r.web) && !p.webAccess ? "web" : isOnline(r) || r.everywhere || p.access === "full" ? "" : "level");
const need = (r: Row) => (isOnline(r) ? "web" as const : r.everywhere ? "off" as const : "full" as const);

const folders = () => (allows("read") ? policy().accessFolders : []);
/** Chats and agents share a server's connection but not their limits, so it learns only the folders that everyone using it right now may use. */
const shared = (calls: Call[]) => (calls.length ? calls.map((c) => c.folders).reduce((a, b) => a.filter((f) => b.includes(f))) : withPolicy(undefined, folders));
function newClient(r: Row, calls: Call[]) {
  // A server doesn't say which call a question belongs to, so with several at work nobody is asked.
  const asker = () => (calls.length === 1 ? calls[0].ctx : undefined);
  const client = new Client({ name: "LocAI", version: VERSION }, {
    versionNegotiation: { mode: "auto", probe: { timeoutMs: 20000 } },
    capabilities: { roots: { listChanged: true }, sampling: {}, elicitation: { form: {}, url: {} } },
  } as any) as any;
  // Folder names are private, so only programs on this computer learn them.
  client.setRequestHandler("roots/list", async () => ({ roots: isOnline(r) ? [] : shared(calls).map((f) => ({ uri: pathToFileURL(f).href, name: f })) }));
  client.setRequestHandler("elicitation/create", async ({ params: q }: any) => {
    const ask = asker()?.ask;
    if (!ask) return { action: "decline" };
    if (q.mode === "url" && !/^https:\/\//.test(q.url)) return { action: "decline" };
    const a = await ask({ title: `${r.name} asks`, message: String(q.message || ""), ...(q.mode === "url" ? { url: q.url } : { fields: q.requestedSchema }) });
    return a.action === "accept" && q.mode !== "url" ? { action: "accept", content: a.values || {} } : { action: a.action };
  });
  client.setRequestHandler("sampling/createMessage", async ({ params: q }: any) => {
    const c = asker();
    if (!c?.ask || !c.write) throw new Error("There is no chat to answer this.");
    const said = (x: any) => [x].flat().map((y: any) => (y.type === "text" ? y.text : `[${y.type}]`)).join("\n");
    const messages = [...(q.systemPrompt ? [{ role: "system", content: q.systemPrompt }] : []), ...q.messages.map((m: any) => ({ role: m.role, content: said(m.content) }))];
    const a = await c.ask({ title: `${r.name} wants your model to write something`, message: messages.map((m) => m.content).join("\n\n").slice(0, 3000), confirm: "Let it" });
    if (a.action !== "accept") throw new Error("The user declined.");
    const out = await c.write(messages, Math.min(Number(q.maxTokens) || 1000, 4000));
    return { role: "assistant", model: out.model, content: { type: "text", text: out.text }, stopReason: "endTurn" };
  });
  return client;
}

/** Without these, a server behind a company's network can't reach the internet. No other variable of LocAI's own is passed on. */
const network = () => Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v && /^(https?_proxy|no_proxy|all_proxy|node_extra_ca_certs|ssl_cert_(file|dir))$/i.test(k))) as Record<string, string>;
async function all(list: (cursor?: string) => Promise<any>, key: string) {
  const out: any[] = [];
  for (let cursor: string | undefined, n = 0; n < 50; n++) { const r = await list(cursor); out.push(...(r[key] || [])); if (!(cursor = r.nextCursor)) break; }
  return out;
}
async function learn(c: Conn) {
  const has = c.client.getServerCapabilities() || {}, x = c.client as any, safe = (p: Promise<any[]>) => p.catch(() => []);
  [c.tools, c.prompts, c.resources] = await Promise.all([
    has.tools ? all((cursor) => x.listTools(cursor ? { cursor } : undefined), "tools") : [],
    has.prompts ? safe(all((cursor) => x.listPrompts(cursor ? { cursor } : undefined), "prompts")) : [],
    has.resources ? safe(all((cursor) => x.listResources(cursor ? { cursor } : undefined), "resources")) : [],
  ]);
}

async function open(r: Row, auth?: SignIn): Promise<Conn> {
  const extra = JSON.parse(secretGet(`mcp:${r.id}`) || "{}") as Record<string, string>, calls: Call[] = [];
  const said: string[] = [];
  let client = newClient(r, calls);
  try {
    if (r.type === "url") {
      checkAddress(r.target);
      const own = Object.keys(extra).some((k) => k.toLowerCase() === "authorization"), url = new URL(r.target);
      const options: any = { requestInit: { headers: extra, redirect: "error" }, ...(own || loopback(url.hostname) && !auth ? {} : { authProvider: auth ?? new SignIn(r.id, r.clientId) }) };
      try { await client.connect(new StreamableHTTPClientTransport(url, options) as any, { timeout: 30000 }); } catch (e) {
        if (e instanceof UnauthorizedError || !/40[045]|not found|not allowed|unsupported/i.test(errText(e))) throw e;
        // Older servers only speak the first version of the protocol over the web.
        client = newClient(r, calls);
        await client.connect(new SSEClientTransport(url, options) as any, { timeout: 30000 }).catch((e2: any) => { throw e2 instanceof UnauthorizedError ? e2 : e; });
      }
    } else {
      const say = (l: string) => { notes.set(r.id, l); announce("mcp"); };
      const own = r.bundle ? await bundleStart(r.bundle, extra, say) : null, [name, ...args] = own ? [own.command, ...own.args] : splitArgs(r.target);
      const run = await resolveCommand(name, say), base = { ...getDefaultEnvironment(), ...network() }, key = Object.keys(base).find((k) => k.toLowerCase() === "path") || "PATH";
      say(/^(npx|uvx)/i.test(name) ? "Starting. The first time, this downloads the server." : "Starting");
      if (run.path) base[key] = [run.path, base[key]].filter(Boolean).join(process.platform === "win32" ? ";" : ":");
      const t = new StdioClientTransport({ command: run.command, args, cwd: own?.cwd, env: { ...base, ...(own ? own.env : extra) }, stderr: "pipe" });
      t.stderr?.on("data", (d: Buffer) => { said.push(...d.toString().split(/\r?\n/).filter(Boolean)); said.splice(0, said.length - 20); });
      await client.connect(t as any, { timeout: 180000 });
    }
  } catch (e) {
    await client.close().catch(() => {});
    if (said.length && !(e instanceof UnauthorizedError)) throw new AppError(`${errText(e)} The server said: ${said.slice(-6).join(" ").slice(-600)}`);
    throw e;
  } finally { notes.delete(r.id); }
  const c: Conn = { client, tools: [], prompts: [], resources: [], calls, close: () => client.close() };
  await learn(c);
  for (const what of ["tools", "prompts", "resources"]) try { (client as any).setNotificationHandler(`notifications/${what}/list_changed`, () => void learn(c).then(() => announce("mcp")).catch(() => {})); } catch { /* This version tells us another way. */ }
  return c;
}

function connect(r: Row, auth?: SignIn): Promise<Conn> {
  const going = conns.get(r.id);
  if (going) return going;
  const p = open(r, auth).then((c) => {
    if (conns.get(r.id) !== p) { void c.close(); throw new AppError("The tool server was changed while it was starting."); }
    problems.delete(r.id);
    ready.set(r.id, c);
    c.client.onclose = () => { if (ready.get(r.id) === c) { ready.delete(r.id); conns.delete(r.id); announce("mcp"); } };
    announce("mcp");
    return c;
  });
  conns.set(r.id, p);
  p.catch((e) => {
    if (conns.get(r.id) !== p) return;
    conns.delete(r.id);
    problems.set(r.id, e instanceof UnauthorizedError ? { text: "This service needs you to sign in.", signIn: true } : { text: plainError(e) });
    announce("mcp");
  });
  return p;
}
const plainError = (e: unknown) => {
  const t = errText(e);
  if (/dynamic client registration|registration/i.test(t)) return "This service doesn't let programs register themselves. Create an app on its developer page, then add the client ID here.";
  if (/fetch failed|ENOTFOUND|ECONNREFUSED/i.test(t)) return "Nothing answers at that address.";
  if (/ENOENT/.test(t)) return "The program couldn't be found. Check the command.";
  return t.slice(0, 700);
};

const recent = new Map<string, number>();
/** Connects what may be used now. A server that just failed isn't tried again for every message. */
async function live(p: Policy = policy()) {
  const able = rows().filter((r) => r.enabled && !blocked(r, p) && !(problems.has(r.id) && Date.now() - (recent.get(r.id) || 0) < 60000));
  // A slow server must not hold up a chat, so it joins when it is ready.
  await Promise.all(able.map((r) => { if (!conns.has(r.id)) recent.set(r.id, Date.now()); return Promise.race([connect(r).catch(() => {}), new Promise((ok) => setTimeout(ok, 15000).unref())]); }));
  return able.flatMap((r) => { const c = ready.get(r.id); return c ? [{ r, c }] : []; });
}

const slug = (s: string, n: number) => s.replace(/\W+/g, "_").replace(/^_+|_+$/g, "").slice(0, n) || "server";
/** The one place that lists the tools of tool servers. */
export async function mcpTools(): Promise<ToolSpec[]> {
  const on = await live(), used = new Set<string>(), out: ToolSpec[] = [];
  for (const { r, c } of on) for (const t of c.tools) {
    if (r.off?.includes(t.name)) continue;
    let name = `${slug(r.name, 20)}__${slug(t.name, 40)}`;
    for (let i = 2; used.has(name); i++) name = `${name.slice(0, 60)}_${i}`;
    used.add(name);
    out.push({ name, label: `${r.name}: ${t.title || t.annotations?.title || t.name}`, kind: "mcp", description: String(t.description || t.title || t.name).slice(0, 1200), parameters: t.inputSchema?.type === "object" ? t.inputSchema : { type: "object", properties: {} }, server: r.id, remote: t.name, online: isOnline(r) || !!r.web, destructive: t.annotations?.destructiveHint === true });
  }
  const files = on.filter(({ c }) => c.resources.length);
  if (files.length) {
    const server = { type: "string", description: "Which tool server", enum: files.map(({ r }) => r.name) }, online = files.some(({ r }) => isOnline(r));
    out.push({ name: "list_resources", label: "List what tool servers offer", kind: "mcp", description: "List the files and other items that a tool server offers for reading.", parameters: { type: "object", properties: { server }, required: ["server"] }, server: "*", remote: "list_resources", online },
      { name: "read_resource", label: "Read from a tool server", kind: "mcp", description: "Read one item from list_resources.", parameters: { type: "object", properties: { server, uri: { type: "string", description: "The item's address, exactly as listed" } }, required: ["server", "uri"] }, server: "*", remote: "read_resource", online });
  }
  return out;
}

/** Turns what a server sent into text for the model, and keeps pictures and sound for the person. */
function unwrap(content: any[], ctx: CallContext) {
  const text: string[] = [];
  const keep = (data: string, mime: string, name = "") => { if (!playable(mime)) return `[A file of the type ${mime}]`; const m = saveMedia(Buffer.from(data, "base64"), mime, name); ctx.attach?.(m); return `[The user can see this ${m.type}${name ? `: ${name}` : ""}]`; };
  for (const c of content || []) {
    if (c.type === "text") text.push(c.text);
    else if (c.type === "image" || c.type === "audio") text.push(keep(c.data, c.mimeType));
    else if (c.type === "resource_link") { if (/^https?:/.test(c.uri)) ctx.attach?.({ type: "link", url: c.uri, name: c.title || c.name || c.uri }); text.push(`${c.title || c.name || "Item"}: ${c.uri}${c.description ? `\n${c.description}` : ""}`); }
    else if (c.type === "resource") text.push(c.resource.text ?? keep(c.resource.blob || "", c.resource.mimeType || "", c.resource.uri));
    else text.push(`[${c.type}]`);
  }
  return text.join("\n");
}

export async function callMcp(id: string, name: string, args: any, ctx: CallContext): Promise<string> {
  const r = id === "*" ? rows().find((x) => x.name === args?.server) : find(id);
  if (!r) throw new AppError(`There is no tool server called ${args?.server}.`);
  const why = blocked(r);
  if (why) throw new AppError(why === "web" ? "The user has web access turned off, so online tool servers can't be used." : `${r.name} runs on this computer and needs whole computer access, which the user hasn't given.`);
  return guarded(need(r), ctx.signal, async (signal) => {
    const c = await connect(r), x = c.client as any;
    const mine: Call = { ctx, folders: folders() };
    c.calls.push(mine);
    const now = JSON.stringify(shared(c.calls));
    if (!isOnline(r) && (c.told ?? "") !== now) { c.told = now; await x.sendRootsListChanged?.().catch(() => {}); }
    try {
      if (id === "*") {
        if (name === "list_resources") return c.resources.map((q) => `${q.title || q.name}: ${q.uri}${q.description ? `\n  ${q.description}` : ""}`).join("\n") || "Nothing is offered right now.";
        const out = await x.readResource({ uri: String(args.uri) }, { signal, timeout: 120000 });
        return unwrap(out.contents.map((resource: any) => ({ type: "resource", resource })), ctx);
      }
      const out = await x.callTool({ name, arguments: args }, { signal, timeout: 300000, maxTotalTimeout: 1800000, resetTimeoutOnProgress: true, onprogress: (g: any) => ctx.note?.(g.message || (g.total ? `${Math.round((g.progress / g.total) * 100)}% done` : "Working")) });
      let text = unwrap(out.content, ctx);
      if (out.structuredContent !== undefined && !text.trim()) text = JSON.stringify(out.structuredContent, null, 1);
      if (out.isError) throw new AppError(text || "The tool reported an error.");
      return text || "Done. The tool returned nothing.";
    } catch (e) {
      if (e instanceof UnauthorizedError) { await drop(r.id); problems.set(r.id, { text: "Your sign-in has ended. Sign in again.", signIn: true }); announce("mcp"); throw new AppError(`The user needs to sign in to ${r.name} again on the Tools page.`); }
      throw e;
    } finally { c.calls.splice(c.calls.indexOf(mine), 1); }
  });
}

export async function mcpList() {
  void live(settings());
  await new Promise((ok) => setTimeout(ok, 20));
  return rows().map((r) => {
    const c = ready.get(r.id), problem = problems.get(r.id), why = blocked(r, settings());
    return {
      ...r, off: r.off || [], online: isOnline(r), account: !!secretGet(`mcp-auth:${r.id}`), keys: Object.keys(JSON.parse(secretGet(`mcp:${r.id}`) || "{}")),
      state: !r.enabled ? "off" : why ? `needs-${why}` : c ? "ready" : problem?.signIn ? "sign-in" : problem ? "failed" : "starting",
      tools: c?.tools.map((t) => ({ name: t.name, title: t.title || t.annotations?.title || t.name, about: String(t.description || "").slice(0, 300), looks: t.annotations?.readOnlyHint === true })) || [],
      prompts: c?.prompts.length || 0, resources: c?.resources.length || 0, note: notes.get(r.id), error: r.enabled && !why && !problem?.signIn ? problem?.text : undefined, about: c?.client.getInstructions()?.slice(0, 600),
    };
  });
}

async function drop(id: string) {
  const p = conns.get(id);
  conns.delete(id); ready.delete(id); problems.delete(id); recent.delete(id);
  await Promise.race([p?.then((c) => c.close()).catch(() => {}), new Promise((ok) => setTimeout(ok, 3000).unref())]);
}
/** Closes servers that the settings no longer permit. */
export async function recheckMcp() {
  await Promise.all(rows().filter((r) => conns.has(r.id) && blocked(r, settings())).map((r) => drop(r.id)));
  for (const c of ready.values()) (c.client as any).sendRootsListChanged?.().catch?.(() => {});
  announce("mcp");
}

export async function saveMcp(b: Partial<Row> & { secrets?: Record<string, string>; clientSecret?: string }) {
  const old = b.id ? find(b.id) : null, r = { ...old, ...b };
  if (!r.name?.trim() || !r.target?.trim()) throw new AppError("Give the server a name and an address or command.");
  if (rows().some((x) => x.id !== b.id && x.name.toLowerCase() === r.name!.trim().toLowerCase())) throw new AppError("Another tool server has that name.");
  const type = r.type === "url" ? "url" : "command", target = r.target.trim();
  if (type === "url") checkAddress(target);
  const id = b.id || newId(), config: Config = { type, target, web: r.web === true || undefined, everywhere: old ? r.everywhere !== false : b.everywhere === true, off: Array.isArray(r.off) ? r.off.map(String) : [], clientId: r.clientId?.trim() || undefined, bundle: r.bundle };
  const same = old && old.target === target && old.type === type && !b.secrets && old.clientId === config.clientId && old.enabled === (r.enabled !== false) && old.name === r.name.trim();
  if (!same) await drop(id);
  const moved = old && (old.target !== target || old.type !== type || old.bundle !== config.bundle);
  db.exec("BEGIN");
  try {
    db.prepare("INSERT INTO mcp VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, config=excluded.config, enabled=excluded.enabled").run(id, r.name.trim(), JSON.stringify(config), r.enabled === false ? 0 : 1);
    // Drop the old destination's saved keys even when given session-only replacements.
    if (moved) secretSet(`mcp:${id}`, "");
    if (old && (moved || old.clientId !== config.clientId)) {
      secretSet(`mcp-auth:${id}`, "");
      secretSet(`mcp-client:${id}`, "");
    }
    if (b.secrets) secretSet(`mcp:${id}`, Object.keys(b.secrets).length ? JSON.stringify(b.secrets) : "");
    if (b.clientSecret !== undefined) secretSet(`mcp-client:${id}`, b.clientSecret);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  announce("mcp");
  return { id };
}
export async function deleteMcp(id: string) {
  await drop(id);
  const { bundle } = rows().find((r) => r.id === id) || {};
  db.prepare("DELETE FROM mcp WHERE id=?").run(id);
  for (const k of ["mcp", "mcp-auth", "mcp-client"]) secretSet(`${k}:${id}`, "");
  if (bundle) try { dropBundle(bundle); } catch { /* Windows can hold a file for a moment. The next bundle to be opened clears it. */ }
  announce("mcp");
}
/** Adds a server that came as one file, or changes its answers. */
export async function saveBundle(bundle: string, b: { name?: string; values?: Record<string, string>; everywhere?: boolean; web?: boolean }) {
  const old = rows().find((r) => r.bundle === bundle), saved = old ? JSON.parse(secretGet(`mcp:${old.id}`) || "{}") : {};
  const { name, version } = bundleAbout(bundle), secrets = bundleValues(bundle, b.values || {}, saved);
  return saveMcp({ id: old?.id, name: b.name || name, type: "command", target: [name, version].filter(Boolean).join(" "), secrets, everywhere: b.everywhere === true, web: b.web === true, bundle });
}
export async function retryMcp(id: string) { find(id); await drop(id); announce("mcp"); }

/** Reads the settings file format that other apps use: {"mcpServers": {"name": {"command", "args", "env"} or {"url", "headers"}}}. */
export async function importMcp(text: string) {
  let j: any;
  try { j = JSON.parse(text); } catch { throw new AppError("That isn't valid JSON. Paste the whole block, including the outer brackets."); }
  const list = Object.entries<any>(j.mcpServers || j.servers || j.mcp?.servers || (j.command || j.url ? { server: j } : j)).filter(([, v]) => v && (v.command || v.url || v.serverUrl));
  if (!list.length) throw new AppError("There are no tool servers in that text.");
  const quote = (s: string) => (/[\s"']/.test(s) ? (s.includes('"') ? `'${s}'` : `"${s}"`) : s);
  const taken = new Set(rows().map((r) => r.name.toLowerCase())), added: string[] = [];
  for (const [key, v] of list) {
    let name = key;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${key} ${i}`;
    taken.add(name.toLowerCase());
    const url = v.url || v.serverUrl;
    await saveMcp({ name, type: url ? "url" : "command", target: url || [v.command, ...(v.args || [])].map(String).map(quote).join(" "), secrets: Object.fromEntries(Object.entries({ ...(url ? v.headers : v.env) }).map(([k, x]) => [k, String(x)])), enabled: v.disabled !== true });
    added.push(name);
  }
  return { added };
}

// Signing in happens in the person's own browser, which comes back to a small page on this computer.
let waiting: { close: () => void } | null = null;
export async function signIn(id: string) {
  const r = find(id);
  if (!isOnline(r)) throw new AppError("Only online tool servers have a sign-in.");
  if (blocked(r, settings())) throw new AppError("Turn on web access first.");
  waiting?.close();
  await drop(id);
  let answer: (u: URLSearchParams) => void = () => {};
  const back = new Promise<URLSearchParams>((ok) => { answer = ok; });
  const server = http.createServer((q, res) => {
    const u = URL.parse(q.url || "/", "http://127.0.0.1");
    if (u?.pathname !== "/callback") { res.statusCode = 404; return void res.end(); }
    const good = auth.checks(u.searchParams);
    res.writeHead(good ? 200 : 400, { "content-type": "text/html; charset=utf-8" });
    res.end(signInPage(good ? (u.searchParams.has("code") ? `You're signed in to ${r.name}` : "The sign-in was cancelled") : "This sign-in link has expired", good ? "You can close this tab and go back to LocAI." : "Start again from LocAI."));
    if (good) answer(u.searchParams);
  });
  let port = 0;
  for (const p of [41951, 41952, 41953, 41954]) if (await new Promise<boolean>((ok) => { server.once("error", () => ok(false)); server.listen(p, "127.0.0.1", () => ok(true)); })) { port = p; break; }
  if (!port) throw new AppError("LocAI couldn't open the page that a sign-in returns to. Restart the computer and try again.");
  const auth = new SignIn(id, r.clientId, port);
  const done = () => { server.close(); server.closeAllConnections(); clearTimeout(limit); if (waiting === me) waiting = null; };
  const me = (waiting = { close: done }), limit = setTimeout(done, 600000);
  limit.unref();
  try { await connect(r, auth); done(); return { done: true }; } catch (e) {
    if (!(e instanceof UnauthorizedError) || !auth.address) { done(); throw new AppError(plainError(e)); }
  }
  void back.then(async (params) => {
    try {
      if (!params.has("code")) throw new AppError(`The sign-in was cancelled. ${params.get("error_description") || ""}`.trim());
      await new StreamableHTTPClientTransport(new URL(r.target), { authProvider: auth }).finishAuth(params);
      // A page that lists the servers may have tried again meanwhile, and that connection doesn't have the sign-in.
      await drop(id);
      await connect(r);
    } catch (e) { problems.set(id, { text: errText(e), signIn: true }); announce("mcp"); } finally { setTimeout(done, 500).unref(); }
  });
  return { url: auth.address };
}
export async function signOut(id: string) { await drop(id); secretSet(`mcp-auth:${id}`, ""); announce("mcp"); }

// Prompts and items that the person picks in the message box.
export async function mcpOffers() {
  const on = await live(settings());
  return {
    prompts: on.flatMap(({ r, c }) => c.prompts.map((p) => ({ server: r.id, from: r.name, name: p.name, title: p.title || p.name, about: p.description || "", args: p.arguments || [] }))),
    resources: on.flatMap(({ r, c }) => c.resources.slice(0, 200).map((p) => ({ server: r.id, from: r.name, uri: p.uri, title: p.title || p.name, about: p.description || "" }))),
  };
}
async function use(id: string) { const r = find(id); if (blocked(r, settings())) throw new AppError("Your access settings don't allow this tool server right now."); return (await connect(r)).client as any; }
export async function mcpPrompt(b: { server: string; name: string; args?: Record<string, string> }) {
  const out = await (await use(b.server)).getPrompt({ name: b.name, arguments: b.args || {} });
  return { text: out.messages.map((m: any) => unwrap([m.content], { signal: AbortSignal.timeout(1) })).join("\n\n") };
}
/** Returns an item as an attachment, in the shape the message box uses for files. */
export async function mcpResource(b: { server: string; uri: string }) {
  const c = (await (await use(b.server)).readResource({ uri: b.uri })).contents[0];
  if (!c) throw new AppError("The tool server returned nothing.");
  const name = decodeURIComponent(b.uri.split("/").pop() || "item");
  return { name: c.text === undefined || /\.\w+$/.test(name) ? name : `${name}.txt`, type: c.text === undefined ? c.mimeType || "application/octet-stream" : "text/plain", data: c.text === undefined ? c.blob : Buffer.from(c.text).toString("base64") };
}
export const closeMcp = () => { waiting?.close(); return Promise.all([...conns.keys()].map(drop)); };
