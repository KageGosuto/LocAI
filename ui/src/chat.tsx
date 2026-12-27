import { splitThinking } from "../../server/thinking";
import { Aloud, Dictate, hear, isSound } from "./listen";
import { Box, Cuboid, Check, ChevronLeft, ChevronRight, Copy, Download, FileText, FolderOpen, Globe, Paperclip, Pencil, Pin, Plus, RefreshCw, Search, Send, SlidersHorizontal, Sparkles, Square, Telescope, Trash2, UserPlus, Wrench, X } from "lucide-react";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SceneEditor } from "./scene";
import { Solid } from "./solid";
import { DeckMade } from "./study";
import { DataChart } from "./datachart";
import { base64, call, del, get, patch, post, onPhone, saveFile, useData } from "./api";
import { AccessButton } from "./access";
import { AgentBar } from "./agents";
import { Browser } from "./browser";
import { ProgramSide, programs } from "./program";
import { Canvas, type Piece } from "./canvas";
import { Offers } from "./tools";
import { SkillButton, useSkillPick } from "./skills";
import { Markdown } from "./markdown";
import { Button, Confirm, Field, Icon, ModelPicker, Num, Popover, Problem, Switch, Thinking, toast, useAction, useApp } from "./ui";

export function ChatList() {
  const { arg, go } = useApp();
  const [q, setQ] = useState("");
  const { data } = useData<any[]>(`chats?q=${encodeURIComponent(q)}`, ["chats"]);
  const [gone, setGone] = useState<any>(null);
  return <div className="chats grow">
    <div className="row"><label className="search"><Search size={14} /><input type="search" placeholder="Search chats" aria-label="Search chats" value={q} onChange={(e) => setQ(e.target.value)} /></label><Icon label="New chat" onClick={() => go("chat")}><Plus size={17} /></Icon></div>
    <ul>{data?.map((c) => <li key={c.id} className={c.id === arg ? "on" : ""}><a href={`#/chat/${c.id}`} aria-current={c.id === arg ? "page" : undefined}>{c.title}</a>
      <Icon label={c.pinned ? "Unpin" : "Pin"} className={c.pinned ? "lit" : ""} onClick={() => void patch(`chats/${c.id}`, { pinned: !c.pinned })}><Pin size={13} /></Icon>
      <Icon label="Delete chat" onClick={() => setGone(c)}><Trash2 size={13} /></Icon></li>)}</ul>
    {gone && <Confirm title="Delete this chat?" text={`"${gone.title}" and its messages will be gone for good.`} action="Delete chat" close={() => setGone(null)} run={async () => { await del(`chats/${gone.id}`); if (arg === gone.id) go("chat"); }} />}
  </div>;
}

