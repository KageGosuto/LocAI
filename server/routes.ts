// The private API behind LocAI's own window.
import fs from "node:fs";
import path from "node:path";
import * as chat from "./chat.ts";
import { AppError, bus, dataDir, db, newId, saveSettings, secretGet, secretSet, settings } from "./core.ts";
import * as data from "./datasets.ts";
import * as dl from "./downloads.ts";
import { engineInfo, installEngine, loadModel, publicLoaded, unloadModel } from "./engine.ts";
import { cancelJob, quants, startExport } from "./exporter.ts";
import { hardware } from "./hardware.ts";
import { hf, downloadModel, downloadWeights, modelVersions, searchModels } from "./hub.ts";
import { Router, sse } from "./http.ts";
import { getJob, jobLog, listJobs, metrics } from "./jobs.ts";
import * as docs from "./knowledge.ts";
import { deleteProvider, modelSees, providers, saveProvider } from "./llm.ts";
import { deleteMcp, mcpList, saveMcp } from "./mcp.ts";
import { deleteModel, forgetModels, localModels } from "./models.ts";
import { apiKeys, applyLan, createKey, deleteKey, lanProblem, recentRequests } from "./openai.ts";
import { pythonReady, setupPython } from "./python.ts";
import * as rec from "./recipes.ts";
import * as train from "./training.ts";
import os from "node:os";

export const router = new Router();
let port = 0;
export const setPort = (p: number) => { port = p; };

const follow = (c: any, emitter: { on: any; off: any }, topic: string, first?: unknown[]) => {
  const s = sse(c.res);
  first?.forEach(s.send);
  const f = (e: unknown) => s.send(e);
  emitter.on(topic, f);
  s.onClose(() => emitter.off(topic, f));
  return s;
};

