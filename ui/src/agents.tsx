import { CalendarClock, CircleCheck, CircleX, Clock, MessageSquare, Pause, Pencil, Play, Plus, Settings2, Square, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { del, post, span, useData, when } from "./api";
import { AgentSkills, EnginePick } from "./hermes";
import { Levels, levelName } from "./access";
import { Question } from "./chat";
import { Markdown } from "./markdown";
import { ProgramAccess, programs } from "./program";
import { Button, Confirm, Dialog, Empty, Field, Icon, ModelPicker, Num, Page, Problem, Switch, Tabs, toast, useAction, useApp } from "./ui";

// Every agent has a face: a block with a window for its eyes. The eyes close while it is paused and light up while it works.
const bodies = ["M8 10h32v30H8z", "M24 5 43 16v20L24 44 5 36V16z", "M24 6a18 18 0 0 1 18 18v17H6V24A18 18 0 0 1 24 6z", "M14 8h20l9 34H5z", "M8 14h9V7h14v7h9v27H8z", "M24 5a19 19 0 1 1 0 38 19 19 0 0 1 0-38z"];
const tones = ["#2f7fae", "#b9702a", "#4c8a5b", "#8a62a8", "#b1505a", "#5b6f7f"];
export function Face({ face, tone, mood = "", size = 40 }: { face: number; tone: number; mood?: "" | "paused" | "working"; size?: number }) {
  return <svg className={`face ${mood}`} viewBox="0 0 48 48" width={size} height={size} aria-hidden="true"><path d={bodies[face % bodies.length]} fill={tones[tone % tones.length]} stroke={tones[tone % tones.length]} strokeWidth="4" strokeLinejoin="round" /><rect x="12" y="20" width="24" height="13" rx="4" fill="#14232f" />{mood === "paused" ? <path d="M16 27h5M27 27h5" stroke="#9fb2c0" strokeWidth="2.4" strokeLinecap="round" /> : <g className="eyes" fill={mood === "working" ? "#e8a33d" : "#fff"}><rect x="16.5" y="23" width="4" height="7" rx="2" /><rect x="27.5" y="23" width="4" height="7" rx="2" /></g>}</svg>;
}
export const moodOf = (a: any, all = false) => (a.paused || all ? "paused" : a.going.length ? "working" : "") as "" | "paused" | "working";

const pad = (n: number) => String(n).padStart(2, "0");
const local = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], week = [1, 2, 3, 4, 5, 6, 0];
export function scheduleText(s: any) {
  if (s.kind === "hand") return "Only when you start it";
  if (s.kind === "once") return `Once, ${when(s.at)}`;
  if (s.kind === "every") return s.minutes % 1440 === 0 ? (s.minutes === 1440 ? "Every 24 hours" : `Every ${s.minutes / 1440} days`) : s.minutes % 60 === 0 ? (s.minutes === 60 ? "Every hour" : `Every ${s.minutes / 60} hours`) : `Every ${s.minutes} minutes`;
  const time = new Date(`2020-01-01T${s.time}`).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }), d = [...s.days].sort().join();
  return `${d === "0,1,2,3,4,5,6" ? "Every day" : d === "1,2,3,4,5" ? "Weekdays" : week.filter((x) => s.days.includes(x)).map((x) => dayNames[x]).join(", ")} at ${time}`;
}
function line(a: any, all: boolean) {
  if (a.asking.length) return `Needs your OK: ${a.asking[0].asking.label}`;
  if (a.going.some((g: any) => g.held)) return "Waiting for you in the browser";
  if (a.paused || all) return "Paused";
  if (a.waitsFor) return `Waiting for ${a.waitsFor} to report`;
  if (a.going.length) return `Working on: ${a.going[0].title}`;
  if (a.queued) return "Waiting for its turn";
  return a.next ? `Next task ${when(a.next)}` : "Ready";
}

