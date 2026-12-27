import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import * as t from "../dist-test/testing.mjs";

// A disposable stand-in for the desktop key store. Only the handle goes in SQLite.
function keyStore() {
  const values = new Map();
  return {
    encrypt(text) { const handle = randomUUID(); values.set(handle, text); return handle; },
    decrypt(handle) { if (!values.has(handle)) throw Error("Locked"); return values.get(handle); },
  };
}

async function fixture(run) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "locai-keys-"));
  let server;
  const reopen = async (cipher) => {
    await server?.close();
    server = await t.startServer({ dataDir, port: 0, token: "test", cipher });
  };
  const api = async (route, body, method = body ? "PUT" : "GET") => {
    const r = await fetch(`http://127.0.0.1:${server.port}/api/${route}`, {
      method, headers: { cookie: "locai=test", "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const result = await r.json().catch(() => null);
    if (!r.ok) throw Error(result?.error);
    return result;
  };
  try {
    await reopen();
    await run({ reopen, api, put: (key) => api("searchers/brave/key", { key }), used: async () => (await api("searchers")).find((s) => s.id === "brave").saved });
  } finally {
    await server?.close();
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  }
}

const stored = (key = "search:brave") => t.db.prepare("SELECT value FROM secrets WHERE key=?").get(key)?.value;
const seed = (key, value) => t.db.prepare("INSERT INTO secrets VALUES(?,?)").run(key, value);

test("session credentials never reach disk or carry over across launches", () => fixture(async ({ api, put, used, reopen }) => {
  assert.deepEqual((await api("status")).secretStorage, { persistent: false, legacy: false });
  await put("session fixture");
  assert.equal(await used(), true);
  assert.equal(stored(), undefined);
  await put("");
  assert.equal(await used(), false);
  await put("another fixture");
  await reopen();
  assert.equal(await used(), false);
  assert.equal(stored(), undefined);
}));

test("protected credentials survive a restart and a temporary loss of key storage", () => fixture(async ({ api, reopen, put, used }) => {
  const store = keyStore();
  await reopen(store);
  assert.deepEqual((await api("status")).secretStorage, { persistent: true, legacy: false });
  await put("protected fixture");
  const handle = stored();
  assert.equal(store.decrypt(handle), "protected fixture");
  await reopen();
  assert.equal(await used(), false);
  await put("temporary fixture");
  assert.equal(stored(), handle);
  await reopen(store);
  assert.equal(await used(), true);
  assert.equal(store.decrypt(stored()), "protected fixture");
  await put("");
  assert.equal(stored(), undefined);
}));

test("legacy keys migrate only after a verified round trip, without exposing their value", () => fixture(async ({ api, put, used, reopen }) => {
  const old = "plain:" + Buffer.from("legacy fixture").toString("base64"), store = keyStore();
  seed("search:brave", old);
  await reopen();
  assert.deepEqual((await api("status")).secretStorage, { persistent: false, legacy: true });
  assert.equal(await used(), false);
  assert.equal(stored(), old);
  await reopen({ ...store, decrypt: () => "bad round trip" });
  assert.equal(stored(), old);
  assert.equal(await used(), false);
  await assert.rejects(put("new fixture"), /couldn't protect/);
  assert.equal(stored(), old);
  await reopen(store);
  assert.equal(store.decrypt(stored()), "legacy fixture");
  assert.equal(await used(), true);
  assert.deepEqual((await api("status")).secretStorage, { persistent: true, legacy: false });
  assert.ok(!JSON.stringify(await api("searchers")).includes("legacy fixture"));
}));

test("a locked phone identity leaves its key and paired phones untouched", () => fixture(async ({ api, reopen }) => {
  seed("link", "locked fixture");
  t.kvSet("link", { on: true, far: false, phones: [{ id: "phone", name: "Fixture" }] });
  await reopen();
  const state = await api("phone");
  assert.equal(state.running, false);
  assert.match(state.problem, /saved phone key/);
  assert.equal(state.phones[0].id, "phone");
  assert.equal(stored("link"), "locked fixture");
}));

test("changing a tool destination with temporary credentials retires the old destination's keys", () => fixture(async ({ api, reopen }) => {
  const store = keyStore();
  await reopen(store);
  const { id } = await api("mcp", { name: "Fixture", type: "command", target: "fixture-a", enabled: false, secrets: { OLD: "old" }, clientSecret: "previous" }, "POST");
  assert.ok(stored(`mcp:${id}`) && stored(`mcp-client:${id}`));
  await reopen();
  await api("mcp", { id, target: "fixture-b", secrets: { NEW: "temporary" }, clientSecret: "temporary" }, "POST");
  assert.deepEqual((await api("mcp"))[0].keys, ["NEW"]);
  assert.equal(stored(`mcp:${id}`), undefined);
  assert.equal(stored(`mcp-client:${id}`), undefined);
  await reopen(store);
  assert.deepEqual((await api("mcp"))[0].keys, []);
}));
