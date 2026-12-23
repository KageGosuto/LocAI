import { ArrowLeft, Box, Copy, FolderInput, MessageSquare, Plus, Power, Save, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { call, del, patch, post, useData, when } from "./api";
import { Live, ProgramAccess, ProgramBar, useInside } from "./program";
import { Button, Confirm, Empty, Icon, Page, Popover, Problem, toast, useAction, useApp } from "./ui";

const enc = encodeURIComponent, opens = ".blend,.glb,.gltf,.fbx,.obj,.stl,.ply";

/** The games that a model can be put in, as part of a menu. path is where the model comes from. */
export function ToGame({ path, close }: { path: string; close: () => void }) {
  const { go } = useApp(), games = useData<any>("godot").data?.games, [, act] = useAction();
  if (!games) return null;
  return <><small>Put it in a Godot game</small>{games.length ? games.slice(0, 12).map((g: any) => <Button key={g.id} kind="quiet" onClick={() => { close(); toast("Making a game file of it"); void act(() => post(path, { game: g.id }), `It is in ${g.name} now, in the models folder.`); }}>{g.name}</Button>) : <Button kind="quiet" onClick={() => { close(); go("godot"); }}>Make a game first</Button>}</>;
}

function Project({ p, data }: { p: any; data: any }) {
  const { go, status } = useApp(), [busy, act] = useAction(), s = data.state, open = data.open === p.name, path = `blender/projects/${enc(p.name)}`, taken = !open && s.run, held = !!s.run || (s.by === "you" && !s.inside && !s.lent);
  useInside(s, open);
  return <main className="browser-page"><section className="browser scene" aria-label={p.name}>
    <div className="bar2 row"><Icon label="All projects" onClick={() => go("blender")}><ArrowLeft size={17} /></Icon>
      <input className="title" aria-label="Name of the project" defaultValue={p.name} disabled={held} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} onBlur={(e) => { const n = e.target.value.trim(), box = e.target; if (n && n !== p.name) void act(async () => { try { go("blender", enc((await patch(path, { name: n })).name)); } catch (x) { box.value = p.name; throw x; } }); }} />
      <span className="grow" />
      <Popover align="right" button={(o, is) => <Icon label="Save a file or send it on" aria-pressed={is} disabled={busy} onClick={o}><Save size={17} /></Icon>}>{(close) => <div className="menu"><small>Save the project as</small><a className="btn quiet" href={`/api/${path}/file`} download onClick={close}>Blender file<small>with everything in it</small></a><a className="btn quiet" href={`/api/${path}/file?as=glb`} download aria-disabled={held} onClick={(e) => { if (held) { e.preventDefault(); toast("Blender is in use. Try again when it is free.", true); } close(); }}>GLB<small>games and other 3D programs</small></a>{status?.programs?.includes("godot") && <ToGame path={`${path}/game`} close={close} />}</div>}</Popover>
      <Button onClick={() => { sessionStorage.setItem("blender", p.name); go("chat"); }}><MessageSquare size={15} />Ask a model</Button>
      {open && <Icon label="Save and close Blender" disabled={busy || held} onClick={() => act(() => post("blender/close"))}><Power size={16} /></Icon>}</div>
    {open ? <><ProgramBar s={s} note="LocAI keeps what you change when you hand it back." /><Live id="blender" name="Blender" on={data.pictures} s={s} /></>
      : <><Problem text={s.problem} /><div className="stage live rest">{p.picture && <img src={`/api/${path}/picture?v=${Math.round(p.at)}`} alt="" />}<div className="sheet"><b>{s.starting ? "Opening Blender" : "This project isn't open in Blender"}</b><p>{s.starting ? "This can take up to a minute the first time." : taken ? `A model is working on "${s.project}" now. You can open this one when it is done.` : s.running ? `Blender saves "${s.project}" first.` : "Open it to work on it yourself, or to watch models work on it."}</p>{!taken && !s.starting && <Button kind="main" busy={busy} disabled={held && s.running} onClick={() => act(() => post(`${path}/open`))}>Open in Blender</Button>}</div></div></>}
  </section></main>;
}

