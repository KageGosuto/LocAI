import { Boxes, Trash2 } from "lucide-react";
import { useState } from "react";
import { del, get, post, useData, onPhone } from "./api";
import { useLevel } from "./access";
import { useLater } from "./models";
import { Button, Confirm, Dialog, Empty, Field, Icon, Page, Popover, Problem, Switch, Tabs, toast, useAction, useApp } from "./ui";

const states: Record<string, string> = { off: "Off", ready: "Ready", starting: "Starting", failed: "Not working", "sign-in": "Sign in to use it", "needs-web": "Needs web access", "needs-level": "Needs whole computer access" };
/** Reads "NAME=value" lines. */
const lines = (text: string) => Object.fromEntries(text.split("\n").map((l) => l.match(/^\s*([^=:]+?)\s*[=:]\s*(.+)$/)).filter(Boolean).map((m: any) => [m[1], m[2]]));

function Server({ m }: { m: any }) {
  const [busy, act] = useAction();
  const [open, setOpen] = useState(false), [gone, setGone] = useState(false), [edit, setEdit] = useState<any>(null), [file, setFile] = useState<any>(null);
  const { save } = useLevel();
  const change = (b: any, done?: string) => act(() => post("mcp", { id: m.id, ...b }), done);
  const signIn = () => act(async () => { const r = await post(`mcp/${m.id}/sign-in`); if (r.url) { window.open(r.url); toast("Finish signing in in your browser"); } });
  const on = m.tools.filter((t: any) => !m.off.includes(t.name)).length;
  return <li className="server"><div className="grow"><b>{m.name}</b><span className="tag">{m.online ? "Online" : m.web ? "Goes online" : "On this computer"}</span>
    <small>{states[m.state]}{m.state === "ready" && `, ${on === m.tools.length ? on : `${on} of ${m.tools.length}`} ${m.tools.length === 1 ? "tool" : "tools"}${m.prompts ? `, ${m.prompts} ready-made ${m.prompts === 1 ? "prompt" : "prompts"}` : ""}${m.resources ? `, ${m.resources} ${m.resources === 1 ? "item" : "items"} to read` : ""}`}</small>
    {m.note && <small className="wait"><span className="spin" />{m.note}</small>}
    <Problem text={m.error} />
    {open && <div className="inside">
      <code>{m.target}</code>
      {m.tools.length > 0 && <fieldset><legend>Tools models may use</legend>{m.tools.map((t: any) => <Switch key={t.name} label={t.title} help={t.about} on={!m.off.includes(t.name)} set={(b) => void change({ off: b ? m.off.filter((x: string) => x !== t.name) : [...m.off, t.name] })} />)}</fieldset>}
      {!m.online && m.type === "command" && <Switch label="Allow it at every access level" help="This program can do anything its author wrote, whatever level you chose for models. Turn this on only if you trust it." on={m.everywhere} set={(everywhere) => void change({ everywhere })} />}
      <div className="row wrap"><Button onClick={() => m.bundle ? act(async () => setFile(await get(`mcp-bundle/${m.bundle}`))) : setEdit({ target: m.target, secrets: "", clientId: m.clientId || "", clientSecret: "" })}>Edit</Button><Button disabled={busy} onClick={() => act(() => post(`mcp/${m.id}/retry`))}>Start again</Button>{m.account && <Button disabled={busy} onClick={() => act(() => post(`mcp/${m.id}/sign-out`), "Signed out")}>Sign out</Button>}</div>
    </div>}</div>
    <div className="row wrap end">
      {m.state === "sign-in" && <Button kind="main" busy={busy} onClick={signIn}>Sign in</Button>}
      {m.state === "needs-web" && <Button busy={busy} onClick={() => void save({ webAccess: true }, "Models can use the web")}>Turn on web access</Button>}
      {m.state === "needs-level" && <Button onClick={() => setOpen(true)}>Allow it</Button>}
      <Button aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Close" : "Details"}</Button>
      <Button disabled={busy} onClick={() => change({ enabled: !m.enabled })}>{m.enabled ? "Turn off" : "Turn on"}</Button>
      <Icon label={`Remove ${m.name}`} onClick={() => setGone(true)}><Trash2 size={15} /></Icon></div>
    {gone && <Confirm title={`Remove ${m.name}?`} text="Its keys and sign-in are deleted from this computer. Your account with the service stays as it is." action="Remove server" close={() => setGone(false)} run={() => del(`mcp/${m.id}`)} />}
    {file && <Bundle b={file} old close={() => setFile(null)} />}
    {edit && <Dialog title={`Edit ${m.name}`} close={() => setEdit(null)} foot={<Button kind="main" busy={busy} onClick={() => act(async () => { const keys = lines(edit.secrets); await post("mcp", { id: m.id, target: edit.target, clientId: edit.clientId, ...(Object.keys(keys).length ? { secrets: keys } : {}), ...(edit.clientSecret ? { clientSecret: edit.clientSecret } : {}) }); setEdit(null); }, "Saved")}>Save changes</Button>}>
      <Field label={m.type === "url" ? "Address" : "Command"}><input value={edit.target} onChange={(e) => setEdit({ ...edit, target: e.target.value })} /></Field>
      <Field label={m.type === "url" ? "New headers" : "New environment variables"} help={`One NAME=value on each line. ${m.keys.length ? `Saved now: ${m.keys.join(", ")}. Leave this empty to keep them, or list all of them again.` : "None are saved now."}`}><textarea rows={2} value={edit.secrets} onChange={(e) => setEdit({ ...edit, secrets: e.target.value })} /></Field>
      {m.online && <><Field label="Client ID (optional)" help="Only for services that make you create an app first. Its return address is http://127.0.0.1:41951/callback."><input value={edit.clientId} onChange={(e) => setEdit({ ...edit, clientId: e.target.value })} /></Field><Field label="Client secret (optional)"><input type="password" autoComplete="off" value={edit.clientSecret} onChange={(e) => setEdit({ ...edit, clientSecret: e.target.value })} /></Field></>}
    </Dialog>}
  </li>;
}

