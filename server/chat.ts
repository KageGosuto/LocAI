// Chats are trees of messages. An answer is produced by a run, which keeps going if the window closes.
import path from "node:path";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { AppError, announce, db, errText, newId, notFound, settings } from "./core.ts";
import { contextOf, isLoaded } from "./engine.ts";
import { extractText, searchDocuments } from "./knowledge.ts";
import { findModel } from "./models.ts";
import { mlxInfo } from "./mlx.ts";
import { modelSees, parseRef, refName, stream, type Sampling, type StreamResult, type ToolCall } from "./llm.ts";
import { research } from "./research.ts";
import { splitThinking } from "./thinking.ts";
import { mendArgs, parseArgs, pickTool } from "./toolcalls.ts";
import { startsFromFile } from "./maketools.ts";
import { copiesFiles } from "./sandbox.ts";
import { runHermes } from "./hermes.ts";
import { asDataUrl, dropMedia, mediaFile, saveMedia, type Media } from "./media.ts";
import { describeMemory, findProject, memoryTools, useMemory } from "./memory.ts";
import { fitting, skillParts, skillTool } from "./skills.ts";
import type { Question, Reply } from "./mcp.ts";
import { applySettings, describeAccess, guarded, logAccess, policy, withPolicy, type Policy } from "./access.ts";
import { describeGodot, planGame } from "./godot-tools.ts";
import { getProgram, programsRest } from "./programs.ts";
import { chatRests, chatTabs, update } from "./browser.ts";
import { describeBrowser, pageAddresses, pageHosts, planBrowse, shortenPage, type Known } from "./browse-tools.ts";
import { describeScreen, planScreen, screenAsks, screenRests, shortenWindow } from "./screen-tools.ts";
import { hasScene } from "./scenes.ts";
import { findProject as findBlender, projectOf as blenderOf, tie as tieBlender } from "./blender.ts";
import { describeBlender, inBlender, planBlender } from "./blender-tools.ts";
import { describeScene, sceneOf, wantsScene } from "./scene-tools.ts";
import { availableTools, narrow, needsApproval, preview, runTool, searchTools, touchesComputer, type ToolContext, type ToolSpec, type View } from "./tools.ts";

export type Part =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string; ms?: number }
  | { type: "image"; url: string; name: string }
  | { type: "file"; name: string; text: string; url?: string }
  | { type: "skill"; name: string; title: string; text: string }
  | { type: "sources"; items: { name: string; text: string }[] }
  | { type: "tool"; id: string; name: string; label: string; args: string; status: "waiting" | "running" | "done" | "failed" | "declined"; result?: string; note?: string; kind?: string; online?: boolean; media?: Media[]; view?: View; ask?: Question; once?: boolean; rest?: string;
      /** The program the call works in, when the person may allow it from now on. */
      program?: string };
export interface Message { id: string; chat: string; parent: string | null; role: "user" | "assistant"; parts: Part[]; meta: any; created: number }
export interface ChatOptions { system?: string; sampling?: Sampling; thinking?: boolean; collections?: string[]; contextSize?: number; gpuLayers?: number;
  /** The models that take part in this chat, in the order they answer, and which of them answer now. */
  models?: string[]; answering?: string[];
  /** Models answer without seeing what the others said to the same message. */
  separate?: boolean;
  /** false keeps this chat apart from the notes and the other chats. */
  memory?: boolean }

/** What changes when the one answering is an agent. agents.ts supplies it for each answer. */
export interface Host {
  id: string; model: string; options: ChatOptions; rounds: number; tools: ToolSpec[];
  /** Set when Hermes does the work instead of LocAI's own loop. */
  hermes?: string;
  /** Minutes to wait for a yes before going on without it. 0 waits as long as it takes. */
  patience: number;
  policy(): Policy;
  /** The words the person wrote for it. */
  about: string;
  system(): string;
  use(name: string, args: any): string;
  /** Whether it has ever used this computer's files. What it learned there can outlive one chat. */
  private(): boolean;
  touched(): void;
  /** The sites it has read in the browser. What it learned there can outlive one chat too. */
  sites(): string[];
  sawSites(hosts: string[]): void;
}
let hostFor: (chat: any) => Host | undefined = () => undefined;
export const setHosts = (f: typeof hostFor) => { hostFor = f; };

const asMessage = (r: any): Message => ({ ...r, parts: JSON.parse(r.parts), meta: JSON.parse(r.meta) });
const asChat = (r: any) => ({ ...r, pinned: !!r.pinned, options: JSON.parse(r.options) as ChatOptions });

export function listChats(q = "") {
  if (!q.trim()) return db.prepare("SELECT id,title,model,pinned,updated,project FROM chats WHERE agent IS NULL ORDER BY pinned DESC, updated DESC LIMIT 500").all();
  const like = `%${q.trim().replace(/[\\%_]/g, "\\$&")}%`;
  return db.prepare("SELECT id,title,model,pinned,updated,project FROM chats c WHERE agent IS NULL AND (title LIKE ? ESCAPE '\\' OR EXISTS(SELECT 1 FROM messages m WHERE m.chat=c.id AND m.parts LIKE ? ESCAPE '\\')) ORDER BY pinned DESC, updated DESC LIMIT 200").all(like, like);
}
export function getChat(id: string): any & { messages: Message[]; options: ChatOptions } {
  const r = db.prepare("SELECT * FROM chats WHERE id=?").get(id);
  if (!r) throw notFound("That chat");
  return { ...asChat(r), blender: blenderOf(id), messages: (db.prepare("SELECT * FROM messages WHERE chat=? ORDER BY created, rowid").all(id) as any[]).map(asMessage), run: [...runs.values()].find((x) => x.chat === id && !x.done)?.id };
}
export function createChat(b: { model?: string; options?: ChatOptions; project?: string | null; scene?: string; blender?: string }, agent: string | null = null, title = "New chat") {
  const id = newId();
  db.prepare("INSERT INTO chats(id,title,model,options,created,updated,agent,project,scene) VALUES(?,?,?,?,?,?,?,?,?)").run(id, title, b.model || null, JSON.stringify(b.options || {}), Date.now(), Date.now(), agent, findProject(b.project)?.id ?? null, hasScene(b.scene) ? b.scene! : null);
  if (b.blender && findBlender(b.blender)) tieBlender(id, findBlender(b.blender)!.name);
  announce("chats");
  return { id };
}
export function patchChat(id: string, b: any) {
  const c = getChat(id);
  if (b.leaf && !c.messages.some((m: Message) => m.id === b.leaf)) throw notFound("That message");
  db.prepare("UPDATE chats SET title=?, model=?, options=?, leaf=?, pinned=?, project=? WHERE id=?").run(String(b.title ?? c.title).slice(0, 200), b.model ?? c.model, JSON.stringify(b.options ?? c.options), b.leaf ?? c.leaf, Number(b.pinned ?? c.pinned), b.project === undefined ? c.project : findProject(b.project)?.id ?? null, id);
  announce("chats");
}
export function deleteChat(id: string) {
  for (const r of runs.values()) if (r.chat === id) r.ctl.abort();
  for (const m of db.prepare("SELECT parts FROM messages WHERE chat=?").all(id) as any[]) dropMedia(m.parts);
  db.prepare("DELETE FROM chats WHERE id=?").run(id);
  announce("chats");
}
const pathTo = (all: Message[], leaf: string | null) => {
  const by = new Map(all.map((m) => [m.id, m]));
  const out: Message[] = [];
  for (let m = leaf ? by.get(leaf) : undefined; m; m = m.parent ? by.get(m.parent) : undefined) out.unshift(m);
  return out;
};
const addMessage = (m: Message) => {
  db.prepare("INSERT INTO messages VALUES(?,?,?,?,?,?,?)").run(m.id, m.chat, m.parent, m.role, JSON.stringify(m.parts), JSON.stringify(m.meta), m.created);
  db.prepare("UPDATE chats SET leaf=?, updated=? WHERE id=?").run(m.id, Date.now(), m.chat);
};

