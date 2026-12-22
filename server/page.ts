// Runs inside a web page, in a world of its own that the page's scripts can't see or change.
// It is sent as text, so everything it needs has to be inside this one function.

export interface Thing {
  ref: number; kind: string; label: string; words: string; host: string; href?: string; lang: string;
  type?: string; field?: string; submits?: boolean; form?: { method: string; host: string; search: boolean; password: boolean; button: string };
  opens?: boolean; editable?: boolean; options?: string[]; disabled?: boolean; x?: number; y?: number; covered?: string;
}
export interface Seen { title: string; url: string; text: string }

export function inPage(op: string, a: any): any {
  const g = globalThis as any;
  const mem: { refs: Map<number, Element>; ids: WeakMap<Element, number>; next: number } = (g.__locai ??= { refs: new Map(), ids: new WeakMap(), next: 1 });
  // Characters that can't be seen are a way to hide text from the person but not from the model.
  const clean = (s: string | null | undefined) => (s || "").replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\u00ad\u{e0000}-\u{e007f}]/gu, "").replace(/\s+/g, " ").trim();
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const tag = (e: Element) => e.tagName.toLowerCase();
  const attr = (e: Element, n: string) => e.getAttribute(n) || "";
  const styleOf = (e: Element) => e.ownerDocument.defaultView!.getComputedStyle(e);

  const shown = (e: Element) => {
    const s = styleOf(e);
    if (s.display === "contents") return true;
    if (!(e as any).checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    if (parseFloat(s.fontSize) < 4 && !/^(img|input|select|textarea|button|iframe)$/.test(tag(e))) return false;
    const r = e.getBoundingClientRect();
    if (r.width <= 1 && r.height <= 1 && s.overflow !== "visible") return false;
    return r.right > -200 && !(r.bottom + e.ownerDocument.defaultView!.scrollY < -50);
  };
  const roles = /^(button|link|checkbox|radio|tab|menuitem|menuitemcheckbox|menuitemradio|option|switch|combobox|textbox|searchbox|slider|spinbutton)$/;
  const textual = (e: Element) => tag(e) === "textarea" || (e as HTMLElement).isContentEditable || (tag(e) === "input" && !/^(button|submit|reset|image|checkbox|radio|file|range|color)$/.test((e as HTMLInputElement).type));
  const usable = (e: Element) => {
    const t = tag(e);
    if (t === "input") return (e as HTMLInputElement).type !== "hidden";
    if (/^(button|select|textarea|summary)$/.test(t) || (t === "a" && e.hasAttribute("href")) || roles.test(attr(e, "role"))) return true;
    if ((e as HTMLElement).isContentEditable) return !(e.parentElement as HTMLElement | null)?.isContentEditable;
    if (/^(html|body|main)$/.test(t)) return false;
    // Many sites use plain boxes as buttons. The hand cursor gives them away.
    return (e.hasAttribute("onclick") || (styleOf(e).cursor === "pointer" && (!e.parentElement || styleOf(e.parentElement).cursor !== "pointer"))) && clean(e.textContent).length <= 90 && !e.querySelector("a[href],button,input,select,textarea");
  };
  const byId = (e: Element, ids: string) => ids.split(/\s+/).map((i) => (e.getRootNode() as Document).getElementById?.(i)?.textContent || "").join(" ");
  const seenText = (e: Element) => clean((e as HTMLElement).innerText ?? e.textContent);
  const names = (e: any) => {
    const button = tag(e) === "input" && /^(button|submit|reset)$/.test(e.type);
    return [button ? e.value || (e.type === "submit" ? "Submit" : "") : "", textual(e) || tag(e) === "select" ? "" : seenText(e), attr(e, "aria-label"), byId(e, attr(e, "aria-labelledby")), ...[...(e.labels || [])].map((l: any) => seenText(l)), attr(e, "placeholder"), attr(e, "title"), attr(e, "alt"), attr(e.querySelector?.("img[alt]") || e, "alt"), clean(e.querySelector?.("svg title")?.textContent), attr(e, "name")].map(clean).filter(Boolean);
  };
  const kindOf = (e: any): string => {
    const t = tag(e), r = attr(e, "role");
    if (t === "select" || r === "combobox" || r === "listbox") return "list";
    if (textual(e) || /^(textbox|searchbox|spinbutton)$/.test(r)) return "text box";
    if (t === "input") return ({ checkbox: "checkbox", radio: "choice", file: "file picker", range: "slider", color: "colour picker" } as any)[e.type] || "button";
    if (/^(checkbox|switch|menuitemcheckbox)$/.test(r)) return "checkbox";
    if (/^(radio|menuitemradio|option)$/.test(r)) return "choice";
    if (r === "tab") return "tab";
    if (r === "slider") return "slider";
    if (t === "a" && r !== "button") return "link";
    return r === "link" ? "link" : "button";
  };
  const hostOf = (u: string, base: string) => { try { return new URL(u, base).host; } catch { return ""; } };
  const number = (e: Element) => {
    let n = mem.ids.get(e);
    if (!n) { n = mem.next++; mem.ids.set(e, n); mem.refs.set(n, e); }
    return n;
  };
  // What the person filled in for a payment or a sign-in is never read back.
  const closed = (e: any) => e.type === "password" || /\bcc-|one-time-code|card.?(num|no\b)|cvv|cvc|iban|\bssn\b/i.test(`${attr(e, "autocomplete")} ${attr(e, "name")} ${attr(e, "id")}`);
  const stateOf = (e: any) => {
    const s: string[] = [], k = kindOf(e);
    if (k === "text box") { const v = cut(clean(e.value ?? seenText(e)), 100); if (v) s.push(closed(e) ? "filled in" : `contains "${v}"`); if (e.type === "password") s.push("password"); }
    if (tag(e) === "select") { s.push(`set to "${clean(e.selectedOptions[0]?.text)}"`); const o = [...e.options].map((x: any) => clean(x.text)); s.push(`options: ${cut(o.join(" / "), 200)}`); }
    if (k === "checkbox" || k === "choice") { const on = e.checked ?? attr(e, "aria-checked") === "true"; if (on || attr(e, "aria-selected") === "true") s.push("chosen"); }
    if (k === "tab" && attr(e, "aria-selected") === "true") s.push("open");
    if (attr(e, "aria-expanded")) s.push(attr(e, "aria-expanded") === "true" ? "expanded" : "collapsed");
    if (e.disabled || attr(e, "aria-disabled") === "true") s.push("disabled");
    return s.length ? ` (${s.join(", ")})` : "";
  };

  if (op === "read") {
    let out = "";
    const line = () => { if (out && !out.endsWith("\n")) out += "\n"; };
    const add = (s: string) => { if (!s) return; if (out && !/\s$/.test(out)) out += " "; out += s; };
    const done = new Set<Element>();
    const kids = (e: Element): Node[] => (e.shadowRoot ? [...e.shadowRoot.childNodes] : tag(e) === "slot" ? ((e as HTMLSlotElement).assignedNodes({ flatten: true }).length ? (e as HTMLSlotElement).assignedNodes({ flatten: true }) : [...e.childNodes]) : [...e.childNodes]);
    const walk = (n: Node, depth: number) => {
      if (depth > 200 || out.length > 400000) return;
      if (n.nodeType === 3) return add(clean(n.nodeValue));
      if (n.nodeType !== 1) return;
      const e = n as Element, t = tag(e);
      if (done.has(e) || /^(script|style|noscript|template|head|canvas|object|embed)$/.test(t) || !shown(e)) return;
      if (t === "svg") return add(clean(e.querySelector("title")?.textContent));
      if (usable(e)) {
        const k = kindOf(e), block = !/inline/.test(styleOf(e).display);
        if (block) line();
        add(`[${number(e)}] ${k} "${cut(names(e)[0] || "no name", 120)}"${stateOf(e)}`);
        // A menu or a card can hold more to use inside it.
        if (/^(li|div|td|tr)$/.test(t) && e.querySelector("a[href],button,input")) kids(e).forEach((c) => walk(c, depth + 1));
        if (block) line();
        return;
      }
      if (t === "img") { const alt = clean(attr(e, "alt")); if (alt) add(`(picture: ${cut(alt, 120)})`); return; }
      if (t === "video" || t === "audio") return add(`(${t} player)`);
      if (t === "iframe") {
        const d = (() => { try { return (e as HTMLIFrameElement).contentDocument; } catch { return null; } })();
        const r = e.getBoundingClientRect();
        if (d?.body) { line(); walk(d.body, depth + 1); line(); }
        else if (r.width > 60 && r.height > 40) { line(); add(`(a part from ${hostOf((e as HTMLIFrameElement).src, location.href) || "another site"} that only the user can use)`); line(); }
        return;
      }
      if (t === "br") return line();
      const d = styleOf(e).display, block = !/^(inline|contents)/.test(d) && d !== "table-cell";
      if (block) line();
      if (/^h[1-6]$/.test(t)) add("##");
      if (t === "li") add("-");
      if (d === "table-cell" && e.previousElementSibling) add("|");
      kids(e).forEach((c) => walk(c, depth + 1));
      if (block) line();
    };
    // What covers the page comes first, then the main part, then menus and the rest.
    const top = [...document.querySelectorAll("dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]")].filter((e) => shown(e) && seenText(e)).filter((e, _i, all) => !all.some((o) => o !== e && o.contains(e)));
    for (const e of top) { line(); out += "On top of the page:\n"; walk(e, 0); line(); done.add(e); }
    const mains = [...document.querySelectorAll("main,[role=main]")].filter(shown);
    if (mains.length === 1 && seenText(mains[0]).length > 200 && !top.some((e) => e.contains(mains[0]))) { if (top.length) { line(); out += "The page:\n"; } walk(mains[0], 0); done.add(mains[0]); line(); out += "Menus and the rest of the page:\n"; }
    else if (top.length) { line(); out += "The page:\n"; }
    if (document.body) walk(document.body, 0);
    return { title: clean(document.title), url: location.href, text: out.replace(/\n{2,}/g, "\n").trim() } satisfies Seen;
  }

  if (op === "quiet") {
    // Resolves once the page has been still for a moment, or after the limit.
    return new Promise((ok) => {
      let t = setTimeout(end, a.still), over = setTimeout(end, a.limit);
      const o = new MutationObserver(() => { clearTimeout(t); t = setTimeout(end, a.still); });
      function end() { clearTimeout(t); clearTimeout(over); o.disconnect(); ok(true); }
      o.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    });
  }
  if (op === "scroll") {
    const main = document.scrollingElement!;
    let box: Element = main;
    if (main.scrollHeight <= innerHeight + 5) for (const e of document.querySelectorAll("*")) if (e.scrollHeight > e.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.clientHeight * e.clientWidth > (box === main ? 0 : box.clientHeight * box.clientWidth)) box = e;
    const before = box.scrollTop;
    box.scrollBy({ top: a.by * (box === main ? innerHeight : box.clientHeight) * 0.85, behavior: "instant" });
    return Math.abs(box.scrollTop - before) > 2;
  }

  const e = mem.refs.get(a.ref) as any;
  if (!e?.isConnected) return null;
  if (op === "describe") {
    const control = tag(e) === "label" ? e.control || e : e;
    const all = names(e), form = control.form as HTMLFormElement | null | undefined, doc = e.ownerDocument as Document;
    const submits = !!form && ((tag(control) === "button" && control.type === "submit") || (tag(control) === "input" && /^(submit|image)$/.test(control.type)));
    const looksSearch = (x: any) => !!x && (x.type === "search" || attr(x, "role") === "searchbox" || /^(q|query|search|s|keywords?)$/i.test(attr(x, "name")) || /search|suche|recherche|buscar|cerca|zoek/i.test(`${attr(x, "placeholder")} ${attr(x, "aria-label")}`));
    const out: Thing = {
      ref: a.ref, kind: kindOf(control), label: cut(all[0] || "no name", 80), words: cut(all.join(" | "), 400), host: hostOf(doc.location.href, location.href) || location.host,
      href: e.closest("a[href]")?.href, lang: (doc.documentElement.lang || "").toLowerCase(), type: control.type, submits,
      field: [control.type, attr(control, "autocomplete"), attr(control, "name"), attr(control, "id"), ...all].join(" ").toLowerCase(),
      opens: tag(e) === "summary" || !!attr(e, "aria-expanded") || !!attr(e, "aria-haspopup") || attr(e, "role") === "tab", editable: textual(e), disabled: !!control.disabled || attr(e, "aria-disabled") === "true",
      options: tag(e) === "select" ? [...e.options].map((o: any) => clean(o.text)) : undefined,
    };
    if (form) {
      const fields = [...form.elements] as any[], press = fields.find((x) => (tag(x) === "button" && x.type === "submit") || (tag(x) === "input" && x.type === "submit"));
      out.form = { method: (form.getAttribute("method") || "get").toLowerCase(), host: hostOf(form.getAttribute("action") || "", doc.location.href), search: attr(form, "role") === "search" || fields.some(looksSearch), password: fields.some((x) => x.type === "password"), button: press ? cut(names(press).join(" | "), 120) : "" };
    } else if (looksSearch(e)) out.form = { method: "get", host: out.host, search: true, password: false, button: "" };
    if (a.point) {
      e.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      const r = [...e.getClientRects()].find((x: DOMRect) => x.width > 1 && x.height > 1) || e.getBoundingClientRect();
      let x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = (e.getRootNode() as Document).elementFromPoint?.(x, y) as Element | null;
      const mine = hit && (e.contains(hit) || hit.contains(e) || [...(e.labels || [])].some((l: Element) => l.contains(hit)) || (hit.shadowRoot && hit.shadowRoot.contains(e)));
      if (!mine) out.covered = hit ? cut(names(hit)[0] || tag(hit), 60) : "something else";
      for (let w = doc.defaultView; w && w !== window && w.frameElement; w = w.parent as any) { const f = w.frameElement.getBoundingClientRect(); x += f.left + (w.frameElement as HTMLElement).clientLeft; y += f.top + (w.frameElement as HTMLElement).clientTop; }
      out.x = x; out.y = y;
    }
    return out;
  }
  const tell = () => { for (const t of ["input", "change"]) e.dispatchEvent(new Event(t, { bubbles: true })); };
  if (op === "choose") {
    const want = clean(a.text).toLowerCase(), list = [...e.options] as any[];
    const o = list.find((x) => clean(x.text).toLowerCase() === want || x.value.toLowerCase() === want) || list.find((x) => clean(x.text).toLowerCase().includes(want));
    if (!o || o.disabled) return false;
    e.value = o.value; tell();
    return clean(o.text);
  }
  if (op === "focus") {
    e.scrollIntoView({ block: "center", behavior: "instant" });
    e.focus();
    // These take a value rather than keystrokes.
    if (/^(date|time|datetime-local|month|week|range|color|number)$/.test(e.type)) { e.value = a.text; tell(); return "set"; }
    if (e.select) e.select(); else { const s = e.ownerDocument.defaultView.getSelection(), r = e.ownerDocument.createRange(); r.selectNodeContents(e); s.removeAllRanges(); s.addRange(r); }
    return "ready";
  }
}
export const pageCode = (op: string, a: any = {}) => `(${inPage.toString()})(${JSON.stringify(op)}, ${JSON.stringify(a)})`;