/** Shows what a server is before it is added, and asks for the keys it needs. */
function Add({ s, close }: { s: any; close: () => void }) {
  const { status } = useApp();
  const [busy, act] = useAction();
  const [name, setName] = useState(s.name), [target, setTarget] = useState(s.target), [keys, setKeys] = useState<Record<string, string>>({}), [more, setMore] = useState(s.fill || "");
  const [everywhere, setEverywhere] = useState(false);
  const online = s.type === "url" && !/^https?:\/\/(127\.|localhost|\[::1\])/.test(target), asks: string[] = Array.isArray(s.needs) ? s.needs : [];
  return <Dialog title={`Add ${s.name || "a tool server"}`} close={close} foot={<Button kind="main" busy={busy} disabled={!name.trim() || !target.trim()} onClick={() => act(async () => {
    const secrets = { ...lines(more), ...Object.fromEntries(Object.entries(keys).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()])) };
    const { id } = await post("mcp", { name, type: s.type, target, secrets, everywhere, web: s.web });
    // The server is saved, so a sign-in that fails can be tried again from the list.
    close();
    if (s.needs === "sign-in" && status.settings.webAccess) { const r = await post(`mcp/${id}/sign-in`); if (r.url) window.open(r.url); }
  }, "Server added")}>Add server</Button>}>
    {s.about && <p>{s.about}</p>}
    <p className={online ? "help" : "fair"}>{online ? "This is an online service. What a model sends to it leaves this computer, and its own terms apply. LocAI uses it only while web access is on." : s.type === "url" ? "This connects to a server that is already running on this computer." : "This downloads and runs a program made by someone else, with your permissions. Add it only if you trust its maker."}{s.web && " It also goes online, so it works only while web access is on."}{s.home && <> <a href={s.home} target="_blank" rel="noreferrer">About this server</a></>}</p>
    {s.note && <p>{s.note}</p>}
    <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
    <Field label={s.type === "url" ? "Address" : "Command"}><input value={target} placeholder={s.type === "url" ? "https://example.com/mcp" : "npx -y name-of-the-server"} onChange={(e) => setTarget(e.target.value)} /></Field>
    {asks.map((k) => <Field key={k} label={k}><input type="password" autoComplete="off" value={keys[k] || ""} onChange={(e) => setKeys({ ...keys, [k]: e.target.value })} /></Field>)}
    <Field label={s.type === "url" ? "Other headers (optional)" : "Other environment variables (optional)"} help={status.secretStorage?.persistent ? "One NAME=value on each line. Stored encrypted on this computer." : "One NAME=value on each line. Kept only until LocAI quits."}><textarea rows={2} value={more} onChange={(e) => setMore(e.target.value)} /></Field>
    {s.type === "command" && <Switch label="Allow it at every access level" help={status?.settings.access === "full" ? "Otherwise it works only while models have the whole computer." : "Otherwise it waits until you give models the whole computer."} on={everywhere} set={setEverywhere} />}
  </Dialog>;
}

