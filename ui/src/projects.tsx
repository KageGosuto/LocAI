import { FolderOpen, MessageSquare, Pencil, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { del, post, useData, when } from "./api";
import { Button, Confirm, Dialog, Empty, Field, Icon, Page, Switch, useAction, useApp } from "./ui";

/** Notes that chats start with. Without a project these are the general ones, which every chat gets. */
export function Notes({ project, title }: { project?: string; title: string }) {
  const { data } = useData<any>(`notes${project ? `?project=${project}` : ""}`, ["memory"]);
  const [text, setText] = useState(""), [edit, setEdit] = useState<any>(null), [clear, setClear] = useState(false), [busy, act] = useAction();
  if (!data) return null;
  const used = data.notes.reduce((n: number, x: any) => n + x.text.length, 0);
  return <section className="card"><div className="row between"><h2>{title}</h2>{!project && data.notes.length > 0 && <Button onClick={() => setClear(true)}>Clear memory</Button>}</div>
    <p className="help">{project ? "Only chats in this project see these." : "Every chat starts with these."} Models add one when you ask them to remember something. {used > 0 && `${Math.max(1, Math.round((used / data.room) * 100))}% of the room is used.`}</p>
    <form className="row filters" onSubmit={(e) => { e.preventDefault(); void act(async () => { await post("notes", { text, project }); setText(""); }, "Added"); }}><input aria-label="Something to remember" placeholder="Something your models should always know" value={text} onChange={(e) => setText(e.target.value)} /><Button type="submit" busy={busy} disabled={!text.trim()}>Add</Button></form>
    {data.notes.length > 0 && <ul className="rows tight">{data.notes.map((n: any) => <li key={n.id}><div className="grow"><span>{n.text}</span><small>{n.author === "user" ? "Added by you" : "Noted by a model"}, {when(n.at)}</small></div><Icon label="Change this note" onClick={() => setEdit(n)}><Pencil size={15} /></Icon><Icon label="Remove this note" onClick={() => act(() => del(`notes/${n.id}`))}><Trash2 size={15} /></Icon></li>)}</ul>}
    {edit && <Dialog title="Change note" close={() => setEdit(null)} foot={<Button kind="main" busy={busy} onClick={() => act(async () => { await post("notes", { id: edit.id, text: edit.text }); setEdit(null); }, "Note saved")}>Save note</Button>}><Field label="Note"><textarea rows={4} value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} /></Field></Dialog>}
    {clear && <Confirm title="Clear memory?" text="The notes that every chat starts with are removed. Your chats and your projects' notes stay." action="Clear memory" close={() => setClear(false)} run={() => del("notes")} />}</section>;
}

function One({ id }: { id: string }) {
  const { go } = useApp();
  const { data: p, error } = useData<any>(`projects/${id}`, ["projects", "chats", "memory"]);
  const cols = useData<any[]>("collections", ["documents"]).data;
  const [about, setAbout] = useState(""), [name, setName] = useState<string | null>(null), [gone, setGone] = useState(false), [busy, act] = useAction();
  useEffect(() => { if (p) setAbout(p.about); }, [p?.id, p?.about]);
  useEffect(() => { if (error) go("projects"); }, [error]);
  if (!p) return null;
  const save = (b: any, done?: string) => act(() => post("projects", { id, ...b }), done);
  return <Page title={p.name} actions={<><Icon label="Rename project" onClick={() => setName(p.name)}><Pencil size={16} /></Icon><Icon label="Delete project" onClick={() => setGone(true)}><Trash2 size={16} /></Icon><Button kind="main" onClick={() => { sessionStorage.setItem("project", id); go("chat"); }}>New chat</Button></>}>
    <p><a href="#/projects">All projects</a></p>
    <section className="card"><Field label="Instructions" help="Models follow these in every chat of this project."><textarea rows={5} value={about} onChange={(e) => setAbout(e.target.value)} onBlur={() => about !== p.about && void save({ about }, "Instructions saved")} /></Field></section>
    <section className="card"><h2>Documents</h2>{cols?.length ? <fieldset>{cols.map((c) => <Switch key={c.id} label={c.name} help={`${c.documents.length} ${c.documents.length === 1 ? "file" : "files"}`} on={p.collections.includes(c.id)} set={(b) => void save({ collections: b ? [...p.collections, c.id] : p.collections.filter((x: string) => x !== c.id) })} />)}</fieldset> : <p className="help">Group files into a collection on the <a href="#/documents">Documents</a> page, then turn it on here for every chat in this project.</p>}</section>
    <Notes project={id} title="What this project remembers" />
    <section className="card"><h2>Chats</h2>{p.chats.length ? <ul className="rows tight">{p.chats.map((c: any) => <li key={c.id}><MessageSquare size={15} /><a className="grow" href={`#/chat/${c.id}`}>{c.title}</a><small>{when(c.updated)}</small></li>)}</ul> : <p className="help">Start one here, or open any chat and pick this project under Chat options.</p>}</section>
    {name !== null && <Dialog title="Rename project" close={() => setName(null)} foot={<Button kind="main" busy={busy} disabled={!name.trim()} onClick={() => act(async () => { await post("projects", { id, name }); setName(null); }, "Renamed")}>Rename</Button>}><Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} /></Field></Dialog>}
    {gone && <Confirm title="Delete this project?" text={`"${p.name}", its instructions and its notes will be gone for good. Its chats and documents stay in LocAI.`} action="Delete project" close={() => setGone(false)} run={async () => { await del(`projects/${id}`); go("projects"); }} />}
  </Page>;
}

export function ProjectsPage() {
  const { arg, go } = useApp();
  const { data } = useData<any[]>(arg ? null : "projects", ["projects", "chats", "memory"]);
  const [name, setName] = useState(""), [busy, act] = useAction();
  if (arg) return <One key={arg} id={arg} />;
  return <Page title="Projects" about="Keep chats about one subject together. They share instructions, documents and notes, whichever models you use.">
    <form className="row filters" onSubmit={(e) => { e.preventDefault(); void act(async () => { const { id } = await post("projects", { name }); setName(""); go("projects", id); }); }}><input aria-label="Project name" placeholder="Name a new project" value={name} onChange={(e) => setName(e.target.value)} /><Button kind="main" type="submit" busy={busy} disabled={!name.trim()}>Create project</Button></form>
    {data?.length === 0 && <Empty title="No projects yet"><p>Create one for a course, a trip, a piece of code or anything else you return to.</p></Empty>}
    {!!data?.length && <ul className="rows">{data.map((p) => <li key={p.id}><FolderOpen size={17} /><div className="grow"><b><a href={`#/projects/${p.id}`}>{p.name}</a></b><small>{p.chats} {p.chats === 1 ? "chat" : "chats"}{p.notes > 0 && `, ${p.notes} ${p.notes === 1 ? "note" : "notes"}`}</small></div></li>)}</ul>}
  </Page>;
}