function Options({ o, set, close, project, move }: { o: any; set: (o: any) => void; close: () => void; project: string; move: (id: string) => void }) {
  const { status } = useApp();
  const presets = useData<any[]>("presets"), projects = useData<any[]>("projects", ["projects"]).data;
  const cols = useData<any[]>("collections", ["documents"]);
  const s = o.sampling || {};
  const sam = (k: string, v: number) => set({ ...o, sampling: { ...s, [k]: v } });
  const [name, setName] = useState("");
  const [, act] = useAction();
  const flip = (k: string, list: string[] = []) => (list.includes(k) ? list.filter((x) => x !== k) : [...list, k]);
  return <aside className="options" aria-label="Chat options">
    <header><h2>Chat options</h2><Icon label="Close options" onClick={close}><X size={17} /></Icon></header>
    {!!projects?.length && <Field label="Project"><select value={project} onChange={(e) => move(e.target.value)}><option value="">None</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
    <Field label="Instructions" help="The model follows these for the whole chat."><textarea rows={4} value={o.system ?? status?.settings.systemPrompt ?? ""} onChange={(e) => set({ ...o, system: e.target.value })} /></Field>
    <Switch label="Think before answering" help="For models that can reason step by step." on={o.thinking !== false} set={(b) => set({ ...o, thinking: b ? undefined : false })} />
    {status?.settings.memory && <Switch label="Use memory in this chat" help="Off keeps this chat apart from your notes and your other chats." on={o.memory !== false} set={(b) => set({ ...o, memory: b ? undefined : false })} />}
    <fieldset><legend>Documents</legend>{cols.data?.length ? cols.data.map((c) => <Switch key={c.id} label={c.name} on={!!o.collections?.includes(c.id)} set={() => set({ ...o, collections: flip(c.id, o.collections) })} />) : <p className="help">Add files on the Documents page to use them here.</p>}</fieldset>
    {o.models?.length > 1 && <Switch label="Models see each other's answers" help="Turn this off to get separate opinions on each message. Earlier messages are always shared." on={!o.separate} set={(b) => set({ ...o, separate: b ? undefined : true })} />}
    <fieldset><legend>Sampling</legend><div className="grid2">
      <Field label="Temperature"><Num value={s.temperature ?? 0.8} step={0.05} min={0} max={2} set={(v) => sam("temperature", v)} /></Field>
      <Field label="Top P"><Num value={s.top_p ?? 0.95} step={0.05} min={0} max={1} set={(v) => sam("top_p", v)} /></Field>
      <Field label="Top K"><Num value={s.top_k ?? 40} min={0} set={(v) => sam("top_k", v)} /></Field>
      <Field label="Min P"><Num value={s.min_p ?? 0.05} step={0.01} min={0} max={1} set={(v) => sam("min_p", v)} /></Field>
      <Field label="Repeat penalty"><Num value={s.repeat_penalty ?? 1} step={0.05} min={0} set={(v) => sam("repeat_penalty", v)} /></Field>
      <Field label="Longest answer"><Num value={s.max_tokens ?? 0} min={0} step={256} set={(v) => sam("max_tokens", v)} /></Field>
    </div><p className="help">0 tokens means no limit.</p></fieldset>
    <Field label="Context length" help="How much of the chat the model keeps in view. Changing it reloads the model."><Num value={o.contextSize ?? status?.settings.contextSize ?? 8192} step={1024} min={0} set={(v) => set({ ...o, contextSize: v })} /></Field>
    <fieldset><legend>Presets</legend>
      {presets.data?.map((p) => <div className="row between" key={p.id}><button className="link" onClick={() => { set({ ...p.options, models: o.models, answering: o.answering, separate: o.separate }); toast(`Using ${p.name}`); }}>{p.name}</button><Icon label={`Delete ${p.name}`} onClick={() => act(async () => { await del(`presets/${p.id}`); await presets.reload(); })}><Trash2 size={13} /></Icon></div>)}
      <form className="row" onSubmit={(e) => { e.preventDefault(); void act(async () => { const { models, answering, separate, ...rest } = o; await post("presets", { name, options: rest }); setName(""); await presets.reload(); }, "Preset saved"); }}><input aria-label="Preset name" placeholder="Name these options" value={name} onChange={(e) => setName(e.target.value)} /><Button type="submit" disabled={!name.trim()}>Save</Button></form>
    </fieldset>
  </aside>;
}

/** The models in a shared chat. A click decides whether one answers the next message. */
function Team({ all, answering, change }: { all: string[]; answering: string[]; change: (all: string[], answering: string[]) => void }) {
  const { status } = useApp();
  const { data } = useData<any[]>("models", ["models"]);
  const { data: mem } = useData<any>(`together?models=${answering.map(encodeURIComponent).join(",")}`, ["models", "settings"]);
  const name = (r: string) => data?.find((m) => `local:${m.id}` === r)?.name || (data ? "Removed model" : "");
  const gb = (n: number) => `${(n / 1e9).toFixed(n < 1e10 ? 1 : 0)} GB`;
  return <div className="team"><div className="row wrap">{all.map((r) => { const is = answering.includes(r), ready = status?.loaded?.some((l: any) => `local:${l.id}` === r && l.status === "ready"); return <span key={r} className={`voice ${is ? "on" : ""}`}>
      <button type="button" aria-pressed={is} title={is ? "Answers the next message" : "Doesn't answer the next message"} onClick={() => { const next = is ? answering.filter((x) => x !== r) : all.filter((x) => x === r || answering.includes(x)); if (next.length) change(all, next); else toast("At least one model has to answer."); }}>{is ? <Check size={14} /> : <i />}<span>{name(r)}</span>{ready && <i className="lamp" title="Loaded" />}</button>
      <Icon label={`Take ${name(r)} out of this chat`} onClick={() => change(all.filter((x) => x !== r), answering.filter((x) => x !== r))}><X size={13} /></Icon></span>; })}
      <ModelPicker value="" skip={all} set={(r) => change([...all, r], [...answering, r])} add={(o) => <Icon label="Add a model" onClick={o}><UserPlus size={17} /></Icon>} /></div>
    {answering.length > 1 && <p className="help">Ticked models answer in this order.{mem && !mem.fits && ` ${mem.need > mem.have ? `Together they need about ${gb(mem.need)} and there is room for ${gb(mem.have)}` : `Settings allow ${mem.most} loaded at once`}, so LocAI swaps them between answers. That makes each answer slower to start.`}</p>}</div>;
}

type Answer = ((id: string, ok: boolean, rest?: string, always?: boolean) => void) & { reply: (id: string, r: any) => void };
const names: Record<string, string> = { path: "Path", from: "From", to: "To", name: "Name", text: "Text", find: "Find", replace: "Replace with", content: "Content", url: "Address", query: "Search for", start: "From line", lines: "Lines", all: "Every match", sheet: "Sheet", cells: "Cells", rows: "New rows", enter: "Press Enter", new_tab: "New tab", request: "Request", part: "Part", tab: "Tab", note: "Note", number: "Note number", report: "Report", title: "Name", prompt: "What to do", repeat: "Repeats", time: "Time", shape: "Shape", seconds: "Seconds", voice: "Voice", lyrics: "Lyrics", description: "Description", picture: "Starts from", id: "Made earlier" };
/** Pictures, sound, video and links that a tool returned. */
function Shown({ list }: { list: any[] }) {
  return <div className="shown">{list.map((m, i) => m.type === "image" ? <a key={i} href={m.url} download={m.name} title="Save a copy"><img src={m.url} alt={m.name} /></a> : m.type === "audio" ? <audio key={i} controls src={m.url} aria-label={m.name} /> : m.type === "video" ? <video key={i} controls src={m.url} aria-label={m.name} /> : m.type === "file" ? <a key={i} className="chip" href={m.url} download={m.name} title="Save a copy"><FileText size={14} />{m.name}<Download size={14} /></a> : <a key={i} className="chip" href={m.url} target="_blank" rel="noreferrer">{m.name}</a>)}</div>;
}
/** A question from a tool server: a form, a page to open, or a request to use the model. */
export function Question({ q, online, reply }: { q: any; online?: boolean; reply: (r: any) => void }) {
  const props = Object.entries<any>(q.fields?.properties || {}), must = new Set(q.fields?.required || []);
  const [v, setV] = useState<any>(() => Object.fromEntries(props.map(([k, f]) => [k, f.default ?? (f.type === "boolean" ? false : f.type === "array" ? [] : "")])));
  const set = (k: string, x: any) => setV({ ...v, [k]: x });
  const lacks = props.some(([k, f]) => must.has(k) && f.type !== "boolean" && (v[k] === "" || v[k]?.length === 0));
  const send = () => { if (q.url) window.open(q.url); reply({ action: "accept", values: Object.fromEntries(props.filter(([k]) => v[k] !== "").map(([k, f]) => [k, /^(number|integer)$/.test(f.type) ? Number(v[k]) : v[k]])) }); };
  return <form className="ask" onSubmit={(e) => { e.preventDefault(); if (!lacks) send(); }}><b>{q.title}</b><p>{q.message}</p>
    {props.map(([k, f]) => { const choices = f.enum?.map((x: string, i: number) => [x, f.enumNames?.[i] || x]) || f.oneOf?.map((x: any) => [x.const, x.title || x.const]), many = f.items?.enum?.map((x: string) => [x, x]) || f.items?.anyOf?.map((x: any) => [x.const, x.title || x.const]);
      return f.type === "boolean" ? <Switch key={k} label={f.title || k} help={f.description} on={!!v[k]} set={(b) => set(k, b)} />
        : many ? <fieldset key={k}><legend>{f.title || k}</legend>{many.map(([x, l]: string[]) => <Switch key={x} label={l} on={v[k].includes(x)} set={(b) => set(k, b ? [...v[k], x] : v[k].filter((y: string) => y !== x))} />)}</fieldset>
        : <Field key={k} label={`${f.title || k}${must.has(k) ? "" : " (optional)"}`} help={f.description}>{choices ? <select value={v[k]} onChange={(e) => set(k, e.target.value)}><option value="">Choose one</option>{choices.map(([x, l]: string[]) => <option key={x} value={x}>{l}</option>)}</select> : <input type={/^(number|integer)$/.test(f.type) ? "number" : f.format === "email" ? "email" : f.format === "date" ? "date" : "text"} value={v[k]} onChange={(e) => set(k, e.target.value)} />}</Field>; })}
    {q.url && <p className="help">Opens {new URL(q.url).host} in your browser.</p>}{props.length > 0 && <p className="help">{online ? "Your answer goes to an online service. " : ""}Don't type passwords here.</p>}
    <div className="row wrap end"><Button onClick={() => reply({ action: "decline" })}>Decline</Button><Button kind="main" type="submit" disabled={lacks}>{q.confirm || (q.url ? "Open the page" : "Send answer")}</Button></div></form>;
}
function Tool({ p, answer }: { p: any; answer: Answer }) {
  const reply = answer.reply;
  let args: any = null;
  try { args = JSON.parse(p.args); } catch { /* Shown as it came. */ }
  const state: Record<string, string> = { waiting: "Waiting for you", running: "Running", done: "Done", failed: "Failed", declined: "Declined" };
  const list = args && typeof args === "object" ? Object.entries(args).filter(([k]) => k !== "ref") : [];
  const code = args?.code ?? args?.command;
  return <div className={`tool ${p.status}`}>
    <div className="row between"><span className="row"><Wrench size={14} />{p.label}{p.online && <span className="tag">Online</span>}</span><small>{state[p.status]}</small></div>
    {p.view ? null : code !== undefined ? <pre>{String(code)}</pre> : !args ? <pre>{p.args}</pre> : list.length > 0 && <dl>{list.map(([k, v]) => <div key={k}><dt>{(p.kind === "make" && k === "prompt" && "Description") || names[k] || k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())}</dt><dd>{typeof v === "string" ? v : JSON.stringify(v)}</dd></div>)}</dl>}
    {p.view?.chart && <DataChart c={p.view.chart} />}
    {p.view?.solid && <Solid s={p.view.solid} />}
    {p.view?.scene && !onPhone && <a className="btn" href={`#/3d/${p.view.scene.id}`}><Box size={15} />Open {p.view.scene.name}</a>}
    {p.view?.blender && !onPhone && <a className="btn" href={`#/blender/${encodeURIComponent(p.view.blender.name)}`}><Cuboid size={15} />Open {p.view.blender.name}</a>}
    {p.view?.deck && <DeckMade d={p.view.deck} />}
    {p.media?.length > 0 && <Shown list={p.media} />}
    {p.ask && <Question q={p.ask} online={p.online} reply={(r) => reply(p.id, r)} />}
    {p.note && p.status !== "done" && <p className="help">{p.note}</p>}
    {p.status === "waiting" && !p.ask && <div className="row wrap end"><Button onClick={() => answer(p.id, false)}>Decline</Button>{p.kind === "program" ? <>{p.program && !onPhone && <Button onClick={() => answer(p.id, true, p.rest, true)} title={`Models can use ${programs[p.program]?.name} from now on without asking. You can change this on the Access page.`}>Always allow</Button>}<Button kind="main" onClick={() => answer(p.id, true, p.rest)}>Allow for this answer</Button></> : <>{!p.once && <Button onClick={() => answer(p.id, true, p.rest || p.name)} title={p.kind === "screen" ? "Doesn't ask again for ordinary clicks and typing until this answer ends" : p.rest ? "Doesn't ask again for ordinary steps like this on this site until this answer ends" : `Doesn't ask again for "${p.label}" until this answer ends`}>Allow for this answer</Button>}<Button kind="main" onClick={() => answer(p.id, true)}>Allow once</Button></>}</div>}
    {p.result && p.status !== "declined" && <details><summary>Result</summary><pre>{p.result}</pre></details>}
  </div>;
}

const Parts = memo(function Parts({ parts, live, answer }: { parts: any[]; live: boolean; answer: Answer }) {
  return <>{parts.map((p, i) => {
    if (p.type === "text") { const s = splitThinking(p.text); return <Fragment key={i}>{s.thinking && <Thinking text={s.thinking} />}<Markdown text={s.text} /></Fragment>; }
    if (p.type === "reasoning") return <Thinking key={i} text={p.text} ms={p.ms} live={live && i === parts.length - 1} />;
    if (p.type === "tool") return <Tool key={p.id} p={p} answer={answer} />;
    return null;
  })}</>;
});

const plain = (m: any) => m.parts.filter((p: any) => p.type === "text").map((p: any) => (m.role === "user" ? p.text : splitThinking(p.text).text)).join("\n\n");
const Msg = memo(function Msg({ m, sibs, live, last, on }: { m: any; sibs: any[]; live: boolean; last: boolean; on: any }) {
  const [edit, setEdit] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const at = sibs.findIndex((s) => s.id === m.id);
  const src = m.parts.find((p: any) => p.type === "sources");
  return <article className={`msg ${m.role}`}>
    {m.role === "assistant" && <div className="who">{m.meta.model}</div>}
    {m.role === "user" && m.meta.from && <div className="who">From {m.meta.from}</div>}
    {m.role === "user" ? <>
      {m.parts.some((p: any) => ["image", "file", "skill"].includes(p.type)) && <div className="files">{m.parts.map((p: any, i: number) => p.type === "image" ? <img key={i} src={p.url} alt={p.name} /> : p.type === "skill" ? <span className="chip" key={i}><Sparkles size={14} />{p.title}</span> : p.type === "file" ? <span className="chip" key={i}><FileText size={14} />{p.name}</span> : null)}</div>}
      {edit === null ? plain(m) && <div className="said">{plain(m)}</div> : <form className="edit" onSubmit={(e) => { e.preventDefault(); if (edit.trim()) { on.resend(m, edit); setEdit(null); } }}><textarea autoFocus aria-label="Edit message" rows={Math.min(12, edit.split("\n").length + 1)} value={edit} onChange={(e) => setEdit(e.target.value)} /><div className="row end"><Button onClick={() => setEdit(null)}>Cancel</Button><Button kind="main" type="submit">Send edited message</Button></div></form>}
    </> : <Parts parts={m.parts} live={live} answer={on.answer} />}
    {live && !m.parts.length && <div className="wait"><span className="spin" />{m.meta.wait || "Starting"}</div>}
    {!live && m.role === "assistant" && !m.meta.error && !m.meta.stopped && m.parts.at(-1)?.type === "reasoning" && <p className="help">The model stopped after thinking and wrote no answer. {m.meta.finish === "length" ? "It reached the length limit, so raise Longest answer or Context length in this chat's settings, or ask again." : "Ask again, or try another model."}</p>}
    <Problem text={m.meta.error} />
    {src && <details className="sources"><summary>{src.items.length} passages from your documents</summary>{src.items.map((s: any, i: number) => <div key={i}><b>{s.name}</b><p>{s.text}</p></div>)}</details>}
    {!live && <div className="acts">
      {sibs.length > 1 && <span className="row"><Icon label="Previous version" disabled={at === 0} onClick={() => on.show(sibs[at - 1])}><ChevronLeft size={14} /></Icon>{at + 1} of {sibs.length}<Icon label="Next version" disabled={at === sibs.length - 1} onClick={() => on.show(sibs[at + 1])}><ChevronRight size={14} /></Icon></span>}
      <Icon label="Copy" onClick={() => void navigator.clipboard.writeText(plain(m)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>{copied ? <Check size={14} /> : <Copy size={14} />}</Icon>
      {m.role === "assistant" && <Aloud text={() => plain(m)} />}
      {m.role === "user" ? <Icon label="Edit" onClick={() => setEdit(plain(m))}><Pencil size={14} /></Icon> : <Icon label="Answer again" onClick={() => on.retry(m)}><RefreshCw size={14} /></Icon>}
      {m.role === "assistant" && last && <ModelPicker value="" skip={[m.meta.ref]} set={(r) => on.also(m, r)} add={(o) => <Icon label="Ask another model" onClick={o}><UserPlus size={14} /></Icon>} />}
      {m.role === "assistant" && m.meta.output > 0 && <small>{m.meta.speed ? `${m.meta.speed.toFixed(m.meta.speed < 10 ? 1 : 0)} tokens per second, ` : ""}{m.meta.output} tokens{m.meta.stopped ? ", stopped" : m.meta.finish === "length" ? ", cut off at the length limit" : ""}</small>}
    </div>}
  </article>;
});

interface File2 { name: string; type: string; data: string; preview?: string }
export function ChatPage() {
  const { arg, go, status } = useApp();
  const [chat, setChat] = useState<any>(null);
  const [draft, setDraft] = useState({ model: localStorage.getItem("model") || "", options: {} as any, project: "", scene: "", blender: "" });
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File2[]>([]);
  const [picked, setPicked] = useState<any[]>([]);
  const addSkill = (k: any) => { setPicked((x) => (x.some((y) => y.id === k.id) ? x : [...x, k].slice(-4))); setText((t) => t.replace(/^\/\S*$/, "")); };
  const pick = useSkillPick(text.match(/^\/(\S*)$/)?.[1] ?? null, addSkill);
  useEffect(() => { const id = sessionStorage.getItem("skill"), k = id && pick.all.find((x) => x.id === id); if (k) { sessionStorage.removeItem("skill"); addSkill(k); } }, [pick.all]);
  const [run, setRun] = useState(""), [study, setStudy] = useState(false);
  const [panel, setPanel] = useState(false);
  const [web, setWeb] = useState(false), [beside, setBeside] = useState("");
  const [piece, setPiece] = useState<Piece | null>(null), writing = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const show = (e: Event) => { setPiece((e as CustomEvent).detail); setPanel(false); setWeb(false); setBeside(""); }; window.addEventListener("open-piece", show); return () => window.removeEventListener("open-piece", show); }, []);
  const [sending, act] = useAction();
  const stream = useRef<EventSource | null>(null);
  const open = useRef("");
  const model = chat?.model ?? draft.model, options = chat?.options ?? draft.options;

  useEffect(() => { const x = sessionStorage.getItem("attach"); if (!x || arg) return; sessionStorage.removeItem("attach"); const { name, text: t } = JSON.parse(x); void base64(new Blob([t])).then((data) => setFiles((l) => [...l, { name, type: "text/plain", data }])); }, [arg]);
  // A project page opens a new chat that belongs to it.
  useEffect(() => { const t = sessionStorage.getItem("write"); if (!t || arg) return; sessionStorage.removeItem("write"); setText(t); writing.current?.focus(); }, [arg]);
  useEffect(() => { const project = sessionStorage.getItem("project"); if (project && !arg) { sessionStorage.removeItem("project"); setDraft((d) => ({ ...d, project })); } }, [arg]);
  // The 3D page opens a new chat that works on its scene, and the scene stays beside it.
  useEffect(() => { const s = sessionStorage.getItem("scene"); if (s && !arg) { sessionStorage.removeItem("scene"); setDraft((d) => ({ ...d, scene: s })); setBeside("scene"); } const b = sessionStorage.getItem("blender"); if (b && !arg) { sessionStorage.removeItem("blender"); setDraft((d) => ({ ...d, blender: b })); setBeside("blender"); } }, [arg]);
  const project: string = (chat ? chat.project : draft.project) || "", home = useData<any[]>(project ? "projects" : null, ["projects"]).data?.find((p) => p.id === project);
  const move = (id: string) => { if (!chat) return setDraft((d) => ({ ...d, project: id })); setChat({ ...chat, project: id }); void patch(`chats/${chat.id}`, { project: id || null }).catch((e) => toast(e.message, true)); };

  const watch = useCallback((id: string) => {
    stream.current?.close();
    setRun(id);
    const es = (stream.current = new EventSource(`/api/runs/${id}`));
    let over = false, dirty = false;
    let parts: any[] = [], msg: any = null;
    const paint = () => { dirty = false; if (msg) { const m = { ...msg, parts: parts.map((p) => ({ ...p })) }; setChat((c: any) => c && (c.messages.some((x: any) => x.id === m.id) ? { ...c, messages: c.messages.map((x: any) => (x.id === m.id ? m : x)) } : { ...c, leaf: c.leaf === m.parent ? m.id : c.leaf, messages: [...c.messages, m] })); } };
    es.onmessage = (ev) => {
      const e = JSON.parse(ev.data);
      if (e.type === "start") { msg = e.message; parts = []; }
      else if (e.type === "delta") { const p = (parts[e.index] ??= { type: e.kind, text: "" }); p.text += e.text; }
      else if (e.type === "part") parts[e.index] = e.part;
      // One model is done and the next one starts, so this answer is drawn before it is let go.
      else if (e.type === "done") { msg = e.message; parts = e.message.parts; return paint(); }
      else if (e.type === "end") { msg = e.message; parts = e.message.parts; over = true; es.close(); setRun(""); }
      if (!dirty) { dirty = true; over ? paint() : requestAnimationFrame(paint); }
    };
    es.onerror = () => { es.close(); if (!over) { setRun(""); void get(`chats/${open.current}`).then((c) => { setChat(c); if (c.run) setTimeout(() => watch(c.run), 800); }).catch(() => {}); } };
  }, []);

  useEffect(() => {
    if (open.current === arg && arg) return;
    setPiece(null);
    open.current = arg;
    stream.current?.close(); setRun("");
    if (!arg) return setChat(null);
    void get(`chats/${arg}`).then((c) => { if (open.current !== arg) return; setChat(c); if (c.run) watch(c.run); }).catch((e) => { toast(e.message, true); go("chat"); });
  }, [arg, go, watch]);
  useEffect(() => () => stream.current?.close(), []);

  const save = useRef<any>(0);
  const setOptions = (o: any) => {
    if (!chat) return setDraft((d) => ({ ...d, options: o }));
    setChat((c: any) => ({ ...c, options: o }));
    clearTimeout(save.current);
    save.current = setTimeout(() => void patch(`chats/${chat.id}`, { options: o }).catch((e) => toast(e.message, true)), 300);
  };
  const setModel = (m: string) => { localStorage.setItem("model", m); setDraft((d) => ({ ...d, model: m })); if (chat) { setChat({ ...chat, model: m }); void patch(`chats/${chat.id}`, { model: m }); } };

  const roster: string[] = options.models?.length > 1 ? options.models : model ? [model] : [], answering = roster.filter((r) => !options.answering || options.answering.includes(r));
  const setTeam = (all: string[], who: string[]) => {
    const { models: _, answering: _2, ...rest } = options;
    if (!all.includes(model)) setModel(all[0]);
    setOptions(all.length > 1 ? { ...rest, models: all, ...(who.length && who.length < all.length ? { answering: who } : {}) } : rest);
  };

  const post2 = useCallback(async (id: string, body: any) => {
    const r = await post(`chats/${id}/send`, body);
    setChat((c: any) => c && { ...c, leaf: r.answer.id, messages: [...c.messages, ...[r.user, r.answer].filter((n) => !c.messages.some((m: any) => m.id === n.id))] });
    watch(r.run);
  }, [watch]);
  const send = () => act(async () => {
    if (!text.trim() && !files.length) return;
    if (roster.length > 1 && !answering.length) throw new Error("Choose at least one model to answer.");
    let id = chat?.id;
    if (!id) {
      if (!model) throw new Error("Choose a model first.");
      id = (await post("chats", { model, options, project: project || null, scene: draft.scene || undefined, blender: draft.blender || undefined })).id;
      const c = await get(`chats/${id}`);
      open.current = id;
      setChat(c);
      go("chat", id);
    } else { clearTimeout(save.current); await patch(`chats/${id}`, { options }); }
    await post2(id, { text, attachments: files.map(({ preview, ...f }) => f), skills: picked.map((k) => k.id), ...(study ? { research: true } : {}) });
    setStudy(false); setText(""); setFiles([]); setPicked([]);
  });

  const path = useMemo(() => {
    if (!chat) return [];
    const by = new Map<string, any>(chat.messages.map((m: any) => [m.id, m]));
    const out: any[] = [];
    for (let m = by.get(chat.leaf); m; m = by.get(m.parent)) out.unshift(m);
    return out;
  }, [chat]);
  const kids = useMemo(() => { const k = new Map<string, any[]>(); chat?.messages.forEach((m: any) => { const key = `${m.parent}`; k.set(key, [...(k.get(key) || []), m]); }); return k; }, [chat]);
  const latest = useRef<any>(null);
  latest.current = { chat, run, kids };
  const on = useMemo(() => ({
    answer: Object.assign((call2: string, ok: boolean, rest?: string, always?: boolean) => void post(`runs/${latest.current.run}/approve`, { call: call2, ok, rest, always }).catch((e) => toast(e.message, true)), { reply: (call2: string, r: any) => void post(`runs/${latest.current.run}/reply`, { call: call2, ...r }).catch((e) => toast(e.message, true)) }),
    retry: (m: any) => void post2(latest.current.chat.id, { retry: m.id }).catch((e) => toast(e.message, true)),
    also: (m: any, r: string) => void post2(latest.current.chat.id, { after: m.id, models: [r] }).catch((e) => toast(e.message, true)),
    resend: (m: any, t: string) => void post2(latest.current.chat.id, { text: t, parent: m.parent, skills: m.parts.filter((p: any) => p.type === "skill").map((p: any) => p.name) }).catch((e) => toast(e.message, true)),
    show: (m: any) => { let leaf = m; for (let k; (k = latest.current.kids.get(leaf.id)); ) leaf = k.at(-1); setChat((c: any) => ({ ...c, leaf: leaf.id })); void patch(`chats/${latest.current.chat.id}`, { leaf: leaf.id }); },
  }), [post2]);

  // The browser opens beside the chat when a model starts using it, and stays closed if the person closes it.
  const shownFor = useRef("");
  const browsing = !!run && !!window.desktop && path.at(-1)?.parts.some((p: any) => p?.kind === "browse");
  useEffect(() => { if (browsing && shownFor.current !== run) { shownFor.current = run; setPanel(false); setPiece(null); setBeside(""); setWeb(true); } }, [browsing, run]);
  // So does the 3D scene of the chat, also when a model has just started one.
  const made: string = path.at(-1)?.parts.findLast((p: any) => p?.view?.scene)?.view.scene.id || "", scene: string = onPhone ? "" : (chat ? made || chat.scene : draft.scene) || "", drawnFor = useRef("");
  useEffect(() => { if (run && made && !onPhone && drawnFor.current !== run) { drawnFor.current = run; setPanel(false); setPiece(null); setWeb(false); setBeside("scene"); } }, [run, made]);
  const usingName: string = (!!run && !onPhone && [...(path.at(-1)?.parts || [])].reverse().find((p: any) => /^(game|blender)_/.test(p?.name || "") && p.status !== "declined")?.name) || "", using = usingName.startsWith("game_") ? "godot" : usingName ? "blender" : "", side = beside === "scene" && !scene ? "" : beside;
  useEffect(() => { if (using && shownFor.current !== run + using) { shownFor.current = run + using; setPanel(false); setPiece(null); setBeside(using); } }, [using, run]);

  // Follow the answer unless the person has scrolled up to read.
  const box = useRef<HTMLDivElement>(null), stick = useRef(true);
  useLayoutEffect(() => { const b = box.current; if (b && stick.current) b.scrollTop = b.scrollHeight; }, [path]);
  useEffect(() => { stick.current = true; }, [arg, run]);

  // The picker resets and drop/paste events expire while the first file is being read.
  const attach = async (list: Iterable<File>) => { for (const f of Array.from(list)) { if (isSound(f)) { await act(async () => { toast(`Writing down what is said in ${f.name}`); const t = await hear(f); if (!t) throw new Error(`No words were heard in ${f.name}.`); const data = await base64(new Blob([t])); setFiles((x) => [...x, { name: `${f.name}.txt`, type: "text/plain", data }]); }); continue; } if (f.size > 20e6) { toast(`${f.name} is larger than 20 MB.`, true); continue; } const data = await base64(f); setFiles((x) => [...x, { name: f.name, type: f.type, data, preview: f.type.startsWith("image/") ? `data:${f.type};base64,${data}` : undefined }]); } };
  const noEngine = status && !status.engine && !status.magnitude;
  return <main className={`chat ${panel && !chat?.agent ? "with-panel" : web || piece || side ? "with-browser" : ""}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void attach(e.dataTransfer.files); }}>
    <header className="top">{chat?.agent ? <AgentBar id={chat.agent} /> : roster.length > 1 ? <Team all={roster} answering={answering} change={setTeam} /> : <><ModelPicker value={model} set={setModel} />{model && <ModelPicker value="" skip={[model]} set={(r) => setTeam([model, r], [])} add={(o) => <Icon label="Add a model to this chat" onClick={o}><UserPlus size={17} /></Icon>} />}</>}{home && <a className="home" href={`#/projects/${home.id}`} title="Open this chat's project"><FolderOpen size={14} /><span>{home.name}</span></a>}<span className="grow" />
      {chat && path.length > 0 && <Popover align="right" button={(o) => <Icon label="Save chat to a file" onClick={o}><Download size={17} /></Icon>}>{(close) => <>{[["md", "Markdown"], ["json", "JSON"]].map(([k, l]) => <Button kind="quiet" key={k} onClick={() => { close(); void act(async () => saveFile(`${chat.title.replace(/[^\w ]/g, "").trim() || "chat"}.${k}`, (await get(`chats/${chat.id}/export?format=${k}`)).text)); }}>{l}</Button>)}</>}</Popover>}
      {window.desktop && <Icon label="Browser" aria-pressed={web && !beside && !(panel && !chat?.agent)} onClick={() => { setWeb((panel && !chat?.agent) || !!beside || !web); setBeside(""); setPanel(false); setPiece(null); }}><Globe size={17} /></Icon>}
      {scene && <Icon label="3D scene" aria-pressed={beside === "scene" && !panel && !piece} onClick={() => { setBeside(beside !== "scene" || panel || piece ? "scene" : ""); setPanel(false); setPiece(null); setWeb(false); }}><Box size={17} /></Icon>}
      {!onPhone && (chat ? chat.blender || beside === "blender" : draft.blender) && <Icon label="Blender" aria-pressed={beside === "blender" && !panel && !piece} onClick={() => { setBeside(beside !== "blender" || panel || piece ? "blender" : ""); setPanel(false); setPiece(null); setWeb(false); }}><Cuboid size={17} /></Icon>}
      {!chat?.agent && <Icon label="Chat options" aria-pressed={panel} onClick={() => { setPanel(!panel); setPiece(null); }}><SlidersHorizontal size={17} /></Icon>}</header>
    <div className="scroll" ref={box} onScroll={(e) => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60; }}>
      {path.length ? <div className="thread">{path.map((m) => <Msg key={m.id} m={m} sibs={kids.get(`${m.parent}`) || []} live={!!run && m.id === chat.leaf} last={!run && !chat.agent && m.id === chat.leaf} on={on} />)}</div>
        : <div className="hello"><h1>{noEngine ? "Set up the model engine to start" : "What should we work on?"}</h1><p>{noEngine ? "LocAI needs a small download that matches your graphics card. After that, chats run on this computer." : onPhone ? "Your messages stay between this phone and your computer." : "Your messages stay on this computer."}</p>{noEngine && <div className="row wrap">{status.best && !onPhone && <Button kind="main" onClick={() => go("models", "best")}>Find the best model for this PC</Button>}<Button kind={status.best && !onPhone ? "" : "main"} onClick={() => go("settings", "engine")}>Set up the engine</Button></div>}</div>}
    </div>
    <form className="composer" onSubmit={(e) => { e.preventDefault(); if (!run) void send(); }}>
      {pick.menu}
      {picked.length > 0 && <div className="files">{picked.map((k) => <span className="chip" key={k.id}><Sparkles size={14} />{k.title}<Icon label={`Don't use ${k.title}`} onClick={() => setPicked(picked.filter((x) => x !== k))}><X size={12} /></Icon></span>)}</div>}
      {files.length > 0 && <div className="files">{files.map((f, i) => <span className="chip" key={i}>{f.preview ? <img src={f.preview} alt="" /> : <FileText size={14} />}{f.name}<Icon label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><X size={12} /></Icon></span>)}</div>}
      <textarea ref={writing} rows={1} aria-label="Message" placeholder="Write a message, or / for a skill" value={text} onChange={(e) => setText(e.target.value)} onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); void attach(e.clipboardData.files); } }} onKeyDown={(e) => { if (pick.key(e)) return; if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!run && !sending) void send(); } }} />
      <div className="row"><label className="icon" title="Attach files"><Paperclip size={17} /><input type="file" multiple hidden aria-label="Attach files" onChange={(e) => { void attach(e.target.files || []); e.target.value = ""; }} /></label>
        <SkillButton all={pick.all} add={addSkill} /><Dictate write={(t) => { setText((x) => (x.trim() ? `${x.trimEnd()} ${t}` : t)); writing.current?.focus(); }} /><Offers write={(t) => setText((x) => (x.trim() ? `${x}\n\n${t}` : t))} attach={(f) => setFiles((x) => [...x, { ...f, preview: f.type.startsWith("image/") ? `data:${f.type};base64,${f.data}` : undefined }])} />{!chat?.agent && <AccessButton />}{!chat?.agent && <button type="button" className={`btn study ${study ? "on" : ""}`} aria-pressed={study} title="Searches, reads several pages and writes a report with its sources. This takes minutes." onClick={() => { if (!study && !status?.settings.webAccess) return toast("Research reads the web. Turn on web access first, with the button next to this one."); setStudy(!study); }}><Telescope size={15} />Research</button>}<span className="grow" />
        {run ? <Button onClick={() => void call("POST", `runs/${run}/stop`, {})}><Square size={13} />Stop</Button> : <Button kind="main" type="submit" busy={sending} disabled={!text.trim() && !files.length}><Send size={15} />Send</Button>}</div>
    </form>
    {panel && !chat?.agent ? <Options o={options} set={setOptions} project={project} move={move} close={() => setPanel(false)} /> : piece ? <Canvas piece={piece} close={() => setPiece(null)} attach={(name, t) => { void base64(new Blob([t])).then((data) => setFiles((x) => [...x.filter((f) => f.name !== name), { name, type: "text/plain", data }])); writing.current?.focus(); toast("Attached. Say what should change."); }} /> : side === "scene" ? <SceneEditor key={scene} id={scene} close={() => setBeside("")} /> : side ? <ProgramSide id={side} chat={chat?.id || ""} close={() => setBeside("")} /> : web && <Browser chat={chat?.id || ""} close={() => setWeb(false)} />}
  </main>;
}
