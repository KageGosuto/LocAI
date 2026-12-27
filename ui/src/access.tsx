import { ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { call, del, patch, useData, when, onPhone } from "./api";
import { ProgramAccess } from "./program";
import { Button, Confirm, Empty, Field, Icon, Page, Popover, Switch, useAction, useApp } from "./ui";

export const levels: [string, string, string][] = [
  ["off", "No access", "Models can only chat."],
  ["read", "Read chosen folders", "Models can list, search and open files in the folders you pick. Nothing can be changed."],
  ["edit", "Change chosen folders", "Models can also create, edit, move and delete files in those folders. Deleted files go to the recycle bin."],
  ["full", "Whole computer", "Models can reach all your files, run programs and use Python and PowerShell. Files that hold passwords stay closed to the file tools."],
];
export const levelName = (k: string) => levels.find((l) => l[0] === k)?.[1] || "";

/** Changes the level. Whole computer needs a second yes, and the folder levels need a folder. */
export function useLevel() {
  const { status, reload } = useApp();
  const [busy, act] = useAction();
  const [sure, setSure] = useState(false);
  const save = (b: any, done?: string) => act(async () => { await patch("settings", b); reload(); }, done);
  const pick = async (level: string) => {
    const s = status.settings;
    if (level === s.access) return;
    if (level === "full") return setSure(true);
    if ((level === "read" || level === "edit") && !s.accessFolders.length && window.desktop) {
      const f = await window.desktop.pickFolder();
      if (!f) return;
      return void save({ accessFolders: [f], access: level });
    }
    void save({ access: level });
  };
  const ask = sure && <Confirm title="Give models the whole computer?" keep="Cancel" action="Give full access" close={() => setSure(false)} run={async () => { await patch("settings", { access: "full" }); reload(); }}
    text={`A model can then read and change any of your files and run any program with your permissions. Small models make mistakes. ${status?.settings.accessAsk === "never" ? "LocAI is set to never ask first, so nothing will check with you." : "LocAI still asks you before each command and each deletion."}`} />;
  return { pick, ask, save, busy };
}

export const Levels = ({ now, pick, busy, name }: { now: string; pick: (l: string) => void; busy: boolean; name: string }) => <fieldset className="choices"><legend className="hide">Access level</legend>{levels.map(([k, l, h]) => <label key={k}><input type="radio" name={name} checked={now === k} disabled={busy} onChange={() => pick(k)} /><span><b>{l}</b><small>{h}</small></span></label>)}</fieldset>;

const browserHelp = "Models can use tabs they open and tabs you hand over, including sites you are signed in to. You can take a tab back at any moment.";
const screenHelp = "Models can look at open windows, click and type in any program. A bar shows while one does, with a button that stops it. LocAI asks first unless you chose never.";
const screenOff = "This needs access to the whole computer.";
/** Which service answers a model's web searches. */
function SearchWith() {
  const { status } = useApp(), { save } = useLevel(), { data, reload } = useData<any[]>("searchers"), [, act] = useAction();
  const s = status.settings, persistent = status.secretStorage?.persistent, now = data?.find((x) => x.id === (s.searchWith || (s.searchUrl ? "searxng" : "duckduckgo"))), [url, setUrl] = useState(s.searchUrl), [key, setKey] = useState("");
  if (!now) return null;
  return <><Field label="Search with" help={now.about}><select value={now.id} onChange={(e) => { setKey(""); void save({ searchWith: e.target.value }); }}>{data!.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
    {now.id === "searxng" && <Field label="Address of the server"><input value={url} placeholder="http://127.0.0.1:8888" onChange={(e) => setUrl(e.target.value)} onBlur={() => url !== s.searchUrl && void save({ searchUrl: url }, "Search server saved")} /></Field>}
    {now.key && <form onSubmit={(e) => { e.preventDefault(); void act(async () => { await call("PUT", `searchers/${now.id}/key`, { key }); setKey(""); await reload(); }, persistent ? "Key saved" : "Key active until LocAI quits"); }}><Field label={`${now.name} key`} help={persistent ? "Your system key store protects this key." : "This key lasts only until LocAI quits."}><div className="row"><input type="password" autoComplete="off" value={key} placeholder={now.saved ? (persistent ? "Saved" : "Active") : ""} onChange={(e) => setKey(e.target.value)} /><Button type="submit" disabled={!key.trim()}>{persistent ? "Save key" : "Use for this session"}</Button>{now.saved && <Button onClick={() => act(async () => { await call("PUT", `searchers/${now.id}/key`, { key: "" }); await reload(); }, "Key removed")}>Remove</Button>}</div></Field><p className="help"><a href={now.key} target="_blank" rel="noreferrer">Get a key from {now.name}</a></p></form>}</>;
}

export function AccessButton() {
  const { status, go } = useApp();
  const { pick, ask, save, busy } = useLevel();
  if (!status) return null;
  const s = status.settings;
  // A phone shows the level. Only someone at the computer can change it.
  if (onPhone) return <button type="button" className={`btn access lv-${s.access}`} onClick={() => go("access")}><ShieldCheck size={15} />{levelName(s.access)}{s.webAccess ? ", web" : ""}</button>;
  const folders = s.accessFolders.length;
  return <><Popover className="up" button={(open, is) => <button type="button" className={`btn access lv-${s.access}`} aria-expanded={is} onClick={open}><ShieldCheck size={15} />{levelName(s.access)}{s.webAccess ? ", web" : ""}{s.browserAccess && window.desktop ? ", browser" : ""}{s.screenAccess && s.access === "full" && status.screenReady ? ", screen" : ""}</button>}>
    {(close) => <><h3>What models can do on this computer</h3>
      <Levels name="quick-level" now={s.access} busy={busy} pick={(l) => void pick(l)} />
      {(s.access === "read" || s.access === "edit") && <p className={folders ? "help" : "fair"}>{folders ? `${folders === 1 ? "Folder" : "Folders"}: ${s.accessFolders.join(", ")}` : "Choose a folder first. Until then models can't open anything."}</p>}
      <Switch label="Let models use the web" on={s.webAccess} set={(webAccess) => void save({ webAccess })} />
      {window.desktop && <Switch label="Let models use the browser" help={browserHelp} on={s.browserAccess} set={(browserAccess) => void save({ browserAccess })} />}
      {status.screenReady && s.access === "full" && <Switch label="Let models use the screen, mouse and keyboard" help={screenHelp} on={s.screenAccess} set={(screenAccess) => void save({ screenAccess })} />}
      {status.programs?.map((id: string) => <ProgramAccess key={id} id={id} now={s.programs?.[id] || "ask"} set={(l) => void save({ programs: { ...s.programs, [id]: l } })} />)}
      <Button kind="quiet" onClick={() => { close(); go("access"); }}>Folders, questions and history</Button></>}
  </Popover>{ask}</>;
}

export function AccessPage() {
  const { status, go } = useApp();
  const { pick, ask, save, busy } = useLevel();
  const log = useData<any[]>("access/log", ["access"]);
  const [folder, setFolder] = useState("");
  const [, act] = useAction();
  const [wipe, setWipe] = useState(false);
  if (!status) return null;
  const s = status.settings;
  const add = (f: string) => f && void save({ accessFolders: [...s.accessFolders, f] }, "Folder added").then(() => setFolder(""));
  return <Page title="Computer access" about="Choose how much of this computer your local models may use. It applies to every chat and to agents without limits of their own, and lowering it stops work in progress.">
    <section className="card"><Levels name="level" now={s.access} busy={busy} pick={(l) => void pick(l)} /></section>
    <section className="card"><h2>Folders</h2><p className="help">{s.access === "full" ? "With whole computer access, models look here first." : "Models can open these folders and everything inside them, and no others."}</p>
      {s.accessFolders.length ? <ul className="rows tight">{s.accessFolders.map((f: string) => <li key={f}><code className="grow">{f}</code><Icon label={`Remove ${f}`} onClick={() => void save({ accessFolders: s.accessFolders.filter((x: string) => x !== f) }, "Models can't open that folder any more")}><Trash2 size={15} /></Icon></li>)}</ul> : (s.access === "read" || s.access === "edit") && <p className="fair">No folder is chosen, so models can't open anything yet.</p>}
      {window.desktop ? <Button onClick={async () => { const f = await window.desktop!.pickFolder(); if (f) add(f); }}>Add a folder</Button> : <form className="row filters" onSubmit={(e) => { e.preventDefault(); add(folder); }}><input aria-label="Folder path" placeholder="Full path to a folder" value={folder} onChange={(e) => setFolder(e.target.value)} /><Button type="submit">Add folder</Button></form>}</section>
    <section className="card"><Field label="Ask me first" help={s.accessAsk === "never" ? "Nothing will check with you, even deletions and commands." : undefined}><select value={s.accessAsk} onChange={(e) => void save({ accessAsk: e.target.value })}><option value="changes">Before every change, deletion and command</option><option value="commands">Only before deletions and commands</option><option value="never">Never</option></select></Field></section>
    <section className="card"><Switch label="Let models use the web" help="Models can search and read public pages. What they search for leaves this computer. Once a chat has used your files, LocAI asks before each web request." on={s.webAccess} set={(webAccess) => void save({ webAccess })} />
      {s.webAccess && <SearchWith />}</section>
    <section className="card"><Switch label="Let models make pictures, video and sound" help="They use the models from the Create page, on this computer. What they make appears in the chat and on that page. Saving it to a folder needs access to change files." on={s.makeMedia} set={(makeMedia) => void save({ makeMedia })} /></section>
    {status.screenReady && <section className="card"><h2>Screen, mouse and keyboard</h2>{s.access === "full" ? <Switch label="Let models use the screen, mouse and keyboard" help={screenHelp} on={s.screenAccess} set={(screenAccess) => void save({ screenAccess })} /> : <p className="help">{screenOff}</p>}
      <p className="help">LocAI asks each time before a click that may buy, send or delete something, before Enter, and before typing into a password box. Hidden passwords are never read, and a model can't click in LocAI itself. Small models misread windows, so watch what they do.</p></section>}
    {window.desktop && <section className="card"><h2>Browser</h2><Switch label="Let models use the browser" help={browserHelp} on={s.browserAccess} set={(browserAccess) => void save({ browserAccess })} />
      <p className="help">LocAI always asks before a model buys, sends, posts or deletes something, or fills in a password or card number, even if you chose never above. Sites differ, so watch anything that matters. Models can't save or upload files, or open addresses on your own network unless you hand that page over.</p>
      <Button onClick={() => setWipe(true)}>Clear browsing data</Button></section>}
    {wipe && <Confirm title="Clear browsing data?" keep="Cancel" action="Clear data" close={() => setWipe(false)} run={() => del("browser/data")} text="This removes the browser's history, cookies and stored site data, so you'll be signed out everywhere. Saved pages stay." />}
    {status.programs?.length > 0 && <section className="card"><h2>Programs inside LocAI</h2>{status.programs.map((id: string) => <ProgramAccess key={id} id={id} now={s.programs?.[id] || "ask"} set={(l) => void save({ programs: { ...s.programs, [id]: l } })} />)}
      <p className="help">Models work in the projects that LocAI keeps. Running their own code inside a program, and working in projects from elsewhere, also needs access to the whole computer.</p></section>}
    <section className="card"><h2>Tool servers</h2><p className="help">Programs and online services that add more tools. They have their own page.</p><Button onClick={() => go("tools")}>Open Tools</Button></section>
    <section className="card"><div className="row between"><h2>What models did</h2>{!!log.data?.length && <Button onClick={() => act(() => call("DELETE", "access/log"), "History cleared")}>Clear history</Button>}</div>
      {log.data?.length ? <ul className="rows tight">{log.data.map((l) => <li key={l.id}><div className="grow"><b>{l.label}</b>{l.who && <span className="tag">{l.who}</span>}<small className="clip">{l.detail}</small></div><small className="outcome">{l.outcome}<br />{when(l.at)}</small></li>)}</ul> : <Empty title="Nothing yet"><p>Every file a model opens and every command it runs is listed here.</p></Empty>}</section>
    {ask}
  </Page>;
}
