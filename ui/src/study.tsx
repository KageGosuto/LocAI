import { GraduationCap, Layers, Pencil, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { del, get, patch, post, saveFile, useData } from "./api";
import { Markdown } from "./markdown";
import { Button, Confirm, Dialog, Empty, Field, Icon, Page, toast, useAction, useApp } from "./ui";

const some = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** How long until a card returns: 10 min, 3 h, 8 days. */
const wait = (ms: number) => { const m = ms / 60000; return m < 60 ? `${Math.max(1, Math.round(m))} min` : m < 1440 ? `${Math.round(m / 60)} h` : m < 45 * 1440 ? some(Math.round(m / 1440), "day") : m < 600 * 1440 ? some(Math.round(m / 43800), "month") : some(Math.round(m / 525600), "year"); };
const ready = (d: any) => d.due + d.fresh;
const left = (d: any) => [d.due && `${d.due} to repeat`, d.fresh && `${d.fresh} new`].filter(Boolean).join(", ");
const answers = ["Again", "Hard", "Good", "Easy"];

function Practise({ id, name }: { id: string; name: string }) {
  const { go } = useApp();
  const [now, setNow] = useState<any>(null), [open, setOpen] = useState(false), [done, setDone] = useState(0), [busy, act] = useAction();
  const load = useCallback(() => act(async () => { setNow(await get(`decks/${id}/next`)); setOpen(false); }), [id]);
  useEffect(() => void load(), [load]);
  const rate = (grade: number) => { if (!busy) void act(async () => { setNow(await post(`cards/${now.card.id}/rate`, { grade })); setOpen(false); setDone((n) => n + 1); }); };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!now?.card || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest("a,dialog,input,textarea")) return;
      if (!open && (e.key === " " || e.key === "Enter")) { e.preventDefault(); setOpen(true); }
      else if (open && /^[1-4]$/.test(e.key)) { e.preventDefault(); rate(Number(e.key)); }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  if (!now) return null;
  const stop = <Button onClick={() => go("study", id)}>Stop</Button>;
  if (!now.card) return <Page title={name} actions={<Button onClick={() => go("study", id)}>Back to the deck</Button>}>
    <Empty title={done ? "That's all for now" : "Nothing to practise yet"}><p>{done > 0 && `You answered ${some(done, "card")}. `}{now.next ? `The next card comes back in ${wait(now.next - Date.now())}.` : now.cards ? "" : "This deck has no cards."}{now.later > 0 && ` ${some(now.later, "new card")} will follow tomorrow, so that today's have time to settle.`}</p></Empty></Page>;
  return <Page title={name} actions={<><small className="muted">{left(now)}</small>{stop}</>}>
    <section className="flip" aria-live="polite"><div className="side1"><Markdown text={now.card.front} /></div>{open && <div className="side2"><Markdown text={now.card.back} /></div>}</section>
    {open ? <><p className="help ask1">How well did you know it?</p><div className="rates">{answers.map((a, i) => <button type="button" className="btn" key={a} disabled={busy} onClick={() => rate(i + 1)}><b>{a}</b><small>in {wait(now.waits[i])}</small></button>)}</div></>
      : <div className="rates one"><Button kind="main" autoFocus onClick={() => setOpen(true)}>Show the answer</Button></div>}
    <p className="help keys">{open ? "Or press 1 to 4." : "Or press the space bar."}</p></Page>;
}

