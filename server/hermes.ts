// Hermes Agent by Nous Research (MIT), a second way for agents to work. It writes skills from what it learned and improves them.
// It is a separate program with its own Python. It gets one model and the tools that LocAI hands it, and nothing else:
// every tool call comes back here to be checked, and its only address is a door on this computer that opens for one answer.
import { randomBytes } from "node:crypto";
import { AsyncResource } from "node:async_hooks";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { joinUsers } from "./chat.ts";
import { AppError, announce, dataDir, dir, errText, exe, isWin, kvGet, kvSet, sleep } from "./core.ts";
import { fetchFile } from "./downloads.ts";
import { space } from "./drives.ts";
import { contextOf, isLoaded, loadModel } from "./engine.ts";
import { findModel } from "./models.ts";
import { listen, readBody, sendJson } from "./http.ts";
import { addLog, createJob, getJob, killTree, listJobs, patchJob, runLines, track } from "./jobs.ts";
import { parseRef, refName, stream, type Sampling } from "./llm.ts";
import { ensureUv, workerFile } from "./python.ts";
import { importFolder, parseSkill } from "./skills.ts";

// One fixed version, because LocAI works with its inside. Its own lock file fixes every library, with checksums.
export const HERMES = { tag: "1.1.1", commit: "4f19896848cf7d09d934ec99c12f1c2e6c7de6ec" };
const SOURCE = process.env.LOCAI_HERMES_SOURCE || `https://codeload.github.com/NousResearch/hermes-agent/tar.gz/${HERMES.commit}`;
/** Its app, website, tests and add-ons. LocAI uses none of them, and they are most of the download. */
const unused = ["apps", "assets", "contributors", "docker", "docs", "evals", "nix", "optional-skills", "plugin-catalog", "skills", "tests", "tests-js", "ui-tui", "web", "website", ".github"];
/** Hermes refuses to work with less, because its instructions and skills need the room. */
export const ROOM = 64000;
const WANT = 65536;
/** A model that already has the room keeps the size it has, because loading it again would take a while. */
const roomy = (id: string) => ((contextOf(id) || 0) >= ROOM ? {} : { contextSize: WANT });

interface Installed { tag: string; folder: string }
const pythonIn = (folder: string) => path.join(folder, "env", isWin ? "Scripts" : "bin", exe("python"));
/** Tests put a stand-in here, as a command line in JSON. */
const standIn = (): string[] | null => (process.env.LOCAI_HERMES_STANDIN ? JSON.parse(process.env.LOCAI_HERMES_STANDIN) : null);
export const hermesInfo = () => { if (standIn()) return { tag: "test", folder: "" }; const h = kvGet<Installed | null>("hermes", null); return h && fs.existsSync(pythonIn(h.folder)) ? h : null; };

