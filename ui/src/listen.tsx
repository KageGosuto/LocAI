import { Copy, Download, MessageSquare, Mic, Square, Upload, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { call, saveFile, span, onPhone } from "./api";
import { Button, Icon, Problem, toast, useAction, useApp } from "./ui";

/** Turns any recording or clip this window can play into the plain sound that the models read. */
async function toWav(f: Blob) {
  const bad = new Error("LocAI can't find sound it can read in that file.");
  const a = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await f.arrayBuffer()).catch(() => { throw bad; });
  if (!a.length) throw bad;
  const all = Array.from({ length: a.numberOfChannels }, (_, i) => a.getChannelData(i)), out = new DataView(new ArrayBuffer(44 + a.length * 2));
  const put = (at: number, s: string) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
  put(0, "RIFF"); out.setUint32(4, 36 + a.length * 2, true); put(8, "WAVEfmt "); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true); out.setUint32(24, 16000, true); out.setUint32(28, 32000, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true); put(36, "data"); out.setUint32(40, a.length * 2, true);
  for (let i = 0; i < a.length; i++) { let v = 0; for (const c of all) v += c[i]; out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v / all.length)) * 32767, true); }
  return new Blob([out], { type: "audio/wav" });
}
/** Writes down what is said. The model runs on this computer. */
export const hear = async (f: Blob, model = "", language = "") => (await call<{ text: string }>("POST", `listen${model ? `?${new URLSearchParams({ model, language })}` : ""}`, await toWav(f))).text;
export const isSound = (f: File) => /^(audio|video)\//.test(f.type) || /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|webm|mp4|mov|mkv)$/i.test(f.name);

/** Records from the microphone until stopped. */
export function useMic(done: (sound: Blob) => void) {
  const [since, setSince] = useState(0), [now, setNow] = useState(0), rec = useRef<MediaRecorder | null>(null), keep = useRef(true);
  useEffect(() => { if (!since) return; const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, [since]);
  useEffect(() => () => { keep.current = false; rec.current?.stream.getTracks().forEach((t) => t.stop()); }, []);
  return {
    on: !!since, time: since ? span(Math.max(0, (now - since) / 1000)) : "",
    start: async () => {
      const sound = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).catch((e) => { throw new Error(e.name === "NotFoundError" ? "No microphone was found." : "LocAI can't use the microphone. Check that your system's privacy settings allow desktop apps to use it."); });
      if (!keep.current) return sound.getTracks().forEach((t) => t.stop());
      const r = (rec.current = new MediaRecorder(sound)), parts: Blob[] = [];
      r.ondataavailable = (e) => parts.push(e.data);
      r.onstop = () => { sound.getTracks().forEach((t) => t.stop()); setSince(0); if (keep.current) done(new Blob(parts, { type: r.mimeType })); };
      r.start(); setNow(Date.now()); setSince(Date.now());
    },
    stop: () => { if (rec.current?.state === "recording") rec.current.stop(); },
  };
}

/** The microphone in the message box. ready says whether a model for this is on the computer. */
export function Dictate(p: { write: (text: string) => void }) { return onPhone ? null : <Speak {...p} />; }
function Speak({ write }: { write: (text: string) => void }) {
  const { status, go } = useApp();
  const [busy, act] = useAction(), [, open] = useAction();
  const mic = useMic((s) => void act(async () => { const t = await hear(s); if (t) write(t); else toast("No words were heard."); }));
  if (busy) return <span className="hearing"><span className="spin" />Writing it down</span>;
  if (mic.on) return <Button onClick={mic.stop}><Square size={13} />Stop, {mic.time}</Button>;
  return <Icon label="Speak instead of typing" onClick={() => { if (!status?.hears) { toast("Get a model that writes down speech first. It's a one-time download."); go("create", "listen"); } else void open(mic.start); }}><Mic size={17} /></Icon>;
}

