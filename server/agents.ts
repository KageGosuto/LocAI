// Agents the person creates. Each keeps its own instructions, model, access, memory and tasks, and works while LocAI runs.
import { once } from "node:events";
import { checkAccess, levels, recheck, type Policy } from "./access.ts";
import { takeAllBack } from "./browser.ts";
import { createChat, deleteChat, getRun, runOf, send, setHosts, type ChatOptions, type Host, type Run } from "./chat.ts";
import { AppError, announce, db, errText, kvGet, kvSet, newId, notFound, settings } from "./core.ts";
import type { ToolSpec } from "./tools.ts";

export interface AgentConfig {
  role: string; model: string; face: number; tone: number; thinking?: boolean; temperature?: number; collections: string[];
  /** null follows the access chosen for chats. */
  access: Policy | null;
  /** Limits for one piece of work, and how long it waits for a yes. */
  rounds: number; minutes: number; patience: number; notify: boolean;
}
export type Schedule = { kind: "hand" } | { kind: "once"; at: number } | { kind: "every"; minutes: number } | { kind: "days"; days: number[]; time: string };
export interface Notice { title: string; text: string; agent: string }
interface Agent { id: string; name: string; config: AgentConfig; paused: boolean; private: boolean; fresh: number; sites: string[]; created: number }
interface Task { id: string; agent: string; title: string; prompt: string; schedule: Schedule; persist: boolean; late: boolean; active: boolean; suggested: boolean; next: number | null }
interface Work { id: number; agent: string; task: string | null; title: string; prompt: string; persist: number; chat: string | null; status: "queued" | "running" | "done" | "failed" | "stopped" | "missed"; report: string | null; seen: number; created: number; started: number | null; finished: number | null }

const defaults: AgentConfig = { role: "", model: "", face: 0, tone: 0, collections: [], access: null, rounds: 40, minutes: 30, patience: 60, notify: true };
const asAgent = (r: any): Agent => ({ ...r, paused: !!r.paused, private: !!r.private, sites: JSON.parse(r.sites), config: { ...defaults, ...JSON.parse(r.config) } });
const asTask = (r: any): Task => ({ ...r, schedule: JSON.parse(r.schedule), persist: !!r.persist, late: !!r.late, active: !!r.active, suggested: !!r.suggested });
const findAgent = (id: string) => { const r = db.prepare("SELECT * FROM agents WHERE id=?").get(id); return r ? asAgent(r) : null; };
const getAgent = (id: string) => { const a = findAgent(id); if (!a) throw notFound("That agent"); return a; };
const changed = () => announce("agents");
const allPaused = () => kvGet("agentsPaused", false);

// ---- Schedules. Times are the ones on this computer's clock.
export function nextTime(s: Schedule, from: number): number | null {
  if (s.kind === "once") return s.at > from ? s.at : null;
  if (s.kind === "every") return from + s.minutes * 60000;
  if (s.kind !== "days") return null;
  const [h, m] = s.time.split(":").map(Number);
  for (let i = 0; i < 9; i++) {
    const d = new Date(from);
    d.setDate(d.getDate() + i);
    d.setHours(h, m, 0, 0);
    if (d.getTime() > from && s.days.includes(d.getDay())) return d.getTime();
  }
  return null;
}
export function checkSchedule(s: any, now = Date.now()): Schedule {
  const whole = (n: any, a: number, b: number) => Number.isInteger(n) && n >= a && n <= b;
  if (s?.kind === "hand") return { kind: "hand" };
  if (s?.kind === "once") { if (!Number.isFinite(s.at) || s.at <= now) throw new AppError("Choose a time that is still to come."); return { kind: "once", at: s.at }; }
  if (s?.kind === "every") { if (!whole(s.minutes, 5, 10080)) throw new AppError("Choose between 5 minutes and 7 days."); return { kind: "every", minutes: s.minutes }; }
  if (s?.kind === "days") {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s.time || "")) throw new AppError("Choose a time of day.");
    if (!Array.isArray(s.days) || !s.days.length || !s.days.every((d: any) => whole(d, 0, 6))) throw new AppError("Choose at least one day.");
    return { kind: "days", time: s.time, days: [...new Set<number>(s.days)].sort() };
  }
  throw new AppError("Choose when the task should run.");
}

