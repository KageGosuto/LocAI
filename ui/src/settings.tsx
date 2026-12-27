import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { call, patch, post, size, useData } from "./api";
import { KeepGoing } from "./agents";
import { EngineSetup, MagnitudeSetup, useMagnitude } from "./best";
import { ThisComputer } from "./check";
import { MlxCard } from "./mlx";
import { HermesCard } from "./hermes";
import { Notes } from "./projects";
import { ModelStore } from "./store";
import { Updates } from "./updates";
import { Bar, Button, Field, Icon, Num, Page, Problem, Switch, Tabs, useAction, useApp } from "./ui";

function Memory() {
  const { status, reload } = useApp();
  const [, act] = useAction();
  return <><section className="card"><Switch label="Remember things between chats" help="Chats start with your notes, and models can look through your earlier chats when you ask about them. Everything stays on this computer. A model asks you first if the chat has used files or web pages. You can turn this off for one chat under Chat options." on={status.settings.memory} set={(memory) => void act(async () => { await patch("settings", { memory }); reload(); })} /></section>
    <Notes title="What your models remember" /></>;
}

function Magnitude() {
  const { data, reload } = useMagnitude();
  if (!data?.offered) return null;
  return <section className="card"><h2>Magnitude</h2><p>{data.installed ? `Version ${data.installed.tag} is installed. ` : ""}Magnitude is a second engine, free and open source. It finds the strongest models for this PC and runs them. You'll find them on the Models page, under <a href="#/models/best">Best for this PC</a>.</p><MagnitudeSetup data={data} reload={reload} again={!!data.installed} /></section>;
}

