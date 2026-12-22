// Reads and writes 3D files: GLB and glTF, OBJ, STL and 3MF. In the first two y points up and sizes are metres. Printers' files are in millimetres.
import { strToU8, zipSync } from "fflate";
import { isShown, metres, own, usualSkin, world, type Doc, type Skin, type Thing } from "./doc.ts";
import { compose, decompose, det, fromQuat, neat, put, same, times, toQuat, type M4, type V3 } from "./math.ts";
import { checkMesh, draw, triangles, weld, type Mesh } from "./mesh.ts";
import { mergeFlat } from "./edit.ts";

export interface Source { mesh(t: Thing): Mesh | null; /** The bytes of a material's picture or pattern. */ picture(s: Skin): { data: Uint8Array; mime: string } | null }
export interface Brought { things: (Thing & { made?: number })[]; skins: (Skin & { bytes?: { data: Uint8Array; mime: string } })[]; meshes: Mesh[] }
export interface Out { name: string; data: Uint8Array }

const linear = (h: string) => [1, 3, 5].map((i) => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return Math.round((c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * 1e6) / 1e6; });
const shown = (l: number[]) => `#${l.slice(0, 3).map((c) => Math.round(255 * Math.max(0, Math.min(1, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055))).toString(16).padStart(2, "0")).join("")}`;
const skinAt = (d: Doc, t: Thing, slot: number) => d.skins.find((s) => s.id === t.skins?.[slot]) ?? d.skins.find((s) => s.id === t.skins?.[0]);