/** A question from an agent, answered without opening its chat. */
function Ask({ g, name }: { g: any; name?: string }) {
  const { go } = useApp();
  const [busy, act] = useAction();
  const p = g.asking;
  let args: any = {};
  try { args = JSON.parse(p.args); } catch { /* Shown in the chat as it came. */ }
  const text = args.code ?? args.command ?? Object.entries(args).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n");
  const answer = (ok: boolean) => act(() => post(`runs/${g.run}/approve`, { call: p.id, ok }));
  return <section className="card setup"><div className="row between"><h2>{name ? `${name} asks: ` : ""}{p.label}</h2><button type="button" className="link" onClick={() => go("chat", g.chat)}>See the whole chat</button></div>
    {p.note && <p>{p.note}</p>}{text && <pre className="asked">{text}</pre>}
    {p.ask ? <Question q={p.ask} online={p.online} reply={(r) => void act(() => post(`runs/${g.run}/reply`, { call: p.id, ...r }))} /> : <div className="row end"><Button busy={busy} onClick={() => answer(false)}>Decline</Button><Button kind="main" busy={busy} onClick={() => answer(true)}>Allow once</Button></div>}</section>;
}

const starts: [string, string, any][] = [
  ["Start from nothing", "You write the instructions.", { name: "", config: { role: "", face: 0, tone: 0 } }],
  ["Folder keeper", "Sorts and names files in a folder you pick.", { name: "Tidy", config: { role: "Keep the chosen folder in order. Look for files that are loose, badly named or duplicated. Suggest a simple set of subfolders, remember what the user agreed to, and follow it from then on. Move and rename files, but never delete anything unless the user asks for it.", face: 3, tone: 2 } }],
  ["News reader", "Follows subjects on the web and reports what is new.", { name: "Scout", config: { role: "Follow the subjects the user names. Search the web, open the pages that matter and report only what is new since your last report. Give the source link for each point, and say when you couldn't confirm something.", face: 5, tone: 0 } }],
  ["Notes helper", "Turns rough notes into summaries and to-do lists.", { name: "Jot", config: { role: "Read the user's notes in the chosen folder. Pull out decisions, open questions and things to do, with dates when the notes give them. Write the result as a short Markdown file. Never change the original notes.", face: 2, tone: 3 } }],
];

