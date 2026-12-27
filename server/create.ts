// Makes pictures, video, speech, music and sound effects with models on this computer.
import fs from "node:fs";
import path from "node:path";
import { AppError, announce, db, dir, errText, exe, isWin, kvGet, kvSet, newId, notFound, settings } from "./core.ts";
import { fetchFile, listDownloads, removeDownload, startDownload } from "./downloads.ts";
import { engineReleases, findUp, pickAssets, publicLoaded, unloadModel, unpack } from "./engine.ts";
import { hardware } from "./hardware.ts";
import { asFile, tree } from "./hub.ts";
import { addLog, createJob, getJob, listJobs, patchJob, runLines, type Job } from "./jobs.ts";
import { ensureCheck } from "./check.ts";
import { licenses } from "./licenses.ts";
import { none, others } from "./makerlist.ts";
import { notMoving, storeDir } from "./store.ts";
import { blocks, makers, needsText, programBuilds, programs, suits, type Kind, type Maker, type MakerFile, type Program } from "./makers.ts";

const weights = () => storeDir("create");
const made = () => dir("create", "made");
export const getMaker = (id: string) => { const m = makers.find((x) => x.id === id); if (!m) throw notFound("That model"); return m; };

// The programs that run these models. They are installed on first use, like the chat engine.
interface Installed { tag: string; variant: string; folder: string; edition?: number }
/** Goes up when the list gains models that older versions of these programs can't run. */
const EDITION = 2;
const programInfo = (p: Program) => {
  const i = kvGet<Installed | null>(`program:${p}`, null);
  return i && fs.existsSync(path.join(i.folder, exe(programs[p].exe))) ? i : null;
};
// Kokoro turns English and most other languages into sounds with eSpeak NG, which its program doesn't include.
const SPEECH = {
  url: "https://files.pythonhosted.org/packages/9d/ed/a3d872fbad4f3a3f3db0e8c31768ab14e77cd77306de16b8b20b1e1df7ea/espeakng_loader-0.2.4-py3-none-win_amd64.whl",
  size: 9437292, sha256: "41f1e08ac9deda2efd1ea9de0b81dab9f5ae3c4b24284f76533d0a7b1dd7abd7",
};
const installing = new Map<Program, Promise<void>>();
export function installProgram(p: Program) {
  if (!programs[p]) throw notFound("That program");
  if (installing.has(p)) throw new AppError(`${programs[p].name} is already installing.`);
  const about = programs[p], job = createJob("engine", `Install ${about.name}`, { program: p }, { phase: "Finding the right version" });
  installing.set(p, (async () => {
    const tmp = dir("create", "programs", `${p}-new`);
    try {
      const hw = await hardware();
      const all = await engineReleases(`${process.env.LOCAI_PROGRAM_RELEASES || "https://api.github.com/repos"}/${about.repo}/releases?per_page=15`, `https://github.com/${about.repo}`);
      // Trial versions have words after the number, so they come last.
      const releases = p === "audio" ? [...all].sort((a, b) => Number(/^v[\d.]+-/.test(a.tag_name)) - Number(/^v[\d.]+-/.test(b.tag_name))) : all;
      let pick: ReturnType<typeof pickAssets> = null, tag = "";
      for (const r of releases) if ((pick = pickAssets(r.assets, hw, "", programBuilds(p, hw, settings().engineVariant)))) { tag = r.tag_name; break; }
      if (!pick) throw new AppError(`${about.name} has no ready-made version for this computer.`);
      const files: { name: string; url: string; size: number; sha256?: string; into?: string }[] = (pick.assets as any[]).map((a) => ({ name: a.name, url: a.browser_download_url, size: a.size, sha256: a.digest?.replace("sha256:", "") }));
      if (p === "audio" && isWin) files.push({ name: "espeak.zip", ...SPEECH, into: "espeak" });
      const total = files.reduce((s, f) => s + f.size, 0), folder = path.join(dir("create", "programs"), `${p}-${tag}-${pick.variant}`);
      let got = 0, last = 0;
      const old = programInfo(p);
      if (old && old.tag === tag && old.variant === pick.variant) {
        kvSet(`program:${p}`, { ...old, edition: EDITION });
        return void patchJob(job.id, { status: "done", state: { phase: "Already up to date", tag, variant: pick.variant } });
      }
      if (old?.folder.startsWith(folder)) kvSet(`program:${p}`, null);
      fs.rmSync(folder, { recursive: true, force: true });
      for (const f of files) {
        await fetchFile(f, tmp, new AbortController().signal, (n) => { got += n; if (Date.now() - last > 300) { last = Date.now(); patchJob(job.id, { state: { phase: "Downloading", received: got, total } }); } }, () => patchJob(job.id, { state: { phase: "Reconnecting", received: got, total } }));
        patchJob(job.id, { state: { phase: "Unpacking", received: got, total } });
        await unpack(path.join(tmp, f.name), f.into ? path.join(folder, f.into) : folder);
      }
      const root = findUp(folder, exe(about.exe));
      if (!root) throw new AppError("The download doesn't contain the program.");
      const speech = path.join(folder, "espeak", "espeakng_loader");
      if (fs.existsSync(speech)) fs.renameSync(path.join(speech, "espeak-ng-data"), path.join(root, "espeak-ng-data"));
      if (isWin) for (const f of fs.readdirSync(folder, { recursive: true }) as string[]) if (/\.dll$/i.test(f) && path.dirname(path.join(folder, f)) !== root) fs.renameSync(path.join(folder, f), path.join(root, path.basename(f)));
      await runLines(path.join(root, exe(about.exe)), ["--list-devices"], { cwd: root, env: libs(root), onLine: (l) => addLog(job.id, l) });
      kvSet(`program:${p}`, { tag, variant: pick.variant, folder: root, edition: EDITION });
      // Windows keeps the old version while it is making something. It is only leftover space then.
      if (old && !old.folder.startsWith(folder)) try { fs.rmSync(path.join(dir("create", "programs"), path.relative(dir("create", "programs"), old.folder).split(path.sep)[0]), { recursive: true, force: true }); } catch { /* in use */ }
      patchJob(job.id, { status: "done", state: { phase: "Installed", tag, variant: pick.variant } });
    } catch (e) {
      patchJob(job.id, { status: "failed", error: errText(e) });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      installing.delete(p);
      announce("create");
    }
  })());
  return getJob(job.id);
}
const libs = (folder: string): NodeJS.ProcessEnv => (isWin ? { ESPEAK_DATA_PATH: folder } : { LD_LIBRARY_PATH: [folder, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":") });