/** Things around the chosen ones come along without their shape, because they decide where the others stand. */
export function toGlb(d: Doc, src: Source, only?: Set<string>): Uint8Array {
  const frame = only && new Set(only); if (frame) for (const id of only!) for (let t = d.things.find((x) => x.id === id); t?.in; t = d.things.find((x) => x.id === t!.in)) frame.add(t.in);
  const k = metres[d.unit], list = d.things.filter((t) => isShown(d, t) && (!frame || frame.has(t.id))), at = new Map(list.map((t, i) => [t.id, i]));
  const g: any = { asset: { version: "2.0", generator: "LocAI" }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }] }, parts: Uint8Array[] = [];
  let size = 0;
  const view = (b: Uint8Array, target?: number) => { const pad = (4 - (b.length % 4)) % 4; g.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: b.length, ...(target ? { target } : {}) }); parts.push(b, new Uint8Array(pad)); size += b.length + pad; return g.bufferViews.length - 1; };
  const bytes = (a: Float32Array | Uint32Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength), skins = new Map<string, number>(), pictures = new Map<string, number>();
  const skin = (s: Skin | undefined) => {
    const key = s?.id ?? "", had = skins.get(key); if (had !== undefined) return had;
    const x = s ?? { ...usualSkin, id: "", name: "Plain" }, pic = src.picture(x as Skin), m: any = { name: x.name, pbrMetallicRoughness: { baseColorFactor: [...(pic ? (x.pattern ? [1, 1, 1] : linear(x.color)) : linear(x.color)), 1 - x.clear], metallicFactor: x.metal, roughnessFactor: x.rough } };
    if (x.clear > 0) m.alphaMode = "BLEND";
    if (x.glow > 0) { m.emissiveFactor = linear(x.color); if (x.glow > 1) { m.extensions = { KHR_materials_emissive_strength: { emissiveStrength: x.glow } }; g.extensionsUsed = ["KHR_materials_emissive_strength"]; } else m.emissiveFactor = m.emissiveFactor.map((c: number) => c * x.glow); }
    if (pic) { let i = pictures.get(key); if (i === undefined) { g.images ??= []; g.textures ??= []; g.samplers ??= [{ wrapS: 10497, wrapT: 10497, magFilter: 9729, minFilter: 9987 }]; g.images.push({ mimeType: pic.mime, bufferView: view(pic.data) }); i = g.textures.push({ source: g.images.length - 1, sampler: 0 }) - 1; pictures.set(key, i!); } m.pbrMetallicRoughness.baseColorTexture = { index: i }; }
    g.materials.push(m); skins.set(key, g.materials.length - 1); return g.materials.length - 1;
  };
  for (const t of list) {
    const q = toQuat(t.turn), n: any = { name: t.name, translation: [t.at[0] * k, t.at[2] * k, -t.at[1] * k], rotation: [q[0], q[2], -q[1], q[3]], scale: [t.scale[0], t.scale[2], t.scale[1]] }, mesh = !only || only.has(t.id) ? src.mesh(t) : null;
    if (mesh?.f.length) {
      const dr = draw(mesh, t.smooth ?? 30, t.fit, t.scale.map(Math.abs) as V3), prims: any[] = [];
      for (const grp of dr.groups) {
        const s = skinAt(d, t, grp.slot), tile = t.fit ? 1 : s?.tile ?? 1, seen = new Map<string, number>(), pos: number[] = [], nor: number[] = [], uv: number[] = [], idx = new Uint32Array(grp.count);
        for (let i = 0; i < grp.count; i++) {
          const j = grp.start + i, p = dr.position, m = dr.normal, v = [p[j * 3] * k, p[j * 3 + 2] * k, -p[j * 3 + 1] * k, m[j * 3], m[j * 3 + 2], -m[j * 3 + 1], dr.uv[j * 2] / tile, 1 - dr.uv[j * 2 + 1] / tile], key = v.map((x) => Math.round(x * 1e5)).join();
          let id = seen.get(key); if (id === undefined) { id = seen.size; seen.set(key, id); pos.push(v[0], v[1], v[2]); nor.push(v[3], v[4], v[5]); uv.push(v[6], v[7]); } idx[i] = id;
        }
        const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], P = new Float32Array(pos); P.forEach((x, i) => { lo[i % 3] = Math.min(lo[i % 3], x); hi[i % 3] = Math.max(hi[i % 3], x); });
        const acc = (a: Float32Array | Uint32Array, type: string, extra = {}) => g.accessors.push({ bufferView: view(bytes(a), a instanceof Uint32Array ? 34963 : 34962), componentType: a instanceof Uint32Array ? 5125 : 5126, count: type === "SCALAR" ? a.length : a.length / (type === "VEC2" ? 2 : 3), type, ...extra }) - 1;
        prims.push({ attributes: { POSITION: acc(P, "VEC3", { min: lo, max: hi }), NORMAL: acc(new Float32Array(nor), "VEC3"), TEXCOORD_0: acc(new Float32Array(uv), "VEC2") }, indices: acc(idx, "SCALAR"), material: skin(s) });
      }
      n.mesh = g.meshes.push({ name: t.name, primitives: prims }) - 1;
    }
    g.nodes.push(n);
  }
  list.forEach((t, i) => { const up = t.in !== undefined ? at.get(t.in) : undefined; if (up === undefined) g.scenes[0].nodes.push(i); else (g.nodes[up].children ??= []).push(i); });
  for (const key of ["meshes", "materials", "accessors", "bufferViews"]) if (!g[key].length) delete g[key];
  if (size) g.buffers[0].byteLength = size; else delete g.buffers;
  let text = JSON.stringify(g); while (strToU8(text).length % 4) text += " ";
  const head = strToU8(text), out = new Uint8Array(12 + 8 + head.length + (size ? 8 + size : 0)), v = new DataView(out.buffer);
  v.setUint32(0, 0x46546c67, true); v.setUint32(4, 2, true); v.setUint32(8, out.length, true); v.setUint32(12, head.length, true); v.setUint32(16, 0x4e4f534a, true); out.set(head, 20);
  if (size) { let o = 20 + head.length; v.setUint32(o, size, true); v.setUint32(o + 4, 0x004e4942, true); o += 8; for (const p of parts) { out.set(p, o); o += p.length; } }
  return out;
}