let installing = false;
export function installHermes() {
  if (installing) throw new AppError("Hermes is already installing.");
  if (working.size) throw new AppError("An agent is working with Hermes. Wait until it is done.");
  installing = true;
  const job = createJob("hermes", "Install Hermes", {}, { phase: "Downloading" });
  void (async () => {
    const log = (l: string) => addLog(job.id, l), old = hermesInfo(), folder = path.join(dir("hermes"), `${HERMES.tag}-${Date.now().toString(36)}`), tmp = dir("hermes", "downloads");
    try {
      const name = `hermes-${HERMES.commit.slice(0, 12)}.tar.gz`;
      let got = 0, last = 0;
      const show = (phase: string) => patchJob(job.id, { state: { phase, received: got, total: 0 } });
      await fetchFile({ url: SOURCE, name, size: 0 }, tmp, new AbortController().signal, (n) => { got += n; if (Date.now() - last > 300) { last = Date.now(); show("Downloading"); } }, () => show("Reconnecting"));
      show("Unpacking");
      const app = path.join(folder, "app"), top = `hermes-agent-${HERMES.commit}`;
      fs.mkdirSync(app, { recursive: true });
      const tar = isWin ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
      // Only what is needed is written, which also keeps the paths short enough for Windows.
      try { await runLines(tar, [...unused.map((d) => `--exclude=${top}/${d}`), "--strip-components=1", "-xzf", path.join(tmp, name), "-C", app], { jobId: job.id }); } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
      if (!fs.existsSync(path.join(app, "run_agent.py")) || !fs.existsSync(path.join(app, "uv.lock"))) { fs.rmSync(tmp, { recursive: true, force: true }); throw new AppError("The download doesn't contain Hermes."); }
      show("Getting its Python and libraries");
      const uv = await ensureUv(log);
      // Its libraries come from its lock file, so nobody gets a version that Hermes wasn't tested with.
      await runLines(uv, ["sync", "--frozen", "--no-dev", "--managed-python", "--python", "3.14"], { cwd: app, onLine: log, jobId: job.id, env: { UV_PROJECT_ENVIRONMENT: path.join(folder, "env"), UV_CACHE_DIR: dir("python", "cache"), UV_PYTHON_INSTALL_DIR: dir("python", "runtime"), UV_NO_CONFIG: "1" } });
      show("Checking it works");
      const check = dir("hermes", "check");
      configure(check, "local", "http://127.0.0.1:9/v1", WANT, false);
      await runLines(pythonIn(folder), [workerFile("hermes.py"), "--check", app], { cwd: check, onLine: log, jobId: job.id, env: ownEnv(check) });
      kvSet("hermes", { tag: HERMES.tag, folder });
      fs.rmSync(tmp, { recursive: true, force: true });
      if (old?.folder) fs.rmSync(old.folder, { recursive: true, force: true, maxRetries: 3 });
      patchJob(job.id, { status: "done", state: { phase: "Installed", tag: HERMES.tag } });
    } catch (e) {
      try { fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 }); } catch { /* The next install uses another folder. */ }
      patchJob(job.id, { status: "failed", error: errText(e) });
    } finally { installing = false; announce("hermes"); }
  })();
  return getJob(job.id);
}

// Like Magnitude, everybody gets it without asking, and a newer LocAI brings the version it was made for.
const WAITS = [10_000, 5 * 60_000, 30 * 60_000, 60 * 60_000];
let next: NodeJS.Timeout | undefined, times = 0;
export function bringHermes() {
  if (SOURCE === "none" || standIn() || hermesInfo()?.tag === HERMES.tag) return;
  times = 0;
  const later = () => { next = setTimeout(() => void go(), WAITS[times]); next.unref(); };
  const go = async () => {
    next = undefined;
    if (hermesInfo()?.tag === HERMES.tag) return;
    if (installing || working.size || (space()?.free ?? Infinity) < 3e9) return ++times < WAITS.length ? later() : announce("hermes");
    const id = installHermes().id;
    while (installing) await sleep(500);
    try { if (getJob(id).status !== "done" && ++times < WAITS.length) later(); } catch { /* LocAI is closing. */ }
  };
  later();
}
export function hermesState() {
  const job = listJobs("hermes")[0];
  return { installed: hermesInfo(), soon: !!next && times === 0 && !hermesInfo(), job: job && (job.status === "running" || job.status === "failed") ? { status: job.status, state: job.state, error: job.error } : null };
}

