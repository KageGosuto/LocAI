// The private API behind LocAI's own window.
import fs from "node:fs";
import path from "node:path";
import * as agents from "./agents.ts";
import * as web from "./browser.ts";
import * as chat from "./chat.ts";
import * as create from "./create.ts";
import { lookStore, startMove, stopMove, storeState } from "./move.ts";
import { chosenStore, storeMissing } from "./store.ts";
import { AppError, bus, dataDir, db, newId, secretGet, secretSet, secretStorage, settings, VERSION } from "./core.ts";
import * as data from "./datasets.ts";
import * as dl from "./downloads.ts";
import { engineInfo, installEngine, loadModel, publicLoaded, together, unloadModel } from "./engine.ts";
import { cancelJob, quants, startExport } from "./exporter.ts";
import { hardware } from "./hardware.ts";
import { hf, downloadModel, downloadWeights, mlxVersion, modelVersions, searchModels } from "./hub.ts";
import { Router, sendFile, sse } from "./http.ts";
import { deleteJob, getJob, jobLog, listJobs, metrics } from "./jobs.ts";
import * as cards from "./cards.ts";
import { screenReady } from "./screen-tools.ts";
import * as docs from "./knowledge.ts";
import * as link from "./link.ts";
import * as meaning from "./meaning.ts";
import { modelSees, parseRef } from "./llm.ts";
import { bundleAbout, openBundle } from "./bundles.ts";
import * as mcp from "./mcp.ts";
import { mediaFile } from "./media.ts";
import * as scenes from "./scenes.ts";
import { starters } from "./starters.ts";
import { catalog, searchRegistry } from "./catalog.ts";
import { forgetSkill, hermesState, installHermes, shareSkill } from "./hermes.ts";
import { cancelBest, getBest, getHub, hostName, installMagnitude, lookHub, lookMagnitude, magnitudeInfo, magnitudeState, removeBest } from "./magnitude.ts";
import { deleteModel, findModel, forgetModels, localModels } from "./models.ts";
import * as godot from "./godot.ts";
import * as blender from "./blender.ts";
import { getProgram } from "./programs.ts";
import { watch, watchable } from "./watch.ts";
import { accessLog, applySettings, clearAccessLog, programAccess } from "./access.ts";
import { builtinTools } from "./tools.ts";
import * as sources from "./sources.ts";
import { installMlx, mlxState } from "./mlx.ts";
import { pythonReady, setupPython } from "./python.ts";
import { checkTools, toolScores } from "./toolcheck.ts";
import * as search from "./search.ts";
import { checked, checkPc } from "./check.ts";
import * as memory from "./memory.ts";
import * as skill from "./skills.ts";
import { keepPage, sendPage } from "./pages.ts";
import * as rec from "./recipes.ts";
import * as train from "./training.ts";
import * as updates from "./updates.ts";

