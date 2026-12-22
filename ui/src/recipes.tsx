import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { del, post, useData } from "./api";
import { Bar, Button, Confirm, Empty, Field, Icon, JobLog, ModelPicker, Num, Page, Problem, useAction, useApp } from "./ui";

const kinds: Record<string, [string, string]> = {
  write: ["Write text", "The model writes one new column."], fields: ["Write several fields", "The model fills several columns at once."], pick: ["Pick at random", "Adds variety, such as a tone or a difficulty."],
  join: ["Combine columns", "Builds a column from others, without a model."], check: ["Check quality", "The model scores each row, and weak rows are dropped."],
};
const uid = () => Math.random().toString(36).slice(2);
const start = (docs: boolean): any => ({
  source: { kind: docs ? "documents" : "none", count: 50 }, model: localStorage.getItem("model") || "", temperature: 0.8, parallel: 1, keep: ["question", "answer"],
  steps: docs ? [
    { id: uid(), name: "pair", kind: "fields", fields: ["question", "answer"], prompt: "Read this passage:\n\n{{text}}\n\nWrite one question that a reader could answer from the passage alone, and its full answer." },
    { id: uid(), name: "quality", kind: "check", minimum: 4, prompt: "Passage:\n{{text}}\n\nQuestion: {{question}}\nAnswer: {{answer}}\n\nScore how well the passage supports the answer." },
  ] : [
    { id: uid(), name: "topic", kind: "pick", options: ["cooking", "travel", "science"] },
    { id: uid(), name: "question", kind: "write", prompt: "Write one question a curious person might ask about {{topic}}. Reply with the question only." },
    { id: uid(), name: "answer", kind: "write", prompt: "{{question}}" },
  ],
});