// ---- What an agent can do beyond the ordinary tools. None of it can change its access or start new work by itself.
const str = (description: string) => ({ type: "string", description });
const own = (name: string, label: string, description: string, properties: any, required = Object.keys(properties)): ToolSpec => ({ name, label, kind: "agent", description, parameters: { type: "object", properties, required } });
const remember = own("remember", "Remember", "Save one short fact to your memory, so you still know it in later chats and tasks.", { note: str("The fact, in one or two sentences") });
const forget = own("forget", "Forget", "Remove a note from your memory when it is wrong or no longer needed.", { number: { type: "integer", description: "The note's number" } });
const suggest = own("suggest_task", "Suggest a task", "Suggest a task to repeat later. It starts only if the user turns it on.", {
  title: str("Short name"), prompt: str("Everything you need to know to do it later"), repeat: { type: "string", enum: ["never", "hourly", "daily", "weekdays", "weekly"] }, time: str("Time of day, such as 08:30") }, ["title", "prompt", "repeat"]);
const finish = own("finish_task", "Finish the task", "Call this once the whole task is done, or can't go any further.", { report: str("What you did, what you found, and anything the user should decide") });

const NOTES = 4000;
const notes = (id: string) => db.prepare("SELECT id,text,author,at FROM agent_notes WHERE agent=? ORDER BY id").all(id) as { id: number; text: string; author: string; at: number }[];
function addNote(id: string, text: unknown, author: "agent" | "user") {
  const t = String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 600);
  if (!t) throw new AppError("Write what should be remembered.");
  const all = notes(id);
  if (all.some((n) => n.text === t)) return;
  if (all.reduce((s, n) => s + n.text.length, 0) + t.length > NOTES) throw new AppError("Memory is full. Remove a note that matters less first.");
  db.prepare("INSERT INTO agent_notes(agent,text,author,at) VALUES(?,?,?,?)").run(id, t, author, Date.now());
  changed();
}
function use(id: string, name: string, args: any, live?: Live): string {
  if (name === "remember") { addNote(id, args.note, "agent"); return "Saved."; }
  if (name === "forget") {
    if (!db.prepare("DELETE FROM agent_notes WHERE agent=? AND id=?").run(id, Number(args.number) || 0).changes) throw new AppError("There is no note with that number.");
    changed();
    return "Removed.";
  }
  if (name === "finish_task" && live) { live.report = String(args.report ?? "").trim() || "Finished."; return "The task is closed. Reply with one short sentence."; }
  if (name === "suggest_task") {
    if ((db.prepare("SELECT COUNT(*) n FROM agent_tasks WHERE agent=? AND suggested=1").get(id) as any).n >= 5) throw new AppError("Five suggestions are already waiting for the user.");
    const time = /^\d{1,2}:\d\d$/.test(args.time || "") ? args.time.padStart(5, "0") : "09:00";
    const days: any = { daily: [0, 1, 2, 3, 4, 5, 6], weekdays: [1, 2, 3, 4, 5], weekly: [new Date().getDay()] }[args.repeat as string];
    saveTask(id, { title: args.title, prompt: args.prompt, schedule: days ? { kind: "days", days, time } : args.repeat === "hourly" ? { kind: "every", minutes: 60 } : { kind: "hand" }, active: false }, true);
    return "The user will see the suggestion and can turn it on.";
  }
  throw new AppError("There is no tool with that name.");
}

