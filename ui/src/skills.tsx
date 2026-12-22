import { Gamepad2, AppWindow, BookOpen, Braces, Briefcase, Bug, ChartColumn, CheckCheck, CookingPot, Database, Drama, FileText, FlaskConical, FolderTree, GitCommitHorizontal, Glasses, GraduationCap, Image, Languages, Layers, LayoutTemplate, Lightbulb, List, Mail, Map, Megaphone, Mic, Music, Pencil, PenLine, Plane, Plus, Scale, Search, ShieldCheck, Sparkles, Sun, Sunrise, Swords, Table2, Trash2, Users, Wallet } from "lucide-react";
import { useState } from "react";
import { base64, del, patch, post, useData } from "./api";
import { Button, Confirm, Dialog, Empty, Field, Icon, Page, Popover, Switch, Tabs, toast, useAction, useApp } from "./ui";
import { useLevel } from "./access";
import { Markdown } from "./markdown";

const art: Record<string, any> = { pen: PenLine, check: CheckCheck, mail: Mail, list: List, languages: Languages, briefcase: Briefcase, book: BookOpen, megaphone: Megaphone, mic: Mic, music: Music, search: Search, shield: ShieldCheck, scale: Scale, bulb: Lightbulb, game: Gamepad2, swords: Swords, map: Map, users: Users, sun: Sun, cap: GraduationCap, cards: Layers, glasses: Glasses, bug: Bug, flask: FlaskConical, braces: Braces, layout: LayoutTemplate, commit: GitCommitHorizontal, window: AppWindow, database: Database, chart: ChartColumn, table: Table2, folder: FolderTree, file: FileText, wallet: Wallet, plane: Plane, pot: CookingPot, sunrise: Sunrise, mask: Drama, image: Image, spark: Sparkles };
const groups = ["Yours", "Writing", "Research", "Thinking", "Learning", "Code", "Data", "Files", "Computer", "Creative", "Everyday", "Other"];
/** Each group has a color of its own, so a skill can be found by its picture. */
const hue: Record<string, number> = { Yours: 42, Writing: 215, Research: 190, Thinking: 265, Learning: 135, Code: 235, Data: 170, Files: 205, Computer: 25, Creative: 325, Everyday: 60, Other: 215 };
export const Art = ({ s }: { s: any }) => { const I = art[s.icon] || Sparkles; return <span className="art" style={{ ["--hue" as any]: hue[s.group] ?? 215 }}><I size={18} /></span>; };

function Edit({ s, close }: { s: any; close: () => void }) {
  const [v, setV] = useState({ title: s.title || "", about: s.about || "", text: s.text || "" }), [busy, act] = useAction();
  return <Dialog title={s.id ? `Edit ${s.title}` : "New skill"} close={close} foot={<Button kind="main" busy={busy} disabled={!v.title.trim() || !v.about.trim() || !v.text.trim()} onClick={() => act(async () => { await post("skills", { id: s.id, ...v }); close(); }, "Skill saved")}>Save skill</Button>}>
    {s.id && !s.own && <p className="help">Your version takes the place of LocAI's own. Remove it later to go back.</p>}
    <Field label="Name"><input value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} /></Field>
    <Field label="What it does" help="One sentence. Models read this to decide when the skill fits, so use the words you would use yourself."><input value={v.about} onChange={(e) => setV({ ...v, about: e.target.value })} /></Field>
    <Field label="Instructions" help="Write them as if you were briefing a person: the steps, what the result should contain, and what to avoid. Small models follow short ones best."><textarea rows={14} value={v.text} onChange={(e) => setV({ ...v, text: e.target.value })} /></Field>
  </Dialog>;
}