function AgentForm({ start, done }: { start: any; done: (id: string) => void }) {
  const { status, go } = useApp();
  const [name, setName] = useState(start.name), [c, setC] = useState<any>({ model: localStorage.getItem("model") || "", collections: [], access: null, rounds: 40, minutes: 30, patience: 60, notify: true, team: true, engine: "locai", ...start.config });
  const cols = useData<any[]>("collections", ["documents"]);
  const [busy, act] = useAction();
  const [sure, setSure] = useState(false), [folder, setFolder] = useState("");
  const set = (b: any) => setC((x: any) => ({ ...x, ...b }));
  const s = status?.settings, p = c.access;
  const limit = (b: any) => set({ access: { ...p, ...b } });
  const separate = (on: boolean) => set({ access: on ? { access: "off", accessFolders: [], accessAsk: s.accessAsk === "never" ? "commands" : s.accessAsk, webAccess: false, browserAccess: false, screenAccess: false, mcpAsk: true, mcp: false, makeMedia: false } : null });
  const add = (f: string | null) => { if (f && !p.accessFolders.includes(f)) limit({ accessFolders: [...p.accessFolders, f] }); setFolder(""); };
  const save = async () => { const r = await post("agents", { id: start.id, name, config: c }); done(r.id); };
  const risky = p?.access === "full" && start.config.access?.access !== "full";
  if (!s) return null;
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); if (risky) setSure(true); else void act(save, start.id ? "Agent saved" : "Agent created"); }}>
    <section className="card"><div className="row faces"><Face face={c.face} tone={c.tone} size={64} /><div className="grow"><Field label="Name"><input value={name} maxLength={60} required onChange={(e) => setName(e.target.value)} /></Field></div></div>
      <div className="row wrap" role="group" aria-label="Shape">{bodies.map((_, i) => <button type="button" key={i} className="swatch" aria-label={`Shape ${i + 1}`} aria-pressed={c.face === i} onClick={() => set({ face: i })}><Face face={i} tone={c.tone} size={30} /></button>)}</div>
      <div className="row wrap" role="group" aria-label="Color">{tones.map((t, i) => <button type="button" key={t} className="swatch" aria-label={`Color ${i + 1}`} aria-pressed={c.tone === i} onClick={() => set({ tone: i })}><i style={{ background: t }} /></button>)}</div>
      <Field label="Instructions" help="What it is for, how it should work, and what it must leave alone."><textarea rows={6} value={c.role} onChange={(e) => set({ role: e.target.value })} /></Field></section>
    <section className="card"><h2>Model</h2><ModelPicker value={c.model} set={(model) => set({ model })} /><p className="help">Pick one that handles tools well. Larger models follow long tasks more reliably.</p>
      <Switch label="Think before answering" help="For models that can reason step by step." on={c.thinking !== false} set={(b) => set({ thinking: b ? undefined : false })} />
      {!!cols.data?.length && <fieldset><legend>Documents it can search</legend>{cols.data.map((d) => <Switch key={d.id} label={d.name} on={c.collections.includes(d.id)} set={(b) => set({ collections: b ? [...c.collections, d.id] : c.collections.filter((x: string) => x !== d.id) })} />)}</fieldset>}</section>
    <EnginePick value={c.engine} model={c.model} set={(engine) => set({ engine })} />
    <section className="card"><h2>What it may do on this computer</h2><p className="help">Only you can change this. An agent can't raise its own access.</p>
      <fieldset className="choices"><legend className="hide">Whose limits it follows</legend>
        <label><input type="radio" name="whose" checked={!p} onChange={() => separate(false)} /><span><b>Same as chats</b><small>Now: {levelName(s.access)}{s.webAccess ? ", with web" : ", no web"}{window.desktop && (s.browserAccess ? ", with the browser" : ", no browser")}. It follows every change you make on the Access page.</small></span></label>
        <label><input type="radio" name="whose" checked={!!p} onChange={() => p || separate(true)} /><span><b>Its own limits</b><small>Changes on the Access page won't affect it, in either direction.</small></span></label></fieldset>
      {!p ? <Button onClick={() => go("access")}>Open the Access page</Button> : <>
        <h3>Files and programs</h3><Levels name="agent-level" now={p.access} busy={false} pick={(access) => limit({ access })} />
        {p.access !== "off" && <div><h3>Folders</h3>{p.accessFolders.length ? <ul className="rows tight">{p.accessFolders.map((f: string) => <li key={f}><code className="grow">{f}</code><Icon label={`Remove ${f}`} onClick={() => limit({ accessFolders: p.accessFolders.filter((x: string) => x !== f) })}><Trash2 size={15} /></Icon></li>)}</ul> : p.access !== "full" && <p className="fair">No folder is chosen, so it can't open anything yet.</p>}
          {window.desktop ? <Button onClick={async () => add(await window.desktop!.pickFolder())}>Add a folder</Button> : <div className="row filters"><input aria-label="Folder path" placeholder="Full path to a folder" value={folder} onChange={(e) => setFolder(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(folder.trim()); } }} /><Button onClick={() => add(folder.trim())}>Add folder</Button></div>}</div>}
        {(p.access === "edit" || p.access === "full") && <Field label="Ask me first" help={p.accessAsk === "never" ? "Nothing will check with you, even deletions and commands." : undefined}><select value={p.accessAsk} onChange={(e) => limit({ accessAsk: e.target.value })}><option value="changes">Before every change, deletion and command</option><option value="commands">Only before deletions and commands</option><option value="never">Never</option></select></Field>}
        <Switch label="Let it use the web" help="Once it has used your files, LocAI asks before each web request, unless you chose never." on={p.webAccess} set={(webAccess) => limit({ webAccess })} />
        {window.desktop && <Switch label="Let it use the browser" help="It can use sites you are signed in to. LocAI still asks before it buys, sends, posts or deletes something." on={!!p.browserAccess} set={(browserAccess) => limit({ browserAccess })} />}
        {status.screenReady && p.access === "full" && <Switch label="Let it use the screen, mouse and keyboard" help="It takes over the mouse while it works, also when you are at the computer. A bar with a stop button shows." on={!!p.screenAccess} set={(screenAccess) => limit({ screenAccess })} />}
        {status.programs?.map((id: string) => <ProgramAccess key={id} id={id} label={`Let it use ${programs[id].name}`} now={p.programs?.[id] || "off"} set={(l) => limit({ programs: { ...p.programs, [id]: l } })} />)}
        <Switch label="Let it make pictures, video and sound" help="It uses the models from the Create page, on this computer." on={!!p.makeMedia} set={(makeMedia) => limit({ makeMedia })} />
        <Switch label="Let it use tool servers (MCP)" help="Online ones also need web access. Programs on this computer need whole computer access, unless you allowed one at every level on the Tools page." on={!!p.mcp} set={(mcp) => limit({ mcp })} />
        {p.mcp && <Switch label="Ask me before each call to a tool server" on={p.mcpAsk} set={(mcpAsk) => limit({ mcpAsk })} />}</>}</section>
    <section className="card"><h2>Working alone</h2><div className="grid3">
      <Field label="Longest time, in minutes" help="For one piece of work. Waiting for you doesn't count."><Num value={c.minutes} min={1} max={720} set={(minutes) => set({ minutes })} /></Field>
      <Field label="Most rounds of tool use" help="Stops an agent that goes in circles."><Num value={c.rounds} min={1} max={200} set={(rounds) => set({ rounds })} /></Field>
      <Field label="Wait for my OK, in minutes" help="After that it goes on without that step."><Num value={c.patience} min={1} max={1440} set={(patience) => set({ patience })} /></Field></div>
      <Switch label="Show a notification" help="When work ends or it needs your OK." on={c.notify} set={(notify) => set({ notify })} />
      <Switch label="Work with my other agents" help="It can hand part of a job to another agent, and take work from one. Handed-over work may only do what both agents may do." on={c.team} set={(team) => set({ team })} /></section>
    <div className="row end"><Button kind="main" type="submit" busy={busy}>{start.id ? "Save changes" : "Create agent"}</Button></div>
    {sure && <Confirm title={`Give ${name || "this agent"} the whole computer?`} keep="Cancel" action="Give full access" close={() => setSure(false)} run={save} text={`It can then read and change any of your files and run any program with your permissions, also while you are away. ${p.accessAsk === "never" ? "You chose never to be asked, so nothing will check with you." : "LocAI still asks you before each command and each deletion."}`} />}
  </form>;
}