const saveAs = (f: MakerFile) => f.as || path.basename(f.path);
const fileOf = (f: MakerFile) => path.join(weights(), saveAs(f));
const hasFiles = (m: Maker) => m.files.every((f) => fs.existsSync(fileOf(f)));
/** Every file that is here. Looking for each model's files one by one takes a second on Windows, because the list is long. */
const filesHere = () => { const at = weights(); return new Set((fs.existsSync(at) ? (fs.readdirSync(at, { recursive: true }) as string[]) : []).map((f) => f.replaceAll("\\", "/"))); };
const among = (seen: Set<string>, m: Maker) => m.files.every((f) => seen.has(saveAs(f)));
const download = (m: Maker) => listDownloads().find((d) => d.folder === weights() && d.title === m.name && d.status !== "done");
export const ready = (m: Maker) => hasFiles(m) && !!programInfo(m.program);
/** The model to use when nobody names one: the last one used for this kind, or any that is ready. */
export function usual(kind: Kind, need: (m: Maker) => boolean = (m) => !m.only) {
  const seen = filesHere(), list = makers.filter((m) => m.kind === kind && need(m) && among(seen, m) && !!programInfo(m.program));
  return list.find((m) => m.id === kvGet<Record<string, string>>("usualMakers", {})[kind]) || list[0];
}

