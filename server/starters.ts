// Small scenes to begin with. All of them are LocAI's own.
import { addObjects } from "./scene-tools.ts";

const ring = (n: number, r: number, f: (x: number, y: number, a: number, i: number) => any) => Array.from({ length: n }, (_, i) => { const a = (i / n) * 360, t = a * Math.PI / 180; return f(Math.round(Math.cos(t) * r * 1000) / 1000, Math.round(Math.sin(t) * r * 1000) / 1000, a, i); });
const list: { id: string; name: string; about: string; objects: any[] }[] = [
  { id: "bench", name: "Garden bench", about: "Planks on two stone feet", objects: [
    { name: "Lawn", shape: "cylinder", diameter: 4.4, height: 0.1, sides: 48, at: [0, 0, -0.1], color: "#6f9a45", pattern: "grass" },
    ...[-0.65, 0.65].map((x, i) => ({ name: `Foot ${i + 1}`, shape: "box", width: 0.16, depth: 0.42, height: 0.4, round: 0.03, at: [x, 0, 0], color: "#9a968c", pattern: "stone" })),
    ...[-0.15, 0, 0.15].map((y, i) => ({ name: `Seat plank ${i + 1}`, shape: "box", width: 1.7, depth: 0.13, height: 0.05, at: [0, y, 0.4], color: "#b07a45", pattern: "wood" })),
    ...[-0.6, 0.6].map((x, i) => ({ name: `Post ${i + 1}`, shape: "box", width: 0.07, depth: 0.05, height: 0.48, at: [x, 0.235, 0.4], turn: [-10, 0, 0], color: "#7d5230", pattern: "wood" })),
    ...[0.55, 0.72].map((z, i) => ({ name: `Back plank ${i + 1}`, shape: "box", width: 1.7, depth: 0.04, height: 0.12, at: [0, 0.225 + i * 0.03, z], turn: [-10, 0, 0], color: "#b07a45", pattern: "wood" })),
  ] },
  { id: "lighthouse", name: "Lighthouse", about: "A tower on a rock with a lamp that glows", objects: [
    { name: "Sea", shape: "cylinder", diameter: 14, height: 0.1, sides: 64, at: [0, 0, -0.1], color: "#2d6f8e", rough: 0.25 },
    { name: "Rock", shape: "cone", diameter: 6, top: 4, height: 0.9, sides: 9, at: [0, 0, -0.05], color: "#8b8478", pattern: "stone" },
    { name: "Tower", shape: "cone", diameter: 2.2, top: 1.4, height: 5, at: [0, 0, 0.8], color: "#f0ede4" },
    { name: "Lower band", shape: "cone", diameter: 2.13, top: 1.97, height: 0.9, at: [0, 0, 1.6], color: "#2f7f78" },
    { name: "Upper band", shape: "cone", diameter: 1.81, top: 1.65, height: 0.9, at: [0, 0, 3.6], color: "#2f7f78" },
    { name: "Door", shape: "box", width: 0.6, depth: 0.3, height: 1.1, at: [0, -0.98, 0.8], turn: [-4, 0, 0], color: "#7b4a2d", pattern: "planks" },
    { name: "Gallery", shape: "cylinder", diameter: 2.1, height: 0.14, at: [0, 0, 5.8], color: "#33414d" },
    ...ring(10, 0.98, (x, y, _a, i) => ({ name: `Railing ${i + 1}`, shape: "cylinder", diameter: 0.05, height: 0.4, sides: 8, at: [x, y, 5.94], color: "#33414d" })),
    { name: "Handrail", shape: "ring", diameter: 2.02, wall: 0.06, at: [0, 0, 6.3], color: "#33414d" },
    { name: "Lamp", shape: "sphere", diameter: 0.6, at: [0, 0, 6.05], color: "#ffd777", glow: 3 },
    { name: "Glass", shape: "tube", diameter: 1.2, wall: 0.04, height: 0.9, at: [0, 0, 5.94], color: "#d8eef2", clear: 0.75, rough: 0.05 },
    { name: "Roof", shape: "cone", diameter: 1.6, height: 0.8, at: [0, 0, 6.84], color: "#2f7f78" },
  ] },
  { id: "robot", name: "Tin robot", about: "A small helper made of simple shapes", objects: [
    { name: "Body", shape: "box", width: 0.8, depth: 0.55, height: 0.85, round: 0.1, at: [0, 0, 0.5], color: "#e0a13a", metal: 0.4, rough: 0.4 },
    { name: "Panel", shape: "box", width: 0.46, depth: 0.05, height: 0.36, at: [0, -0.28, 0.8], color: "#24404f" },
    ...[["#e8604c", -0.12], ["#7fd1b9", 0], ["#ffd777", 0.12]].map(([color, x], i) => ({ name: `Button ${i + 1}`, shape: "cylinder", diameter: 0.07, height: 0.04, sides: 16, at: [x, -0.3, 0.98], turn: [90, 0, 0], color, glow: 0.6 })),
    { name: "Neck", shape: "cylinder", diameter: 0.2, height: 0.12, at: [0, 0, 1.35], color: "silver", metal: 0.8, rough: 0.3 },
    { name: "Head", shape: "box", width: 0.62, depth: 0.5, height: 0.44, round: 0.12, at: [0, 0, 1.45], color: "#4d8f8a", metal: 0.4, rough: 0.4 },
    ...[-0.14, 0.14].map((x, i) => ({ name: `Eye ${i + 1}`, shape: "sphere", diameter: 0.14, sides: 20, at: [x, -0.24, 1.62], color: "#fff3c9", glow: 1.2 })),
    { name: "Aerial", shape: "cylinder", diameter: 0.03, height: 0.26, sides: 8, at: [0, 0, 1.88], color: "silver", metal: 0.8, rough: 0.3 },
    { name: "Aerial tip", shape: "sphere", diameter: 0.1, sides: 16, at: [0, 0, 2.12], color: "#e8604c", glow: 1 },
    ...[-1, 1].flatMap((s) => { const n = s < 0 ? "Left" : "Right"; return [{ name: `${n} arm`, shape: "capsule", diameter: 0.15, height: 0.62, at: [s * 0.5, 0, 0.65], color: "silver", metal: 0.8, rough: 0.3 }, { name: `${n} hand`, shape: "sphere", diameter: 0.2, sides: 20, at: [s * 0.5, 0, 0.5], color: "#4d8f8a" }, { name: `${n} leg`, shape: "cylinder", diameter: 0.18, height: 0.42, sides: 20, at: [s * 0.2, 0, 0.1], color: "silver", metal: 0.8, rough: 0.3 }, { name: `${n} foot`, shape: "box", width: 0.28, depth: 0.42, height: 0.12, round: 0.05, at: [s * 0.2, -0.05, 0], color: "#24404f" }]; }),
  ] },
];
export const starters = list.map((s) => ({ id: s.id, name: s.name, about: s.about, build: (scene: string) => addObjects(scene, s.objects, `Start with ${s.name}`) }));