function NewAgent() {
  const { go } = useApp();
  const [pick, setPick] = useState<any>(null);
  return <Page title="New agent" about="An agent keeps its instructions and memory, and can work on tasks while you do something else." actions={<Button onClick={() => go("agents")}>All agents</Button>}>
    {pick ? <AgentForm start={pick} done={(id) => go("agents", id)} /> : <ul className="rows">{starts.map(([title, text, x]) => <li key={title}><Face face={x.config.face} tone={x.config.tone} /><div className="grow"><b>{title}</b><small>{text}</small></div><Button onClick={() => setPick(x)}>Use this</Button></li>)}</ul>}
  </Page>;
}

function TaskForm({ agent, task, close }: { agent: string; task: any; close: () => void }) {
  const [t, setT] = useState<any>({ title: "", prompt: "", persist: false, late: true, ...task });
  const [s, setS] = useState<any>({ kind: "days", time: "09:00", days: [1, 2, 3, 4, 5], minutes: 60, at: Date.now() + 3600000, ...task.schedule });
  const [unit, setUnit] = useState(s.minutes % 60 ? 1 : 60);
  const [busy, act] = useAction();
  const schedule = s.kind === "hand" ? { kind: "hand" } : s.kind === "once" ? { kind: "once", at: s.at } : s.kind === "every" ? { kind: "every", minutes: s.minutes } : { kind: "days", days: s.days, time: s.time };
  return <Dialog title={task.suggested ? "Check this suggestion" : task.id ? "Change task" : "New task"} close={close} foot={<><Button onClick={close}>Cancel</Button><Button kind="main" busy={busy} onClick={() => act(async () => { await post(`agents/${agent}/tasks`, { id: task.id, title: t.title, prompt: t.prompt, persist: t.persist, late: t.late, active: s.kind !== "hand", schedule }); close(); }, "Task saved")}>{task.suggested ? "Turn it on" : "Save task"}</Button></>}>
    <Field label="Name"><input value={t.title} maxLength={80} onChange={(e) => setT({ ...t, title: e.target.value })} /></Field>
    <Field label="What to do"><textarea rows={5} value={t.prompt} onChange={(e) => setT({ ...t, prompt: e.target.value })} /></Field>
    <Field label="When"><select value={s.kind} onChange={(e) => setS({ ...s, kind: e.target.value })}><option value="days">On certain days</option><option value="every">Again and again</option><option value="once">Once</option><option value="hand">Only when I start it</option></select></Field>
    {s.kind === "days" && <><div className="row wrap" role="group" aria-label="Days">{week.map((d) => <button type="button" className="btn day" key={d} aria-pressed={s.days.includes(d)} onClick={() => setS({ ...s, days: s.days.includes(d) ? s.days.filter((x: number) => x !== d) : [...s.days, d] })}>{dayNames[d]}</button>)}</div><Field label="Time"><input type="time" value={s.time} onChange={(e) => setS({ ...s, time: e.target.value })} /></Field></>}
    {s.kind === "every" && <div className="grid2"><Field label="Every" help="At least 5 minutes."><Num value={s.minutes / unit} min={unit === 1 ? 5 : 1} set={(n) => setS({ ...s, minutes: Math.round(n * unit) })} /></Field><Field label="Unit"><select value={unit} onChange={(e) => { const u = Number(e.target.value); setS({ ...s, minutes: (s.minutes / unit) * u }); setUnit(u); }}><option value={1}>Minutes</option><option value={60}>Hours</option></select></Field></div>}
    {s.kind === "once" && <Field label="Date and time"><input type="datetime-local" value={local(s.at)} onChange={(e) => { const at = new Date(e.target.value).getTime(); if (at) setS({ ...s, at }); }} /></Field>}
    <Switch label="Keep going until it says it's finished" help="Sends it back to work if it stops early, up to ten turns." on={t.persist} set={(persist) => setT({ ...t, persist })} />
    {s.kind !== "hand" && <Switch label="Catch up if LocAI was closed" help="Runs once as soon as LocAI is open again." on={t.late} set={(late) => setT({ ...t, late })} />}
  </Dialog>;
}