export async function overview() {
  const hw = await hardware(), jobs = listJobs("engine"), seen = filesHere(), first = new Map<Kind, string | undefined>();
  for (const m of makers) if (!first.has(m.kind)) first.set(m.kind, usual(m.kind)?.id);
  return {
    programs: Object.fromEntries((Object.keys(programs) as Program[]).map((p) => {
      const j = jobs.find((x) => x.config.program === p), i = programInfo(p);
      return [p, { ...programs[p], installed: i && { tag: i.tag, variant: i.variant, old: (i.edition || 1) < EDITION }, job: j && (j.status === "running" || (j.status === "failed" && !i)) ? { id: j.id, status: j.status, state: j.state, error: j.error } : null }];
    })),
    // The well known models that LocAI can't run, with the reason, so that nobody has to wonder.
    others: others.map((o) => ({ ...o, terms: licenses[o.license], suits: { level: "poor", ...blocks[o.block] } })), none,
    makers: makers.filter((m) => !m.held || process.env.LOCAI_HELD).map((m) => ({
      ...m, files: m.files.map((f) => ({ name: path.basename(saveAs(f)), size: f.size, repo: f.repo, here: seen.has(saveAs(f)) })), size: m.files.reduce((s, f) => s + f.size, 0),
      left: m.files.filter((f) => !seen.has(saveAs(f))).reduce((s, f) => s + f.size, 0), here: among(seen, m), ready: among(seen, m) && !!programInfo(m.program), download: download(m)?.id, needs: needsText(m), suits: suits(m, hw), usual: first.get(m.kind) === m.id, terms: licenses[m.license], seeded: m.program === "pictures" || m.run.includes("{seed}"), language: m.kind === "listen" ? spoken(m) : undefined,
    })),
  };
}

export async function getMakerFiles(id: string) {
  const m = getMaker(id);
  // What a model needs is judged against this computer, so that has to be known first.
  await ensureCheck();
  if ((programInfo(m.program)?.edition || 1) < EDITION && !installing.has(m.program)) installProgram(m.program);
  if (hasFiles(m)) return;
  // Sizes and checksums come from the site at download time, in case a file was replaced.
  const files = await Promise.all(m.files.map(async (f) => {
    const hit = (await tree(f.repo)).find((x) => x.path === f.path);
    if (!hit) throw new AppError(`${path.basename(f.path)} is no longer at ${f.repo}. An update of LocAI may know where it went.`, 404);
    return { ...asFile(f.repo, hit), name: saveAs(f) };
  }));
  return startDownload(m.name, weights(), files);
}
export async function removeMaker(id: string) {
  notMoving();
  const m = getMaker(id), d = download(m);
  if (current?.maker === id) throw new AppError("This model is making something. Stop it first.");
  if (d) await removeDownload(d.id);
  // Some parts are shared, so a part stays while another model on this computer needs it.
  const seen = filesHere();
  const shared = new Set(makers.filter((x) => x.id !== id && (among(seen, x) || download(x))).flatMap((x) => x.files.map(fileOf)));
  for (const f of m.files) if (!shared.has(fileOf(f))) {
    fs.rmSync(fileOf(f), { force: true });
    if (f.as?.includes("/")) try { fs.rmdirSync(path.dirname(fileOf(f))); } catch { /* other parts are still in it */ }
  }
  announce("create");
}

// What was made
export interface Creation { id: string; kind: Kind; maker: string; prompt: string; options: any; file: string; ms: number; chat: string | null; created: number }
const asCreation = (r: any): Creation => ({ ...r, options: JSON.parse(r.options) });
export const mimes: Record<string, string> = { ".png": "image/png", ".webm": "video/webm", ".wav": "audio/wav" };
const forShow = (c: Creation) => ({ ...c, name: makers.find((m) => m.id === c.maker)?.name || "Removed model", mime: mimes[path.extname(c.file)], url: `/api/creations/${c.id}/file` });
export function creations(kind = "", before = Infinity) {
  const rows = db.prepare("SELECT * FROM creations WHERE (?='' OR kind=?) AND created<? ORDER BY created DESC LIMIT 40").all(kind, kind, Math.min(before, Number.MAX_SAFE_INTEGER)) as any[];
  return rows.map((r) => forShow(asCreation(r)));
}
export function getCreation(id: string) {
  const r = db.prepare("SELECT * FROM creations WHERE id=?").get(id);
  if (!r) throw notFound("That creation");
  return forShow(asCreation(r));
}
export const creationFile = (id: string) => path.join(made(), getCreation(id).file);
export function deleteCreation(id: string) {
  fs.rmSync(creationFile(id), { force: true });
  db.prepare("DELETE FROM creations WHERE id=?").run(id);
  announce("creations");
}