function Deck({ id }: { id: string }) {
  const { go } = useApp();
  const { data: d, error } = useData<any>(`decks/${id}`, ["cards"]);
  const [text, setText] = useState(""), [edit, setEdit] = useState<any>(null), [name, setName] = useState<string | null>(null), [gone, setGone] = useState(false), [busy, act] = useAction();
  useEffect(() => { if (error) go("study"); }, [error]);
  if (!d) return null;
  const save = () => saveFile(`${d.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "cards"}.txt`, d.list.map((c: any) => [c.front, c.back].map((x: string) => (/["\t\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x)).join("\t")).join("\n"));
  return <Page title={d.name} about={d.cards ? `${some(d.cards, "card")}${ready(d) ? `, ${left(d)} today` : ""}` : undefined} actions={<><Icon label="Rename deck" onClick={() => setName(d.name)}><Pencil size={16} /></Icon><Icon label="Delete deck" onClick={() => setGone(true)}><Trash2 size={16} /></Icon><Button kind="main" disabled={!ready(d)} onClick={() => go("study", `${id}/practise`)}>Practise</Button></>}>
    <p><a href="#/study">All decks</a></p>
    <section className="card"><form onSubmit={(e) => { e.preventDefault(); void act(async () => { const r = await post(`decks/${id}/cards`, { cards: text }); setText(""); toast(`Added ${some(r.added, "card")}${r.already ? `. ${r.already} were there already` : ""}`); }); }}>
      <Field label="Add cards" help="One card on each line, with a | between the front and the back. Lists from Anki or a spreadsheet work too."><textarea rows={3} placeholder="Capital of Peru | Lima" value={text} onChange={(e) => setText(e.target.value)} /></Field><div className="row end"><Button type="submit" busy={busy} disabled={!text.trim()}>Add cards</Button></div></form></section>
    {d.list.length > 0 && <section className="card"><div className="row between"><h2>Cards</h2><Button onClick={save}>Save as a file</Button></div>
      <ul className="rows tight pairs">{d.list.map((c: any) => <li key={c.id}><div className="grow"><span>{c.front}</span><span>{c.back}</span></div><small>{!c.started ? "New" : c.due <= Date.now() ? "Now" : `In ${wait(c.due - Date.now())}`}</small><Icon label="Change this card" onClick={() => setEdit(c)}><Pencil size={15} /></Icon><Icon label="Remove this card" onClick={() => act(() => del(`cards/${c.id}`))}><Trash2 size={15} /></Icon></li>)}</ul></section>}
    {edit && <Dialog title="Change card" close={() => setEdit(null)} foot={<Button kind="main" busy={busy} disabled={!edit.front.trim() || !edit.back.trim()} onClick={() => act(async () => { await patch(`cards/${edit.id}`, { front: edit.front, back: edit.back }); setEdit(null); }, "Card saved")}>Save card</Button>}><Field label="Front"><textarea rows={2} value={edit.front} onChange={(e) => setEdit({ ...edit, front: e.target.value })} /></Field><Field label="Back"><textarea rows={3} value={edit.back} onChange={(e) => setEdit({ ...edit, back: e.target.value })} /></Field></Dialog>}
    {name !== null && <Dialog title="Rename deck" close={() => setName(null)} foot={<Button kind="main" busy={busy} disabled={!name.trim()} onClick={() => act(async () => { await post("decks", { id, name }); setName(null); }, "Renamed")}>Rename</Button>}><Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} /></Field></Dialog>}
    {gone && <Confirm title="Delete this deck?" text={`"${d.name}", its ${some(d.cards, "card")} and your progress will be gone for good.`} action="Delete deck" close={() => setGone(false)} run={async () => { await del(`decks/${id}`); go("study"); }} />}
  </Page>;
}

function Going({ id }: { id: string }) {
  const { go } = useApp(), { data, error } = useData<any>(`decks/${id}`);
  useEffect(() => { if (error) go("study"); }, [error]);
  return data && <Practise id={id} name={data.name} />;
}
export function StudyPage() {
  const { arg, go } = useApp(), [id, what] = arg.split("/");
  const { data } = useData<any[]>(id ? null : "decks", ["cards"]);
  const [name, setName] = useState(""), [busy, act] = useAction();
  if (id) return what ? <Going key={id} id={id} /> : <Deck key={id} id={id} />;
  return <Page title="Study" about="Practise with cards that come back just before you would forget them. Ask a model for cards about any subject or an attached file, or write your own.">
    <form className="row filters" onSubmit={(e) => { e.preventDefault(); void act(async () => { const r = await post("decks", { name }); setName(""); go("study", r.id); }); }}><input aria-label="Deck name" placeholder="Name a new deck" value={name} onChange={(e) => setName(e.target.value)} /><Button kind="main" type="submit" busy={busy} disabled={!name.trim()}>Create deck</Button></form>
    {data?.length === 0 && <Empty title="No decks yet"><p>In a chat, try "Make study cards for the bones of the hand".</p></Empty>}
    {!!data?.length && <ul className="rows">{data.map((d) => <li key={d.id}><Layers size={17} /><div className="grow"><b><a href={`#/study/${d.id}`}>{d.name}</a></b><small>{some(d.cards, "card")}{ready(d) ? `, ${left(d)} today` : d.next ? `, the next in ${wait(d.next - Date.now())}` : ""}</small></div>{ready(d) > 0 && <Button onClick={() => go("study", `${d.id}/practise`)}>Practise</Button>}</li>)}</ul>}
  </Page>;
}

/** What a chat shows after a model made cards. */
export function DeckMade({ d }: { d: any }) {
  const { go } = useApp();
  return <div className="deck"><div className="row between"><b>{d.name}</b><Button onClick={() => go("study", d.id)}><GraduationCap size={15} />Open the deck</Button></div>
    <ul className="rows tight pairs">{d.cards.map((c: any, i: number) => <li key={i}><div className="grow"><span>{c.front}</span><span>{c.back}</span></div></li>)}</ul>{d.added > d.cards.length && <p className="help">And {d.added - d.cards.length} more.</p>}</div>;
}