function StepCard({ s, set, remove, move, cols, first, last }: any) {
  return <li className="step"><div className="row"><select aria-label="Step type" value={s.kind} onChange={(e) => set({ ...s, kind: e.target.value })}>{Object.entries(kinds).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select><span className="grow muted">{kinds[s.kind][1]}</span><Icon label="Move up" disabled={first} onClick={() => move(-1)}><ArrowUp size={15} /></Icon><Icon label="Move down" disabled={last} onClick={() => move(1)}><ArrowDown size={15} /></Icon><Icon label="Remove step" onClick={remove}><Trash2 size={15} /></Icon></div>
    <div className="grid2"><Field label={s.kind === "fields" ? "Step name" : "New column"}><input value={s.name} onChange={(e) => set({ ...s, name: e.target.value })} /></Field>
      {s.kind === "fields" && <Field label="Columns to write" help="Separate them with commas."><input value={(s.fields || []).join(", ")} onChange={(e) => set({ ...s, fields: e.target.value.split(",").map((x) => x.trimStart()) })} onBlur={() => set({ ...s, fields: (s.fields || []).map((x: string) => x.trim()).filter(Boolean) })} /></Field>}
      {s.kind === "check" && <Field label="Lowest score to keep"><Num value={s.minimum ?? 4} min={1} max={5} set={(minimum) => set({ ...s, minimum })} /></Field>}</div>
    {s.kind === "pick" ? <Field label="Choices" help="One on each line."><textarea rows={3} value={(s.options || []).join("\n")} onChange={(e) => set({ ...s, options: e.target.value.split("\n") })} /></Field>
      : <><Field label={s.kind === "join" ? "Text" : "Request to the model"}><textarea rows={4} value={s.prompt || ""} onChange={(e) => set({ ...s, prompt: e.target.value })} /></Field><div className="row wrap"><span className="muted">Insert a column:</span>{cols.map((c: string) => <button type="button" className="tag" key={c} onClick={() => set({ ...s, prompt: `${s.prompt || ""}{{${c}}}` })}>{c}</button>)}</div></>}
  </li>;
}

function Editor({ start: init }: { start: any }) {
  const { go } = useApp();
  const [id, setId] = useState(init.id), [name, setName] = useState(init.name), [r, setR] = useState<any>(init.spec);
  const cols = useData<any[]>("collections", ["documents"]), sets = useData<any[]>("datasets", ["datasets"]);
  const [out, setOut] = useState<any[] | null>(null);
  const [busy, act] = useAction();
  const jobs = useData<any[]>("jobs?kind=recipe", ["jobs"], 1500);
  const job = jobs.data?.find((j) => j.config.recipe === id);
  const base = r.source.kind === "documents" ? ["text", "document"] : r.source.kind === "none" ? ["number"] : sets.data?.find((d) => d.id === r.source.id)?.info.columns || [];
  const before = (i: number) => [...base, ...r.steps.slice(0, i).flatMap((s: any) => (s.kind === "fields" ? (s.fields || []).filter(Boolean) : [s.name])).filter(Boolean)];
  const steps = (f: (a: any[]) => any[]) => setR({ ...r, steps: f([...r.steps]) });
  const save = async () => { const x = await post("recipes", { id, name, spec: r }); setId(x.id); return x.id; };
  const running = job && job.status === "running";
  return <Page wide title={name || "New recipe"} about="Each row passes through the steps from top to bottom." actions={<><Button onClick={() => go("recipes")}>All recipes</Button><Button busy={busy} onClick={() => act(save, "Recipe saved")}>Save</Button><Button busy={busy} onClick={() => act(async () => { setOut(null); setOut(await post("recipes/preview", r)); })}>Try two rows</Button><Button kind="main" disabled={busy || running} onClick={() => act(async () => { await post(`recipes/${await save()}/run`); await jobs.reload(); }, "Recipe started")}>Run recipe</Button></>}>
    {job && <section className="card"><div className="row between"><b>{running ? `${job.state.done} of ${job.state.total} rows` : job.status === "done" || job.state.saved ? `Saved ${job.state.saved} rows` : "The last run didn't finish"}</b>{running ? <Button onClick={() => act(() => post(`jobs/${job.id}/stop`), "Stopping. Finished rows are kept.")}>Stop and keep rows</Button> : job.state.dataset && <Button onClick={() => go("datasets", job.state.dataset)}>Open dataset</Button>}</div>{running && <Bar value={job.state.done} total={job.state.total} />}<small>{job.state.rejected || 0} dropped for quality, {job.state.failed || 0} failed</small><Problem text={job.error} />{job.state.failed > 0 && <JobLog id={job.id} />}</section>}
    <div className="split"><div>
      <section className="card"><div className="grid2"><Field label="Recipe name"><input value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Start from"><select value={r.source.kind} onChange={(e) => setR({ ...r, source: { ...r.source, kind: e.target.value, id: undefined } })}><option value="none">Nothing, just count rows</option><option value="documents">A document collection</option><option value="dataset">A dataset</option></select></Field>
        {r.source.kind !== "none" && <Field label={r.source.kind === "documents" ? "Collection" : "Dataset"}><select value={r.source.id || ""} onChange={(e) => setR({ ...r, source: { ...r.source, id: e.target.value } })}><option value="">Choose one</option>{(r.source.kind === "documents" ? cols.data : sets.data)?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
        <Field label="Rows"><Num value={r.source.count} min={1} set={(count) => setR({ ...r, source: { ...r.source, count } })} /></Field></div></section>
      <ol className="steps">{r.steps.map((s: any, i: number) => <StepCard key={s.id} s={s} first={!i} last={i === r.steps.length - 1} cols={before(i)} set={(x: any) => steps((a) => { a[i] = x; return a; })} remove={() => steps((a) => a.filter((_, j) => j !== i))} move={(d: number) => steps((a) => { [a[i], a[i + d]] = [a[i + d], a[i]]; return a; })} />)}</ol>
      <Button onClick={() => steps((a) => [...a, { id: uid(), name: "", kind: "write", prompt: "" }])}><Plus size={15} />Add a step</Button>
    </div><div>
      <section className="card"><h2>Model</h2><ModelPicker value={r.model} set={(model) => setR({ ...r, model })} /><div className="grid2"><Field label="Temperature"><Num value={r.temperature} step={0.1} min={0} max={2} set={(temperature) => setR({ ...r, temperature })} /></Field><Field label="Rows at once"><Num value={r.parallel} min={1} max={8} set={(parallel) => setR({ ...r, parallel })} /></Field></div></section>
      <section className="card"><h2>Columns to keep</h2><p className="help">With none ticked, every column is kept.</p>{before(r.steps.length).map((c) => <label className="check" key={c}><input type="checkbox" checked={r.keep.includes(c)} onChange={(e) => setR({ ...r, keep: e.target.checked ? [...r.keep, c] : r.keep.filter((k: string) => k !== c) })} />{c}</label>)}</section>
      {out && <section className="card"><h2>Trial rows</h2>{out.map((o, i) => o.rejected ? <p key={i} className="muted">Row {i + 1} was dropped by a quality check.</p> : <dl key={i}>{Object.entries(o.row).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>)}</dl>)}</section>}
    </div></div>
  </Page>;
}

export function RecipesPage() {
  const { arg, go } = useApp();
  const { data } = useData<any[]>("recipes", ["recipes"]);
  const [gone, setGone] = useState<any>(null);
  if (arg === "docs" || arg === "blank") return <Editor key={arg} start={{ name: arg === "docs" ? "Questions from documents" : "New recipe", spec: start(arg === "docs") }} />;
  const found = data?.find((r) => r.id === arg);
  if (arg && found) return <Editor key={arg} start={found} />;
  return <Page title="Recipes" about="Have a model write training examples for you, step by step." actions={<><Button onClick={() => go("recipes", "blank")}>Start from scratch</Button><Button kind="main" onClick={() => go("recipes", "docs")}>Questions from documents</Button></>}>
    {data?.length === 0 && <Empty title="No recipes yet"><p>A good first one turns your documents into questions and answers.</p></Empty>}
    <ul className="rows">{data?.map((r) => <li key={r.id}><div className="grow"><a href={`#/recipes/${r.id}`}><b>{r.name}</b></a><small>{r.spec.steps.length} steps, {r.spec.source.count} rows</small></div><Button onClick={() => go("recipes", r.id)}>Open</Button><Icon label={`Delete ${r.name}`} onClick={() => setGone(r)}><Trash2 size={16} /></Icon></li>)}</ul>
    {gone && <Confirm title="Delete this recipe?" text={`"${gone.name}" will be removed. Datasets it made are kept.`} action="Delete recipe" close={() => setGone(null)} run={() => del(`recipes/${gone.id}`)} />}
  </Page>;
}