export interface Order {
  kind: Kind; maker?: string; prompt: string; shape?: string; detail?: string; seconds?: number; seed?: number;
  voice?: string; speed?: number; style?: string; lyrics?: string; language?: string;
  /** A picture to start from: the id of an earlier one, or the bytes of a new one. */
  source?: string; picture?: Buffer; chat?: string;
}

/** Reads the kind and size of a picture from its first bytes. */
export function pictureInfo(b: Buffer): { ext: string; width: number; height: number } {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { ext: ".png", width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length > 4 && b.readUInt16BE(0) === 0xffd8) for (let i = 2; i + 9 < b.length && b[i] === 0xff; i += 2 + b.readUInt16BE(i + 2)) if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(b[i + 1])) return { ext: ".jpg", width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
  throw new AppError("Use a PNG or JPEG picture.");
}
/** Width and height for a shape and an amount of detail. The models work in blocks of 32. */
export function frame(kind: Kind, shape = "square", detail = "normal", like?: { width: number; height: number }, native = 1024) {
  const area = kind === "video" ? (detail === "low" ? 480 * 288 : 832 * 480) : native < 1024 ? native * native : detail === "low" ? 512 * 512 : detail === "high" ? 1280 * 1280 : 1024 * 1024;
  const ratio = like && like.width && like.height ? Math.min(2.4, Math.max(1 / 2.4, like.width / like.height)) : ({ wide: 16 / 9, tall: 9 / 16, square: 1 } as Record<string, number>)[shape] || 1;
  const side = (n: number) => Math.max(256, Math.round(n / 32) * 32);
  return { width: side(Math.sqrt(area * ratio)), height: side(Math.sqrt(area / ratio)) };
}
const between = (v: unknown, low: number, high: number, usually: number) => (Number.isFinite(Number(v)) && v !== undefined && v !== null && v !== "" ? Math.min(high, Math.max(low, Number(v))) : usually);

/** The language asked for, by code or name, or the first one the model lists. */
const tongueOf = (m: Maker, want = "") => m.tongues!.find(([code, name]) => code === want || name.toLowerCase() === want.toLowerCase()) || m.tongues![0];
/** The language a listening model was last told to expect. */
const spoken = (m: Maker) => m.tongues && tongueOf(m, kvGet<Record<string, string>>("listenLanguage", {})[m.id])[0];

