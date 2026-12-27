import { Download, FolderOpen, Pause, Play, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { call, count, del, onPhone, patch, post, size, useData } from "./api";
import { BestModels, EngineSetup, useMagnitude } from "./best";
import { MlxFirst, MlxVersion, useMlx } from "./mlx";
import { Bar, Button, Confirm, Dialog, Empty, Field, Icon, Page, Problem, Tabs, toast, useAction, useApp } from "./ui";

export const fits: Record<string, [string, string]> = { gpu: ["Fits your graphics card", "good"], split: ["Shared with main memory, slower", "fair"], cpu: ["Runs on the processor", "fair"], "too-big": ["Too large for this computer", "poor"] };
export const useLater = <T,>(v: T, ms = 350) => { const [x, set] = useState(v); useEffect(() => { const t = setTimeout(() => set(v), ms); return () => clearTimeout(t); }, [v, ms]); return x; };

export function Downloads({ only }: { only?: string[] }) {
  const list = useData<any[]>("downloads", ["downloads"]).data, data = only ? list?.filter((d) => only.includes(d.id)) : list;
  const [, act] = useAction();
  if (!data?.length) return null;
  return <section className="downloads" aria-label="Downloads">{data.map((d) => <div className="line" key={d.id}><div className="grow"><div className="row between"><b>{d.title}</b><small>{d.status === "done" ? `Downloaded, ${size(d.size || d.received)}` : `${size(d.received || 1)}${d.size ? ` of ${size(d.size)}` : ""}${d.speed ? `, ${size(d.speed)} per second` : d.status === "paused" ? ", paused" : d.size && d.received >= d.size && d.status === "running" ? ", checking" : ""}`}</small></div>{d.status !== "done" && <Bar value={d.received} total={d.size} />}<Problem text={d.error} /></div>
    {d.status === "running" ? <Icon label="Pause" onClick={() => act(() => post(`downloads/${d.id}/pause`))}><Pause size={16} /></Icon> : d.status !== "done" && <Icon label="Resume" onClick={() => act(() => post(`downloads/${d.id}/resume`))}><Play size={16} /></Icon>}
    <Icon label={d.status === "done" ? "Clear" : "Cancel download"} onClick={() => act(() => del(`downloads/${d.id}`))}><X size={16} /></Icon></div>)}</section>;
}

const pace = (n: number) => (n > 0 ? `, ${n < 1 ? "less than 1 token" : `about ${n < 10 ? n.toFixed(1) : Math.round(n)} tokens`} a second` : "");
/** What Magnitude is fetching, for the tabs that don't have its list. */
function MagnitudeDownloads() {
  const { data, reload } = useMagnitude(), [busy, act] = useAction(), list = data?.models.filter((m: any) => m.state === "getting" || m.state === "failed");
  if (!list?.length) return null;
  return <section className="downloads" aria-label="Downloads with Magnitude">{list.map((m: any) => <div className="line" key={m.id}><div className="grow"><div className="row between"><b>{m.name} {m.variant}</b><small>{m.state === "failed" ? "" : m.total ? `${size(m.received || 1)} of ${size(m.total)}` : "Starting the download"}</small></div>{m.state === "getting" && <Bar value={m.received} total={m.total} />}<Problem text={m.error} /></div>
    {m.state === "getting" ? <Icon label={`Stop getting ${m.name}`} disabled={busy} onClick={() => act(async () => { await post("magnitude/cancel", { id: m.id }); await reload(); })}><X size={16} /></Icon> : <Button disabled={busy} onClick={() => act(async () => { await post("magnitude/get", { id: m.id }); await reload(); })}>Try again</Button>}</div>)}</section>;
}

function Versions({ repo, close }: { repo: string; close: () => void }) {
  const { data, error } = useData<any>(`hub/versions?repo=${encodeURIComponent(repo)}`);
  // An older LocAI on the computer doesn't know this question. Then the page shows only what it always did.
  const mag = useData<any>(`hub/magnitude?repo=${encodeURIComponent(repo)}`, ["magnitude"]), m = mag.data, checking = (!m && !mag.error) || !!m?.busy;
  const [busy, act] = useAction();
  /** Magnitude's answer, where that is the engine to use. A file that it finds too slow stays with llama.cpp when it fits there. */
  const own = (v: any) => { const f = m?.files?.[v.key]; return f && (v.fit === "too-big" || f.state || (f.fits && f.suits.level !== "poor")) ? f : null; };
  const best = data?.versions.find((v: any) => v.key === m?.best && own(v)?.fits)?.key || data?.recommended;
  const get = (v: any, f: any) => act(async () => { await post("hub/download", { repo, key: v.key, ...(f?.fits ? { magnitude: true } : {}) }); close(); }, "Download started");
  return <Dialog title={repo} close={close}>
    <Problem text={error} />{!data && !error && <p className="wait"><span className="spin" />Reading the versions</p>}
    {data && !data.versions.length && <p>This repository has no GGUF files that can chat.</p>}
    {data?.versions.length > 0 && <><p>Smaller versions use less memory and lose some quality.{data.projector ? " This model can see images." : ""}</p>
      {checking ? <p className="wait" role="status"><span className="spin" />Asking Magnitude how each version would run on this computer</p>
        : m?.offered && !m.installed ? <p className="help">{m.coming ? "Magnitude is still being set up. After that," : "With Magnitude, which you can set up under Best for this PC,"} larger versions may run here too, because it can read part of a model from your disk.</p>
        : m?.problem ? <p className="help">Magnitude couldn't check this model, so these labels only count your memory. {m.problem}</p>
        : m?.files && !Object.keys(m.files).length ? <p className="help">Magnitude doesn't run this kind of model, so these labels only count your memory.</p>
        : m?.files && <p className="help">Versions with a speed run with Magnitude, which can also read part of a large model from your disk. The speeds are its estimates for long chats.</p>}
      <ul className="rows">{data.versions.map((v: any) => { const f = own(v), wait = checking && v.fit === "too-big"; return <li key={v.key}><div className="grow"><b>{v.quant}</b>{v.key === best && <span className="tag">Suggested</span>}
        {f ? <small className="tip" tabIndex={0}><span className={f.suits.level}>{f.suits.word}{f.suits.word === "Too large" ? " for this computer" : pace(f.speed)}</span><span role="tooltip">{f.suits.text}</span></small> : wait ? <small>Checking</small> : <small className={fits[v.fit][1]}>{fits[v.fit][0]}</small>}</div><span>{size(v.size)}</span>
        {f?.state === "ready" || f?.state === "preparing" ? <small>On this computer</small> : f?.state === "getting" ? <small>Downloading</small> : <Button kind={v.key === best ? "main" : ""} disabled={busy || wait || f?.suits.word === "Disk too full"} onClick={() => get(v, f)}>Download</Button>}</li>; })}</ul></>}
  </Dialog>;
}

function GithubFiles({ repo, close }: { repo: string; close: () => void }) {
  const { data, error } = useData<any>(`github/files?repo=${encodeURIComponent(repo)}`);
  const [busy, act] = useAction();
  return <Dialog title={repo} close={close}>
    <Problem text={error} />{!data && !error && <p className="wait"><span className="spin" />Looking through the repository</p>}
    {data && !data.versions.length && <p>This repository has no GGUF model files. Its page may link to where the models are, often on Hugging Face.</p>}
    {data?.versions.length > 0 && <ul className="rows">{data.versions.map((v: any) => <li key={v.key}><div className="grow"><b>{v.name}</b><small>{v.from}{v.parts > 1 ? `, ${v.parts} parts` : ""}</small><small className={fits[v.fit][1]}>{fits[v.fit][0]}</small></div><span>{size(v.size)}</span><Button disabled={busy} onClick={() => act(async () => { await post("github/download", { repo, key: v.key }); close(); }, "Download started")}>Download</Button></li>)}</ul>}
  </Dialog>;
}
function Github({ open }: { open: (repo: string) => void }) {
  const [q, setQ] = useState(""), later = useLater(q, 700);
  const found = useData<any[]>(`github/search?q=${encodeURIComponent(later)}`);
  return <>
    <div className="row filters"><input type="search" aria-label="Search GitHub" placeholder="Search GitHub, or type owner/name" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <p className="muted">Some projects publish model files on GitHub. Many results are only code, so open one to see whether it has models.</p>
    <Problem text={found.error} />{found.loading && !found.data && <p className="wait"><span className="spin" />Searching</p>}
    {found.data?.length === 0 && <Empty title="Nothing matches"><p>Try fewer words, or type the repository as owner/name.</p></Empty>}
    <ul className="rows">{found.data?.map((r) => <li key={r.id}><div className="grow"><b>{r.id}</b><small>{r.about}</small><small>{count(r.stars)} stars{r.license ? `, ${r.license} license` : ""}</small></div><Button onClick={() => open(r.id)}>See models</Button></li>)}</ul>
  </>;
}
const picks: [string, string][] = [["qwen3:4b", "Good all-round, uses tools"], ["llama3.2:3b", "Small and quick"], ["gemma3:4b", "Sees images"], ["gpt-oss:20b", "Stronger, needs about 16 GB"]];
function OllamaLibrary() {
  const [name, setName] = useState("");
  const [busy, act] = useAction();
  const start = (n: string) => act(async () => { await post("ollama/download", { name: n }); setName(""); }, "Download started");
  return <><section className="card"><form onSubmit={(e) => { e.preventDefault(); void start(name); }}><Field label="Model name" help="The name from its page, such as qwen3:4b. A whole “ollama run” line works too."><div className="row filters"><input value={name} placeholder="model:size" onChange={(e) => setName(e.target.value)} /><Button kind="main" type="submit" busy={busy} disabled={!name.trim()}>Download</Button></div></Field></form>
    <p><a href="https://ollama.com/search" target="_blank" rel="noreferrer">Browse the Ollama library</a></p><p className="help">You don't need Ollama for this. If you already use it, its models appear under On this computer.</p></section>
    <ul className="rows">{picks.map(([n, h]) => <li key={n}><div className="grow"><b>{n}</b><small>{h}</small></div><Button disabled={busy} onClick={() => void start(n)}>Download</Button></li>)}</ul></>;
}
function LinkOrFile({ found, added }: { found: (site: string, repo: string) => void; added: () => void }) {
  const [url, setUrl] = useState(""), [file, setFile] = useState("");
  const [busy, act] = useAction();
  const link = () => act(async () => { const r = await post("models/link", { url }); if (r.site) found(r.site, r.repo); else toast("Download started"); setUrl(""); });
  const add = (path: string) => act(async () => { const r = await post("models/file", { path }); toast(`Added ${r.name || "the model"}`); setFile(""); added(); });
  return <>
    <section className="card"><h2>Download from a link</h2><form onSubmit={(e) => { e.preventDefault(); void link(); }}><Field label="Address" help="A link to a .gguf file, or a model's page on Hugging Face, GitHub or Ollama."><div className="row filters"><input value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} /><Button kind="main" type="submit" busy={busy} disabled={!url.trim()}>Get model</Button></div></Field></form></section>
    {!onPhone && <section className="card"><h2>Use a file on this computer</h2><p className="help">The file stays where it is. For a whole folder of models, add it in Settings.</p>
      {window.desktop ? <Button busy={busy} onClick={async () => { const f = await window.desktop!.pickModel(); if (f) void add(f); }}>Choose a file</Button> : <form className="row filters" onSubmit={(e) => { e.preventDefault(); void add(file); }}><input aria-label="File path" placeholder="Full path to a .gguf file" value={file} onChange={(e) => setFile(e.target.value)} /><Button type="submit" busy={busy}>Add file</Button></form>}</section>}
  </>;
}

