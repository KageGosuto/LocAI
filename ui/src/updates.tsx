import { ArrowUpCircle, CheckCircle2 } from "lucide-react";
import { useEffect, useState } from "react";
import { patch, post, size, useData, when } from "./api";
import { Markdown } from "./markdown";
import { Bar, Button, Dialog, Problem, Switch, useAction, useApp } from "./ui";

const useUpdates = () => useData<any>("updates", ["updates", "settings"]);

/** One line in the side bar, only while there is something to know about a new version. */
export function UpdateNews() {
  const { data: u } = useUpdates(), { arg } = useApp();
  if (!u) return null;
  const text = u.done ? `Updated to ${u.done.version}` : u.stuck ? `Update to ${u.latest.version} by hand` : u.phase === "ready" ? `Version ${u.latest.version} is ready` : u.can === "tell" && u.latest ? `Version ${u.latest.version} is out` : "";
  return text ? <a className="news" href="#/settings/updates" role="status" aria-current={arg === "updates" ? "page" : undefined}>{u.done ? <CheckCircle2 size={17} /> : <ArrowUpCircle size={17} />}<span>{text}</span></a> : null;
}

export function Updates() {
  const { status, reload: refresh } = useApp(), { data: u, reload } = useUpdates();
  const [busy, act] = useAction(), [sure, setSure] = useState("");
  const [done, setDone] = useState<any>(null);
  // Opening this page counts as having seen the news, which stays here until the page is left.
  useEffect(() => { if (u?.done) { setDone(u.done); void post("updates/seen").catch(() => {}); } }, [u?.done]);
  if (!u) return null;
  const l = u.latest, run = (path: string) => act(async () => { await post(`updates/${path}`); await reload(); });
  const install = () => (u.busy ? setSure(u.busy) : void run("install"));
  const page = <a className="btn" href={u.page} target="_blank" rel="noreferrer">Open the download page</a>;
  return <><section className="card"><h2>{l ? `LocAI ${l.version} is ${u.phase === "ready" ? "ready to install" : "out"}` : `LocAI ${status.version}`}</h2>
    {l ? <p>You have {u.version}. Chats, models and settings stay as they are.</p> : u.can ? <p>{u.checked ? `This is the newest version. Last checked ${when(u.checked)}.` : "LocAI hasn't looked for a newer version yet."}</p> : <p>This copy runs from its source, so it isn't updated from here.</p>}
    <Problem text={u.problem} />
    {u.phase === "installing" ? <p className="wait" role="status"><span className="spin" />Closing LocAI to install the update. It opens again by itself in about a minute.</p>
      : u.phase === "downloading" ? <><p className="wait" role="status"><span className="spin" />Downloading, {size(u.received || 1)} of {size(u.size)}</p><Bar value={u.received} total={u.size} /><Button onClick={() => void run("stop")}>Stop</Button></>
      : u.phase === "ready" ? <><p className="help">{u.auto && !u.stuck ? "It also goes in by itself when you quit LocAI, or when its window is closed and nothing is running." : "LocAI closes, updates and opens again."}</p><div className="row"><Button kind="main" busy={busy} onClick={install}>Restart and update</Button>{u.stuck && page}</div></>
      : l && u.can === "install" ? <div className="row"><Button kind="main" busy={busy} onClick={() => void run("get")}>Download, {size(l.size)}</Button>{(u.stuck || u.problem) && page}</div>
      : l ? <><p className="help">{status.hardware.platform === "darwin" ? "On a Mac, updates go in by hand: get the new dmg file, quit LocAI and drag the new one to Applications." : "This copy came from the zip file, so it can't replace itself. Get the new zip file, or use the setup file once to have updates go in by themselves."}</p>{page}</>
      : u.can && <Button busy={busy || u.phase === "checking"} onClick={() => void run("check")}>Check for updates</Button>}
    {u.can && <Switch label="Keep LocAI up to date" help={u.can === "install" ? "Looks on GitHub a few times a day, downloads a new version in the background and puts it in when it doesn't disturb you. Nothing about you is sent. Off means LocAI looks only when you ask." : "Looks on GitHub a few times a day and tells you about a new version. Nothing about you is sent."} on={u.auto} set={(autoUpdate) => void act(async () => { await patch("settings", { autoUpdate }); await reload(); refresh(); })} />}</section>
  {(l || done)?.notes && <section className="card"><h2>New in {(l || done).version}</h2><Markdown text={(l || done).notes} /></section>}
  {sure && <Dialog title="Update now?" close={() => setSure("")} foot={<><Button onClick={() => setSure("")}>Not now</Button><Button kind="main" busy={busy} onClick={() => { setSure(""); void run("install"); }}>Restart and update</Button></>}><p>{sure} Updating closes LocAI and cuts that off. Agents pick up their work again afterwards.</p></Dialog>}</>;
}
