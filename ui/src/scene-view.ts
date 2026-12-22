// Draws a 3D scene and turns what the mouse does into picks and moves. It knows nothing about the page around it and never changes the scene itself.
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { edit, pointsOf, type Edit, type Mode } from "../../scene/edit";
import { decompose, inverse, put, times, type M4, type V3 } from "../../scene/math";
import { draw, edgeEnds, edges, flatArea, middle, pt, type Drawn, type Mesh } from "../../scene/mesh";
import { drawPattern, PATTERN_SIZE } from "../../scene/pattern";
import { find, isShown, topmost, usualSkin, withInside, world, type Doc, type Skin, type Thing } from "../../scene/doc";

export type Pick = (number | string)[];
export type Tool = "pick" | "move" | "turn" | "size";
export interface Placed { id: string; at: V3; turn: V3; scale: V3 }
export interface Hooks {
  /** An object was clicked, or nothing was. more keeps what was picked before. */
  pick(ids: string[], more: boolean): void;
  parts(pick: Pick, more: boolean): void;
  placed(list: Placed[]): void;
  moved(matrix: M4): void;
  /** Corners of an outline drawn on the ground, or nothing when the person stopped. */
  drawn(points: [number, number][] | null): void;
  /** What the pointer is doing now, in words, while something is being moved. */
  say(text: string): void;
}
export interface Shown { doc: Doc; mesh(t: Thing): Mesh | null; picked: string[]; mode: "objects" | Mode; parts: Pick; tool: Tool; snap: number; grid: boolean }
const asM = (m: M4) => new T.Matrix4().fromArray(m), round = (n: number) => Math.round(n * 1000) / 1000 || 0;

export class View {
  pen: T.WebGLRenderer; eye = new T.PerspectiveCamera(40, 1, 0.01, 5000); hand: OrbitControls; gizmo: TransformControls;
  private scene = new T.Scene(); private body = new T.Group(); private over = new T.Group(); private proxy = new T.Object3D(); private sun = new T.DirectionalLight(0xffffff, 2.2); private ground?: T.GridHelper;
  private nodes = new Map<string, T.Mesh>(); private shapes = new Map<string, { geo: T.BufferGeometry; drawn: Drawn; mesh: Mesh }>(); private skins = new Map<string, T.MeshStandardMaterial>(); private pictures = new Map<string, T.Texture>();
  private s!: Shown; private dirty = false; private gone = false; private stop: (() => void)[] = []; private trial: { id: string; mesh: Mesh } | null = null;
  private start?: { proxy: M4; at: Map<string, M4>; parts?: Mesh }; private outline: [number, number][] | null = null; private aim: [number, number] | null = null; private dark = false; private framed = false;

