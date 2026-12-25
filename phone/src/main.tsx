import "./bridge";
import "@fontsource-variable/schibsted-grotesk/index.css";
import "@fontsource-variable/jetbrains-mono/index.css";
import "../../ui/src/style.css";
import "./phone.css";
import { Boxes, Eye, Menu, MonitorSmartphone, Plus, QrCode, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { onEvent, useData } from "../../ui/src/api";
import { ChatList, ChatPage } from "../../ui/src/chat";
import { App, Button, Confirm, Icon, Problem, Switch, Toasts, toast } from "../../ui/src/ui";
import { onNative, tell, type Hello } from "./bridge";
import { ModelsScreen } from "./models";
import { ScreenPage } from "./screen";
import { AppUpdate } from "./update";
import { news, WatchPage, type Watched } from "./watch";

interface Own { can: boolean; on: boolean; updates: boolean }

/** Shown until the phone is paired with a computer. */
function Pair() {
  const [step, setStep] = useState<{ code?: string; name?: string; busy?: boolean; error?: string }>({}), [text, setText] = useState("");
  useEffect(() => onNative((m) => {
    if (m.t === "scanned") tell({ t: "pair", link: m.link });
    if (m.t === "pairing") setStep({ busy: true, code: m.code, name: m.name });
    if (m.t === "pair-failed") setStep({ error: m.why });
  }), []);
  if (step.busy) return <main className="welcome"><h1>{step.code ? `Say yes on ${step.name}` : "Looking for the computer"}</h1>{step.code ? <><p>LocAI on the computer now asks whether to let this phone in. Check that it shows this number:</p><p className="pair-code">{step.code.slice(0, 3)} {step.code.slice(3)}</p></> : <span className="spin" />}
    <Button onClick={() => { tell({ t: "pair-stop" }); setStep({}); }}>Cancel</Button></main>;
  return <main className="welcome"><AppUpdate /><img src="./icon.png" alt="" width={64} height={64} /><h1>Connect to LocAI on your computer</h1>
    <ol className="numbered"><li>Connect this phone to the internet, or to the same Wi-Fi as the computer.</li><li>In LocAI on the computer, open <b>Phone</b>, turn on the link and choose <b>Add a phone</b>.</li><li>Scan the code it shows.</li></ol>
    <Problem text={step.error} />
    <Button kind="main" onClick={() => { setStep({}); tell({ t: "scan" }); }}><QrCode size={18} />Scan the code</Button>
    <details><summary>Can't scan? Paste the code as text</summary><form onSubmit={(e) => { e.preventDefault(); if (text.trim()) tell({ t: "pair", link: text.trim() }); }}><textarea rows={4} aria-label="Code as text" value={text} onChange={(e) => setText(e.target.value)} placeholder="LOCAI1." autoCapitalize="off" spellCheck={false} /><Button type="submit" disabled={!text.trim()}>Connect</Button></form></details></main>;
}

function Drawer({ list, hello, close, lock, forget }: { list: Watched[]; hello: Hello; close: () => void; lock: Own; forget: () => void }) {
  return <><div className="shade" onClick={close} /><nav className="side drawer" aria-label="Chats" onClick={(e) => { if ((e.target as Element).closest(".chats a, .chats > .row > .icon, .programs a, .manage a")) close(); }}>
    <div className="row between brand"><span className="row"><img src="./icon.png" alt="" width={26} height={26} />{hello.name}</span><Icon label="Close" onClick={close}><X size={19} /></Icon></div>
    {list.length > 0 && <div className="programs">{list.map((p) => <a key={p.id} href={`#/watch/${p.id}`}><Eye size={18} /><span><b>{p.name}</b><small>{news(p)}</small></span></a>)}</div>}
    <div className="programs manage"><a href="#/models"><Boxes size={18} /><span><b>Models</b><small>Get new ones or delete some</small></span></a></div>
    <ChatList />
    <div className="own">{lock.can && <Switch label="Ask for fingerprint or PIN" help="Each time the app opens" on={lock.on} set={(on) => tell({ t: "lock", on })} />}<Switch label="Look for new versions of this app" help="On LocAI's page on GitHub, when the app opens" on={lock.updates} set={(on) => tell({ t: "updates", on })} /><Button kind="quiet" onClick={forget}>Disconnect from this computer</Button></div>
  </nav></>;
}

function Home({ hello, lock }: { hello: Hello; lock: Own }) {
  const parse = () => ({ page: location.hash === "#/screen" ? "screen" : /^#\/models(\/|$)/.test(location.hash) ? "models" : location.hash.startsWith("#/watch/") ? "watch" : "chat", program: location.hash.slice(8), arg: location.hash.startsWith("#/chat/") ? location.hash.slice(7) : location.hash.startsWith("#/models/") ? location.hash.slice(9) : "" });
  const [route, setRoute] = useState(parse), [menu, setMenu] = useState(false), [leave, setLeave] = useState(false);
  const { data: status, reload } = useData<any>("status", ["engine", "settings", "models"], 10000);
  useEffect(() => { const f = () => setRoute(parse()); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  const here: string[] = status?.programs || [], { data: all } = useData<Watched[]>(here.length ? "programs" : null, here), list = (all || []).filter((p) => here.includes(p.id));
  const go = useCallback((page: string, arg = "") => { if (page === "chat" || page === "screen" || page === "watch" || page === "models") location.hash = `/${page}${arg ? `/${arg}` : ""}`; else if (page === "create" || (page === "settings" && arg === "engine")) location.hash = `/models/${page === "create" ? arg : ""}`; else toast("Do this in LocAI on the computer."); }, []);
  const back = useRef(() => {});
  back.current = () => { const d = [...document.querySelectorAll("dialog[open]")].at(-1); if (leave) setLeave(false); else if (d) d.dispatchEvent(new Event("cancel", { cancelable: true })); else if (menu) setMenu(false); else if (route.page !== "chat") go("chat"); else if (route.arg) go("chat"); else tell({ t: "leave" }); };
  useEffect(() => onNative((m) => { if (m.t === "back") back.current(); }), []);
  const ctx = useMemo(() => ({ status, go, arg: route.arg, reload }), [status, go, route.arg, reload]);
  return <App.Provider value={ctx}>
    {route.page === "screen" ? <ScreenPage name={hello.name} close={() => go("chat")} /> : route.page === "watch" ? <WatchPage key={route.program} id={route.program} close={() => go("chat")} open={(c) => go("chat", c)} /> : route.page === "models" ? <ModelsScreen hello={hello} close={() => go("chat")} /> : <div className="phone-home">
      <header className="phone-bar"><Icon label="Chats" onClick={() => setMenu(true)}><Menu size={21} /></Icon><b className="grow">{hello.name}</b>
        <button type="button" className="btn" onClick={() => (hello.screen && !hello.screenProblem ? go("screen") : toast(hello.screenProblem || "Turn on screen control for this phone in LocAI on the computer, on the Phone page.", true))}><MonitorSmartphone size={17} />Screen</button>
        <Icon label="New chat" onClick={() => go("chat")}><Plus size={21} /></Icon></header>
      <div className="phone-main"><AppUpdate />{list.filter((p) => p.working).map((p) => <button type="button" className="live-now" key={p.id} onClick={() => go("watch", p.id)}><Eye size={17} /><span className="grow"><b>{p.name}</b><small>{news(p)}</small></span>Watch</button>)}<ChatPage /></div></div>}
    {menu && <Drawer list={list} hello={hello} lock={lock} close={() => setMenu(false)} forget={() => { setMenu(false); setLeave(true); }} />}
    {leave && <Confirm title={`Disconnect from ${hello.name}?`} keep="Stay connected" action="Disconnect" close={() => setLeave(false)} run={async () => tell({ t: "forget" })} text="The phone forgets this computer. To use it again, pair it with a new code. Your chats stay on the computer." />}
  </App.Provider>;
}

function Root() {
  const [paired, setPaired] = useState<boolean | null>(null), [name, setName] = useState(""), [hello, setHello] = useState<Hello | null>(null), [down, setDown] = useState(""), [removed, setRemoved] = useState(false), [lock, setLock] = useState<Own>({ can: false, on: false, updates: true });
  const again = useRef(0), tries = useRef(0);
  const connect = useCallback(() => { clearTimeout(again.current); again.current = 0; tell({ t: "connect" }); }, []);
  useEffect(() => {
    const off = onNative((m) => {
      if (m.t === "state") { setPaired(m.paired); setName(m.name || ""); setLock({ can: m.canLock, on: m.lock, updates: m.updates !== false }); if (m.paired) connect(); else { setHello(null); setDown(""); setRemoved(false); location.hash = ""; } }
      if (m.t === "linked") { tries.current = 0; setDown(""); setRemoved(false); setHello(m.hello); }
      if (m.t === "down" && m.unpaired) { clearTimeout(again.current); setDown(m.why); setRemoved(true); setHello(null); }
      // The stream of news from the computer ended: find out why, unless the next try is already set.
      if (m.t === "dropped" && !again.current) connect();
      if (m.t === "down" && !m.unpaired) { clearTimeout(again.current); setDown(m.why); again.current = window.setTimeout(connect, Math.min(30000, 2000 * 2 ** tries.current++)); }
      if (m.t === "resume") { tries.current = 0; connect(); }
      if (m.t === "toast") toast(m.text, m.bad);
    });
    tell({ t: "state" });
    return off;
  }, [connect]);
  // Whether the phone may use the screen can change on the computer at any time.
  useEffect(() => (hello ? onEvent((t) => { if (t === "phone") connect(); }) : undefined), [!!hello, connect]);
  if (paired === null) return null;
  return <>{!paired ? <Pair /> : hello ? <Home key={name} hello={hello} lock={lock} /> : removed ? <main className="welcome"><AppUpdate /><h1>{name} no longer knows this phone</h1><p>It was removed on the computer. To use it again, pair it with a new code.</p><Button kind="main" onClick={() => tell({ t: "forget" })}>Pair again</Button></main> : <main className="welcome"><AppUpdate /><h1>{down ? `Can't reach ${name}` : `Connecting to ${name}`}</h1>{down ? <><p>{down}</p><ul className="bullets"><li>The computer is on and LocAI is running.</li><li>Both have internet, or are on the same Wi-Fi.</li><li>The phone link is on, on LocAI's Phone page.</li></ul><Button kind="main" onClick={connect}>Try again</Button><Button kind="quiet" onClick={() => tell({ t: "forget" })}>Pair again with a new code</Button></> : <span className="spin" />}</main>}
    {hello && down && <div className="offline" role="status"><span className="spin" />Connecting to {name} again<Button onClick={connect}>Try now</Button></div>}<Toasts /></>;
}
createRoot(document.getElementById("root")!).render(<Root />);