export function exportChat(id: string, format: string) {
  const c = getChat(id);
  const msgs = pathTo(c.messages, c.leaf);
  if (format === "json") return JSON.stringify({ title: c.title, model: refName(c.model), messages: msgs.map((m) => ({ role: m.role, ...(m.meta.model ? { model: m.meta.model } : {}), parts: m.parts })) }, null, 2);
  return `# ${c.title}\n\n` + msgs.map((m) => `## ${m.role === "user" ? "You" : m.meta.model || "Model"}\n\n${m.parts.map((p) => (p.type === "text" ? p.text : p.type === "tool" ? `> ${p.label}\n>\n> \`${p.args.replace(/\s+/g, " ").slice(0, 300)}\`` : p.type === "file" || p.type === "image" ? `*Attached: ${p.name}*` : "")).filter(Boolean).join("\n\n")}`).join("\n\n");
}

/** Turns stored messages into the format models expect, including past tool calls. squeeze shortens tool results to save room, the older ones first. With code, only the start of a long table is shown, because the model can work on all of it. */
export function toWire(msgs: Message[], vision: boolean, squeeze = 0, code = false) {
  const start = (p: { name: string; text: string }) => (!code || p.text.length < 12000 || !/\.(csv|tsv|xlsx|json|jsonl|log)$/i.test(p.name) ? p.text : `${p.text.slice(0, 2500).replace(/\n[^\n]*$/, "")}\n[This is only the start. The file has ${p.text.split("\n").length} lines. Use run_code to work with all of it: open ${JSON.stringify(p.name)}, which is in the current folder.]`);
  const out: any[] = [];
  const views = msgs.flatMap((m) => m.parts.filter((p) => p.type === "tool" && p.name.startsWith("browse_") && p.result?.includes("<web_page ")));
  const windows = msgs.flatMap((m) => m.parts.filter((p) => p.type === "tool" && p.kind === "screen" && p.result?.includes("<screen_window ")));
  const old = new Set([...views.slice(0, -2), ...windows.slice(0, -1)]);
  let left = squeeze ? msgs.reduce((n, m) => n + m.parts.filter((p) => p.type === "tool").length, 0) : 0;
  const fit = (s: string) => {
    const most = !squeeze ? Infinity : left-- > 2 ? 300 : squeeze > 1 ? 1500 : Infinity;
    return s.length > most ? `${s.slice(0, most)}\n[Shortened to save room. Use the tool again if you need the rest.]` : s;
  };
  for (const m of msgs) {
    if (m.role === "user") {
      const text = m.parts.map((p) => {
        if (p.type === "text") return p.text;
        if (p.type === "skill") return `Follow these instructions, called "${p.title}", for this message:\n<instructions>\n${p.text}\n</instructions>`;
        if (p.type === "file") return `<file name="${p.name}">\n${start(p)}\n</file>`;
        if (p.type === "sources") return `Passages from the user's documents that may help:\n\n${p.items.map((s) => `[${s.name}]\n${s.text}`).join("\n\n")}`;
        return p.type === "image" && !vision ? `[Image "${p.name}" was attached, but this model can't see images.]` : "";
      }).filter(Boolean).join("\n\n");
      const images = vision ? m.parts.filter((p) => p.type === "image") : [];
      out.push({ role: "user", content: images.length ? [...images.map((p: any) => ({ type: "image_url", image_url: { url: p.url } })), { type: "text", text }] : text });
      continue;
    }
    // Each stretch of text followed by calls is one assistant turn.
    let text = "", calls: Extract<Part, { type: "tool" }>[] = [];
    const flush = () => {
      if (!text && !calls.length) return;
      if (!calls.length) out.push({ role: "assistant", content: text });
      // One call to a message, because some models' chat formats refuse several.
      calls.forEach((c, i) => out.push({ role: "assistant", content: i ? "" : text, tool_calls: [{ id: c.id, type: "function", function: { name: c.name, arguments: validJson(c.args) } }] }, { role: "tool", tool_call_id: c.id, content: fit(c.result !== undefined && old.has(c) ? shortenWindow(shortenPage(c.result)) : c.result ?? "This call was stopped before it finished.") }));
      const seen = vision ? calls.flatMap((c) => (old.has(c) && c.kind === "screen" ? [] : c.media || [])).filter((x) => x.type === "image").map((x) => asDataUrl(x.url)).filter(Boolean).slice(-4) : [];
      if (seen.length) out.push({ role: "user", content: [...seen.map((url) => ({ type: "image_url", image_url: { url } })), { type: "text", text: seen.length > 1 ? "These are the pictures from the tool." : "This is the picture from the tool." }] });
      text = ""; calls = [];
    };
    for (const p of m.parts) {
      if (p.type === "tool") calls.push(p);
      else if (p.type === "text" || p.type === "reasoning") { if (calls.length) flush(); if (p.type === "text") text += splitThinking(p.text).text; }
    }
    flush();
  }
  return out;
}
/** The chat as one model sees it. Its own answers are its own, and what other models said in shared turns is quoted with their names. */
export function voices(msgs: Message[], ref: string): Message[] {
  const name = refName(ref), mine = (m: Message) => (m.meta.ref ? m.meta.ref === ref : m.meta.model === name), out: Message[] = [];
  const last = msgs.findLastIndex((m) => m.role === "user");
  let quoted = false;
  for (let i = 0; i < msgs.length; ) {
    const m = msgs[i];
    if (m.role === "user") { out.push(quoted ? { ...m, parts: [{ type: "text", text: "[The user says]" }, ...m.parts] } : m); quoted = false; i++; continue; }
    let end = i;
    while (msgs[end]?.role === "assistant") end++;
    const turn = msgs.slice(i, end), now = i > last;
    // A chat that simply changed models reads as one conversation.
    if (turn.length === 1 && !now) out.push(m);
    else for (const a of turn) if (mine(a) && !now) { out.push(a); quoted = false; } else { out.push(quote(a)); quoted = true; }
    if (now) out.push({ ...m, role: "user", parts: [{ type: "text", text: `[It is your turn, ${name}. Answer the user yourself. You can add to the replies above, correct them or disagree.]` }] });
    i = end;
  }
  return out;
}
// A quote is part of a user message, so words from a web page stay out of it. Cutting one short would also lose the mark that ends the page.
function quote(m: Message): Message {
  const short = (s: string) => (s.length > 1500 ? `${s.slice(0, 1500)} [shortened]` : s), pictures: Part[] = [];
  const text = m.parts.map((p) => {
    if (p.type === "text") return p.text;
    if (p.type !== "tool") return "";
    for (const x of p.media || []) { const url = x.type === "image" && asDataUrl(x.url); if (url) pictures.push({ type: "image", url, name: x.name }); }
    return `(Used the tool "${p.label}" with ${short(p.args)}. Result: ${short(shortenPage(p.result || "none"))})`;
  }).filter((x) => x.trim()).join("\n\n");
  return { ...m, role: "user", parts: [...pictures.slice(-2), { type: "text", text: `[${m.meta.model} replied]\n${text || "(no answer)"}` }] };
}
/** Many chat formats refuse two user messages in a row, so neighbours become one. */
export function joinUsers(list: any[]) {
  const out: any[] = [], many = (c: any) => (typeof c === "string" ? [{ type: "text", text: c }] : c);
  for (const m of list) {
    const last = out.at(-1);
    if (m.role !== "user" || last?.role !== "user") { out.push({ ...m }); continue; }
    last.content = typeof last.content === "string" && typeof m.content === "string" ? `${last.content}\n\n${m.content}` : [...many(last.content), ...many(m.content)];
  }
  return out;
}
const readArgs = (s: string) => { try { return JSON.parse(s) || {}; } catch { return {}; } };
/** Leaves out the middle of long work. The first message, which holds the task, the person's latest one and the newest steps stay. */
export function leaveOut(list: any[], keep: number): any[] {
  let from = Math.max(1, list.length - keep);
  // A result can't stand without its call.
  while (list[from]?.role === "tool") from--;
  const first = list.findIndex((m) => m.role === "user"), latest = list.findLastIndex((m) => m.role === "user");
  if (first < 0 || from <= first + 1) return list;
  return [list[first], { role: "user", content: "[Earlier steps were left out to save room. Go on from the steps below, and check with your tools if you aren't sure what is already done.]" }, ...(latest > first && latest < from ? [list[latest]] : []), ...list.slice(from)];
}
const validJson = (s: string) => { try { JSON.parse(s); return s; } catch { return "{}"; } };

