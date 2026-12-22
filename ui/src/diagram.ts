// Draws Mermaid diagrams as pictures. A picture can't run anything or load anything, whatever the text says.
const done = new Map<string, string>();
const dark = () => { const t = document.documentElement.dataset.theme; return t === "dark" || t === "light" ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches; };
const key = (text: string) => `${dark()} ${text}`;
/** The picture, "" if the text can't be drawn, or undefined if it hasn't been tried. */
export const drawn = (text: string) => done.get(key(text));
let count = 0, turn: Promise<unknown> = Promise.resolve();
export function drawDiagram(text: string): Promise<unknown> {
  const k = key(text);
  if (done.has(k)) return Promise.resolve();
  return (turn = turn.then(() => draw(text, k)));
}
async function draw(text: string, k: string) {
  const id = `diagram${++count}`;
  try {
    // Settings inside the text could switch protections off, and picture addresses could call out while it is drawn.
    const safe = text.replace(/%%\{[\s\S]*?\}%%/g, "").replace(/^---\n[\s\S]*?\n---\n/, "");
    if (/\bimg\s*:|url\s*\(|<\s*(img|image|iframe|script|link|style)\b|@import/i.test(safe)) throw new Error("Not drawn");
    const m = (await import("mermaid")).default, d = dark();
    m.initialize({ startOnLoad: false, securityLevel: "strict", theme: "base", fontFamily: '"Segoe UI", system-ui, sans-serif', suppressErrorRendering: true,
      themeVariables: { darkMode: d, background: d ? "#1d2935" : "#ffffff", primaryColor: d ? "#26394a" : "#dbe8ef", primaryTextColor: d ? "#e4ecf1" : "#14232f", primaryBorderColor: d ? "#6db4e0" : "#1f6f9c", lineColor: d ? "#9fb2c0" : "#536776", secondaryColor: d ? "#33444f" : "#f1f6f8", tertiaryColor: d ? "#17212b" : "#f3f7f9", fontSize: "15px" } });
    const { svg } = await m.render(id, safe), doc = new DOMParser().parseFromString(svg, "image/svg+xml"), root = doc.documentElement, box = root.getAttribute("viewBox")?.split(/[\s,]+/).map(Number);
    if (doc.querySelector("parsererror")) throw new Error("Not drawn");
    // As a picture it needs a size of its own.
    if (box) { root.setAttribute("width", String(Math.ceil(box[2]))); root.setAttribute("height", String(Math.ceil(box[3]))); }
    root.style.maxWidth = "";
    done.set(k, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(doc)).replace(/'/g, "%27")}`);
  } catch { done.set(k, ""); document.getElementById(id)?.remove(); document.getElementById(`d${id}`)?.remove(); }
}