export const router = new Router();
/** Opening another game or closing Godot would pull it out from under a model that is working. */
/** Nothing on the Blender page may pull the project away from a model or from the person's own window. */
const free = () => { const s = blender.program.state; if (s.run) throw new AppError("A model is working in Blender. Stop it first."); if (s.running && s.by === "you" && !s.inside && !s.lent) throw new AppError("You have Blender open in its own window. Hand it back first."); blender.program.update({ chat: "", model: "" }); };
const notBusy = () => { if (godot.program.state.run) throw new AppError("A model is working in Godot. Stop it first."); };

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
  .on("GET /api/status", async () => { const hw = await hardware(); return {
    secretStorage: secretStorage(),
    version: VERSION, engine: engineInfo(), magnitude: magnitudeInfo(), best: !!hostName(), loaded: publicLoaded(), hardware: hw, check: checked(hw), python: pythonReady(), settings: settings(),
    hasHfToken: !!secretGet("hf"), dataDir, storeMissing: storeMissing() ? chosenStore() : "", hears: !!create.usual("listen"), screenReady: screenReady(), programs: [...(blender.blenderReady() ? ["blender"] : []), ...(godot.godotReady() ? ["godot"] : [])],
  }; })
  .on("POST /api/check", () => checkPc())
  .on("PATCH /api/settings", async (c) => {
    const b = await c.json();
    if (b.modelFolders) for (const f of b.modelFolders) if (!path.isAbsolute(String(f)) || !fs.existsSync(f)) throw new AppError(`The folder "${f}" doesn't exist.`);
    if (b.hfEndpoint !== undefined && !/^https?:\/\/[^/]+$/.test(b.hfEndpoint)) throw new AppError("The Hugging Face address should look like https://huggingface.co.");
    const s = applySettings(b);
    if (["access", "accessFolders", "webAccess"].some((k) => k in b)) void mcp.recheckMcp();
    if ("modelFolders" in b || "modelFiles" in b || "searchOtherApps" in b) forgetModels();
    return s;
  })
  .on("PUT /api/hf-token", async (c) => {
    const token = String((await c.json()).token || "").trim();
    if (!token) return secretSet("hf", "");
    let name: string;
    try { name = (await hf("/api/whoami-v2", token)).name; } catch (e) { throw (e as any).status === 502 ? e : new AppError("Hugging Face didn't accept this token."); }
    secretSet("hf", token);
    return { name };
  })
  .on("GET /api/store", () => storeState())
  .on("POST /api/store/look", async (c) => lookStore((await c.json()).folder))
  .on("POST /api/store/move", async (c) => startMove((await c.json()).folder))
  .on("POST /api/store/stop", () => stopMove())
  .on("GET /api/updates", () => updates.updateState())
  .on("POST /api/updates/check", async () => { await updates.checkUpdates(true); return updates.updateState(); })
  .on("POST /api/updates/get", () => updates.getUpdate())
  .on("POST /api/updates/stop", () => updates.stopUpdate())
  .on("POST /api/updates/install", () => updates.installNow())
  .on("POST /api/updates/seen", () => updates.seenUpdate())
  // Engine and models
  .on("POST /api/engine/install", () => installEngine())
  .on("GET /api/models", (c) => { const t = toolScores(); return localModels(c.query.has("fresh")).map((m) => ({ ...m, score: t[m.id] })); })
  .on("POST /api/models/:id/check-tools", (c) => checkTools(c.params.id))
  .on("DELETE /api/models/:id", async (c) => { const m = findModel(c.params.id); await unloadModel(m.id); if (m.magnitude) await removeBest(m.magnitude); else deleteModel(m.id); })
  .on("POST /api/models/:id/load", async (c) => { await loadModel(c.params.id, await c.json()); })
  .on("POST /api/models/:id/unload", (c) => unloadModel(c.params.id))
  .on("GET /api/magnitude", () => magnitudeState())
  .on("POST /api/magnitude/look", () => lookMagnitude())
  .on("POST /api/magnitude/install", () => installMagnitude())
  .on("POST /api/magnitude/get", async (c) => getBest((await c.json()).id))
  .on("POST /api/magnitude/cancel", async (c) => cancelBest((await c.json()).id))
  .on("GET /api/mlx", () => mlxState())
  .on("POST /api/mlx/install", () => installMlx())
  .on("GET /api/hermes", () => hermesState())
  .on("POST /api/hermes/install", () => installHermes())
  .on("GET /api/hub/models", (c) => searchModels(c.query.get("q") || "", c.query.get("kind") === "train" ? "train" : c.query.get("kind") === "mlx" ? "mlx" : "gguf", c.query.get("sort") || ""))
  .on("GET /api/hub/versions", async (c) => { const { groups, ...v } = await modelVersions(c.query.get("repo") || ""); return v; })
  .on("GET /api/hub/magnitude", (c) => lookHub(c.query.get("repo") || ""))
  .on("GET /api/hub/mlx", (c) => mlxVersion(c.query.get("repo") || ""))
  .on("POST /api/hub/download", async (c) => { const b = await c.json(); return b.weights ? downloadWeights(b.repo) : b.magnitude ? getHub(b.repo, b.key) : downloadModel(b.repo, b.key); })
  .on("GET /api/github/search", (c) => sources.searchGithub(c.query.get("q") || ""))
  .on("GET /api/github/files", async (c) => { const { groups, ...v } = await sources.githubFiles(c.query.get("repo") || ""); return v; })
  .on("POST /api/github/download", async (c) => { const b = await c.json(); return sources.downloadGithub(b.repo, b.key); })
  .on("POST /api/ollama/download", async (c) => sources.downloadOllama((await c.json()).name))
  .on("POST /api/models/link", async (c) => sources.openLink((await c.json()).url))
  .on("POST /api/models/file", async (c) => sources.addModelFile((await c.json()).path))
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
  .on("GET /api/searchers", () => search.searchChoices())
  .on("PUT /api/searchers/:id/key", async (c) => search.saveSearchKey(c.params.id, (await c.json()).key))
  // Projects and memory
  .on("GET /api/projects", () => memory.listProjects())
  .on("POST /api/projects", async (c) => memory.saveProject(await c.json()))
  .on("GET /api/projects/:id", (c) => memory.projectDetail(c.params.id))
  .on("DELETE /api/projects/:id", (c) => memory.deleteProject(c.params.id))
  .on("GET /api/notes", (c) => ({ notes: memory.notes(c.query.get("project") || null, true), room: memory.NOTE_ROOM }))
  .on("POST /api/notes", async (c) => memory.saveNote(await c.json()))
  .on("DELETE /api/notes", () => memory.clearNotes())
  .on("DELETE /api/notes/:id", (c) => void memory.deleteNote(Number(c.params.id)))
  // Skills
  .on("GET /api/skills", () => skill.skillList())
  .on("POST /api/skills", async (c) => skill.saveSkill(await c.json()))
  .on("PATCH /api/skills/:id", async (c) => skill.setSkill(c.params.id, !!(await c.json()).on))
  .on("DELETE /api/skills/:id", (c) => skill.deleteSkill(c.params.id))
  .on("POST /api/skills-import", async (c) => { const b = await c.json(); return b.data ? skill.importZip(Buffer.from(b.data, "base64"), String(b.name || "")) : b.github ? skill.importGithub(String(b.github), b.choice) : skill.importFolder(String(b.folder || "")); })
  .on("GET /api/together", (c) => together((c.query.get("models") || "").split(",").filter(Boolean).map((r) => parseRef(r).id)))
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
  .on("POST /api/runs/:id/approve", async (c) => { const b = await c.json(); chat.approve(c.params.id, b.call, !!b.ok, b.rest, b.always === true); })
  .on("POST /api/runs/:id/reply", async (c) => { const b = await c.json(); chat.reply(c.params.id, b.call, b); })
  .on("GET /api/presets", () => (db.prepare("SELECT * FROM presets ORDER BY name").all() as any[]).map((p) => ({ ...p, options: JSON.parse(p.options) })))
  .on("POST /api/presets", async (c) => { const b = await c.json(); if (!b.name?.trim()) throw new AppError("Give the preset a name."); const id = newId(); db.prepare("INSERT INTO presets VALUES(?,?,?)").run(id, b.name.trim(), JSON.stringify(b.options || {})); return { id }; })
  .on("DELETE /api/presets/:id", (c) => void db.prepare("DELETE FROM presets WHERE id=?").run(c.params.id))
  // Agents
  .on("GET /api/agents", () => agents.listAgents())
  .on("POST /api/agents", async (c) => agents.saveAgent(await c.json()))
  .on("POST /api/agents/pause", async (c) => agents.pauseAll(!!(await c.json()).paused))
  .on("POST /api/agents/background", async (c) => agents.setBackground(await c.json()))
  .on("GET /api/agents/:id", (c) => agents.agentDetail(c.params.id))
  .on("DELETE /api/agents/:id", (c) => agents.deleteAgent(c.params.id))
  .on("POST /api/agents/:id/pause", async (c) => agents.pauseAgent(c.params.id, !!(await c.json()).paused))
  .on("POST /api/agents/:id/seen", (c) => agents.markSeen(c.params.id))
  .on("POST /api/agents/:id/talk", (c) => agents.talk(c.params.id))
  .on("POST /api/agents/:id/work", async (c) => agents.giveWork(c.params.id, await c.json()))
  .on("POST /api/agents/:id/runs/:run/stop", (c) => agents.stopRun(c.params.id, Number(c.params.run), c.query.get("all") === "1"))
  .on("POST /api/agents/:id/notes", async (c) => agents.saveNote(c.params.id, await c.json()))
  .on("DELETE /api/agents/:id/notes", (c) => agents.clearNotes(c.params.id))
  .on("DELETE /api/agents/:id/notes/:note", (c) => agents.deleteNote(c.params.id, Number(c.params.note)))
  .on("POST /api/agents/:id/skills/share", async (c) => shareSkill(c.params.id, (await c.json()).id))
  .on("DELETE /api/agents/:id/skills", (c) => forgetSkill(c.params.id, c.query.get("id") || ""))
  .on("POST /api/agents/:id/tasks", async (c) => agents.saveTask(c.params.id, await c.json()))
  .on("DELETE /api/agents/:id/tasks/:task", (c) => agents.deleteTask(c.params.id, c.params.task))
  // Phones. None of these can be reached from a phone.
  .on("GET /api/phone", () => ({ ...link.linkState(), background: agents.background() }))
  .on("PUT /api/phone", async (c) => { const b = await c.json(); if (typeof b.awake === "boolean") link.setWakeful(b.awake); if (typeof b.far === "boolean") await link.setFar(b.far); if (typeof b.on === "boolean") await link.setLink(b.on); })
  .on("POST /api/phone/pair", () => link.startPairing())
  .on("DELETE /api/phone/pair", () => link.cancelPairing())
  .on("POST /api/phone/answer", async (c) => { const b = await c.json(); link.answerPairing(!!b.ok, !!b.screen, String(b.code)); })
  .on("PATCH /api/phone/:id", async (c) => { const b = await c.json(); link.setPhone(c.params.id, { screen: b.screen === undefined ? undefined : !!b.screen, models: b.models === undefined ? undefined : !!b.models, name: b.name }); })
  .on("DELETE /api/phone/:id", (c) => link.removePhone(c.params.id))
  // Access and tools
  .on("GET /api/access/log", (c) => accessLog(c.query.get("agent")))
  .on("DELETE /api/access/log", () => clearAccessLog())
  .on("GET /api/tools", () => builtinTools())
  .on("GET /api/mcp", () => mcp.mcpList())
  .on("POST /api/mcp", async (c) => mcp.saveMcp(await c.json()))
  .on("DELETE /api/mcp/:id", (c) => mcp.deleteMcp(c.params.id))
  .on("POST /api/mcp/:id/retry", (c) => mcp.retryMcp(c.params.id))
  .on("POST /api/mcp/:id/sign-in", (c) => mcp.signIn(c.params.id))
  .on("POST /api/mcp/:id/sign-out", (c) => mcp.signOut(c.params.id))
  .on("POST /api/mcp-import", async (c) => mcp.importMcp((await c.json()).text))
  .on("POST /api/mcp-bundle", async (c) => openBundle(await c.raw(500e6)))
  .on("GET /api/mcp-bundle/:id", (c) => bundleAbout(c.params.id))
  .on("POST /api/mcp-bundle/:id", async (c) => mcp.saveBundle(c.params.id, await c.json()))
  .on("GET /api/mcp-catalog", () => catalog)
  .on("GET /api/mcp-registry", (c) => searchRegistry(c.query.get("q") || ""))
  .on("GET /api/mcp-offers", () => mcp.mcpOffers())
  .on("POST /api/mcp-prompt", async (c) => mcp.mcpPrompt(await c.json()))
  .on("POST /api/mcp-resource", async (c) => mcp.mcpResource(await c.json()))
  // Programs that ship with LocAI
  .on("GET /api/programs", () => watchable())
  .on("GET /api/programs/:id/watch", (c) => watch(c.params.id, c.res))
  .on("GET /api/programs/:id/live", (c) => void getProgram(c.params.id).stream(c.res))
  .on("POST /api/programs/:id/take", (c) => getProgram(c.params.id).take(c.query.has("inside"), c.query.has("lent")))
  .on("POST /api/programs/:id/give", async (c) => { const p = getProgram(c.params.id); if (!c.query.has("lent") || p.state.lent) await p.give(); })
  .on("GET /api/godot", () => ({ ...godot.godotState(), access: programAccess("godot"), jobs: listJobs("godot").slice(0, 8) }))
  .on("POST /api/godot/games", async (c) => godot.createGame(await c.json()))
  .on("POST /api/godot/folder", async (c) => godot.addFolder(String((await c.json()).folder || "")))
  .on("DELETE /api/godot/games/:id", (c) => godot.removeGame(c.params.id))
  .on("POST /api/godot/games/:id/open", (c) => { notBusy(); return godot.startGodot(c.params.id); })
  .on("POST /api/godot/games/:id/play", (c) => godot.playGame(c.params.id))
  .on("POST /api/godot/games/:id/export", async (c) => ({ job: godot.exportGame(c.params.id, (await c.json()).to).job }))
  .on("POST /api/godot/games/:id/files", async (c) => godot.addToGame(c.params.id, c.query.get("name") || "", await c.raw(500e6)))
  .on("POST /api/godot/close", () => { notBusy(); return godot.closeGodot(); })
  .on("GET /api/blender", () => ({ ...blender.blenderState(), access: programAccess("blender") }))
  .on("POST /api/blender/projects", async (c) => { free(); return { name: await blender.useProject(String((await c.json()).name || "Project"), true) }; })
  .on("POST /api/blender/projects/:name/open", async (c) => { free(); return { name: await blender.useProject(c.params.name) }; })
  .on("PATCH /api/blender/projects/:name", async (c) => { free(); return blender.renameProject(c.params.name, (await c.json()).name); })
  .on("POST /api/blender/projects/:name/copy", (c) => { free(); return blender.copyProject(c.params.name); })
  .on("DELETE /api/blender/projects/:name", (c) => { free(); return blender.deleteProject(c.params.name); })
  .on("GET /api/blender/projects/:name/picture", (c) => { const f = blender.pictureOf(c.params.name); if (!fs.existsSync(f)) throw new AppError("There is no picture yet.", 404); sendFile(c.req, c.res, f, "image/jpeg"); })
  .on("GET /api/blender/projects/:name/file", async (c) => { if (c.query.get("as") === "glb") { free(); await blender.useProject(c.params.name); const b = await blender.asGlb(); c.res.writeHead(200, { "content-type": "model/gltf-binary", "content-length": b.length, "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(c.params.name)}.glb` }); c.res.end(b); return; } const f = blender.projectFile(c.params.name); c.res.setHeader("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(c.params.name)}.blend`); sendFile(c.req, c.res, f, "application/octet-stream"); })
  .on("POST /api/blender/files", async (c) => { free(); return { name: await blender.bringFile(String(c.query.get("name") || "Model.blend"), await c.raw(2e9)) }; })
  .on("POST /api/blender/scenes/:id", async (c) => { free(); return { name: await blender.bringFile(`${scenes.sceneName(c.params.id)}.glb`, Buffer.from(scenes.makeFiles(c.params.id, "glb")[0].data)) }; })
  .on("POST /api/blender/projects/:name/game", async (c) => { const b = await c.json(); free(); await blender.useProject(c.params.name); return godot.addToGame(String(b.game || ""), `models/${c.params.name}.glb`, await blender.asGlb()); })
  .on("POST /api/scenes/:id/game", async (c) => godot.addToGame(String((await c.json()).game || ""), `models/${scenes.sceneName(c.params.id)}.glb`, Buffer.from(scenes.makeFiles(c.params.id, "glb")[0].data)))
  .on("POST /api/blender/close", () => { free(); return blender.closeBlender(); })
  // Browser
  .on("GET /api/browser", () => web.browserState())
  .on("GET /api/browser/places", (c) => web.places(c.query.get("q") || ""))
  .on("PUT /api/browser/saved", async (c) => { const b = await c.json(); web.savePage(String(b.url || ""), b.title, !!b.on); })
  .on("DELETE /api/browser/data", () => web.clearBrowser())
  .on("POST /api/browser/tabs", async (c) => ({ id: web.newTab(String((await c.json()).text || "")).id }))
  .on("DELETE /api/browser/tabs/:id", (c) => web.closeTab(c.params.id))
  .on("POST /api/browser/tabs/:id", async (c) => {
    const b = await c.json(), id = c.params.id;
    if (b.do === "show") web.showTab(id);
    else if (b.do === "go") web.goTo(id, String(b.text || ""));
    else if (b.do === "take") web.takeOver(id);
    else if (b.do === "give") web.handOver(id, String(b.chat || ""));
    else if (b.do === "find") web.findIn(id, String(b.text || ""), b.next);
    else if (b.do === "zoom") web.zoomTab(id, Number(b.by) || 0);
    else if (["back", "forward", "reload", "stop"].includes(b.do)) web.moveTab(id, b.do);
    else throw new AppError("The browser can't do that.");
  })
  .on("GET /api/media/:name", (c) => {
    const m = mediaFile(`/api/media/${c.params.name}`);
    if (!m) throw new AppError("That file is gone.", 404);
    if (m.save) c.res.setHeader("content-disposition", "attachment");
    sendFile(c.req, c.res, m.file, m.mime);
  })
  // 3D scenes
  .on("GET /api/scenes", () => scenes.listScenes())
  .on("GET /api/scene-starters", () => starters.map(({ id, name, about }) => ({ id, name, about })))
  .on("POST /api/scenes", async (c) => { const b = await c.json(), s = starters.find((x) => x.id === b.starter), made = scenes.createScene({ name: b.name || s?.name, unit: b.unit }); if (s) await s.build(made.id); return made; })
  .on("GET /api/scenes/:id", (c) => scenes.getScene(c.params.id))
  .on("PATCH /api/scenes/:id", async (c) => scenes.renameScene(c.params.id, String((await c.json()).name || "")))
  .on("DELETE /api/scenes/:id", (c) => scenes.deleteScene(c.params.id))
  .on("POST /api/scenes/:id/copy", (c) => scenes.copyScene(c.params.id))
  .on("POST /api/scenes/:id/changes", async (c) => { const b = await c.json(); return scenes.applyChanges(c.params.id, b.list, String(b.label || "Change"), "", String(b.key || "")); })
  .on("POST /api/scenes/:id/step", async (c) => { const b = await c.json(); return b.to === "undo" ? scenes.undo(c.params.id) : b.to === "redo" ? scenes.redo(c.params.id) : scenes.goToStep(c.params.id, Number(b.to)); })
  .on("GET /api/scenes/:id/small", (c) => sendFile(c.req, c.res, scenes.smallFile(c.params.id), "image/png"))
  .on("PUT /api/scenes/:id/small", async (c) => scenes.keepSmall(c.params.id, await c.raw(4e6)))
  .on("POST /api/scenes/:id/open", async (c) => { const name = c.query.get("name") || "model.glb"; return scenes.bringIn(c.params.id, name, scenes.readModel(name, await c.raw(400e6), scenes.getDoc(c.params.id).unit)); })
  .on("GET /api/scenes/:id/save", (c) => { const f = scenes.oneFile(scenes.makeFiles(c.params.id, c.query.get("as") || "glb", c.query.get("only")?.split(",").filter(Boolean))); c.res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, "x-content-type-options": "nosniff", "cache-control": "no-store" }); c.res.end(f.data); })
  .on("GET /api/scene-meshes/:id", (c) => sendFile(c.req, c.res, scenes.meshFile(c.params.id), "application/json"))
  .on("POST /api/scene-pictures", async (c) => { const from = c.query.get("creation"); return from ? scenes.pictureFromCreation(from) : scenes.keepPicture(await c.raw(40e6)); })
  .on("GET /api/scene-pictures/:id", (c) => { const p = scenes.pictureFile(c.params.id); sendFile(c.req, c.res, p.file, p.mime); })
  // Pages that a model wrote
  .on("POST /api/pages", async (c) => keepPage((await c.json()).html))
  .on("GET /api/pages/:id", (c) => sendPage(c.res, c.params.id))
  // Pictures, video and sound
  .on("GET /api/create", () => create.overview())
  .on("POST /api/create", async (c) => { const b = await c.json(); return create.start({ ...b, picture: b.picture ? Buffer.from(String(b.picture), "base64") : undefined, chat: undefined }); })
  .on("POST /api/create/programs/:id", (c) => create.installProgram(c.params.id as any))
  .on("POST /api/create/makers/:id", (c) => create.getMakerFiles(c.params.id))
  .on("DELETE /api/create/makers/:id", (c) => create.removeMaker(c.params.id))
  .on("POST /api/listen", async (c) => { const wav = await c.raw(700e6), gone = new AbortController(); c.res.on("close", () => gone.abort()); return create.listen(wav, c.query.get("model") || "", gone.signal, c.query.get("language") || ""); })
  .on("GET /api/creations", (c) => create.creations(c.query.get("kind") || "", Number(c.query.get("before")) || undefined))
  .on("GET /api/creations/:id/file", (c) => { const f = create.creationFile(c.params.id); sendFile(c.req, c.res, f, create.mimes[path.extname(f)]); })
  .on("DELETE /api/creations/:id", (c) => create.deleteCreation(c.params.id))
  // Documents
  .on("GET /api/collections", () => docs.collections())
  .on("POST /api/collections", async (c) => docs.createCollection((await c.json()).name))
  .on("DELETE /api/collections/:id", (c) => docs.deleteCollection(c.params.id))
  .on("POST /api/collections/:id/documents", async (c) => docs.addDocument(c.params.id, c.query.get("name") || "document.txt", await c.raw(100e6)))
  .on("DELETE /api/documents/:id", (c) => docs.deleteDocument(c.params.id))
  .on("GET /api/collections/:id/search", (c) => docs.searchDocuments(c.query.get("q") || "", [c.params.id], 8))
  .on("GET /api/meaning", () => meaning.about())
  .on("POST /api/meaning", () => meaning.get())
  .on("DELETE /api/meaning", () => meaning.remove())
  // Study cards
  .on("GET /api/decks", () => cards.decks())
  .on("POST /api/decks", async (c) => cards.saveDeck(await c.json()))
  .on("GET /api/decks/:id", (c) => cards.deck(c.params.id))
  .on("DELETE /api/decks/:id", (c) => cards.deleteDeck(c.params.id))
  .on("POST /api/decks/:id/cards", async (c) => cards.addCards(c.params.id, cards.readCards((await c.json()).cards)))
  .on("GET /api/decks/:id/next", (c) => cards.nextCard(c.params.id))
  .on("POST /api/cards/:id/rate", async (c) => cards.rate(c.params.id, (await c.json()).grade))
  .on("PATCH /api/cards/:id", async (c) => cards.changeCard(c.params.id, await c.json()))
  .on("DELETE /api/cards/:id", (c) => cards.deleteCard(c.params.id))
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
  .on("POST /api/train/resume/:id", async (c) => train.resumeTraining(c.params.id, (await c.json())?.step))
  .on("POST /api/train/yaml", async (c) => { const b = await c.json(); return b.text ? train.fromYaml(b.text) : { text: train.toYaml(b.config) }; })
  .on("GET /api/export/sizes", () => quants)
  .on("POST /api/export", async (c) => startExport(await c.json()))
  // Tasks
  .on("GET /api/jobs", (c) => listJobs(c.query.get("kind") || undefined))
  .on("GET /api/jobs/:id", (c) => ({ ...train.trainingJob(c.params.id), metrics: metrics(c.params.id), log: jobLog(c.params.id) }))
  .on("GET /api/jobs/:id/events", (c) => void follow(c, bus, `job:${c.params.id}`))
  .on("POST /api/jobs/:id/stop", async (c) => {
    const j = getJob(c.params.id), b = await c.json();
    if (j.kind === "train") return train.stopTraining(j.id, !!b.keep);
    if (j.kind === "recipe") return rec.stopRecipe(j.id);
    if (j.kind === "create") return create.stopCreation(j.id);
    if (j.kind === "godot") return godot.stopExport(j.id);
    cancelJob(j.id);
  })
  .on("DELETE /api/jobs/:id", (c) => {
    const j = getJob(c.params.id);
    if (["running", "stopping"].includes(j.status)) throw new AppError("Stop this first.");
    if (j.kind === "train") train.deleteRun(j.id);
    deleteJob(j.id);
  });