/** The part of the Create page that turns speech into text. */
export function Listen({ model, language }: { model: string; language?: string }) {
  const { go } = useApp();
  const [text, setText] = useState(""), [name, setName] = useState(""), [error, setError] = useState(""), [began, setBegan] = useState(0), [, tick] = useState(0), pick = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!began) return; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [began]);
  const work = async (f: Blob, called: string) => { setError(""); setBegan(Date.now()); try { const t = await hear(f, model, language); setText(t); setName(called); if (!t) setError("No words were heard in it."); } catch (e) { setError((e as Error).message); } finally { setBegan(0); } };
  const mic = useMic((s) => void work(s, "Recording")), [, act] = useAction();
  return <section className="card" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && !began) void work(f, f.name); }}>
    <p>Record yourself, or choose a sound or video file. You can also drop one here.</p>
    <div className="row wrap">{mic.on ? <Button kind="main" onClick={mic.stop}><Square size={14} />Stop, {mic.time}</Button> : <Button kind="main" disabled={!!began} onClick={() => void act(mic.start)}><Mic size={15} />Record</Button>}
      <Button disabled={!!began || mic.on} onClick={() => pick.current?.click()}><Upload size={15} />Choose a file</Button><input ref={pick} type="file" hidden accept="audio/*,video/*" aria-label="Sound or video file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void work(f, f.name); e.target.value = ""; }} /></div>
    {!!began && <p className="wait"><span className="spin" />Writing it down, {span((Date.now() - began) / 1000)}. An hour of speech takes a few minutes or more.</p>}
    <Problem text={error} />
    {text && <><textarea rows={12} aria-label="What was said" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="row wrap"><Button onClick={() => void navigator.clipboard.writeText(text).then(() => toast("Copied"))}><Copy size={15} />Copy</Button><Button onClick={() => saveFile(`${name.replace(/\.\w+$/, "")}.txt`, text)}><Download size={15} />Save as text</Button><Button onClick={() => { sessionStorage.setItem("attach", JSON.stringify({ name: `${name}.txt`, text })); go("chat"); }}><MessageSquare size={15} />Use in a chat</Button></div></>}
  </section>;
}

/** Reads an answer aloud with one of the system's own voices. Voices that send the text to a server are never used. */
export function Aloud(p: { text: () => string }) { return onPhone ? null : <Read {...p} />; }
function Read({ text }: { text: () => string }) {
  const [on, setOn] = useState(false), mine = useRef(false);
  useEffect(() => { speechSynthesis.getVoices(); return () => { if (mine.current) speechSynthesis.cancel(); }; }, []);
  const stop = () => { mine.current = false; setOn(false); };
  const read = () => {
    speechSynthesis.cancel();
    if (on) return stop();
    const words = text().replace(/```[\s\S]*?(```|$)/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/https?:\/\/\S+/g, " ").replace(/[*_`#>|~]+/g, " ").trim();
    const here = speechSynthesis.getVoices().filter((v) => v.localService), lang = navigator.language, voice = here.find((v) => v.default && v.lang.slice(0, 2) === lang.slice(0, 2)) || here.find((v) => v.lang === lang) || here.find((v) => v.lang.slice(0, 2) === lang.slice(0, 2)) || here[0];
    if (!voice) return toast("This computer has no voices installed. You can make speech on the Create page instead.", true);
    if (!words) return toast("There's nothing to read aloud here.");
    // Long texts are read in pieces, because some voices stop after a while.
    const bits = words.match(/[^.!?\n]+[.!?]*\s*|\n+/g)!.filter((x) => x.trim());
    mine.current = true; setOn(true);
    bits.forEach((b, i) => { const u = new SpeechSynthesisUtterance(b.trim()); u.voice = voice; u.lang = voice.lang; if (i === bits.length - 1) u.onend = stop; u.onerror = stop; speechSynthesis.speak(u); });
  };
  return <Icon label={on ? "Stop reading" : "Read aloud"} aria-pressed={on} onClick={read}>{on ? <Square size={13} /> : <Volume2 size={14} />}</Icon>;
}