/** Whether an engine on this computer can run it as it is. */
const chats = (m: any) => (m.format === "gguf" || m.mlx) && !m.info?.embedding;
const skill = (s: any) => (s.passed >= s.of - 1 ? "Good with tools" : s.passed >= s.of / 2 ? "Makes tool mistakes" : "Poor with tools");
function ToolTag({ m }: { m: any }) {
  if (!chats(m)) return null;
  return m.score ? <span className="tag" title={m.score.failed.length ? `Failed: ${m.score.failed.join(", ")}` : "Passed every check"}>{skill(m.score)}, {m.score.passed} of {m.score.of}</span> : m.info?.tools ? <span className="tag" title="This model was made to call tools">Built for tools</span> : null;
}
/** Runs five pretend jobs, which touch nothing on the computer. */
function CheckTools({ m }: { m: any }) {
  const [busy, act] = useAction();
  return <Button busy={busy} title="Gives the model five pretend jobs to see how well it uses tools. Nothing on your computer is touched." onClick={() => act(async () => { const s = await post(`models/${m.id}/check-tools`); toast(`${m.name}: ${skill(s).toLowerCase()}, ${s.passed} of ${s.of} checks passed`); })}>{busy ? "Checking tools" : m.score ? "Check tools again" : "Check tools"}</Button>;
}

