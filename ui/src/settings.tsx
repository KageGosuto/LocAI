import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { call, del, patch, post, size, useData } from "./api";
import { Bar, Button, Dialog, Field, Icon, Num, Page, Problem, Switch, Tabs, useAction, useApp } from "./ui";

function Engine() {
  const { status, reload } = useApp();
  const jobs = useData<any[]>("jobs?kind=engine", ["jobs", "engine"], 700);
  const [busy, act] = useAction();
  const s = status.settings, e = status.engine, j = jobs.data?.[0], going = j?.status === "running";
  const [x, setX] = useState({ contextSize: s.contextSize, gpuLayers: s.gpuLayers, threads: s.threads, maxLoadedModels: s.maxLoadedModels, extraArgs: s.extraArgs, flashAttention: s.flashAttention, cacheType: s.cacheType });
  const names: any = { cuda: "NVIDIA (CUDA)", vulkan: "Vulkan", cpu: "Processor only", metal: "Apple Metal" };
  return <><section className="card"><h2>Model engine</h2><p>{e ? <>Version {e.tag} is installed. Type: {names[e.variant]}.</> : "LocAI runs models with llama.cpp, a free engine from the ggml project. It downloads the build that suits your graphics card."}</p>
    <Field label="Engine type"><select value={s.engineVariant} onChange={(ev) => act(async () => { await patch("settings", { engineVariant: ev.target.value }); reload(); })}><option value="auto">Choose for me</option>{status.hardware.platform !== "darwin" && <><option value="cuda">NVIDIA (CUDA)</option><option value="vulkan">Vulkan, for AMD and Intel</option><option value="cpu">Processor only</option></>}</select></Field>
    {going ? <><p className="wait"><span className="spin" />{j.state.phase}{j.state.total ? `, ${size(j.state.received || 1)} of ${size(j.state.total)}` : ""}</p>{j.state.total && <Bar value={j.state.received} total={j.state.total} />}</> : <><Problem text={j?.status === "failed" ? j.error : ""} /><Button kind={e ? "" : "main"} busy={busy} onClick={() => act(async () => { await post("engine/install"); await jobs.reload(); })}>{e ? "Update or reinstall" : "Install engine"}</Button></>}</section>
  <section className="card"><h2>Loading models</h2><p className="help">New values apply the next time a model loads.</p><div className="grid3">
    <Field label="Context length" help="0 uses the model's own maximum."><Num value={x.contextSize} min={0} step={1024} set={(contextSize) => setX({ ...x, contextSize })} /></Field>
    <Field label="Layers on the graphics card" help="-1 fits as many as there's room for."><Num value={x.gpuLayers} min={-1} set={(gpuLayers) => setX({ ...x, gpuLayers })} /></Field>
    <Field label="Models loaded at once"><Num value={x.maxLoadedModels} min={1} max={8} set={(maxLoadedModels) => setX({ ...x, maxLoadedModels })} /></Field>
    <Field label="Processor threads" help="0 chooses for you."><Num value={x.threads} min={0} set={(threads) => setX({ ...x, threads })} /></Field>
    <Field label="Context precision" help="Lower saves memory."><select value={x.cacheType} onChange={(ev) => setX({ ...x, cacheType: ev.target.value })}><option value="f16">16-bit</option><option value="q8_0">8-bit</option><option value="q4_0">4-bit</option></select></Field>
    <Field label="Flash attention"><select value={x.flashAttention} onChange={(ev) => setX({ ...x, flashAttention: ev.target.value })}><option value="auto">Automatic</option><option value="on">On</option><option value="off">Off</option></select></Field></div>
    <Field label="Extra engine options" help="Passed to llama-server as written."><input value={x.extraArgs} onChange={(ev) => setX({ ...x, extraArgs: ev.target.value })} /></Field>
    <Button kind="main" busy={busy} onClick={() => act(async () => { await patch("settings", x); reload(); }, "Settings saved")}>Save</Button></section></>;
}

