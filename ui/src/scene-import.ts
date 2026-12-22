// Turns more kinds of 3D files into GLB in the page, with the readers of three.js, so that the rest of LocAI only has to know one kind.
import * as T from "three";
import { zipSync } from "fflate";

const more: Record<string, (b: ArrayBuffer, files: Map<string, string>) => Promise<{ root: T.Object3D; toMetres: number; zUp?: boolean }>> = {
  fbx: async (b, f) => { const { FBXLoader } = await import("three/addons/loaders/FBXLoader.js"), root = new FBXLoader(manager(f)).parse(b, ""); return { root, toMetres: 0.01 }; },
  dae: async (b, f) => { const { ColladaLoader } = await import("three/addons/loaders/ColladaLoader.js"), r = new ColladaLoader(manager(f)).parse(new TextDecoder().decode(b), ""); if (!r) throw new Error("This file is damaged."); return { root: r.scene, toMetres: 1 }; },
  "3mf": async (b, f) => { const { ThreeMFLoader } = await import("three/addons/loaders/3MFLoader.js"); return { root: new ThreeMFLoader(manager(f)).parse(b), toMetres: 0.001, zUp: true }; },
  ply: async (b) => { const { PLYLoader } = await import("three/addons/loaders/PLYLoader.js"), g = new PLYLoader().parse(b); if (!g.index && !g.getAttribute("normal")) g.computeVertexNormals(); return { root: new T.Mesh(g, new T.MeshStandardMaterial({ color: 0xb9c4cc, vertexColors: false })), toMetres: 1, zUp: true }; },
};
const own = ["glb", "gltf", "obj", "stl", "zip"];
export const kinds = [...own, ...Object.keys(more)];
const manager = (files: Map<string, string>) => { const m = new T.LoadingManager(); m.setURLModifier((u) => files.get(decodeURIComponent(u).split(/[\\/]/).pop()!.toLowerCase()) ?? (u.startsWith("blob:") || u.startsWith("data:") ? u : "data:,")); return m; };
const ending = (n: string) => n.split(".").pop()!.toLowerCase();

/** Gives the name and bytes to send to the server for the files that someone chose. */
export async function prepare(list: File[]): Promise<{ name: string; body: Blob }> {
  const main = list.find((f) => ending(f.name) in more) ?? ["glb", "gltf", "obj", "stl", "zip"].map((e) => list.find((f) => ending(f.name) === e)).find(Boolean);
  if (!main) throw new Error(`Choose a ${kinds.map((k) => k.toUpperCase()).join(", ")} file.`);
  const ext = ending(main.name), base = main.name.replace(/\.\w+$/, "");
  if (own.includes(ext)) { if (list.length === 1 || ext === "zip" || ext === "glb") return { name: main.name, body: main }; const all: Record<string, Uint8Array> = {}; for (const f of list) all[f.name] = new Uint8Array(await f.arrayBuffer()); return { name: `${base}.zip`, body: new Blob([zipSync(all, { level: 0 }) as Uint8Array<ArrayBuffer>]) }; }
  const urls = new Map(list.filter((f) => f !== main).map((f) => [f.name.toLowerCase(), URL.createObjectURL(f)]));
  try {
    const { root, toMetres, zUp } = await more[ext](await main.arrayBuffer(), urls), holder = new T.Group(), waiting: Promise<unknown>[] = []; root.scale.multiplyScalar(toMetres); if (zUp) holder.rotation.x = -Math.PI / 2; holder.add(root);
    let shapes = 0; const old: T.Object3D[] = [];
    root.traverse((o: any) => {
      if (o.isLight || o.isCamera || o.isLine || o.isPoints) { old.push(o); return; } if (!o.isMesh) return; shapes++;
      const fix = (m: any) => { for (const k of ["map"]) { const x = m[k]; if (x?.image instanceof HTMLImageElement && !x.image.complete) waiting.push(new Promise((ok) => { x.image.onload = x.image.onerror = ok; })); } const map = m.map?.image && (!("naturalWidth" in m.map.image) || m.map.image.naturalWidth) ? m.map : null, shine = m.shininess ?? 0; return m.isMeshStandardMaterial ? Object.assign(m, { normalMap: null, roughnessMap: null, metalnessMap: null, aoMap: null }) : new T.MeshStandardMaterial({ name: m.name, color: m.color ?? 0xb9c4cc, map: map ?? m.map ?? null, roughness: Math.max(0.15, 1 - Math.sqrt(shine) / 12), metalness: 0, emissive: m.emissive ?? 0, transparent: m.opacity < 1, opacity: m.opacity ?? 1 }); };
      o.material = Array.isArray(o.material) ? o.material.map(fix) : fix(o.material);
      // A figure with bones is brought in the way it stands. Its bones come with the animation tools.
      if (o.isSkinnedMesh) { const m = new T.Mesh(o.geometry, o.material); m.name = o.name; m.position.copy(o.position); m.quaternion.copy(o.quaternion); m.scale.copy(o.scale); o.parent?.add(m); old.push(o); }
      for (const k of ["skinIndex", "skinWeight", "color"]) o.geometry.deleteAttribute(k); o.geometry.morphAttributes = {};
    });
    old.forEach((o) => o.removeFromParent()); if (!shapes) throw new Error("There are no shapes in this file.");
    await Promise.race([Promise.all(waiting), new Promise((ok) => setTimeout(ok, 8000))]);
    holder.traverse((o: any) => { for (const m of [o.material].flat()) if (m?.map && !(m.map.image?.width > 0)) m.map = null; });
    const { GLTFExporter } = await import("three/addons/exporters/GLTFExporter.js"), out = (await new GLTFExporter().parseAsync(holder, { binary: true, onlyVisible: false })) as ArrayBuffer;
    return { name: `${base}.glb`, body: new Blob([out]) };
  } finally { for (const u of urls.values()) URL.revokeObjectURL(u); }
}
