// Web search with a choice of services. Each key stays on this computer and goes only to the service it belongs to.
import { AppError, secretGet, secretSet, settings } from "./core.ts";

export interface Hit { title: string; url: string; text: string }
export const searchers: Record<string, { name: string; about: string; key?: string }> = {
  duckduckgo: { name: "DuckDuckGo", about: "Free, with no account. It limits how often you can search." },
  searxng: { name: "Your own SearXNG server", about: "Free. You run the server yourself." },
  brave: { name: "Brave Search", about: "Brave's own index. Needs a key, and Brave may charge after its free credit.", key: "https://api-dashboard.search.brave.com" },
  tavily: { name: "Tavily", about: "Made for AI models, with longer extracts. Needs a key.", key: "https://app.tavily.com" },
  exa: { name: "Exa", about: "Searches by meaning. Needs a key.", key: "https://dashboard.exa.ai" },
};
const hosts: Record<string, string> = { duckduckgo: "https://html.duckduckgo.com/html/", brave: "https://api.search.brave.com/res/v1/web/search", tavily: "https://api.tavily.com/search", exa: "https://api.exa.ai/search", wikipedia: "https://en.wikipedia.org/w/api.php" };
/** Tests point these at a server of their own. */
const at = (id: string) => (process.env.LOCAI_SEARCH ? `${process.env.LOCAI_SEARCH}/${id}` : hosts[id]);
export const searchChoices = () => Object.entries(searchers).map(([id, s]) => ({ id, ...s, saved: !!s.key && !!secretGet(`search:${id}`) }));
export function saveSearchKey(id: string, key: unknown) {
  if (!searchers[id]?.key) throw new AppError("That search service doesn't use a key.");
  secretSet(`search:${id}`, String(key ?? "").trim());
}

const strip = (s = "") => decode(s.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”" };
export const decode = (s: string) => s.replace(/&(#x?[\da-f]+|\w+);/gi, (m, e: string) => {
  if (e[0] !== "#") return entities[e.toLowerCase()] ?? m;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
});
export function parseDuck(html: string): Hit[] {
  return html.split(/class="result__title"/).slice(1).map((b) => {
    const href = decode(b.match(/href="([^"]+)"/)?.[1] || "");
    const target = new URL(href, "https://duckduckgo.com").searchParams.get("uddg") || href;
    return { title: strip(b.match(/class="result__a"[^>]*>([\s\S]*?)<\/a>/)?.[1]), url: target, text: strip(b.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/)?.[1]) };
  }).filter((h) => /^https?:/.test(h.url) && !/duckduckgo\.com\/y\.js/.test(h.url));
}

export async function searchWeb(query: string, signal: AbortSignal): Promise<{ hits: Hit[]; from: string }> {
  // Before there was a choice, an address meant a SearXNG server.
  const s = settings(), own = s.searchUrl.trim(), id = searchers[s.searchWith] ? s.searchWith : own ? "searxng" : "duckduckgo", name = searchers[id].name;
  const ask = async (url: string | URL, more: RequestInit = {}, who = name) => {
    const r = await fetch(url, { ...more, signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) }).catch((e) => { throw signal.aborted ? e : new AppError(`${who} can't be reached.`); });
    if (r.status === 401 || r.status === 403) throw new AppError(`${who} refused the request. Check the key on the Access page.`);
    if (r.status === 429 || r.status === 432) throw new AppError(`${who} says the limit is used up. Wait a while, or choose another search service on the Access page.`);
    if (!r.ok) throw new AppError(`${who} answered with error ${r.status}.`);
    return r;
  };
  const key = () => { const k = secretGet(`search:${id}`); if (!k) throw new AppError(`${name} needs a key. Add it on the Access page.`); return k; };
  const hit = (title: unknown, url: unknown, text: unknown): Hit => ({ title: strip(String(title || url || "")), url: String(url || ""), text: strip(String(text || "")).slice(0, 700) });
  const send = (body: any, headers: Record<string, string>) => ({ method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
  let hits: Hit[];
  if (id === "searxng") {
    if (!own) throw new AppError("Add the address of your SearXNG server on the Access page.");
    const u = new URL("search", own.endsWith("/") ? own : `${own}/`);
    u.searchParams.set("q", query); u.searchParams.set("format", "json");
    hits = ((await (await ask(u)).json()) as any).results.map((r: any) => hit(r.title, r.url, r.content));
  } else if (id === "brave") {
    const u = new URL(at(id)); u.searchParams.set("q", query.slice(0, 400)); u.searchParams.set("count", "10");
    hits = (((await (await ask(u, { headers: { accept: "application/json", "x-subscription-token": key() } })).json()) as any).web?.results || []).map((r: any) => hit(r.title, r.url, [r.description, ...(r.extra_snippets || [])].join(" ")));
  } else if (id === "tavily") {
    hits = ((await (await ask(at(id), send({ query: query.slice(0, 400), max_results: 8 }, { authorization: `Bearer ${key()}` }))).json()) as any).results.map((r: any) => hit(r.title, r.url, r.content));
  } else if (id === "exa") {
    hits = ((await (await ask(at(id), send({ query, numResults: 8, contents: { text: { maxCharacters: 600 } } }, { "x-api-key": key() }))).json()) as any).results.map((r: any) => hit(r.title, r.url, r.text || r.highlights?.join(" ")));
  } else {
    hits = await ask(at(id), { method: "POST", body: new URLSearchParams({ q: query }), headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) LocAI" } }).then(async (r) => parseDuck(await r.text())).catch((e) => { if (signal.aborted) throw e; return []; });
    if (!hits.length) {
      // DuckDuckGo turns away people who search a lot. An encyclopedia is better than nothing, and the model is told which it was.
      const u = new URL(at("wikipedia")); for (const [k, v] of Object.entries({ action: "query", list: "search", srsearch: query, srlimit: "6", format: "json" })) u.searchParams.set(k, v);
      const r = (await (await ask(u, { headers: { "user-agent": "LocAI (https://github.com/KageGosuto/LocAI)" } }, "DuckDuckGo gave nothing and Wikipedia")).json()) as any;
      hits = (r.query?.search || []).map((x: any) => hit(x.title, `https://en.wikipedia.org/wiki/${encodeURIComponent(x.title.replace(/ /g, "_"))}`, x.snippet));
      if (!hits.length) throw new AppError("The search returned nothing. DuckDuckGo may be limiting requests, so try again shortly or choose another search service on the Access page.");
      return { hits, from: "Wikipedia only, because DuckDuckGo returned nothing. It may be limiting requests" };
    }
  }
  hits = hits.filter((h) => /^https?:\/\//.test(h.url)).slice(0, 8);
  if (!hits.length) throw new AppError("The search returned nothing. Try other words.");
  return { hits, from: name };
}