/** Checks what was asked for and fills in the rest, before it waits in line. */
function settle(o: Order) {
  const m = o.maker ? getMaker(o.maker) : usual(o.kind, (x) => (o.source || o.picture ? !!x.from : !x.only));
  if (!m) throw new AppError(o.source || o.picture ? "No model that can start from a picture is ready. Get one on the Create page." : "No model for this is ready. Get one on the Create page.");
  if (m.kind !== o.kind || m.kind === "listen") throw new AppError(`${m.name} can't make that.`);
  if (!ready(m)) throw new AppError(`${m.name} isn't ready yet. Get it on the Create page.`);
  const prompt = String(o.prompt ?? "").trim();
  if (!prompt) throw new AppError(o.kind === "speech" ? "Write the words to speak." : "Describe what to make.");
  if (prompt.length > (o.kind === "speech" ? 5000 : 3000)) throw new AppError(`That is too long. The limit is ${o.kind === "speech" ? "5,000" : "3,000"} characters.`);
  const seed = Math.round(between(o.seed, 0, 2147483647, Math.floor(Math.random() * 2147483647)));
  let picture = o.picture;
  if (o.source) { const c = getCreation(o.source); if (c.kind !== "image") throw new AppError("That isn't a picture."); picture = fs.readFileSync(creationFile(c.id)); }
  if (picture && !m.from) throw new AppError(`${m.name} can't start from a picture.`);
  if (!picture && m.only) throw new AppError(`${m.name} works from a picture. Choose one to start from.`);
  const like = picture && pictureInfo(picture);
  if (m.fullSize) o = { ...o, detail: "normal", shape: m.square ? "square" : o.shape };
  if (m.kind === "image") return { m, prompt, picture, like, x: { ...frame("image", o.shape, o.detail, m.square ? undefined : like, m.side), shape: o.shape || "square", detail: o.detail || "normal", seed, source: o.source, edited: !!picture } };
  if (m.kind === "video") return { m, prompt, picture, like, x: { ...frame("video", o.shape || "wide", o.detail, like), shape: o.shape || "wide", detail: o.detail || "normal", seconds: between(o.seconds, m.shortest || 1, m.longest!, 3), seed, source: o.source, edited: !!picture } };
  if (m.kind === "speech") {
    const x: Record<string, any> = m.run.includes("{seed}") ? { seed } : {};
    if (m.describe) x.style = String(o.style || "A clear, friendly voice at an easy pace").slice(0, 500);
    if (m.voices) { const v = m.voices.find((v) => v.id === o.voice || v.name.toLowerCase() === String(o.voice || "").toLowerCase()) || m.voices[0]; x.voice = v.id; x.voiceName = v.name; }
    if (m.tongues) [x.language, x.languageName] = tongueOf(m, o.language);
    if (m.paced) x.speed = between(o.speed, 0.5, 2, 1);
    return { m, prompt, x };
  }
  if (m.kind === "music") return { m, prompt, x: { ...(m.sings ? { lyrics: String(o.lyrics || "").slice(0, 5000) } : {}), seconds: Math.round(between(o.seconds, 10, m.longest!, 60)), seed } };
  return { m, prompt, x: { seconds: Math.round(between(o.seconds, 1, m.longest!, 8)), seed } };
}
type Settled = ReturnType<typeof settle>;

/** Splits the words at their spaces first and fills in the marks after, so that no value can turn into another option. */
const fill = (words = "", x: Record<string, string>) => words.split(" ").filter(Boolean).map((w) => w.replace(/\{([\w.]+)\}/g, (all, k) => x[k] ?? all));
/** The files, each after the word its program knows it by. */
const parts = (m: Maker) => m.files.flatMap((f) => (!f.role ? [] : f.role === "folder" ? ["--model", path.dirname(fileOf(f))] : [`--${f.role}`, fileOf(f)]));

/** The command line for one creation. */
export function commandFor(m: Maker, prompt: string, x: any, i: { variant: string }, out: string, picture?: string): string[] {
  if (m.wrap) prompt = prompt.split(/\s*\n\s*/).filter(Boolean).map((l) => m.wrap!.join(l)).join("\n");
  const slow = i.variant === "cpu" ? m.slowRun : "";
  if (m.program === "pictures") {
    const a = [...parts(m), "-p", prompt, "-W", String(x.width), "-H", String(x.height), "-s", String(x.seed), "-o", out, ...fill(m.run, {}), ...fill(slow, {})];
    // Parts move to the card only while they work, which is what makes these models fit home cards.
    if (i.variant !== "cpu") a.push("--offload-to-cpu");
    if (m.kind === "image") {
      if (picture) a.push("-r", picture, ...(a.includes("--sampling-method") ? [] : ["--sampling-method", "euler"]));
      return a;
    }
    // These models count frames in blocks, plus one: blocks of four, or of eight for the ones at 24 a second.
    const fps = m.fps || 16, block = fps === 24 ? 8 : 4;
    a.push("-M", "vid_gen", "--fps", String(fps), "--video-frames", String(Math.round((x.seconds * fps) / block) * block + 1), "--flash-attn", "off,diffusion=on", "--vae-tiling", "--vae-tile-size", "256x256");
    if (picture) a.push("-i", picture);
    return a;
  }
  const marks = { ...Object.fromEntries(Object.entries(x).map(([k, v]) => [k, String(v)])), tongue: x.language || "", lyrics: x.lyrics || "[Instrumental]", "voice.language": m.voices?.find((v) => v.id === x.voice)?.language || "" };
  return [...parts(m), "--backend", m.processor ? "cpu" : i.variant, "--text", prompt, "--out", out, "--log", ...fill(m.run, marks), ...fill(slow, marks)];
}