// ---- The door to the model. Each answer gets a key of its own, and it stops working when the answer is over.
interface Pass { over: () => boolean; model: string; sampling?: Sampling; thinking?: boolean; signal: AbortSignal; count: (r: { input?: number; output?: number; speed?: number }) => void }
const passes = new Map<string, Pass>();
let door: Promise<{ server: http.Server; port: number }> | null = null;
const openDoor = () => (door ??= (async () => {
  const server = http.createServer((q, r) => void letIn(q, r).catch((e) => { if (!r.headersSent) sendJson(r, 500, { error: { message: errText(e) } }); else r.end(); }));
  return { server, port: await listen(server, 0, "127.0.0.1") };
})().catch((e) => { door = null; throw e; }));
/** Many models refuse several calls in one message, and pictures in a tool's result. */
function plain(list: any[]) {
  const out: any[] = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i], calls = m.role === "assistant" ? m.tool_calls || [] : [];
    if (!calls.length) { out.push(m); continue; }
    const pictures: any[] = [];
    calls.forEach((c: any, n: number) => {
      out.push({ ...m, content: n ? "" : m.content ?? "", ...(n ? { reasoning_content: undefined } : {}), tool_calls: [c] });
      const at = list.findIndex((x, k) => k > i && x.role === "tool" && x.tool_call_id === c.id), text = at < 0 ? "This call was stopped before it finished." : list[at].content;
      if (Array.isArray(text)) pictures.push(...text.filter((p) => p.type === "image_url"));
      out.push({ role: "tool", tool_call_id: c.id, content: Array.isArray(text) ? text.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n") : text });
    });
    while (list[i + 1]?.role === "tool") i++;
    if (pictures.length) out.push({ role: "user", content: [...pictures, { type: "text", text: pictures.length > 1 ? "These are the pictures from the tools." : "This is the picture from the tool." }] });
  }
  return joinUsers(out);
}
async function letIn(q: http.IncomingMessage, r: http.ServerResponse) {
  const pass = passes.get(String(q.headers.authorization || "").replace(/^Bearer /, ""));
  if (!pass || !/^127\.0\.0\.1:\d+$/.test(q.headers.host || "") || q.headers.origin) return sendJson(r, 401, { error: { message: "This key isn't valid." } });
  if (q.method !== "POST" || q.url !== "/v1/chat/completions") return sendJson(r, 404, { error: { message: "There is nothing at this address." } });
  const id = parseRef(pass.model).id;
  // Looking back at finished work must not push out a model that somebody uses now.
  if (pass.over() && !isLoaded(id)) return sendJson(r, 400, { error: { message: "The model isn't loaded any more." } });
  const b = JSON.parse((await readBody(q, 200e6)).toString()), gone = new AbortController();
  r.on("close", () => gone.abort());
  const base = { id: `chatcmpl-${randomBytes(6).toString("hex")}`, created: Math.floor(Date.now() / 1000), model: b.model };
  const send = (delta: any, finish_reason: string | null = null, usage?: any) => {
    if (!r.headersSent) r.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
    r.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: usage ? [] : [{ index: 0, delta, finish_reason }], ...(usage ? { usage } : {}) })}\n\n`);
  };
  // A long chat takes minutes to read in. Until then a word now and then shows that the model is still there.
  const beat = b.stream ? setInterval(() => { if (!r.headersSent) r.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" }); r.write(": \n\n"); }, 20000) : undefined;
  try {
    const res = await stream({
      model: pass.model, messages: plain(b.messages), tools: b.tools, thinking: pass.thinking, load: roomy(id), signal: AbortSignal.any([pass.signal, gone.signal]),
      sampling: { ...pass.sampling, ...(b.max_tokens > 0 ? { max_tokens: b.max_tokens } : {}) }, schema: b.response_format?.json_schema?.schema,
    }, (d) => { if (b.stream) send(d.reasoning ? { reasoning_content: d.reasoning } : { content: d.text }); });
    pass.count(res);
    const calls = res.calls.map((c, index) => ({ index, id: c.id, type: "function", function: { name: c.name, arguments: c.args || "{}" } })), usage = { prompt_tokens: res.input || 0, completion_tokens: res.output || 0, total_tokens: (res.input || 0) + (res.output || 0) };
    const finish = calls.length ? "tool_calls" : res.finish === "length" ? "length" : "stop";
    if (!b.stream) return sendJson(r, 200, { ...base, object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: res.text, ...(res.reasoning ? { reasoning_content: res.reasoning } : {}), ...(calls.length ? { tool_calls: calls.map(({ index, ...c }) => c) } : {}) }, finish_reason: finish }], usage });
    if (calls.length) send({ tool_calls: calls });
    send({}, finish);
    send(null, null, usage);
    r.end("data: [DONE]\n\n");
  } catch (e) {
    // Hermes makes room by itself when it is told in these words that a chat is too long.
    const long = /longer than the model's context/.test(errText(e)), error = { message: long ? "This model's maximum context length was exceeded. Please reduce the length of the messages." : errText(e), type: "invalid_request_error", code: long ? "context_length_exceeded" : "locai" };
    if (!r.headersSent) return sendJson(r, e instanceof AppError && e.status < 500 || long ? 400 : 502, { error });
    r.end(`data: ${JSON.stringify({ error })}\n\n`);
  } finally { clearInterval(beat); }
}

/** A clean start for its Python: none of the person's keys, none of a Hermes they installed themselves, and no way to the internet. */
function ownEnv(home: string): NodeJS.ProcessEnv {
  const keep = ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "windir", "ComSpec", "PATHEXT", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL", "TZ", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"];
  const nowhere = "http://127.0.0.1:9";
  return {
    ...Object.fromEntries(keep.flatMap((k) => (process.env[k] === undefined ? [] : [[k, process.env[k]]]))), HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, HERMES_HOME: home, HERMES_API_TIMEOUT: "86400", HERMES_STREAM_READ_TIMEOUT: "86400", PYTHONUTF8: "1", PYTHONUNBUFFERED: "1",
    HTTP_PROXY: nowhere, HTTPS_PROXY: nowhere, ALL_PROXY: nowhere, http_proxy: nowhere, https_proxy: nowhere, all_proxy: nowhere, NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1",
  };
}

function configure(home: string, model: string, base: string, context: number, sees: boolean) {
  // JSON is YAML too. The rest of Hermes stays at its usual settings.
  fs.writeFileSync(path.join(home, "config.yaml"), JSON.stringify({ model: { default: model, provider: "custom", base_url: base, context_length: context, supports_vision: sees }, tools: { tool_search: { enabled: "off" } }, skills: { inline_shell: false, creation_nudge_interval: REVIEW }, curator: { enabled: false }, updates: { check: false }, model_catalog: { enabled: false },
    // Its log would keep the start of every message, also of chats that the person deletes.
    logging: { level: "WARNING" },
    // LocAI stops work that takes too long. A person may need an hour to answer a question, and a model on a slow computer long to read.
    agent: { local_stream_stale_timeout: 86400, turn_liveness: { timeout_s: 0 } }, timeouts: { tools: { concurrent_batch: 0, sequential_call: 0 } }, compression: { context_timeout_seconds: 0 }, auxiliary: { compression: { timeout: 3600 } },
  }));
}

// ---- One answer
const homeOf = (agent: string) => path.join(dataDir, "hermes", "agents", agent);
export interface Work {
  agent: string; name: string; session: string; model: string; sees: boolean; sampling?: Sampling; thinking?: boolean; rounds: number; signal: AbortSignal;
  /** The chat so far in the usual format. The last message is the one to answer. */
  messages: any[]; system: string; tools(): Promise<any[]>;
  call(name: string, args: string): Promise<{ text: string; pictures?: string[] }>;
  text(t: string): void; think(t: string): void;
  /** A step that Hermes took by itself, such as reading a skill. It is over once there is a result. */
  own(id: string, name: string, args: any, result?: string): void;
}
interface Going { child: ChildProcess; over: boolean }
/** Every Hermes that runs now, by agent. One that is over is still looking back at the work. */
const working = new Map<string, Set<Going>>();
const sinceKey = (agent: string) => `hermesSince:${agent}`;
/** Hermes looks back after this many steps with tools. */
const REVIEW = 10;
/** Ends it for one agent. Without all, only what is looking back at finished work. */
export function stopHermes(agent: string, all = true) { for (const g of working.get(agent) || []) if (all || g.over) killTree(g.child); }

export async function runHermes(w: Work): Promise<{ input: number; output: number; speed?: number; error?: string; stopped?: string }> {
  const info = hermesInfo();
  if (!info) throw new AppError(installing || next ? "Hermes is still being installed. Try again in a few minutes." : "Hermes isn't installed. You can install it under Settings, Engine, or let LocAI run this agent under Setup.");
  // Somebody wants an answer now, so looking back at the last one ends. It is made up for after a later answer.
  stopHermes(w.agent, false);
  const small = (n: number) => new AppError(`Hermes needs a model that can keep ${ROOM.toLocaleString("en")} tokens in mind, and ${refName(w.model)} has room for ${n.toLocaleString("en")}. Choose another model for this agent, or let LocAI run it under Setup.`);
  const { id } = parseRef(w.model), most = findModel(id).info?.context;
  if (most && most < ROOM) throw small(most);
  const l = await loadModel(id, roomy(id));
  w.signal.throwIfAborted();
  if (l.context && l.context < ROOM) throw small(l.context);
  const home = homeOf(w.agent), { port } = await openDoor(), key = randomBytes(24).toString("hex"), base = `http://127.0.0.1:${port}/v1`, over = new AbortController();
  fs.mkdirSync(home, { recursive: true });
  configure(home, refName(w.model), base, l.context || WANT, w.sees);
  fs.writeFileSync(path.join(home, "SOUL.md"), `You are ${w.name}, an agent on the user's own computer. You work inside LocAI and run on Hermes Agent by Nous Research. Be direct and plain, and say so when something didn't work.\n`);
  let output = 0, speed: number | undefined, input = 0;
  const tools = await w.tools(), last = w.messages.at(-1);
  const cmd = standIn() || [pythonIn(info.folder), workerFile("hermes.py")];
  const child = track(spawn(cmd[0], cmd.slice(1), { cwd: home, env: standIn() ? process.env : ownEnv(home), windowsHide: true, detached: !isWin, stdio: ["pipe", "pipe", "pipe"] }));
  const me: Going = { child, over: false }, mine = working.get(w.agent) || new Set<Going>(), log: string[] = [];
  mine.add(me); working.set(w.agent, mine);
  passes.set(key, { over: () => me.over, model: w.model, sampling: w.sampling, thinking: w.thinking, signal: over.signal, count: (r) => { if (me.over) return; output += r.output || 0; input = r.input || input; speed = r.speed || speed; } });
  const tell = (m: unknown) => { if (child.stdin!.writable) child.stdin!.write(`${JSON.stringify(m)}\n`); };
  child.stdin!.on("error", () => {});
  child.stderr!.setEncoding("utf8").on("data", (d: string) => { log.push(...d.split(/\r?\n/).filter(Boolean)); if (log.length > 300) log.splice(0, 150); });
  const stop = () => killTree(child);
  w.signal.addEventListener("abort", stop, { once: true });
  const known = new Set(tools.map((t) => t.function.name));
  let line = Promise.resolve();
  // One at a time, so that a later call can rely on what an earlier one changed.
  // What an agent may do goes with the answer, so calls have to be looked at as a part of it.
  const handle = AsyncResource.bind((m: any) => { line = line.then(async () => {
    if (me.over) return tell({ id: m.id, text: "The work is over, so this wasn't done." });
    let got: { text: string; pictures?: string[] };
    try { got = await w.call(m.name, typeof m.args === "string" ? m.args : JSON.stringify(m.args)); } catch (e) { got = { text: errText(e) }; }
    // Some tools show up only once a search found them, or once the work needs them.
    const more = w.signal.aborted ? [] : (await w.tools()).filter((t) => !known.has(t.function.name));
    more.forEach((t) => known.add(t.function.name));
    tell({ id: m.id, ...got, tools: more });
  }).catch(() => {}); });
  try {
    return await new Promise((ok, bad) => {
      let rest = "";
      const read = (m: any) => {
        if (m.type === "call") handle(m);
        else if (m.type === "learned") { kvSet(sinceKey(w.agent), m.since); announce("agents"); }
        else if (me.over) return;
        else if (m.type === "text") w.text(m.text);
        else if (m.type === "think") w.think(m.text);
        else if (m.type === "own") w.own(m.id, m.name, m.args);
        else if (m.type === "owned") w.own(m.id, "", null, m.result);
        else if (m.type === "broken") bad(new AppError(`Hermes stopped with an error. ${m.error}`));
        else if (m.type === "end") {
          me.over = true;
          // If it is cut off while looking back, the next answer starts with a full count and so with another look.
          if (m.reviewing) kvSet(sinceKey(w.agent), REVIEW);
          const error = m.failed ? m.error || m.text || "The model gave no answer." : "";
          ok({ input: m.input || input, output, speed, ...(error ? { error } : {}), ...(/max_iterations|budget/.test(m.why) ? { stopped: m.why } : {}) });
        }
      };
      child.stdout!.setEncoding("utf8").on("data", (d: string) => { const ls = (rest + d).split("\n"); rest = ls.pop()!; for (const x of ls) if (x.trim()) try { read(JSON.parse(x)); } catch (e) { console.error(errText(e)); } });
      child.once("error", (e) => bad(new AppError(`Hermes couldn't start. ${e.message}`)));
      child.once("close", () => {
        over.abort(); passes.delete(key); mine.delete(me); if (!mine.size) working.delete(w.agent);
        bad(w.signal.aborted ? w.signal.reason : new AppError(`Hermes stopped unexpectedly. ${log.at(-1) || ""}`));
      });
      tell({
        app: path.join(info.folder, "app"), base, key, model: refName(w.model), rounds: w.rounds, session: w.session, thinking: w.thinking !== false, since: kvGet(sinceKey(w.agent), 0),
        tools, system: w.system, history: w.messages.slice(0, -1), text: last?.content ?? "",
      });
      // Looking back must not go on for ever on a slow computer.
      const long = setInterval(() => { if (me.over && Date.now() - at > 20 * 60000) stop(); else if (!me.over) at = Date.now(); }, 5000);
      let at = Date.now();
      child.once("close", () => clearInterval(long));
    });
  } catch (e) { stop(); throw e; } finally { w.signal.removeEventListener("abort", stop); }
}
export async function closeHermes() {
  clearTimeout(next); next = undefined;
  for (const a of [...working.keys()]) stopHermes(a);
  const d = await door?.catch(() => null);
  door = null;
  d?.server.closeAllConnections(); d?.server.close();
}