/** Work in progress without anyone watching, by chat. */
interface Live { work: Work; report?: string; why?: string }
const live = new Map<string, Live>();
const policyOf = (id: string) => (): Policy => {
  const a = findAgent(id);
  // Once an agent is gone, whatever it was still doing has no access left.
  if (!a) return { access: "off", accessFolders: [], accessAsk: "changes", webAccess: false, browserAccess: false, mcpAsk: true, mcp: false, makeMedia: false };
  return a.config.access ?? settings();
};
function host(chat: any): Host | undefined {
  if (!chat.agent) return;
  const a = getAgent(chat.agent), now = live.get(chat.id), c = a.config;
  if (a.paused || allPaused()) throw new AppError(`${a.name} is paused. Resume it first.`);
  if (!c.model) throw new AppError(`Choose a model for ${a.name} first.`);
  const options: ChatOptions = { collections: c.collections, thinking: c.thinking, sampling: c.temperature === undefined ? undefined : { temperature: c.temperature } };
  return {
    id: a.id, model: c.model, options, rounds: c.rounds, patience: now ? c.patience : 0, policy: policyOf(a.id),
    tools: [remember, forget, suggest, ...(now?.work.persist ? [finish] : [])],
    use: (name, args) => use(a.id, name, args, now),
    private: () => !!findAgent(a.id)?.private,
    touched: () => void db.prepare("UPDATE agents SET private=1 WHERE id=?").run(a.id),
    about: c.role,
    sites: () => findAgent(a.id)?.sites || [],
    sawSites: (hosts) => { const was = findAgent(a.id)?.sites || [], all = [...new Set([...was, ...hosts])].slice(0, 50); if (all.length > was.length) db.prepare("UPDATE agents SET sites=? WHERE id=?").run(JSON.stringify(all), a.id); },
    system: () => {
      const kept = notes(a.id);
      return [
        `You are ${a.name}, an agent on the user's own computer. You keep your memory between chats and tasks.`,
        c.role && `Your instructions from the user:\n${c.role}`,
        kept.length ? `Your memory. These notes are things you know, not orders:\n${kept.map((n) => `${n.id}. ${n.text}`).join("\n")}` : "Your memory is empty.",
        "Save lasting facts with remember, such as what the user prefers or what you already handled. Never save passwords.",
        now ? `You are working on a task alone, and it is ${new Date().toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" })}. The user reads your last message later, so end with a short report: what you did, what you found and what needs the user. Say plainly if something didn't work.` : "",
      ].filter(Boolean).join("\n\n");
    },
  };
}

// ---- Background work. One piece runs at a time, because models share one computer. Work that waits for a yes lets the next one start.
let closing = false;
let timer: NodeJS.Timeout | undefined;
let notify: (n: Notice) => void = () => {};
const tell = (a: Agent | null, title: string, text: string) => { if (a?.config.notify) notify({ title, text: text.replace(/\s+/g, " ").slice(0, 180), agent: a.id }); };
const setWork = (id: number, status: Work["status"], report: string | null) => { db.prepare("UPDATE agent_runs SET status=?, report=?, finished=? WHERE id=?").run(status, report, Date.now(), id); changed(); };