function Engine() {
  const { status, reload } = useApp();
  const [busy, act] = useAction();
  const s = status.settings, e = status.engine;
  const [x, setX] = useState({ contextSize: s.contextSize, gpuLayers: s.gpuLayers, threads: s.threads, maxLoadedModels: s.maxLoadedModels, extraArgs: s.extraArgs, flashAttention: s.flashAttention, cacheType: s.cacheType });
  const names: any = { cuda: "NVIDIA (CUDA)", vulkan: "Vulkan", cpu: "Processor only", metal: "Apple Metal" };
  return <><section className="card"><h2>Model engine</h2><p>{e ? <>Version {e.tag} is installed. Type: {names[e.variant]}.</> : "LocAI runs models with llama.cpp, a free engine from the ggml project. It downloads the build that suits your graphics card."}</p>
    <Field label="Engine type"><select value={s.engineVariant} onChange={(ev) => act(async () => { await patch("settings", { engineVariant: ev.target.value }); reload(); })}><option value="auto">Choose for me</option>{status.hardware.platform !== "darwin" && <><option value="cuda">NVIDIA (CUDA)</option><option value="vulkan">Vulkan, for AMD and Intel</option><option value="cpu">Processor only</option></>}</select></Field>
    <EngineSetup /></section>
  <Magnitude />
  <MlxCard />
  <HermesCard />
  <section className="card"><h2>Loading models</h2><p className="help">New values apply the next time a model loads. Magnitude chooses these itself, except for how many are loaded at once. MLX goes by the context length and that number.</p><div className="grid3">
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
  const s = status.settings, persistent = status.secretStorage?.persistent;
  const [prompt, setPrompt] = useState(s.systemPrompt), [folder, setFolder] = useState(""), [token, setToken] = useState("");
  const [busy, act] = useAction();
  const save = (b: any, done?: string) => act(async () => { await patch("settings", b); reload(); }, done);
  const add = (f: string) => f && save({ modelFolders: [...new Set([...s.modelFolders, f])] }, "Folder added").then(() => setFolder(""));
  return <><section className="card"><Field label="Appearance"><select value={s.theme} onChange={(e) => save({ theme: e.target.value })}><option value="system">Match the system</option><option value="light">Light</option><option value="dark">Dark</option></select></Field>
    <Field label="Instructions for every new chat"><textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} onBlur={() => prompt !== s.systemPrompt && void save({ systemPrompt: prompt }, "Instructions saved")} /></Field></section>
  <ModelStore />
  <section className="card"><h2>Other folders with models</h2><p className="help">LocAI lists the models in these folders too. It never changes or moves them.</p><ul className="rows tight">{s.modelFolders.map((f: string) => <li key={f}><code className="grow">{f}</code><Icon label={`Remove ${f}`} onClick={() => save({ modelFolders: s.modelFolders.filter((x: string) => x !== f) }, "Folder removed. Its files are untouched.")}><Trash2 size={15} /></Icon></li>)}</ul>
    {window.desktop ? <Button onClick={async () => { const f = await window.desktop!.pickFolder(); if (f) void add(f); }}>Add a folder</Button> : <form className="row filters" onSubmit={(e) => { e.preventDefault(); void add(folder); }}><input aria-label="Folder path" placeholder="Full path to a folder" value={folder} onChange={(e) => setFolder(e.target.value)} /><Button type="submit">Add folder</Button></form>}
    <Switch label="Find models from other apps" help="Looks in the Hugging Face cache, LM Studio and Ollama. LocAI never changes their files." on={s.searchOtherApps} set={(searchOtherApps) => save({ searchOtherApps })} /></section>
  <ThisComputer />
  <KeepGoing />
  <section className="card"><h2>Keys and sign-ins</h2>
    <p>{persistent ? "LocAI encrypts saved service keys, tool sign-ins and phone keys with your system key store." : "Your system key store is unavailable. New service keys, tool sign-ins and phone pairings last only until LocAI quits."}</p>
    {status.secretStorage?.legacy && <Problem text="Some keys from an older version are still unprotected on disk. LocAI won't use them. Unlock your system key store and restart the desktop app to retry migration." />}</section>
  <section className="card"><h2>Hugging Face token</h2><p className="help">{status.hasHfToken ? (persistent ? "A token is saved on this computer." : "A token is active until LocAI quits.") : "Needed only for models that ask you to accept terms first."}</p><form className="row filters" onSubmit={(e) => { e.preventDefault(); void act(async () => { await call("PUT", "hf-token", { token }); setToken(""); reload(); }, persistent ? "Token saved" : "Token active until LocAI quits"); }}><input type="password" autoComplete="off" aria-label="Hugging Face token" placeholder="hf_..." value={token} onChange={(e) => setToken(e.target.value)} /><Button type="submit" busy={busy} disabled={!token.trim()}>{persistent ? "Save token" : "Use for this session"}</Button>{status.hasHfToken && <Button onClick={() => act(async () => { await call("PUT", "hf-token", { token: "" }); reload(); }, "Token removed")}>Remove</Button>}</form></section>
  <section className="card"><h2>Your data</h2><p>Chats, datasets and settings are in <code>{status.dataDir}</code></p>{window.desktop && <Button onClick={() => void window.desktop!.showFolder(status.dataDir)}>Open folder</Button>}<p className="help">LocAI sends no usage data. It goes online only to get models and their parts, to look for new versions of itself, and for web tools if you turn them on. You can stop it from looking for new versions under Updates.</p></section></>;
}

const repo = "https://github.com/KageGosuto/LocAI";
function About() {
  const { status } = useApp();
  return <section className="card"><div className="row"><img src="/icon.png" alt="" width={44} height={44} /><div><h2>LocAI {status.version}</h2><p>Created by Shaun Rustage</p></div></div>
    <p>LocAI is free and open source under the MIT license. Every feature is included, there is nothing to buy, and you may use, change and share it as long as the credit and license stay with it.</p>
    <p><a href={repo} target="_blank" rel="noreferrer">Source code on GitHub</a></p>
    <p className="help">Built with llama.cpp, PyTorch, Hugging Face Transformers, PEFT, Electron, React and other open source work. Their licenses are in the THIRD_PARTY.md file that comes with LocAI. LocAI isn't connected to Unsloth.</p></section>;
}

export function SettingsPage() {
  const { status, arg } = useApp();
  const [tab, setTab] = useState(arg || "general");
  useEffect(() => { if (arg) setTab(arg); }, [arg]);
  if (!status) return null;
  return <Page title="Settings"><Tabs value={tab} set={setTab} items={[["general", "General"], ["memory", "Memory"], ["engine", "Engine"], ["updates", "Updates"], ["about", "About"]]} />{tab === "engine" ? <Engine /> : tab === "memory" ? <Memory /> : tab === "updates" ? <Updates /> : tab === "about" ? <About /> : <General />}</Page>;
}
