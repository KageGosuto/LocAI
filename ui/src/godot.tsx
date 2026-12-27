import { ArrowLeft, FolderOpen, MessageSquare, Play, Plus, Power, RotateCw, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { del, patch, post, useData, when } from "./api";
import { Live, ProgramAccess, ProgramBar, useInside } from "./program";
import { Button, Confirm, Dialog, Empty, Field, Icon, JobLog, Page, Popover, Problem, Tabs, useAction, useApp } from "./ui";

/** What is being exported, and how the last ones went. */
function Exports({ jobs, game }: { jobs: any[]; game?: string }) {
  const [, act] = useAction();
  const list = jobs.filter((j) => !game || j.config.game === game);
  if (!list.length) return null;
  return <section><h2>Exports</h2><ul className="rows">{list.map((j) => <li key={j.id}><div className="grow"><b>{j.name}</b><small>{j.status === "running" ? j.state.phase || "Building" : j.status === "done" ? when(j.finished || j.created) : j.status === "cancelled" ? "Stopped" : "Failed"}</small><Problem text={j.error} />{j.status === "failed" && <JobLog id={j.id} />}</div>
    {j.status === "running" ? <><span className="spin" /><Button onClick={() => act(() => post(`jobs/${j.id}/stop`))}>Stop</Button></> : <>{j.status === "done" && window.desktop && <Button onClick={() => void window.desktop!.showFolder(j.state.folder)}>Show folder</Button>}<Icon label="Clear" onClick={() => act(() => del(`jobs/${j.id}`))}><X size={16} /></Icon></>}</li>)}</ul></section>;
}

function NewGame({ starters, close, made }: { starters: any[]; close: () => void; made: (id: string) => Promise<void> }) {
  const [busy, act] = useAction();
  const [name, setName] = useState(""), [starter, setStarter] = useState("2d");
  return <Dialog title="New game" close={close} foot={<><Button onClick={close}>Cancel</Button><Button kind="main" type="submit" form="new-game" busy={busy} disabled={!name.trim()}>Create game</Button></>}>
    <form id="new-game" onSubmit={(e) => { e.preventDefault(); void act(async () => { const g = await post("godot/games", { name, starter }); await made(g.id); close(); }); }}>
      <Field label="Name"><input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></Field>
      <fieldset className="choices"><legend>Start with</legend>{starters.map((s) => <label key={s.id}><input type="radio" name="starter" checked={starter === s.id} onChange={() => setStarter(s.id)} /><span><b>{s.name}</b><small>{s.about}</small></span></label>)}</fieldset>
    </form></Dialog>;
}

/** Plays the game in a frame that can reach nothing: no files, no internet, nothing of LocAI. */
function Playing({ id }: { id: string }) {
  const [url, setUrl] = useState(""), [failed, setFailed] = useState(""), [said, setSaid] = useState<{ bad: boolean; text: string }[]>([]), [turn, setTurn] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    let on = true;
    setUrl(""); setFailed(""); setSaid([]);
    post(`godot/games/${id}/play`).then((r) => on && setUrl(r.url), (e) => on && setFailed(e.message));
    return () => { on = false; };
  }, [id, turn]);
  useEffect(() => {
    const hear = (e: MessageEvent) => { if (e.source !== frame.current?.contentWindow || typeof e.data?.text !== "string" || !e.data.locaiGame) return; const text = e.data.text.trim(); if (text) setSaid((s) => [...s.slice(-200), { bad: e.data.locaiGame === "error", text }]); };
    addEventListener("message", hear);
    return () => removeEventListener("message", hear);
  }, []);
  return <><div className="control quiet"><small className="grow">Sealed off from your files and the internet. Click the game to use your keys.</small><Button kind="quiet" onClick={() => setTurn(turn + 1)}><RotateCw size={14} />Build and play again</Button></div>
    {failed ? <div className="places"><Problem text={failed} /></div> : url ? <iframe className="stage play" ref={frame} key={url} title="Game" src={url} sandbox="allow-scripts allow-pointer-lock" allow="autoplay; fullscreen" onLoad={() => frame.current?.focus()} /> : <div className="places"><Empty title="Building the game"><p>This takes a few seconds.</p></Empty></div>}
    {said.length > 0 && <details className="printed" open={said.some((s) => s.bad)}><summary>{said.some((s) => s.bad) ? "The game reported errors" : "What the game printed"}</summary><pre>{said.map((s) => s.text).join("\n")}</pre></details>}</>;
}