function General() {
  const { status, reload } = useApp();
  const s = status.settings;
  const [prompt, setPrompt] = useState(s.systemPrompt), [folder, setFolder] = useState(""), [token, setToken] = useState("");
  const [busy, act] = useAction();
  const save = (b: any, done?: string) => act(async () => { await patch("settings", b); reload(); }, done);
  const add = (f: string) => f && save({ modelFolders: [...new Set([...s.modelFolders, f])] }, "Folder added").then(() => setFolder(""));
  return <><section className="card"><Field label="Appearance"><select value={s.theme} onChange={(e) => save({ theme: e.target.value })}><option value="system">Match the system</option><option value="light">Light</option><option value="dark">Dark</option></select></Field>
    <Field label="Instructions for every new chat"><textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} onBlur={() => prompt !== s.systemPrompt && void save({ systemPrompt: prompt }, "Instructions saved")} /></Field></section>
  <section className="card"><h2>Model folders</h2><ul className="rows tight">{s.modelFolders.map((f: string) => <li key={f}><code className="grow">{f}</code><Icon label={`Remove ${f}`} onClick={() => save({ modelFolders: s.modelFolders.filter((x: string) => x !== f) }, "Folder removed. Its files are untouched.")}><Trash2 size={15} /></Icon></li>)}</ul>
    {window.desktop ? <Button onClick={async () => { const f = await window.desktop!.pickFolder(); if (f) void add(f); }}>Add a folder</Button> : <form className="row filters" onSubmit={(e) => { e.preventDefault(); void add(folder); }}><input aria-label="Folder path" placeholder="Full path to a folder" value={folder} onChange={(e) => setFolder(e.target.value)} /><Button type="submit">Add folder</Button></form>}
    <Switch label="Find models from other apps" help="Looks in the Hugging Face cache, LM Studio and Ollama. LocAI never changes their files." on={s.searchOtherApps} set={(searchOtherApps) => save({ searchOtherApps })} /></section>
  <section className="card"><h2>Hugging Face token</h2><p className="help">{status.hasHfToken ? "A token is saved on this computer." : "Needed only for models that ask you to accept terms first."}</p><form className="row filters" onSubmit={(e) => { e.preventDefault(); void act(async () => { await call("PUT", "hf-token", { token }); setToken(""); reload(); }, "Token saved"); }}><input type="password" autoComplete="off" aria-label="Hugging Face token" placeholder="hf_..." value={token} onChange={(e) => setToken(e.target.value)} /><Button type="submit" busy={busy} disabled={!token}>Save token</Button>{status.hasHfToken && <Button onClick={() => act(async () => { await call("PUT", "hf-token", { token: "" }); reload(); }, "Token removed")}>Remove</Button>}</form></section>
  <section className="card"><h2>Your data</h2><p>Chats, datasets and settings are in <code>{status.dataDir}</code></p>{window.desktop && <Button onClick={() => void window.desktop!.showFolder(status.dataDir)}>Open folder</Button>}<p className="help">LocAI {status.version}. It sends no usage data.</p></section></>;
}

const toolRows: [string, string, string][] = [["web_search", "Search the web", "Sends the search words to DuckDuckGo or your own server."], ["read_page", "Read web pages", "Pages on this computer or network are blocked."], ["search_documents", "Search documents", "Only collections you turned on in the chat."], ["run_python", "Run Python", "Runs with your permissions and isn't sandboxed."], ["run_command", "Run commands", "Runs with your permissions and isn't sandboxed."], ["mcp", "Connected tools", "Tools from the servers below."]];
function Tools() {
  const { status, reload } = useApp();
  const mcp = useData<any[]>("mcp", ["mcp"]);
  const [edit, setEdit] = useState<any>(null), [url, setUrl] = useState(status.settings.searchUrl);
  const [busy, act] = useAction();
  const policy = status.settings.toolPolicy;
  return <><section className="card"><h2>Permissions</h2><p className="help">Turn tools on for each chat in its options. This sets what happens when a model uses one.</p><ul className="rows tight">{toolRows.map(([k, l, h]) => <li key={k}><div className="grow"><b>{l}</b><small>{h}</small></div><select aria-label={l} value={policy[k]} onChange={(e) => act(async () => { await patch("settings", { toolPolicy: { ...policy, [k]: e.target.value } }); reload(); })}><option value="ask">Ask me each time</option><option value="allow">Always allow</option><option value="off">Never</option></select></li>)}</ul>
    <Field label="Your own search server" help="The address of a SearXNG server. Leave empty to use DuckDuckGo."><input value={url} placeholder="https://search.example.com" onChange={(e) => setUrl(e.target.value)} onBlur={() => url !== status.settings.searchUrl && void act(async () => { await patch("settings", { searchUrl: url }); reload(); }, "Search server saved")} /></Field></section>
  <section className="card"><div className="row between"><h2>Tool servers (MCP)</h2><Button onClick={() => setEdit({ name: "", type: "command", target: "", secrets: "" })}>Add a server</Button></div><p className="help">Add only servers you trust. They run on this computer.</p><ul className="rows tight">{mcp.data?.map((m) => <li key={m.id}><div className="grow"><b>{m.name}</b><small>{m.enabled ? m.tools.length ? `${m.tools.length} tools: ${m.tools.slice(0, 6).join(", ")}` : m.error ? "" : "Connecting" : "Off"}</small><Problem text={m.enabled ? m.error : ""} /></div><Button onClick={() => act(() => post("mcp", { ...m, enabled: !m.enabled }))}>{m.enabled ? "Turn off" : "Turn on"}</Button><Icon label={`Remove ${m.name}`} onClick={() => act(() => del(`mcp/${m.id}`), "Server removed")}><Trash2 size={15} /></Icon></li>)}</ul></section>
  {edit && <Dialog title="Add a tool server" close={() => setEdit(null)} foot={<Button kind="main" busy={busy} onClick={() => act(async () => { const secrets = Object.fromEntries(edit.secrets.split("\n").map((l: string) => l.match(/^\s*([^=:]+?)\s*[=:]\s*(.+)$/)).filter(Boolean).map((m: any) => [m[1], m[2]])); await post("mcp", { name: edit.name, type: edit.type, target: edit.target, secrets }); setEdit(null); }, "Server added")}>Add server</Button>}>
    <Field label="Name"><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field><Field label="How it runs"><select value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value })}><option value="command">A command on this computer</option><option value="url">A web address</option></select></Field>
    <Field label={edit.type === "url" ? "Address" : "Command"}><input value={edit.target} placeholder={edit.type === "url" ? "https://example.com/mcp" : "npx -y @modelcontextprotocol/server-memory"} onChange={(e) => setEdit({ ...edit, target: e.target.value })} /></Field><Field label={edit.type === "url" ? "Headers" : "Environment variables"} help="One NAME=value on each line. Stored encrypted where Windows allows it."><textarea rows={2} value={edit.secrets} onChange={(e) => setEdit({ ...edit, secrets: e.target.value })} /></Field></Dialog>}</>;
}

