import { FolderOpen, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { del, post, size, useData, when } from "./api";
import { PythonSetup, words } from "./train";
import { Button, Empty, Field, Icon, JobLog, Page, Problem, useAction, useApp } from "./ui";

const about: Record<string, string> = { Q4_K_M: "A good balance for most uses", Q5_K_M: "Slightly better, slightly larger", Q6_K: "Close to the original", Q8_0: "Nearly identical to the original", Q3_K_M: "Small, with some loss", Q2_K: "Smallest, with clear loss", F16: "Full 16-bit", BF16: "Full 16-bit, as trained" };
export function ExportPage() {
  const { arg, go, status } = useApp();
  const runs = useData<any[]>("jobs?kind=train", ["jobs"]), models = useData<any[]>("models", ["models"]), jobs = useData<any[]>("jobs?kind=export", ["jobs"], 1500), sizes = useData<string[]>("export/sizes");
  const [src, setSrc] = useState(arg ? `run:${arg}` : ""), [format, setFormat] = useState("gguf"), [q, setQ] = useState(["Q4_K_M"]), [name, setName] = useState(""), [folder, setFolder] = useState("");
  const [busy, act] = useAction();
  const saved = runs.data?.filter((r) => r.state.saved) || [], full = models.data?.filter((m) => m.format === "safetensors" && !m.adapter && !m.onlyMlx) || [];
  const run = saved.find((r) => src === `run:${r.id}`);
  useEffect(() => { const n = run?.name || full.find((m) => src === `model:${m.id}`)?.name.split("/").at(-1); if (n) setName(n.replace(/[^\w.-]+/g, "-")); }, [src, runs.data, models.data]);
  return <Page title="Export" about="Turn a trained model into files you can chat with here, or use in Ollama, LM Studio and vLLM.">
    <PythonSetup />
    <section className="card"><Field label="What to export"><select value={src} onChange={(e) => setSrc(e.target.value)}><option value="">Choose a training run or model</option>{saved.length > 0 && <optgroup label="Training runs">{saved.map((r) => <option key={r.id} value={`run:${r.id}`}>{r.name}</option>)}</optgroup>}{full.length > 0 && <optgroup label="Original weights">{full.map((m) => <option key={m.id} value={`model:${m.id}`}>{m.name}</option>)}</optgroup>}</select></Field>
      <fieldset className="choices"><legend>Format</legend>{[["gguf", "GGUF", "For chatting in LocAI, Ollama and LM Studio."], ["merged", "Safetensors", "The whole model in 16-bit, for vLLM and more training."], ["adapter", "LoRA adapter", "Only what changed. Small, but needs the original model."]].map(([k, l, h]) => <label key={k}><input type="radio" name="format" checked={format === k} disabled={k === "adapter" && (!run || run.config.method === "full")} onChange={() => setFormat(k)} /><span><b>{l}</b><small>{h}</small></span></label>)}</fieldset>
      {format === "gguf" && <fieldset><legend>Sizes</legend><div className="grid2">{sizes.data?.map((s) => <label className="check" key={s}><input type="checkbox" checked={q.includes(s)} onChange={(e) => setQ(e.target.checked ? [...q, s] : q.filter((x) => x !== s))} /><span><b>{s}</b> <small>{about[s]}</small></span></label>)}</div></fieldset>}
      <div className="grid2"><Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Save to" help={folder ? undefined : "With LocAI's models, so it shows up in chat."}>{window.desktop ? <span className="row"><Button onClick={async () => setFolder((await window.desktop!.pickFolder()) || "")}>{folder || "Choose another folder"}</Button></span> : <input placeholder="LocAI's models" value={folder} onChange={(e) => setFolder(e.target.value)} />}</Field></div>
      <Button kind="main" busy={busy} disabled={!status?.python || !src || !name.trim() || (format === "gguf" && !q.length)} onClick={() => act(async () => { const [kind, id] = src.split(":"); await post("export", { kind, source: id, format, quants: q, name, folder: folder || undefined }); await jobs.reload(); }, "Export started")}>Export</Button></section>
    <h2>Exports</h2>{jobs.data?.length === 0 && <Empty title="Nothing exported yet" />}
    <ul className="rows">{jobs.data?.map((j) => <li key={j.id}><div className="grow"><b>{j.name}</b><small>{j.status === "running" ? j.state.phase : `${words[j.status]}, ${when(j.created)}${j.state.size ? `, ${size(j.state.size)}` : ""}`}</small><Problem text={j.error} />{(j.status === "running" || j.status === "failed") && <JobLog id={j.id} />}</div>
      {j.status === "running" ? <><span className="spin" /><Button onClick={() => act(() => post(`jobs/${j.id}/stop`))}>Cancel</Button></> : <>{j.status === "done" && j.config.format === "gguf" && !j.config.folder && <Button onClick={() => go("chat")}>Chat</Button>}{window.desktop && j.status === "done" && <Icon label="Show in folder" onClick={() => void window.desktop!.showFolder(j.state.folder)}><FolderOpen size={16} /></Icon>}<Icon label="Remove from this list" onClick={() => act(() => del(`jobs/${j.id}`))}><Trash2 size={16} /></Icon></>}</li>)}</ul>
  </Page>;
}
