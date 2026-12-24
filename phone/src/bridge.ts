// Talks to the Android side, which holds this phone's key and the encrypted connection. The chat was written for a browser, so
// fetch and EventSource are given here in a form that goes through that connection.
interface Native { postMessage(m: string): void; onmessage: ((e: { data: string | ArrayBuffer }) => void) | null }
declare global { interface Window { native?: Native; phone?: boolean } }

export type Hello = { name: string; version: string; screen: boolean; screenProblem: string; /** Not there when LocAI on the computer is too old for a phone to get and delete models. */ models?: boolean };
type Note = { t: string; [k: string]: any };
const listeners = new Set<(m: Note) => void>();
export const onNative = (f: (m: Note) => void) => { listeners.add(f); return () => void listeners.delete(f); };
export const tell = (m: Note) => window.native?.postMessage(JSON.stringify(m));

let next = 1, onPicture: (b: ArrayBuffer) => void = () => {};
export const watchPictures = (f: typeof onPicture) => { onPicture = f; return () => { onPicture = () => {}; }; };
interface Wait { head(status: number, type: string): void; body(d: string): void; end(error?: string): void }
const waits = new Map<number, Wait>();
if (window.native) window.native.onmessage = (e) => {
  if (typeof e.data !== "string") return onPicture(e.data);
  // Older versions of Android's web view can't pass bytes, so pictures come as text there.
  if (e.data[0] === "~") return onPicture(Uint8Array.from(atob(e.data.slice(1)), (c) => c.charCodeAt(0)).buffer);
  const m = JSON.parse(e.data) as Note, w = waits.get(m.id);
  if (m.t === "head") return w?.head(m.status, m.type);
  if (m.t === "body") return w?.body(m.d);
  if (m.t === "end") { waits.delete(m.id); return w?.end(m.error); }
  listeners.forEach((f) => f(m));
};
function http(method: string, path: string, body: string | undefined, w: Wait) {
  const id = next++;
  waits.set(id, w);
  tell({ t: "http", id, m: method, p: path, ...(body === undefined ? {} : { b: body }) });
  return () => { if (waits.delete(id)) tell({ t: "stop", id }); };
}

window.phone = true;
const real = window.fetch.bind(window);
window.fetch = ((input: any, init: RequestInit = {}) => {
  if (typeof input !== "string" || !input.startsWith("/api/")) return real(input, init);
  return new Promise<Response>((ok, no) => {
    let status = 0, type = "", text = "";
    const stop = http(init.method || "GET", input, init.body as string | undefined, {
      head: (s, t) => { status = s; type = t; }, body: (d) => { text += d; },
      end: (error) => (error || !status ? no(new TypeError(error || "No answer")) : ok(new Response(status === 204 ? null : text, { status, headers: { "content-type": type } }))),
    });
    init.signal?.addEventListener("abort", () => { stop(); no(init.signal!.reason); });
  });
}) as typeof fetch;

class Stream {
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 0;
  private stop = () => {};
  private timer = 0;
  constructor(private path: string) { this.open(); }
  private open() {
    let rest = "";
    this.stop = http("GET", this.path, undefined, {
      head: (s) => { this.readyState = s === 200 ? 1 : 2; },
      body: (d) => {
        rest += d;
        for (let i; (i = rest.indexOf("\n\n")) >= 0; ) {
          const data = rest.slice(0, i).split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("\n");
          rest = rest.slice(i + 2);
          if (data && this.readyState !== 3) this.onmessage?.({ data });
        }
      },
      end: () => { if (this.readyState === 3) return; listeners.forEach((f) => f({ t: "dropped" })); this.onerror?.(); if ((this.readyState as number) !== 3) this.timer = window.setTimeout(() => this.open(), 2000); },
    });
  }
  close() { this.readyState = 3; clearTimeout(this.timer); this.stop(); }
}
window.EventSource = Stream as any;

// A web view keeps web pages away from the clipboard and has no place for downloads, so Android does both.
Object.defineProperty(navigator, "clipboard", { value: { writeText: async (s: string) => tell({ t: "copy", s }) } });
document.addEventListener("click", (e) => {
  const a = (e.target as Element).closest?.("a[download]") as HTMLAnchorElement | null;
  if (!a) return;
  e.preventDefault();
  const url = new URL(a.href, location.href), name = a.download || "file";
  if (url.pathname.startsWith("/api/")) return tell({ t: "download", p: url.pathname, name });
  void real(a.href).then((r) => r.blob()).then((b) => new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.readAsDataURL(b); })).then((data) => tell({ t: "save", name, data }));
}, true);
// saveFile() in the shared interface presses a link that isn't on the page, which never reaches the listener above.
const press = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () { const loose = this.download && !this.isConnected; if (loose) document.body.append(this); press.call(this); if (loose) this.remove(); };