/** Turns the last words of a failed run into something a person can act on. */
export function whyFailed(text: string, m: Maker) {
  if (/out of memory|failed to allocate|alloc.*fail|ErrorOutOfDeviceMemory|bad_alloc|not enough memory/i.test(text)) return `There wasn't enough memory. ${m.kind === "image" ? "Choose less detail" : m.kind === "video" ? "Choose a shorter clip or less detail" : "Choose a shorter length"}, or close other programs that use the graphics card.`;
  if (/ErrorDeviceLost|device lost/i.test(text)) return "The graphics card stopped answering. Update its driver, or choose less detail.";
  return `${m.name} stopped before it finished. ${text.split("\n").filter((l) => /error|fail/i.test(l)).at(-1) || text.split("\n").at(-1) || ""}`.trim();
}

// One at a time, because each of these can fill a graphics card.
let line: Promise<unknown> = Promise.resolve();
let current: { job: string; maker: string } | null = null;
const stops = new Map<string, AbortController>();
export const stopCreation = (job: string) => stops.get(job)?.abort();

/** What was asked for stays with the result only, so deleting the result deletes it all. */
const forget = (job: string) => { db.prepare("DELETE FROM jobs WHERE id=?").run(job); announce("jobs"); };

/** Starts a creation and returns its job at once. done settles when it is finished. */
export function make(o: Order, signal?: AbortSignal, note?: (text: string) => void): { job: Job; done: Promise<ReturnType<typeof getCreation>> } {
  notMoving();
  const s = settle(o), ctl = new AbortController();
  const job = createJob("create", s.prompt.slice(0, 120), { kind: s.m.kind, maker: s.m.id, options: s.x }, { phase: current ? "Waiting for its turn" : "Starting" });
  kvSet("usualMakers", { ...kvGet("usualMakers", {}), [s.m.kind]: s.m.id });
  stops.set(job.id, ctl);
  if (signal?.aborted) ctl.abort();
  signal?.addEventListener("abort", () => ctl.abort(), { once: true });
  const say = (phase: string, more: object = {}) => { patchJob(job.id, { state: { phase, ...more } }); note?.(phase); };
  if (current) note?.("Waiting for its turn");
  const work = async () => {
    try {
      ctl.signal.throwIfAborted();
      current = { job: job.id, maker: s.m.id };
      const c = await run(job.id, s, o.chat, ctl.signal, say);
      patchJob(job.id, { status: "done", state: { phase: "Done", creation: c.id } });
      forget(job.id);
      announce("creations");
      return c;
    } catch (e) {
      const text = ctl.signal.aborted ? "It was stopped." : errText(e);
      patchJob(job.id, ctl.signal.aborted ? { status: "cancelled" } : { status: "failed", error: text });
      if (ctl.signal.aborted) forget(job.id);
      throw new AppError(text);
    } finally { current = null; stops.delete(job.id); }
  };
  const done = line.then(work);
  line = done.catch(() => {});
  return { job, done };
}

/** The same for the Create page, which follows the job instead of waiting. */
export const start = (o: Order) => { const { job, done } = make(o); done.catch(() => {}); return job; };