/** A server that came as one file, with the questions its maker wants answered. */
function Bundle({ b, old, close }: { b: any; old?: boolean; close: () => void }) {
  const [busy, act] = useAction();
  const [name, setName] = useState(b.name), [web, setWeb] = useState(b.online), [everywhere, setEverywhere] = useState(b.everywhere), [v, setV] = useState<Record<string, string>>(Object.fromEntries(b.fields.map((f: any) => [f.key, f.value])));
  const missing = b.fields.some((f: any) => f.need && !f.saved && !v[f.key]?.trim());
  return <Dialog title={old ? `Edit ${b.name}` : `Add ${b.name}`} close={close} foot={<Button kind="main" busy={busy} disabled={!name.trim() || missing} onClick={() => act(async () => { await post(`mcp-bundle/${b.bundle}`, { name, values: v, everywhere, web }); close(); }, old ? "Saved" : "Server added")}>{old ? "Save changes" : "Add server"}</Button>}>
    {b.about && <p>{b.about}</p>}
    <p className="help">{[b.version && `Version ${b.version}`, b.by && `by ${b.by}`, b.license && `license ${b.license}`].filter(Boolean).join(", ")}{b.home && <> <a href={b.home} target="_blank" rel="noreferrer">About this server</a></>}</p>
    {!old && <p className="fair">This runs a program made by someone else, with your permissions. LocAI hasn't checked it, so add it only if you trust its maker.</p>}
    {b.tools.length > 0 && <p>Its tools: {b.tools.join(", ")}.</p>}
    <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
    {b.fields.map((f: any) => { const set = (x: string) => setV({ ...v, [f.key]: x }), label = f.need ? f.title : `${f.title} (optional)`, help = [f.help, f.saved && "One is saved. Leave this empty to keep it.", f.many && "One on each line.", f.type === "directory" && !f.many && "The full path of a folder.", f.type === "file" && !f.many && "The full path of a file."].filter(Boolean).join(" ");
      return f.type === "boolean" ? <Switch key={f.key} label={f.title} help={f.help} on={v[f.key] === "true"} set={(x) => set(String(x))} />
        : <Field key={f.key} label={label} help={help}>{f.many ? <textarea rows={3} value={v[f.key]} onChange={(e) => set(e.target.value)} /> : <input type={f.secret ? "password" : "text"} inputMode={f.type === "number" ? "decimal" : undefined} autoComplete="off" value={v[f.key]} onChange={(e) => set(e.target.value)} />}</Field>; })}
    <Switch label="It goes online" help="Turn this on if the server uses an online service. It then works only while web access is on." on={web} set={setWeb} />
    <Switch label="Allow it at every access level" help="Otherwise it works only while models have the whole computer." on={everywhere} set={setEverywhere} />
  </Dialog>;
}

function Find({ have, add }: { have: Set<string>; add: (s: any) => void }) {
  const [tab, setTab] = useState("known"), [q, setQ] = useState(""), later = useLater(q), [text, setText] = useState(""), [file, setFile] = useState<any>(null);
  const known = useData<any[]>("mcp-catalog"), found = useData<any[]>(tab === "all" ? `mcp-registry?q=${encodeURIComponent(later)}` : null);
  const [busy, act] = useAction();
  const row = (s: any) => <li key={s.id || s.name}><div className="grow"><b>{s.name}</b><span className="tag">{s.type === "url" ? "Online" : s.web ? "Goes online" : "On this computer"}</span>{s.needs === "sign-in" ? <span className="tag">Your account</span> : s.needs?.length ? <span className="tag">Needs a key</span> : null}<small>{s.about}</small></div>{have.has(s.target) ? <small>Added</small> : <Button onClick={() => add(s)}>Add</Button>}</li>;
  const hits = known.data?.filter((s) => `${s.name} ${s.about}`.toLowerCase().includes(q.toLowerCase()));
  return <section className="card"><h2>Add a tool server</h2>
    <Tabs value={tab} set={setTab} items={[["known", "Well known"], ["all", "Search all"], ["paste", "Paste settings"], ["file", "A file"], ["own", "Your own"]]} />
    {(tab === "known" || tab === "all") && <div className="row filters"><input type="search" aria-label="Find a tool server" placeholder={tab === "all" ? "Search the public MCP list" : "Find a tool server"} value={q} onChange={(e) => setQ(e.target.value)} /></div>}
    {tab === "known" ? <>{[...new Set(hits?.map((s) => s.group))].map((g) => <div key={g}><h3>{g}</h3><ul className="rows tight">{hits!.filter((s) => s.group === g).map(row)}</ul></div>)}{hits?.length === 0 && <Empty title="Not in this list"><p>Search all finds many more.</p></Empty>}</>
      : tab === "all" ? <><p className="help">Anyone can publish to this list and LocAI doesn't check it, so look at the maker before you add one.</p><Problem text={found.error} />{found.loading && !found.data && <p className="wait"><span className="spin" />Searching</p>}{found.data?.length === 0 && <Empty title="Nothing matches"><p>Try a shorter name.</p></Empty>}<ul className="rows tight">{found.data?.map(row)}</ul></>
      : tab === "paste" ? <form onSubmit={(e) => { e.preventDefault(); void act(async () => { const r = await post("mcp-import", { text }); setText(""); toast(`Added ${r.added.join(", ")}`); }); }}><Field label="Settings from another app" help="Most servers' pages show a block that starts with mcpServers. Paste all of it. Programs in it will run on this computer."><textarea rows={8} className="code" value={text} placeholder={'{\n  "mcpServers": {\n    "memory": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-memory"] }\n  }\n}'} onChange={(e) => setText(e.target.value)} /></Field><Button kind="main" type="submit" busy={busy} disabled={!text.trim()}>Add these servers</Button></form>
      : tab === "file" ? <><p className="help">Some makers offer their server as one file that ends in .mcpb or .dxt. LocAI shows what is in it before anything runs.</p><label className="btn">{busy ? "Opening" : "Choose a file"}<input type="file" hidden disabled={busy} accept=".mcpb,.dxt" onChange={(e) => { const f = e.target.files?.[0]; if (f) void act(async () => setFile(await post("mcp-bundle", f))); e.target.value = ""; }} /></label></>
      : <div className="row wrap"><Button onClick={() => add({ name: "", type: "command", target: "" })}>A program on this computer</Button><Button onClick={() => add({ name: "", type: "url", target: "" })}>A web address</Button></div>}
    {file && <Bundle key={file.bundle} b={file} close={() => setFile(null)} />}
  </section>;
}

const kinds: Record<string, string> = { look: "Read files", change: "Change files", delete: "Change files", run: "Run programs", web: "Use the web", browse: "Use the browser", screen: "Use the screen", docs: "Your documents", make: "Create", show: "Charts and code", file: "Make documents" };
export function ToolsPage() {
  const { status, go } = useApp();
  const mcp = useData<any[]>("mcp", ["mcp", "settings"]), tools = useData<any[]>("tools", ["settings", "create"]);
  const { save } = useLevel();
  const [add, setAdd] = useState<any>(null);
  if (!status) return null;
  const groups = [...new Set(tools.data?.map((t) => kinds[t.kind] || "More"))];
  return <Page title="Tools" about="What your local models can use besides their own knowledge. The models always run on this computer, whichever tools you add.">
    <section className="card"><h2>Tool servers</h2><p className="help">Programs and online services that speak MCP, the shared standard for model tools.</p>
      {!status.secretStorage?.persistent && <p className="help">The system key store is unavailable. Tool keys and sign-ins last until LocAI quits.</p>}
      {mcp.data?.length ? <ul className="rows tight">{mcp.data.map((m) => <Server key={m.id} m={m} />)}</ul> : mcp.data && <Empty title="None added yet"><p>Choose one below, or paste the settings from another app.</p></Empty>}
      <Switch label="Ask me before each call to a tool server" help="With this off, LocAI still asks before calls marked as destructive, and before online calls once a chat has used your files." on={status.settings.mcpAsk} set={(mcpAsk) => void save({ mcpAsk })} /></section>
    <Find have={new Set(mcp.data?.map((m) => m.target))} add={setAdd} />
    <section className="card"><div className="row between"><h2>Built into LocAI</h2><Button onClick={() => go("access")}>Change access</Button></div>
      {groups.map((g) => <div key={g}><h3>{g}</h3><ul className="rows tight">{tools.data!.filter((t) => (kinds[t.kind] || "More") === g).map((t) => <li key={t.name}><div className="grow"><b>{t.label}</b>{t.online && <span className="tag">Online</span>}<small>{t.about}</small></div><small>{t.on ? "On" : t.off ? t.off : ["web", "browse", "screen"].includes(t.kind) ? "Off" : "Off at your access level"}</small></li>)}</ul></div>)}</section>
    {add && <Add s={add} close={() => setAdd(null)} />}
  </Page>;
}

/** Ready-made prompts and items from tool servers, in the message box. */
export function Offers(p: { write: (text: string) => void; attach: (f: any) => void }) { return onPhone ? null : <ServerOffers {...p} />; }
function ServerOffers({ write, attach }: { write: (text: string) => void; attach: (f: any) => void }) {
  const mcp = useData<any[]>("mcp", ["mcp"]);
  const [list, setList] = useState<any>(null), [fill, setFill] = useState<any>(null);
  const [busy, act] = useAction();
  if (!mcp.data?.some((m) => m.prompts || m.resources)) return null;
  const pick = (p: any, args = {}) => act(async () => { write((await post("mcp-prompt", { server: p.server, name: p.name, args })).text); setFill(null); });
  return <><Popover className="up" button={(open, is) => <Icon label="Add from a tool server" aria-expanded={is} onClick={() => { open(); void act(async () => setList(await get("mcp-offers"))); }}><Boxes size={17} /></Icon>}>{(close) => <div className="list">
    {!list && <p className="wait"><span className="spin" />Looking</p>}
    {list?.prompts.length > 0 && <h3>Prompts</h3>}{list?.prompts.map((p: any) => <button key={p.server + p.name} type="button" onClick={() => { close(); if (p.args.length) setFill({ p, v: {} }); else void pick(p); }}><span>{p.title}</span><small>{p.from}</small></button>)}
    {list?.resources.length > 0 && <h3>Items to attach</h3>}{list?.resources.map((p: any) => <button key={p.server + p.uri} type="button" onClick={() => { close(); void act(async () => attach(await post("mcp-resource", { server: p.server, uri: p.uri }))); }}><span>{p.title}</span><small>{p.from}</small></button>)}
  </div>}</Popover>
    {fill && <Dialog title={fill.p.title} close={() => setFill(null)} foot={<Button kind="main" busy={busy} disabled={fill.p.args.some((a: any) => a.required && !fill.v[a.name]?.trim())} onClick={() => void pick(fill.p, fill.v)}>Use this prompt</Button>}>{fill.p.about && <p>{fill.p.about}</p>}{fill.p.args.map((a: any) => <Field key={a.name} label={`${a.title || a.name}${a.required ? "" : " (optional)"}`} help={a.description}><input value={fill.v[a.name] || ""} onChange={(e) => setFill({ ...fill, v: { ...fill.v, [a.name]: e.target.value } })} /></Field>)}</Dialog>}</>;
}