const states: Record<string, string> = { queued: "Waiting for its turn", running: "Working", done: "Finished", failed: "Didn't finish", stopped: "Stopped", missed: "Missed" };
function Runs({ a }: { a: any }) {
  const { go } = useApp();
  const [, act] = useAction();
  if (!a.runs.length) return <Empty title="No work yet"><p>Give it something to do above, or set up a task that repeats.</p></Empty>;
  const stop = (r: any, all = false) => act(() => post(`agents/${a.id}/runs/${r.id}/stop${all ? "?all=1" : ""}`));
  return <ul className="rows tight works">{a.runs.map((r: any) => <li key={r.id}>{r.status === "running" ? <span className="spin" /> : r.status === "done" ? <CircleCheck className="good" size={17} /> : r.status === "failed" ? <CircleX className="poor" size={17} /> : <Clock className="muted" size={17} />}
    <div className="grow"><b>{r.title}</b><small>{a.going.find((g: any) => g.chat === r.chat)?.asking ? "Needs your OK" : r.waiting ? "Waiting for a report" : states[r.status]}, {when(r.finished || r.started || r.created)}{r.started && r.finished ? `, took ${span((r.finished - r.started) / 1000)}` : ""}</small>
      {r.from && <small>Handed over by <a href={`#/agents/${r.from.id}`}>{r.from.name}</a></small>}
      {r.kids.map((k: any) => <small key={k.id}>Handed to <a href={`#/agents/${k.agent}`}>{k.name}</a>: {k.title} ({states[k.status].toLowerCase()})</small>)}
      {r.report && <details><summary>{r.status === "done" ? "Report" : "What happened"}</summary><Markdown text={r.report} /></details>}</div>
    {(r.status === "running" || r.status === "queued") && <><Button onClick={() => stop(r)} title={r.kids.length ? "Also stops the work it handed over" : undefined}><Square size={13} />Stop</Button>{r.root && <Button onClick={() => stop(r, true)} title="Stops this and the work it is part of, with every agent in it">Stop the whole job</Button>}</>}
    {r.chat && <Button onClick={() => go("chat", r.chat)}>See every step</Button>}</li>)}</ul>;
}