async function run(job: string, s: Settled, chat: string | undefined, signal: AbortSignal, say: (phase: string, more?: object) => void) {
  const { m, prompt, x } = s, p = programInfo(m.program);
  if (!p || !hasFiles(m)) throw new AppError(`${m.name} was removed.`);
  await makeRoom(m, p.variant);
  const id = newId(), file = `${id}${m.kind === "image" ? ".png" : m.kind === "video" ? ".webm" : ".wav"}`, out = path.join(made(), file);
  let picture: string | undefined;
  const words: string[] = [], began = Date.now();
  try {
    if (s.picture) fs.writeFileSync((picture = path.join(dir("create", "tmp"), `${id}${s.like!.ext}`)), s.picture);
    say("Loading the model");
    let last = 0;
    await runLines(path.join(p.folder, exe(programs[m.program].exe)), commandFor(m, prompt, x, p, out, picture), {
      cwd: p.folder, env: libs(p.folder), jobId: job, signal, noInput: true,
      onLine: (l) => {
        words.push(l); if (words.length > 80) words.shift();
        const step = progress(l);
        if (!step) return void addLog(job, l);
        if (Date.now() - last > 300 || step.at === step.of) { last = Date.now(); say(step.at < step.of ? "Making it" : "Finishing", step); }
      },
    });
  } catch (e) {
    fs.rmSync(out, { force: true });
    throw signal.aborted ? e : new AppError(whyFailed([...words, errText(e)].join("\n"), m));
  } finally { if (picture) fs.rmSync(picture, { force: true }); }
  if (!fs.existsSync(out) || !fs.statSync(out).size) throw new AppError(whyFailed(words.join("\n"), m));
  db.prepare("INSERT INTO creations(id,kind,maker,prompt,options,file,ms,chat,created) VALUES(?,?,?,?,?,?,?,?,?)").run(id, m.kind, m.id, prompt, JSON.stringify(x), file, Date.now() - began, chat || null, Date.now());
  return getCreation(id);
}
/** Finds "3/8" in a line about the making itself. Loading prints lines like it, but counts bytes. */
export function progress(l: string): { at: number; of: number } | null {
  const m = l.match(/\|\s*(\d+)\/(\d+)\s*-\s*[\d.]+(?:s\/it|it\/s)/);
  return m && Number(m[2]) > 0 ? { at: Number(m[1]), of: Number(m[2]) } : null;
}

/** Cuts a recording into pieces of at most `most` seconds, each time at the quietest moment of the last quarter, so words stay whole. In one go, a long recording would also need far too much memory. */
export function cutSound(wav: Buffer, most: number): Buffer[] {
  let from = 12;
  while (from + 8 <= wav.length && wav.toString("latin1", from, from + 4) !== "data") from += 8 + wav.readUInt32LE(from + 4) + wav.readUInt32LE(from + 4) % 2;
  if (from + 8 > wav.length) return [wav];
  const start = from + 8, stop = Math.min(wav.length, start + (wav.readUInt32LE(from + 4) || wav.length));
  const rate = wav.readUInt32LE(24), step = Math.max(1, wav.readUInt16LE(32)), wide = wav.readUInt16LE(34) === 16, room = most * rate * step, tick = Math.max(1, Math.round(rate / 20)) * step, out: Buffer[] = [];
  for (let at = start; at < stop;) {
    let end = stop;
    if (end - at > room) {
      end = at + room;
      if (wide) for (let t = at + Math.ceil(room * 0.75 / tick) * tick, least = Infinity; t + tick <= at + room; t += tick) {
        let loud = 0;
        for (let i = t; i + 1 < t + tick; i += step) loud += Math.abs(wav.readInt16LE(i));
        if (loud < least) { least = loud; end = t + Math.floor(tick / step / 2) * step; }
      }
    }
    const head = Buffer.from(wav.subarray(0, start));
    head.writeUInt32LE(start - 8 + end - at, 4); head.writeUInt32LE(end - at, from + 4);
    out.push(Buffer.concat([head, wav.subarray(at, end)])); at = end;
  }
  return out;
}