const unpack = (uri: string) => { const m = uri.match(/^data:([^;,]*)[^,]*;base64,(.*)$/s); return m ? { mime: m[1], data: Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)) } : null; };
export function fromGlb(b: Uint8Array, unit: Doc["unit"], beside: (name: string) => Uint8Array | null = () => null): Brought {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength); let g: any, bin: Uint8Array | null = null;
  if (b.length > 20 && v.getUint32(0, true) === 0x46546c67) for (let o = 12; o + 8 <= b.length; ) { const n = v.getUint32(o, true), kind = v.getUint32(o + 4, true), c = b.subarray(o + 8, o + 8 + n); if (kind === 0x4e4f534a) g = JSON.parse(new TextDecoder().decode(c)); else if (kind === 0x004e4942) bin = c; o += 8 + n + ((4 - (n % 4)) % 4); }
  else g = JSON.parse(new TextDecoder().decode(b));
  if (!g?.asset) throw new Error("This isn't a glTF file.");
  const hard = (g.extensionsRequired || []).filter((e: string) => !["KHR_mesh_quantization", "KHR_materials_unlit", "KHR_materials_emissive_strength", "KHR_texture_transform"].includes(e));
  if (hard.length) throw new Error(/draco|meshopt/i.test(hard.join()) ? "This file is packed in a way that LocAI can't open yet. Save it again without compression." : `This file needs something that LocAI doesn't have: ${hard.join(", ")}.`);
  const outside = (uri: string) => { const d = unpack(uri); if (d) return d.data; const f = beside(decodeURIComponent(uri)); if (!f) throw new Error(`The file "${decodeURIComponent(uri)}" belongs to this model and is missing. Choose both together, or use a GLB file.`); return f; };
  const buffers = (g.buffers || []).map((x: any) => (x.uri ? outside(x.uri) : bin!)), sizes: any = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }, wide: any = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const read = (i: number): number[] => {
    const a = g.accessors[i], n = wide[a.type], s = sizes[a.componentType]; if (a.sparse || !n || !s) throw new Error("This file stores its points in a way that LocAI can't read.");
    const out = new Array(a.count * n).fill(0); if (a.bufferView === undefined) return out;
    const w = g.bufferViews[a.bufferView], buf: Uint8Array = buffers[w.buffer], dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength), start = (w.byteOffset || 0) + (a.byteOffset || 0), step = w.byteStride || n * s, div = a.normalized ? ({ 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 } as any)[a.componentType] || 1 : 1;
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) { const o = start + k * step + c * s; out[k * n + c] = (a.componentType === 5126 ? dv.getFloat32(o, true) : a.componentType === 5125 ? dv.getUint32(o, true) : a.componentType === 5123 ? dv.getUint16(o, true) : a.componentType === 5122 ? dv.getInt16(o, true) : a.componentType === 5121 ? dv.getUint8(o) : dv.getInt8(o)) / div; }
    return out;
  };
  const image = (t: any) => { const i = g.images?.[g.textures?.[t?.index]?.source]; if (!i) return undefined; const w = g.bufferViews?.[i.bufferView], d = w ? buffers[w.buffer].subarray(w.byteOffset || 0, (w.byteOffset || 0) + w.byteLength) : outside(i.uri), mime = d[0] === 0x89 ? "image/png" : d[0] === 0xff ? "image/jpeg" : d[8] === 0x57 ? "image/webp" : ""; return mime ? { data: d as Uint8Array, mime } : undefined; };
  const skins: Brought["skins"] = (g.materials || []).map((m: any, i: number) => { const p = m.pbrMetallicRoughness || {}, c = p.baseColorFactor || [1, 1, 1, 1], e = m.emissiveFactor || [0, 0, 0], most = Math.max(...c.slice(0, 3)), glow = (Math.max(...e) * (m.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1)) / (most >= 0.05 ? most : 1), pic = image(p.baseColorTexture); return { id: `s${i}`, name: String(m.name || `Material ${i + 1}`).slice(0, 60), color: glow > 0.01 && Math.max(...c.slice(0, 3)) < 0.05 ? shown(e) : shown(c), rough: p.roughnessFactor ?? 1, metal: p.metallicRoughnessTexture ? Math.min(0.5, p.metallicFactor ?? 1) : p.metallicFactor ?? 1, glow: Math.min(20, glow), clear: m.alphaMode === "BLEND" ? 1 - (c[3] ?? 1) : 0, tile: 1, ...(pic ? { bytes: pic } : {}) }; });
  const k = 1 / metres[unit], meshes: Mesh[] = [], made = new Map<number, { i: number; skins: string[]; fit: boolean }>(), things: Brought["things"] = [];
  const mesh = (i: number) => {
    const had = made.get(i); if (had) return had;
    const o: Mesh = { p: [], f: [], m: [], uv: [] }, used: string[] = []; let fit = false;
    for (const pr of g.meshes[i].primitives) {
      const mode = pr.mode ?? 4; if (mode < 4 || pr.attributes?.POSITION === undefined) continue;
      const p = read(pr.attributes.POSITION), idx = pr.indices !== undefined ? read(pr.indices) : Array.from({ length: p.length / 3 }, (_, x) => x), tex = g.materials?.[pr.material]?.pbrMetallicRoughness?.baseColorTexture, set = tex?.texCoord || 0, uv = pr.attributes[`TEXCOORD_${set}`] !== undefined ? read(pr.attributes[`TEXCOORD_${set}`]) : null, tr = tex?.extensions?.KHR_texture_transform, base = o.p.length / 3, s = pr.material !== undefined ? `s${pr.material}` : "";
      let slot = used.indexOf(s); if (slot < 0) slot = used.push(s) - 1;
      if (tr && uv) { const [ox, oy] = tr.offset || [0, 0], [sx, sy] = tr.scale || [1, 1], c = Math.cos(tr.rotation || 0), z = Math.sin(tr.rotation || 0); for (let x = 0; x < uv.length; x += 2) { const a = uv[x] * sx, q = uv[x + 1] * sy; uv[x] = a * c + q * z + ox; uv[x + 1] = q * c - a * z + oy; } }
      for (let x = 0; x < p.length; x += 3) o.p.push(p[x] * k, -p[x + 2] * k, p[x + 1] * k);
      const tri = (a: number, q: number, c: number) => { o.f.push([base + a, base + q, base + c]); o.m!.push(slot); o.uv!.push(uv ? [a, q, c].flatMap((x) => [uv[x * 2], 1 - uv[x * 2 + 1]]) : null); };
      if (mode === 4) for (let x = 0; x + 2 < idx.length; x += 3) tri(idx[x], idx[x + 1], idx[x + 2]); else for (let x = 0; x + 2 < idx.length; x++) if (mode === 6) tri(idx[0], idx[x + 1], idx[x + 2]); else if (x % 2) tri(idx[x + 1], idx[x], idx[x + 2]); else tri(idx[x], idx[x + 1], idx[x + 2]);
      if (uv && tex) fit = true;
    }
    if (!o.f.length) return null;
    const r = { i: meshes.push(weld(checkMesh(o), 1e-6)) - 1, skins: used, fit }; made.set(i, r); return r;
  };
  const visit = (i: number, up: string | undefined, depth: number) => {
    const n = g.nodes[i]; if (!n || depth > 60 || things.length > 3000) return;
    let at: V3 = [0, 0, 0], turn: V3 = [0, 0, 0], scale: V3 = [1, 1, 1];
    if (n.matrix) { const C = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1], D = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1]; ({ at, turn, scale } = decompose(times(times(C, n.matrix), D))); }
    else { const t = n.translation || [0, 0, 0], q = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1]; at = [t[0], -t[2], t[1]]; turn = fromQuat([q[0], -q[2], q[1], q[3]]); scale = neat([s[0], s[2], s[1]]); }
    const m = n.mesh !== undefined ? mesh(n.mesh) : null, id = `t${things.length}`;
    if (m || n.children?.length) { things.push({ id, name: String(n.name || g.meshes?.[n.mesh]?.name || "Object").slice(0, 80), at: neat([at[0] * k, at[1] * k, at[2] * k]), turn, scale, ...(up ? { in: up } : {}), ...(m ? { made: m.i, skins: m.skins, ...(m.fit ? { fit: true } : {}) } : {}) }); (n.children || []).forEach((c: number) => visit(c, id, depth + 1)); }
  };
  const roots = g.scenes?.[g.scene ?? 0]?.nodes ?? (g.nodes || []).map((_: any, i: number) => i).filter((i: number) => !g.nodes.some((n: any) => n.children?.includes(i)));
  roots.forEach((i: number) => visit(i, undefined, 0));
  // An empty holder around everything adds nothing, so its place goes to what is inside.
  while (true) { const top = things.filter((t) => !t.in); if (top.length !== 1 || top[0].made !== undefined) break; const inner = things.filter((t) => t.in === top[0].id); if (inner.length !== 1 && JSON.stringify(own(top[0])) !== JSON.stringify(own({ at: [0, 0, 0], turn: [0, 0, 0], scale: [1, 1, 1] }))) break; for (const t of inner) { Object.assign(t, decompose(times(own(top[0]), own(t)))); delete t.in; } things.splice(things.indexOf(top[0]), 1); if (!inner.length) break; }
  if (!things.some((t) => t.made !== undefined)) throw new Error("There are no shapes in this file.");
  return { things, skins, meshes };
}