function Work({ a }: { a: any }) {
  const { go } = useApp();
  const [text, setText] = useState(""), [persist, setPersist] = useState(false);
  const [busy, act] = useAction();
  const [gone, setGone] = useState<any>(null);
  return <>{a.asking.map((g: any) => <Ask key={g.asking.id} g={g} />)}
    <section className="card"><h2>Give it something to do</h2><form className="stack" onSubmit={(e) => { e.preventDefault(); void act(async () => { await post(`agents/${a.id}/work`, { text, persist }); setText(""); }, "It's on the list"); }}>
      <textarea aria-label="What it should do" rows={3} placeholder="It works on this alone and writes you a report" value={text} onChange={(e) => setText(e.target.value)} />
      <Switch label="Keep going until it says it's finished" on={persist} set={setPersist} /><div className="row end"><Button kind="main" type="submit" busy={busy} disabled={!text.trim()}>Start work</Button></div></form></section>
    <section className="card"><h2>Work</h2><Runs a={a} /></section>
    {!!a.chats.length && <section className="card"><h2>Chats</h2><ul className="rows tight">{a.chats.map((c: any) => <li key={c.id}><div className="grow"><a href={`#/chat/${c.id}`}><b>{c.title}</b></a><small>{when(c.updated)}</small></div><Button onClick={() => go("chat", c.id)}>Open</Button><Icon label={`Delete ${c.title}`} onClick={() => setGone(c)}><Trash2 size={15} /></Icon></li>)}</ul></section>}
    {gone && <Confirm title="Delete this chat?" text={`"${gone.title}" and its messages will be gone for good.`} action="Delete chat" close={() => setGone(null)} run={async () => { await del(`chats/${gone.id}`); }} />}</>;
}

function Tasks({ a }: { a: any }) {
  const [edit, setEdit] = useState<any>(null), [gone, setGone] = useState<any>(null);
  const [busy, act] = useAction();
  return <><section className="card"><div className="row between"><h2>Tasks</h2><Button onClick={() => setEdit({})}><Plus size={15} />New task</Button></div><p className="help">Tasks start while LocAI is running, also with its window closed. How to keep it running is at the bottom of the <a href="#/agents">Agents page</a>.</p>
    {a.tasks.length ? <ul className="rows tight">{a.tasks.map((t: any) => <li key={t.id}><CalendarClock size={17} className="muted" /><div className="grow"><b>{t.title}</b>{t.suggested && <span className="tag warn">Suggested by {a.name}</span>}<small>{scheduleText(t.schedule)}{t.next ? `. Next: ${when(t.next)}` : t.schedule.kind === "hand" || t.suggested ? "" : ". Off"}</small></div>
      {t.suggested ? <Button onClick={() => setEdit(t)}>Check it</Button> : <><Button busy={busy} onClick={() => act(() => post(`agents/${a.id}/work`, { task: t.id }), "It's on the list")}>Run now</Button>
        {t.schedule.kind !== "hand" && <Button busy={busy} onClick={() => act(() => post(`agents/${a.id}/tasks`, { id: t.id, active: !t.active }))}>{t.active ? "Turn off" : "Turn on"}</Button>}<Icon label={`Change ${t.title}`} onClick={() => setEdit(t)}><Pencil size={15} /></Icon></>}
      <Icon label={`Delete ${t.title}`} onClick={() => setGone(t)}><Trash2 size={15} /></Icon></li>)}</ul> : <Empty title="No tasks yet"><p>Set one up to have {a.name} do the same job every day, every hour or at a set time.</p></Empty>}</section>
    {edit && <TaskForm agent={a.id} task={edit} close={() => setEdit(null)} />}
    {gone && <Confirm title="Delete this task?" text={`"${gone.title}" won't run again. Its past reports are kept.`} action="Delete task" close={() => setGone(null)} run={() => del(`agents/${a.id}/tasks/${gone.id}`)} />}</>;
}