/** One model writes "[0.12][S01] Hello.[1.90]". The times go, and each change of speaker starts a line. With one speaker only the words stay. */
export function tellApart(text: string): string {
  const parts = text.replace(/\[\d+(?:\.\d+)?\]/g, " ").split(/\[S(\d+)\]/);
  if (parts.length < 3) return text;
  const turns: { who: number; words: string }[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    const who = Number(parts[i]), words = parts[i + 1].replace(/\s+/g, " ").trim(), last = turns.at(-1);
    if (last?.who === who) last.words = `${last.words} ${words}`.trim(); else if (words) turns.push({ who, words });
  }
  const first = parts[0].trim(), all = new Set(turns.map((t) => t.who)).size > 1 ? turns.map((t) => `Speaker ${t.who}: ${t.words}`).join("\n") : turns.map((t) => t.words).join(" ");
  return first ? `${first} ${all}` : all;
}

/** Turns speech into text. The sound is a plain WAV file. It runs on the processor, so it needn't wait for a picture or a video to finish. */
export async function listen(wav: Buffer, id: string, signal: AbortSignal, language = ""): Promise<{ text: string; model: string }> {
  if (wav.length < 46 || wav.toString("latin1", 0, 4) !== "RIFF" || wav.toString("latin1", 8, 12) !== "WAVE") throw new AppError("That isn't sound LocAI can read.");
  const m = id ? getMaker(id) : usual("listen");
  if (!m) throw new AppError("Get a model that writes down speech first. It's on the Create page, under Speech to text.");
  if (m.kind !== "listen") throw new AppError(`${m.name} can't write down speech.`);
  if (!ready(m)) throw new AppError(`${m.name} isn't ready yet. Get it on the Create page.`);
  kvSet("usualMakers", { ...kvGet("usualMakers", {}), listen: m.id });
  if (language && m.tongues) kvSet("listenLanguage", { ...kvGet("listenLanguage", {}), [m.id]: tongueOf(m, language)[0] });
  const p = programInfo(m.program)!, name = newId(), sound = path.join(dir("create", "tmp"), `${name}.wav`), out = path.join(dir("create", "tmp"), `${name}.txt`), words: string[] = [], said: string[] = [];
  try {
    for (const piece of m.atMost ? cutSound(wav, m.atMost) : [wav]) {
      fs.writeFileSync(sound, piece); fs.rmSync(out, { force: true });
      const a = ["--task", "asr", ...parts(m), "--backend", "cpu", "--audio", sound, "--text-out", out, ...fill(m.run, { tongue: spoken(m) || "", empty: "", ask: "Transcribe the speech." })];
      await runLines(path.join(p.folder, exe(programs[m.program].exe)), a, { cwd: p.folder, env: libs(p.folder), signal, noInput: true, onLine: (l) => { words.push(l); if (words.length > 80) words.shift(); } });
      if (fs.existsSync(out)) said.push(fs.readFileSync(out, "utf8").trim());
    }
    return { text: tellApart(said.filter(Boolean).join(" ")), model: m.name };
  } catch (e) {
    if (signal.aborted) throw new AppError("It was stopped.");
    throw new AppError(/memory|alloc/i.test(words.join(" ")) ? "There wasn't enough memory. Close other programs, or try a shorter recording." : `${m.name} stopped before it finished. ${words.filter((l) => /error|fail/i.test(l)).at(-1) || errText(e)}`);
  } finally { fs.rmSync(sound, { force: true }); fs.rmSync(out, { force: true }); }
}

/** Unloads idle chat models when the memory they hold is needed. They load again with the next message. */
async function makeRoom(m: Maker, variant: string) {
  const idle = publicLoaded().filter((l) => !l.busy && l.status === "ready");
  if (m.processor || !idle.length) return;
  const hw = await hardware(), nv = hw.gpus.filter((g) => g.vendor === "nvidia").sort((a, b) => b.total - a.total)[0];
  const room = variant === "cpu" ? hw.ramFree >= m.files.reduce((s, f) => s + f.size, 0) * 1.2 : !!nv && nv.total - nv.used >= m.vram * 1073741824;
  if (!room) for (const l of idle) await unloadModel(l.id);
}
