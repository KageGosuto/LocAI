import { ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { call, del, patch, post, useData, when } from "./api";
import { Button, Confirm, Dialog, Empty, Field, Icon, Page, Popover, Problem, Switch, useAction, useApp } from "./ui";

export const levels: [string, string, string][] = [
  ["off", "No access", "Models can only chat."],
  ["read", "Read chosen folders", "Models can list, search and open files in the folders you pick. Nothing can be changed."],
  ["edit", "Change chosen folders", "Models can also create, edit, move and delete files in those folders. Deleted files go to the recycle bin."],
  ["full", "Whole computer", "Models can reach all your files, run programs and use Python and PowerShell. Files that hold passwords stay closed to the file tools."],
];
export const levelName = (k: string) => levels.find((l) => l[0] === k)?.[1] || "";

/** Changes the level. Whole computer needs a second yes, and the folder levels need a folder. */
function useLevel() {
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

const Levels = ({ now, pick, busy, name }: { now: string; pick: (l: string) => void; busy: boolean; name: string }) => <fieldset className="choices"><legend className="hide">Access level</legend>{levels.map(([k, l, h]) => <label key={k}><input type="radio" name={name} checked={now === k} disabled={busy} onChange={() => pick(k)} /><span><b>{l}</b><small>{h}</small></span></label>)}</fieldset>;

const browserHelp = "Models can use tabs they open and tabs you hand over, including sites you are signed in to. You can take a tab back at any moment.";
/** The switch beside the message box. */
export function AccessButton() {
  const { status, go } = useApp();
  const { pick, ask, save, busy } = useLevel();
  if (!status) return null;
  const s = status.settings, folders = s.accessFolders.length;
  return <><Popover className="up" button={(open, is) => <button type="button" className={`btn access lv-${s.access}`} aria-expanded={is} onClick={open}><ShieldCheck size={15} />{levelName(s.access)}{s.webAccess ? ", web" : ""}{s.browserAccess && window.desktop ? ", browser" : ""}</button>}>
    {(close) => <><h3>What models can do on this computer</h3>
      <Levels name="quick-level" now={s.access} busy={busy} pick={(l) => void pick(l)} />
      {(s.access === "read" || s.access === "edit") && <p className={folders ? "help" : "fair"}>{folders ? `${folders === 1 ? "Folder" : "Folders"}: ${s.accessFolders.join(", ")}` : "Choose a folder first. Until then models can't open anything."}</p>}
      <Switch label="Let models use the web" on={s.webAccess} set={(webAccess) => void save({ webAccess })} />
      {window.desktop && <Switch label="Let models use the browser" help={browserHelp} on={s.browserAccess} set={(browserAccess) => void save({ browserAccess })} />}
      <Button kind="quiet" onClick={() => { close(); go("access"); }}>Folders, questions and history</Button></>}
  </Popover>{ask}</>;
}

function Servers() {
  const { status } = useApp();
  const mcp = useData<any[]>("mcp", ["mcp"]);
  const { save } = useLevel();
  const [edit, setEdit] = useState<any>(null);
  const [busy, act] = useAction();
  return <section className="card"><div className="row between"><h2>Tool servers (MCP)</h2><Button onClick={() => setEdit({ name: "", type: "command", target: "", secrets: "" })}>Add a server</Button></div>
    <p className="help">Extra tools from other programs on this computer. The access level above doesn't limit them, because each one does its own work, so add only servers you trust.</p>
    <ul className="rows tight">{mcp.data?.map((m) => <li key={m.id}><div className="grow"><b>{m.name}</b><small>{m.enabled ? m.tools.length ? `${m.tools.length} tools: ${m.tools.slice(0, 6).join(", ")}` : m.error ? "" : "Connecting" : "Off"}</small><Problem text={m.enabled ? m.error : ""} /></div><Button onClick={() => act(() => post("mcp", { ...m, enabled: !m.enabled }))}>{m.enabled ? "Turn off" : "Turn on"}</Button><Icon label={`Remove ${m.name}`} onClick={() => act(() => del(`mcp/${m.id}`), "Server removed")}><Trash2 size={15} /></Icon></li>)}</ul>
    <Switch label="Ask me before each call to a tool server" on={status.settings.mcpAsk} set={(mcpAsk) => void save({ mcpAsk })} />
    {edit && <Dialog title="Add a tool server" close={() => setEdit(null)} foot={<Button kind="main" busy={busy} onClick={() => act(async () => { const secrets = Object.fromEntries(edit.secrets.split("\n").map((l: string) => l.match(/^\s*([^=:]+?)\s*[=:]\s*(.+)$/)).filter(Boolean).map((m: any) => [m[1], m[2]])); await post("mcp", { name: edit.name, type: edit.type, target: edit.target, secrets }); setEdit(null); }, "Server added")}>Add server</Button>}>
      <Field label="Name"><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field><Field label="How it runs"><select value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value })}><option value="command">LocAI starts it with a command</option><option value="url">It is already running on this computer</option></select></Field>
      <Field label={edit.type === "url" ? "Address on this computer" : "Command"}><input value={edit.target} placeholder={edit.type === "url" ? "http://127.0.0.1:3000/mcp" : "npx -y @modelcontextprotocol/server-memory"} onChange={(e) => setEdit({ ...edit, target: e.target.value })} /></Field><Field label={edit.type === "url" ? "Headers" : "Environment variables"} help="One NAME=value on each line. Stored encrypted where Windows allows it."><textarea rows={2} value={edit.secrets} onChange={(e) => setEdit({ ...edit, secrets: e.target.value })} /></Field></Dialog>}
  </section>;
}

