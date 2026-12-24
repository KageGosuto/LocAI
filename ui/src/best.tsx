import { Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { count, del, onPhone, post, size, useData } from "./api";
import { Light } from "./check";
import { Bar, Button, Confirm, Empty, Icon, Problem, useAction, useApp } from "./ui";

const page = <a href="https://github.com/magnitudedev/magnitude" target="_blank" rel="noreferrer">Magnitude</a>;

/** How far the install of Magnitude is. */
export function MagnitudeSetup({ data, reload, again }: { data: any; reload: () => Promise<void>; again?: boolean }) {
  const [busy, act] = useAction(), j = data.job;
  if (j?.status === "running") return <div><p className="wait" role="status"><span className="spin" />{j.state.phase}{j.state.total ? `, ${size(j.state.received || 1)} of ${size(j.state.total)}` : ""}</p>{j.state.total > 0 && <Bar value={j.state.received} total={j.state.total} />}</div>;
  if (data.soon) return <p className="wait" role="status"><span className="spin" />Starting the download</p>;
  return <><Problem text={j?.error} /><Button kind={again ? "" : "main"} busy={busy} onClick={() => act(async () => { await post("magnitude/install"); await reload(); })}>{again ? "Update or reinstall" : j?.error ? "Try again" : "Set up Magnitude"}</Button></>;
}
// The whole list comes each time, so a phone on mobile data asks less often. News from Magnitude reaches it at once.
export const useMagnitude = () => useData<any>("magnitude", onPhone ? ["magnitude", "models"] : ["magnitude", "jobs", "models"], onPhone ? 8000 : 1500);
/** Installs llama.cpp, or shows how far that is. */
export function EngineSetup() {
  const { status } = useApp(), jobs = useData<any[]>("jobs?kind=engine", ["jobs", "engine"], onPhone ? 3000 : 700);
  // The Create page's programs are installed by the same kind of job.
  const [busy, act] = useAction(), e = status.engine, j = jobs.data?.find((x) => !x.config?.program);
  if (j?.status === "running") return <><p className="wait"><span className="spin" />{j.state.phase}{j.state.total ? `, ${size(j.state.received || 1)} of ${size(j.state.total)}` : ""}</p>{j.state.total && <Bar value={j.state.received} total={j.state.total} />}</>;
  return <><Problem text={j?.status === "failed" ? j.error : ""} /><Button kind={e ? "" : "main"} busy={busy} onClick={() => act(async () => { await post("engine/install"); await jobs.reload(); })}>{e ? "Update or reinstall" : "Install engine"}</Button></>;
}

/** The strongest models that this computer can run, best first. most keeps the list short during the first setup. */
export function BestModels({ most = Infinity }: { most?: number }) {
  const { data, error, reload } = useMagnitude(), { go } = useApp();
  const [busy, act] = useAction(), [gone, setGone] = useState<any>(null);
  const here = !!data?.installed && data.job?.status !== "running";
  useEffect(() => { if (here) void post("magnitude/look").catch(() => {}); }, [here]);
  if (!data) return <Problem text={error} />;
  if (!data.offered) return <Empty title="Not for this kind of computer"><p>Magnitude has no version for it. The other tabs have models that work.</p></Empty>;
  if (!here) return <section className="card"><h2>{data.soon || data.job?.status === "running" ? "Setting up Magnitude" : "Find the best models for this PC"}</h2><p>LocAI uses {page}, a free and open source engine, for this. It measures your memory, graphics card and disk, then lists the strongest open models that run well here. It can also spread a large model over all three. Everything stays on this computer. LocAI downloads it once, about 360 MB, and that goes on when you leave this page.</p><MagnitudeSetup data={data} reload={reload} /></section>;
  const shown = data.models.filter((m: any, i: number) => i < most || m.state), first = !data.models.some((m: any) => m.state), top = shown.find((m: any) => m.suits.level === "good") || shown.find((m: any) => m.suits.level === "fair");
  const wait = data.preparing || (data.starting && "Starting Magnitude") || (!data.known && !data.models.length && !data.problem && "Getting the list of models");
  return <>
    {wait && <p className="wait" role="status"><span className="spin" />{wait}. The first time this takes a few minutes.</p>}
    {data.problem && <div className="row wrap"><Problem text={data.problem} /><Button onClick={() => act(async () => { await post("magnitude/look"); await reload(); })}>Try again</Button></div>}
    {!wait && !data.problem && !data.models.length && <Empty title="No model fits"><p>Magnitude found nothing on its list that this computer can run. The other tabs have smaller models.</p></Empty>}
    {!wait && data.models.length > 0 && !top && <p>This computer is too slow for the models on this list, by Magnitude's own estimate. A small model from the Ollama or Hugging Face tab suits it better.</p>}
    <ul className="rows models">{shown.map((m: any) => <li key={m.id}><Light s={m.suits} /><div className="grow"><b>{m.name}</b>{m.variant && <span className="tag">{m.variant}</span>}{m === top && <span className="tag">Best for this PC</span>}{m.sees && <span className="tag">Sees images</span>}{m.tools && <span className="tag">Built for tools</span>}
      <small className="terms tip" tabIndex={0}>{m.terms.title}<span className="tag">{m.terms.name}</span><span role="tooltip">{m.terms.means} This is a short summary. The full terms are on the model's page.</span></small>
      {m.about && <small>{m.about}</small>}
      <small>{[m.speed > 0 && `${m.speed < 1 ? "Less than 1 token" : `About ${m.speed < 10 ? m.speed.toFixed(1) : Math.round(m.speed)} tokens`} a second`, m.context > 0 && `up to ${count(m.context)} tokens`, m.smart !== null && `scores ${m.smart}% of the strongest AI model`].filter(Boolean).join(", ")}{m.by && <>. By {m.by}{m.page && <>, <a href={m.page} target="_blank" rel="noreferrer" aria-label={`Page of ${m.name}`}>see its page</a></>}</>}.</small>
      {(m.state === "getting" || m.state === "preparing") && <><small role="status">{m.state === "preparing" ? "Tuning it for this computer. You can already use it." : m.total ? `${size(m.received || 1)} of ${size(m.total)}` : "Starting the download"}</small>{m.state === "getting" && <Bar value={m.received} total={m.total} />}</>}
      <Problem text={m.error} /></div>
      <span>{size(m.size)}</span>
      {m.state === "getting" ? <Icon label={`Stop getting ${m.name}`} disabled={busy} onClick={() => act(async () => { await post("magnitude/cancel", { id: m.id }); await reload(); })}><X size={16} /></Icon>
        : m.local ? <>{most === Infinity ? <Button onClick={() => { localStorage.setItem("model", `local:${m.local}`); go("chat"); }}>Chat</Button> : <small>Ready</small>}<Icon label={`Delete ${m.name}`} onClick={() => setGone(m)}><Trash2 size={16} /></Icon></>
        : <Button kind={first && m === top ? "main" : ""} disabled={busy || !m.fits} aria-label={`Get ${m.name} ${m.variant}`} onClick={() => act(async () => { await post("magnitude/get", { id: m.id }); await reload(); }, "Download started")}>Get</Button>}</li>)}</ul>
    {data.models.length > shown.length && <p className="help">{data.models.length - shown.length} more are on the Models page.</p>}
    {data.models.length > 0 && <p className="help">Ranked and run by {page} (Apache-2.0 license). The speeds are its estimates for long chats on this computer, and the scores come from Epoch AI. Downloads come from Hugging Face.</p>}
    {gone && <Confirm title="Delete this model?" text={`${gone.name} will be removed from this computer, freeing ${size(gone.size)}.`} action="Delete model" close={() => setGone(null)} run={async () => { await del(`models/${gone.local}`); await reload(); }} />}
  </>;
}
