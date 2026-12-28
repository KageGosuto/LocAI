import { Download, FileText, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { call, count, del, size, post, useData } from "./api";
import { Bar, Button, Confirm, Empty, Icon, Page, Problem, toast, useAction } from "./ui";
import { useLater } from "./models";

function Collection({ c }: { c: any }) {
  const [busy, act] = useAction();
  const [gone, setGone] = useState(false);
  const [q, setQ] = useState(""), later = useLater(q);
  const hits = useData<any[]>(later.trim() ? `collections/${c.id}/search?q=${encodeURIComponent(later)}` : null);
  const add = (list: FileList | null) => {
    // Keep every file before the picker resets or the drop event ends.
    const files = Array.from(list || []);
    return act(async () => {
      for (const f of files) try { await call("POST", `collections/${c.id}/documents?name=${encodeURIComponent(f.name)}`, f); } catch (e) { toast((e as Error).message, true); }
    });
  };
  return <section className="card" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void add(e.dataTransfer.files); }}>
    <header className="row between"><h2>{c.name}</h2><div className="row"><label className={`btn ${busy ? "off" : ""}`}>{busy ? <span className="spin" /> : <Upload size={15} />}Add files<input type="file" multiple hidden disabled={busy} accept=".pdf,.docx,.txt,.md,.html,.csv,.json,.py,.js,.ts,.java,.c,.cpp,.cs,.go,.rs" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} /></label><Icon label="Delete collection" onClick={() => setGone(true)}><Trash2 size={16} /></Icon></div></header>
    {c.documents.length ? <><ul className="rows tight">{c.documents.map((d: any) => <li key={d.id}><FileText size={16} /><span className="grow">{d.name}</span><small>{count(d.chars)} characters</small><Icon label={`Remove ${d.name}`} onClick={() => act(() => del(`documents/${d.id}`))}><Trash2 size={14} /></Icon></li>)}</ul>
      <input type="search" aria-label={`Search ${c.name}`} placeholder="Try a search to see what a model would find" value={q} onChange={(e) => setQ(e.target.value)} />
      {hits.data?.map((h, i) => <blockquote key={i}><b>{h.name}</b><p>{h.text}</p></blockquote>)}{hits.data?.length === 0 && <p className="muted">Nothing matches.</p>}</> : <p className="muted">Drop PDF, Word, text or code files here.</p>}
    {gone && <Confirm title="Delete this collection?" text={`"${c.name}" and LocAI's copy of its text will be removed. Your original files stay.`} action="Delete collection" close={() => setGone(false)} run={() => del(`collections/${c.id}`)} />}
  </section>;
}
/** The small model that finds passages by what they mean. */
function Meaning() {
  const { data: m } = useData<any>("meaning", ["meaning", "downloads", "documents"]), [busy, act] = useAction(), [gone, setGone] = useState(false);
  if (!m) return null;
  const d = m.download, left = m.passages - m.done;
  return <section className="card"><div className="row between"><h2>Search by meaning</h2>{m.here ? <Icon label="Remove the search model" onClick={() => setGone(true)}><Trash2 size={16} /></Icon> : d?.status === "running" ? <Button onClick={() => act(() => post(`downloads/${d.id}/pause`))}>Pause</Button> : <Button kind="main" busy={busy} onClick={() => act(() => post("meaning"))}><Download size={15} />{d ? "Continue" : `Get it, ${size(m.size)}`}</Button>}</div>
    <p className="help">{m.here ? "Models find passages that mean the same as a question, even in other words or another language." : <>Without it, models find only passages that share words with the question. It uses <a href={m.page} target="_blank" rel="noreferrer">{m.name}</a> by {m.by} ({m.license}), which runs on this computer.</>}</p>
    {d && <><Bar value={d.received} total={d.size} /><p className="help">{size(d.received)} of {size(d.size)}{d.status === "paused" ? ", paused" : ""}</p></>}
    {m.here && left > 0 && !m.problem && <><Bar value={m.done} total={m.passages} /><p className="help">Reading your documents: {count(m.done)} of {count(m.passages)} passages. You can search meanwhile.</p></>}
    <Problem text={d?.error || m.problem} />
    {gone && <Confirm title="Remove the search model?" text="Your documents stay, and models find passages by their words again." action="Remove model" close={() => setGone(false)} run={() => del("meaning")} />}
  </section>;
}
export function DocumentsPage() {
  const { data } = useData<any[]>("collections", ["documents"]);
  const [name, setName] = useState("");
  const [busy, act] = useAction();
  return <Page title="Documents" about="Group files into collections, then turn a collection on in a chat so the model can quote from it.">
    <form className="row filters" onSubmit={(e) => { e.preventDefault(); void act(async () => { await post("collections", { name }); setName(""); }); }}><input aria-label="Collection name" placeholder="Name a new collection" value={name} onChange={(e) => setName(e.target.value)} /><Button kind="main" type="submit" busy={busy} disabled={!name.trim()}>Create collection</Button></form>
    {data?.length === 0 && <Empty title="No collections yet"><p>Create one for each subject, such as a course or a project.</p></Empty>}
    <Meaning />
    {data?.map((c) => <Collection key={c.id} c={c} />)}
  </Page>;
}
