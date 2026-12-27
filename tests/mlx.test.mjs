// LocAI without the real MLX: which parts are chosen, how its models are told apart, and what a chat sends to it.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { mockHub } from "./mock-hub.mjs";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-mlx-"))), H = { cookie: "locai=tok" }, win = process.platform === "win32";
let t, s, hub, base;
const api = async (m, p, b) => { const r = await fetch(`${base}/api/${p}`, { method: m, headers: { ...H, ...(b ? { "content-type": "application/json" } : {}) }, body: b && JSON.stringify(b) }), j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
const until = async (f) => { for (const at = Date.now(); Date.now() - at < 8000; ) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 30)); } throw new Error("Timed out"); };
const make = (where, config, names = ["model.safetensors", "tokenizer.json"]) => { fs.mkdirSync(where, { recursive: true }); for (const n of names) fs.writeFileSync(path.join(where, n), Buffer.alloc(1000, 7)); fs.writeFileSync(path.join(where, "config.json"), JSON.stringify(config)); fs.writeFileSync(path.join(where, "tokenizer_config.json"), JSON.stringify({ chat_template: "{% if tools %}<tool_call>{% endif %}" })); };
const own = path.join(root, "own"), small = { quantization: { group_size: 64, bits: 4 }, max_position_embeddings: 4096 };
const find = async (name) => (await api("GET", "models?fresh")).find((m) => m.name.endsWith(name));

before(async () => {
  make(path.join(root, "hub/demo/tiny-4bit"), { model_type: "llama", ...small });
  make(path.join(root, "hub/demo/odd-4bit"), { model_type: "brandnew", ...small });
  make(path.join(own, "a/small"), { model_type: "llama", ...small });
  make(path.join(own, "a/odd"), { model_type: "brandnew", ...small });
  make(path.join(own, "a/whole"), { model_type: "llama", max_position_embeddings: 4096 });
  make(path.join(own, "a/gptq"), { model_type: "llama", quantization_config: { quant_method: "gptq", bits: 4 } });
  fs.mkdirSync(path.join(root, "hub/demo/gguf/lora"), { recursive: true }); for (const f of ["big-Q4_K_M.gguf", "big-DSpark.gguf", "lora/big.gguf"]) fs.writeFileSync(path.join(root, "hub/demo/gguf", f), "x");
  hub = await mockHub(path.join(root, "hub"));
  t = await import("../dist-test/testing.mjs");
  s = await t.startServer({ dataDir: path.join(root, "data"), port: 0, token: "tok" });
  base = `http://127.0.0.1:${s.port}`;
  await api("PATCH", "settings", { hfEndpoint: hub.url, searchOtherApps: false, modelFolders: [own] });
});
after(async () => { await s.close(); hub.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); setTimeout(() => process.exit(), 200).unref(); });

test("each computer gets the MLX that suits it", () => {
  const pc = { platform: "win32", arch: "x64", gpus: [{ vendor: "nvidia" }], cuda: 13.1 }, pick = (x) => { const p = t.mlxParts({ ...pc, ...x }); return [p.variant, p.parts[0]?.split("=")[0], !!p.why]; };
  assert.deepEqual(pick({}), ["cuda", "mlx-cuda-13", false]);
  assert.deepEqual(pick({ cuda: 12.8, platform: "linux" }), ["cuda", "mlx-cuda-12", false]);
  assert.deepEqual(pick({ cuda: 12.2 }), [undefined, undefined, true], "an old driver is explained");
  assert.deepEqual(pick({ gpus: [{ vendor: "amd" }] }), [undefined, undefined, false], "too slow to offer");
  assert.deepEqual(pick({ platform: "darwin", arch: "arm64", gpus: [] }), ["metal", undefined, false]);
  assert.deepEqual(pick({ platform: "darwin", gpus: [] }), [undefined, undefined, false]);
});

test("without MLX its models say what they need, and nothing else tries to use them", async () => {
  const m = await find("small");
  assert.ok(m.onlyMlx && !m.mlx); assert.match(m.problem, /needs MLX/);
  await assert.rejects(api("POST", `models/${m.id}/load`, {}), /needs MLX/);
  await assert.rejects(api("POST", "export", { kind: "model", source: m.id, format: "gguf", name: "x" }), /original weights/);
  const w = await find("whole"); assert.ok(!w.mlx && !w.onlyMlx && !w.problem);
  await assert.rejects(api("POST", `models/${w.id}/load`, {}), /GGUF/);
});

function installMockMlx() {
  // Any program will do as its Python here, because nothing is loaded.
  const py = path.join(root, "data/mlx/env", win ? "Scripts/python.exe" : "bin/python"); fs.mkdirSync(path.dirname(py), { recursive: true }); fs.writeFileSync(py, "");
  t.kvSet("mlx", { mlx: "0.33.0", lm: "0.32.2", variant: "cuda", types: ["llama"], sees: [] });
}
test("with MLX, models of a known type can be used", async () => {
  installMockMlx();
  const m = await find("small"); assert.ok(m.mlx && m.info.tools && !m.problem);
  assert.match((await find("odd")).problem, /doesn't know this type/);
  assert.ok((await find("whole")).mlx, "original weights run as they are");
  assert.ok(!(await find("gptq")).mlx, "weights made smaller in another way don't");
  const state = await api("GET", "mlx"); assert.ok(state.installed && !state.newer);
  t.kvSet("mlx", { ...t.kvGet("mlx"), lm: "0.1.0" }); assert.ok((await api("GET", "mlx")).newer);
});

test("MLX estimates use NVIDIA memory for CUDA and unified memory for Metal", () => {
  const hw = (vendor) => ({ ram: 32e9, gpus: vendor ? [{ vendor, total: 8e9 }] : [] });
  assert.equal(t.mlxFit(1000, hw(), false), "too-big");
  assert.equal(t.mlxFit(1000, hw("amd"), false), "too-big");
  assert.equal(t.mlxFit(1000, hw("nvidia"), false), "gpu");
  assert.equal(t.mlxFit(9e9, hw("nvidia"), false), "too-big");
  assert.equal(t.mlxFit(1000, hw("apple"), true), "gpu");
});

test("models from Hugging Face say what they need before the download", async () => {
  installMockMlx();
  assert.deepEqual((await api("GET", "hub/versions?repo=demo/gguf")).versions.map((v) => v.key), ["big-Q4_K_M.gguf"], "helper files are no versions");
  assert.equal((await api("GET", "hub/models?kind=mlx")).filter((m) => m.id !== "demo/gguf").length, 2);
  const hw = (await api("GET", "status")).hardware;
  const v = await api("GET", "hub/mlx?repo=demo/tiny-4bit"); assert.deepEqual([v.quant, v.size, v.why, v.fit], ["4-bit", 1000, "", t.mlxFit(1000, hw, false)]);
  assert.match((await api("GET", "hub/mlx?repo=demo/odd-4bit")).why, /brandnew/);
  await api("POST", "hub/download", { repo: "demo/tiny-4bit", weights: true });
  await until(async () => (await api("GET", "downloads"))[0]?.status === "done");
  const m = await find("demo/tiny-4bit"); assert.ok(m.mlx && m.owned);
});