const known: [string, string][] = [["OpenAI", "https://api.openai.com/v1"], ["Anthropic", "https://api.anthropic.com/v1"], ["OpenRouter", "https://openrouter.ai/api/v1"], ["Ollama", "http://127.0.0.1:11434/v1"], ["vLLM", "http://127.0.0.1:8000/v1"], ["Other", ""]];
function Providers() {
  const { data, reload } = useData<any[]>("providers", ["providers"]);
  const [edit, setEdit] = useState<any>(null);
  const [busy, act] = useAction();
  return <section className="card"><div className="row between"><h2>Outside models</h2><Button onClick={() => setEdit({ name: "OpenAI", url: known[0][1], key: "", models: "" })}>Add a provider</Button></div><p className="help">Chat with models on other services or servers. Those chats leave this computer, and the service may charge you.</p>
    <ul className="rows tight">{data?.map((p) => <li key={p.id}><div className="grow"><b>{p.name}</b><small>{p.models.length} models at {p.url}{p.hasKey ? "" : ", no key"}</small></div><Button disabled={busy} onClick={() => act(async () => { await post("providers", { id: p.id, name: p.name, url: p.url }); await reload(); }, "Model list updated")}>Refresh list</Button><Icon label={`Remove ${p.name}`} onClick={() => act(() => del(`providers/${p.id}`), "Provider removed")}><Trash2 size={15} /></Icon></li>)}</ul>
    {edit && <Dialog title="Add a provider" close={() => setEdit(null)} foot={<Button kind="main" busy={busy} onClick={() => act(async () => { await post("providers", { ...edit, models: edit.models.split(/[\n,]/) }); setEdit(null); }, "Provider added")}>Add provider</Button>}>
      <Field label="Service"><select value={known.some((k) => k[0] === edit.name) ? edit.name : "Other"} onChange={(e) => setEdit({ ...edit, name: e.target.value, url: known.find((k) => k[0] === e.target.value)![1] })}>{known.map(([n]) => <option key={n}>{n}</option>)}</select></Field><Field label="Name"><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field><Field label="Address"><input value={edit.url} onChange={(e) => setEdit({ ...edit, url: e.target.value })} /></Field><Field label="API key"><input type="password" autoComplete="off" value={edit.key} onChange={(e) => setEdit({ ...edit, key: e.target.value })} /></Field><Field label="Models" help="Leave empty to list them all."><textarea rows={2} value={edit.models} onChange={(e) => setEdit({ ...edit, models: e.target.value })} /></Field></Dialog>}
  </section>;
}

export function SettingsPage() {
  const { status, arg } = useApp();
  const [tab, setTab] = useState(arg || "general");
  useEffect(() => { if (arg) setTab(arg); }, [arg]);
  if (!status) return null;
  return <Page title="Settings"><Tabs value={tab} set={setTab} items={[["general", "General"], ["engine", "Engine"], ["tools", "Tools"], ["providers", "Outside models"]]} />{tab === "engine" ? <Engine /> : tab === "tools" ? <Tools /> : tab === "providers" ? <Providers /> : <General />}</Page>;
}
