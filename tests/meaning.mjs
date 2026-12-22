// Checks search by meaning with the real engine and the real model: node tests/meaning.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer } from "../dist-test/testing.mjs";

const root = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), "locai-meaning-")), s = await startServer({ dataDir: root, port: 0, token: "tok" }), base = `http://127.0.0.1:${s.port}/api/`;
const api = async (method, p, b) => { const r = await fetch(base + p, { method, headers: { cookie: "locai=tok", ...(b && typeof b !== "string" ? { "content-type": "application/json" } : {}) }, body: b && (typeof b === "string" ? b : JSON.stringify(b)) }), j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
const until = async (f, min) => { for (const t = Date.now(); Date.now() - t < min * 60000; await new Promise((r) => setTimeout(r, 1000))) { const v = await f(); if (v) return v; } throw new Error("Timed out"); };
const job = await api("POST", "engine/install"), done = await until(async () => { const j = await api("GET", `jobs/${job.id}`); return j.status !== "running" && j; }, 10);
assert.equal(done.status, "done", done.error);
const { id } = await api("POST", "collections", { name: "House" });
const texts = {
  key: "The spare key hangs behind the blue kettle in the pantry.", car: "Bring the automobile to the garage every spring so that they can change the oil and check the brakes.", bin: "Paper is collected on Mondays and glass on the first Thursday of the month.",
  cat: "Miso eats twice a day. Dry food in the morning, half a tin of tuna at night.", heat: "If the radiators stay cold, press the red button on the boiler for three seconds and wait.", wifi: "The network is called Birdhouse. The password is on a card in the drawer of the hall table.",
  rent: "We pay the landlord 950 euros on the third of each month by bank transfer.", garden: "Tomatoes need water every evening in July. The roses can go three days without.", doctor: "Dr. Okafor's practice is on Mill Lane and takes calls from eight until noon.", trip: "The ferry to the island leaves at 7:40 and the crossing takes two hours.",
};
for (const [n, t] of Object.entries(texts)) await api("POST", `collections/${id}/documents?name=${n}.txt`, t);
await api("POST", "meaning");
const at = Date.now(), m = await until(async () => { const m = await api("GET", "meaning"); if (m.problem || m.download?.error) throw new Error(m.problem || m.download.error); return m.here && m.done === m.passages && m; }, 20);
console.log(`${m.done} passages ready after ${Math.round((Date.now() - at) / 1000)} s, with the download`);
let good = 0, all = 0;
for (const [q, want] of [["How do I get into the house if I locked myself out?", "key"], ["When is my vehicle due for a service?", "car"], ["When do they pick up the recycling?", "bin"], ["What should I feed my pet?", "cat"], ["It's freezing in here, what can I do?", "heat"], ["How do I get online as a guest?", "wifi"], ["¿Cuánto cuesta el alquiler?", "rent"], ["Wann fährt das Schiff ab?", "trip"], ["I feel ill, who can I phone?", "doctor"], ["Who won the 1998 football world cup?", null]]) {
  const t = Date.now(), hits = (await api("GET", `collections/${id}/search?q=${encodeURIComponent(q)}`)).map((h) => h.name.slice(0, -4)), ok = want ? hits[0] === want : true;
  all++; good += ok; const line = `${ok ? "good" : "BAD "} ${Date.now() - t} ms ${q} -> ${hits.join(", ") || "nothing"}`; console.log(line);
  if (process.env.GITHUB_ACTIONS && (!ok || !want)) console.log(`::notice title=meaning::${line}`);
}
console.log(`::notice title=meaning::${good} of ${all}`);
await s.close();
process.exit(good >= all - 1 ? 0 : 1);