// ---- The skills an agent wrote. They belong to that agent alone, until the person shares one.
export interface Learned { id: string; title: string; about: string; text: string; files: string[]; changed: number }
function find(agent: string) {
  const root = path.join(homeOf(agent), "skills"), out: (Learned & { folder: string })[] = [];
  const walk = (folder: string, depth: number) => {
    for (const e of fs.existsSync(folder) ? fs.readdirSync(folder, { withFileTypes: true }) : []) {
      if (!e.isDirectory() || e.name.startsWith(".")) continue;
      const at = path.join(folder, e.name), head = path.join(at, "SKILL.md");
      if (!fs.existsSync(head)) { if (depth < 3) walk(at, depth + 1); continue; }
      const s = parseSkill(fs.readFileSync(head, "utf8"), e.name), files = (fs.readdirSync(at, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => path.relative(at, path.join(f.parentPath, f.name)).replace(/\\/g, "/")).filter((f) => f !== "SKILL.md");
      out.push({ id: path.relative(root, at).replace(/\\/g, "/"), title: s.title, about: s.about, text: s.text, files, changed: fs.statSync(head).mtimeMs, folder: at });
    }
  };
  walk(root, 1);
  return out.sort((a, b) => b.changed - a.changed);
}
const one = (agent: string, id: string) => { const s = find(agent).find((x) => x.id === id); if (!s) throw new AppError("That skill is gone.", 404); return s; };
export const learnedSkills = (agent: string): Learned[] => find(agent).map(({ folder, ...s }) => s);
export function forgetSkill(agent: string, id: string) { const s = one(agent, id); for (const f of [s.folder, path.join(homeOf(agent), ".curator_backups")]) fs.rmSync(f, { recursive: true, force: true }); announce("agents"); }
/** Copies it to the person's own skills, where every chat and agent can use it. */
export const shareSkill = (agent: string, id: string) => importFolder(one(agent, id).folder);
/** Without all, only the skills go, and work that is going on goes on. */
export function forgetHermes(agent: string, all = true) {
  stopHermes(agent, all);
  kvSet(sinceKey(agent), 0);
  // On Windows a program that just ended can hold on to its files for a moment.
  try { for (const f of all ? [""] : ["skills", ".curator_backups"]) fs.rmSync(path.join(homeOf(agent), f), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { console.error(errText(e)); }
}