router
  .on("GET /api/events", (c) => void follow(c, bus, "event", [{ topic: "downloads", data: dl.listDownloads() }]))
  .on("GET /api/status", async () => ({
    version: "0.1.0", engine: engineInfo(), loaded: publicLoaded(), hardware: await hardware(), python: pythonReady(), settings: settings(),
    hasHfToken: !!secretGet("hf"), port, lanProblem, addresses: Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i!.address), dataDir,
  }))
  .on("PATCH /api/settings", async (c) => {
    const b = await c.json();
    if (b.modelFolders) for (const f of b.modelFolders) if (!path.isAbsolute(String(f)) || !fs.existsSync(f)) throw new AppError(`The folder "${f}" doesn't exist.`);
    if (b.hfEndpoint !== undefined && !/^https?:\/\/[^/]+$/.test(b.hfEndpoint)) throw new AppError("The Hugging Face address should look like https://huggingface.co.");
    if (b.lanPort !== undefined && !(Number.isInteger(b.lanPort) && b.lanPort > 1023 && b.lanPort < 65536)) throw new AppError("Choose a port between 1024 and 65535.");
    const s = saveSettings(b);
    if ("modelFolders" in b || "searchOtherApps" in b) forgetModels();
    if ("lanEnabled" in b || "lanPort" in b) await applyLan();
    return s;
  })
  .on("PUT /api/hf-token", async (c) => {
    const { token } = await c.json();
    const old = secretGet("hf");
    secretSet("hf", String(token || "").trim());
    if (token) try { return { name: (await hf("/api/whoami-v2")).name }; } catch (e) { secretSet("hf", old); throw (e as any).status === 502 ? e : new AppError("Hugging Face didn't accept this token."); }
  })
  // Engine and models
  .on("POST /api/engine/install", () => installEngine())
  .on("GET /api/models", (c) => localModels(c.query.has("fresh")))
  .on("DELETE /api/models/:id", async (c) => { await unloadModel(c.params.id); deleteModel(c.params.id); })
  .on("POST /api/models/:id/load", async (c) => { await loadModel(c.params.id, await c.json()); })
  .on("POST /api/models/:id/unload", (c) => unloadModel(c.params.id))
  .on("GET /api/hub/models", (c) => searchModels(c.query.get("q") || "", c.query.get("kind") === "train" ? "train" : "gguf", c.query.get("sort") || ""))
  .on("GET /api/hub/versions", async (c) => { const { groups, ...v } = await modelVersions(c.query.get("repo") || ""); return v; })
  .on("POST /api/hub/download", async (c) => { const b = await c.json(); return b.weights ? downloadWeights(b.repo) : downloadModel(b.repo, b.key); })
  .on("GET /api/downloads", () => dl.listDownloads())
  .on("POST /api/downloads/:id/pause", (c) => dl.pauseDownload(c.params.id))
  .on("POST /api/downloads/:id/resume", (c) => dl.resumeDownload(c.params.id))
  .on("DELETE /api/downloads/:id", (c) => dl.removeDownload(c.params.id))
  // Chats
  .on("GET /api/chats", (c) => chat.listChats(c.query.get("q") || ""))
  .on("POST /api/chats", async (c) => chat.createChat(await c.json()))
  .on("GET /api/chats/:id", (c) => chat.getChat(c.params.id))
  .on("PATCH /api/chats/:id", async (c) => chat.patchChat(c.params.id, await c.json()))
  .on("DELETE /api/chats/:id", (c) => chat.deleteChat(c.params.id))
  .on("POST /api/chats/:id/send", async (c) => chat.send(c.params.id, await c.json()))
  .on("GET /api/chats/:id/export", (c) => ({ text: chat.exportChat(c.params.id, c.query.get("format") || "md") }))
  .on("GET /api/sees", (c) => ({ vision: modelSees(c.query.get("model") || "") }))
  .on("POST /api/quick", async (c) => chat.quick(await c.json()))
  .on("GET /api/runs/:id", (c) => {
    const r = chat.getRun(c.params.id);
    const s = follow(c, r.bus, "event", r.events);
    if (r.done) return void s.end();
    r.bus.once("end", s.end);
  })
  .on("POST /api/runs/:id/stop", (c) => chat.getRun(c.params.id).ctl.abort())
  .on("POST /api/runs/:id/approve", async (c) => { const b = await c.json(); chat.approve(c.params.id, b.call, !!b.ok); })
  .on("GET /api/presets", () => (db.prepare("SELECT * FROM presets ORDER BY name").all() as any[]).map((p) => ({ ...p, options: JSON.parse(p.options) })))
  .on("POST /api/presets", async (c) => { const b = await c.json(); if (!b.name?.trim()) throw new AppError("Give the preset a name."); const id = newId(); db.prepare("INSERT INTO presets VALUES(?,?,?)").run(id, b.name.trim(), JSON.stringify(b.options || {})); return { id }; })
  .on("DELETE /api/presets/:id", (c) => void db.prepare("DELETE FROM presets WHERE id=?").run(c.params.id))
  // Connections
  .on("GET /api/providers", () => providers())
  .on("POST /api/providers", async (c) => saveProvider(await c.json()))
  .on("DELETE /api/providers/:id", (c) => deleteProvider(c.params.id))
  .on("GET /api/mcp", () => mcpList())
  .on("POST /api/mcp", async (c) => saveMcp(await c.json()))
  .on("DELETE /api/mcp/:id", (c) => deleteMcp(c.params.id))
  .on("GET /api/keys", () => apiKeys())
  .on("POST /api/keys", async (c) => createKey((await c.json()).name))
  .on("DELETE /api/keys/:id", (c) => deleteKey(c.params.id))
  .on("GET /api/requests", () => recentRequests())
  // Documents
  .on("GET /api/collections", () => docs.collections())
  .on("POST /api/collections", async (c) => docs.createCollection((await c.json()).name))
  .on("DELETE /api/collections/:id", (c) => docs.deleteCollection(c.params.id))
  .on("POST /api/collections/:id/documents", async (c) => docs.addDocument(c.params.id, c.query.get("name") || "document.txt", await c.raw(100e6)))
  .on("DELETE /api/documents/:id", (c) => docs.deleteDocument(c.params.id))
  .on("GET /api/collections/:id/search", (c) => docs.searchDocuments(c.query.get("q") || "", [c.params.id], 8))
  // Datasets and recipes
  .on("GET /api/datasets", () => data.datasets())
  .on("POST /api/datasets", async (c) => data.uploadDataset(c.query.get("name") || "data.jsonl", await c.raw(500e6)))
  .on("GET /api/datasets/:id", (c) => data.previewDataset(c.params.id, Math.max(0, Number(c.query.get("offset")) || 0), 20))
  .on("PUT /api/datasets/:id/mapping", async (c) => data.setMapping(c.params.id, await c.json()))
  .on("DELETE /api/datasets/:id", (c) => data.deleteDataset(c.params.id))
  .on("GET /api/hub/datasets", (c) => data.searchDatasets(c.query.get("q") || ""))
  .on("GET /api/hub/dataset-parts", (c) => data.datasetParts(c.query.get("repo") || ""))
  .on("POST /api/hub/datasets", async (c) => data.importDataset(await c.json()))
  .on("GET /api/recipes", () => rec.recipes())
  .on("POST /api/recipes", async (c) => rec.saveRecipe(await c.json()))
  .on("DELETE /api/recipes/:id", (c) => rec.deleteRecipe(c.params.id))
  .on("POST /api/recipes/preview", async (c) => rec.previewRecipe(await c.json()))
  .on("POST /api/recipes/:id/run", (c) => rec.runRecipe(c.params.id))
  // Training and export
  .on("POST /api/python/setup", () => setupPython())
  .on("GET /api/train/defaults", () => train.trainDefaults)
  .on("POST /api/train", async (c) => train.startTraining(await c.json()))
  .on("POST /api/train/yaml", async (c) => { const b = await c.json(); return b.text ? train.fromYaml(b.text) : { text: train.toYaml(b.config) }; })
  .on("GET /api/export/sizes", () => quants)
  .on("POST /api/export", async (c) => startExport(await c.json()))
  // Tasks
  .on("GET /api/jobs", (c) => listJobs(c.query.get("kind") || undefined))
  .on("GET /api/jobs/:id", (c) => ({ ...getJob(c.params.id), metrics: metrics(c.params.id), log: jobLog(c.params.id) }))
  .on("GET /api/jobs/:id/events", (c) => void follow(c, bus, `job:${c.params.id}`))
  .on("POST /api/jobs/:id/stop", async (c) => {
    const j = getJob(c.params.id), b = await c.json();
    if (j.kind === "train") return train.stopTraining(j.id, !!b.keep);
    if (j.kind === "recipe") return rec.stopRecipe(j.id);
    cancelJob(j.id);
  })
  .on("DELETE /api/jobs/:id", (c) => {
    const j = getJob(c.params.id);
    if (["running", "stopping"].includes(j.status)) throw new AppError("Stop this first.");
    if (j.kind === "train") train.deleteRun(j.id);
    db.prepare("DELETE FROM jobs WHERE id=?").run(j.id);
    bus.emit("event", { topic: "jobs", data: null });
  });