export function AccessPage() {
  const { status } = useApp();
  const { pick, ask, save, busy } = useLevel();
  const log = useData<any[]>("access/log", ["access"]);
  const [folder, setFolder] = useState(""), [url, setUrl] = useState(status?.settings.searchUrl || "");
  const [, act] = useAction();
  const [wipe, setWipe] = useState(false);
  if (!status) return null;
  const s = status.settings;
  const add = (f: string) => f && void save({ accessFolders: [...s.accessFolders, f] }, "Folder added").then(() => setFolder(""));
  return <Page title="Computer access" about="Choose how much of this computer your local models may use. It applies to every chat, and lowering it stops work in progress.">
    <section className="card"><Levels name="level" now={s.access} busy={busy} pick={(l) => void pick(l)} /></section>
    <section className="card"><h2>Folders</h2><p className="help">{s.access === "full" ? "With whole computer access, models look here first." : "Models can open these folders and everything inside them, and no others."}</p>
      {s.accessFolders.length ? <ul className="rows tight">{s.accessFolders.map((f: string) => <li key={f}><code className="grow">{f}</code><Icon label={`Remove ${f}`} onClick={() => void save({ accessFolders: s.accessFolders.filter((x: string) => x !== f) }, "Models can't open that folder any more")}><Trash2 size={15} /></Icon></li>)}</ul> : (s.access === "read" || s.access === "edit") && <p className="fair">No folder is chosen, so models can't open anything yet.</p>}
      {window.desktop ? <Button onClick={async () => { const f = await window.desktop!.pickFolder(); if (f) add(f); }}>Add a folder</Button> : <form className="row filters" onSubmit={(e) => { e.preventDefault(); add(folder); }}><input aria-label="Folder path" placeholder="Full path to a folder" value={folder} onChange={(e) => setFolder(e.target.value)} /><Button type="submit">Add folder</Button></form>}</section>
    <section className="card"><Field label="Ask me first" help={s.accessAsk === "never" ? "Nothing will check with you, even deletions and commands." : undefined}><select value={s.accessAsk} onChange={(e) => void save({ accessAsk: e.target.value })}><option value="changes">Before every change, deletion and command</option><option value="commands">Only before deletions and commands</option><option value="never">Never</option></select></Field></section>
    <section className="card"><Switch label="Let models use the web" help="Models can search and read public pages. What they search for leaves this computer. Once a chat has used your files, LocAI asks before each web request." on={s.webAccess} set={(webAccess) => void save({ webAccess })} />
      {s.webAccess && <Field label="Your own search server" help="The address of a SearXNG server. Leave empty to use DuckDuckGo."><input value={url} placeholder="http://127.0.0.1:8888" onChange={(e) => setUrl(e.target.value)} onBlur={() => url !== s.searchUrl && void save({ searchUrl: url }, "Search server saved")} /></Field>}</section>
    {window.desktop && <section className="card"><h2>Browser</h2><Switch label="Let models use the browser" help={browserHelp} on={s.browserAccess} set={(browserAccess) => void save({ browserAccess })} />
      <p className="help">LocAI always asks before a model buys, sends, posts or deletes something, or fills in a password or card number, even if you chose never above. Sites differ, so watch anything that matters. Models can't save or upload files, or open addresses on your own network unless you hand that page over.</p>
      <Button onClick={() => setWipe(true)}>Clear browsing data</Button></section>}
    {wipe && <Confirm title="Clear browsing data?" keep="Cancel" action="Clear data" close={() => setWipe(false)} run={() => del("browser/data")} text="This removes the browser's history, cookies and stored site data, so you'll be signed out everywhere. Saved pages stay." />}
    <Servers />
    <section className="card"><div className="row between"><h2>What models did</h2>{!!log.data?.length && <Button onClick={() => act(() => call("DELETE", "access/log"), "History cleared")}>Clear history</Button>}</div>
      {log.data?.length ? <ul className="rows tight">{log.data.map((l) => <li key={l.id}><div className="grow"><b>{l.label}</b><small className="clip">{l.detail}</small></div><small className="outcome">{l.outcome}<br />{when(l.at)}</small></li>)}</ul> : <Empty title="Nothing yet"><p>Every file a model opens and every command it runs is listed here.</p></Empty>}</section>
    {ask}
  </Page>;
}
