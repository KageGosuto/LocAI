import { useCallback, useEffect, useRef, useState } from "react";

declare global { interface Window { desktop?: { pickFolder(): Promise<string | null>; pickModel(): Promise<string | null>; showFolder(p: string): Promise<void>; placeBrowser(id: string | null, box?: { x: number; y: number; width: number; height: number }): void; focusBrowser(): void; /** Whether a program such as Godot can show its window inside LocAI's. */ canFrame: boolean; placeProgram(id: string, box: { x: number; y: number; width: number; height: number } | null, covered?: boolean): void; onBrowserKey(f: (key: string) => void): () => void } } }

/** The Android app shows the same chat, without the parts that belong to the computer. */
export const onPhone = !!(window as any).phone;

export async function call<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const raw = body instanceof Blob;
  let res: Response;
  try { res = await fetch(`/api/${path}`, { method, body: raw ? body : body === undefined ? undefined : JSON.stringify(body), headers: body === undefined || raw ? {} : { "content-type": "application/json" } }); }
  catch { throw new Error(onPhone ? "The computer didn't answer." : "LocAI isn't responding. Quit it from the tray and open it again."); }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `Error ${res.status}`);
  return data;
}
export const get = <T = any>(p: string) => call<T>("GET", p);
export const post = <T = any>(p: string, b: unknown = {}) => call<T>("POST", p, b);
export const patch = (p: string, b: unknown) => call("PATCH", p, b);
export const del = (p: string) => call("DELETE", p);

type Listener = (topic: string, data: any) => void;
const listeners = new Set<Listener>();
let source: EventSource | null = null;
export function onEvent(f: Listener) {
  if (!source) {
    source = new EventSource("/api/events");
    source.onmessage = (m) => { const e = JSON.parse(m.data); listeners.forEach((l) => l(e.topic, e.data)); };
  }
  listeners.add(f);
  return () => void listeners.delete(f);
}

/** Loads a path and reloads it whenever one of the topics changes. */
export function useData<T = any>(path: string | null, topics: string[] = [], every = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const turn = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++turn.current;
    if (path === null) return setData(null);
    setLoading(true);
    try { const d = await get<T>(path); if (mine === turn.current) { setData(d); setError(""); } }
    catch (e) { if (mine === turn.current) setError((e as Error).message); }
    finally { if (mine === turn.current) setLoading(false); }
  }, [path]);
  const key = topics.join();
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => onEvent((t) => { if (key.split(",").includes(t)) void reload(); }), [key, reload]);
  useEffect(() => { if (!every) return; const t = setInterval(() => { if (!document.hidden) void reload(); }, every); return () => clearInterval(t); }, [every, reload]);
  return { data, error, loading, reload, setData };
}

export const size = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
export const count = (n: number) => new Intl.NumberFormat("en", { notation: n >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(n);
export const span = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.round(s)} s`);
export const when = (t: number) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const base64 = (f: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => no(r.error); r.readAsDataURL(f); });
export function saveFile(name: string, text: string) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text])); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