function Game({ g, data }: { g: any; data: any }) {
  const { go } = useApp(), [busy, act] = useAction();
  const [tab, setTab] = useState("edit");
  const s = data.state, open = data.open === g.id, taken = !open && s.run;
  const plays = useRef(data.plays);
  useInside(s, open && tab === "edit");
  // Godot's own play button leads to the Play tab.
  useEffect(() => { if (data.plays > plays.current && open) setTab("play"); plays.current = data.plays; }, [data.plays, open]);
  const start = () => act(() => post(`godot/games/${g.id}/open`));
  const exportTo = (to: string) => act(() => post(`godot/games/${g.id}/export`, { to }), "Building the game. It shows up under Exports on the Godot page.");
  return <main className="browser-page"><section className="browser" aria-label={g.name}>
    <div className="bar2 row"><Icon label="All games" onClick={() => go("godot")}><ArrowLeft size={17} /></Icon><b className="clip">{g.name}</b><span className="grow" />
      <Button onClick={() => { sessionStorage.setItem("write", `Open the game "${g.name}" in Godot and `); go("chat"); }}><MessageSquare size={15} />Work on it with a model</Button>
      <Popover align="right" button={(o, is) => <Button aria-expanded={is} onClick={o}>Export</Button>}>{(close) => <><Button kind="quiet" onClick={() => { close(); void exportTo("web"); }}>For the web</Button><Button kind="quiet" onClick={() => { close(); void exportTo("windows"); }}>For Windows</Button></>}</Popover>
      {open && <Icon label="Save and close Godot" disabled={busy || !!s.run} onClick={() => act(() => post("godot/close"))}><Power size={16} /></Icon>}</div>
    <Tabs value={tab} set={setTab} items={[["edit", "Editor"], ["play", "Play"]]} />
    {tab === "play" ? <Playing id={g.id} /> : open ? <><ProgramBar s={s} note={s.inside ? "" : "A game you start with Godot's own play button can reach this whole computer. The Play tab in LocAI keeps it sealed off."} /><Live id="godot" name="Godot" on={data.pictures} s={s} /></>
      : <div className="places"><Problem text={s.problem} />{s.starting ? <Empty title="Opening Godot"><p>This takes a few seconds.</p></Empty> : <Empty title="This game isn't open in Godot"><p>{taken ? `A model is working on "${s.project}" now. You can open this one when it is done.` : s.running ? `Godot saves and closes "${s.project}" first.` : "Open it to build it yourself, or to watch models build it."}</p>{!taken && <Button kind="main" busy={busy} onClick={start}>Open in Godot</Button>}</Empty>}</div>}
  </section></main>;
}

export function GodotPage() {
  const { arg, go, status, reload } = useApp();
  const { data, error, reload: again } = useData<any>("godot", ["godot", "jobs", "settings"]);
  const [, act] = useAction();
  const [fresh, setFresh] = useState(false), [gone, setGone] = useState<any>(null);
  const game = data?.games.find((g: any) => g.id === arg);
  useEffect(() => { if (data && arg && !game) go("godot"); }, [data, arg, game, go]);
  if (game) return <Game key={game.id} g={game} data={data} />;
  // The list has to know the game before its page can open.
  const made = async (id: string) => { await again(); go("godot", id); };
  const add = () => act(async () => { const f = await window.desktop!.pickFolder(); if (f) await made((await post("godot/folder", { folder: f })).id); });
  return <Page title="Godot" about="Make games with the Godot engine, on your own or with your models." actions={data?.ready && <>{window.desktop && <Button onClick={add}><FolderOpen size={15} />Add a Godot project</Button>}<Button kind="main" onClick={() => setFresh(true)}><Plus size={15} />New game</Button></>}>
    <Problem text={error} />
    {data && !data.ready && <Empty title="Godot is missing"><p>It comes with LocAI's installer. Install LocAI again to get it back.</p></Empty>}
    {data?.ready && <>
      {data.games.length ? <ul className="rows">{data.games.map((g: any) => <li key={g.id}><div className="grow"><a href={`#/godot/${g.id}`}><b>{g.name}</b></a>{data.open === g.id && <span className="tag">{data.state.run ? "A model is working on it" : "Open"}</span>}<small className="clip">{g.outside ? g.folder : when(g.at)}</small></div><Button aria-label={`Open ${g.name}`} onClick={() => go("godot", g.id)}><Play size={14} />Open</Button>{window.desktop && <Icon label={`Show the folder of ${g.name}`} onClick={() => void window.desktop!.showFolder(g.folder)}><FolderOpen size={16} /></Icon>}<Icon label={g.outside ? `Take ${g.name} off this list` : `Delete ${g.name}`} disabled={data.open === g.id && !!data.state.run} onClick={() => setGone(g)}><Trash2 size={16} /></Icon></li>)}</ul>
        : <Empty title="No games yet"><p>Start one here, or ask a model in a chat to make you a game.</p><Button kind="main" onClick={() => setFresh(true)}>New game</Button></Empty>}
      <Exports jobs={data.jobs} />
      {status && <section className="card"><ProgramAccess id="godot" now={data.access} set={(l) => void act(async () => { await patch("settings", { programs: { ...status.settings.programs, godot: l } }); reload(); })} />
        <p className="help">Models build scenes and scripts in the games on this page. What they make plays sealed off from your files and the internet. Running code inside the editor, and working in projects from elsewhere, needs access to the whole computer.</p></section>}
    </>}
    {data && <p className="help">Godot {data.version} is a free and open source program by its own makers, under the MIT license. LocAI includes it unchanged. <a href="https://godotengine.org" target="_blank" rel="noreferrer">Godot's website</a>, <a href={data.source} target="_blank" rel="noreferrer">its source code</a></p>}
    {fresh && <NewGame starters={data.starters} close={() => setFresh(false)} made={made} />}
    {gone && <Confirm title={gone.outside ? `Take ${gone.name} off this list?` : `Delete ${gone.name}?`} text={gone.outside ? "Its folder stays where it is." : "Its folder goes to the recycle bin."} action={gone.outside ? "Take off the list" : "Delete game"} close={() => setGone(null)} run={() => del(`godot/games/${gone.id}`)} />}
  </Page>;
}
