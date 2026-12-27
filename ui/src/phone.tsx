import { Globe, Monitor, Smartphone, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { renderSVG } from "uqr";
import { call, del, patch, post, useData, when } from "./api";
import { Button, Confirm, Dialog, Empty, Icon, Page, Problem, Switch, useAction, useApp } from "./ui";
import { levelName } from "./access";

const appPage = "https://github.com/KageGosuto/LocAI/releases/latest";
const Code = ({ text, label }: { text: string; label: string }) => <div className="qr" role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: renderSVG(text, { ecc: "L", border: 2 }) }} />;

function AddPhone({ far, asking, pairing, close }: { far: boolean; asking: { name: string; code: string } | null; pairing: any; close: () => void }) {
  const [code, setCode] = useState<{ link: string; until: number } | null>(null), [screen, setScreen] = useState(false), [asked, setAsked] = useState(false), [copied, setCopied] = useState(false);
  const [busy, act] = useAction();
  const fresh = () => act(async () => { setAsked(false); setCode(await post("phone/pair")); });
  useEffect(() => { void fresh(); }, []);
  useEffect(() => { if (asking) setAsked(true); }, [asking]);
  const leave = () => { void del("phone/pair").catch(() => {}); close(); };
  const answer = (ok: boolean) => act(async () => { await post("phone/answer", { ok, screen, code: asking!.code }); close(); });
  if (asking) return <Dialog title={`Let ${asking.name} in?`} close={() => void answer(false)} foot={<><Button onClick={() => void answer(false)}>Decline</Button><Button kind="main" busy={busy} onClick={() => void answer(true)}>Let it in</Button></>}>
    <p>Check that the phone shows this number. If it doesn't, decline.</p><p className="pair-code">{asking.code.slice(0, 3)} {asking.code.slice(3)}</p>
    <p>It can use your chats, get and delete models, and answer when a model asks before changing something. Models keep the access level set on this computer.</p>
    <Switch label="Also let it see and control the screen" help="Whoever holds the unlocked phone can then do anything you can do at this computer." on={screen} set={setScreen} /></Dialog>;
  return <Dialog title="Add a phone" close={leave} foot={<Button onClick={leave}>Cancel</Button>}>
    <ol className="numbered"><li>Install the LocAI app on the phone. The APK file is on the <a href={appPage} target="_blank">download page</a>.</li>{!far && <li>Connect the phone to the same Wi-Fi as this computer.</li>}<li>Open the app and scan this code.</li></ol>
    {code && pairing ? <><Code text={code.link} label="Code for the LocAI app" /><p className="help">It works once, for three minutes. Anyone who scans it still needs your yes here.</p>
      <Button kind="quiet" onClick={() => void navigator.clipboard.writeText(code.link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>{copied ? "Copied" : "Can't scan? Copy the code as text"}</Button></>
      : code && <div className="stack"><p>{asked ? "The phone stopped asking." : "This code has expired."}</p><div><Button kind="main" onClick={() => void fresh()}>Show a new code</Button></div></div>}
  </Dialog>;
}

export function PhonePage() {
  const { status, go } = useApp();
  const { data: s, reload } = useData<any>("phone", ["phone", "agents"]);
  const [busy, act] = useAction(), [adding, setAdding] = useState(false), [gone, setGone] = useState<any>(null);
  if (!s) return <Page title="Phone"><p className="muted">Loading</p></Page>;
  return <Page title="Phone" about="Use LocAI from an Android phone: chat with the models on this computer, get and delete models, and see and control its screen. The models and your files stay here."
    actions={s.running && s.phones.length > 0 && <Button kind="main" onClick={() => setAdding(true)}>Add a phone</Button>}>
    <section className="card"><Switch label="Let paired phones connect" help="Off means no phone can reach LocAI. The connection is encrypted, and only phones you let in can use it." on={s.on} set={(on) => { if (!busy) void act(async () => { await call("PUT", "phone", { on }); await reload(); }); }} />
      <Problem text={s.problem} />
      {status?.secretStorage && !status.secretStorage.persistent && <p className="help">The system key store is unavailable. New pairings last until LocAI quits. After that, pair the phone again.</p>}
      {s.running && <p className="help">{status?.hardware.platform === "darwin" ? "When macOS asks, let LocAI find devices on your local network." : "When Windows asks, allow LocAI on private networks."} LocAI has to be running and the computer awake.</p>}</section>
    {s.running && s.phones.length > 0 && s.background && <section className="card"><h2>Stay reachable</h2>
      {s.background.start && <Switch label="Start LocAI when I sign in to Windows" help={s.background.start.blocked ? "Turned off in Windows' own list of startup apps. Turning it on here allows it there too." : "It starts without a window, as an icon near the clock. Agents use this switch too."} on={s.background.start.on} set={(start) => void act(async () => { await post("agents/background", { start }); await reload(); })} />}
      <Switch label="Keep the computer awake for paired phones" help="The screen can still turn off. A laptop that runs on battery sleeps as usual." on={s.awake} set={(awake) => void act(async () => { await call("PUT", "phone", { awake }); await reload(); })} /></section>}
    {s.running && (s.phones.length ? <section className="card"><h2>Paired phones</h2><ul className="rows">{s.phones.map((p: any) => <li key={p.id}><Smartphone size={18} /><div className="grow"><b>{p.name}</b><small>{p.watching ? "Using the screen now" : p.online ? "Connected" : `Last connected ${when(p.seen)}`}</small>
      <Switch label="See and control the screen" on={p.screen} set={(screen) => void act(() => patch(`phone/${p.id}`, { screen }))} />
      <Switch label="Get and delete models" on={p.models} set={(models) => void act(() => patch(`phone/${p.id}`, { models }))} /></div>
      <Icon label={`Remove ${p.name}`} onClick={() => setGone(p)}><Trash2 size={15} /></Icon></li>)}</ul></section>
      : <Empty title="No phone is paired"><p>Pair one by scanning a code with the LocAI app.</p><Button kind="main" onClick={() => setAdding(true)}>Add a phone</Button></Empty>)}
    {s.running && <section className="card"><h2>What a phone can do</h2>
      <ul className="bullets"><li>Read, write and delete your chats, and choose which model answers.</li><li>Answer yes or no when a model asks first. Models have <b>{levelName(status?.settings.access).toLowerCase() || "no access"}</b> to this computer now. <a href="#/access">Change access</a></li><li>Get new models onto this computer and delete the ones LocAI has, unless you turned that off for the phone.</li><li>See the screen and use the mouse and keyboard, if you turned that on for the phone.</li></ul>
      <p className="help">Settings, access levels and tools can't be changed from the app's chat. A phone that controls the screen can change them like anyone sitting here. Windows keeps two things to itself: its yes or no questions about administrator rights, and the sign-in screen.</p>
      {s.screenProblem && <p className="fair"><Monitor size={14} /> {s.screenProblem}</p>}</section>}
    {s.running && <section className="card"><h2>Away from home</h2>
      <Switch label="Let paired phones connect from anywhere" help="Over mobile data or any other Wi-Fi, without another app or an account. Phones you didn't let in are turned away." on={s.far.on} set={(far) => { if (!busy) void act(async () => { await call("PUT", "phone", { far }); await reload(); }); }} />
      {s.far.isNew && <p className="fair" role="status"><Globe size={14} /> This is new. It stays off until you turn it on, because you set up the phone link before it could do this.</p>}
      <Problem text={s.far.problem} />
      {s.far.on && !s.far.problem && <p className="fair" role="status"><Globe size={14} /> {s.far.ready ? "Ready. Phones can connect from anywhere." : "Looking for a relay server. This needs the internet."}</p>}
      {s.far.on && s.phones.some((p: any) => !p.far) && <p className="help">{s.phones.filter((p: any) => !p.far).map((p: any) => p.name).join(", ")}: update the app and connect once on this Wi-Fi. After that it works from anywhere.</p>}
      {s.far.on && <p className="help">The phone and this computer connect directly where the networks allow it. Otherwise the free relay servers of the open source project <a href="https://www.iroh.computer" target="_blank">iroh</a> pass the data on. They can't read it, but they see that two devices are connected, and they can be slow. Don't open a port on your router for LocAI.</p>}
      {s.away && <p className="help">This computer is also on Tailscale or a similar private network. Phones on the same one can use that too.</p>}
      <details><summary>Addresses of this computer</summary><p><code>{s.addresses.join(", ") || "Not connected to a network"}</code>, port <code>{s.port}</code></p></details></section>}
    {adding && <AddPhone far={s.far.on} asking={s.asking} pairing={s.pairing} close={() => setAdding(false)} />}
    {gone && <Confirm title={`Remove ${gone.name}?`} keep="Keep it" action="Remove" close={() => setGone(null)} run={() => del(`phone/${gone.id}`)} text="It is disconnected right away and can't connect again until you pair it again." />}
  </Page>;
}
