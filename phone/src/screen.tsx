import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Hand, Keyboard, Monitor, MousePointer2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../../ui/src/ui";
import { onNative, tell, watchPictures } from "./bridge";
import { Gestures, typed } from "./gestures";

interface Screen { id: string; name: string; width: number; height: number; main: boolean }
const send = (m: unknown) => tell({ t: "screen-send", d: JSON.stringify(m) });
const tap = (k: string) => { send({ t: "key", k, down: true }); send({ t: "key", k, down: false }); };
const mods: [string, string][] = [["Control", "Ctrl"], ["Alt", "Alt"], ["Shift", "Shift"], ["Meta", "Win"]];
const more: [string, string][] = [["Home", "Home"], ["End", "End"], ["PageUp", "PgUp"], ["PageDown", "PgDn"], ["Insert", "Ins"], ["PrintScreen", "PrtSc"], ...Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, `F${i + 1}`] as [string, string])];
const REST = " ";

export function ScreenPage({ close, name }: { close: () => void; name: string }) {
  const canvas = useRef<HTMLCanvasElement>(null), stage = useRef<HTMLDivElement>(null), box = useRef<HTMLTextAreaElement>(null);
  const [state, setState] = useState<"opening" | "on" | "over">("opening"), [why, setWhy] = useState("");
  const [list, setList] = useState<Screen[]>([]), [now, setNow] = useState(""), [control, setControl] = useState(""), [locked, setLocked] = useState(false);
  const [mode, setMode] = useState<"touchpad" | "touch">(() => (localStorage.getItem("hand") === "touch" ? "touch" : "touchpad"));
  const [held, setHeld] = useState<string[]>([]), [typing, setTyping] = useState(false), [rest, setRest] = useState(false);
  const heldNow = useRef(held); heldNow.current = held;
  // Where the picture is on the glass, and the pointer as a part of the screen.
  const look = useRef({ k: 1, x: 0, y: 0 }), pointer = useRef({ x: 0.5, y: 0.5 }), size = useRef({ width: 0, height: 0 });

  const place = useCallback(() => {
    const s = stage.current, c = canvas.current, { width, height } = size.current;
    if (!s || !c || !width) return;
    const fit = Math.min(s.clientWidth / width, s.clientHeight / height), w = width * fit, h = height * fit, v = look.current;
    v.k = Math.min(6, Math.max(1, v.k));
    const keep = (at: number, all: number, part: number) => (part <= all ? (all - part) / 2 : Math.min(0, Math.max(all - part, at)));
    v.x = keep(v.x, s.clientWidth, w * v.k); v.y = keep(v.y, s.clientHeight, h * v.k);
    c.style.width = `${w}px`; c.style.height = `${h}px`;
    c.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.k})`;
  }, []);
  /** Keeps the pointer in sight while the picture is enlarged. */
  const follow = useCallback(() => {
    const s = stage.current!, c = canvas.current!, v = look.current;
    if (v.k === 1) return;
    const x = v.x + pointer.current.x * c.clientWidth * v.k, y = v.y + pointer.current.y * c.clientHeight * v.k, edge = 60;
    if (x < edge) v.x += edge - x; else if (x > s.clientWidth - edge) v.x -= x - s.clientWidth + edge;
    if (y < edge) v.y += edge - y; else if (y > s.clientHeight - edge) v.y -= y - s.clientHeight + edge;
    place();
  }, [place]);

  const run = useCallback(() => {
    setState("opening"); setWhy("");
    tell({ t: "screen-open" });
  }, []);

  useEffect(() => {
    let decoder: VideoDecoder | null = null, fresh = true;
    const over = (text: string) => { setWhy(text); setState("over"); };
    const start = () => {
      if (decoder && decoder.state !== "closed") decoder.close();
      fresh = true;
      decoder = new VideoDecoder({
        output: (f) => { const c = canvas.current; if (c) { if (c.width !== f.displayWidth || c.height !== f.displayHeight) { c.width = f.displayWidth; c.height = f.displayHeight; } c.getContext("2d", { alpha: false, desynchronized: true })!.drawImage(f, 0, 0); } send({ t: "ack", n: f.timestamp }); f.close(); setState("on"); },
        error: () => { decoder = null; start(); send({ t: "refresh" }); },
      });
      decoder.configure({ codec: "vp8", optimizeForLatency: true });
    };
    const offPictures = watchPictures((b) => {
      const v = new DataView(b), key = v.getUint8(0) === 1, n = v.getUint32(1);
      if (!decoder || (fresh && !key)) return;
      fresh = false;
      try { decoder.decode(new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp: n, data: new Uint8Array(b, 5) })); } catch { start(); send({ t: "refresh" }); }
    });
    const off = onNative((m) => {
      if (m.t === "screen-closed") return setState((s) => { if (s !== "over") setWhy((w) => w || m.why || "The connection to the computer was lost."); return "over"; });
      if (m.t !== "screen") return;
      const d = JSON.parse(m.d);
      if (d.t === "screens") { setList(d.list); setNow(d.now); setControl(d.control); }
      if (d.t === "video") { size.current = { width: d.width, height: d.height }; start(); place(); }
      if (d.t === "locked") setLocked(d.on);
      if (d.t === "end") over(d.why);
    });
    tell({ t: "full", on: true });
    if (typeof VideoDecoder === "undefined") over("This phone's Android System WebView is too old to show the screen. Update it in the Play Store.");
    else run();
    const watch = new ResizeObserver(place);
    watch.observe(stage.current!);
    return () => { off(); offPictures(); watch.disconnect(); if (decoder && decoder.state !== "closed") decoder.close(); tell({ t: "screen-close" }); tell({ t: "full", on: false }); };
  }, []);

  const hands = useRef<Gestures>(null!);
  hands.current ??= (() => {
    const point = () => { const p = pointer.current; p.x = Math.min(1, Math.max(0, p.x)); p.y = Math.min(1, Math.max(0, p.y)); send({ t: "at", x: p.x, y: p.y }); };
    return new Gestures({
      by: (dx, dy) => { const c = canvas.current!, v = look.current, fast = Math.min(2.6, 1.1 + Math.hypot(dx, dy) / 14); pointer.current.x += (dx * fast) / (c.clientWidth * v.k); pointer.current.y += (dy * fast) / (c.clientHeight * v.k); point(); follow(); },
      to: (x, y) => { const c = canvas.current!, v = look.current; pointer.current = { x: (x - v.x) / (c.clientWidth * v.k), y: (y - v.y) / (c.clientHeight * v.k) }; point(); },
      click: (b, times) => press(() => send({ t: "click", b, times })),
      hold: (down) => send({ t: "button", b: "left", down }),
      // The page follows the fingers, as on the phone itself.
      scroll: (dx, dy) => { const v = look.current; if (hands.current.mode === "touch" && v.k > 1) { v.x += dx; v.y += dy; return place(); } send({ t: "wheel", dx: -dx * 4, dy: -dy * 4 }); },
      zoom: (k, x, y, dx, dy) => { const v = look.current, was = v.k; v.k = Math.min(6, Math.max(1, v.k * k)); const real = v.k / was; v.x = x - (x - v.x) * real + dx; v.y = y - (y - v.y) * real + dy; place(); },
    });
  })();
  hands.current.mode = mode;
  /** Does something while the chosen keys are held down, then lets them go. */
  const press = (f: () => void) => {
    const keys = heldNow.current;
    keys.forEach((k) => send({ t: "key", k, down: true })); f(); [...keys].reverse().forEach((k) => send({ t: "key", k, down: false }));
    if (keys.length) setHeld([]);
  };
  const at = (e: React.PointerEvent) => { const r = stage.current!.getBoundingClientRect(); return { id: e.pointerId, x: e.clientX - r.left, y: e.clientY - r.top }; };

  const before = useRef(REST);
  const onType = () => {
    const el = box.current!, { remove, add } = typed(before.current, el.value);
    for (let i = 0; i < Math.min(remove, 200); i++) tap("Backspace");
    if (add) { if (heldNow.current.length && [...add].length === 1) press(() => tap(add)); else send({ t: "text", s: add }); }
    before.current = el.value;
    // The box always holds something, so that the delete key has something to delete.
    if (!el.value || el.value.length > 300 || el.value.includes("\n")) { el.value = REST; before.current = REST; }
  };
  const keyboard = () => { const el = box.current!; if (typing) return el.blur(); el.value = before.current = REST; el.focus(); el.setSelectionRange(1, 1); tell({ t: "keyboard" }); };
  const keep = (e: React.PointerEvent) => e.preventDefault(); // The typing box keeps its focus while a key is pressed.
  const K = ({ k, label, children }: { k: string; label: string; children?: any }) => <button type="button" aria-label={label} onPointerDown={keep} onClick={() => press(() => tap(k))}>{children || label}</button>;

  return <main className="remote">
    <div className="glass" ref={stage} onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => { if (control || state !== "on") return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); hands.current.down(at(e)); }}
      onPointerMove={(e) => hands.current.move(at(e))} onPointerUp={(e) => hands.current.up(e.pointerId)} onPointerCancel={() => hands.current.cancel()}>
      <canvas ref={canvas} aria-label={`Screen of ${name}`} hidden={state !== "on"} />
      {state === "opening" && <div className="cover"><span className="spin" />Opening the screen</div>}
      {state === "over" && <div className="cover"><p>{why}</p><div className="row"><Button onClick={close}>Back to chats</Button><Button kind="main" onClick={run}>Try again</Button></div></div>}
      {state === "on" && locked && <div className="cover"><p>The computer is locked. Windows shows its sign-in screen only to someone sitting there.</p></div>}
    </div>
    <textarea ref={box} className="typing" aria-label="Type on the computer" autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false} onInput={onType} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} />
    {state === "on" && control && <p className="viewonly">You can only look. {control}</p>}
    {rest && !control && <div className="hotkeys" role="group" aria-label="More keys">{more.map(([k, l]) => <K key={k} k={k} label={l} />)}</div>}
    {!control && <div className="hotkeys" role="group" aria-label="Keys"><K k="Escape" label="Esc" /><K k="Tab" label="Tab" />{mods.map(([k, l]) => <button key={k} type="button" aria-pressed={held.includes(k)} onPointerDown={keep} onClick={() => setHeld((h) => (h.includes(k) ? h.filter((x) => x !== k) : [...h, k]))}>{l}</button>)}
      <button type="button" onPointerDown={keep} onClick={() => press(() => {})} disabled={!held.length} aria-label="Press only the chosen keys">Press</button>
      <K k="ArrowLeft" label="Left"><ArrowLeft size={17} /></K><K k="ArrowUp" label="Up"><ArrowUp size={17} /></K><K k="ArrowDown" label="Down"><ArrowDown size={17} /></K><K k="ArrowRight" label="Right"><ArrowRight size={17} /></K><K k="Delete" label="Del" /><button type="button" aria-expanded={rest} onPointerDown={keep} onClick={() => setRest(!rest)}>More</button></div>}
    <footer>
      <button type="button" onClick={close}><X size={19} /><span>Close</span></button>
      {!control && <><button type="button" aria-label={mode === "touchpad" ? "Touchpad. Change to direct touch" : "Direct touch. Change to touchpad"} onClick={() => { const m = mode === "touchpad" ? "touch" : "touchpad"; localStorage.setItem("hand", m); setMode(m); }}>{mode === "touchpad" ? <MousePointer2 size={19} /> : <Hand size={19} />}<span>{mode === "touchpad" ? "Touchpad" : "Direct touch"}</span></button>
        <button type="button" aria-pressed={typing} onPointerDown={keep} onClick={keyboard}><Keyboard size={19} /><span>Keyboard</span></button></>}
      {list.length > 1 && <button type="button" onClick={() => { const next = list[(list.findIndex((s) => s.id === now) + 1) % list.length]; look.current = { k: 1, x: 0, y: 0 }; send({ t: "show", id: next.id }); }}><Monitor size={19} /><span>Screen {list.findIndex((s) => s.id === now) + 1} of {list.length}</span></button>}
    </footer>
  </main>;
}
