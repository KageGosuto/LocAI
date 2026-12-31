import { Trash2, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { call, count, del, get, post, size, useData } from "./api";
import { Button, Confirm, Dialog, Empty, Field, Icon, Num, Page, Problem, Tabs, useAction, useApp } from "./ui";
import { useLater } from "./models";

function Detail({ id }: { id: string }) {
  const { go } = useApp();
  const [off, setOff] = useState(0);
  const { data: d, error, reload } = useData<any>(`datasets/${id}?offset=${off}`, ["datasets"]);
  const [map, setMap] = useState<any>(null);
  const [view, setView] = useState("example");
  const [busy, act] = useAction();
  useEffect(() => { if (d && !map) setMap(d.info.mapping || { kind: "columns" }); }, [d, map]);
  if (error) return <Problem text={error} />;
  if (!d || !map) return null;
  const pick = (k: string, label: string, optional = false) => <Field label={label} key={k}><select value={map[k] || ""} onChange={(e) => setMap({ ...map, [k]: e.target.value || undefined })}><option value="">{optional ? "None" : "Choose a column"}</option>{d.info.columns.map((c: string) => <option key={c}>{c}</option>)}</select></Field>;
  return <Page wide title={d.name} about={`${count(d.info.rows)} rows from ${d.info.source}`} actions={<><Button onClick={() => go("datasets")}>All datasets</Button><Button kind="main" disabled={!d.info.mapping} onClick={() => go("train", `data:${d.id}`)}>Train with this</Button></>}>
    <section className="card"><h2>How to read each row</h2>{!d.info.mapping && <Problem text="LocAI couldn't tell which columns hold the conversation. Choose them below." />}
      <Tabs value={map.kind} set={(kind) => setMap({ kind })} items={[["columns", "Question and answer"], ["chat", "List of messages"], ["text", "Plain text"]]} />
      <div className="grid3">{map.kind === "columns" ? [pick("user", "Question"), pick("input", "Extra input", true), pick("assistant", "Answer"), pick("system", "Instructions", true)] : map.kind === "chat" ? pick("messages", "Messages") : pick("text", "Text")}</div>
      <Button kind="main" busy={busy} disabled={JSON.stringify(map) === JSON.stringify(d.info.mapping)} onClick={() => act(async () => { await call("PUT", `datasets/${id}/mapping`, map); await reload(); }, "Columns saved")}>Save columns</Button></section>
    <Tabs value={view} set={setView} items={[["example", "What the model learns from"], ["raw", "Original rows"]]} />
    <ul className="examples">{d.preview.map((p: any, i: number) => <li key={off + i}>{view === "raw" ? <pre>{JSON.stringify(p.row, null, 2)}</pre> : p.example?.messages ? p.example.messages.map((m: any, j: number) => <div key={j} className={m.role}><b>{({ user: "Question", assistant: "Answer", system: "Instructions" } as any)[m.role] || m.role}</b><p>{m.content}</p></div>) : p.example ? <p>{p.example.text}</p> : <p className="muted">This row can't be used and will be skipped.</p>}</li>)}</ul>
    <div className="row"><Button disabled={!off} onClick={() => setOff(Math.max(0, off - 20))}>Earlier rows</Button><span className="muted">Rows {off + 1} to {Math.min(off + 20, d.info.rows)}</span><Button disabled={off + 20 >= d.info.rows} onClick={() => setOff(off + 20)}>Later rows</Button></div>
  </Page>;
}

function Import({ close }: { close: () => void }) {
  const { go } = useApp();
  const [q, setQ] = useState(""), later = useLater(q);
  const found = useData<any[]>(`hub/datasets?q=${encodeURIComponent(later)}`);
  const [repo, setRepo] = useState(""), [parts, setParts] = useState<any[] | null>(null), [at, setAt] = useState(0), [limit, setLimit] = useState(10000);
  const [busy, act] = useAction();
  const open = (id: string) => act(async () => { setParts(await get(`hub/dataset-parts?repo=${encodeURIComponent(id)}`)); setRepo(id); setAt(0); });
  return <Dialog title={repo || "Import from Hugging Face"} close={close} foot={parts && <><Button onClick={() => { setParts(null); setRepo(""); }}>Back</Button><Button kind="main" busy={busy} disabled={!parts.length} onClick={() => act(async () => { const d = await post("hub/datasets", { repo, subset: parts[at].subset, split: parts[at].split, limit }); close(); go("datasets", d.id); }, "Dataset imported")}>Import</Button></>}>
    {parts ? parts.length ? <><Field label="Part"><select value={at} onChange={(e) => setAt(Number(e.target.value))}>{parts.map((p, i) => <option key={i} value={i}>{p.subset}, {p.split}</option>)}</select></Field><Field label="Rows to import"><Num value={limit} set={setLimit} min={1} step={1000} /></Field></> : <p>Hugging Face hasn't prepared this dataset for download yet.</p>
      : <><input autoFocus type="search" aria-label="Search datasets" placeholder="Search datasets" value={q} onChange={(e) => setQ(e.target.value)} /><Problem text={found.error} /><ul className="rows">{found.data?.map((d) => <li key={d.id}><div className="grow"><b>{d.id}</b><small>{count(d.downloads)} downloads</small></div><Button disabled={busy} onClick={() => open(d.id)}>Choose</Button></li>)}</ul></>}
  </Dialog>;
}

export function DatasetsPage() {
  const { arg, go } = useApp();
  const { data } = useData<any[]>("datasets", ["datasets"]);
  const [busy, act] = useAction();
  const [hub, setHub] = useState(false), [gone, setGone] = useState<any>(null);
  if (arg) return <Detail key={arg} id={arg} />;
  return <Page title="Datasets" about="Upload JSONL or NDJSON up to 10 GB per file (32 MB per line). Other dataset formats allow 500 MB per file." actions={<><Button onClick={() => setHub(true)}>Import from Hugging Face</Button><label className="btn main">{busy ? <span className="spin" /> : <Upload size={15} />}Upload a file<input type="file" hidden accept=".jsonl,.ndjson,.json,.csv,.tsv,.parquet,.txt,.md,.pdf,.docx" onChange={(e) => { const f = e.target.files?.[0]; if (f) void act(async () => { const d = await call("POST", `datasets?name=${encodeURIComponent(f.name)}`, f); go("datasets", d.id); }); e.target.value = ""; }} /></label></>}>
    {data?.length === 0 && <Empty title="No datasets yet"><p>JSON, JSON Lines, CSV and Parquet files work, along with text, PDF and Word.</p></Empty>}
    <ul className="rows">{data?.map((d) => <li key={d.id}><div className="grow"><a href={`#/datasets/${d.id}`}><b>{d.name}</b></a>{!d.info.mapping && <span className="tag warn">Choose columns</span>}<small>{count(d.info.rows)} rows, {size(d.info.bytes)}, from {d.info.source}</small></div><Button onClick={() => go("datasets", d.id)}>Open</Button><Icon label={`Delete ${d.name}`} onClick={() => setGone(d)}><Trash2 size={16} /></Icon></li>)}</ul>
    {hub && <Import close={() => setHub(false)} />}
    {gone && <Confirm title="Delete this dataset?" text={`LocAI's copy of "${gone.name}" will be removed.`} action="Delete dataset" close={() => setGone(null)} run={() => del(`datasets/${gone.id}`)} />}
  </Page>;
}
