import "katex/dist/katex.min.css";
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import { Marked } from "marked";
import katex from "marked-katex-extension";
import { memo, useMemo } from "react";
import { toast } from "./ui";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const md = new Marked({ gfm: true, breaks: true, renderer: {
  code({ text, lang }) {
    const l = (lang || "").split(/\s/)[0];
    const html = l && hljs.getLanguage(l) ? hljs.highlight(text, { language: l }).value : esc(text);
    return `<div class="code"><div><span>${esc(l || "text")}</span><button type="button" data-copy>Copy</button></div><pre><code>${html}</code></pre></div>`;
  },
} });
md.use(katex({ throwOnError: false, nonStandard: true }));
// Remote pictures could leak what a model read, so they're turned into links.
DOMPurify.addHook("afterSanitizeAttributes", (n) => {
  if (n.tagName === "A") { n.setAttribute("target", "_blank"); n.setAttribute("rel", "noreferrer noopener"); }
  if (n.tagName === "IMG" && !(n.getAttribute("src") || "").startsWith("data:")) { const a = document.createElement("a"); a.href = n.getAttribute("src") || ""; a.target = "_blank"; a.rel = "noreferrer noopener"; a.textContent = n.getAttribute("alt") || "Picture"; n.replaceWith(a); }
});
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const html = useMemo(() => DOMPurify.sanitize(md.parse(text) as string, { ADD_ATTR: ["target"], FORBID_TAGS: ["style", "form", "input", "textarea", "select", "iframe", "video", "audio", "source"] }), [text]);
  return <div className="md" onClick={(e) => { const b = e.target as HTMLElement; if (b.matches("[data-copy]")) void navigator.clipboard.writeText(b.closest(".code")!.querySelector("code")!.textContent || "").then(() => toast("Copied")); }} dangerouslySetInnerHTML={{ __html: html }} />;
});
