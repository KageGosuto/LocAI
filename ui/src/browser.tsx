import { ArrowLeft, ArrowRight, Bookmark, ChevronDown, ChevronUp, Globe, Hand, History, MousePointerClick, Plus, RotateCw, Search, Square, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { call, del, onEvent, post, useData } from "./api";
import { Button, Empty, Icon, Page, Problem, covered, useAction, useApp } from "./ui";

const tab$ = (id: string, b: any) => post(`browser/tabs/${id}`, b);
const nice = (u: string) => { try { const x = new URL(u); return x.host.replace(/^www\./, ""); } catch { return u; } };
let last = "";

/** The space a web page is drawn over. The page itself is a separate view that follows this box. */
function Stage({ id }: { id: string }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const place = () => { const r = box.current?.getBoundingClientRect(); if (!r || covered() || r.width < 2) window.desktop?.placeBrowser(null); else window.desktop?.placeBrowser(id, { x: r.x, y: r.y, width: r.width, height: r.height }); };
    let live = true;
    void tab$(id, { do: "show" }).then(() => live && place(), () => {});
    const o = new ResizeObserver(place);
    o.observe(box.current!); o.observe(document.body);
    addEventListener("covered", place); addEventListener("resize", place);
    return () => { live = false; o.disconnect(); removeEventListener("covered", place); removeEventListener("resize", place); window.desktop?.placeBrowser(null); };
  }, [id]);
  return <div className="stage" ref={box} />;
}

/** Saved and recent pages, which narrow down while an address is typed. */
function Places({ q, open }: { q: string; open: (url: string) => void }) {
  const { data } = useData<any>(`browser/places?q=${encodeURIComponent(q)}`, ["browser"]);
  const saved = data?.saved || [], history = (data?.history || []).filter((h: any) => !saved.some((s: any) => s.url === h.url));
  const list = (items: any[]) => <ul className="rows">{items.map((p) => <li key={p.url}><button type="button" className="place" onMouseDown={(e) => e.preventDefault()} onClick={() => open(p.url)}><b>{p.title}</b><small className="clip">{p.url}</small></button></li>)}</ul>;
  return <div className="places">
    {saved.length > 0 && <section><h2><Bookmark size={15} />Saved pages</h2>{list(saved)}</section>}
    {history.length > 0 && <section><h2><History size={15} />Recent pages</h2>{list(history)}</section>}
    {data && !saved.length && !history.length && (q ? <Empty title="No saved or recent page matches"><p>Press Enter to go there or search the web.</p></Empty> : <Empty title="Where to?"><p>Type an address or a search above. Pages you save and visit are listed here.</p></Empty>)}
  </div>;
}

/** Says who has the tab, and lets the person take it, give it back or answer a question. */
function Control({ t, on, chat }: { t: any; on: boolean; chat?: string }) {
  const { status, go } = useApp();
  const [busy, act] = useAction();
  const answer = (ok: boolean, rest?: string) => act(() => post(`runs/${t.ask.run}/approve`, { call: t.ask.call, ok, rest }));
  const other = t.chat && t.chat !== chat && t.chatTitle;
  const where = other ? <button className="link" onClick={() => go("chat", t.chat)}>{t.chatTitle}</button> : null;
  if (t.ask && chat === undefined) return <div className="control asks" role="alert"><div className="grow"><b>{t.ask.label}?</b><small>{t.ask.text}</small></div><Button busy={busy} onClick={() => answer(false)}>Decline</Button>{!t.ask.once && <Button busy={busy} onClick={() => answer(true, t.ask.rest)}>Allow for this answer</Button>}<Button kind="main" busy={busy} onClick={() => answer(true)}>Allow once</Button></div>;
  if (t.by === "model") return <div className="control model" role="status"><MousePointerClick size={16} /><div className="grow"><b>{t.doing || (t.run ? "A model has this tab" : "Models may use this tab")}</b><small>{where && <>In {where}. </>}Click the page or take over to use it yourself.</small></div>{t.run && <Button busy={busy} onClick={() => act(() => call("POST", `runs/${t.run}/stop`, {}))}><Square size={13} />Stop</Button>}<Button kind="main" busy={busy} onClick={() => act(() => tab$(t.id, { do: "take" }))}><Hand size={15} />Take over</Button></div>;
  if (t.request) return <div className="control asks" role="alert"><div className="grow"><b>The model asks you to do this step</b><small>{t.request}</small></div><Button kind="main" busy={busy} onClick={() => act(() => tab$(t.id, { do: "give" }))}>Done, hand back</Button></div>;
  if (t.run) return <div className="control you" role="status"><Hand size={16} /><div className="grow"><b>You have this tab</b><small>{t.waiting ? "The model is waiting for you." : "The model waits when it needs this tab."} {where && <>In {where}.</>}</small></div><Button kind="main" busy={busy} onClick={() => act(() => tab$(t.id, { do: "give" }))}>Hand back</Button></div>;
  if (!on || !t.url || !status) return null;
  return <div className="control quiet"><small className="grow">Only you can use this tab.</small><Button kind="quiet" busy={busy} onClick={() => act(() => tab$(t.id, { do: "give", chat }))}>{chat ? "Let this chat use it" : "Let models use it"}</Button></div>;
}