  constructor(private el: HTMLElement, private on: Hooks) {
    const pen = (this.pen = new T.WebGLRenderer({ antialias: true, powerPreference: "high-performance" }));
    pen.setPixelRatio(Math.min(2, devicePixelRatio)); pen.shadowMap.enabled = true; pen.shadowMap.type = T.PCFShadowMap; pen.toneMapping = T.NeutralToneMapping; el.append(pen.domElement);
    const maker = new T.PMREMGenerator(pen), room = new RoomEnvironment(); this.scene.environment = maker.fromScene(room, 0.04).texture; this.scene.environmentIntensity = 0.55; maker.dispose(); room.dispose();
    this.eye.up.set(0, 0, 1); this.eye.position.set(4, -7, 5);
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.normalBias = 0.02;
    const floor = new T.Mesh(new T.PlaneGeometry(1, 1), new T.ShadowMaterial({ opacity: 0.16, depthWrite: false })); floor.receiveShadow = true; floor.name = "floor"; floor.renderOrder = -1;
    this.scene.add(this.body, this.over, this.proxy, this.sun, this.sun.target, floor, new T.HemisphereLight(0xffffff, 0x8899aa, 0.7));
    const hand = (this.hand = new OrbitControls(this.eye, pen.domElement)); hand.mouseButtons = { LEFT: T.MOUSE.ROTATE, MIDDLE: T.MOUSE.PAN, RIGHT: T.MOUSE.PAN }; hand.zoomToCursor = true; hand.addEventListener("change", () => this.paint());
    const g = (this.gizmo = new TransformControls(this.eye, pen.domElement)); g.setSize(0.85); g.attach(this.proxy); this.scene.add(g.getHelper()); g.enabled = false; g.getHelper().visible = false;
    g.addEventListener("change", () => this.paint());
    g.addEventListener("dragging-changed", (e) => { hand.enabled = !e.value; e.value ? this.begin() : this.finish(); });
    g.addEventListener("objectChange", () => this.drag());
    const seen = new ResizeObserver(() => this.fit()); seen.observe(el);
    const theme = new MutationObserver(() => this.colors()); theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    this.stop.push(() => seen.disconnect(), () => theme.disconnect(), this.mouse());
  }
  end() { this.gone = true; this.stop.forEach((f) => f()); this.gizmo.dispose(); this.hand.dispose(); for (const x of this.shapes.values()) x.geo.dispose(); for (const x of this.skins.values()) x.dispose(); for (const x of this.pictures.values()) x.dispose(); this.clearOver(); this.ground?.dispose(); this.scene.environment?.dispose(); this.pen.dispose(); this.pen.forceContextLoss(); this.pen.domElement.remove(); }
  paint() { if (this.dirty || this.gone) return; this.dirty = true; requestAnimationFrame(() => { this.dirty = false; if (!this.gone) this.pen.render(this.scene, this.eye); }); }
  private fit() { const w = this.el.clientWidth, h = this.el.clientHeight; if (!w || !h) return; this.pen.setSize(w, h); this.eye.aspect = w / h; this.eye.updateProjectionMatrix(); if (this.s && !this.framed) this.look(); this.paint(); }
  private css(n: string) { return new T.Color(getComputedStyle(this.el).getPropertyValue(n).trim() || "#888888"); }
  private colors() { const bg = this.css("--view"); this.scene.background = bg; this.dark = bg.getHSL({ h: 0, s: 0, l: 0 }).l < 0.4; if (this.s) { this.floor(); this.marks(); } this.paint(); }

