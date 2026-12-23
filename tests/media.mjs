// Makes something real with one of the Create page's models, the way the app does: it installs the programs, downloads
// the model, makes a small result and checks it in a browser. Usage: node tests/media.mjs flux2-klein
// It prints a small copy of each picture, so a person can look at the result from the log. A pass only means that the
// result plays and moves. Bad video can pass too, so always look.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { makers, startServer } from "../dist-test/testing.mjs";

process.env.LOCAI_HELD = "1";
const id = process.argv[2], m = makers.find((x) => x.id === id), root = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), "locai-media-"));
if (!m) throw new Error(`Choose one of: ${makers.map((x) => x.id).join(", ")}`);
const s = await startServer({ dataDir: root, port: 0, token: "tok" }), base = `http://127.0.0.1:${s.port}`;
const api = async (method, p, b) => { const r = await fetch(base + p, { method, headers: { cookie: "locai=tok", "content-type": "application/json" }, body: b && JSON.stringify(b) }), j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), say = (t) => console.log(`${new Date().toISOString().slice(11, 19)} ${t}`);

await api("PATCH", "/api/settings", { searchOtherApps: false });
await api("POST", `/api/create/makers/${id}`);
for (;;) {
  const o = await api("GET", "/api/create"), now = o.makers.find((x) => x.id === id), p = o.programs[m.program], d = (await api("GET", "/api/downloads"))[0];
  if (p.job?.error || d?.error) throw new Error(p.job?.error || d.error);
  if (now.ready) { say(`Ready with ${m.program} ${p.installed.tag} ${p.installed.variant}. ${now.suits.text}`); break; }
  await wait(2000);
}
async function make(order) {
  const j = await api("POST", "/api/create", { kind: m.kind, maker: id, seed: 7, ...order });
  for (let last = ""; ; ) {
    const x = (await api("GET", "/api/jobs?kind=create")).find((y) => y.id === j.id);
    if (!x) break;
    if (x.status === "failed") { console.log((await api("GET", `/api/jobs/${j.id}`)).log.slice(-40).join("\n")); throw new Error(x.error); }
    const t = `${x.state.phase} ${x.state.at ? `${x.state.at} of ${x.state.of}` : ""}`; if (t !== last) say((last = t));
    await wait(1000);
  }
  const c = (await api("GET", "/api/creations"))[0];
  say(`Made "${c.prompt}" in ${Math.round(c.ms / 1000)} s, ${fs.statSync(path.join(root, "create/made", c.file)).size} bytes, ${JSON.stringify(c.options)}`);
  return c;
}