function Import({ close }: { close: () => void }) {
  const [tab, setTab] = useState("github"), [from, setFrom] = useState(""), [list, setList] = useState<any>(null), [picked, setPicked] = useState<string[]>([]), [busy, act] = useAction();
  const done = (r: any) => { if (r.choose) { setList(r); setPicked([]); } else { toast(`Added ${r.added.join(", ")}`); close(); } };
  const bring = (b: any) => act(async () => done(await post("skills-import", b)));
  return <Dialog title="Add skills" close={close} foot={tab !== "file" && <Button kind="main" busy={busy} disabled={!from.trim() || (!!list && !picked.length)} onClick={() => bring(tab === "github" ? { github: from, choice: picked } : { folder: from })}>{list ? "Add the ticked skills" : tab === "github" ? "Look for skills" : "Add skills"}</Button>}>
    <p>Skills made for other apps work here too, as long as they are folders with a file called SKILL.md.</p>
    <Tabs value={tab} set={(t) => { setTab(t); setFrom(""); setList(null); }} items={[["github", "GitHub"], ["file", "Zip file"], ["folder", "Folder"]]} />
    {tab === "github" && <><Field label="Repository" help="Such as owner/name, or a link to a folder in it"><input value={from} onChange={(e) => { setFrom(e.target.value); setList(null); }} /></Field>
      {list && <fieldset><legend>{list.choose.length} skills found</legend>{list.license ? <p className="help">License: {list.license}</p> : <p className="help">This repository names no license.</p>}<div className="picks">{list.choose.map((c: any) => <Switch key={c.path} label={c.name} help={c.path} on={picked.includes(c.path)} set={(b) => setPicked(b ? [...picked, c.path] : picked.filter((x) => x !== c.path))} />)}</div></fieldset>}</>}
    {tab === "file" && <label className="btn">Choose a zip file<input type="file" hidden accept=".zip,.skill" onChange={(e) => { const f = e.target.files?.[0]; if (f) void act(async () => done(await post("skills-import", { name: f.name, data: await base64(f) }))); e.target.value = ""; }} /></label>}
    {tab === "folder" && <Field label="Folder path"><input value={from} onChange={(e) => setFrom(e.target.value)} /></Field>}
    <p className="fair">A skill tells your models what to do, so add only skills from people you trust. Scripts in a skill can run only while models have the whole computer.</p>
  </Dialog>;
}

export function SkillsPage() {
  const { status, go } = useApp();
  const { data } = useData<any[]>("skills", ["skills"]), { save } = useLevel();
  const [q, setQ] = useState(""), [open, setOpen] = useState<any>(null), [edit, setEdit] = useState<any>(null), [bring, setBring] = useState(false), [gone, setGone] = useState<any>(null), [, act] = useAction();
  if (!data || !status) return null;
  const hits = data.filter((s) => `${s.title} ${s.about} ${s.words.join(" ")}`.toLowerCase().includes(q.toLowerCase()));
  const now = open && data.find((s) => s.id === open);
  return <Page title="Skills" about="Instructions for jobs you do often. Pick one in a chat, or let your models open the right one themselves." actions={<><Button onClick={() => setBring(true)}>Add skills</Button><Button kind="main" onClick={() => setEdit({})}><Plus size={15} />New skill</Button></>}>
    <Switch label="Models may open a skill that fits the message" help="Turn this off to use skills only when you pick them." on={status.settings.autoSkills} set={(autoSkills) => void save({ autoSkills })} />
    <div className="row filters"><input type="search" aria-label="Find a skill" placeholder="Find a skill" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    {!hits.length && <Empty title="No skill matches"><p>Try another word, or write one yourself.</p></Empty>}
    {groups.map((g) => { const list = hits.filter((s) => (groups.includes(s.group) ? s.group : "Other") === g); return list.length > 0 && <section key={g}><h2>{g}</h2><ul className="skills">{list.map((s) => <li key={s.id} className={s.on ? "" : "off"}><button type="button" onClick={() => setOpen(s.id)}><Art s={s} /><span><b>{s.title}</b><small>{s.about}</small></span></button></li>)}</ul></section>; })}
    {now && <Dialog title={now.title} close={() => setOpen(null)} foot={<><Button onClick={() => { setEdit(now); setOpen(null); }}><Pencil size={14} />Edit</Button>{now.own && <Button onClick={() => { setGone(now); setOpen(null); }}><Trash2 size={14} />{now.edited ? "Go back to the original" : "Remove"}</Button>}<Button kind="main" disabled={!now.on} onClick={() => { sessionStorage.setItem("skill", now.id); go("chat"); }}>Use in a new chat</Button></>}>
      <p>{now.about}</p><Switch label="Use this skill" on={now.on} set={(on) => void act(() => patch(`skills/${now.id}`, { on }))} />
      <div className="recipe"><Markdown text={now.text} /></div>{now.files.length > 0 && <p className="help">Other files: {now.files.join(", ")}</p>}</Dialog>}
    {edit && <Edit s={edit} close={() => setEdit(null)} />}{bring && <Import close={() => setBring(false)} />}
    {gone && <Confirm title={gone.edited ? `Go back to LocAI's ${gone.title}?` : `Remove ${gone.title}?`} text={gone.edited ? "Your changes to it are deleted." : "The skill and its files are deleted from LocAI."} action={gone.edited ? "Go back" : "Remove skill"} close={() => setGone(null)} run={() => del(`skills/${gone.id}`)} />}
  </Page>;
}

