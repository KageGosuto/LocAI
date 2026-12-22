import { FileText, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { call, count, del, post, useData } from "./api";
import { Button, Confirm, Empty, Icon, Page, toast, useAction } from "./ui";
import { useLater } from "./models";

function Collection({ c }: { c: any }) {
  const [busy, act] = useAction();
  const [gone, setGone] = useState(false);
  const [q, setQ] = useState(""), later = useLater(q);
  const hits = useData<any[]>(later.trim() ? `collections/${c.id}/search?q=${encodeURIComponent(later)}` : null);
  const add = (list: FileList | null) => act(async () => { for (const f of list || []) try { await call("POST", `collections/${c.id}/documents?name=${encodeURIComponent(f.name)}`, f); } catch (e) { toast((e as Error).message, true); } });
  return <section className="card" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void add(e.dataTransfer.files); }}>
    <header className="row between"><h2>{c.name}</h2><div className="row"><label className={`btn ${busy ? "off" : ""}`}>{busy ? <span className="spin" /> : <Upload size={15} />}Add files<input type="file" multiple hidden disabled={busy} accept=".pdf,.docx,.txt,.md,.html,.csv,.json,.py,.js,.ts,.java,.c,.cpp,.cs,.go,.rs" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} /></label><Icon label="Delete collection" onClick={() => setGone(true)}><Trash2 size={16} /></Icon></div></header>
    {c.documents.length ? <><ul className="rows tight">{c.documents.map((d: any) => <li key={d.id}><FileText size={16} /><span className="grow">{d.name}</span><small>{count(d.chars)} characters</small><Icon label={`Remove ${d.name}`} onClick={() => act(() => del(`documents/${d.id}`))}><Trash2 size={14} /></Icon></li>)}</ul>
      <input type="search" aria-label={`Search ${c.name}`} placeholder="Try a search to see what a model would find" value={q} onChange={(e) => setQ(e.target.value)} />
      {hits.data?.map((h, i) => <blockquote key={i}><b>{h.name}</b><p>{h.text}</p></blockquote>)}{hits.data?.length === 0 && <p className="muted">Nothing matches.</p>}</> : <p className="muted">Drop PDF, Word, text or code files here.</p>}
    {gone && <Confirm title="Delete this collection?" text={`"${c.name}" and LocAI's copy of its text will be removed. Your original files stay.`} action="Delete collection" close={() => setGone(false)} run={() => del(`collections/${c.id}`)} />}
  </section>;
}
export function DocumentsPage() {
  const { data } = useData<any[]>("collections", ["documents"]);
  const [name, setName] = useState("");
  const [busy, act] = useAction();
  return <Page title="Documents" about="Group files into collections, then turn a collection on in a chat so the model can quote from it.">
    <form className="row filters" onSubmit={(e) => { e.preventDefault(); void act(async () => { await post("collections", { name }); setName(""); }); }}><input aria-label="Collection name" placeholder="Name a new collection" value={name} onChange={(e) => setName(e.target.value)} /><Button kind="main" type="submit" busy={busy} disabled={!name.trim()}>Create collection</Button></form>
    {data?.length === 0 && <Empty title="No collections yet"><p>Create one for each subject, such as a course or a project.</p></Empty>}
    {data?.map((c) => <Collection key={c.id} c={c} />)}
  </Page>;
}