// Listening is tested the other way around: Windows reads a text aloud and the model has to understand it.
if (m.kind === "listen") {
  const text = "The train to the coast leaves at nine in the morning. Please bring warm clothes and something to eat.", file = path.join(root, "said.wav");
  const speak = (t) => execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, 'Sixteen', 'Mono'); $s.SetOutputToWaveFile('${file}', $f); $s.Speak('${t}'); $s.Dispose()`]);
  // Two minutes of different sentences: said over and over, one sentence makes models skip or loop in a way real speech doesn't.
  const more = ["My sister planted three apple trees behind the old barn.", "The museum closes early on Monday because of the repairs.", "He forgot his umbrella and came home completely wet.", "We need two kilos of flour and a bottle of milk.", "The doctor said the wound should heal within a week.", "Nobody knew who had left the window open during the storm.", "Our neighbor plays the violin every evening after dinner.", "The bridge was painted green to match the hills.", "Children ran across the field to catch the yellow kite.", "Please send the letter before the office closes on Friday.", "The soup tastes better when it rests for an hour.", "A small boat crossed the lake without making a sound.", "They moved the meeting because the manager was ill.", "The library bought several books about birds and fish.", "Turn left at the church and walk down to the river.", "The baker opens his shop while the town is still asleep.", "I found your keys under the cushion of the blue chair.", "The mountain road is covered with snow until April.", "She learned to swim when she was already fifty.", "The dog waited at the door until everyone was home.", "Farmers hope for rain because the ground is very dry.", "He wrote down the number and called the garage.", "The concert was short, but the audience loved it.", "Our train stopped in a tunnel for almost an hour."];
  for (const said of [text, [text, ...more].join(" ")]) {
    speak(said);
    const at = Date.now(), r = await fetch(`${base}/api/listen?model=${id}`, { method: "POST", headers: { cookie: "locai=tok" }, body: fs.readFileSync(file) }), j = await r.json();
    if (!r.ok) throw new Error(j.error);
    const list = (t) => t.toLowerCase().replace(/\b9\b(:00)?/g, "nine").match(/[a-z]+/g) || [], seconds = (fs.statSync(file).size - 44) / 32000, words = list(j.text), left = [...words];
    const missed = list(said).filter((w) => { const i = left.indexOf(w); if (i < 0) return true; left.splice(i, 1); return false; });
    say(`Heard ${Math.round(seconds)} s of speech in ${Math.round((Date.now() - at) / 1000)} s: ${j.text.slice(0, 2500)}`);
    say(`${missed.length} of ${list(said).length} words missed (${missed.slice(0, 40).join(" ")}), ${left.length} added`);
    assert.ok(missed.length <= list(said).length * 0.06, "nothing was left out"); assert.ok(left.length <= list(said).length * 0.06, "nothing was made up");
  }
  await s.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); say("Everything passed."); process.exit(0);
}

const list = [];
if (m.only) {
  // A plain drawing to start from: a red ball on a blue wall.
  const page0 = await (await chromium.launch(process.platform === "win32" ? { channel: "msedge" } : {})).newPage({ viewport: { width: 512, height: 512 } });
  await page0.setContent('<body style="margin:0;background:linear-gradient(#bcd,#789)"><div style="position:absolute;left:150px;top:180px;width:220px;height:220px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#f88,#a11)">');
  const picture = (await page0.screenshot()).toString("base64"); await page0.context().browser().close();
  list.push(await make({ prompt: m.kind === "image" ? "Make the ball green" : "The ball rolls to the right", picture, detail: "low", seconds: m.shortest || 1 }));
} else if (m.kind === "image") {
  list.push(await make({ prompt: id === "z-image-turbo" ? "A bakery window with a hand painted sign that says OPEN" : "A red bicycle leaning on a stone wall in morning light", detail: "low" }));
  if (m.from) list.push(await make({ prompt: "Make the bicycle blue", source: list[0].id, detail: "low" }));
} else if (m.kind === "video") list.push(await make({ prompt: "Waves roll onto an empty beach", detail: "low", seconds: m.shortest || 1 }));
else if (m.kind === "speech") {
  const text = "The train to the coast leaves at nine in the morning.";
  for (const o of m.describe ? [{ style: "A calm older man with a deep voice" }] : id === "kokoro" ? [{ voice: "af_heart" }, { voice: "bm_george", speed: 1.2 }] : m.voices?.length > 1 ? [m.voices[0], m.voices.at(-1)].map((v) => ({ voice: v.id })) : [{}]) list.push({ ...(await make({ prompt: text, ...o })), text });
} else list.push(await make(m.kind === "music" ? { prompt: "Slow warm piano with soft strings", seconds: 10 } : { prompt: "Heavy rain on a tin roof", seconds: 3 }));

// The browser that LocAI's window is built on has to be able to play what was made.
const files = http.createServer((q, r) => { if (q.url === "/") return r.end("<!doctype html>"); if (!list.some((c) => q.url === `/${c.file}`)) { r.statusCode = 404; return r.end(); } r.setHeader("content-type", { ".png": "image/png", ".webm": "video/webm", ".wav": "audio/wav" }[path.extname(q.url)] || "text/plain"); const data = fs.readFileSync(path.join(root, "create/made", path.basename(q.url))), part = q.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
  // Without this, the browser can't jump ahead in a clip and shows its first picture again.
  if (!part) { r.setHeader("accept-ranges", "bytes"); return r.end(data); }
  const from = Number(part[1]), to = part[2] ? Math.min(Number(part[2]), data.length - 1) : data.length - 1;
  r.writeHead(206, { "content-range": `bytes ${from}-${to}/${data.length}`, "content-length": to - from + 1 }); r.end(data.subarray(from, to + 1)); });
await new Promise((ok) => files.listen(0, "127.0.0.1", ok));
const browser = await chromium.launch(process.platform === "win32" ? { channel: "msedge" } : {}), page = await browser.newPage();
await page.goto(`http://127.0.0.1:${files.address().port}/`);
for (const c of list) {
  const r = await page.evaluate(async ([kind, url]) => {
    const small = (x, w, h) => { const k = Math.min(1, 320 / Math.max(w, h)), v = document.createElement("canvas"); v.width = w * k; v.height = h * k; const g = v.getContext("2d"); g.drawImage(x, 0, 0, v.width, v.height); const d = g.getImageData(0, 0, v.width, v.height).data; let sum = 0, sq = 0, n = 0; for (let i = 0; i < d.length; i += 4) { sum += d[i + 1]; sq += d[i + 1] ** 2; n++; } return { jpg: v.toDataURL("image/jpeg", 0.6).split(",")[1], spread: Math.sqrt(sq / n - (sum / n) ** 2) }; };
    if (kind === "image") { const i = new Image(); i.src = url; await i.decode(); return { width: i.width, height: i.height, frames: [small(i, i.width, i.height)] }; }
    if (kind === "video") {
      const v = document.createElement("video"); v.muted = true; v.src = url; v.preload = "auto";
      await new Promise((ok, bad) => { v.onloadeddata = ok; v.onerror = () => bad(new Error(v.error?.message || "can't play")); });
      const frames = [];
      for (const at of [0, 0.9]) { v.currentTime = Math.max(0.01, (Number.isFinite(v.duration) ? v.duration : 1) * at); await new Promise((ok) => { v.onseeked = ok; }); frames.push(small(v, v.videoWidth, v.videoHeight)); }
      return { width: v.videoWidth, height: v.videoHeight, seconds: v.duration, frames };
    }
    const a = await new OfflineAudioContext(1, 1, 24000).decodeAudioData(await (await fetch(url)).arrayBuffer()), d = a.getChannelData(0);
    let sq = 0, top = 0, quiet = 0; for (let i = 0; i < d.length; i++) { sq += d[i] ** 2; top = Math.max(top, Math.abs(d[i])); if (Math.abs(d[i]) < 0.002) quiet++; }
    return { seconds: a.duration, channels: a.numberOfChannels, level: Math.sqrt(sq / d.length), top, quiet: quiet / d.length };
  }, [c.kind, `/${c.file}`]);
  const { frames, ...rest } = r;
  say(`Plays: ${JSON.stringify(rest)}`);
  for (const f of frames || []) { console.log(`LOOK ${c.kind} ${f.jpg}`); assert.ok(f.spread > 8, "the picture isn't one flat color"); }
  if (c.kind === "video") assert.notEqual(frames[0].jpg, frames[1].jpg, "something moves");
  if (!frames) { assert.ok(r.level > 0.003 && r.top > 0.03, "it isn't silent"); assert.ok(r.quiet < 0.8); }
  // Speech is checked by listening with a speech recognition model.
  if (c.text && process.env.WHISPER) {
    const heard = execFileSync(process.env.WHISPER, ["-m", process.env.WHISPER_MODEL, "-f", path.join(root, "create/made", c.file), "-nt", "-np"], { encoding: "utf8" }).trim();
    say(`Heard: ${heard}`);
    const words = heard.toLowerCase().replace(/\b9\b(:00)?/, "nine").match(/[a-z]+/g) || [], want = c.text.toLowerCase().match(/[a-z]+/g);
    assert.ok(want.filter((w) => words.includes(w)).length >= want.length * 0.8, "the words can be understood");
  }
}
await browser.close(); files.close(); await s.close();
fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
say("Everything passed.");
process.exit(0);
