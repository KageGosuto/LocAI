// Opens the real desktop app and builds in 3D by hand, then lets the stand-in model work on the same scene.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { openApp, skip, until } from "./browser-app.mjs";
import { mockEngine, tinyGguf } from "./mock-llm.mjs";

const root = skip ? "" : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "locai-3d-")));
let live, win, api, errors = [], llm;
const id = () => win.evaluate(() => location.hash.split("/")[2]), scene = async () => api("GET", `scenes/${await id()}`);
const things = async (n) => until(async () => { const s = await scene(); return s.doc.things.length === n && s; }, `${n} objects`);
before(async () => {
  if (skip) return;
  const { startServer, kvSet } = await import("../dist-test/testing.mjs"), first = await startServer({ dataDir: path.join(root, "data"), port: 0, token: "t" });
  llm = mockEngine(path.join(root, "engine")); kvSet("engine", llm.engine); kvSet("settings", { searchOtherApps: false }); fs.writeFileSync(path.join(root, "mock.gguf"), tinyGguf()); await first.close();
  live = await openApp(path.join(root, "data"), path.join(root, "profile"), {}); ({ win, api } = live); win.setDefaultTimeout(8000); win.on("pageerror", (e) => errors.push(e.message)); }, { timeout: 60000 });
after(async () => { if (skip) return; await live.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

test("a person builds, edits faces, undoes and saves", { skip, timeout: 60000 }, async () => {
  await win.click('a[href="#/3d"]'); await win.click('text="New scene"'); await win.waitForSelector(".view canvas");
  await win.click('.tools >> text="Add"'); await win.click('.shapes >> text="Box"'); await things(1); await win.waitForTimeout(400);
  await win.click('.seg >> text="Faces"'); const v = await win.locator(".view canvas").boundingBox();
  await win.mouse.click(v.x + v.width / 2, v.y + v.height / 2 - 20); await win.waitForSelector("text=1 face picked");
  await win.click('text="Pull out"'); await win.fill(".job input[type=number]", "0.5"); await win.click('text="Keep"');
  const s = await until(async () => { const x = await scene(); return x.doc.things[0].mesh && x; }, "the edit"); assert.match(s.steps.at(-1).label, /Pull out/); await win.waitForSelector("text=1 face picked");
  await win.locator(".view").focus(); await win.keyboard.press("Control+z"); await until(async () => (await scene()).doc.things[0].shape, "undo"); await win.keyboard.press("Control+y"); await until(async () => (await scene()).doc.things[0].mesh, "redo");
  await win.keyboard.press("Escape"); await win.keyboard.press("1"); await win.click('.tools >> text="Add"'); await win.click('.shapes >> text="Sphere"'); const two = await things(2); assert.ok(two.doc.things[1].at[0] > 0.5, "a new shape stands beside the others");
  await win.waitForSelector('h3 >> text="Sphere"'); await win.locator(".three input").nth(0).fill("0.4"); await until(async () => (await scene()).doc.things[1].at[0] === 0.4, "the new place");
  await win.locator(".view").focus(); await win.keyboard.press("Control+a"); await win.click('text="Join"'); await things(1);
});

const ply = "ply\nformat ascii 1.0\nelement vertex 4\nproperty float x\nproperty float y\nproperty float z\nelement face 4\nproperty list uchar int vertex_indices\nend_header\n0 0 0\n1 0 0\n0 1 0\n0 0 1\n3 0 2 1\n3 0 1 3\n3 0 3 2\n3 1 2 3\n";
const dae = `<?xml version="1.0"?><COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1"><asset><unit name="meter" meter="1"/><up_axis>Z_UP</up_axis></asset><library_geometries><geometry id="g" name="Wedge"><mesh><source id="p"><float_array id="pa" count="12">0 0 0 2 0 0 0 2 0 0 0 2</float_array><technique_common><accessor source="#pa" count="4" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source><vertices id="v"><input semantic="POSITION" source="#p"/></vertices><triangles count="4"><input semantic="VERTEX" source="#v" offset="0"/><p>0 2 1 0 1 3 0 3 2 1 2 3</p></triangles></mesh></geometry></library_geometries><library_visual_scenes><visual_scene id="s"><node id="n" name="Wedge"><instance_geometry url="#g"/></node></visual_scene></library_visual_scenes><scene><instance_visual_scene url="#s"/></scene></COLLADA>`;
const fbx = `; FBX 7.4.0 project file\nFBXHeaderExtension:  {\n\tFBXHeaderVersion: 1003\n\tFBXVersion: 7400\n}\nObjects:  {\n\tGeometry: 10, "Geometry::Wedge", "Mesh" {\n\t\tVertices: *12 {\n\t\t\ta: 0,0,0,300,0,0,0,300,0,0,0,300\n\t\t}\n\t\tPolygonVertexIndex: *12 {\n\t\t\ta: 0,2,-2,0,1,-4,0,3,-3,1,2,-4\n\t\t}\n\t\tGeometryVersion: 124\n\t}\n\tModel: 20, "Model::Wedge", "Mesh" {\n\t\tVersion: 232\n\t}\n}\nConnections:  {\n\tC: "OO",20,0\n\tC: "OO",10,20\n}\n`;
test("files of other 3D programs open at the right size", { skip, timeout: 60000 }, async () => {
  const s = await api("POST", "scenes", { name: "Parts" }); await api("POST", `scenes/${s.id}/changes`, { list: [{ op: "add", things: [{ shape: { kind: "box", width: 5, depth: 5, height: 5 } }] }], label: "Add" });
  const part = Buffer.from(await win.evaluate(async (id) => [...new Uint8Array(await (await fetch(`/api/scenes/${id}/save?as=3mf`)).arrayBuffer())], s.id));
  for (const [name, buffer, size] of [["wedge.ply", Buffer.from(ply), 1], ["wedge.dae", Buffer.from(dae), 2], ["wedge.fbx", Buffer.from(fbx), 3], ["part.3mf", part, 5]]) {
    await win.evaluate(() => { location.hash = "#/3d"; }); await win.setInputFiles('header input[type="file"]', { name, mimeType: "application/octet-stream", buffer }); await win.waitForSelector(".view canvas"); const d = (await until(async () => { const x = await scene(); return x.doc?.things.some((t) => t.mesh) && x; }, name)).doc, t = d.things.find((x) => x.mesh), m = await api("GET", `scene-meshes/${t.mesh}`), all = d.things.length === 1;
    const glb = await api("GET", `scenes/${await id()}`); assert.ok(glb); const k = [0, 1, 2].map((q) => { const l = m.p.filter((_, i) => i % 3 === q); return (Math.max(...l) - Math.min(...l)) * t.scale[q] * (all ? 1 : d.things.find((x) => x.id === t.in)?.scale[q] ?? 1); });
    for (const w of k) assert.ok(Math.abs(w - size) < 0.01, `${name} is ${k.join(" by ")}, not ${size}`);
    await win.evaluate(() => { location.hash = "#/chat"; }); await win.waitForSelector(".composer");
  }
});

test("a model works on the scene beside the chat", { skip, timeout: 60000 }, async () => {
  const made = await api("POST", "scenes", { starter: "robot" }); await api("POST", "models/file", { path: path.join(root, "mock.gguf") });
  await win.evaluate((id) => { location.hash = `#/3d/${id}`; }, made.id); await win.click("text=Ask a model"); await win.waitForSelector(".chat .view canvas");
  await win.click(".top .pick"); await win.click(".picker .list button");
  await win.fill(".composer textarea", `call scene_change ${JSON.stringify({ objects: [{ name: "Head", color: "purple", move: [0, 0, 0.2] }] })}`); await win.keyboard.press("Enter");
  await until(async () => (await api("GET", `scenes/${made.id}`)).steps.at(-1).who, "the model's step"); await win.waitForSelector(".tool.done"); await win.click('[aria-label="Undo (Ctrl+Z)"]'); await until(async () => !(await api("GET", `scenes/${made.id}`)).steps.find((x, _i, l) => x === l.at(-1))?.who || (await api("GET", `scenes/${made.id}`)).step < (await api("GET", `scenes/${made.id}`)).steps.at(-1).n, "undo");
  assert.deepEqual(errors, []);
});