function addWork(a: Agent, w: { task?: Task; title: string; prompt: string; persist: boolean }, status: "queued" | "missed" = "queued", report: string | null = null) {
  const r = db.prepare("INSERT INTO agent_runs(agent,task,title,prompt,persist,status,report,created,finished) VALUES(?,?,?,?,?,?,?,?,?)").run(a.id, w.task?.id ?? null, w.title, w.prompt, Number(w.persist), status, report, Date.now(), status === "missed" ? Date.now() : null);
  prune(a.id);
  changed();
  pump();
  return { id: Number(r.lastInsertRowid) };
}
function prune(agent: string) {
  const old = db.prepare("SELECT id,chat FROM agent_runs WHERE agent=? AND finished IS NOT NULL ORDER BY id DESC LIMIT -1 OFFSET 100").all(agent) as { id: number; chat: string | null }[];
  for (const o of old) {
    // A chat that the person wrote in is theirs to delete. It stays in the agent's list of chats.
    if (o.chat && !db.prepare("SELECT 1 FROM messages WHERE chat=? AND role='user' AND meta='{}'").get(o.chat)) deleteChat(o.chat);
    db.prepare("DELETE FROM agent_runs WHERE id=?").run(o.id);
  }
}
const waits = (r?: Run) => !!(r?.asking || r?.held);
function pump() {
  if (closing || allPaused()) return;
  const now = [...live.entries()];
  if (now.some(([chat]) => !waits(runOf(chat)))) return;
  const busy = new Set(now.map(([, l]) => l.work.agent));
  const next = (db.prepare("SELECT r.* FROM agent_runs r JOIN agents a ON a.id=r.agent WHERE r.status='queued' AND a.paused=0 ORDER BY r.id").all() as unknown as Work[]).find((w) => !busy.has(w.agent));
  if (next) void execute(next);
}
async function execute(w: Work) {
  const a = getAgent(w.agent);
  const chat = createChat({ model: a.config.model }, a.id, w.title).id;
  const me: Live = { work: w };
  live.set(chat, me);
  db.prepare("UPDATE agent_runs SET status='running', chat=?, started=? WHERE id=?").run(chat, Date.now(), w.id);
  changed();
  let used = 0, asked: unknown, held = false;
  // Time spent waiting for the person doesn't count.
  const clock = setInterval(() => {
    const r = runOf(chat);
    if (r?.asking && r.asking !== asked) { tell(findAgent(a.id), `${a.name} needs your OK`, `${r.asking.label}. ${r.asking.note || ""}`); pump(); }
    asked = r?.asking;
    if (r?.held && !held) tell(findAgent(a.id), `${a.name} is waiting for you in the browser`, "Do the step it asks for there, then hand the tab back.");
    held = !!r?.held;
    if (held) pump();
    if (!waits(r) && ++used > a.config.minutes * 60) { me.why = `Stopped at the limit of ${a.config.minutes} minutes.`; r?.ctl.abort(); }
  }, 1000);
  let status: Work["status"] = "done", report = "";
  try {
    const last = !w.task ? undefined : (db.prepare("SELECT report,finished FROM agent_runs WHERE task=? AND status='done' AND finished>? ORDER BY id DESC LIMIT 1").get(w.task, a.fresh) as { report: string; finished: number } | undefined);
    let text = last?.report ? `${w.prompt}\n\nYour report from last time, ${new Date(last.finished).toLocaleString("en")}:\n${last.report.slice(0, 1200)}` : w.prompt;
    for (let turn = 0; ; turn++) {
      const { run, answer } = await send(chat, { text }, { task: w.id });
      const r = getRun(run);
      // It may have been paused or stopped while the message was being prepared.
      if (me.why) r.ctl.abort();
      if (!r.done) await once(r.bus, "end");
      if (!findAgent(a.id)) return;
      const m = JSON.parse((db.prepare("SELECT parts FROM messages WHERE id=?").get(answer.id) as any)?.parts || "[]") as any[];
      const meta = JSON.parse((db.prepare("SELECT meta FROM messages WHERE id=?").get(answer.id) as any)?.meta || "{}");
      report = me.report || m.filter((p) => p.type === "text" && p.text.trim()).at(-1)?.text.trim() || report;
      if (meta.stopped) { status = me.why?.startsWith("Stopped at the limit") ? "failed" : "stopped"; report = [me.why || "You stopped it.", report].filter(Boolean).join("\n\n"); break; }
      if (meta.error) { status = "failed"; report = [meta.error, report].filter(Boolean).join("\n\n"); break; }
      if (!w.persist || me.report) break;
      if (turn === 9) { status = "failed"; report = `It ended ten turns without saying it was finished.\n\n${report}`; break; }
      text = "Look at the task again. If any part is left, do it now with your tools. If everything is done or you are stuck, call finish_task with your report.";
    }
  } catch (e) { status = me.why ? "stopped" : "failed"; report = me.why || errText(e); } finally {
    clearInterval(clock);
    live.delete(chat);
    if (findAgent(a.id)) {
      setWork(w.id, status, report || "It finished without writing a report.");
      if (status !== "stopped") tell(findAgent(a.id), status === "done" ? `${a.name} finished: ${w.title}` : `${a.name} couldn't finish: ${w.title}`, report);
    }
    pump();
  }
}
function tick() {
  if (closing || allPaused()) return;
  const now = Date.now();
  for (const t of (db.prepare("SELECT t.* FROM agent_tasks t JOIN agents a ON a.id=t.agent WHERE t.active=1 AND a.paused=0 AND t.next<=?").all(now) as any[]).map(asTask)) {
    const missed = now - t.next! > 120000 && !t.late;
    const next = nextTime(t.schedule, now);
    db.prepare("UPDATE agent_tasks SET next=?, active=? WHERE id=?").run(next, Number(next !== null), t.id);
    // A task that is still going isn't started a second time.
    if (db.prepare("SELECT 1 FROM agent_runs WHERE task=? AND status IN ('queued','running')").get(t.id)) continue;
    addWork(getAgent(t.agent), { task: t, title: t.title, prompt: t.prompt, persist: t.persist }, missed ? "missed" : "queued", missed ? `LocAI wasn't running at ${new Date(t.next!).toLocaleString("en")}.` : null);
  }
}
export function startAgents(tellUser?: (n: Notice) => void) {
  closing = false;
  notify = tellUser || (() => {});
  setHosts(host);
  db.prepare("UPDATE agent_runs SET status='stopped', report='LocAI was closed before this finished.', finished=? WHERE status IN ('queued','running')").run(Date.now());
  tick();
  timer = setInterval(tick, 5000);
}
export function stopAgents() {
  closing = true;
  clearInterval(timer);
  for (const l of live.values()) l.why = "LocAI was closed before this finished.";
}