export function ModelsPage() {
  const { go, status, arg } = useApp();
  const [tab, setTab] = useState(arg === "train" ? "train" : arg === "find" ? "gguf" : arg === "best" || arg === "mlx" ? arg : "mine");
  const [q, setQ] = useState(""), later = useLater(q);
  const [sort, setSort] = useState("trendingScore");
  const mine = useData<any[]>("models?fresh", ["models"]);
  const mlx = useMlx();
  const found = useData<any[]>(!["gguf", "train", "mlx"].includes(tab) || (tab === "mlx" && !mlx.data?.installed) ? null : `hub/models?kind=${tab}&sort=${sort}&q=${encodeURIComponent(later)}`);
  const [repo, setRepo] = useState(""), [forMlx, setForMlx] = useState(""), [hub, setHub] = useState(""), [gone, setGone] = useState<any>(null);
  const [busy, act] = useAction();
  const loaded = new Set((status?.loaded || []).map((l: any) => l.id));
  useEffect(() => { if (mine.data && !mine.data.length && tab === "mine") setTab(status?.best === false ? "gguf" : "best"); }, [mine.data]);
  useEffect(() => { if (arg === "best" || arg === "mlx") setTab(arg); }, [arg]);
  return <Page title="Models" about="Keep the models on this computer in one place, and see which ones run best here, and get new ones from Hugging Face, GitHub, Ollama or a link.">
    {onPhone && status && !status.engine && <section className="card"><h2>Set up the model engine</h2><p>The computer needs this once to run most chat models. The ones under Best for this PC work without it.</p><EngineSetup /></section>}
    {!onPhone && status?.storeMissing && <Problem text={<>The folder with your models, {status.storeMissing}, can't be found. Connect its drive, or choose another folder in <a href="#/settings">Settings</a>.</>} />}
    <Downloads />{tab !== "best" && status?.best !== false && <MagnitudeDownloads />}
    <Tabs value={tab} set={setTab} items={[["mine", `On this computer${mine.data?.length ? ` (${mine.data.length})` : ""}`], ...(status?.best === false ? [] : [["best", "Best for this PC"] as [string, string]]), ["gguf", "Hugging Face"], ["github", "GitHub"], ["ollama", "Ollama"], ["link", onPhone ? "Link" : "Link or file"], ...(mlx.data?.offered && (!onPhone || mlx.data.installed) ? [["mlx", "MLX"] as [string, string]] : []), ["train", "To train"]]} />
    {tab === "mine" ? <>
      {mine.data?.length === 0 && <Empty title="No models yet"><p>{onPhone ? "Download one from the other tabs." : "Download one, or use a file you already have."}</p></Empty>}
      <ul className="rows">{mine.data?.map((m) => <li key={m.id}><div className="grow"><b>{m.name}</b>{m.projector && <span className="tag">Sees images</span>}<ToolTag m={m} />{m.info?.thinking && <span className="tag">Thinks</span>}{m.format === "safetensors" && <span className="tag">{m.adapter ? "Adapter" : m.onlyMlx ? "MLX" : "For training"}</span>}
        <small>{m.source}{m.info?.context ? `, up to ${count(m.info.context)} tokens` : ""}{loaded.has(m.id) && onPhone ? ", loaded now" : ""}</small>{onPhone && !m.owned && <small>{m.source === "Your file" || m.source === "Your folder" ? "LocAI didn't download this one, so it can only be deleted at the computer." : `Belongs to ${m.source}, so delete it there.`}</small>}<Problem text={m.problem} /></div><span>{size(m.size)}</span>
        {!onPhone && <>{m.format === "gguf" || m.mlx ? loaded.has(m.id) ? <Button disabled={busy} onClick={() => act(() => post(`models/${m.id}/unload`))}>Unload</Button> : <Button disabled={busy || !!m.problem} onClick={() => act(() => post(`models/${m.id}/load`), "Loaded")}>Load</Button> : null}{m.format !== "gguf" && !m.adapter && !m.onlyMlx && <Button onClick={() => go("train", m.id)}>Train</Button>}
        {chats(m) && !m.problem && <CheckTools m={m} />}
        {window.desktop && !m.magnitude && <Icon label="Show in folder" onClick={() => void window.desktop!.showFolder(m.format === "gguf" ? m.path.replace(/[\\/][^\\/]+$/, "") : m.path)}><FolderOpen size={16} /></Icon>}
        {m.source === "Your file" && <Button disabled={busy} onClick={() => act(async () => { await patch("settings", { modelFiles: status.settings.modelFiles.filter((f: string) => f !== m.path) }); await mine.reload(); }, "Removed from the list. The file is untouched.")}>Remove from list</Button>}</>}
        {m.owned && <Icon label={`Delete ${m.name}`} onClick={() => setGone(m)}><Trash2 size={16} /></Icon>}</li>)}</ul>
    </> : tab === "best" ? <BestModels /> : tab === "github" ? <Github open={setHub} /> : tab === "ollama" ? <OllamaLibrary /> : tab === "link" ? <LinkOrFile found={(site, r) => (site === "github" ? setHub(r) : setRepo(r))} added={() => { void mine.reload(); setTab("mine"); }} /> : tab === "mlx" && !mlx.data?.installed ? <MlxFirst data={mlx.data} reload={mlx.reload} error={mlx.error} /> : <>
      <div className="row filters"><input type="search" aria-label="Search Hugging Face" placeholder="Search Hugging Face" value={q} onChange={(e) => setQ(e.target.value)} /><select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)}><option value="trendingScore">Popular now</option><option value="downloads">Most downloaded</option><option value="likes">Most liked</option><option value="lastModified">Recently updated</option></select></div>
      {tab === "train" && <p className="muted">Training needs the original weights. Models of 1 to 8 billion parameters suit most home graphics cards.</p>}
      {tab === "mlx" && <p className="muted">These models were saved for MLX. MLX keeps a whole model in one place, so choose one that fits {mlx.data?.installed?.variant === "cuda" ? "your graphics card" : "your memory"}. Names with 4bit are among the smaller ones.</p>}
      <Problem text={found.error} />{found.loading && !found.data && <p className="wait"><span className="spin" />Searching</p>}
      {found.data?.length === 0 && <Empty title="Nothing matches"><p>Try a shorter name.</p></Empty>}
      <ul className="rows">{found.data?.map((m) => <li key={m.id}><div className="grow"><b>{m.id}</b>{m.vision && <span className="tag">Sees images</span>}{m.gated && <span className="tag">Needs permission</span>}<small>{count(m.downloads)} downloads, {count(m.likes)} likes{m.license ? `, ${m.license} license` : ""}</small></div>
        {tab === "gguf" ? <Button onClick={() => setRepo(m.id)}>See versions</Button> : tab === "mlx" ? <Button onClick={() => setForMlx(m.id)}>See size</Button> : <Button disabled={busy} onClick={() => act(() => post("hub/download", { repo: m.id, weights: true }), "Download started")}><Download size={15} />Download</Button>}</li>)}</ul>
    </>}
    {repo && <Versions repo={repo} close={() => setRepo("")} />}
    {forMlx && <MlxVersion repo={forMlx} close={() => setForMlx("")} />}
    {hub && <GithubFiles repo={hub} close={() => setHub("")} />}
    {gone && <Confirm title="Delete this model?" text={`${gone.name} will be removed from this computer, freeing ${size(gone.size)}.${loaded.has(gone.id) ? " It is loaded now, so an answer it is writing stops." : ""}`} action="Delete model" close={() => setGone(null)} run={() => call("DELETE", `models/${gone.id}`)} />}
  </Page>;
}
