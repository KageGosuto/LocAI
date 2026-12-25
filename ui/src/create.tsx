import { Download, ImagePlus, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { base64, del, onEvent, onPhone, get, post, size, span, useData, when } from "./api";
import { Light } from "./check";
import { Listen } from "./listen";
import { Downloads } from "./models";
import { Bar, Button, Confirm, Dialog, Empty, Field, Icon, JobLog, Num, Page, Problem, Tabs, toast, useAction, useApp } from "./ui";

export type Kind = "image" | "video" | "speech" | "music" | "sound" | "listen";
export const words: Record<Kind, { tab: string; ask: string; hint: string; go: string; none: string }> = {
  image: { tab: "Pictures", ask: "What should the picture show?", hint: "A lighthouse on a green cliff at dusk, painted in watercolor", go: "Make picture", none: "No pictures yet" },
  video: { tab: "Video", ask: "What should happen in the clip?", hint: "Waves roll onto an empty beach while the camera slowly pulls back", go: "Make video", none: "No clips yet" },
  speech: { tab: "Speech", ask: "Words to speak", hint: "Good morning. Here is the plan for today.", go: "Speak it", none: "Nothing spoken yet" },
  music: { tab: "Music", ask: "What should it sound like?", hint: "Slow, warm piano with soft strings, 70 beats per minute", go: "Make music", none: "No music yet" },
  sound: { tab: "Sound effects", ask: "What sound do you need?", hint: "Heavy rain on a tin roof with distant thunder", go: "Make sound", none: "No sounds yet" },
  listen: { tab: "Speech to text", ask: "", hint: "", go: "", none: "" },
};
export const kindsList = Object.keys(words) as Kind[];
const fileName = (c: any) => `${c.prompt.replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 50) || "LocAI"}${c.file.match(/\.\w+$/)![0]}`;

/** Turns any picture the window can show into a PNG of a sensible size, which is what the models read. */
async function asPng(f: Blob) {
  const img = await createImageBitmap(f).catch(() => { throw new Error("That file isn't a picture LocAI can open."); });
  const k = Math.min(1, 1536 / Math.max(img.width, img.height)), c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
  if (!blob) throw new Error("That picture couldn't be read.");
  return base64(blob);
}

function Player({ c }: { c: any }) {
  return c.kind === "image" ? <img src={c.url} alt={c.prompt} loading="lazy" /> : c.kind === "video" ? <video src={c.url} controls loop preload="metadata" aria-label={c.prompt} /> : <audio src={c.url} controls preload="metadata" aria-label={c.prompt} />;
}

const order = ["good", "fair", "poor"];
const sorts: Record<string, [string, (a: any, b: any) => number]> = {
  best: ["Best for this PC first", (a, b) => order.indexOf(a.suits.level) - order.indexOf(b.suits.level) || Number(!!b.tested) - Number(!!a.tested)],
  small: ["Smallest first", (a, b) => a.size - b.size],
  free: ["Freest license first", (a, b) => uses.indexOf(a.terms.use) - uses.indexOf(b.terms.use)],
  name: ["By name", (a, b) => a.name.localeCompare(b.name)],
};
const uses = ["free", "credit", "limits", "personal", "unclear"];

export function Models({ kind, data, reload }: { kind: Kind; data: any; reload: () => void }) {
  const [busy, act] = useAction();
  const [gone, setGone] = useState<any>(null), [q, setQ] = useState(""), [sort, setSort] = useState("best"), [only, setOnly] = useState("");
  const all = data.makers.filter((m: any) => m.kind === kind), program = all[0].program, p = data.programs[program];
  const fits = (m: any) => q.toLowerCase().split(/\s+/).every((w) => `${m.name} ${m.by} ${m.about} ${m.terms.title} ${m.terms.name} ${m.suits.word}`.toLowerCase().includes(w)) && (!only || (only === "business" ? ["free", "credit", "limits"].includes(m.terms.use) : m.suits.level === only));
  const have = (m: any) => m.here || !!m.download, first = !all.some(have);
  const list = all.filter(fits).sort((a: any, b: any) => Number(have(b)) - Number(have(a)) || sorts[sort][1](a, b)), others = data.others.filter((m: any) => m.kind === kind && fits(m));
  const terms = (m: any) => <small className="terms tip" tabIndex={0}>{m.terms.title}<span className="tag">{m.terms.name}</span><span role="tooltip">{m.terms.means}{m.page && " This is a short summary. The full terms are on the model's page."}</span></small>;
  const by = (m: any) => <>By {m.by}{m.page && <>, <a href={m.page} target="_blank" rel="noreferrer" aria-label={`Page of ${m.name}`}>see its page</a></>}.</>;
  return <section className="card"><h2>Models for {words[kind].tab.toLowerCase()}</h2>
    <p className="help">The light says how a model would do on this PC. {onPhone ? "Tap it to see why, and tap the license to see what it lets you do." : "Point at it to see why, and point at the license to see what it lets you do."} {data.none[kind]}</p>
    <div className="row wrap filters"><input type="search" aria-label="Find a model" placeholder="Find a model or a maker" value={q} onChange={(e) => setQ(e.target.value)} />
      <select aria-label="Show" value={only} onChange={(e) => setOnly(e.target.value)}><option value="">All models</option><option value="good">Green: works well</option><option value="fair">Yellow: works with trouble</option><option value="poor">Red: won't work here</option><option value="business">Business use allowed</option></select>
      <select aria-label="Order" value={sort} onChange={(e) => setSort(e.target.value)}>{Object.entries(sorts).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></div>
    <Downloads only={all.map((m: any) => m.download).filter(Boolean)} />
    {p.job?.status === "running" && <div><div className="row between"><b>{p.installed ? "Updating" : "Installing"} {p.name}</b><small>{p.job.state.phase}{p.job.state.total ? `, ${size(p.job.state.received || 1)} of ${size(p.job.state.total)}` : ""}</small></div><Bar value={p.job.state.received || 0} total={p.job.state.total || 0} /></div>}
    {!p.installed && p.job?.status === "failed" && <Problem text={p.job.error} />}
    {!p.installed && p.job?.status !== "running" && all.some(have) && <div className="row wrap"><span className="grow">{p.name} still needs to be installed.</span><Button busy={busy} onClick={() => act(async () => { await post(`create/programs/${program}`); reload(); })}>Install it</Button></div>}
    {p.installed?.old && p.job?.status !== "running" && <div className="row wrap"><span className="grow">{p.name} has to be updated for the newer models.</span><Button busy={busy} onClick={() => act(async () => { await post(`create/programs/${program}`); reload(); })}>Update it</Button></div>}
    <ul className="rows tight models">{list.map((m: any) => <li key={m.id}><Light s={m.suits} /><div className="grow"><b>{m.name}</b>{m.ready && <span className="tag">Ready</span>}{m.only ? <span className="tag">Changes a picture</span> : m.from && <span className="tag">Can start from a picture</span>}{!m.tested && <span className="tag" title="LocAI knows how to run it, but nobody has tried it in LocAI yet.">Not tested yet</span>}
      {terms(m)}<small>{m.about}</small><small>{by(m)} {m.needs}.</small></div>
      {!m.here && !m.download && m.left < m.size && <small>{size(m.left)} left to get</small>}<span>{size(m.size)}</span>
      {m.download ? <small>Downloading</small> : !m.here ? <Button kind={first && m === list[0] && m.suits.level !== "poor" ? "main" : ""} disabled={busy} aria-label={`Get ${m.name}`} onClick={() => act(async () => { await post(`create/makers/${m.id}`); reload(); }, "Download started")}>Get</Button>
        : <Icon label={`Delete ${m.name}`} onClick={() => setGone(m)}><Trash2 size={16} /></Icon>}</li>)}
      {others.map((m: any) => <li key={m.id}><Light s={m.suits} /><div className="grow"><b>{m.name}</b>{terms(m)}{m.about && <small>{m.about}</small>}<small>{by(m)}</small></div></li>)}</ul>
    {!list.length && !others.length && <Empty title="No model fits that" />}
    <p className="help">Downloads come from Hugging Face. They run with <a href={p.page} target="_blank" rel="noreferrer">{p.name}</a> ({p.license} license){program === "audio" && <>, and speech also uses <a href="https://github.com/espeak-ng/espeak-ng" target="_blank" rel="noreferrer">eSpeak NG</a> (GPL-3.0 license)</>}. LocAI gets those the first time.</p>
    {gone && <Confirm title={`Delete ${gone.name}?`} text="It is removed from this computer. Parts that another model needs stay, and so does everything you made with it." action="Delete model" close={() => setGone(null)} run={async () => { await del(`create/makers/${gone.id}`); reload(); }} />}
  </section>;
}

/** What is being made now, and what went wrong last. */
function Working({ kind }: { kind: Kind }) {
  const { data, reload } = useData<any[]>("jobs?kind=create", ["jobs"]);
  const [, act] = useAction();
  const [now, setNow] = useState(Date.now());
  const list = (data || []).filter((j) => j.config.kind === kind), live = list.some((j) => j.status === "running");
  useEffect(() => { if (!live) return; const t = setInterval(() => { setNow(Date.now()); void reload(); }, 1000); return () => clearInterval(t); }, [live, reload]);
  if (!list.length) return null;
  return <section className="downloads" aria-label="Being made">{list.map((j) => <div className="line" key={j.id}><div className="grow"><div className="row between"><b className="clip">{j.name}</b>{j.status === "running" && <small>{j.state.phase}{j.state.of ? `, step ${j.state.at} of ${j.state.of}` : ""}, {span(Math.max(0, (now - j.created) / 1000))}</small>}</div>
    {j.status === "running" && (j.state.of ? <Bar value={j.state.at} total={j.state.of} /> : <p className="wait"><span className="spin" />{j.state.phase === "Loading the model" ? "This part has no progress to show" : j.state.phase}</p>)}
    <Problem text={j.error} />{j.status === "failed" && <JobLog id={j.id} />}</div>
    {j.status === "running" ? <Button onClick={() => act(() => post(`jobs/${j.id}/stop`))}>Stop</Button> : <Icon label="Clear" onClick={() => act(async () => { await del(`jobs/${j.id}`); await reload(); })}><X size={16} /></Icon>}</div>)}</section>;
}

const facts = (c: any): [string, string][] => {
  const o = c.options;
  return ([["Model", c.name], ["Size", o.width && `${o.width} by ${o.height}`], ["Length", o.seconds && `${o.seconds} s`], ["Voice", o.voiceName || o.style], ["Language", o.languageName], ["Speed", o.speed && `${o.speed}`], ["Seed", o.seed !== undefined && String(o.seed)], ["Took", span(c.ms / 1000)], ["Made", when(c.created)]] as [string, any][]).filter((x) => x[1]);
};

export function CreatePage() {
  const { arg, go } = useApp();
  const kind = (kindsList.includes(arg as Kind) ? arg : "image") as Kind, w = words[kind];
  const [quick, setQuick] = useState(0);
  const { data, error, reload } = useData<any>("create", ["create", "downloads", "jobs"], quick);
  const [made, setMade] = useState<any[] | null>(null), [more, setMore] = useState(false);
  const [forms, setForms] = useState<Record<string, any>>({}), f = forms[kind] || {}, set = (b: any) => setForms((x) => ({ ...x, [kind]: { ...x[kind], ...b } }));
  const [open, setOpen] = useState<any>(null), [gone, setGone] = useState<any>(null);
  const [busy, act] = useAction();
  const chooser = useRef<HTMLInputElement>(null);
  useEffect(() => { setQuick(data && Object.values<any>(data.programs).some((p) => p.job?.status === "running") ? 1200 : 0); }, [data]);
  useEffect(() => {
    let live = true;
    setMade(null);
    const load = () => get<any[]>(`creations?kind=${kind}`).then((l) => { if (live) { setMade(l); setMore(l.length === 40); } }).catch(() => {});
    void load();
    const off = onEvent((t) => { if (t === "creations") void load(); });
    return () => { live = false; off(); };
  }, [kind]);

  const ready = data?.makers.filter((m: any) => m.kind === kind && m.ready && (!f.start || m.from)) || [];
  const m = ready.find((x: any) => x.id === f.maker) || ready.find((x: any) => x.usual) || ready.find((x: any) => !x.only) || ready[0];
  const anyReady = data?.makers.some((x: any) => x.kind === kind && x.ready);
  const canStart = data?.makers.some((x: any) => x.kind === kind && x.ready && x.from);
  // A smaller picture is the kinder first try on a computer that will be slow.
  const detail = m?.fullSize ? "normal" : f.detail || (m?.suits.level === "good" ? "normal" : "low"), seconds = Math.min(m?.longest || Infinity, Math.max(m?.shortest || 0, f.seconds ?? (kind === "music" ? 60 : kind === "video" ? 3 : 8)));
  const last = made?.find((c) => c.maker === m?.id);
  const pick = (list: FileList | null) => { const x = list?.[0]; if (x) void act(async () => { const data = await asPng(x); set({ start: { data, url: `data:image/png;base64,${data}` } }); }); };
  // A voice or a language that was chosen for another model may not exist in this one.
  const voice = m?.voices?.some((v: any) => v.id === f.voice) ? f.voice : m?.voices?.[0].id, tongue = m?.tongues?.some((t: any) => t[0] === f.language) ? f.language : m?.language || m?.tongues?.[0][0];
  const send = () => act(async () => {
    await post("create", { kind, maker: m.id, prompt: f.prompt, shape: f.shape || (kind === "video" ? "wide" : "square"), detail, seconds, voice, language: tongue, speed: f.speed ?? 1, style: f.style, lyrics: f.lyrics, seed: f.seed === "" ? undefined : f.seed, source: f.start?.id, picture: f.start?.data });
    reload();
  });
  const reuse = (c: any) => { const o = c.options; setForms((x) => ({ ...x, [c.kind]: { prompt: c.prompt, maker: c.maker, shape: o.shape, detail: o.detail, seconds: o.seconds, voice: o.voice, speed: o.speed, language: o.language, style: o.style, lyrics: o.lyrics, seed: o.seed } })); setOpen(null); if (o.edited) toast("Choose the picture to start from again"); };
  const startFrom = (c: any, to: Kind) => { setForms((x) => ({ ...x, [to]: { ...x[to], start: { id: c.id, url: c.url } } })); setOpen(null); go("create", to); };
  const can = (k: Kind) => data?.makers.some((x: any) => x.kind === k && x.ready && x.from);
  const groups = new Map<string, any[]>();
  for (const v of m?.voices || []) { const g = v.name.includes(",") ? v.name.split(",")[0] : ""; groups.set(g, [...(groups.get(g) || []), v]); }
  const language = m?.tongues && <Field label="Language"><select value={tongue} onChange={(e) => set({ language: e.target.value })}>{m.tongues.map(([k, l]: [string, string]) => <option key={k} value={k}>{l}</option>)}</select></Field>;

  return <Page title="Create" about="Make pictures, video, speech, music and sound effects, or turn speech into text. It all happens on this computer, and nothing you write, say or make leaves it.">
    <Tabs value={kind} set={(k) => go("create", k)} items={kindsList.map((k) => [k, words[k].tab])} />
    <Problem text={error} />
    {data && !anyReady && <><Empty title="Get a model to start"><p>{kind === "video" ? "Video is the hardest thing here. Clips are short, and without a graphics card they can take hours." : "Each one says what it needs before you download it."}</p></Empty><Models key={kind} kind={kind} data={data} reload={reload} /></>}
    {anyReady && kind === "listen" && <><Listen model={m?.id || ""} language={tongue} />{(ready.length > 1 || language) && <div className="grid2">{ready.length > 1 && <Field label="Model"><select value={m?.id} onChange={(e) => set({ maker: e.target.value })}>{ready.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}{language}</div>}</>}
    {anyReady && kind !== "listen" && <form className="card" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {canStart && <div>{f.start ? <div className="row"><img className="start" src={f.start.url} alt="Picture to start from" /><span className="grow">{kind === "image" ? "Say what should change in this picture." : "Say what should move in this picture."}</span><Icon label="Remove the picture" onClick={() => set({ start: undefined })}><X size={16} /></Icon></div>
        : <><Button busy={busy} onClick={() => chooser.current?.click()}><ImagePlus size={16} />{kind === "image" ? "Change a picture" : "Start from a picture"}</Button><input ref={chooser} type="file" accept="image/*" hidden aria-label="Picture to start from" onChange={(e) => { pick(e.target.files); e.target.value = ""; }} /></>}</div>}
      <Field label={f.start ? "What should happen to it?" : w.ask}><textarea rows={kind === "speech" ? 5 : 3} value={f.prompt || ""} placeholder={w.hint} onChange={(e) => set({ prompt: e.target.value })} /></Field>
      {m?.sings && <Field label="Lyrics (optional)" help="Leave this empty for music without singing. Lines such as [Verse] and [Chorus] mark the parts."><textarea rows={4} value={f.lyrics || ""} onChange={(e) => set({ lyrics: e.target.value })} /></Field>}
      {m?.describe && <Field label="What the voice sounds like" help="Age, mood, pace and accent all help."><input value={f.style || ""} placeholder="A clear, friendly voice at an easy pace" onChange={(e) => set({ style: e.target.value })} /></Field>}
      <div className="grid3">
        <Field label="Model"><select value={m?.id} onChange={(e) => set({ maker: e.target.value })}>{ready.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        {(kind === "image" || kind === "video") && <>{!f.start && !m?.square && <Field label="Shape"><select value={f.shape || (kind === "video" ? "wide" : "square")} onChange={(e) => set({ shape: e.target.value })}><option value="square">Square</option><option value="wide">Wide</option><option value="tall">Tall</option></select></Field>}
          {!m?.fullSize && <Field label="Detail"><select value={detail} onChange={(e) => set({ detail: e.target.value })}><option value="low">Low, quickest</option><option value="normal">Normal</option>{kind === "image" && <option value="high">High, slowest</option>}</select></Field>}</>}
        {(kind === "video" || kind === "music" || kind === "sound") && <Field label="Seconds"><Num value={seconds} min={kind === "music" ? 10 : m?.shortest || 1} max={m?.longest} set={(v) => set({ seconds: v })} /></Field>}
        {m?.voices && <Field label="Voice"><select value={voice} onChange={(e) => set({ voice: e.target.value })}>{[...groups].map(([g, list]) => { const all = list.map((v) => <option key={v.id} value={v.id}>{v.name}</option>); return g ? <optgroup key={g} label={g}>{all}</optgroup> : all; })}</select></Field>}
        {language}
        {m?.paced && <Field label="Speed"><Num value={f.speed ?? 1} step={0.1} min={0.5} max={2} set={(v) => set({ speed: v })} /></Field>}
        {m?.seeded && <Field label="Seed (optional)"><input type="number" min={0} placeholder="Random" value={f.seed ?? ""} onChange={(e) => set({ seed: e.target.value === "" ? "" : e.target.valueAsNumber })} /></Field>}
      </div>
      <div className="row wrap"><Button kind="main" type="submit" busy={busy} disabled={!f.prompt?.trim() || !m || (m.only && !f.start)}>{f.start && kind === "image" ? "Change picture" : w.go}</Button>
        <small className={last ? "" : m?.suits.level}>{m?.only && !f.start ? `${m.name} works from a picture. Choose one above first.` : last ? `The last one with this model took ${span(last.ms / 1000)}.` : m?.suits.text}</small></div>
    </form>}
    <Working kind={kind} />
    {anyReady && kind !== "listen" && made?.length === 0 && <Empty title={w.none}><p>What you make here, or ask for in a chat, is kept in this list.</p></Empty>}
    {!!made?.length && <ul className={`made ${kind}`}>{made.map((c) => <li key={c.id}>{c.kind === "image" ? <button type="button" className="shot" aria-label={`Open: ${c.prompt}`} onClick={() => setOpen(c)}><Player c={c} /></button> : <Player c={c} />}<div className="row"><span className="grow clip" title={c.prompt}>{c.prompt}</span><Button kind="quiet" onClick={() => setOpen(c)}>Details</Button></div></li>)}</ul>}
    {more && <Button onClick={() => act(async () => { const l = await get<any[]>(`creations?kind=${kind}&before=${made!.at(-1)!.created}`); setMade([...made!, ...l]); setMore(l.length === 40); })}>Show older</Button>}
    {anyReady && data && <><Models key={kind} kind={kind} data={data} reload={reload} /><p className="help">{kind === "listen" ? "In a chat, press the microphone to speak a message, or attach a recording to give a model its words." : <>Chat models can make these too. <button className="link" onClick={() => go("access")}>Change that on the Access page</button></>}</p></>}
    {open && <Dialog title={words[open.kind as Kind].tab} close={() => setOpen(null)} foot={<>
      <Icon label="Delete" onClick={() => { setGone(open); setOpen(null); }}><Trash2 size={16} /></Icon><span className="grow" />
      {open.kind === "image" && can("video") && <Button onClick={() => startFrom(open, "video")}>Make it move</Button>}{open.kind === "image" && can("image") && <Button onClick={() => startFrom(open, "image")}>Change it</Button>}
      <Button onClick={() => reuse(open)}>Reuse settings</Button><a className="btn main" href={open.url} download={fileName(open)}><Download size={15} />Save a copy</a></>}>
      <div className="shown"><Player c={open} /></div><p className="said">{open.prompt}</p>{open.options.lyrics && <details><summary>Lyrics</summary><pre>{open.options.lyrics}</pre></details>}
      <dl className="facts">{facts(open).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></Dialog>}
    {gone && <Confirm title="Delete this?" text="The file is removed from this computer. Copies you saved elsewhere stay." action="Delete it" close={() => setGone(null)} run={() => del(`creations/${gone.id}`)} />}
  </Page>;
}
