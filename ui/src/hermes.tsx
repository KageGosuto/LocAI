import { Trash2 } from "lucide-react";
import { useState } from "react";
import { count, del, post, size, useData } from "./api";
import { Markdown } from "./markdown";
import { Button, Confirm, Dialog, Empty, Icon, Problem, useAction } from "./ui";

export const useHermes = () => useData<any>("hermes", ["hermes", "jobs"], 1500);
const page = <a href="https://github.com/NousResearch/hermes-agent" target="_blank" rel="noreferrer">Hermes Agent</a>;

/** Hermes comes by itself. This shows how far it is, and lets a person try again. */
export function HermesSetup({ data, reload }: { data: any; reload: () => Promise<void> }) {
  const [busy, act] = useAction(), j = data.job;
  if (j?.status === "running") return <p className="wait" role="status"><span className="spin" />{j.state.phase}{j.state.phase === "Downloading" && j.state.received ? `, ${size(j.state.received)} so far` : ""}</p>;
  if (data.soon) return <p className="wait" role="status"><span className="spin" />Starting the download</p>;
  return <><Problem text={j?.error} /><Button kind={data.installed ? "" : "main"} busy={busy} onClick={() => act(async () => { await post("hermes/install"); await reload(); })}>{data.installed ? "Reinstall" : j?.error ? "Try again" : "Install Hermes"}</Button></>;
}
export function HermesCard() {
  const { data, reload } = useHermes();
  if (!data) return null;
  return <section className="card"><h2>Hermes</h2><p>{data.installed ? `Version ${data.installed.tag} is installed. ` : ""}{page} by Nous Research is a second way for agents to work, free and open source. It writes skills from what it learned and improves them. You choose it for each agent, under Setup. It is about 200 MB to download.</p><HermesSetup data={data} reload={reload} /></section>;
}

/** What runs an agent: LocAI itself or Hermes. */
export function EnginePick({ value, model, set }: { value: string; model: string; set: (engine: string) => void }) {
  const { data, reload } = useHermes(), models = useData<any[]>("models", ["models"]), room = models.data?.find((m) => `local:${m.id}` === model)?.info?.context;
  const hermes = value === "hermes";
  return <section className="card"><h2>What runs it</h2>
    <fieldset className="choices"><legend className="hide">What runs it</legend>
      <label><input type="radio" name="engine" checked={!hermes} onChange={() => set("locai")} /><span><b>LocAI</b><small>Works with every model, and starts at once.</small></span></label>
      <label><input type="radio" name="engine" checked={hermes} onChange={() => set("hermes")} /><span><b>Hermes</b><small>Writes skills from longer work, so it gets better at jobs it does again. Needs a model that can keep 64,000 tokens in mind, and more memory. Each answer starts a few seconds later.</small></span></label></fieldset>
    {hermes && room > 0 && room < 64000 && <Problem text={`The model you chose has room for ${count(room)} tokens. Choose another one for Hermes.`} />}
    {hermes && <p className="help">{page} is made by Nous Research. It works with LocAI's tools and keeps to the limits below.</p>}
    {hermes && data && !data.installed && <HermesSetup data={data} reload={reload} />}</section>;
}

/** The skills that an agent wrote by itself. */
export function AgentSkills({ a }: { a: any }) {
  const [open, setOpen] = useState<any>(null), [gone, setGone] = useState<any>(null);
  const [busy, act] = useAction();
  return <section className="card"><h2>Skills {a.name} wrote</h2><p className="help">After longer work Hermes writes down how to do it, and improves that the next time. Only {a.name} uses these, until you share one.</p>
    {a.skills.length ? <ul className="rows tight">{a.skills.map((s: any) => <li key={s.id}><div className="grow"><b>{s.title}</b><small>{s.about}</small><small>Changed {new Date(s.changed).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}{s.files.length ? `, with ${s.files.length} more ${s.files.length === 1 ? "file" : "files"}` : ""}</small></div>
      <Button onClick={() => setOpen(s)}>Read</Button><Icon label={`Delete ${s.title}`} onClick={() => setGone(s)}><Trash2 size={15} /></Icon></li>)}</ul>
      : <Empty title="No skills yet"><p>{a.config.engine === "hermes" ? `Give ${a.name} a job that takes ten steps or more. Hermes then looks back at it and keeps what is worth knowing.` : "Choose Hermes under Setup to have this agent write skills."}</p></Empty>}
    {open && <Dialog title={open.title} close={() => setOpen(null)} foot={<><Button onClick={() => setOpen(null)}>Close</Button><Button kind="main" busy={busy} onClick={() => act(async () => { await post(`agents/${a.id}/skills/share`, { id: open.id }); setOpen(null); }, "Copied to your skills")}>Use in all chats</Button></>}>
      <Markdown text={open.text} />{open.files.length > 0 && <p className="help">It also has these files: {open.files.join(", ")}.</p>}<p className="help">An AI model wrote this. Read it before you share it, because every chat and agent can follow it then.</p></Dialog>}
    {gone && <Confirm title="Delete this skill?" text={`${a.name} forgets how "${gone.title}" goes. A copy that you shared stays.`} action="Delete skill" close={() => setGone(null)} run={() => del(`agents/${a.id}/skills?id=${encodeURIComponent(gone.id)}`)} />}</section>;
}