/** The browser itself. With a chat it sits beside that chat and follows the tab the chat works in. */
export function Browser({ chat, close }: { chat?: string; close?: () => void }) {
  const { data, reload } = useData<any>("browser", ["browser", "settings"]);
  const [now, setNow] = useState(last);
  const [text, setText] = useState<string | null>(null);
  const [find, setFind] = useState<string | null>(null);
  const [, act] = useAction();
  const field = useRef<HTMLInputElement>(null), seek = useRef<HTMLInputElement>(null);
  const tabs: any[] = data?.tabs || [];
  const t = tabs.find((x) => x.id === now) || (chat && tabs.find((x) => x.chat === chat)) || tabs.at(-1);
  const pick = useCallback((id: string) => { last = id; setNow(id); setText(null); setFind(null); }, []);
  useEffect(() => { if (t && t.id !== last) last = t.id; }, [t?.id]);
  useEffect(() => { const mine = chat && tabs.find((x) => x.chat === chat && x.run); if (mine && t?.chat !== chat) pick(mine.id); }, [chat, !!data]);
  useEffect(() => onEvent((topic, d) => { if (topic === "browser-show" && !d.behind && (chat === undefined ? !d.chat : !d.chat || d.chat === chat)) { void reload(); pick(d.id); } }), [chat, pick, reload]);

  const add = (go = "") => act(async () => { const { id } = await post("browser/tabs", { text: go }); await reload(); pick(id); if (!go) setTimeout(() => field.current?.focus(), 30); });
  const shut = (id: string) => act(async () => { const i = tabs.findIndex((x) => x.id === id), next = tabs[i + 1] || tabs[i - 1]; await del(`browser/tabs/${id}`); if (t?.id === id && next) pick(next.id); });
  const open = (where: string) => { if (!where.trim()) return; setText(null); if (!t) return void add(where); void act(() => tab$(t.id, { do: "go", text: where })); field.current?.blur(); setTimeout(() => window.desktop?.focusBrowser(), 150); };
  const move = (to: string) => t && void act(() => tab$(t.id, { do: to }));
  const zoom = (by: number) => t && void act(() => tab$(t.id, { do: "zoom", by }));
  const search = (next?: string, q = find || "") => t && void act(() => tab$(t.id, { do: "find", text: q, next }));
  const endFind = () => { if (find !== null) { search(undefined, ""); setFind(null); } };
  const keys = useRef<(k: string) => void>(() => {});
  keys.current = (k) => {
    const i = tabs.findIndex((x) => x.id === t?.id);
    if (k === "new") void add(); else if (k === "close") t && void shut(t.id); else if (k === "address") { field.current?.focus(); field.current?.select(); }
    else if (k === "find") { if (t?.url) { setFind((f) => f ?? ""); setTimeout(() => seek.current?.focus(), 30); } } else if (k === "in") zoom(0.1); else if (k === "out") zoom(-0.1); else if (k === "reset") zoom(0);
    else if (k === "next" || k === "previous") { if (tabs.length) pick(tabs[(i + (k === "next" ? 1 : -1) + tabs.length) % tabs.length].id); } else move(k);
  };
  useEffect(() => window.desktop?.onBrowserKey((k) => keys.current(k)), []);
  if (!data) return <div className="browser" />;

  const typing = text !== null && text !== t?.url;
  return <section className="browser" aria-label="Browser">
    <div className="strip"><ul role="tablist" aria-label="Tabs">{tabs.map((x) => <li key={x.id} className={x.id === t?.id ? "on" : ""}><button type="button" role="tab" aria-selected={x.id === t?.id} onClick={() => pick(x.id)} onAuxClick={(e) => { if (e.button === 1) void shut(x.id); }} title={x.title || x.url}>{x.loading ? <span className="spin" /> : x.icon ? <img src={x.icon} alt="" width={15} height={15} /> : <Globe size={15} />}<span>{x.title || (x.url ? nice(x.url) : "New tab")}</span>{x.by === "model" && <i className="lamp" title="A model may use this tab" />}</button><Icon label={`Close ${x.title || "tab"}`} onClick={() => void shut(x.id)}><X size={13} /></Icon></li>)}</ul><Icon label="New tab" onClick={() => void add()}><Plus size={16} /></Icon><span className="grow" />{close && <Icon label="Hide the browser" onClick={close}><X size={17} /></Icon>}</div>
    <div className="bar2 row"><Icon label="Back" disabled={!t?.back} onClick={() => move("back")}><ArrowLeft size={17} /></Icon><Icon label="Forward" disabled={!t?.forward} onClick={() => move("forward")}><ArrowRight size={17} /></Icon>{t?.loading ? <Icon label="Stop loading" onClick={() => move("stop")}><X size={17} /></Icon> : <Icon label="Reload" disabled={!t?.url} onClick={() => move("reload")}><RotateCw size={16} /></Icon>}
      <form className="grow" onSubmit={(e) => { e.preventDefault(); open(text ?? t?.url ?? ""); }}><input ref={field} aria-label="Address or search" placeholder="Type an address or a search" spellCheck={false} value={text ?? t?.url ?? ""} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { setText(null); e.currentTarget.blur(); } }} onBlur={() => setText((x) => (x === t?.url || !x ? null : x))} /></form>
      <Icon label="Find on this page" disabled={!t?.url} onClick={() => keys.current("find")}><Search size={16} /></Icon><Icon label={t?.saved ? "Remove from saved pages" : "Save this page"} aria-pressed={!!t?.saved} disabled={!t?.url} onClick={() => t && void act(() => call("PUT", "browser/saved", { url: t.url, title: t.title, on: !t.saved }))}><Bookmark size={16} fill={t?.saved ? "currentColor" : "none"} /></Icon>
      {t && t.zoom !== 1 && <button className="link" title="Back to normal size" onClick={() => zoom(0)}>{Math.round(t.zoom * 100)}%</button>}</div>
    {find !== null && <form className="bar2 row" onSubmit={(e) => { e.preventDefault(); search("on"); }}><input ref={seek} className="grow" aria-label="Find on this page" placeholder="Find on this page" value={find} onChange={(e) => { setFind(e.target.value); search(undefined, e.target.value); }} onKeyDown={(e) => { if (e.key === "Escape") endFind(); }} /><small role="status">{find ? t?.found : ""}</small><Icon label="Previous match" onClick={() => search("back")}><ChevronUp size={16} /></Icon><Icon label="Next match" onClick={() => search("on")}><ChevronDown size={16} /></Icon><Icon label="Close find" onClick={endFind}><X size={16} /></Icon></form>}
    {t && <Control t={t} on={data.on} chat={chat} />}
    {t?.note && <p className="control quiet" role="status">{t.note}</p>}
    {typing || !t?.url ? <Places q={typing ? text! : ""} open={open} /> : t.error ? <div className="places"><Problem text={t.error} /><p className="row"><Button onClick={() => move("reload")}>Try again</Button></p></div> : <Stage key={t.id} id={t.id} />}
  </section>;
}

export function BrowserPage() {
  return window.desktop ? <main className="browser-page"><Browser /></main> : <Page title="Browser" about="A web browser that you and your models share."><Empty title="Open the LocAI app to browse"><p>The browser is part of the desktop window, so it isn't available when LocAI runs without one.</p></Empty></Page>;
}