function Memory({ a }: { a: any }) {
  const [text, setText] = useState(""), [edit, setEdit] = useState<any>(null), [clear, setClear] = useState(false);
  const [busy, act] = useAction();
  const used = a.notes.reduce((n: number, x: any) => n + x.text.length, 0);
  return <section className="card"><div className="row between"><h2>What {a.name} remembers</h2>{!!(a.notes.length || a.skills.length) && <Button onClick={() => setClear(true)}>Clear memory</Button>}</div>
    <p className="help">It reads all of this before every chat and task, and adds to it as it learns. {Math.round((used / a.noteRoom) * 100)}% of its memory is used.</p>
    <form className="row filters" onSubmit={(e) => { e.preventDefault(); void act(async () => { await post(`agents/${a.id}/notes`, { text }); setText(""); }, "Added"); }}><input aria-label="Something to remember" placeholder="Something it should always know" value={text} onChange={(e) => setText(e.target.value)} /><Button type="submit" busy={busy} disabled={!text.trim()}>Add</Button></form>
    <ul className="rows tight">{a.notes.map((n: any) => <li key={n.id}><div className="grow"><span>{n.text}</span><small>{n.author === "user" ? "Added by you" : `Noted by ${a.name}`}, {when(n.at)}</small></div><Icon label="Change this note" onClick={() => setEdit(n)}><Pencil size={15} /></Icon><Icon label="Remove this note" onClick={() => act(() => del(`agents/${a.id}/notes/${n.id}`))}><Trash2 size={15} /></Icon></li>)}</ul>
    {edit && <Dialog title="Change note" close={() => setEdit(null)} foot={<Button kind="main" busy={busy} onClick={() => act(async () => { await post(`agents/${a.id}/notes`, edit); setEdit(null); }, "Note saved")}>Save note</Button>}><Field label="Note"><textarea rows={4} value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} /></Field></Dialog>}
    {clear && <Confirm title={`Clear what ${a.name} remembers?`} text={`Its notes ${a.skills.length ? "and the skills it wrote " : ""}are removed, and earlier reports no longer reach it. Its instructions, tasks and chats stay.`} action="Clear memory" close={() => setClear(false)} run={() => del(`agents/${a.id}/notes`)} />}</section>;
}

function Activity({ a }: { a: any }) {
  const log = useData<any[]>(`access/log?agent=${a.id}`, ["access"]);
  return <section className="card"><h2>What {a.name} did on this computer</h2><p className="help">Every file, command, web page and tool server it used. The steps of each piece of work are in its chat.</p>
    {log.data?.length ? <ul className="rows tight">{log.data.map((l) => <li key={l.id}><div className="grow"><b>{l.label}</b><small className="clip">{l.detail}</small></div><small className="outcome">{l.outcome}<br />{when(l.at)}</small></li>)}</ul> : <Empty title="Nothing yet" />}</section>;
}

function Agent({ id, tab }: { id: string; tab: string }) {
  const { go } = useApp();
  const { data: a, error } = useData<any>(`agents/${id}`, ["agents", "chats"]);
  const [busy, act] = useAction();
  const [gone, setGone] = useState(false);
  useEffect(() => { if (a?.unseen && !document.hidden) void post(`agents/${id}/seen`).catch(() => {}); }, [a?.unseen, id]);
  if (error) return <Page title="Agent" actions={<Button onClick={() => go("agents")}>All agents</Button>}><Problem text={error} /></Page>;
  if (!a) return null;
  const off = a.paused || a.allPaused, waiting = a.suggested ? `Tasks (${a.suggested} new)` : "Tasks";
  return <Page title={a.name} about={line(a, a.allPaused)} actions={<><Button onClick={() => go("agents")}>All agents</Button>
    <Button busy={busy} onClick={() => act(() => (a.allPaused ? post("agents/pause", { paused: false }) : post(`agents/${id}/pause`, { paused: !a.paused })))}>{off ? <Play size={15} /> : <Pause size={15} />}{a.allPaused ? "Resume all agents" : off ? "Resume" : "Pause"}</Button>
    <Button kind="main" disabled={off || busy} onClick={() => act(async () => go("chat", (await post(`agents/${id}/talk`)).id))}><MessageSquare size={15} />Chat</Button></>}>
    <div className="row"><Face face={a.config.face} tone={a.config.tone} mood={moodOf(a, a.allPaused)} size={52} /><p className="grow muted clamp">{a.config.role || "No instructions yet."}</p></div>
    {!a.config.model && <Problem text="Choose a model for this agent under Setup before it can work." />}
    <Tabs value={tab} set={(t) => go("agents", t === "work" ? id : `${id}/${t}`)} items={[["work", "Work"], ["tasks", waiting], ["memory", "Memory"], ...(a.config.engine === "hermes" || a.skills.length ? [["skills", "Skills"] as [string, string]] : []), ["activity", "Activity"], ["setup", "Setup"]]} />
    {tab === "tasks" ? <Tasks a={a} /> : tab === "memory" ? <Memory a={a} /> : tab === "skills" ? <AgentSkills a={a} /> : tab === "activity" ? <Activity a={a} /> : tab === "setup" ? <><AgentForm key={a.id} start={a} done={() => {}} /><section className="card"><div className="row between"><div><h2>Delete this agent</h2><p className="help">Files it made are kept.</p></div><Button kind="danger" onClick={() => setGone(true)}>Delete agent</Button></div></section></> : <Work a={a} />}
    {gone && <Confirm title={`Delete ${a.name}?`} text="Its memory, skills, tasks, reports and chats will be gone for good. Files it made are kept." action="Delete agent" close={() => setGone(false)} run={async () => { await del(`agents/${id}`); go("agents"); toast("Agent deleted"); }} />}
  </Page>;
}