export interface Run { id: string; chat: string; events: any[]; bus: EventEmitter; ctl: AbortController; done: boolean; waiting: Map<string, (ok: boolean) => void>; asked: Map<string, (r: Reply) => void>; allowed: Set<string>; opened: Set<string>; asking?: Extract<Part, { type: "tool" }>; held?: boolean }
const runs = new Map<string, Run>();
export const getRun = (id: string) => { const r = runs.get(id); if (!r) throw notFound("That answer"); return r; };
function newRun(chat: string): Run {
  const run: Run = { id: newId(), chat, events: [], bus: new EventEmitter(), ctl: new AbortController(), done: false, waiting: new Map(), asked: new Map(), allowed: new Set(), opened: new Set() };
  runs.set(run.id, run);
  return run;
}
const emit = (r: Run, e: any) => {
  const last = r.events.at(-1);
  // Join neighbouring pieces so that a window which reconnects doesn't replay thousands of events.
  if (e.type === "delta" && last?.type === "delta" && last.kind === e.kind && last.index === e.index) last.text += e.text;
  else r.events.push({ ...e });
  r.bus.emit("event", e);
};
const finish = (r: Run) => { r.done = true; r.bus.emit("end"); setTimeout(() => runs.delete(r.id), 60000).unref(); };
/** rest names a tool that may keep going without asking until this answer ends. always lets models use the program from now on. */
export function approve(id: string, call: string, ok: boolean, rest?: string, always?: boolean) {
  const run = getRun(id), f = run.waiting.get(call);
  if (!f) throw new AppError("That request was already answered.");
  if (ok && rest) run.allowed.add(rest);
  if (ok && always && run.asking?.id === call && run.asking.program) applySettings({ programs: { ...settings().programs, [run.asking.program]: "always" } });
  f(ok);
}
export const runOf = (chat: string) => [...runs.values()].find((r) => r.chat === chat && !r.done);
/** Passes on what the person answered to a tool's own question. */
export function reply(id: string, call: string, r: Reply) {
  const f = getRun(id).asked.get(call);
  if (!f) throw new AppError("That question was already answered.");
  f({ action: ["accept", "decline"].includes(r.action) ? r.action : "cancel", values: r.values });
}
/** Whether any answer is still being written, also one of an agent. */
export const getRunning = () => [...runs.values()].some((r) => !r.done);
export const stopAllRuns = () => runs.forEach((r) => r.ctl.abort());

