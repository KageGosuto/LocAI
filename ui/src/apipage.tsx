import { Copy, Trash2 } from "lucide-react";
import { useState } from "react";
import { del, patch, post, useData, when } from "./api";
import { Button, Dialog, Empty, Field, Icon, Num, Page, Problem, Switch, Tabs, toast, useAction, useApp } from "./ui";

export function ApiPage() {
  const { status, reload } = useApp();
  const keys = useData<any[]>("keys"), reqs = useData<any[]>("requests", ["requests"]);
  const [name, setName] = useState(""), [fresh, setFresh] = useState(""), [lang, setLang] = useState("curl");
  const [busy, act] = useAction();
  if (!status) return null;
  const base = `http://127.0.0.1:${status.port}/v1`, s = status.settings;
  const copy = (t: string) => void navigator.clipboard.writeText(t).then(() => toast("Copied"));
  const code: Record<string, string> = {
    curl: `curl ${base}/chat/completions \\\n  -H "Authorization: Bearer YOUR_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model": "any", "messages": [{"role": "user", "content": "Hello"}]}'`,
    python: `from openai import OpenAI\n\nclient = OpenAI(base_url="${base}", api_key="YOUR_KEY")\nanswer = client.chat.completions.create(\n    model="any",\n    messages=[{"role": "user", "content": "Hello"}],\n)\nprint(answer.choices[0].message.content)`,
    claude: `ANTHROPIC_BASE_URL=${base.slice(0, -3)}\nANTHROPIC_AUTH_TOKEN=YOUR_KEY\nclaude`,
  };
  return <Page title="API" about="Let other programs use your models. LocAI answers in the OpenAI and Anthropic formats.">
    <section className="card"><h2>Connect a program</h2><div className="row"><code className="grow address">{base}</code><Button onClick={() => copy(base)}><Copy size={14} />Copy address</Button></div>
      <Tabs value={lang} set={setLang} items={[["curl", "Command line"], ["python", "Python"], ["claude", "Claude Code"]]} /><div className="code"><div><span>Replace YOUR_KEY with a key from below</span><button onClick={() => copy(code[lang])}>Copy</button></div><pre><code>{code[lang]}</code></pre></div>
      <p className="help">Use a name from /v1/models to pick a model. Any other name uses the one that's loaded.</p></section>
    <section className="card"><h2>Keys</h2><form className="row filters" onSubmit={(e) => { e.preventDefault(); void act(async () => { setFresh((await post("keys", { name })).key); setName(""); await keys.reload(); }); }}><input aria-label="Key name" placeholder="What is this key for?" value={name} onChange={(e) => setName(e.target.value)} /><Button kind="main" type="submit" busy={busy}>Create key</Button></form>
      <ul className="rows tight">{keys.data?.map((k) => <li key={k.id}><div className="grow"><b>{k.name}</b><small>Ends in {k.hint}{k.used ? `, last used ${when(k.used)}` : ", never used"}</small></div><Icon label={`Delete ${k.name}`} onClick={() => act(async () => { await del(`keys/${k.id}`); await keys.reload(); }, "Key deleted")}><Trash2 size={15} /></Icon></li>)}</ul></section>
    <section className="card"><h2>Other devices</h2><Switch label="Let devices on your network use the API" help="They still need a key. Traffic isn't encrypted, so use this only on a network you trust." on={s.lanEnabled} set={(lanEnabled) => act(async () => { await patch("settings", { lanEnabled }); reload(); })} />
      <Field label="Port"><Num value={s.lanPort} set={(lanPort) => { if (lanPort > 1023 && lanPort < 65536) void act(async () => { await patch("settings", { lanPort }); reload(); }); }} /></Field><Problem text={status.lanProblem} />{s.lanEnabled && !status.lanProblem && <p>Reach it at {status.addresses.map((a: string) => <code key={a}>http://{a}:{s.lanPort}/v1 </code>)}</p>}</section>
    <section className="card"><h2>Recent requests</h2>{reqs.data?.length ? <div className="table"><table><thead><tr><th>When</th><th>Key</th><th>Model</th><th>Endpoint</th><th>Result</th><th>Time</th><th>Tokens in</th><th>Tokens out</th></tr></thead><tbody>{reqs.data.slice(0, 50).map((r) => <tr key={r.id}><td>{when(r.at)}</td><td>{r.source}</td><td>{r.model}</td><td>{r.path.slice(3)}</td><td className={r.status < 400 ? "good" : "poor"}>{r.status < 400 ? "Answered" : `Error ${r.status}`}</td><td>{(r.ms / 1000).toFixed(1)} s</td><td>{r.input ?? ""}</td><td>{r.output ?? ""}</td></tr>)}</tbody></table></div> : <Empty title="No requests yet" />}</section>
    {fresh && <Dialog title="Your new key" close={() => setFresh("")} foot={<Button kind="main" onClick={() => { copy(fresh); setFresh(""); }}>Copy and close</Button>}><p>Copy it now. LocAI won't show it again.</p><code className="address">{fresh}</code></Dialog>}
  </Page>;
}
