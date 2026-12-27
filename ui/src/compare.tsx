import { useEffect, useRef, useState } from "react";
import { splitThinking } from "../../server/thinking";
import { post } from "./api";
import { Markdown } from "./markdown";
import { Button, ModelPicker, Problem, Thinking, toast, useApp } from "./ui";

const Answer = ({ t }: { t: Turn }) => { const s = splitThinking(t.content), thought = [t.think, s.thinking].filter(Boolean).join("\n\n"); return <>{thought && <Thinking text={thought} live={!t.content && !t.meta} />}<Markdown text={s.text} /></>; };
interface Turn { role: "user" | "assistant"; content: string; think?: string; meta?: any }
const blank = () => ({ model: "", turns: [] as Turn[], run: "" });
export function ComparePage() {
  const { status } = useApp();
  const [lanes, setLanes] = useState([blank(), blank()]);
  const [text, setText] = useState("");
  const sources = useRef<EventSource[]>([]);
  useEffect(() => () => sources.current.forEach((s) => s.close()), []);
  const put = (i: number, f: (l: ReturnType<typeof blank>) => ReturnType<typeof blank>) => setLanes((a) => a.map((l, j) => (j === i ? f(l) : l)));
  const busy = lanes.some((l) => l.run);
  const send = async () => {
    const q = text.trim();
    if (!q) return;
    if (lanes.some((l) => !l.model)) return toast("Choose a model for each side.", true);
    setText("");
    await Promise.all(lanes.map(async (l, i) => {
      const messages = [...l.turns.filter((t) => t.content).map((t) => (t.role === "user" ? t : { ...t, content: splitThinking(t.content).text })), { role: "user" as const, content: q }];
      put(i, (x) => ({ ...x, run: "starting", turns: [...x.turns, { role: "user", content: q }, { role: "assistant", content: "" }] }));
      const edit = (f: (t: Turn) => Turn, run?: string) => put(i, (x) => ({ ...x, ...(run !== undefined ? { run } : {}), turns: [...x.turns.slice(0, -1), f(x.turns.at(-1)!)] }));
      try {
        const { run } = await post("quick", { model: l.model, messages: messages.map(({ role, content }) => ({ role, content })) });
        put(i, (x) => ({ ...x, run }));
        const es = new EventSource(`/api/runs/${run}`);
        sources.current.push(es);
        es.onmessage = (m) => {
          const e = JSON.parse(m.data);
          if (e.type === "delta") edit((t) => (e.kind === "text" ? { ...t, content: t.content + e.text } : { ...t, think: (t.think || "") + e.text }));
          else { es.close(); edit((t) => ({ ...t, ...(e.think ? { content: e.content, think: e.think } : {}), meta: e.meta }), ""); }
        };
        es.onerror = () => { es.close(); edit((t) => ({ ...t, meta: { error: "The connection dropped." } }), ""); };
      } catch (e) { edit((t) => ({ ...t, meta: { error: (e as Error).message } }), ""); }
    }));
  };
  const tight = status?.settings.maxLoadedModels < 2 && lanes.every((l) => l.model.startsWith("local:"));
  return <main className="compare">
    {tight && <Problem text="LocAI may keep only one model loaded, so these two will take turns. Raise the limit in Settings to run them together." />}
    <div className="lanes">{lanes.map((l, i) => <section key={i} aria-label={`Side ${i + 1}`}>
      <header><ModelPicker value={l.model} set={(m) => put(i, (x) => ({ ...x, model: m }))} /></header>
      <div className="scroll">{l.turns.length ? l.turns.map((t, j) => <div key={j} className={`msg ${t.role}`}>{t.role === "user" ? <div className="said">{t.content}</div> : <><Answer t={t} />{!t.content && !t.think && !t.meta && <div className="wait"><span className="spin" />Working</div>}<Problem text={t.meta?.error} />{t.meta?.output && <small className="muted">{t.meta.speed?.toFixed(0)} tokens per second, {t.meta.output} tokens</small>}</>}</div>) : <p className="muted pad">Choose a model, then ask both the same question.</p>}</div>
    </section>)}</div>
    <form className="composer" onSubmit={(e) => { e.preventDefault(); if (!busy) void send(); }}><textarea rows={1} aria-label="Message to both models" placeholder="Ask both models" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!busy) void send(); } }} />
      <div className="row"><Button kind="quiet" disabled={busy || !lanes[0].turns.length} onClick={() => setLanes(lanes.map((l) => ({ ...l, turns: [] })))}>Start over</Button><span className="grow" />{busy ? <Button onClick={() => lanes.forEach((l) => l.run && l.run !== "starting" && void post(`runs/${l.run}/stop`))}>Stop both</Button> : <Button kind="main" type="submit" disabled={!text.trim()}>Ask both</Button>}</div></form>
  </main>;
}