export interface Attachment { name: string; type: string; data: string }
export async function attachmentParts(list: Attachment[] = []): Promise<Part[]> {
  return Promise.all(list.map(async (a): Promise<Part> => {
    const data = Buffer.from(a.data, "base64");
    if (/^image\/(png|jpeg|gif|webp)$/.test(a.type)) return { type: "image", name: a.name, url: `data:${a.type};base64,${a.data}` };
    const text = await extractText(a.name, data);
    // The workbook itself is kept too, so that code can open it.
    return { type: "file", name: a.name, text, ...(/\.xlsx$/i.test(a.name) ? { url: saveMedia(data, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", a.name).url } : {}) };
  }));
}

/** Files the person attached in this chat, for code to work on. The newest wins when two share a name. */
function attached(history: Message[]) {
  const out = new Map<string, Buffer>();
  for (const p of history.flatMap((m) => (m.role === "user" ? m.parts : []))) {
    const name = "name" in p ? p.name.replace(/[\\/:]/g, "_") : "";
    if (p.type === "image") { const m = p.url.match(/^data:[^,]*;base64,(.*)$/s); if (m) out.set(name, Buffer.from(m[1], "base64")); }
    if (p.type !== "file") continue;
    const kept = p.url && mediaFile(p.url);
    // Only the words of a PDF or Word file are kept, so they go in as text.
    if (kept) out.set(name, fs.readFileSync(kept.file)); else out.set(/\.(pdf|docx|pptx|xlsx|od[tsp]|epub|rtf|html?)$/i.test(name) ? `${name}.txt` : name, Buffer.from(p.text));
  }
  return [...out].map(([name, data]) => ({ name, data }));
}

/** The models that answer the next message, in order. */
function answering(chat: any): string[] {
  const all: string[] = chat.options.models || [];
  if (all.length < 2) return [chat.model];
  return all.filter((m) => !chat.options.answering || chat.options.answering.includes(m));
}
/** Starts answers to a new message, again to an old one (retry), or adds another model's reply after an answer (after). */
/** Chats whose answer is about to start. Reading files comes first, and a second message must not slip in meanwhile. */
const starting = new Set<string>();
export async function send(...a: Parameters<typeof begun>) {
  if (starting.has(a[0])) throw new AppError("This chat is still answering. Stop it first.");
  starting.add(a[0]);
  try { return await begun(...a); } finally { starting.delete(a[0]); }
}
async function begun(chatId: string, b: { text?: string; attachments?: Attachment[]; parent?: string | null; retry?: string; after?: string; models?: string[]; skills?: string[]; research?: boolean }, meta: any = {}) {
  const chat = getChat(chatId);
  if (chat.run) throw new AppError("This chat is still answering. Stop it first.");
  const host = hostFor(chat), about = findProject(chat.project);
  // A project's documents are there in all its chats.
  const options: ChatOptions = host?.options ?? { ...chat.options, collections: [...new Set([...(chat.options.collections || []), ...(about?.collections || [])])] };
  if (host && b.after) throw new AppError("Only the agent answers in its own chats.");
  let models = host ? [host.model] : [...new Set(b.models?.length ? b.models : answering(chat))].slice(0, 8), at: string;
  if (!models[0]) throw new AppError(chat.model ? "Choose at least one model to answer." : "Choose a model first.");
  models.forEach((m) => parseRef(m));
  if (b.research) { if (!policy().webAccess) throw new AppError("Research needs the web. Turn on web access first."); meta = { ...meta, research: true }; }
  const find = (id: string) => { const m = chat.messages.find((x: Message) => x.id === id); if (!m) throw notFound("That message"); return m as Message; };
  if (b.after) at = find(b.after).id;
  else if (b.retry) {
    const target = find(b.retry), shared = !host && (chat.options.models?.length || 0) > 1;
    at = target.role === "user" ? target.id : target.parent!;
    if (target.role === "assistant" && shared && !b.models) {
      // Models later in the same turn may have replied to the old answer, so they answer again too.
      const line = pathTo(chat.messages, chat.leaf), from = line.findIndex((m) => m.id === target.id), rest = from < 0 ? [target] : line.slice(from);
      const next = rest.findIndex((m) => m.role === "user"), again = (next < 0 ? rest : rest.slice(0, next)).map((m) => m.meta.ref).filter(Boolean);
      if (again.length) models = chat.options.separate ? [again[0]] : again;
    }
  } else {
    const parts: Part[] = [...skillParts(b.skills), ...(await attachmentParts(b.attachments))];
    if (b.text?.trim()) parts.push({ type: "text", text: b.text });
    if (!parts.length) throw new AppError("Write a message first.");
    const ids = options.collections || [];
    if (ids.length && b.text) {
      const hits = await searchDocuments(b.text, ids, 5);
      if (hits.length) parts.push({ type: "sources", items: hits.map((h) => ({ name: h.name, text: h.text })) });
    }
    const user: Message = { id: newId(), chat: chatId, parent: b.parent === undefined ? chat.leaf : b.parent, role: "user", parts, meta, created: Date.now() };
    addMessage(user);
    at = user.id;
    if (chat.title === "New chat") patchChat(chatId, { title: (b.text || b.attachments?.[0]?.name || "New chat").replace(/\s+/g, " ").trim().slice(0, 60) });
  }
  const history = pathTo(getChat(chatId).messages, at), user = history.findLast((m) => m.role === "user")!;
  const run = newRun(chatId), answer = begin(run, models[0], at);
  // One model does the research, however many are in the chat. Answering again does it again.
  const study = !host && !b.after && user.meta.research && policy().webAccess;
  if (study) void withPolicy(undefined, () => researchTurn(run, models[0], options, history, answer));
  else void withPolicy(host?.policy, () => turn(run, models, options, history, answer, host));
  announce("chats");
  return { run: run.id, user, answer };
}
function begin(run: Run, model: string, parent: string): Message {
  const answer: Message = { id: newId(), chat: run.chat, parent, role: "assistant", parts: [], meta: { model: refName(model), ref: model }, created: Date.now() };
  try { const m = findModel(parseRef(model).id); if (!isLoaded(m.id)) answer.meta.wait = `Loading ${m.name}, ${(m.size / 1e9).toFixed(1)} GB${m.mlx && mlxInfo()?.variant === "cuda" ? ". The first start of a model can take several minutes." : ""}`; } catch { /* The answer says what is wrong. */ }
  addMessage(answer);
  emit(run, { type: "start", message: answer });
  return answer;
}
async function researchTurn(run: Run, model: string, o: ChatOptions, history: Message[], answer: Message) {
  const store = () => db.prepare("UPDATE messages SET parts=?, meta=? WHERE id=?").run(JSON.stringify(answer.parts), JSON.stringify(answer.meta), answer.id);
  const autosave = setInterval(store, 3000), load = { contextSize: o.contextSize, gpuLayers: o.gpuLayers }, signal = run.ctl.signal;
  const words = (m: Message) => m.parts.map((p) => (p.type === "text" || p.type === "file" ? p.text.slice(0, 3000) : "")).filter(Boolean).join("\n");
  const said = history.slice(-5).map((m, i, all) => (i === all.length - 1 ? words(m) : `${m.role === "user" ? "The user said" : "The answer was"}: ${words(m).slice(0, 600)}`)).filter(Boolean), about = describeMemory(projectOf(run.chat), o.memory !== false && settings().memory);
  const add = (p: Part) => { const index = answer.parts.push(p) - 1; emit(run, { type: "part", index, part: { ...p } }); return index; };
  const lookAt = [...history, answer], files = holdsFiles(lookAt) || lookAt.some((m) => m.parts.some((p) => p.type === "tool" && p.name.startsWith("browse_")));
  let output = 0;
  const count = (r: StreamResult) => { output += r.output || 0; Object.assign(answer.meta, { output, input: r.input, speed: r.speed, finish: r.finish }); return r; };
  try {
    const specs = await availableTools(false);
    const text = await research({
      question: said.length > 1 ? `${said.at(-1)}\n\n(Earlier in the chat:\n${said.slice(0, -1).join("\n")})` : said[0] || "", today: new Date().toDateString(), signal,
      ask: async (messages, more) => count(await stream({ model, messages, load, signal, ...more }, () => {})),
      step: async (name, args) => {
        if (!policy().webAccess) throw new AppError("The user has web access turned off.");
        await oneCall(run, answer, specs, { id: newId("call_"), name, args: JSON.stringify(args) }, o, files, false, () => whatIsKnown(lookAt, files), model, {});
        store();
        const p = answer.parts.at(-1)!;
        return p.type === "tool" && p.status === "done" ? p.result || "" : p.type === "tool" && p.status === "declined" ? "You didn't allow the search." : p.type === "tool" ? p.result || "" : "";
      },
      shorten: (t) => { const index = answer.parts.length - 1, p = answer.parts[index]; if (p.type === "tool") { p.result = t; emit(run, { type: "part", index, part: { ...p } }); } },
      think: (t) => void add({ type: "reasoning", text: t }),
      write: async (messages) => {
        const part = { type: "text" as const, text: "" }, index = answer.parts.push(part) - 1;
        const r = count(await stream({ model, messages: [...(about ? [{ role: "system", content: about }] : []), ...messages], load, signal, sampling: o.sampling, thinking: false }, (d) => { if (d.text) { part.text += d.text; emit(run, { type: "delta", kind: "text", index, text: d.text }); } }));
        return r.text;
      },
    });
    const at = answer.parts.findIndex((p) => p.type === "text");
    if (at < 0) add({ type: "text", text }); else { (answer.parts[at] as any).text = text; emit(run, { type: "part", index: at, part: { ...answer.parts[at] } }); }
  } catch (e) {
    if (signal.aborted) answer.meta.stopped = true; else answer.meta.error = errText(e);
    for (const p of answer.parts) if (p.type === "tool" && (p.status === "running" || p.status === "waiting")) { p.status = "failed"; p.result ??= "Stopped."; }
  } finally { clearInterval(autosave); delete answer.meta.wait; store(); }
  emit(run, { type: "end", message: answer });
  finish(run);
  announce("chats");
}

/** Lets each model answer in turn. They share one history, one access level and one stop button. */
async function turn(run: Run, models: string[], o: ChatOptions, history: Message[], first: Message, host?: Host) {
  const line = [...history], asked = history.findLastIndex((m) => m.role === "user") + 1;
  for (const [i, model] of models.entries()) {
    const answer = i ? begin(run, model, line.at(-1)!.id) : first;
    run.allowed.clear(); run.opened.clear();
    await answerLoop(run, model, o, o.separate ? line.slice(0, asked) : [...line], answer, models, host);
    line.push(answer);
    const last = i === models.length - 1 || run.ctl.signal.aborted;
    emit(run, { type: last ? "end" : "done", message: answer });
    if (last) break;
  }
  finish(run);
  announce("chats");
}

async function answerLoop(run: Run, model: string, o: ChatOptions, history: Message[], answer: Message, team: string[] = [model], host?: Host) {
  const store = () => db.prepare("UPDATE messages SET parts=?, meta=? WHERE id=?").run(JSON.stringify(answer.parts), JSON.stringify(answer.meta), answer.id);
  const autosave = setInterval(store, 3000);
  let output = 0, squeeze = 0;
  const limit = host?.rounds ?? 25;
  const project = host ? null : projectOf(run.chat), remembers = !host && o.memory !== false && settings().memory;
  try {
    const vision = modelSees(model), name = refName(model);
    const others = host ? [] : [...new Set([...team.map(refName), ...history.map((m) => m.meta.model)])].filter((n) => n && n !== name);
    const company = others.length ? `You are ${name}. Other models take part in this chat: ${others.join(", ")}. Replies marked with a name in square brackets were written by that model, not by you or the user. Write only your own reply, without your name in front.` : "";
    const past = voices(history, model);
    // A skill that the person picked, or that a model opened in this chat, isn't offered again.
    const known = new Set(history.flatMap((m) => m.parts).flatMap((p) => (p.type === "skill" ? [p.name] : p.type === "tool" && p.name === "use_skill" ? [String(readArgs(p.args).name)] : [])));
    const wish = history.findLast((m) => m.role === "user")?.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ") || "";
    const skill = settings().autoSkills ? skillTool(fitting(wish).filter((s) => !known.has(s.id))) : [];
    // What the person wrote and attached, and the skills in use, decide which of the rarer tools are offered.
    const said = () => [...history, answer].flatMap((m) => m.parts.map((p) => (m.role === "user" ? (p.type === "file" ? p.name : "text" in p ? p.text : "") : p.type === "tool" ? (p.name === "use_skill" ? p.result || "" : p.args) : ""))).join("\n");
    const sawFiles = () => !!host?.private() || holdsFiles([...history, answer]);
    const sawPages = () => !!host?.sites().length || [...history, answer].some((m) => m.parts.some((p) => p.type === "tool" && p.name.startsWith("browse_")));
    // Web tasks take many small steps, so they get more rounds. An agent keeps to the limit it was given.
    const most = () => (answer.parts.some((p) => p.type === "tool" && (p.name.startsWith("browse_") || p.kind === "screen" || p.kind === "program")) && !host ? 80 : limit);
    const offered = async (): Promise<ToolSpec[]> => {
      const about = `${host?.about ?? ""}\n${said()}`, scene = sceneOf(run.chat), blender = inBlender(run.chat, about);
      return [...(host?.tools || []), ...(remembers ? memoryTools().filter((t) => t.hint!.test(about)) : []), ...(await availableTools(!!o.collections?.length)).filter((t) => ((scene || blender || wantsScene.test(about)) && t.name === "create_3d_model" ? false : t.scene ? !!scene || (!blender && t.hint!.test(about)) : t.program === "blender" ? blender : !t.hint || t.hint.test(about))), ...skill];
    };
    // A tool that keeps failing in one answer is taken away for the rest of it.
    const tired = (n: string) => { const last = answer.parts.filter((p) => p.type === "tool" && p.name === n).slice(-4); return last.length === 4 && last.every((p) => p.type === "tool" && p.status === "failed"); };
    const usable = (specs: ToolSpec[]) => narrow(specs, run.opened).filter((t) => !tired(t.name)).map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
    const brief = (some: boolean, last = false) => [host ? host.system() : o.system ?? settings().systemPrompt, describeMemory(project, remembers), company, some ? `Today is ${new Date().toDateString()}.` : "", describeAccess(), describeScene(run.chat), describeBrowser(run.chat), describeScreen(), describeGodot(run.chat), describeBlender(run.chat), last ? "Your time for using tools is over. Answer the user now with what you have, and say plainly what didn't get done." : ""].filter(Boolean).join("\n\n");
    let part: any = null, began = 0;
    const push = (type: "text" | "reasoning", text: string) => {
      if (part?.type !== type) {
        settle();
        part = { type, text: "" };
        began = Date.now();
        answer.parts.push(part);
      }
      part.text += text;
      emit(run, { type: "delta", kind: type, index: answer.parts.length - 1, text });
    };
    const settle = (result?: StreamResult) => {
      const show = (p: any) => emit(run, { type: "part", index: answer.parts.indexOf(p), part: { ...p } });
      if (part?.type === "reasoning") { part.ms = Date.now() - began; show(part); }
      // Thinking without a mark at its start only shows itself when it ends, so it is taken out of the answer here.
      let s;
      if (part?.type === "text" && answer.parts.at(-1) === part) {
        if (result?.recovered) s = { thinking: result.reasoning, text: result.text };
        else if (!result) s = splitThinking(part.text);
      }
      if (s?.thinking) {
        Object.assign(part, { type: "reasoning", text: s.thinking }); show(part);
        if (s.text) { const p: Part = { type: "text", text: s.text }; answer.parts.push(p); show(p); }
      }
      part = null;
    };
    const call = (c: ToolCall, specs: ToolSpec[]) => oneCall(run, answer, specs, c, o, sawFiles() || sawPages(), sawOthers([...history, answer]), () => whatIsKnown([...history, answer], sawFiles(), host?.sites()), model, { picture: () => [...history].reverse().flatMap((m) => (m.role === "user" ? m.parts : [])).find((p) => p.type === "image")?.url, given: () => attached(history) }, host);
    if (host?.hermes) {
      const r = await runHermes({
        agent: host.id, name: host.hermes, session: run.chat, model, sees: vision, sampling: o.sampling, thinking: o.thinking, rounds: host.rounds, signal: run.ctl.signal,
        messages: joinUsers(toWire(past, vision, 0, usable(await offered()).some((t) => t.function.name === "run_code"))), system: brief(true),
        // Read again for each step, because access can change while an answer is being written.
        tools: async () => usable(await offered()),
        call: async (name, args) => {
          settle();
          const at = answer.parts.length;
          await call({ id: newId(), name, args }, await offered());
          store();
          const p = answer.parts[at] as Extract<Part, { type: "tool" }>;
          return { text: p.result ?? "", pictures: vision ? (p.media || []).filter((x) => x.type === "image").map((x) => asDataUrl(x.url)).filter((u) => !!u).slice(-4) as string[] : [] };
        },
        text: (t) => push("text", t), think: (t) => push("reasoning", t),
        own: (id, name, args, result) => {
          settle();
          let index = answer.parts.findIndex((p) => p.type === "tool" && p.id === id);
          if (index < 0) index = answer.parts.push({ type: "tool", id, name, label: ownSteps[name] || name, args: JSON.stringify(args ?? {}), status: "running", kind: "skill" }) - 1;
          const p = answer.parts[index] as Extract<Part, { type: "tool" }>;
          if (result !== undefined) Object.assign(p, { status: /^\s*\{"(error|success": false)/.test(result) ? "failed" : "done", result });
          emit(run, { type: "part", index, part: { ...p } });
        },
      });
      settle();
      output = r.output;
      Object.assign(answer.meta, { input: r.input, output, speed: r.speed });
      if (r.error) answer.meta.error = r.error;
      else if (r.stopped) answer.meta.error = `The model reached the limit of ${host.rounds} rounds of tool use.`;
      return;
    }
    for (let round = 0; round < most(); round++) {
      // Read again each round, because access can change while an answer is being written.
      const specs = await offered();
      // The last round has no tools, and neither does the one after a model starts going in circles, so that there is always an answer.
      const last = round === most() - 1 || circles(answer);
      const tools = last ? [] : usable(specs), system = brief(tools.length > 0, last);
      part = null;
      const sent = () => {
        const out = toWire([...past, answer], vision, squeeze, tools.some((t) => t.function.name === "run_code"));
        // Some small models call one tool after another for as long as they have any, and undo their own work on the way.
        // Web pages take many small steps, so there it would stop a model too early.
        const end = out.findLast((m) => m.role === "tool"), done = answer.parts.findLast((p) => p.type === "tool");
        if (end && !host && tools.length && done?.type === "tool" && done.status === "done" && done.kind !== "browse" && done.kind !== "screen" && done.kind !== "program") end.content += `\n\n[Reminder: the user asked: ${JSON.stringify(wish.trim().slice(0, 300))}. If the result above settles that, tell them the result now without calling more tools. If a step is left, do it.]`;
        return out;
      };
      const ask = () => stream(
        { model, messages: [...(system ? [{ role: "system", content: system }] : []), ...joinUsers(squeeze > 2 ? leaveOut(sent(), squeeze > 3 ? 4 : 12) : sent())], tools, sampling: o.sampling, thinking: o.thinking, load: { contextSize: o.contextSize, gpuLayers: o.gpuLayers }, signal: run.ctl.signal },
        (d) => { if (d.reasoning) push("reasoning", d.reasoning); if (d.text) push("text", d.text); },
      );
      let res: Awaited<ReturnType<typeof ask>>;
      // An agent can work far longer than a model can remember, so it lets go of old tool results when room runs out, and then of old steps.
      for (;;) try { res = await ask(); break; } catch (e) { if (!host || squeeze > 3 || !/longer than the model's context/.test(errText(e))) throw e; squeeze++; }
      const room = host ? contextOf(parseRef(model).id) : 0;
      if (room && !squeeze && (res.input || 0) + (res.output || 0) > room * 0.7) squeeze = 1;
      settle(res);
      output += res.output || 0;
      Object.assign(answer.meta, { input: res.input, output, speed: res.speed, finish: res.finish });
      if (round === most() - 1) answer.meta.error = `The model reached the limit of ${most()} rounds of tool use.`;
      else if (last && !res.text.trim()) answer.meta.error = "The model kept repeating the same steps and gave no answer. Try a larger model, or ask for one thing at a time.";
      if (!res.calls.length || last) break;
      // One at a time, so that a later call can rely on what an earlier one changed.
      for (const c of res.calls) await call(c, specs);
      store();
    }
  } catch (e) {
    if (run.ctl.signal.aborted) answer.meta.stopped = true;
    else answer.meta.error = errText(e);
    for (const p of answer.parts) if (p.type === "tool" && (p.status === "running" || p.status === "waiting")) { p.status = "failed"; p.result ??= "Stopped."; }
  } finally {
    clearInterval(autosave);
    chatRests(run.chat, run.id);
    screenRests(run.id);
    programsRest(run.id);
    delete answer.meta.wait;
    // Now and then a model copies the way replies are marked.
    const said = answer.parts.find((p) => p.type === "text");
    if (said) said.text = said.text.replace(/^\s*\[[^\]\n]{1,80} replied\]:?\s*/, "");
    store();
  }
}

/** What the chat has read so far, for deciding whether an address or a form could carry something private away. */
function whatIsKnown(msgs: Message[], files: boolean, before: string[] = []): Known {
  const results = msgs.flatMap((m) => m.parts.flatMap((p) => (p.type === "tool" && p.result ? [p.result] : [])));
  // meta.said holds the person's own words when the message was put together by LocAI or came from another agent.
  const words = (m: Message) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : []));
  const said = msgs.flatMap((m) => (m.role !== "user" ? [] : m.meta.said === undefined ? words(m) : [m.meta.said]));
  results.push(...msgs.flatMap((m) => (m.role === "user" && m.meta.said !== undefined ? words(m) : [])));
  // Only the browser's own results say where the chat has been, because other text could fake the mark.
  const been = msgs.flatMap((m) => m.parts.flatMap((p) => (p.type === "tool" && p.name.startsWith("browse_") && p.result ? pageAddresses(p.result) : [])));
  return { files, been, hosts: [...new Set([...before, ...results.flatMap(pageHosts)])], said: said.join("\n"), text: results.join("\n") };
}

/** Whether an answer keeps making the same calls with the same results, or keeps failing. */
function circles(answer: Message) {
  const calls = answer.parts.filter((p) => p.type === "tool"), seen = new Set<string>();
  const again = calls.filter((p) => { const k = `${p.name} ${p.args} ${p.result}`, had = seen.has(k); seen.add(k); return had && p.kind !== "browse" && p.kind !== "screen" && p.kind !== "program"; }).length;
  // A page can be read again for a good reason, but not six times in a row with nothing new. Elsewhere three times is plenty.
  const most = ["browse", "screen", "program"].includes(calls.at(-1)?.kind || "") ? 6 : 3, end = calls.slice(-most), stuck = end.length === most && end.every((p) => p.name === end[0].name && p.args === end[0].args && p.result === end[0].result);
  return stuck || again >= 4 || (calls.length >= 6 && calls.slice(-6).every((p) => p.status === "failed"));
}

/** The steps that Hermes takes by itself. They only concern its own skills and its list of things to do. */
const ownSteps: Record<string, string> = { skills_list: "Look through its skills", skill_view: "Use its skill", skill_manage: "Write its skill", todo_list: "Plan the work" };
/** Whether a call brings something from this computer into the chat. A tool server that runs here counts. */
const projectOf = (chat: string): string | null => (db.prepare("SELECT project FROM chats WHERE id=?").get(chat) as any)?.project ?? null;
/** Whether words that the person didn't write came in, such as an attached file, a document or a web page. */
const sawOthers = (msgs: Message[]) => msgs.some((m) => m.meta.from || m.parts.some((p) => p.type === "file" || p.type === "image" || p.type === "sources" || (p.type === "tool" && (p.name === "skill_view" || ["web", "docs", "mcp", "browse", "screen", "look", "run"].includes(p.kind || "")))));
const seesComputer = (t: { name: string; kind?: string; online?: boolean; args?: string }) => touchesComputer(t.name, t.args) || (t.kind === "make" && startsFromFile(t.args)) || (t.name === "run_code" && copiesFiles(t.args)) || (t.kind === "mcp" && !t.online) || t.name === "search_chats" || t.kind === "docs";

/** Whether the person's own files or documents are in these messages, however they got there. */
const holdsFiles = (msgs: Message[]) => msgs.some((m) => m.parts.some((p) => (p.type === "tool" ? seesComputer(p) : m.role === "user" && (p.type === "file" || p.type === "image" || p.type === "sources"))));

async function oneCall(run: Run, answer: Message, specs: ToolSpec[], c: ToolCall, o: ChatOptions, private_: boolean, outside: boolean, known: () => Known, model: string, sent: Pick<ToolContext, "picture" | "given">, host?: Host) {
  const usable = [...specs, ...narrow(specs, run.opened).filter((s) => s.kind === "find")], name = pickTool(c.name, usable.map((s) => s.name)), t = usable.find((s) => s.name === name);
  const p: Extract<Part, { type: "tool" }> = { type: "tool", id: c.id, name: name || c.name, label: t?.label || c.name, args: c.args, status: "running", kind: t?.kind, online: t?.online };
  const index = answer.parts.push(p) - 1;
  const show = () => emit(run, { type: "part", index, part: { ...p } });
  try {
    if (!t) throw new AppError(`There is no tool called ${c.name}. Available: ${narrow(specs, run.opened).map((s) => s.name).join(", ")}.`);
    const args = t.server ? parseArgs(c.args) : mendArgs(parseArgs(c.args), t.parameters);
    p.args = JSON.stringify(args);
    // A small model can get stuck on a call that fails, so the third time it is told to move on.
    const again = answer.parts.filter((x) => x !== p && x.type === "tool" && x.name === p.name && x.args === p.args && x.status === "failed").length;
    if (again >= 2) throw new AppError("This exact call has failed twice already, so it wasn't tried again. Use another tool, change the details, or tell the user what went wrong.");
    // Now and then a small model tidies away the very file it was asked to make.
    const own = t.name === "delete_file" ? path.basename(String(args.path || "").replace(/\\/g, "/")) : "";
    if (own && answer.parts.some((x) => x !== p && x.type === "tool" && x.status === "done" && (x.kind === "change" || x.kind === "file") && x.args.includes(own)) && !answer.parts.some((x) => x !== p && x.type === "tool" && x.name === "delete_file" && x.args === p.args)) throw new AppError("You made or changed this file a moment ago for the user, so it wasn't deleted. If the user did ask you to delete it, call this again. Otherwise answer them now.");
    let detail = Object.values(args).filter((v) => typeof v === "string").join(" ").replace(/\s+/g, " ");
    // Nobody may be there to hand the browser back to an agent, so it stops waiting after a while.
    const gone = new AbortController(), alive = host ? AbortSignal.any([run.ctl.signal, gone.signal]) : run.ctl.signal;
    let wait: NodeJS.Timeout | undefined;
    const hold = (on: boolean) => {
      run.held = on;
      clearTimeout(wait);
      if (on && host?.patience) (wait = setTimeout(() => gone.abort(new AppError("The user didn't hand the browser back in time. Leave this step and say in your report what still needs them.")), host.patience * 60000)).unref();
      if (host) announce("agents");
    };
    const ctx: ToolContext = { who: refName(model), sees: modelSees(model), stop: () => run.ctl.abort(), chat: run.chat, work: host ? `agent${host.id}` : run.chat, run: run.id, hold, collections: o.collections || [], signal: alive, ...sent, note: (text) => { p.note = text || note; show(); },
      attach: (m) => { (p.media ??= []).push(m); show(); },
      view: (v) => { p.view = v; show(); },
      find: (q) => searchTools(specs, q, run.opened),
      ask: (q) => new Promise<Reply>((yes, no) => {
        p.ask = q; p.status = "waiting"; show();
        run.asked.set(c.id, yes);
        run.asking = { ...p };
        if (host) announce("agents");
        if (host?.patience) setTimeout(() => yes({ action: "cancel" }), host.patience * 60000).unref();
        run.ctl.signal.addEventListener("abort", () => no(new Error("Stopped.")), { once: true });
      }).finally(() => { run.asked.delete(c.id); run.asking = undefined; delete p.ask; p.status = "running"; show(); if (host) announce("agents"); }),
      write: async (messages, max) => ({ text: (await stream({ model, messages, sampling: { max_tokens: max }, signal: run.ctl.signal }, () => {})).text, model: refName(model) }),
    };
    let note = "";
    const plan = t.kind === "browse" ? await guarded("browser", alive, (signal) => planBrowse(t.name, args, { ...ctx, signal }, known())) : t.kind === "screen" ? await guarded("screen", alive, (signal) => planScreen(t.name, args, { ...ctx, signal })) : t.program ? { once: false, log: detail, ...(t.program === "blender" ? planBlender : planGame)(t, args) } : null;
    const inside = t.program && plan && "always" in plan && plan.always;
    if (inside && !host) p.program = t.program;
    p.note = note = plan ? plan.note : t.kind === "web" && !private_ ? "" : preview(t, args);
    if (plan) { ctx.plan = plan; p.label = plan.label; p.once = plan.once; p.rest = plan.key; detail = plan.log; }
    if (plan ? plan.ask && (plan.once || !run.allowed.has(plan.key)) : needsApproval(t, t.kind === "note" ? outside : private_) && !run.allowed.has(t.name)) {
      p.status = "waiting";
      show();
      // The browser shows the same question, because the person may be watching there.
      if (t.kind === "screen") screenAsks(run.id);
      const tab = plan && t.kind === "browse" && (plan.tab || chatTabs(run.chat)[0]);
      if (tab) update(tab, { ask: { run: run.id, call: c.id, label: p.label, text: p.note, once: plan.once, rest: plan.key } });
      const beside = inside ? getProgram(t.program!) : null;
      beside?.update({ ask: { run: run.id, call: c.id, label: p.label, text: p.note, rest: plan!.key, always: !!p.program } });
      run.asking = p;
      let late = false;
      const ok = await new Promise<boolean>((yes, no) => {
        run.waiting.set(c.id, yes);
        if (host) announce("agents");
        if (host?.patience) setTimeout(() => { late = run.waiting.has(c.id); yes(false); }, host.patience * 60000).unref();
        run.ctl.signal.addEventListener("abort", () => no(new Error("Stopped.")), { once: true });
      }).finally(() => { run.waiting.delete(c.id); run.asking = undefined; if (tab) update(tab, { ask: null }); beside?.update({ ask: null }); if (host) announce("agents"); });
      if (!ok) { logAccess(run.chat, t.label, detail, late ? "No answer in time" : "Declined", host?.id); p.status = "declined"; p.result = late ? "The user wasn't there to allow this, so it didn't happen. Don't repeat it. Do what you can without it and say in your report what still needs a yes." : "The user declined this call. Don't repeat it. Continue without it or ask what they prefer."; return; }
      p.status = "running";
    }
    show();
    if (t.kind === "agent") p.result = host!.use(t.name, args);
    else if (t.kind === "note") p.result = useMemory(run.chat, projectOf(run.chat), t.name, args);
    else try {
      p.result = await runTool(t, args, ctx);
      logAccess(run.chat, t.label, detail, "Done", host?.id);
      if (seesComputer(t)) host?.touched();
      if (t.kind === "browse") host?.sawSites(pageHosts(p.result));
    } catch (e) { logAccess(run.chat, t.label, detail, errText(e), host?.id); throw e; } finally { p.note = note; run.held = false; }
    p.status = "done";
  } catch (e) {
    p.status = "failed";
    p.result = errText(e);
    if (run.ctl.signal.aborted) throw e;
  } finally { show(); }
}

/** A one-off answer that isn't saved, used by the Compare page. */
export function quick(b: { model: string; messages: any[]; sampling?: Sampling; system?: string; thinking?: boolean }) {
  const run = newRun("");
  void (async () => {
    try {
      const messages = [...(b.system ? [{ role: "system", content: b.system }] : []), ...b.messages];
      const r = await stream({ model: b.model, messages, sampling: b.sampling, thinking: b.thinking, signal: run.ctl.signal }, (d) => emit(run, { type: "delta", kind: d.reasoning ? "reasoning" : "text", index: 0, text: d.reasoning || d.text }));
      emit(run, { type: "end", ...(r.recovered ? { content: r.text, think: r.reasoning } : {}), meta: { input: r.input, output: r.output, speed: r.speed } });
    } catch (e) {
      emit(run, { type: "end", meta: run.ctl.signal.aborted ? { stopped: true } : { error: errText(e) } });
    } finally { finish(run); }
  })();
  return { run: run.id };
}