  /** Shows the scene as it is now. Only what changed is made again. */
  show(s: Shown) {
    const first = !this.s, unit = this.s?.doc.unit, empty = !this.nodes.size; this.s = s; if (first) this.colors();
    if (this.start) return;
    this.trial = null; this.sync(); if (first || unit !== s.doc.unit || (empty && this.nodes.size)) this.look(); this.floor(); this.marks(); this.place(); this.paint();
  }
  /** Shows a change that isn't kept yet. */
  try(id: string, e: Edit | null) {
    const t = find(this.s.doc, id), m = t && this.s.mesh(t); if (!t || !m) return;
    this.trial = null; if (e) { const r = edit(m, e); this.trial = { id, mesh: r.mesh }; }
    this.sync(); this.marks(!!e); this.paint();
  }
  private skin(id: string | undefined): T.MeshStandardMaterial {
    const s: Skin = this.s.doc.skins.find((x) => x.id === id) ?? { ...usualSkin, id: "", name: "" }, key = JSON.stringify([s.color, s.rough, s.metal, s.glow, s.clear, s.picture, s.pattern, s.tile]), had = this.skins.get(key); if (had) return had;
    const map = this.picture(s), m = new T.MeshStandardMaterial({ color: s.pattern ? "#ffffff" : s.color, roughness: s.rough, metalness: s.metal, map, side: T.DoubleSide, shadowSide: T.DoubleSide, ...(s.clear > 0 ? { transparent: true, opacity: Math.max(0.04, 1 - s.clear), depthWrite: false } : {}), ...(s.glow > 0 ? { emissive: new T.Color(s.color), emissiveIntensity: s.glow, emissiveMap: s.pattern ? map : null } : {}) });
    this.skins.set(key, m); return m;
  }
  private picture(s: Skin): T.Texture | null {
    if (!s.pattern && !s.picture) return null;
    const key = JSON.stringify([s.pattern ? [s.pattern, s.color] : s.picture, s.tile]), had = this.pictures.get(key); if (had) return had;
    let x: T.Texture;
    if (s.pattern) { const c = document.createElement("canvas"); c.width = c.height = PATTERN_SIZE; c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(drawPattern(s.pattern.kind, s.color, s.pattern.other)), PATTERN_SIZE, PATTERN_SIZE), 0, 0); x = new T.CanvasTexture(c); }
    else x = new T.TextureLoader().load(`/api/scene-pictures/${s.picture}`, () => this.paint());
    x.colorSpace = T.SRGBColorSpace; x.wrapS = x.wrapT = T.RepeatWrapping; x.repeat.setScalar(1 / s.tile); x.anisotropy = 8; this.pictures.set(key, x); return x;
  }
  private meshOf(t: Thing) { return this.trial?.id === t.id ? this.trial.mesh : this.s.mesh(t); }
  private sync() {
    const { doc } = this.s, used = new Set<string>(), alive = new Set<string>(), skins = new Map(doc.skins.map((s) => [s.id, s]));
    for (const t of doc.things) {
      if (!(t.mesh || t.shape) || !isShown(doc, t)) continue;
      const trial = this.trial?.id === t.id, m = this.meshOf(t); if (!m) continue;
      const drawnOn = t.skins?.some((s) => { const x = skins.get(s); return x?.picture || x?.pattern; }), key = trial ? "trial" : JSON.stringify([t.mesh ?? t.shape, t.smooth, t.fit, drawnOn && t.scale]);
      let g = this.shapes.get(key); if (g && trial) { g.geo.dispose(); g = undefined; }
      if (!g) { const drawn = draw(m, t.smooth, t.fit, t.scale), geo = new T.BufferGeometry(); geo.setAttribute("position", new T.BufferAttribute(drawn.position, 3)); geo.setAttribute("normal", new T.BufferAttribute(drawn.normal, 3)); geo.setAttribute("uv", new T.BufferAttribute(drawn.uv, 2)); for (const x of drawn.groups) geo.addGroup(x.start, x.count, x.slot); this.shapes.set(key, (g = { geo, drawn, mesh: m })); }
      used.add(key); alive.add(t.id);
      let n = this.nodes.get(t.id); if (!n) { n = new T.Mesh(); n.matrixAutoUpdate = false; n.castShadow = n.receiveShadow = true; n.name = t.id; this.nodes.set(t.id, n); this.body.add(n); }
      n.geometry = g.geo; n.userData = g; const most = Math.max(0, ...g.drawn.groups.map((x) => x.slot));
      n.material = Array.from({ length: most + 1 }, (_, i) => this.skin(t.skins?.[i] || t.skins?.[0])); n.castShadow = !(skins.get(t.skins?.[0] ?? "")?.clear! > 0.3);
      n.matrix.fromArray(world(doc, t.id)); n.matrixWorldNeedsUpdate = true;
    }
    for (const [id, n] of this.nodes) if (!alive.has(id)) { this.body.remove(n); this.nodes.delete(id); }
    for (const [k, x] of this.shapes) if (!used.has(k)) { x.geo.dispose(); this.shapes.delete(k); }
    this.body.updateMatrixWorld(true);
  }
  private box(ids?: string[]) { const b = new T.Box3(), all = ids?.length ? withInside(this.s.doc, ids) : null; for (const [id, n] of this.nodes) if (!all || all.has(id)) { n.geometry.boundingBox ?? n.geometry.computeBoundingBox(); b.union(n.geometry.boundingBox!.clone().applyMatrix4(n.matrixWorld)); } return b; }
  /** One step of the ground: 1 m, 10 cm or 10 mm, and ten times that for large scenes. */
  private cell() { const b = this.box(), big = b.isEmpty() ? 0 : b.getSize(new T.Vector3()).length(), one = { m: 1, cm: 10, mm: 10 }[this.s.doc.unit]; return big > one * 60 ? one * 10 : big && big < one * 0.8 ? one / 10 : one; }
  /** Where a new shape of this width stands free, to the right of everything. */
  free(width: number) { const b = this.box(); return b.isEmpty() ? 0 : Math.ceil((b.max.x + width * 0.7) * 10) / 10; }
  private lastFloor = "";
  private floor() {
    const b = this.box(), size = b.isEmpty() ? new T.Vector3() : b.getSize(new T.Vector3()), mid = b.isEmpty() ? new T.Vector3() : b.getCenter(new T.Vector3()), cell = this.cell(), far = Math.max(10 * cell, Math.ceil(Math.max(Math.abs(mid.x) + size.x, Math.abs(mid.y) + size.y) * 1.2 / cell) * cell), r = Math.max(size.length() / 2, cell);
    const key = [far, cell, this.dark, this.s.grid].join(); if (key !== this.lastFloor) {
      this.lastFloor = key; if (this.ground) { this.scene.remove(this.ground); this.ground.dispose(); this.ground = undefined; }
      if (this.s.grid) { const n = Math.min(400, Math.round((far * 2) / cell)), g = (this.ground = new T.GridHelper(n * cell, n, this.css("--soft"), this.css("--line"))); g.rotation.x = Math.PI / 2; (g.material as T.Material).transparent = true; (g.material as T.Material).opacity = this.dark ? 0.55 : 0.8; (g.material as T.Material).depthWrite = false; g.position.z = -far * 1e-4; this.scene.add(g); }
    }
    const floor = this.scene.getObjectByName("floor") as T.Mesh; floor.visible = b.isEmpty() || b.min.z > -size.z * 0.02 - 1e-6 || !this.s.grid ? !b.isEmpty() : false; floor.scale.setScalar(r * 14); floor.position.set(mid.x, mid.y, Math.min(0, b.isEmpty() ? 0 : b.min.z) - r * 2e-4);
    this.sun.target.position.copy(mid); this.sun.position.copy(mid).add(new T.Vector3(-0.5, -0.8, 1.25).multiplyScalar(r * 2.2)); const c = this.sun.shadow.camera; c.left = c.bottom = -r * 1.7; c.right = c.top = r * 1.7; c.near = r * 0.05; c.far = r * 7; c.updateProjectionMatrix(); this.sun.shadow.normalBias = r * 0.004;
  }
  /** Moves the eye so that the picked things, or everything, fill the view. */
  look(ids?: string[], from?: V3) {
    if (!this.el.clientWidth) return; this.framed = true;
    const b = this.box(ids), none = b.isEmpty(), size = none ? new T.Vector3(1, 1, 1).multiplyScalar(4 * this.cell()) : b.getSize(new T.Vector3()), mid = none ? new T.Vector3(0, 0, 0) : b.getCenter(new T.Vector3()), r = Math.max(size.length() / 2, 1e-4), half = Math.min(this.eye.fov, this.eye.fov * this.eye.aspect) * Math.PI / 360, way = from ? new T.Vector3(...from) : ids?.length || this.touched ? this.eye.position.clone().sub(this.hand.target) : new T.Vector3(0.62, -1, 0.6);
    this.touched = true; this.eye.near = r / 200; this.eye.far = r * 400; this.eye.updateProjectionMatrix(); this.hand.minDistance = r * 0.05; this.hand.maxDistance = r * 60; this.hand.target.copy(mid); this.eye.position.copy(mid).add(way.normalize().multiplyScalar((r / Math.sin(half)) * 0.95)); this.hand.update(); this.paint();
  }
  private touched = false;
  /** A small picture of the scene without marks, for the list of scenes. */
  photo(w = 480, h = 320): Promise<Blob | null> {
    const ratio = this.pen.getPixelRatio(), hide = [this.over, this.gizmo.getHelper()], was = hide.map((x) => x.visible), eye = this.eye.clone(); hide.forEach((x) => (x.visible = false));
    this.pen.setPixelRatio(1); this.pen.setSize(w, h, false); eye.aspect = w / h; eye.updateProjectionMatrix(); this.pen.render(this.scene, eye);
    const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d")!.drawImage(this.pen.domElement, 0, 0, w, h);
    hide.forEach((x, i) => (x.visible = was[i])); this.pen.setPixelRatio(ratio); this.pen.setSize(this.el.clientWidth, this.el.clientHeight); this.pen.render(this.scene, this.eye);
    return new Promise((ok) => c.toBlob(ok, "image/png"));
  }

  // Marks: what is picked, and the points and edges of the shape being edited.
  private clearOver() { for (const x of [...this.over.children] as any[]) { this.over.remove(x); if (!x.userData.shared) x.geometry.dispose(); x.material.dispose(); } }
  private marks(plain = false) {
    this.clearOver(); const { doc, picked, mode, parts } = this.s, accent = this.css("--amber"), line = this.css("--accent");
    const add = (o: T.Object3D, id: string) => { o.matrixAutoUpdate = false; o.matrix.copy(this.nodes.get(id)!.matrix); o.matrixWorldNeedsUpdate = true; this.over.add(o); };
    const lines = (m: Mesh, keys: Iterable<string>) => { const p: number[] = []; for (const k of keys) for (const a of edgeEnds(k)) p.push(...pt(m, a)); return new T.BufferGeometry().setAttribute("position", new T.Float32BufferAttribute(p, 3)); };
    const sharp = (m: Mesh, all: Map<string, number[]>, smooth = 30) => { const c = Math.cos(smooth * Math.PI / 180), n = m.f.map((f) => { const g = new T.Vector3(), a = new T.Vector3(...pt(m, f[0])); for (let i = 1; i < f.length - 1; i++) g.add(new T.Vector3(...pt(m, f[i])).sub(a).cross(new T.Vector3(...pt(m, f[i + 1])).sub(a))); return g.normalize(); }); return [...all].filter(([, l]) => l.length !== 2 || n[l[0]].dot(n[l[1]]) < c).map(([k]) => k); };
    if (mode === "objects") {
      for (const id of withInside(doc, picked)) { const n = this.nodes.get(id); if (!n) continue; const g = n.userData as { mesh: Mesh }; add(new T.LineSegments(lines(g.mesh, g.mesh.f.length > 60000 ? [] : sharp(g.mesh, edges(g.mesh), Math.max(20, find(doc, id)?.smooth ?? 30))), new T.LineBasicMaterial({ color: accent, depthTest: true, transparent: true })), id); }
    } else {
      const id = picked[0], n = this.nodes.get(id); if (!n) return this.lineOut(); const g = n.userData as { mesh: Mesh; drawn: Drawn; geo: T.BufferGeometry }, m = g.mesh, all = edges(m);
      add(new T.LineSegments(lines(m, all.keys()), new T.LineBasicMaterial({ color: this.dark ? 0xdfe8ee : 0x14232f, transparent: true, opacity: mode === "edges" ? 0.75 : 0.4 })), id);
      if (!plain) {
        if (mode === "faces" && parts.length) { const hit = new Set(parts as number[]), p: number[] = []; g.drawn.face.forEach((f, i) => { if (hit.has(f)) for (let k = 0; k < 9; k++) p.push(g.drawn.position[i * 9 + k]); }); const x = new T.Mesh(new T.BufferGeometry().setAttribute("position", new T.Float32BufferAttribute(p, 3)), new T.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.55, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false })); add(x, id); }
        if (mode === "edges" && parts.length) for (const top of [false, true]) { const x = new T.LineSegments(lines(m, parts as string[]), new T.LineBasicMaterial({ color: accent, depthTest: !top, transparent: true, opacity: top ? 0.6 : 1 })); x.renderOrder = 3; add(x, id); }
        if (mode === "points") { const hit = new Set(parts as number[]), dots = (l: number[], color: T.Color, size: number) => { const x = new T.Points(new T.BufferGeometry().setAttribute("position", new T.Float32BufferAttribute(l.flatMap((i) => pt(m, i)), 3)), new T.PointsMaterial({ color, size, sizeAttenuation: false })); x.renderOrder = 4; add(x, id); }, k = this.pen.getPixelRatio(); dots(m.p.flatMap((_, i) => (i % 3 || hit.has(i / 3) ? [] : [i / 3])), line, 6 * k); dots([...hit], accent, 9 * k); }
      }
    }
    this.lineOut(); this.over.updateMatrixWorld(true);
  }
  private lineOut() {
    if (!this.outline) return; const l = [...this.outline, ...(this.aim ? [this.aim] : [])].map(([x, y]) => new T.Vector3(x, y, 0)); if (!l.length) return;
    const x = new T.Line(new T.BufferGeometry().setFromPoints(l), new T.LineBasicMaterial({ color: this.css("--accent"), depthTest: false })), d = new T.Points(new T.BufferGeometry().setFromPoints(l), new T.PointsMaterial({ color: this.css("--amber"), size: 9 * this.pen.getPixelRatio(), sizeAttenuation: false, depthTest: false })); x.renderOrder = d.renderOrder = 5; this.over.add(x, d);
  }

  // Moving, turning and sizing with the handles.
  private targets() { return topmost(this.s.doc, this.s.picked).filter((id) => !find(this.s.doc, id)?.locked); }
  private place() {
    const { doc, picked, mode, parts, tool, snap } = this.s, g = this.gizmo, ids = this.targets(), help = g.getHelper(); let at: T.Vector3 | null = null; this.proxy.rotation.set(0, 0, 0); this.proxy.scale.set(1, 1, 1);
    if (tool !== "pick" && ids.length && !this.outline) {
      if (mode === "objects") { const w = asM(world(doc, ids[0])); if (ids.length === 1) { at = new T.Vector3().setFromMatrixPosition(w); const q = new T.Quaternion(), s = new T.Vector3(); w.decompose(new T.Vector3(), q, s); if (tool !== "move") this.proxy.quaternion.copy(q); } else { const b = this.box(ids); at = b.getCenter(new T.Vector3()); at.z = b.min.z; } }
      else if (parts.length) { const t = find(doc, picked[0]), m = t && this.s.mesh(t); if (m) at = new T.Vector3(...put(world(doc, picked[0]), middle(m, pointsOf(m, mode, parts)))); }
    }
    g.enabled = help.visible = !!at; if (!at) return;
    this.proxy.position.copy(at); this.proxy.updateMatrixWorld(true); g.setMode(tool === "turn" ? "rotate" : tool === "size" ? "scale" : "translate"); g.setSpace(tool === "size" || (tool === "turn" && mode === "objects") ? "local" : "world");
    g.setTranslationSnap(snap || null); g.setRotationSnap(snap ? Math.PI / 12 : null); g.setScaleSnap(snap ? 0.1 : null);
  }
  private begin() { const { doc, picked, mode } = this.s, t = find(doc, picked[0]); this.proxy.updateMatrixWorld(true); this.start = { proxy: this.proxy.matrixWorld.toArray() as M4, at: new Map([...withInside(doc, this.targets())].map((id) => [id, world(doc, id)])), ...(mode !== "objects" && t ? { parts: this.s.mesh(t) ?? undefined } : {}) }; }
  private delta(): M4 {
    const p = this.proxy; if (this.s.tool === "size" && this.s.mode === "objects" && this.targets().length > 1) { const s = p.scale, k = [s.x, s.y, s.z].reduce((a, b) => (Math.abs(b - 1) > Math.abs(a - 1) ? b : a)); s.setScalar(k); }
    for (const k of ["x", "y", "z"] as const) if (Math.abs(p.scale[k]) < 1e-3) p.scale[k] = 1e-3; p.updateMatrixWorld(true); return times(p.matrixWorld.toArray() as M4, inverse(this.start!.proxy));
  }
  private drag() {
    if (!this.start) return; const d = this.delta(), { mode, tool, doc, picked, parts } = this.s, p = this.proxy.position, was = this.start.proxy;
    if (mode === "objects") { for (const [id, w] of this.start.at) { const n = this.nodes.get(id); if (n) { n.matrix.fromArray(times(d, w)); n.matrixWorldNeedsUpdate = true; } } this.marks(); }
    else if (this.start.parts) { const w = world(doc, picked[0]); try { this.trial = { id: picked[0], mesh: edit(this.start.parts, { do: "move", mode, pick: parts, matrix: times(inverse(w), times(d, w)) }).mesh }; this.sync(); this.marks(); } catch { /* It is checked again when it is kept. */ } }
    const e = this.proxy.rotation, s = this.proxy.scale; this.on.say(tool === "move" ? `Moved ${[p.x - was[12], p.y - was[13], p.z - was[14]].map(round).join(", ")} ${doc.unit}` : tool === "size" ? `Size ${[s.x, s.y, s.z].map((x) => `${Math.round(x * 100)}%`).join(", ")}` : `Turned to ${[e.x, e.y, e.z].map((x) => `${Math.round(x * 180 / Math.PI)}°`).join(", ")}`); this.paint();
  }
  private finish() {
    if (!this.start) return; const d = this.delta(), at = this.start.at, { doc, mode, picked } = this.s; this.start = undefined; this.on.say("");
    if (d.every((x, i) => Math.abs(x - (i % 5 ? 0 : 1)) < 1e-9)) return this.show(this.s);
    if (mode === "objects") this.on.placed(this.targets().map((id) => ({ id, ...decompose(times(inverse(world(doc, find(doc, id)?.in)), times(d, at.get(id)!))) })));
    else { const w = world(doc, picked[0]); this.on.moved(times(inverse(w), times(d, w))); }
  }

  // Clicking and drawing boxes around things.
  private ray(e: { clientX: number; clientY: number }) { const r = this.pen.domElement.getBoundingClientRect(), x = new T.Raycaster(); x.setFromCamera(new T.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.eye); return x; }
  private onGround(e: PointerEvent): [number, number] | null { const at = this.ray(e).ray.intersectPlane(new T.Plane(new T.Vector3(0, 0, 1), 0), new T.Vector3()), k = this.s.snap || 0; return at && at.length() < this.eye.far ? (k ? [round(Math.round(at.x / k) * k), round(Math.round(at.y / k) * k)] : [round(at.x), round(at.y)]) : null; }
  private spot(v: V3, w: M4) { const p = new T.Vector3(...put(w, v)).project(this.eye), r = this.pen.domElement; return { x: ((p.x + 1) / 2) * r.clientWidth, y: ((1 - p.y) / 2) * r.clientHeight, z: p.z }; }
  startOutline() { this.outline = []; this.aim = null; this.place(); this.marks(); this.look(undefined, [0, -0.001, 1]); }
  endOutline(keep: boolean) { const l = this.outline; if (!l) return; this.outline = null; this.aim = null; this.marks(); this.place(); this.paint(); this.on.drawn(keep && l.length > 2 ? l : null); }
  back() { if (this.outline?.length) { this.outline.pop(); this.marks(); this.paint(); return true; } return false; }
  get drawing() { return !!this.outline; }
  private click(e: PointerEvent) {
    const { doc, mode, picked } = this.s, more = e.shiftKey || e.ctrlKey || e.metaKey;
    if (this.outline) {
      const at = this.onGround(e); if (!at) return; const first = this.outline[0], a = first && this.spot([...first, 0], asM([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]).toArray() as M4), r = this.pen.domElement.getBoundingClientRect();
      if (this.outline.length > 2 && a && Math.hypot(a.x - e.clientX + r.left, a.y - e.clientY + r.top) < 14) return this.endOutline(true);
      const last = this.outline.at(-1); if (!last || last[0] !== at[0] || last[1] !== at[1]) this.outline.push(at); this.marks(); return this.paint();
    }
    if (mode === "objects") {
      const hit = this.ray(e).intersectObjects([...this.nodes.values()].filter((n) => !find(doc, n.name)?.locked), false)[0]; if (!hit) return this.on.pick([], more);
      // The first click takes the whole group. A click on something in a picked group goes one step deeper.
      const line = [hit.object.name]; for (let t = find(doc, line[0]); t?.in; t = find(doc, t.in)) line.unshift(t.in); const at = line.findIndex((id) => picked.includes(id)); return this.on.pick([e.altKey ? line.at(-1)! : at < 0 ? line[0] : line[Math.min(line.length - 1, more ? at : at + 1)]], more);
    }
    const id = picked[0], n = this.nodes.get(id); if (!n) return; const g = n.userData as { mesh: Mesh; drawn: Drawn }, m = g.mesh, hit = this.ray(e).intersectObject(n, false)[0], face = hit ? g.drawn.face[hit.faceIndex!] : -1;
    if (mode === "faces") return this.on.parts(face < 0 ? [] : e.altKey ? [face] : flatArea(m, face), more);
    const r = this.pen.domElement.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, w = world(doc, id), near = (l: { k: number | string; d: number; z: number }[]) => l.filter((q) => q.d < 14).sort((a, b) => a.z - b.z || a.d - b.d), S = new Map<number, { x: number; y: number; z: number }>(), at = (i: number) => { let s = S.get(i); if (!s) S.set(i, (s = this.spot(pt(m, i), w))); return s; };
    const point = (i: number) => { const s = at(i); return { k: i, d: Math.hypot(s.x - x, s.y - y), z: s.z }; }, edge = (k: string) => { const [a, b] = edgeEnds(k).map(at), dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1))); return { k, d: Math.hypot(a.x + dx * t - x, a.y + dy * t - y), z: a.z + (b.z - a.z) * t }; };
    // What belongs to the face under the pointer comes first, so nothing behind it is picked by accident.
    const f = face >= 0 ? m.f[face] : null, own = f && (mode === "points" ? near(f.map(point)) : near(f.map((a, i) => { const b = f[(i + 1) % f.length]; return edge(a < b ? `${a}_${b}` : `${b}_${a}`); }))).sort((a, b) => a.d - b.d), all = own?.length ? own : f ? [] : near(mode === "points" ? Array.from({ length: m.p.length / 3 }, (_, i) => point(i)) : [...edges(m).keys()].map(edge));
    this.on.parts(all[0] ? [all[0].k] : [], more);
  }
  private inBox(a: { x: number; y: number }, b: { x: number; y: number }) {
    const { doc, mode, picked } = this.s, x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y), has = (p: { x: number; y: number; z: number }) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && p.z < 1;
    if (mode === "objects") { const ids = new Set<string>(); for (const [id, n] of this.nodes) { let t = find(doc, id)!; if (t.locked) continue; const c = n.geometry.boundingBox ?? (n.geometry.computeBoundingBox(), n.geometry.boundingBox!), mid = c.getCenter(new T.Vector3()); if (has(this.spot([mid.x, mid.y, mid.z], n.matrix.toArray() as M4))) { while (t.in) t = find(doc, t.in)!; ids.add(t.id); } } return this.on.pick([...ids], true); }
    const t = find(doc, picked[0]), m = t && this.s.mesh(t); if (!m) return; const w = world(doc, t.id), ok = Array.from({ length: m.p.length / 3 }, (_, i) => has(this.spot(pt(m, i), w)));
    this.on.parts(mode === "points" ? ok.flatMap((x, i) => (x ? [i] : [])) : mode === "edges" ? [...edges(m).keys()].filter((k) => edgeEnds(k).every((i) => ok[i])) : m.f.flatMap((f, i) => (f.every((q) => ok[q]) ? [i] : [])), true);
  }
  private mouse() {
    const c = this.pen.domElement; let from: { x: number; y: number; box?: HTMLElement } | null = null; const at = (e: PointerEvent) => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const down = (e: PointerEvent) => { this.el.focus({ preventScroll: true }); if (e.button || (this.gizmo.enabled && this.gizmo.axis)) { from = null; return; } from = at(e); if (e.shiftKey && !this.outline) { this.hand.enabled = false; from.box = document.createElement("i"); from.box.className = "lasso"; this.el.append(from.box); } };
    const move = (e: PointerEvent) => { const p = at(e); if (this.outline) { this.aim = this.onGround(e); this.marks(); this.paint(); } if (from?.box) Object.assign(from.box.style, { left: `${Math.min(p.x, from.x)}px`, top: `${Math.min(p.y, from.y)}px`, width: `${Math.abs(p.x - from.x)}px`, height: `${Math.abs(p.y - from.y)}px` }); };
    const up = (e: PointerEvent) => { const f = from; from = null; if (f?.box) { f.box.remove(); this.hand.enabled = true; } if (!f || e.button) return; const p = at(e); if (Math.hypot(p.x - f.x, p.y - f.y) < 5) this.click(e); else if (f.box) this.inBox(f, p); };
    // Capturing, so that this runs before the camera takes the same press.
    c.addEventListener("pointerdown", down, true); addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
    return () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up); };
  }
}