/** How agents go on while nobody has LocAI open. */
export function KeepGoing() {
  const { data, reload } = useData<any>("agents", ["agents"]);
  const [, act] = useAction();
  const b = data?.background;
  if (!b) return null;
  const save = (x: any) => void act(async () => { await post("agents/background", x); reload(); });
  return <section className="card"><h2>Keep working while the computer is on</h2>
    <p className="help">Agents go on when you close the window. Only Quit in the menu of the icon near the clock stops them, and unfinished work goes on at the next start.</p>
    {b.start && <Switch label="Start LocAI when I sign in to Windows" help={b.start.blocked ? "Turned off in Windows' own list of startup apps. Turning it on here allows it there too." : "It starts without a window, as an icon near the clock, once you have an agent or a paired phone."} on={b.start.on} set={(start) => save({ start })} />}
    <Switch label="Keep the computer awake while agents work" help="The screen can still turn off. A laptop that runs on battery sleeps as usual." on={b.awake} set={(awake) => save({ awake })} />
    <p className="help">Nothing runs while the computer sleeps, is off or you are signed out. Tasks that were due then run afterwards, unless you turned that off for a task. Locking the screen is fine.</p></section>;
}

export function AgentsPage() {
  const { arg, go } = useApp();
  const { data } = useData<any>("agents", ["agents", "chats"]);
  const [busy, act] = useAction();
  const [id, tab] = arg.split("/");
  if (id === "new") return <NewAgent />;
  if (id) return <Agent key={id} id={id} tab={tab || "work"} />;
  if (!data) return null;
  return <Page title="Agents" about="Agents remember things, work alone and repeat tasks for you." actions={<>{!!data.agents.length && <Button busy={busy} onClick={() => act(() => post("agents/pause", { paused: !data.paused }), data.paused ? "Agents can work again" : "All agents are paused")}>{data.paused ? <Play size={15} /> : <Pause size={15} />}{data.paused ? "Resume all agents" : "Pause all agents"}</Button>}<Button kind="main" onClick={() => go("agents", "new")}><Plus size={15} />New agent</Button></>}>
    {data.agents.flatMap((a: any) => a.asking.map((g: any) => <Ask key={g.asking.id} g={g} name={a.name} />))}
    {data.agents.length ? <ul className="rows">{data.agents.map((a: any) => <li key={a.id}><Face face={a.config.face} tone={a.config.tone} mood={moodOf(a, data.paused)} /><div className="grow"><a href={`#/agents/${a.id}`}><b>{a.name}</b></a>{a.unseen > 0 && <span className="tag">{a.unseen} new {a.unseen === 1 ? "report" : "reports"}</span>}{a.suggested > 0 && <span className="tag warn">Suggests a task</span>}<small className="clip">{line(a, data.paused)}</small></div>
      {!data.paused && <Icon label={a.paused ? `Resume ${a.name}` : `Pause ${a.name}`} onClick={() => act(() => post(`agents/${a.id}/pause`, { paused: !a.paused }))}>{a.paused ? <Play size={16} /> : <Pause size={16} />}</Icon>}<Button onClick={() => go("agents", a.id)}>Open</Button></li>)}</ul>
      : <Empty title="No agents yet"><p>Make one for a job you'd like done more than once, such as sorting a folder or following the news on a subject.</p></Empty>}
    {!!data.agents.length && <KeepGoing />}
  </Page>;
}

/** Stands in for the model and access controls when a chat is with an agent. */
export function AgentBar({ id }: { id: string }) {
  const { go } = useApp();
  const { data: a } = useData<any>(`agents/${id}`, ["agents"]);
  if (!a) return null;
  return <><button type="button" className="btn quiet" onClick={() => go("agents", id)}><Face face={a.config.face} tone={a.config.tone} mood={moodOf(a, a.allPaused)} size={24} />{a.name}</button><Icon label={`Change how ${a.name} works`} onClick={() => go("agents", `${id}/setup`)}><Settings2 size={17} /></Icon></>;
}
