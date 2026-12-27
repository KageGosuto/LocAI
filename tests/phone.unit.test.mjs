import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import dgram from "node:dgram";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { after, before, test } from "node:test";
import { fakePhone, farDoor, readLink } from "./fake-phone.mjs";

// Another test file may have the usual port open at the same time.
const port = 8791;
process.env.LOCAI_PHONE_PORT = String(port);
// No relay and no internet: the test device is told where the computer listens.
process.env.LOCAI_RELAY = "none";
const { addresses, Gestures, isNear, farPorts, kvGet, kvSet, makeCert, phoneMay, Program, startServer, typed } = await import("../dist-test/testing.mjs");
let s, cookie;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "locai-phone-")), views = [];
const screen = { problem: () => "", open: (o) => { const v = { ...o, got: [], closed: false }; views.push(v); o.send(JSON.stringify({ t: "screens", list: [] })); return { message: (m) => v.got.push(m), close: () => { v.closed = true; } }; } };
// What LocAI asks of the desktop app: to start at sign-in, to come back after a crash, and to keep the computer awake for a phone.
const asks = { start: false, guard: false, awake: false };
const desk = { start: { get: () => ({ on: asks.start, blocked: false }), set: (v) => { asks.start = v; } }, guard: (v) => { asks.guard = v; }, awake: (v, why) => { if (why === "phone") asks.awake = v; } };
const wait = async (f) => { for (let i = 0; i < 200; i++) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 25)); } throw new Error("Timed out"); };
const api = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${s.port}/api/${p}`, { method: m, headers: { cookie, ...(b ? { "content-type": "application/json" } : {}) }, body: b && JSON.stringify(b) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
const newPhone = async () => fakePhone(makeCert(), readLink((await api("POST", "phone/pair")).link));
const letIn = async (p, screen = false) => { const asked = p.pair(); const { asking } = await wait(async () => { const x = await api("GET", "phone"); return x.asking && x; }); assert.equal(asking.code, p.code); await api("POST", "phone/answer", { ok: true, screen, code: asking.code }); return asked; };

before(async () => {
  s = await startServer({ dataDir: dir, port: 0, screen, desk });
  cookie = `locai=${new URL(s.url).searchParams.get("token")}`;
});
after(async () => { await s.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test("only home and private networks count as near", () => {
  for (const ip of ["127.0.0.1", "192.168.1.20", "10.0.0.4", "172.20.1.1", "100.100.4.4", "::ffff:192.168.0.2"]) assert.ok(isNear(ip), ip);
  for (const ip of ["8.8.8.8", "172.32.0.1", "100.128.0.1", "192.169.0.1", "", "::1", "2001:db8::1", "300.1.1.1"]) assert.ok(!isNear(ip), ip);
  assert.deepEqual(addresses({ "vEthernet (WSL)": [{ family: "IPv4", address: "172.20.0.1" }], Tailscale: [{ family: "IPv4", address: "100.90.1.2" }], "Wi-Fi": [{ family: "IPv4", address: "192.168.1.5" }], Dial: [{ family: "IPv4", address: "81.2.3.4" }] }), ["192.168.1.5", "100.90.1.2", "172.20.0.1"]);
});
test("a phone reaches chats and nothing that changes the computer", () => {
  for (const [m, p] of [["GET", "/api/chats"], ["POST", "/api/chats/ab12/send"], ["POST", "/api/runs/ab12/approve"], ["GET", "/api/media/ab12.png"], ["DELETE", "/api/chats/ab12"], ["GET", "/api/programs"], ["GET", "/api/programs/blender/watch"]]) assert.ok(phoneMay(m, p), p);
  for (const [m, p] of [["PATCH", "/api/settings"], ["POST", "/api/mcp"], ["PUT", "/api/phone"], ["GET", "/api/phone"], ["POST", "/api/phone/pair"], ["PATCH", "/api/phone/x"], ["PUT", "/api/hf-token"], ["GET", "/api/access/log"], ["GET", "/api/media/../settings"], ["GET", "/api/media/%2e%2e"], ["POST", "/api/skills"], ["GET", "/api/chats/a/b/c"], ["GET", "/open"], ["POST", "/api/programs/godot/take"], ["POST", "/api/programs/godot/give"], ["GET", "/api/programs/godot/live"], ["POST", "/api/programs/godot/watch"], ["GET", "/api/godot"], ["POST", "/api/godot/games"], ["POST", "/api/godot/close"], ["DELETE", "/api/godot/games/x"]]) assert.ok(!phoneMay(m, p), p);
});
test("getting and deleting models is one permission, and covers only that", () => {
  for (const [m, p] of [["DELETE", "/api/models/ab12"], ["POST", "/api/hub/download"], ["GET", "/api/hub/versions"], ["POST", "/api/ollama/download"], ["POST", "/api/models/link"], ["POST", "/api/magnitude/get"], ["GET", "/api/create"], ["POST", "/api/create/makers/kokoro-82m"], ["DELETE", "/api/create/makers/kokoro-82m"], ["POST", "/api/downloads/ab12/pause"], ["DELETE", "/api/downloads/ab12"], ["POST", "/api/engine/install"]]) { assert.ok(phoneMay(m, p), p); assert.ok(!phoneMay(m, p, false), `${p} when it is off`); }
  for (const [m, p] of [["POST", "/api/models/file"], ["POST", "/api/models/ab12/load"], ["POST", "/api/create"], ["DELETE", "/api/creations/ab12"], ["GET", "/api/hub/datasets"], ["POST", "/api/hub/datasets"], ["GET", "/api/jobs/ab12"], ["DELETE", "/api/jobs/ab12"], ["POST", "/api/jobs/ab12/stop"], ["DELETE", "/api/models/../settings"], ["DELETE", "/api/models"]]) assert.ok(!phoneMay(m, p), p);
  assert.ok(phoneMay("GET", "/api/chats", false));
});
test("the link is closed until it is turned on", async () => {
  const st = await api("GET", "phone");
  assert.equal(st.on, false);
  await assert.rejects(api("POST", "phone/pair"));
  await assert.rejects(new Promise((ok, no) => http.get({ port: st.port, host: "127.0.0.1" }, ok).on("error", no)));
});
test("pairing, chatting, the screen and removal", async (t) => {
  await api("PUT", "phone", { on: true });
  const stranger = https.request({ port, host: "127.0.0.1", path: "/hello", rejectUnauthorized: false });
  await assert.rejects(new Promise((ok, no) => { stranger.on("response", ok).on("error", no); stranger.end(); }), "no certificate");

  const p = await newPhone();
  assert.equal((await p.request("GET", "/hello")).status, 401);
  assert.equal((await p.request("GET", "/api/chats")).status, 401);
  await t.test("a wrong secret is refused and doesn't use up the code", async () => { assert.equal((await p.pair("x", Buffer.alloc(16).toString("base64url"))).status, 403); });
  assert.deepEqual(asks, { start: false, guard: false, awake: false }, "nobody is paired yet");
  assert.equal((await letIn(p)).status, 200);
  await t.test("LocAI stays reachable for a paired phone, as far as the person wants", async () => {
    assert.deepEqual(asks, { start: true, guard: true, awake: true });
    await api("PUT", "phone", { awake: false }); assert.equal((await api("GET", "phone")).awake, false);
    await api("POST", "agents/background", { start: false }); assert.deepEqual(asks, { start: false, guard: true, awake: false });
    await api("POST", "agents/background", { start: true }); await api("PUT", "phone", { awake: true }); assert.deepEqual(asks, { start: true, guard: true, awake: true });
  });
  await t.test("a code works once", async () => { const q = await newPhone(); const other = fakePhone(makeCert(), { ...readLink((await api("POST", "phone/pair")).link) }); assert.equal((await q.pair()).status, 403); other.close(); q.close(); await api("DELETE", "phone/pair"); });
  await t.test("declining keeps the phone out", async () => { const q = await newPhone(), asked = q.pair("Nosy"); const { asking } = await wait(async () => { const x = await api("GET", "phone"); return x.asking && x; }); await assert.rejects(api("POST", "phone/answer", { ok: true, code: "000000x" })); await api("POST", "phone/answer", { ok: false, code: asking.code }); assert.equal((await asked).status, 403); assert.equal((await q.request("GET", "/hello")).status, 401); q.close(); });

  assert.equal((await p.request("GET", "/hello")).json.screen, false);
  const { id } = (await p.request("POST", "/api/chats", JSON.stringify({ model: "local:x" }))).json;
  assert.ok((await p.request("GET", "/api/chats")).json.some((c) => c.id === id));
  const status = (await p.request("GET", "/api/status")).json;
  assert.equal(status.settings.access, "off");
  assert.ok(!("dataDir" in status) && !("accessFolders" in status.settings) && !("hardware" in status));
  const no = await p.request("PATCH", "/api/settings", JSON.stringify({ access: "full" }));
  assert.equal(no.status, 403);
  assert.equal((await api("GET", "status")).settings.access, "off");
  await t.test("web pages can't use it", async () => { await assert.rejects(p.request("GET", "/api/chats", undefined, { headers: { origin: "https://evil.example" } })); });

  const openScreen = () => new Promise((ok) => { const w = p.screen(), got = []; w.on("message", (d) => got.push(JSON.parse(d))); w.on("close", () => { w.over = true; }); w.on("error", () => {}); setTimeout(() => ok({ w, got }), 400); });
  await t.test("the screen needs its own yes", async () => { const { got, w } = await openScreen(); assert.equal(got[0].t, "end"); assert.ok(w.over); assert.equal(views.length, 0); });
  const phone = (await api("GET", "phone")).phones[0];
  await api("PATCH", `phone/${phone.id}`, { screen: true });
  await t.test("the screen opens, takes input and stops at once", async () => {
    const { got, w } = await openScreen();
    assert.equal(got[0].t, "screens");
    w.send(JSON.stringify({ t: "click", b: "left" })); w.send("not json");
    await wait(() => views[0].got.length === 1);
    assert.equal((await api("GET", "phone")).phones[0].watching, true);
    views[0].stop();
    await wait(() => w.over);
    assert.ok(views[0].closed);
    assert.equal((await api("GET", "phone")).phones[0].screen, false);
    assert.equal((await openScreen()).got[0].t, "end");
  });
  await t.test("a phone deletes models until that is turned off for it", async () => {
    assert.equal((await p.request("GET", "/hello")).json.models, true); assert.ok(status.free > 0);
    const file = path.join(dir, "models", "acme", "Tiny", "tiny.gguf"); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, "GGUF");
    const mine = async () => (await api("GET", "models?fresh")).find((m) => m.path === file), m = await mine();
    await api("PATCH", `phone/${phone.id}`, { models: false });
    assert.equal((await p.request("GET", "/hello")).json.models, false);
    const no = await p.request("DELETE", `/api/models/${m.id}`); assert.equal(no.status, 403); assert.match(no.json.error, /off for this phone/); assert.ok(fs.existsSync(file));
    assert.equal((await p.request("GET", "/api/models")).status, 200, "a chat still needs the list");
    await api("PATCH", `phone/${phone.id}`, { screen: false }); assert.equal((await api("GET", "phone")).phones[0].models, false, "another switch leaves it alone");
    await api("PATCH", `phone/${phone.id}`, { models: true });
    assert.equal((await p.request("DELETE", `/api/models/${m.id}`)).status, 200); assert.ok(!fs.existsSync(file) && !(await mine()));
  });
  await t.test("long lists travel packed, and only the engines' work is shown", async () => {
    const r = await p.request("GET", "/api/create", undefined, { headers: { "accept-encoding": "gzip" } }), text = gunzipSync(r.raw).toString();
    assert.equal(r.headers["content-encoding"], "gzip"); assert.ok(JSON.parse(text).makers.length > 50 && r.raw.length < text.length / 3);
    assert.deepEqual((await p.request("GET", "/api/jobs?kind=train")).json, (await api("GET", "jobs?kind=engine")));
  });
  await t.test("a phone that lost the address can find it", async () => {
    const u = dgram.createSocket("udp4"), print = p.print ?? readLink((await api("POST", "phone/pair")).link).print; await api("DELETE", "phone/pair");
    const answer = new Promise((ok) => u.once("message", (m) => ok(m.toString())));
    u.send("LocAI? wrong", port, "127.0.0.1");
    u.send(`LocAI? ${createHash("sha256").update(`find ${print}`).digest("base64url").slice(0, 22)}`, port, "127.0.0.1");
    assert.equal(await answer, `LocAI! ${port}`); u.close();
  });
  await t.test("a phone watches a program live and can't touch it", async () => {
    const shown = [], looks = [], program = new Program("sketch", "Sketch", { show: async (on) => { shown.push(on); }, watch: (on) => looks.push(on) });
    program.update({ running: true, project: "Boat", chat: id, run: "r1", model: "Mock", doing: "Adding a sail", handle: "1234" });
    const seen = (await p.request("GET", "/api/programs")).json.find((x) => x.id === "sketch");
    assert.equal(seen.doing, "Adding a sail"); assert.ok(!("handle" in seen) && !("run" in seen)); assert.equal(seen.window, true);
    program.update({ window: false }); assert.equal((await p.request("GET", "/api/programs")).json.find((x) => x.id === "sketch").window, false); program.update({ window: true });
    let text = "", stop; const got = () => text.split("\n\n").filter((x) => x.startsWith("data: ")).flatMap((x) => { try { return [JSON.parse(x.slice(6))]; } catch { return []; } });
    void p.request("GET", "/api/programs/sketch/watch", undefined, { body: (d) => { text += d; }, stop: (f) => { stop = f; } }).catch(() => {});
    await wait(() => got()[0]?.state?.project === "Boat"); assert.deepEqual(looks, [true]);
    program.pictured(Buffer.from("one")); await wait(() => got().some((x) => x.picture === Buffer.from("one").toString("base64")));
    program.update({ doing: "Painting it" }); await wait(() => got().some((x) => x.state?.doing === "Painting it"));
    for (const [m, path] of [["POST", "take"], ["POST", "give"], ["POST", "watch"], ["GET", "live"]]) assert.equal((await p.request(m, `/api/programs/sketch/${path}`, m === "POST" ? "{}" : undefined)).status, 403, path);
    assert.deepEqual(shown, []); assert.equal(program.state.by, "model");
    stop(); await wait(() => looks.length === 2); assert.deepEqual(looks, [true, false], "no pictures are made once nobody looks");
  });
  await t.test("turning the link off also ends a connection that is still being set up", async () => {
    const c = net.connect(port, "127.0.0.1"); await new Promise((r) => c.once("connect", r)); await new Promise((r) => setTimeout(r, 100));
    await api("PUT", "phone", { on: false });
    const got = await new Promise((r) => { const e = tls.connect({ socket: c, ...makeCert(), rejectUnauthorized: false }, () => { e.on("data", () => r("an answer")); e.write("GET /hello HTTP/1.1\r\nhost: a\r\n\r\n"); }); e.on("error", () => r("closed")); e.on("close", () => r("closed")); setTimeout(() => r("nothing"), 3000).unref(); });
    c.destroy(); await api("PUT", "phone", { on: true });
    assert.equal(got, "closed");
  });
  await t.test("removing a phone ends its open connections", async () => {
    let ended = false;
    p.request("GET", "/api/events", undefined, { body: () => {} }).then(() => { ended = true; }, () => { ended = true; });
    await wait(async () => (await api("GET", "phone")).phones[0].online);
    await new Promise((r) => setTimeout(r, 200));
    await api("DELETE", `phone/${phone.id}`);
    await wait(() => ended);
    assert.equal((await p.request("GET", "/hello")).status, 401);
  });
  p.close();
  await api("PUT", "phone", { on: false });
  await assert.rejects(p.request("GET", "/hello"));
  assert.deepEqual(asks, { start: false, guard: false, awake: false }, "no phone may connect any more");
});

test("a phone gets in from anywhere, and a stranger doesn't", async () => {
  await api("PUT", "phone", { on: true });
  const at = farPorts().filter((p) => p.startsWith("0.0.0.0")).map((p) => p.replace("0.0.0.0", "127.0.0.1")), link = readLink((await api("POST", "phone/pair")).link);
  assert.match(link.far, /^[0-9a-f]{64}$/);
  const mine = await farDoor(link.far, { at }), p = fakePhone(makeCert(), link, mine);
  assert.equal((await letIn(p, true)).status, 200);
  const me = (await api("GET", "phone")).phones.at(-1); assert.equal(me.far, true);
  const { json: hi } = await p.request("GET", "/hello"); assert.equal(hi.far.id, link.far);
  // What a phone may do stays the same.
  assert.equal((await p.request("GET", "/api/chats")).status, 200); assert.equal((await p.request("PATCH", "/api/settings", "{}")).status, 403);
  const big = "x".repeat(3e6), { json: chat } = await p.request("POST", "/api/chats", "{}"); assert.equal((await p.request("PATCH", `/api/chats/${chat.id}`, JSON.stringify({ title: big }))).status < 500, true);
  const got = []; let stop; const events = p.request("GET", "/api/events", undefined, { body: (d) => got.push(d), stop: (f) => { stop = f; } }).catch(() => {});
  await wait(() => got.length);
  await api("PATCH", `chats/${chat.id}`, { title: "From afar" }); await wait(() => got.join("").includes("chats")); stop(); await events;
  // Without a pairing, the connection ends before anything of LocAI is reached.
  const other = await farDoor(link.far, { at });
  assert.match(await Promise.race([other.connection.closed(), new Promise((r) => setTimeout(() => r("still open"), 5000))]), /unknown/);
  await assert.rejects(fakePhone(makeCert(), link, other).request("GET", "/hello"));
  // A phone that was paired before this existed says its key at home, and gets in after that.
  const old = await newPhone(); await letIn(old);
  const later = await farDoor(link.far, { at, key: Buffer.alloc(32, 7) }); await later.connection.closed();
  assert.equal((await old.request("GET", "/hello", undefined, { headers: { "x-locai-far": later.id } })).status, 200);
  const again = await farDoor(link.far, { at, key: Buffer.alloc(32, 7) }); assert.equal(again.id, later.id);
  assert.equal(await Promise.race([again.connection.closed(), new Promise((r) => setTimeout(() => r("open"), 800))]), "open");
  // Removing a phone hangs up on it, and the switch closes the way for all.
  await api("DELETE", `phone/${me.id}`); assert.match(await mine.connection.closed(), /removed/);
  await api("PUT", "phone", { far: false }); assert.equal((await old.request("GET", "/hello")).json.far, undefined); assert.equal(readLink((await api("POST", "phone/pair")).link).far, undefined);
  await api("PUT", "phone", { far: true }); await api("DELETE", "phone/pair");
  await Promise.all([mine, other, later, again].map((d) => d.close())); p.close(); old.close();
});
test("an update doesn't open an older link to the internet by itself", async () => {
  // The link that these tests turned on for the first time has it on.
  const first = await api("GET", "phone"); assert.deepEqual([first.far.on, first.far.isNew], [true, false]);
  // Now as 0.4.0 left it: on, and without a word about this.
  const again = async () => { await s.close(); s = await startServer({ dataDir: dir, port: 0, screen, desk }); cookie = `locai=${new URL(s.url).searchParams.get("token")}`; await wait(async () => (await api("GET", "phone")).running); return (await api("GET", "phone")).far; };
  const { far, farNew, ...old } = kvGet("link"); kvSet("link", old);
  let now = await again(); assert.deepEqual([now.on, now.isNew], [false, true]); assert.deepEqual(farPorts(), []);
  assert.equal(readLink((await api("POST", "phone/pair")).link).far, undefined); await api("DELETE", "phone/pair");
  // Turning the link off and on, or starting again, doesn't change it. Only the person does.
  await api("PUT", "phone", { on: false }); await api("PUT", "phone", { on: true }); assert.deepEqual(farPorts(), []);
  now = await again(); assert.deepEqual([now.on, now.isNew], [false, true]);
  await api("PUT", "phone", { far: true }); now = await again(); assert.deepEqual([now.on, now.isNew], [true, false]); await wait(() => farPorts().length);
});
test("touches become mouse actions", async () => {
  const log = [], g = new Gestures({ by: (x, y) => log.push(["by", x, y]), to: (x, y) => log.push(["to", x, y]), click: (b, n) => log.push([b, n]), hold: (d) => log.push(["hold", d]), scroll: (x, y) => log.push(["scroll", x, y]), zoom: (k) => log.push(["zoom", k]) });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), take = () => log.splice(0);
  const down = (id, x, y) => g.down({ id, x, y }), move = (id, x, y) => g.move({ id, x, y });
  down(1, 50, 50); g.up(1); await sleep(300); assert.deepEqual(take(), [["left", 1]]);
  down(1, 50, 50); g.up(1); await sleep(60); down(1, 50, 50); g.up(1); await sleep(300); assert.deepEqual(take(), [["left", 2]]);
  down(1, 50, 50); move(1, 80, 50); g.up(1); assert.deepEqual(take(), [["by", 30, 0]]);
  down(1, 50, 50); g.up(1); await sleep(60); down(1, 50, 50); move(1, 80, 50); g.up(1); await sleep(600); assert.deepEqual(take(), [["hold", true], ["by", 30, 0], ["hold", false]]);
  down(1, 50, 50); await sleep(700); g.up(1); assert.deepEqual(take(), [["right", 1]]);
  down(1, 50, 50); down(2, 90, 50); g.up(1); g.up(2); assert.deepEqual(take(), [["right", 1]]);
  down(1, 50, 50); down(2, 90, 50); move(1, 50, 80); move(2, 90, 80); move(1, 50, 90); g.up(1); g.up(2); assert.ok(take().every((x) => x[0] === "scroll"));
  down(1, 50, 50); down(2, 90, 50); move(2, 150, 50); move(2, 170, 50); g.up(1); g.up(2); assert.ok(take().every((x) => x[0] === "zoom"));
  g.mode = "touch";
  down(1, 50, 50); g.up(1); assert.deepEqual(take(), [["to", 50, 50], ["left", 1]]);
  down(1, 50, 50); move(1, 80, 50); g.cancel(); assert.deepEqual(take(), [["to", 50, 50], ["hold", true], ["to", 80, 50], ["hold", false]]);
});
test("typing sends only what changed", () => {
  assert.deepEqual(typed(" hel", " hello"), { remove: 0, add: "lo" });
  assert.deepEqual(typed(" teh", " the "), { remove: 2, add: "he " });
  assert.deepEqual(typed(" ", ""), { remove: 1, add: "" });
  assert.deepEqual(typed(" a", " a👍"), { remove: 0, add: "👍" });
});
