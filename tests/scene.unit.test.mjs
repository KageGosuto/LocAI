// The core of the 3D pages: shapes, the edits on them, and reading and writing files.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mesh as M, shapes as S, sceneEdit as E, sceneFiles as F, sceneDoc as D, sceneMath as X, drawPattern } from "../dist-test/testing.mjs";

const { shapeMesh, fresh, kinds } = S, near = (a, b, e = 1e-3) => assert.ok(Math.abs(a - b) < e, `${a} should be ${b}`);
const volume = (m) => M.inside(m) / 6;
/** Closed, and every edge is used once in each direction. That is what a printer or a cut needs. */
function sound(m, what) {
  assert.ok(M.isClosed(m), `${what} is closed`);
  const way = new Set(); for (const f of m.f) f.forEach((a, k) => { const w = `${a}>${f[(k + 1) % f.length]}`; assert.ok(!way.has(w), `${what} faces one way`); way.add(w); });
  assert.ok(volume(m) > 0, `${what} faces outward`); M.draw(m);
}
const box = shapeMesh(fresh("box")), top = M.facesOn(box, "top"), all = [...M.edges(box).keys()];

test("every shape is solid and faces outward", () => {
  for (const k of kinds) if (k !== "sheet") sound(shapeMesh(fresh(k)), k);
  near(volume(box), 1); near(volume(shapeMesh({ kind: "ramp", width: 1, depth: 1, height: 1 })), 0.5);
  sound(shapeMesh({ kind: "box", width: 1, depth: 1, height: 1, round: 0.2 }), "rounded box");
  for (const k of kinds) near(M.bounds(shapeMesh(fresh(k))).min[2], 0, 0.02);
  assert.throws(() => S.readShape({ kind: "teapot" })); assert.throws(() => S.readShape({ kind: "box", width: "wide" }));
});

test("edits give the size that they should", () => {
  const is = (m, v, what) => { sound(m, what); near(volume(m), v); };
  is(E.extrude(box, top, 0.5).mesh, 1.5, "pulled out"); is(E.extrude(shapeMesh(fresh("sheet")), [0], 1).mesh, 1, "sheet made thick");
  const i = E.inset(box, top, 0.2); is(E.extrude(i.mesh, i.pick, -0.5).mesh, 0.82, "pocket");
  is(E.bevel(box, [all[0]], 0.1).mesh, 0.995, "one edge cut"); sound(E.bevel(box, all, 0.1, 4).mesh, "all edges round");
  is(E.mirror(box, 0, 0.5), 2, "mirrored"); is(E.thicken(box, 0.1), 0.488, "hollow"); is(E.loopCut(box, all[4], 3).mesh, 1, "cut across");
  sound(E.subdivide(box, null, true).mesh, "smoothed"); sound(E.outward(E.flip(box, [1, 3])), "turned outward");
  const open = E.remove(box, "faces", top).mesh; assert.ok(!M.isClosed(open)); is(E.fill(open, null).mesh, 1, "hole filled");
});

function scene() {
  const skins = [{ id: "s1", name: "Brick", ...D.usualSkin, color: "#aa4422", pattern: { kind: "bricks" } }, { id: "s2", name: "Glow", ...D.usualSkin, color: "#22cc88", glow: 2, metal: 0.5, clear: 0.3 }];
  const t = (id, name, x) => ({ id, name, at: [0, 0, 0], turn: [0, 0, 0], scale: [1, 1, 1], ...x });
  return { v: 1, unit: "m", skins, things: [t("g", "Hut", { at: [2, 0, 0], turn: [0, 0, 90] }), t("a", "Wall", { in: "g", at: [1, 0, 0], shape: { kind: "box", width: 2, depth: 1, height: 3 }, skins: ["s1"] }), t("b", "Lamp", { at: [0, -3, 1], shape: fresh("sphere"), skins: ["s2"] })] };
}
const src = { mesh: (t) => (t.shape ? shapeMesh(t.shape) : t.made !== undefined ? t.from[t.made] : null), picture: () => null };
const whole = (d, m) => { const b = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] }; for (const t of d.things) { const s = m(t); if (!s) continue; const w = D.world(d, t.id), q = M.bounds(s, (v) => X.put(w, v)); for (let k = 0; k < 3; k++) { b.min[k] = Math.min(b.min[k], q.min[k]); b.max[k] = Math.max(b.max[k], q.max[k]); } } return b; };
const alike = (a, b, e = 2e-3) => { for (let k = 0; k < 3; k++) { near(a.min[k], b.min[k], e); near(a.max[k], b.max[k], e); } };

test("a scene keeps its form through each file format", () => {
  const d = scene(), was = whole(d, src.mesh), back = (x) => ({ v: 1, unit: "m", skins: x.skins, things: x.things }), of = (x) => (t) => (t.made !== undefined ? x.meshes[t.made] : null);
  const g = F.fromGlb(F.toGlb(d, src), "m"), gd = back(g);
  alike(whole(gd, of(g)), was); assert.deepEqual(gd.things.map((t) => t.name).sort(), ["Hut", "Lamp", "Wall"]);
  const lamp = g.skins.find((s) => s.name === "Glow"); assert.equal(lamp.color, "#22cc88"); near(lamp.metal, 0.5); near(lamp.glow, 2); near(lamp.clear, 0.3);
  for (const m of g.meshes) assert.ok(M.isClosed(m), "corners are joined again");
  const o = F.toObj(d, src, "hut"), text = (n) => Buffer.from(o.find((f) => f.name.endsWith(n)).data).toString(), q = F.fromObj(text(".obj"), "hut", text(".mtl")); alike(whole(back(q), of(q)), was); assert.ok(q.skins.some((s) => s.color === "#22cc88"));
  const s = F.fromStl(F.toStl(d, src), "hut", "m"); alike(whole(back(s), of(s)), was);
  assert.equal(Buffer.from(F.to3mf(d, src)).subarray(0, 2).toString(), "PK");
  const only = F.fromGlb(F.toGlb(d, src, new Set(["a"])), "m"); assert.equal(only.meshes.length, 1);
});

test("broken files give a plain message, not a crash", () => {
  for (const b of [Buffer.alloc(0), Buffer.from("glTF"), Buffer.from("nonsense that is long enough to look like a file header"), Buffer.concat([Buffer.from("glTF"), Buffer.alloc(200, 255)])]) { assert.throws(() => F.fromGlb(b, "m"), Error); }
  const cut = F.toGlb(scene(), src); for (const n of [30, 200, 900, cut.length - 50]) assert.throws(() => F.fromGlb(cut.subarray(0, n), "m"), Error);
  assert.throws(() => F.fromStl(Buffer.from("solid x\nendsolid"), "x", "m")); assert.throws(() => F.fromObj("v 0 0 0\nf 1 2 3", "x"));
  assert.throws(() => M.checkMesh({ p: [0, 0, 0], f: [[0, 1, 2]] })); assert.throws(() => M.checkMesh({ p: [0, 0, NaN], f: [] }));
});

test("patterns are full pictures", () => { for (const k of D.patterns) { const p = drawPattern(k, "#aa4422", "#ffffff"); assert.equal(p.length, 256 * 256 * 4); assert.ok(new Set(p).size > 2, k); } });
