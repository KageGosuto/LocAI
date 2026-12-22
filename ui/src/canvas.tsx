// A panel beside the chat for looking at, changing and saving something longer that a model wrote.
import { Download, MessageSquarePlus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { post, saveFile } from "./api";
import { Markdown } from "./markdown";
import { Icon, Problem, Tabs } from "./ui";

export interface Piece { lang: string; text: string }
const endings: Record<string, string> = { html: "html", svg: "svg", md: "md" };
const titleOf = (p: Piece) => (p.lang === "html" ? p.text.match(/<title[^>]*>([^<]+)</i)?.[1] || p.text.match(/<h1[^>]*>([^<]+)</i)?.[1] : p.lang === "md" ? p.text.match(/^#+\s+(.+)$/m)?.[1] : "")?.replace(/&amp;/g, "&").replace(/[*_`]/g, "").trim().slice(0, 60) || { html: "Page", svg: "Drawing", md: "Document" }[p.lang] || "Page";

export function Canvas({ piece, close, attach }: { piece: Piece; close: () => void; attach: (name: string, text: string) => void }) {
  const [text, setText] = useState(piece.text), [tab, setTab] = useState("look"), [page, setPage] = useState(""), [said, setSaid] = useState<string[]>([]), [failed, setFailed] = useState("");
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => { setText(piece.text); setTab("look"); }, [piece]);
  const title = titleOf({ ...piece, text }), file = `${title.replace(/[^\p{L}\p{N}]+/gu, " ").trim() || "Page"}.${endings[piece.lang] || "txt"}`;
  useEffect(() => {
    if (piece.lang === "md" || tab !== "look") return;
    let on = true;
    setSaid([]);
    void post("pages", { html: piece.lang === "svg" ? `<style>html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#fff}svg{max-width:96vw;max-height:96vh}</style>${text}` : text }).then((r) => { if (on) { setPage(r.id); setFailed(""); } }).catch((e) => on && setFailed(e.message));
    return () => { on = false; };
  }, [text, tab, piece.lang]);
  useEffect(() => {
    const hear = (e: MessageEvent) => { if (e.source === frame.current?.contentWindow && typeof e.data?.locaiPage === "string") setSaid((s) => (s.includes(e.data.locaiPage) || s.length > 5 ? s : [...s, e.data.locaiPage])); };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, []);
  const hosts = [...new Set(said.filter((s) => s.startsWith("BLOCKED ")).map((s) => s.slice(8)))], wrong = said.filter((s) => !s.startsWith("BLOCKED "));
  return <section className="canvas" aria-label={title}>
    <header className="row"><b className="grow clip">{title}</b><Icon label="Attach this version to your next message" onClick={() => attach(`${file}.txt`, text)}><MessageSquarePlus size={17} /></Icon><Icon label="Save to a file" onClick={() => saveFile(file, text)}><Download size={17} /></Icon><Icon label="Close" onClick={close}><X size={17} /></Icon></header>
    <Tabs value={tab} set={setTab} items={[["look", "Preview"], ["edit", piece.lang === "md" ? "Edit" : "Code"]]} />
    {tab === "edit" ? <textarea spellCheck={piece.lang === "md"} className={piece.lang === "md" ? "" : "code"} aria-label={piece.lang === "md" ? "Text" : "Code"} value={text} onChange={(e) => setText(e.target.value)} />
      : piece.lang === "md" ? <div className="paper"><Markdown text={text} /></div>
      : <>{page && <iframe ref={frame} key={page} title={title} src={`/api/pages/${page}`} sandbox="allow-scripts allow-pointer-lock" />}
        <Problem text={failed} />
        {(hosts.length > 0 || wrong.length > 0) && <div className="notes">{hosts.length > 0 && <p>This page needs files from {hosts.join(", ")}. Previews have no internet, so parts of it may be missing. Ask the model for a version without outside files, or save it and open it in your browser.</p>}
          {wrong.length > 0 && <p>The page reported a mistake: {wrong.join(". ")}</p>}</div>}</>}
  </section>;
}
