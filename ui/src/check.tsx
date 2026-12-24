import { useEffect, useState } from "react";
import { post, size, when } from "./api";
import { BestModels, useMagnitude } from "./best";
import { Button, Page, Problem, useApp } from "./ui";

const names: Record<string, string> = { image: "Pictures", video: "Video", speech: "Speech", music: "Music", sound: "Sound effects", listen: "Speech to text" };
const gb = (n: number) => `${Math.round(n / 1073741824)} GB`;

/** A green, yellow or red light with a short word. Pointing at it, or reaching it with the keyboard, explains why. */
export const Light = ({ s }: { s: { level: string; word: string; text: string } }) =>
  <span className={`light ${s.level} tip`} tabIndex={0}><i aria-hidden="true" />{s.word}<span role="tooltip">{s.text}</span></span>;

/** What this computer has, and what that means. now is the answer of a check that just ran. */
export function CheckResult({ c }: { c: any }) {
  const { status } = useApp(), hw = c || status?.check;
  if (!hw) return null;
  const facts: [string, string][] = [["Processor", `${hw.cpu}, ${hw.cores} threads`], ["Memory", gb(hw.ram)], ["Graphics card", hw.gpus.length ? hw.gpus.map((g: any) => `${g.name}${g.total ? `, ${gb(g.total)}` : ""}`).join("; ") : hw.silent ? `${hw.silent}, not answering` : "None found"], ...(hw.drives || []).map((d: any): [string, string] => [d.kind || "Drive", `${d.name}${d.at.some((a: string) => /^[A-Z]:$/.test(a)) ? ` (${d.at.join(", ")})` : ""}, ${size(d.size)} with ${size(d.free)} free${d.here && hw.drives.length > 1 ? ". Models are saved here" : ""}`])];
  const slow = hw.drives?.find((d: any) => d.here && d.kind === "Hard disk");
  return <><dl className="facts">{facts.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    {hw.silent && <Problem text={`Windows sees ${hw.silent}, but its driver isn't answering, so LocAI can't use it. Install the newest driver from NVIDIA, restart the computer and check again.`} />}
    {slow && <p className="help">Models are saved on a hard disk, so they take longer to load, and very large ones that are partly read from the disk will be slow.</p>}
    {hw.disk && hw.disk.free < 20e9 && <Problem text={`Only ${size(hw.disk.free)} of disk space is free. Most models take 2 to 20 GB, so make some room first.`} />}
    {c && <><p>{c.chat.card > 1e9 ? `Chat models of up to about ${size(c.chat.card)} fit on your graphics card and answer quickly. Larger ones, up to about ${size(c.chat.memory)}, run more slowly.` : `Without a graphics card that can help, chat models run on the processor. The ones under ${size(Math.min(5e9, c.chat.memory))} feel best.`}</p>
      <ul className="rows tight">{c.kinds.map((k: any) => { const level = k.good ? "good" : k.fair ? "fair" : "poor"; return <li key={k.kind}><i className={`light ${level}`}><i aria-hidden="true" /></i><div className="grow"><b>{names[k.kind]}</b><small>{[k.good && `${k.good} work well`, k.fair && `${k.fair} work slowly or may fail`, k.poor && `${k.poor} are too much`].filter(Boolean).join(", ")}.{k.best && ` A good first choice is ${k.best}.`}</small></div></li>; })}</ul></>}</>;
}

/** Runs the check at once. Finished work is handed up, so the page around it can go on. */
export function useCheck(now = false) {
  const { reload } = useApp();
  const [c, setC] = useState<any>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const run = async () => { setBusy(true); setError(""); try { setC(await post("check")); reload(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  useEffect(() => { if (now) void run(); }, []);
  return { c, busy, error, run };
}

/** The first thing each person sees, and again after a part of the computer changed. Nothing else opens before it. */
export function FirstCheck({ done }: { done: () => void }) {
  const { c, busy, error, run } = useCheck(true);
  const { status } = useApp(), [next, setNext] = useState(false);
  // Nothing has to be ready to go on. Magnitude installs by itself meanwhile.
  const m = useMagnitude().data, has = !!m?.installed, coming = !has && (m?.soon || m?.job?.status === "running");
  if (next) return <Page title="Chat models your PC can run" about="These are the strongest open models that fit your memory, graphics card and disk, the best first. Get one now, or do it later on the Models page.">
    <BestModels most={6} />
    <div className="row end"><Button onClick={() => setNext(false)}>Back</Button><Button kind={has ? "main" : ""} onClick={done}>{has || coming ? "Start using LocAI" : "Skip for now"}</Button></div>
  </Page>;
  return <Page title={c ? "This is what your PC can do" : "Checking this PC"} about="LocAI runs everything on your own computer, so it first looks at what that computer has. Then every model can show a green, yellow or red light that is right for you. Nothing about your computer is sent anywhere.">
    <section className="card">{busy && <p className="wait" role="status"><span className="spin" />Looking at the processor, memory, graphics card and drives</p>}<Problem text={error} /><CheckResult c={c} />
      <div className="row end">{!busy && <Button onClick={() => void run()}>Check again</Button>}<Button kind="main" disabled={!c || busy} onClick={status?.best ? () => setNext(true) : done}>Continue</Button></div></section>
  </Page>;
}

/** The same on the Settings page. */
export function ThisComputer() {
  const { status } = useApp(), { c, busy, error, run } = useCheck();
  return <section className="card"><h2>This computer</h2><p className="help">{status.check && `Last checked ${when(status.check.at)}. `}The lights beside the models go by this. LocAI checks again by itself when a part of the computer changes.</p><CheckResult c={c} /><Problem text={error} /><Button busy={busy} onClick={() => void run()}>Check this PC again</Button></section>;
}
