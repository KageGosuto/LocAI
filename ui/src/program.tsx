// The parts that every program inside LocAI shares: its live picture, and the bar that says who has it.
import { Hand, MousePointerClick, Square, X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { call, post, useData } from "./api";
import { Button, Empty, Field, Icon, useAction, useApp } from "./ui";

export const programs: Record<string, { name: string; page: string }> = { blender: { name: "Blender", page: "blender" }, godot: { name: "Godot", page: "godot" } };

/** What models may do with one program. Everyone who sets limits uses this same choice. */
export function ProgramAccess({ id, now, set, label }: { id: string; now: string; set: (level: string) => void; label?: string }) {
  return <Field label={label || `Let models use ${programs[id].name}`} help={now === "always" ? "Models work in it whenever you ask for something that needs it, without checking first." : now === "ask" ? "LocAI asks once for each answer." : undefined}><select value={now} onChange={(e) => set(e.target.value)}><option value="off">No</option><option value="ask">Yes, but ask me first</option><option value="always">Yes, without asking</option></select></Field>;
}

/** Chromium goes on loading a stream after its picture has left the page, and only six fit at once. So this ends it. */
function Stream({ src, alt }: { src: string; alt: string }) {
  const img = useRef<HTMLImageElement>(null);
  useEffect(() => { const i = img.current!; i.src = src; return () => { i.src = "data:,"; }; }, [src]);
  return <img ref={img} alt={alt} />;
}
/** Live pictures of the program. The person uses the program itself in its own window, after taking over. */
export const Live = ({ id, name, on }: { id: string; name: string; on: boolean }) => <div className="stage live">{on ? <Stream src={`/api/programs/${id}/live`} alt={`${name}, live`} /> : <Empty title="No live picture here"><p>{name} can't open its window on this computer. It may need a newer graphics driver. Models can still work in it.</p></Empty>}</div>;

/** Says who has the program, and lets the person take it, hand it back or answer a question. */
export function ProgramBar({ s, chat, note }: { s: any; chat?: string; note?: ReactNode }) {
  const { go } = useApp();
  const [busy, act] = useAction();
  const answer = (ok: boolean, always = false) => act(() => post(`runs/${s.ask.run}/approve`, { call: s.ask.call, ok, rest: ok ? s.ask.rest : undefined, always }));
  const where = s.chat && s.chat !== chat && s.chatTitle && <>In <button className="link" onClick={() => go("chat", s.chat)}>{s.chatTitle}</button>. </>;
  if (s.ask && chat === undefined) return <div className="control asks" role="alert"><div className="grow"><b>{s.ask.label}?</b><small>{s.ask.text}</small></div><Button busy={busy} onClick={() => answer(false)}>Decline</Button>{s.ask.always && <Button busy={busy} onClick={() => answer(true, true)}>Always allow</Button>}<Button kind="main" busy={busy} onClick={() => answer(true)}>Allow for this answer</Button></div>;
  if (s.by === "you") return <div className="control you" role="status"><Hand size={16} /><div className="grow"><b>You have {s.name}</b><small>{s.waiting ? "The model is waiting for you. " : ""}{where}{note}</small></div><Button kind="main" busy={busy} onClick={() => act(() => post(`programs/${s.id}/give`))}>Hand back</Button></div>;
  return <div className="control model" role="status"><MousePointerClick size={16} /><div className="grow"><b>{s.doing || (s.run ? `A model has ${s.name}` : `Models may use ${s.name}`)}</b><small>{where}{s.window === false ? "" : "Take over to use it yourself, in its own window."}</small></div>{s.run && <Button busy={busy} onClick={() => act(() => call("POST", `runs/${s.run}/stop`, {}))}><Square size={13} />Stop</Button>}<Button kind="main" busy={busy} disabled={!s.running || s.window === false} onClick={() => act(() => post(`programs/${s.id}/take`))}><Hand size={15} />Take over</Button></div>;
}

/** A program beside the chat that works in it. */
export function ProgramSide({ id, chat, close }: { id: string; chat: string; close: () => void }) {
  const { go } = useApp(), { data } = useData<any>(id, [id]), s = data?.state;
  return <section className="browser" aria-label={programs[id].name}>
    <div className="bar2 row"><b className="grow clip">{s?.project || programs[id].name}</b><Button kind="quiet" onClick={() => go(programs[id].page, encodeURIComponent(data?.open || ""))}>Open the {programs[id].name} page</Button><Icon label={`Hide ${programs[id].name}`} onClick={close}><X size={17} /></Icon></div>
    {s?.running && <ProgramBar s={s} chat={chat} />}
    {s?.running ? <Live id={id} name={s.name} on={data.pictures} /> : s?.starting ? <div className="places"><Empty title={`Opening ${s.name}`}><p>This takes a few seconds.</p></Empty></div> : s && <div className="places"><Empty title={`${s.name} isn't open`}><p>It opens here when a model works in it.</p></Empty></div>}
  </section>;
}
