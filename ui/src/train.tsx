import { Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { del, get, post, saveFile, span, useData, when } from "./api";
import { LineChart, smooth } from "./chart";
import { Bar, Button, Confirm, Dialog, Empty, Field, Icon, JobLog, Num, Page, Problem, Switch, useAction, useApp } from "./ui";

export const words: Record<string, string> = { running: "Running", stopping: "Stopping", done: "Finished", stopped: "Stopped early", failed: "Failed", cancelled: "Cancelled", interrupted: "Interrupted when LocAI closed" };

export function PythonSetup() {
  const { status, reload } = useApp();
  const jobs = useData<any[]>("jobs?kind=python", ["jobs", "python"], 2000);
  const [busy, act] = useAction();
  const j = jobs.data?.[0], going = j?.status === "running";
  if (!status || status.python) return null;
  const nv = status.hardware.gpus.some((g: any) => g.vendor === "nvidia");
  return <section className="card setup"><h2>Set up training</h2><p>Training and exporting need Python libraries. LocAI keeps them in its own folder and leaves any Python you already have alone. {nv ? "Expect a download of about 6 GB." : "LocAI found no NVIDIA card, so training will be slow and only suits very small models."}</p>
    {going ? <><p className="wait"><span className="spin" />{j.state.phase}</p><JobLog id={j.id} /></> : <><Problem text={j?.status === "failed" ? j.error : ""} /><Button kind="main" busy={busy} onClick={() => act(async () => { await post("python/setup"); await jobs.reload(); reload(); })}>{j?.status === "failed" ? "Try again" : "Set up training"}</Button></>}</section>;
}

function Run({ id }: { id: string }) {
  const { go, status } = useApp();
  const [j, setJ] = useState<any>(null), [error, setError] = useState("");
  const [selectedStep, setSelectedStep] = useState<number>();
  const [soft, setSoft] = useState(0.6), [log, setLog] = useState(false), [ask, setAsk] = useState(false);
  const [busy, act] = useAction();
  useEffect(() => {
    setSelectedStep(undefined);
    setJ(null);
    setError("");
    let live = true;
    const load = () => get(`jobs/${id}`).then((x) => live && setJ(x)).catch((e) => live && setError(e.message));
    void load();
    const es = new EventSource(`/api/jobs/${id}/events`);
    es.onopen = load;
    es.onmessage = (m) => { const e = JSON.parse(m.data);
      if (e.type === "state" && ["stopped", "failed", "interrupted"].includes(e.status)) void load();
      setJ((x: any) => !x ? x : e.type === "metric" ? { ...x, metrics: [...x.metrics, { step: e.step, ...e.data }] } : e.type === "state" ? { ...x, status: e.status, state: e.state, error: e.error } : x); };
    return () => { live = false; es.close(); };
  }, [id]);
  const pts = useMemo(() => { const f = (k: string) => (j?.metrics || []).filter((m: any) => m[k] !== undefined).map((m: any) => [m.step, m[k]] as [number, number]); return { loss: f("loss"), eval: f("eval"), lr: f("lr"), grad: f("grad") }; }, [j]);
  if (error) return <Page title="Training run"><Problem text={error} /></Page>;
  if (!j) return null;
  const s = j.state, going = ["running", "stopping"].includes(j.status), g = status?.hardware.gpus[0];
  const steps: number[] = j.checkpoints || [];
  const step = selectedStep && steps.includes(selectedStep) ? selectedStep : steps[0];
  return <Page wide title={j.name} about={`${words[j.status]}. ${j.config.modelName} learning from ${j.config.datasetName}.`} actions={<><Button onClick={() => go("train")}>All runs</Button>{going ? <Button kind="danger" disabled={j.status === "stopping"} onClick={() => setAsk(true)}>Stop training</Button> : <><Button onClick={() => go("train", `again:${id}`)}>Use these settings again</Button>{s.saved && <Button kind="main" onClick={() => go("export", id)}>Export to chat with it</Button>}</>}</>}>
    <Problem text={j.error || s.warning} />
    {s.resumedFrom && <p>Continued from step {s.resumedStep} of <Button onClick={() => go("train", s.resumedFrom)}>Original run</Button></p>}
    {!going && steps.length > 0 && <section className="card">
      <h2>Resume training</h2>
      <p>Continue at step {step} with the saved optimizer and schedule. The original run stays intact.</p>
      <div className="row">
        {steps.length > 1 && <Field label="Checkpoint"><select value={step} onChange={e => setSelectedStep(Number(e.target.value))}>
          {steps.map(n => <option value={n} key={n}>Step {n}</option>)}
        </select></Field>}
        <Button kind="main" busy={busy} onClick={() => act(async () => {
          const next = await post("train/resume/" + id, { step });
          go("train", next.id);
        })}>Resume checkpoint</Button>
      </div>
    </section>}
    {!steps.length && ["stopped", "interrupted", "failed"].includes(j.status) && !s.cancelled &&
      <p className="help">No complete checkpoint is available before the final step. For future runs use Stop and save or set a checkpoint interval.</p>}
    <section className="card"><div className="row between"><b>{going ? s.phase : words[j.status]}</b><span>{s.steps ? `Step ${s.step} of ${s.steps}` : ""}</span></div>{s.steps > 0 && <Bar value={s.step} total={s.steps} />}
      <dl className="facts">{([["Latest loss", pts.loss.at(-1)?.[1].toFixed(4)], ["Test loss", pts.eval.at(-1)?.[1].toFixed(4)], ["Time so far", s.elapsed !== undefined && span(s.elapsed)], ["Time left", going && s.left != null && span(s.left)], ["Passes over the data", s.epoch?.toFixed(2)], ["Examples", s.examples && `${s.examples}${s.held ? `, ${s.held} for testing` : ""}`], ["Skipped", (s.skipped || 0) + (s.dropped || 0) || null], ["Context length", j.config.contextLength && `${j.config.contextLength.toLocaleString()} tokens`], ["Longest example", s.longest && `${s.longest} tokens`], ["Running on", s.device], ["Graphics memory", going && g?.used && `${(g.used / 1e9).toFixed(1)} of ${(g.total / 1e9).toFixed(1)} GB`]] as [string, any][]).filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>
    <div className="row filters"><label className="row">Smoothing <input type="range" min={0} max={0.95} step={0.05} value={soft} onChange={(e) => setSoft(Number(e.target.value))} /></label><label className="check"><input type="checkbox" checked={log} onChange={(e) => setLog(e.target.checked)} />Logarithmic loss scale</label></div>
    <div className="charts"><LineChart title="Loss" log={log} series={[{ name: "Training", color: "var(--s1)", points: smooth(pts.loss, soft) }, { name: "Test", color: "var(--s2)", points: pts.eval, dots: pts.eval.length < 30 }]} /><LineChart title="Learning rate" series={[{ name: "Learning rate", color: "var(--s1)", points: pts.lr }]} /><LineChart title="Gradient size" series={[{ name: "Gradient size", color: "var(--s1)", points: smooth(pts.grad, soft) }]} /></div>
    <JobLog id={id} />
    {ask && <Dialog title="Stop training?" close={() => setAsk(false)} foot={<><Button onClick={() => setAsk(false)}>Keep training</Button><Button kind="danger" busy={busy} onClick={() => act(async () => { await post(`jobs/${id}/stop`, { keep: false }); setAsk(false); })}>Stop and discard</Button><Button kind="main" busy={busy} disabled={s.phase !== "Training"} onClick={() => act(async () => { await post(`jobs/${id}/stop`, { keep: true }); setAsk(false); })}>Stop and save</Button></>}><p>Stop and save writes a checkpoint at the next training step. Discard removes this run and its checkpoints.</p></Dialog>}
  </Page>;
}

export function TrainPage() {
  const { arg, go, status } = useApp();
  const models = useData<any[]>("models", ["models"]), sets = useData<any[]>("datasets", ["datasets"]), runs = useData<any[]>("jobs?kind=train", ["jobs"]);
  const [c, setC] = useState<any>(null), [gone, setGone] = useState<any>(null);
  const [busy, act] = useAction();
  const special = !arg || arg.startsWith("data:") || arg.startsWith("again:") || models.data?.some((m) => m.id === arg);
  useEffect(() => { void get("train/defaults").then(async (d) => {
    const nv = status?.hardware.gpus.some((g: any) => g.vendor === "nvidia");
    const base = { ...d, method: nv ? "qlora" : "lora", ...JSON.parse(sessionStorage.getItem("train") || "{}") };
    if (arg.startsWith("data:")) base.dataset = arg.slice(5);
    else if (arg.startsWith("again:")) { const { modelName, datasetName, ...old } = (await get(`jobs/${arg.slice(6)}`)).config; Object.assign(base, old); }
    else if (arg && /^[0-9a-f]{16}$/.test(arg)) base.model = arg;
    setC(base);
  }); }, [arg, !!status]);
  useEffect(() => { if (c) sessionStorage.setItem("train", JSON.stringify(c)); }, [c]);
  if (arg && runs.data?.some((r) => r.id === arg)) return <Run key={arg} id={arg} />;
  if (!c || !special && !runs.data) return null;
  const set = (k: string) => (v: any) => setC({ ...c, [k]: v });
  const num = (k: string, label: string, p: any = {}, help?: string) => <Field label={label} help={help}><Num value={c[k]} set={set(k)} {...p} /></Field>;
  const trainable = models.data?.filter((m) => m.format === "safetensors" && !m.adapter && !m.onlyMlx) || [];
  const modelLimit = trainable.find((m) => m.id === c.model)?.info?.context;
  const validContext = Number.isInteger(c.contextLength) && c.contextLength >= 64 && c.contextLength <= 131072;
  const lora = c.method !== "full";
  const d = sets.data?.find((x) => x.id === c.dataset);
  const rows = d ? Math.max(1, Math.round(((c.rowEnd || d.info.rows) - c.rowStart) * (1 - c.evalPercent / 100))) : 0;
  const steps = c.maxSteps || Math.ceil(Math.ceil(rows / c.batchSize) / c.gradAccum) * c.epochs;
  return <Page wide title="Train" about="Teach a model from your examples, then export it to chat with." actions={<><label className="btn">Load settings<input type="file" hidden accept=".yaml,.yml" onChange={(e) => { const f = e.target.files?.[0]; if (f) void act(async () => setC(await post("train/yaml", { text: await f.text() })), "Settings loaded"); e.target.value = ""; }} /></label><Button onClick={() => act(async () => saveFile("training.yaml", (await post("train/yaml", { config: c })).text))}>Save settings</Button><Button onClick={() => { sessionStorage.removeItem("train"); void get("train/defaults").then((x) => setC({ ...x, model: c.model, dataset: c.dataset, method: c.method })); }}>Reset</Button></>}>
    <PythonSetup />
    <div className="split"><div>
      <section className="card"><h2>Model</h2><Field label="Model to train"><select value={c.model} onChange={(e) => set("model")(e.target.value)}><option value="">Choose a model</option>{trainable.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>{!trainable.length && <p className="help">You have no trainable models yet. <button className="link" onClick={() => go("models", "train")}>Find one</button></p>}
        <fieldset className="choices"><legend>Method</legend>{[["qlora", "QLoRA", "Least memory. Needs an NVIDIA card."], ["lora", "LoRA", "A little more precise, about four times the memory."], ["full", "Full", "Changes every weight. Needs the most memory and data."]].map(([k, l, h]) => <label key={k}><input type="radio" name="method" checked={c.method === k} onChange={() => set("method")(k)} /><span><b>{l}</b><small>{h}</small></span></label>)}</fieldset></section>
      <section className="card"><h2>Data</h2><Field label="Dataset"><select value={c.dataset} onChange={(e) => set("dataset")(e.target.value)}><option value="">Choose a dataset</option>{sets.data?.map((x) => <option key={x.id} value={x.id} disabled={!x.info.mapping}>{x.name}{x.info.mapping ? "" : " (choose its columns first)"}</option>)}</select></Field>
        <div className="grid3">{num("evalPercent", "Test share (%)", { min: 0, max: 50 }, "Held back to check for memorizing.")}{num("rowStart", "Skip first rows", { min: 0 })}{num("rowEnd", "Stop at row", { min: 0 }, "0 uses every row.")}</div>
        <Switch label="Learn only from the answers" help="The questions are read but not imitated." on={c.answersOnly} set={set("answersOnly")} /></section>
      <section className="card"><h2>Schedule</h2><div className="grid3">{num("epochs", "Passes over the data", { min: 0.01, step: "any" })}{num("maxSteps", "Step limit", { min: 0 }, "0 follows the passes.")}{num("learningRate", "Learning rate", { step: "any", min: 0 })}{num("batchSize", "Batch size", { min: 1 }, "Lower this if memory runs out.")}{num("gradAccum", "Batches per step", { min: 1 })}{num("contextLength", "Context length (tokens)", { min: 64, max: 131072 })}</div>
        <div className="seg wrap" role="group" aria-label="Training context presets">
          {[2, 4, 8, 16, 32, 64].map((k) => <button type="button" key={k} title={`${(k * 1024).toLocaleString()} tokens`} aria-pressed={c.contextLength === k * 1024} onClick={() => set("contextLength")(k * 1024)}>{k}K</button>)}
        </div>
        <p className="help">Choose a preset or enter an exact token count. Longer examples are cut to fit. Longer sequences use more memory.</p>
        {!validContext ? <Problem text="Enter a whole number from 64 to 131,072 tokens." /> : modelLimit > 0 && c.contextLength > modelLimit && <p className="fair" role="status">This model reports a limit of {modelLimit.toLocaleString()} tokens. Training with longer examples may fail.</p>}
      </section>
      {lora && <section className="card"><h2>LoRA</h2><div className="grid3">{num("rank", "Rank", { min: 1 }, "Higher learns more and uses more memory.")}{num("alpha", "Alpha", { min: 1 })}{num("dropout", "Dropout", { step: 0.01, min: 0, max: 0.9 })}</div><Switch label="Rank-stabilized scaling" help="Helps at rank 64 and above." on={c.rslora} set={set("rslora")} /><Switch label="DoRA" help="Often more accurate, slower to train." on={c.dora} set={set("dora")} /><Field label="Layers to train" help={'"all", or names separated by commas, such as q_proj, v_proj.'}><input value={c.targets} onChange={(e) => set("targets")(e.target.value)} /></Field></section>}
      <details className="card"><summary><h2>More settings</h2></summary><div className="grid3"><Field label="Learning rate schedule"><select value={c.scheduler} onChange={(e) => set("scheduler")(e.target.value)}><option value="linear">Falls steadily</option><option value="cosine">Falls along a curve</option><option value="constant">Stays the same</option><option value="constant_with_warmup">Warms up, then stays</option></select></Field><Field label="Optimizer"><select value={c.optimizer} onChange={(e) => set("optimizer")(e.target.value)}><option value="auto">Best available</option><option value="adamw_8bit">AdamW, 8-bit</option><option value="adamw_torch">AdamW</option><option value="sgd">SGD</option></select></Field>{num("warmupSteps", "Warmup steps", { min: 0 })}{num("weightDecay", "Weight decay", { step: 0.01, min: 0 })}{num("seed", "Seed", { min: 0 })}{num("evalSteps", "Test every (steps)", { min: 0 }, "0 tests after each pass.")}{num("saveSteps", "Checkpoint every (steps)", { min: 0 }, "0 saves only on Stop and save. Keep up to two checkpoints.")}{num("logSteps", "Report every (steps)", { min: 1 })}</div><Switch label="Trade speed for memory" help="Recalculates some values instead of storing them." on={c.gradientCheckpointing} set={set("gradientCheckpointing")} /></details>
    </div><div className="stick">
      <section className="card"><h2>Ready to start</h2><Field label="Run name" help="Leave empty to name it after the model and data."><input value={c.name} onChange={(e) => set("name")(e.target.value)} /></Field>{rows > 0 && <p>{rows} examples, about {Math.max(1, Math.round(steps))} steps.</p>}<Button kind="main" className="full" busy={busy} disabled={!status?.python || !c.model || !c.dataset || !validContext} onClick={() => act(async () => { const j = await post("train", c); await runs.reload(); go("train", j.id); })}>Start training</Button>{!status?.python && <p className="help">Set up training first.</p>}<p className="help">Loaded chat models are unloaded to free memory.</p></section>
      <section className="card"><h2>Runs</h2>{runs.data?.length ? <ul className="rows tight">{runs.data.map((r) => <li key={r.id}><div className="grow"><a href={`#/train/${r.id}`}>{r.name}</a><small>{words[r.status]}, {when(r.created)}</small></div>{!["running", "stopping"].includes(r.status) && <Icon label={`Delete ${r.name}`} onClick={() => setGone(r)}><Trash2 size={14} /></Icon>}</li>)}</ul> : <Empty title="No runs yet" />}</section>
    </div></div>
    {gone && <Confirm title="Delete this run?" text={`"${gone.name}" and its saved weights will be removed. Exports are kept.`} action="Delete run" close={() => setGone(null)} run={() => del(`jobs/${gone.id}`)} />}
  </Page>;
}