export function BlenderPage() {
  const { arg, go, status, reload } = useApp(), { data, error, reload: again } = useData<any>("blender", ["blender", "blenderProjects", "settings"]);
  const [busy, act] = useAction(), [gone, setGone] = useState<any>(null), file = useRef<HTMLInputElement>(null), name = decodeURIComponent(arg);
  const p = data?.projects.find((x: any) => x.name === name), was = useRef(false);
  // A project that goes away while it is shown, such as one that was saved under another name in Blender, leads to where the work went on.
  useEffect(() => { if (p) was.current = true; else if (data && arg) { const next = was.current && data.projects.some((x: any) => x.name === data.open) ? data.open : ""; was.current = false; go("blender", enc(next)); } }, [data, arg, p, go]);
  if (p) return <Project key={p.name} p={p} data={data} />;
  const made = async (r: { name: string }) => { await again(); go("blender", enc(r.name)); };
  return <Page wide title="Blender" about="Build and animate in the full Blender program right here, or let your models do it while you watch." actions={data?.ready && <><Button busy={busy} onClick={() => file.current?.click()}><FolderInput size={15} />Open a file</Button><Button kind="main" busy={busy} onClick={() => act(async () => made(await post("blender/projects", { name: "Project" })))}><Plus size={15} />New project</Button><input ref={file} type="file" hidden accept={opens} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void act(async () => made(await call("POST", `blender/files?name=${enc(f.name)}`, f))); }} /></>}>
    <Problem text={error || data?.state.problem} />
    {data && !data.ready && <Empty title="Blender is missing"><p>It comes with LocAI's installer. Install LocAI again to get it back.</p></Empty>}
    {data?.ready && <>
      {data.projects.length ? <ul className="made scenes">{[...data.projects].sort((a: any, b: any) => b.at - a.at).map((x: any) => <li key={x.name}><a href={`#/blender/${enc(x.name)}`}>{x.picture ? <img src={`/api/blender/projects/${enc(x.name)}/picture?v=${Math.round(x.at)}`} alt="" loading="lazy" /> : <span className="blank"><Box size={34} /></span>}<b>{x.name}</b></a><div className="row between"><small>{data.open === x.name ? (data.state.run ? "A model is working on it" : data.state.by === "you" ? "You have it" : "Open") : when(x.at)}</small><span className="row tight"><Icon label={`Copy ${x.name}`} onClick={() => act(() => post(`blender/projects/${enc(x.name)}/copy`))}><Copy size={15} /></Icon><Icon label={`Delete ${x.name}`} onClick={() => setGone(x)}><Trash2 size={15} /></Icon></span></div></li>)}</ul>
        : <Empty title="No projects yet"><p>Start one here, or ask a model in a chat to make something in Blender.</p></Empty>}
      {status && <section className="card"><ProgramAccess id="blender" now={data.access} set={(l) => void act(async () => { await patch("settings", { programs: { ...status.settings.programs, blender: l } }); reload(); })} />
        <p className="help">Models work on the projects on this page. Saving and opening files elsewhere follows your computer access, and running their own scripts inside Blender needs access to the whole computer.</p></section>}
      <p className="help">Blender {data.version} is a free and open source program by its own makers, under the GNU General Public License. LocAI includes it unchanged, as a separate program. <a href="https://www.blender.org" target="_blank" rel="noreferrer">Blender's website</a>, <a href={data.source} target="_blank" rel="noreferrer">its source code</a></p>
    </>}
    {gone && <Confirm title={`Delete ${gone.name}?`} text="Its Blender file goes to the recycle bin. Files you saved from it stay." action="Delete it" close={() => setGone(null)} run={() => del(`blender/projects/${enc(gone.name)}`)} />}
  </Page>;
}