/** The skill picker in the message box. typed is what comes after a slash at the start of the message. */
export function useSkillPick(typed: string | null, add: (s: any) => void) {
  const { data } = useData<any[]>("skills", ["skills"]), [at, setAt] = useState(0);
  // Names that begin with what was typed come first.
  const rank = (s: any) => (`${s.id} ${s.title}`.toLowerCase().startsWith((typed || "").toLowerCase()) ? 2 : new RegExp(`\\b${(typed || "").replace(/\W/g, "")}`, "i").test(s.title) ? 1 : 0);
  const list = typed === null ? [] : (data || []).filter((s) => s.on && `${s.id} ${s.title}`.toLowerCase().includes(typed.toLowerCase())).sort((a, b) => rank(b) - rank(a)).slice(0, 7), now = Math.min(at, list.length - 1);
  return {
    all: data || [],
    /** Handles the arrow keys, Enter and Tab while the list is open. */
    key: (e: React.KeyboardEvent) => {
      if (!list.length || !["ArrowDown", "ArrowUp", "Enter", "Tab"].includes(e.key) || e.shiftKey) return false;
      e.preventDefault();
      if (e.key.startsWith("Arrow")) setAt((now + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length); else { add(list[now]); setAt(0); }
      return true;
    },
    menu: list.length > 0 && <div className="slash" role="listbox" aria-label="Skills">{list.map((s, i) => <button key={s.id} type="button" role="option" aria-selected={i === now} onMouseDown={(e) => { e.preventDefault(); add(s); setAt(0); }}><Art s={s} /><span><b>{s.title}</b><small>{s.about}</small></span></button>)}</div>,
  };
}
export function SkillButton({ all, add }: { all: any[]; add: (s: any) => void }) {
  const [q, setQ] = useState("");
  return <Popover className="up" button={(open, is) => <Icon label="Use a skill" aria-expanded={is} onClick={() => { setQ(""); open(); }}><Sparkles size={17} /></Icon>}>{(close) => <><input autoFocus type="search" aria-label="Find a skill" placeholder="Find a skill" value={q} onChange={(e) => setQ(e.target.value)} /><div className="slash plain">{all.filter((s) => s.on && `${s.title} ${s.about}`.toLowerCase().includes(q.toLowerCase())).map((s) => <button key={s.id} type="button" onClick={() => { add(s); close(); }}><Art s={s} /><span><b>{s.title}</b><small>{s.about}</small></span></button>)}</div><p className="help">You can also type / in the message box.</p></>}</Popover>;
}
