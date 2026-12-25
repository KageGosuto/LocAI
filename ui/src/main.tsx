import "@fontsource-variable/schibsted-grotesk/index.css";
import "@fontsource-variable/jetbrains-mono/index.css";
import "./style.css";
import { Bot, Box, Boxes, ChevronDown, Columns2, Cuboid, FileText, FolderOpen, Gamepad2, Globe, GraduationCap, Layers, ListTree, MessageSquare, PackageOpen, Palette, Power, Settings, ShieldCheck, Smartphone, Sparkles, Table2, Wrench } from "lucide-react";
import { Component, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { post, size, useData } from "./api";
import { App, Button, Icon, Toasts, toast, useAction } from "./ui";
import { ChatList, ChatPage } from "./chat";
import { FirstCheck } from "./check";
import { AgentsPage } from "./agents";
import { BrowserPage } from "./browser";
import { BlenderPage } from "./blender";
import { GodotPage } from "./godot";
import { ComparePage } from "./compare";
import { ProjectsPage } from "./projects";
import { StudyPage } from "./study";
import { CreatePage } from "./create";
import { ScenesPage } from "./scene";
import { ModelsPage } from "./models";
import { DocumentsPage } from "./documents";
import { DatasetsPage } from "./datasets";
import { RecipesPage } from "./recipes";
import { TrainPage } from "./train";
import { ExportPage } from "./export";
import { AccessPage } from "./access";
import { PhonePage } from "./phone";
import { ToolsPage } from "./tools";
import { SkillsPage } from "./skills";
import { SettingsPage } from "./settings";
import { UpdateNews } from "./updates";

const pages: [string, string, any, any][] = [
  ["chat", "Chat", MessageSquare, ChatPage], ["projects", "Projects", FolderOpen, ProjectsPage], ["create", "Create", Palette, CreatePage], ["3d", "3D", Box, ScenesPage], ["blender", "Blender", Cuboid, BlenderPage], ["godot", "Godot", Gamepad2, GodotPage], ["agents", "Agents", Bot, AgentsPage], ["browser", "Browser", Globe, BrowserPage], ["compare", "Compare", Columns2, ComparePage], ["models", "Models", Boxes, ModelsPage],
  ["documents", "Documents", FileText, DocumentsPage], ["study", "Study", Layers, StudyPage], ["datasets", "Datasets", Table2, DatasetsPage], ["recipes", "Recipes", ListTree, RecipesPage],
  ["train", "Train", GraduationCap, TrainPage], ["export", "Export", PackageOpen, ExportPage], ["skills", "Skills", Sparkles, SkillsPage], ["tools", "Tools", Wrench, ToolsPage], ["access", "Access", ShieldCheck, AccessPage], ["phone", "Phone", Smartphone, PhonePage], ["settings", "Settings", Settings, SettingsPage],
];

/** The pages for making a model of your own stay folded away until they are wanted, so that chats keep their room. */
const tuning = ["datasets", "recipes", "train", "export"];

/** The memory strip: what is taking up this computer right now, one block for each loaded model. */
function Machine({ status }: { status: any }) {
  const [, act] = useAction();
  if (!status) return null;
  const hw = status.hardware;
  const cards = hw.gpus.filter((g: any) => g.used > 0 || g.vendor === "nvidia");
  const total = cards.length ? cards.reduce((s: number, g: any) => s + g.total, 0) : hw.ram;
  const used = cards.length ? cards.reduce((s: number, g: any) => s + g.used, 0) : hw.ram - hw.ramFree;
  return <section className="machine" aria-label="This computer">
    {status.loaded.map((l: any) => <div className={`block ${l.status} ${l.busy ? "busy" : ""}`} key={l.id}><span title={l.name}>{l.name}</span><small>{l.status === "loading" ? (l.mlx && Date.now() - l.since > 20000 ? "Preparing, can take minutes" : "Loading") : l.busy ? "Answering" : "Ready"}</small><Icon label={`Unload ${l.name}`} onClick={() => act(() => post(`models/${l.id}/unload`), "Unloaded")}><Power size={14} /></Icon></div>)}
    <div className="gauge"><i style={{ height: `${Math.min(100, (used / total) * 100)}%` }} /></div>
    <div className="stats"><b>{size(used)}</b> of {size(total)} {cards.length ? "graphics memory" : "memory"} in use<br />Processor {hw.cpuLoad}%{cards[0]?.load !== undefined && <>, graphics {cards[0].load}%{cards[0].temp ? `, ${cards[0].temp}°C` : ""}</>}</div>
  </section>;
}

class Guard extends Component<{ children: ReactNode }, { error: string }> {
  state = { error: "" };
  static getDerivedStateFromError(e: Error) { return { error: e.message }; }
  render() { return this.state.error ? <main className="page"><h1>This page stopped working</h1><p>{this.state.error}</p><Button kind="main" onClick={() => this.setState({ error: "" })}>Reload the page</Button></main> : this.props.children; }
}

const parse = () => { const [p, ...a] = location.hash.slice(2).split("/"); return { page: pages.some((x) => x[0] === p) ? p : "chat", arg: a.join("/") }; };
function Root() {
  const [route, setRoute] = useState(parse);
  const { data: status, reload, error } = useData<any>("status", ["engine", "settings", "python", "models"], 4000);
  useEffect(() => { const f = () => setRoute(parse()); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  const agents = useData<any>("agents", ["agents"]).data?.agents;
  // What is waiting for the person: questions first, then reports they haven't opened.
  const news = agents?.reduce((n: number, a: any) => n + a.asking.length + a.going.filter((g: any) => g.held).length + a.unseen + a.suggested, 0) || 0;
  const go = useCallback((page: string, arg = "") => { location.hash = `/${page}${arg ? `/${arg}` : ""}`; }, []);
  const phones = useData<any>("phone", ["phone"]).data?.phones.filter((p: any) => p.online) || [];
  const theme = status?.settings.theme;
  useEffect(() => { if (theme) document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { if (error) toast(error, true); }, [error]);
  const ctx = useMemo(() => ({ status, go, arg: route.arg, reload }), [status, go, route.arg, reload]);
  const [tune, setTune] = useState(tuning.includes(route.page));
  useEffect(() => { if (tuning.includes(route.page)) setTune(true); }, [route.page]);
  // The check comes before everything else. Its result stays until the person goes on, though it is saved by then.
  const [checking, setChecking] = useState(false);
  useEffect(() => { if (status && !status.check) setChecking(true); }, [status]);
  const link = ([k, l, I]: (typeof pages)[number]) => <li key={k}><a href={`#/${k}`} aria-current={route.page === k ? "page" : undefined}><I size={17} /><span>{l}</span>{k === "agents" && news > 0 && <b className="count" aria-label={`${news} waiting for you`}>{news}</b>}{k === "phone" && phones.length > 0 && <i className="lamp" title={`Connected: ${phones.map((p: any) => p.name).join(", ")}`} />}</a></li>;
  const Now = pages.find((p) => p[0] === route.page)![3];
  if (checking || (!status && !error) || (status && !status.check)) return <App.Provider value={ctx}><div className="first">{status && <><div className="brand"><img src="/icon.png" alt="" width={26} height={26} />LocAI</div><FirstCheck done={() => setChecking(false)} /></>}</div><Toasts /></App.Provider>;
  return <App.Provider value={ctx}>
    <nav className="side">
      <div className="brand"><img src="/icon.png" alt="" width={26} height={26} />LocAI</div>
      <ul className="pages">{pages.map((p) => (p[0] === tuning[0] ? <li key="tuning"><button type="button" aria-expanded={tune} onClick={() => setTune(!tune)}><GraduationCap size={17} /><span>Fine-tuning</span><ChevronDown size={14} className={tune ? "up" : ""} /></button>{tune && <ul>{pages.filter((x) => tuning.includes(x[0])).map(link)}</ul>}</li> : tuning.includes(p[0]) ? null : link(p)))}</ul>
      {route.page === "chat" ? <ChatList /> : <div className="grow" />}
      <UpdateNews />
      <Machine status={status} />
    </nav>
    <Guard key={route.page}><Now /></Guard>
    <Toasts />
  </App.Provider>;
}
createRoot(document.getElementById("root")!).render(<Root />);
