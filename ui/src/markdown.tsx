import "katex/dist/katex.min.css";
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import { Marked } from "marked";
import katex from "marked-katex-extension";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { drawn, drawDiagram } from "./diagram";
import { toast } from "./ui";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const md = new Marked({ gfm: true, breaks: true, renderer: {
  code({ text, lang, raw }) {
    const l = (lang || "").split(/\s/)[0].toLowerCase(), done = /\n\s*(```+|~~~+)\s*$/.test(raw), opens = !done ? "" : /^(html?|xhtml)$/.test(l) ? "html" : l === "svg" || (l === "xml" && /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/.test(text)) ? "svg" : /^(md|markdown)$/.test(l) ? "md" : "";
    const picture = l === "mermaid" && done ? drawn(text) : null;
    const html = l && hljs.getLanguage(l) ? hljs.highlight(text, { language: l }).value : esc(text);
    const head = `<div><span>${esc(l || "text")}</span><span class="row">${opens ? `<button type="button" data-open="${opens}">Open</button>` : ""}<button type="button" data-copy>Copy</button></span></div>`;
    if (picture) return `<figure class="diagram"><img src="${picture}" alt="Diagram"><details><summary>Show the text it was drawn from</summary><div class="code">${head}<pre><code>${html}</code></pre></div></details></figure>`;
    return `<div class="code"${l === "mermaid" && done && picture !== "" ? " data-draw" : ""}>${head}<pre><code>${html}</code></pre></div>`;
  },
} });
md.use(katex({ throwOnError: false, nonStandard: true }));
// Remote pictures could leak what a model read, so they're turned into links. The same goes for every other way to name one.
const calls = /url\s*\(|image(-set)?\s*\(|src\s*\(|\\|\/\*/i, own = /url\(\s*["']?#[\w-]+["']?\s*\)/gi;
DOMPurify.addHook("afterSanitizeAttributes", (n) => {
  for (const a of [...n.attributes]) if (a.name === "srcset" || a.name === "background" || ((a.name === "style" || (n.namespaceURI?.endsWith("svg") && !a.name.endsWith("href"))) && calls.test(a.value.replace(own, ""))) || (/^(image|feimage|use)$/i.test(n.tagName) && /^(xlink:)?href$/.test(a.name) && !/^(#|data:)/.test(a.value))) n.removeAttribute(a.name);
  if (n.tagName === "A") { n.setAttribute("target", "_blank"); n.setAttribute("rel", "noreferrer noopener"); }
  if (n.tagName === "IMG" && !(n.getAttribute("src") || "").startsWith("data:")) { const a = document.createElement("a"); a.href = n.getAttribute("src") || ""; a.target = "_blank"; a.rel = "noreferrer noopener"; a.textContent = n.getAttribute("alt") || "Picture"; n.replaceWith(a); }
});
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const [drawings, redraw] = useState(0), box = useRef<HTMLDivElement>(null);
  const html = useMemo(() => DOMPurify.sanitize(md.parse(text) as string, { ADD_ATTR: ["target"], FORBID_TAGS: ["style", "form", "input", "textarea", "select", "iframe", "video", "audio", "source"] }), [text, drawings]);
  useEffect(() => { let on = true; const list = [...(box.current?.querySelectorAll("[data-draw] code") || [])]; if (list.length) void Promise.all(list.map((c) => drawDiagram(c.textContent || ""))).then(() => on && redraw((n) => n + 1)); return () => { on = false; }; }, [html]);
  const press = (b: HTMLElement) => {
    const code = b.closest(".code")?.querySelector("code")?.textContent || "";
    if (b.matches("[data-copy]")) void navigator.clipboard.writeText(code).then(() => toast("Copied"));
    if (b.matches("[data-open]")) window.dispatchEvent(new CustomEvent("open-piece", { detail: { lang: b.dataset.open, text: code } }));
  };
  return <div className="md" ref={box} onClick={(e) => press(e.target as HTMLElement)} dangerouslySetInnerHTML={{ __html: html }} />;
});