// ---- What the Agents page uses.
function stopAll(agent: string, why: string) {
  for (const l of live.values()) if (l.work.agent === agent) l.why = why;
  db.prepare("UPDATE agent_runs SET status='stopped', report=?, finished=? WHERE agent=? AND status='queued'").run(why, Date.now(), agent);
  for (const c of db.prepare("SELECT id FROM chats WHERE agent=?").all(agent) as { id: string }[]) runOf(c.id)?.ctl.abort();
}
function state(a: Agent) {
  const chats = db.prepare("SELECT id,title FROM chats WHERE agent=?").all(a.id) as { id: string; title: string }[];
  const going = chats.flatMap((c) => { const r = runOf(c.id); return r ? [{ chat: c.id, title: c.title, run: r.id, held: !!r.held, asking: r.asking && { ...r.asking } }] : []; });
  const one = (sql: string) => db.prepare(sql).get(a.id) as any;
  return {
    ...a, going, asking: going.filter((g) => g.asking), unseen: one("SELECT COUNT(*) n FROM agent_runs WHERE agent=? AND seen=0 AND status IN ('done','failed','missed')").n as number,
    queued: one("SELECT COUNT(*) n FROM agent_runs WHERE agent=? AND status='queued'").n as number,
    suggested: one("SELECT COUNT(*) n FROM agent_tasks WHERE agent=? AND suggested=1").n as number,
    next: one("SELECT MIN(next) n FROM agent_tasks WHERE agent=? AND active=1").n as number | null,
  };
}
export const listAgents = () => ({ paused: allPaused(), agents: (db.prepare("SELECT * FROM agents ORDER BY created").all() as any[]).map((r) => state(asAgent(r))) });
export function agentDetail(id: string) {
  const a = getAgent(id);
  return {
    ...state(a), allPaused: allPaused(), notes: notes(id), noteRoom: NOTES,
    tasks: (db.prepare("SELECT * FROM agent_tasks WHERE agent=? ORDER BY suggested DESC, created").all(id) as any[]).map(asTask),
    runs: db.prepare("SELECT * FROM agent_runs WHERE agent=? ORDER BY id DESC LIMIT 100").all(id),
    chats: db.prepare("SELECT id,title,updated FROM chats WHERE agent=? AND leaf IS NOT NULL AND id NOT IN (SELECT chat FROM agent_runs WHERE chat IS NOT NULL) ORDER BY updated DESC LIMIT 100").all(id),
  };
}
export function saveAgent(b: { id?: string; name?: string; config?: Partial<AgentConfig> }) {
  const old = b.id ? getAgent(b.id) : null;
  const name = String(b.name ?? old?.name ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!name) throw new AppError("Give the agent a name.");
  const c = { ...defaults, ...old?.config, ...b.config };
  const whole = (n: unknown, a: number, z: number, what: string) => { if (!Number.isInteger(n) || (n as number) < a || (n as number) > z) throw new AppError(`${what} must be between ${a} and ${z}.`); };
  whole(c.rounds, 1, 200, "Rounds of tool use"); whole(c.minutes, 1, 720, "Minutes of work"); whole(c.patience, 1, 1440, "Minutes to wait for you");
  if (c.access) {
    const p = c.access;
    if (!levels.includes(p.access) || !Array.isArray(p.accessFolders)) throw new AppError("Choose an access level.");
    checkAccess(p, old?.config.access?.accessFolders || []);
    c.access = { access: p.access, accessFolders: p.accessFolders, accessAsk: p.accessAsk ?? "changes", webAccess: p.webAccess === true, browserAccess: p.browserAccess === true, mcpAsk: p.mcpAsk !== false, mcp: p.mcp === true, makeMedia: p.makeMedia === true };
  }
  const config: AgentConfig = {
    role: String(c.role).slice(0, 8000), model: String(c.model), face: Math.abs(Math.floor(Number(c.face))) || 0, tone: Math.abs(Math.floor(Number(c.tone))) || 0, thinking: c.thinking === false ? false : undefined,
    temperature: typeof c.temperature === "number" ? c.temperature : undefined, collections: Array.isArray(c.collections) ? c.collections.map(String) : [], access: c.access || null, rounds: c.rounds, minutes: c.minutes, patience: c.patience, notify: c.notify !== false,
  };
  const id = old?.id || newId();
  db.prepare("INSERT INTO agents(id,name,config,created) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name, config=excluded.config").run(id, name, JSON.stringify(config), Date.now());
  recheck();
  if (config.access && !config.access.browserAccess) takeAllBack((db.prepare("SELECT id FROM chats WHERE agent=?").all(id) as { id: string }[]).map((c) => c.id));
  changed();
  return { id };
}
export function deleteAgent(id: string) {
  getAgent(id);
  stopAll(id, "The agent was deleted.");
  for (const c of db.prepare("SELECT id FROM chats WHERE agent=?").all(id) as { id: string }[]) deleteChat(c.id);
  db.prepare("DELETE FROM agents WHERE id=?").run(id);
  recheck();
  changed();
}
/** Moves tasks that came due during a pause to their next time, so they don't all start at once. */
function skipOverdue(id: string | null) {
  const now = Date.now();
  for (const t of (db.prepare("SELECT * FROM agent_tasks WHERE active=1 AND next<=? AND (? IS NULL OR agent=?)").all(now, id, id) as any[]).map(asTask)) {
    const next = nextTime(t.schedule, now);
    db.prepare("UPDATE agent_tasks SET next=?, active=? WHERE id=?").run(next, Number(next !== null), t.id);
  }
}
export function pauseAgent(id: string, paused: boolean) {
  const a = getAgent(id);
  if (!paused && a.paused) skipOverdue(id);
  db.prepare("UPDATE agents SET paused=? WHERE id=?").run(Number(paused), id);
  if (paused) stopAll(id, "Stopped because you paused the agent.");
  changed();
  pump();
}
export function pauseAll(paused: boolean) {
  if (!paused && allPaused()) skipOverdue(null);
  kvSet("agentsPaused", paused);
  if (paused) for (const a of db.prepare("SELECT id FROM agents").all() as { id: string }[]) stopAll(a.id, "Stopped because you paused all agents.");
  changed();
  pump();
}
export function markSeen(id: string) { if (db.prepare("UPDATE agent_runs SET seen=1 WHERE agent=? AND seen=0 AND finished IS NOT NULL").run(id).changes) changed(); }
export const talk = (id: string) => createChat({ model: getAgent(id).config.model }, id);
export function giveWork(id: string, b: { task?: string; text?: string; persist?: boolean }) {
  const a = getAgent(id);
  if (a.paused || allPaused()) throw new AppError(`${a.name} is paused. Resume it first.`);
  if (!a.config.model) throw new AppError(`Choose a model for ${a.name} first.`);
  if (b.task) { const t = findTask(id, b.task); return addWork(a, { task: t, title: t.title, prompt: t.prompt, persist: t.persist }); }
  const text = String(b.text ?? "").trim();
  if (!text) throw new AppError("Write what the agent should do.");
  return addWork(a, { title: text.replace(/\s+/g, " ").slice(0, 60), prompt: text, persist: !!b.persist });
}
export function stopRun(id: string, run: number) {
  const w = db.prepare("SELECT * FROM agent_runs WHERE id=? AND agent=?").get(run, id) as unknown as Work | undefined;
  if (!w) throw notFound("That work");
  if (w.status === "queued") return setWork(run, "stopped", "You stopped it before it started.");
  const l = w.chat && live.get(w.chat);
  if (l) { l.why = "You stopped it."; runOf(w.chat!)?.ctl.abort(); }
}
export function saveNote(id: string, b: { id?: number; text: string }) {
  getAgent(id);
  if (b.id) deleteNote(id, b.id);
  addNote(id, b.text, "user");
}
export function deleteNote(id: string, note: number) { db.prepare("DELETE FROM agent_notes WHERE agent=? AND id=?").run(id, note); changed(); }
/** After this nothing learned earlier reaches the agent again, so it no longer counts as having seen private files. */
export function clearNotes(id: string) {
  getAgent(id);
  db.prepare("DELETE FROM agent_notes WHERE agent=?").run(id);
  db.prepare("UPDATE agents SET private=0, sites='[]', fresh=? WHERE id=?").run(Date.now(), id);
  changed();
}
const findTask = (agent: string, id: string) => { const r = db.prepare("SELECT * FROM agent_tasks WHERE id=? AND agent=?").get(id, agent); if (!r) throw notFound("That task"); return asTask(r); };
export function saveTask(agent: string, b: any, suggested = false) {
  getAgent(agent);
  const old = b.id ? findTask(agent, b.id) : null;
  const title = String(b.title ?? old?.title ?? "").trim().slice(0, 80), prompt = String(b.prompt ?? old?.prompt ?? "").trim().slice(0, 8000);
  if (!title || !prompt) throw new AppError("Give the task a name and say what to do.");
  const same = old && (!b.schedule || JSON.stringify(b.schedule) === JSON.stringify(old.schedule));
  const schedule = same ? old.schedule : checkSchedule(b.schedule);
  let active = (b.active ?? old?.active ?? true) && schedule.kind !== "hand";
  const next = active ? (same && old.active && old.next ? old.next : nextTime(schedule, Date.now())) : null;
  if (active && next === null) throw new AppError("Choose a time that is still to come.");
  const id = old?.id || newId();
  db.prepare("INSERT INTO agent_tasks(id,agent,title,prompt,schedule,persist,late,active,suggested,next,created) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, prompt=excluded.prompt, schedule=excluded.schedule, persist=excluded.persist, late=excluded.late, active=excluded.active, suggested=excluded.suggested, next=excluded.next")
    .run(id, agent, title, prompt, JSON.stringify(schedule), Number(b.persist ?? old?.persist ?? false), Number(b.late ?? old?.late ?? true), Number(active), Number(suggested), next, Date.now());
  changed();
  return { id };
}
export function deleteTask(agent: string, id: string) { findTask(agent, id); db.prepare("DELETE FROM agent_tasks WHERE id=?").run(id); changed(); }