export function fromObj(text: string, name: string, mtl?: string | null, beside: (name: string) => Uint8Array | null = () => null): Brought {
  const p: number[] = [], t: number[] = [], parts: { name: string; f: number[][]; uv: (number[] | null)[]; m: number[]; skins: string[] }[] = [], skins: Brought["skins"] = [];
  for (const block of (mtl || "").split(/^\s*newmtl\s+/m).slice(1)) {
    const [head, ...rest] = block.split(/\r?\n/), get = (k: string) => rest.map((l) => l.trim().match(new RegExp(`^${k}\\s+(.+)$`, "i"))?.[1]).find(Boolean), c = get("Kd")?.split(/\s+/).map(Number), ns = Number(get("Ns")), map = get("map_Kd")?.split(/\s+/).pop(), d = map ? beside(map) : null;
    skins.push({ ...usualSkin, id: head.trim(), name: head.trim().slice(0, 60), color: c?.length === 3 && c.every(Number.isFinite) ? `#${c.map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, "0")).join("")}` : usualSkin.color, rough: Number.isFinite(ns) ? Math.max(0.05, 1 - Math.sqrt(ns / 1000)) : 0.7, clear: Math.max(0, Math.min(0.95, 1 - (Number(get("d")) || 1))), ...(d ? { bytes: { data: d, mime: d[0] === 0x89 ? "image/png" : "image/jpeg" } } : {}) });
  }
  let now = parts[parts.push({ name, f: [], uv: [], m: [], skins: [] }) - 1], skin = "";
  for (const line of text.replace(/\\\r?\n/g, " ").split(/\r?\n/)) {
    const w = line.trim().split(/\s+/);
    if (w[0] === "v") p.push(Number(w[1]), -Number(w[3]), Number(w[2]));
    else if (w[0] === "vt") t.push(Number(w[1]), Number(w[2] ?? 0));
    else if (w[0] === "o" || w[0] === "g") { const n = w.slice(1).join(" "); if (now.f.length) now = parts[parts.push({ name: n || name, f: [], uv: [], m: [], skins: [] }) - 1]; else if (n) now.name = n; }
    else if (w[0] === "usemtl") skin = w.slice(1).join(" ");
    else if (w[0] === "f") {
      const c = w.slice(1).map((x) => x.split("/").map(Number)), id = c.map(([a]) => (a < 0 ? p.length / 3 + a : a - 1)), u = c.map((x) => (x[1] ? (x[1] < 0 ? t.length / 2 + x[1] : x[1] - 1) : -1));
      let s = now.skins.indexOf(skin); if (s < 0) s = now.skins.push(skin) - 1;
      now.f.push(id); now.m.push(s); now.uv.push(u.every((i) => i >= 0 && i < t.length / 2) ? u.flatMap((i) => [t[i * 2], t[i * 2 + 1]]) : null);
    }
  }
  for (const s of new Set(parts.flatMap((x) => x.skins))) if (s && !skins.some((x) => x.id === s)) skins.push({ ...usualSkin, id: s, name: s.slice(0, 60) });
  const full = parts.filter((x) => x.f.length); if (!full.length) throw new Error("There are no shapes in this file.");
  return { skins, meshes: full.map((x) => checkMesh({ p: [...p], f: x.f, m: x.m, uv: x.uv })), things: full.map((x, i) => ({ id: `t${i}`, name: x.name.slice(0, 80), at: [0, 0, 0], turn: [0, 0, 0], scale: [1, 1, 1], made: i, skins: x.skins, ...(x.uv.some(Boolean) && skins.some((s) => s.bytes) ? { fit: true } : {}) })) };
}
export function fromStl(b: Uint8Array, name: string, unit: Doc["unit"]): Brought {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), n = b.length > 84 ? v.getUint32(80, true) : 0, p: number[] = [], k = 0.001 / metres[unit];
  if (n && 84 + n * 50 === b.length) for (let i = 0; i < n; i++) for (let j = 0; j < 9; j++) p.push(v.getFloat32(84 + i * 50 + 12 + j * 4, true) * k);
  else for (const m of new TextDecoder().decode(b).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)) p.push(Number(m[1]) * k, Number(m[2]) * k, Number(m[3]) * k);
  if (p.length < 9) throw new Error("There are no shapes in this file.");
  const raw = checkMesh({ p, f: Array.from({ length: p.length / 9 }, (_, i) => [i * 3, i * 3 + 1, i * 3 + 2]) }), big = Math.max(...p.map(Math.abs));
  return { skins: [], meshes: [mergeFlat(weld(raw, Math.max(1e-7, big * 1e-6)))], things: [{ id: "t0", name, at: [0, 0, 0], turn: [0, 0, 0], scale: [1, 1, 1], made: 0 }] };
}

