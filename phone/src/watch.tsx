// Shows a program on the computer, such as Blender or Godot, while a model works in it. It only shows: fingers move and
// enlarge the picture, and nothing is sent to the computer.
import { ArrowLeft, Eye } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../../ui/src/ui";
import { Gestures } from "./gestures";

export interface Watched { id: string; name: string; running: boolean; starting: boolean; project: string; by: "model" | "you"; lent?: boolean; chat: string; chatTitle: string; model: string; working: boolean; doing: string; waiting: boolean; window: boolean; asks: string }

/** One line about what is going on. */
export const news = (s: Watched) => (s.asks ? "A model asks for your OK" : s.starting ? "Opening" : !s.running ? "Not open" : s.by === "you" ? (s.lent ? "Open on the computer" : "Someone is using it at the computer") : s.doing || (s.working ? "A model is working in it" : "Open, nobody is working in it"));

export function WatchPage({ id, close, open }: { id: string; close: () => void; open: (chat: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null), stage = useRef<HTMLDivElement>(null), look = useRef({ k: 1, x: 0, y: 0 });
  const [s, setS] = useState<Watched | null>(null), [seen, setSeen] = useState(false), [lost, setLost] = useState(false), [awake, setAwake] = useState(!document.hidden);

  const place = useCallback(() => {
    const g = stage.current, c = canvas.current, v = look.current;
    if (!g || !c?.width) return;
    const fit = Math.min(g.clientWidth / c.width, g.clientHeight / c.height), w = c.width * fit, h = c.height * fit;
    const keep = (at: number, all: number, part: number) => (part <= all ? (all - part) / 2 : Math.min(0, Math.max(all - part, at)));
    v.x = keep(v.x, g.clientWidth, w * v.k); v.y = keep(v.y, g.clientHeight, h * v.k);
    Object.assign(c.style, { width: `${w}px`, height: `${h}px`, transform: `translate(${v.x}px, ${v.y}px) scale(${v.k})` });
  }, []);
  const hands = useRef<Gestures>(null!);
  hands.current ??= (() => {
    const move = (dx: number, dy: number) => { look.current.x += dx; look.current.y += dy; place(); };
    const zoom = (k: number, x: number, y: number, dx = 0, dy = 0) => { const v = look.current, was = v.k; v.k = Math.min(8, Math.max(1, v.k * k)); const real = v.k / was; v.x = x - (x - v.x) * real + dx; v.y = y - (y - v.y) * real + dy; place(); };
    return new Gestures({ by: move, scroll: move, zoom, to: () => {}, hold: () => {}, click: (b, times) => { const g = stage.current!; if (b === "left" && times === 2) zoom(look.current.k > 1 ? 0.01 : 3, g.clientWidth / 2, g.clientHeight / 2); } });
  })();
  const at = (e: React.PointerEvent) => { const r = stage.current!.getBoundingClientRect(); return { id: e.pointerId, x: e.clientX - r.left, y: e.clientY - r.top }; };

  // No pictures are fetched while the app is in the background.
  useEffect(() => { const f = () => setAwake(!document.hidden); document.addEventListener("visibilitychange", f); return () => document.removeEventListener("visibilitychange", f); }, []);
  useEffect(() => { const w = new ResizeObserver(place); w.observe(stage.current!); return () => w.disconnect(); }, [place]);
  useEffect(() => {
    if (!awake) return;
    let turn = 0, shown = 0;
    const from = new EventSource(`/api/programs/${id}/watch`);
    from.onerror = () => setLost(true);
    from.onmessage = async (m) => {
      const d = JSON.parse(m.data);
      setLost(false);
      if (d.state) { setS(d.state); if (!d.state.running) setSeen(false); return; }
      const mine = ++turn, i = new Image();
      i.src = `data:image/jpeg;base64,${d.picture}`;
      try { await i.decode(); } catch { return; }
      const c = canvas.current;
      if (!c || mine < shown) return;
      shown = mine;
      if (c.width !== i.naturalWidth || c.height !== i.naturalHeight) { c.width = i.naturalWidth; c.height = i.naturalHeight; }
      c.getContext("2d", { alpha: false })!.drawImage(i, 0, 0);
      place(); setSeen(true);
    };
    return () => { shown = Infinity; from.close(); };
  }, [id, awake, place]);

  return <main className="remote watch">
    <header className="phone-bar"><Icon label="Back to chats" onClick={close}><ArrowLeft size={21} /></Icon><b className="grow">{s?.name}{s?.running && s.project ? `: ${s.project}` : ""}</b><span className="row only"><Eye size={16} />View only</span></header>
    <div className="glass" ref={stage} onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); hands.current.down(at(e)); }}
      onPointerMove={(e) => hands.current.move(at(e))} onPointerUp={(e) => hands.current.up(e.pointerId)} onPointerCancel={() => hands.current.cancel()}>
      <canvas ref={canvas} aria-label={`${s?.name || "The program"}, live`} hidden={!s?.running || !seen} />
      {(!s || lost || !s.running || !seen) && <div className="cover">{lost ? <><span className="spin" />Connecting to the computer again</> : !s || s.starting ? <><span className="spin" />Opening</> : !s.running ? <><p>{s.name} isn't open on the computer.</p><p>It shows up here when a model works in it, or when you open it there.</p></> : !s.window ? <p>{s.name} can't open its window on that computer, so there is no live picture. Models can still work in it.</p> : <><span className="spin" />Waiting for the first picture</>}</div>}
    </div>
    {(s?.running || s?.asks) && <footer role="status"><div className="grow"><b>{news(s)}</b>{s.working && <small>{s.model}{s.chatTitle ? ` in ${s.chatTitle}` : ""}{s.waiting ? ". It waits until the program is handed back" : ""}</small>}</div>{s.working && s.chat && <button type="button" className="btn" onClick={() => open(s.chat)}>{s.asks ? "Answer" : "Open chat"}</button>}</footer>}
  </main>;
}
