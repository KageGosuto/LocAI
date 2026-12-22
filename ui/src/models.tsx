import { Download, FolderOpen, Pause, Play, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { call, count, del, post, size, useData } from "./api";
import { Bar, Button, Confirm, Dialog, Empty, Icon, Page, Problem, Tabs, useAction, useApp } from "./ui";

export const fits: Record<string, [string, string]> = { gpu: ["Fits your graphics card", "good"], split: ["Shared with main memory, slower", "fair"], cpu: ["Runs on the processor", "fair"], "too-big": ["Too large for this computer", "poor"] };
export const useLater = <T,>(v: T, ms = 350) => { const [x, set] = useState(v); useEffect(() => { const t = setTimeout(() => set(v), ms); return () => clearTimeout(t); }, [v, ms]); return x; };

function Downloads() {
  const { data } = useData<any[]>("downloads", ["downloads"]);
  const [, act] = useAction();
  if (!data?.length) return null;
  return <section className="downloads" aria-label="Downloads">{data.map((d) => <div className="line" key={d.id}><div className="grow"><div className="row between"><b>{d.title}</b><small>{d.status === "done" ? `Downloaded, ${size(d.size)}` : `${size(d.received || 1)} of ${size(d.size)}${d.speed ? `, ${size(d.speed)} per second` : d.status === "paused" ? ", paused" : d.received >= d.size && d.status === "running" ? ", checking" : ""}`}</small></div>{d.status !== "done" && <Bar value={d.received} total={d.size} />}<Problem text={d.error} /></div>
    {d.status === "running" ? <Icon label="Pause" onClick={() => act(() => post(`downloads/${d.id}/pause`))}><Pause size={16} /></Icon> : d.status !== "done" && <Icon label="Resume" onClick={() => act(() => post(`downloads/${d.id}/resume`))}><Play size={16} /></Icon>}
    <Icon label={d.status === "done" ? "Clear" : "Cancel download"} onClick={() => act(() => del(`downloads/${d.id}`))}><X size={16} /></Icon></div>)}</section>;
}

function Versions({ repo, close }: { repo: string; close: () => void }) {
  const { data, error } = useData<any>(`hub/versions?repo=${encodeURIComponent(repo)}`);
  const [busy, act] = useAction();
  return <Dialog title={repo} close={close}>
    <Problem text={error} />{!data && !error && <p className="wait"><span className="spin" />Reading the versions</p>}
    {data && !data.versions.length && <p>This repository has no GGUF files.</p>}
    {data?.versions.length > 0 && <><p>Smaller versions use less memory and lose some quality.{data.projector ? " This model can see images." : ""}</p><ul className="rows">{data.versions.map((v: any) => <li key={v.key}><div className="grow"><b>{v.quant}</b>{v.key === data.recommended && <span className="tag">Suggested</span>}<small className={fits[v.fit][1]}>{fits[v.fit][0]}</small></div><span>{size(v.size)}</span><Button kind={v.key === data.recommended ? "main" : ""} disabled={busy} onClick={() => act(async () => { await post("hub/download", { repo, key: v.key }); close(); }, "Download started")}>Download</Button></li>)}</ul></>}
  </Dialog>;
}

export function ModelsPage() {
  const { go, status, arg } = useApp();
  const [tab, setTab] = useState(arg === "train" ? "train" : arg === "find" ? "gguf" : "mine");
  const [q, setQ] = useState(""), later = useLater(q);
  const [sort, setSort] = useState("trendingScore");
  const mine = useData<any[]>("models?fresh", ["models"]);
  const found = useData<any[]>(tab === "mine" ? null : `hub/models?kind=${tab}&sort=${sort}&q=${encodeURIComponent(later)}`);
  const [repo, setRepo] = useState(""), [gone, setGone] = useState<any>(null);
  const [busy, act] = useAction();
  const loaded = new Set((status?.loaded || []).map((l: any) => l.id));
  useEffect(() => { if (mine.data && !mine.data.length && tab === "mine") setTab("gguf"); }, [mine.data]);
  return <Page title="Models" about="Keep the models on this computer in one place, and find new ones on Hugging Face.">
    <Downloads />
    <Tabs value={tab} set={setTab} items={[["mine", `On this computer${mine.data?.length ? ` (${mine.data.length})` : ""}`], ["gguf", "Find models to run"], ["train", "Find models to train"]]} />
    {tab === "mine" ? <>
      {mine.data?.length === 0 && <Empty title="No models yet"><p>Download one, or add a folder in Settings if you already have some.</p></Empty>}
      <ul className="rows">{mine.data?.map((m) => <li key={m.id}><div className="grow"><b>{m.name}</b>{m.projector && <span className="tag">Sees images</span>}{m.info?.tools && <span className="tag">Tools</span>}{m.info?.thinking && <span className="tag">Thinks</span>}{m.format === "safetensors" && <span className="tag">{m.adapter ? "Adapter" : "For training"}</span>}
        <small>{m.source}{m.info?.context ? `, up to ${count(m.info.context)} tokens` : ""}</small><Problem text={m.problem} /></div><span>{size(m.size)}</span>
        {m.format === "gguf" ? loaded.has(m.id) ? <Button disabled={busy} onClick={() => act(() => post(`models/${m.id}/unload`))}>Unload</Button> : <Button disabled={busy || !!m.problem} onClick={() => act(() => post(`models/${m.id}/load`), "Loaded")}>Load</Button> : !m.adapter && <Button onClick={() => go("train", m.id)}>Train</Button>}
        {window.desktop && <Icon label="Show in folder" onClick={() => void window.desktop!.showFolder(m.format === "gguf" ? m.path.replace(/[\\/][^\\/]+$/, "") : m.path)}><FolderOpen size={16} /></Icon>}
        {m.owned && <Icon label={`Delete ${m.name}`} onClick={() => setGone(m)}><Trash2 size={16} /></Icon>}</li>)}</ul>
    </> : <>
      <div className="row filters"><input type="search" aria-label="Search Hugging Face" placeholder="Search Hugging Face" value={q} onChange={(e) => setQ(e.target.value)} /><select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)}><option value="trendingScore">Popular now</option><option value="downloads">Most downloaded</option><option value="likes">Most liked</option><option value="lastModified">Recently updated</option></select></div>
      {tab === "train" && <p className="muted">Training needs the original weights. Models of 1 to 8 billion parameters suit most home graphics cards.</p>}
      <Problem text={found.error} />{found.loading && !found.data && <p className="wait"><span className="spin" />Searching</p>}
      {found.data?.length === 0 && <Empty title="Nothing matches"><p>Try a shorter name.</p></Empty>}
      <ul className="rows">{found.data?.map((m) => <li key={m.id}><div className="grow"><b>{m.id}</b>{m.vision && <span className="tag">Sees images</span>}{m.gated && <span className="tag">Needs permission</span>}<small>{count(m.downloads)} downloads, {count(m.likes)} likes{m.license ? `, ${m.license} license` : ""}</small></div>
        {tab === "gguf" ? <Button onClick={() => setRepo(m.id)}>See versions</Button> : <Button disabled={busy} onClick={() => act(() => post("hub/download", { repo: m.id, weights: true }), "Download started")}><Download size={15} />Download</Button>}</li>)}</ul>
    </>}
    {repo && <Versions repo={repo} close={() => setRepo("")} />}
    {gone && <Confirm title="Delete this model?" text={`${gone.name} will be removed from this computer, freeing ${size(gone.size)}.`} action="Delete model" close={() => setGone(null)} run={() => call("DELETE", `models/${gone.id}`)} />}
  </Page>;
}