/** Every shown thing with its points where they are in the scene. */
function placed(d: Doc, src: Source, only?: Set<string>) {
  return d.things.flatMap((t) => { const m = isShown(d, t) && (!only || only.has(t.id)) ? src.mesh(t) : null; if (!m?.f.length) return []; const w: M4 = world(d, t.id), flip = det(w) < 0, p: V3[] = []; for (let i = 0; i < m.p.length; i += 3) p.push(put(w, [m.p[i], m.p[i + 1], m.p[i + 2]])); return [{ t, m, p, flip }]; });
}
const none = "There is nothing to save yet.";
export function toStl(d: Doc, src: Source, only?: Set<string>): Uint8Array {
  const all = placed(d, src, only), k = metres[d.unit] * 1000, tris: V3[][] = [];
  for (const { m, p, flip } of all) for (const f of m.f) for (const t of triangles(m, f)) { const c = t.map((i) => p[f[i]].map((x) => x * k) as V3); tris.push(flip ? c.reverse() : c); }
  if (!tris.length) throw new Error(none);
  const out = new Uint8Array(84 + tris.length * 50), v = new DataView(out.buffer); out.set(strToU8("Made with LocAI")); v.setUint32(80, tris.length, true);
  tris.forEach(([a, b, c], i) => { const x = b.map((q, j) => q - a[j]), y = c.map((q, j) => q - a[j]), n = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]], l = Math.hypot(...n) || 1; [...n.map((q) => q / l), ...a, ...b, ...c].forEach((q, j) => v.setFloat32(84 + i * 50 + j * 4, q, true)); });
  return out;
}
const short = (n: number) => String(Math.round(n * 1e6) / 1e6);
export function toObj(d: Doc, src: Source, name: string, only?: Set<string>): Out[] {
  const all = placed(d, src, only), k = metres[d.unit], text = ["# Made with LocAI", `mtllib ${name}.mtl`], out: Out[] = [], used = new Map<string, Skin>(); let v = 1, u = 1;
  if (!all.length) throw new Error(none);
  const label = (s?: Skin) => (s ? `${s.name.replace(/\W+/g, "_")}_${s.id}` : "plain");
  for (const { t, m, p, flip } of all) {
    text.push(`o ${t.name.replace(/\s+/g, "_")}`); for (const q of p) text.push(`v ${short(q[0] * k)} ${short(q[2] * k)} ${short(-q[1] * k)}`);
    let last = "";
    m.f.forEach((f, i) => { const s = skinAt(d, t, m.m?.[i] ?? 0), l = label(s), uv = t.fit ? m.uv?.[i] : null; if (s) used.set(l, s); if (l !== last) { text.push(`usemtl ${l}`); last = l; } let c = f.map((a, j) => (uv ? `${v + a}/${u + j}` : `${v + a}`)); if (uv) { f.forEach((_, j) => text.push(`vt ${short(uv[j * 2])} ${short(uv[j * 2 + 1])}`)); u += f.length; } if (flip) c = c.reverse(); text.push(`f ${c.join(" ")}`); });
    v += p.length;
  }
  const mtl = ["# Made with LocAI", "newmtl plain", "Kd 0.72 0.77 0.8"];
  for (const [l, s] of used) { const pic = src.picture(s), c = [1, 3, 5].map((i) => short(parseInt(s.color.slice(i, i + 2), 16) / 255)); mtl.push(`newmtl ${l}`, `Kd ${pic && s.pattern ? "1 1 1" : c.join(" ")}`, `Ns ${Math.round((1 - s.rough) ** 2 * 1000)}`, `d ${short(1 - s.clear)}`); if (pic) { const n = `${l}.${pic.mime === "image/jpeg" ? "jpg" : pic.mime.slice(6)}`; mtl.push(`map_Kd ${n}`); out.push({ name: n, data: pic.data }); } }
  return [{ name: `${name}.obj`, data: strToU8(`${text.join("\n")}\n`) }, { name: `${name}.mtl`, data: strToU8(`${mtl.join("\n")}\n`) }, ...out];
}
export function to3mf(d: Doc, src: Source, only?: Set<string>): Uint8Array {
  const all = placed(d, src, only), k = metres[d.unit] * 1000, safe = (s: string) => s.replace(/[<>&"\x00-\x1f]/g, " "), skins = [{ id: "", name: "Plain", color: usualSkin.color }, ...d.skins];
  if (!all.length) throw new Error(none);
  const objects = all.map(({ t, m, p, flip }, i) => `<object id="${i + 2}" name="${safe(t.name)}" type="model" pid="1" pindex="${Math.max(0, skins.findIndex((s) => s.id === t.skins?.[0]))}"><mesh><vertices>${p.map((q) => `<vertex x="${short(q[0] * k)}" y="${short(q[1] * k)}" z="${short(q[2] * k)}"/>`).join("")}</vertices><triangles>${m.f.flatMap((f, j) => { const s = Math.max(0, skins.findIndex((x) => x.id === skinAt(d, t, m.m?.[j] ?? 0)?.id)); return triangles(m, f).map((c) => { const [a, b, e] = flip ? [...c].reverse() : c; return `<triangle v1="${f[a]}" v2="${f[b]}" v3="${f[e]}" pid="1" p1="${s}"/>`; }); }).join("")}</triangles></mesh></object>`).join("");
  const model = `<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Application">LocAI</metadata><resources><basematerials id="1">${skins.map((s) => `<base name="${safe(s.name)}" displaycolor="${s.color.toUpperCase()}"/>`).join("")}</basematerials>${objects}</resources><build>${all.map((_, i) => `<item objectid="${i + 2}"/>`).join("")}</build></model>`;
  return zipSync({ "[Content_Types].xml": strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'), "_rels/.rels": strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'), "3D/3dmodel.model": strToU8(model) });
}
