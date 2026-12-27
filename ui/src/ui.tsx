import { Brain, Check, ChevronDown, CircleAlert, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { get, useData } from "./api";

export const App = createContext<{ status: any; go: (page: string, arg?: string) => void; arg: string; reload: () => void }>(null as any);
export const useApp = () => useContext(App);

// Messages at the bottom of the window.
let show: (t: { text: string; bad?: boolean }) => void = () => {};
export const toast = (text: string, bad = false) => show({ text, bad });
export function Toasts() {
  const [list, setList] = useState<{ id: number; text: string; bad?: boolean }[]>([]);
  useEffect(() => { show = (t) => { const id = Math.random(); setList((l) => [...l.slice(-2), { ...t, id }]); setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), t.bad ? 9000 : 3500); }; }, []);
  return <div className="toasts" role="status" aria-live="polite">{list.map((t) => <div key={t.id} className={t.bad ? "toast bad" : "toast"}>{t.bad ? <CircleAlert size={16} /> : <Check size={16} />}<span>{t.text}</span><button className="icon" aria-label="Dismiss" onClick={() => setList((l) => l.filter((x) => x.id !== t.id))}><X size={14} /></button></div>)}</div>;
}

/** Runs an action, shows its error if it fails, and says whether it worked. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(f: () => Promise<T>, done?: string): Promise<T | undefined> => {
    setBusy(true);
    try { const r = await f(); if (done) toast(done); return r; } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  }, []);
  return [busy, run] as const;
}

export function Button({ kind = "", busy, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "main" | "danger" | "quiet" | ""; busy?: boolean }) {
  return <button type="button" {...p} disabled={p.disabled || busy} className={`btn ${kind} ${p.className || ""}`}>{busy && <span className="spin" />}{children}</button>;
}
export function Icon({ label, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" {...p} className={`icon ${p.className || ""}`} aria-label={label} title={label}>{children}</button>;
}
export function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return <label className="field"><span className="label">{label}</span>{children}{help && <span className="help">{help}</span>}</label>;
}
export function Num({ value, set, step = 1, min, max }: { value: number; set: (n: number) => void; step?: number | "any"; min?: number; max?: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText((t) => (Number(t) === value && t.trim() ? t : String(value))); }, [value]);
  return <input type="number" step={step} min={min} max={max} value={text} onChange={(e) => { setText(e.target.value); if (e.target.value.trim() && Number.isFinite(e.target.valueAsNumber)) set(e.target.valueAsNumber); }} onBlur={() => setText(String(value))} />;
}
export function Switch({ on, set, label, help }: { on: boolean; set: (b: boolean) => void; label: string; help?: string }) {
  return <label className="switch"><input type="checkbox" role="switch" checked={on} onChange={(e) => set(e.target.checked)} /><i /><span><span className="label">{label}</span>{help && <span className="help">{help}</span>}</span></label>;
}
export function Tabs({ value, set, items }: { value: string; set: (v: string) => void; items: [string, string][] }) {
  return <div className="tabs" role="tablist">{items.map(([k, l]) => <button key={k} role="tab" aria-selected={k === value} onClick={() => set(k)}>{l}</button>)}</div>;
}
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="empty"><h3>{title}</h3>{children}</div>;
export const Problem = ({ text }: { text?: ReactNode }) => (text ? <div className="problem" role="alert"><CircleAlert size={16} /><span>{text}</span></div> : null);
export function Bar({ value, total }: { value: number; total: number }) {
  const pct = total ? Math.min(100, (value / total) * 100) : 0;
  return <div className="bar" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>;
}
export function Page({ title, about, actions, children, wide }: { title: string; about?: string; actions?: ReactNode; children: ReactNode; wide?: boolean }) {
  return <main className={wide ? "page wide" : "page"}><header><div><h1>{title}</h1>{about && <p>{about}</p>}</div>{actions && <div className="row">{actions}</div>}</header>{children}</main>;
}
// Web pages are drawn above the interface, so they step aside while a dialog is open.
let covers = 0;
const cover = (n: number) => { covers += n; dispatchEvent(new Event("covered")); };
export const covered = () => covers > 0;
// Menus are small, so only what covers the page completely needs to know about them.
let menus = 0;
const menu = (n: number) => { menus += n; dispatchEvent(new Event("covered")); };
export const menuOpen = () => menus > 0;
export function Dialog({ title, close, children, foot }: { title: string; close: () => void; children: ReactNode; foot?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { const d = ref.current!; d.showModal(); cover(1); return () => { d.close(); cover(-1); }; }, []);
  return <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); close(); }} onMouseDown={(e) => { if (e.target === ref.current) close(); }}><div className="sheet"><header><h2 id={id}>{title}</h2><Icon label="Close" onClick={close}><X size={18} /></Icon></header><div className="body">{children}</div>{foot && <footer>{foot}</footer>}</div></dialog>;
}
export function Confirm({ title, text, action, run, close, keep = "Keep it" }: { title: string; keep?: string; text: string; action: string; run: () => Promise<unknown>; close: () => void }) {
  const [busy, act] = useAction();
  return <Dialog title={title} close={close} foot={<><Button onClick={close}>{keep}</Button><Button kind="danger" busy={busy} onClick={() => act(async () => { await run(); close(); })}>{action}</Button></>}><p>{text}</p></Dialog>;
}
export function Popover({ button, children, className = "", align = "left" }: { button: (open: () => void, isOpen: boolean) => ReactNode; children: (close: () => void) => ReactNode; className?: string; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    // Pressing into another window, such as Godot's on its page, leaves the menu too.
    const away = () => { if (!document.hasFocus()) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); ref.current?.querySelector("button")?.focus(); } };
    document.addEventListener("mousedown", off); document.addEventListener("keydown", key); addEventListener("blur", away); menu(1);
    return () => { removeEventListener("blur", away); menu(-1); document.removeEventListener("mousedown", off); document.removeEventListener("keydown", key); };
  }, [open]);
  return <div className={`pop ${className}`} ref={ref}>{button(() => setOpen((o) => !o), open)}{open && <div className={`panel ${align}`}>{children(() => setOpen(false))}</div>}</div>;
}

/** add turns the picker into a button that picks one more model. skip leaves models out of the list. */
export function ModelPicker({ value, set, compact, add, skip = [], align }: { value: string; set: (ref: string) => void; compact?: boolean; add?: (open: () => void, isOpen: boolean) => ReactNode; skip?: string[]; align?: "right" }) {
  const { go, status } = useApp();
  const local = useData<any[]>("models", ["models"]);
  const [q, setQ] = useState("");
  const all = useMemo(() => [
    ...(local.data || []).filter((m) => (m.format === "gguf" || m.mlx || m.onlyMlx) && !m.info?.embedding).map((m) => ({ ref: `local:${m.id}`, name: m.name, note: m.problem || `${size2(m.size)}, ${m.source}`, bad: !!m.problem })),
  ], [local.data]);
  const now = all.find((m) => m.ref === value);
  const hits = all.filter((m) => !skip.includes(m.ref) && m.name.toLowerCase().includes(q.toLowerCase())).slice(0, 150);
  const ready = status?.loaded?.some((l: any) => `local:${l.id}` === value && l.status === "ready");
  return <Popover className="picker" align={align} button={(open, is) => add ? add(open, is) : <button type="button" className={`btn pick ${compact ? "compact" : ""}`} aria-expanded={is} aria-haspopup="listbox" onClick={open}>{ready && <i className="lamp" title="Loaded" />}<span>{now?.name || (value && all.length ? "Removed model" : "Choose a model")}</span><ChevronDown size={15} /></button>}>
    {(close) => <>
      <input autoFocus type="search" placeholder="Find a model" aria-label="Find a model" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && hits[0]) { set(hits[0].ref); close(); } }} />
      <div className="list" role="listbox">
        {hits.map((m) => <button key={m.ref} type="button" role="option" aria-selected={m.ref === value} disabled={m.bad} onClick={() => { set(m.ref); close(); }}><span>{m.name}</span><small>{m.note}</small></button>)}
        {!hits.length && <p className="muted pad">{!all.length ? "No models yet." : q ? "No model has that name." : "All your models are in this chat."}</p>}
      </div>
      <Button kind="quiet" onClick={() => { close(); go("models"); }}>Get more models</Button>
    </>}
  </Popover>;
}
const size2 = (n: number) => `${(n / 1e9).toFixed(1)} GB`;

export function JobLog({ id }: { id: string }) {
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void get(`jobs/${id}`).then((j) => live && setLines(j.log)).catch(() => {});
    const es = new EventSource(`/api/jobs/${id}/events`);
    es.onmessage = (m) => { const e = JSON.parse(m.data); if (e.type === "log") setLines((l) => [...l.slice(-800), e.line]); };
    return () => { live = false; es.close(); };
  }, [id]);
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => { const p = ref.current; if (p) p.scrollTop = p.scrollHeight; }, [lines]);
  return <details className="log"><summary>Show the log</summary><pre ref={ref}>{lines.join("\n") || "Nothing yet."}</pre></details>;
}

const took = (ms: number) => { const s = Math.max(1, Math.round(ms / 1000)); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}`; };
/** What a model thought before it answered. It stays closed until somebody opens it. */
export function Thinking({ text, ms, live }: { text: string; ms?: number; live?: boolean }) {
  return <details className="think"><summary>{live ? <span className="spin" /> : <Brain size={14} />}{live ? "Thinking" : ms ? `Thought for ${took(ms)}` : "Thoughts"}<ChevronDown size={14} /></summary><div>{text}</div></details>;
}
