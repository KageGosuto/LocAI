// Shows a page that a model wrote, shut off from the internet, from LocAI and from the computer.
import type { ServerResponse } from "node:http";
import { AppError, newId } from "./core.ts";

const pages = new Map<string, string>();
export function keepPage(html: unknown) {
  if (typeof html !== "string") throw new AppError("Give the page as text.");
  if (html.length > 8e6) throw new AppError("That page is too large to show.");
  const id = newId();
  pages.set(id, html);
  // An older preview can still be on screen, so a few are kept.
  while (pages.size > 12) pages.delete(pages.keys().next().value!);
  return { id };
}
// The sandbox gives the page no storage, and pages that expect it would stop. This stands in for it and reports mistakes to the panel.
const helper = `<script>(()=>{const say=(t)=>parent.postMessage({locaiPage:String(t).slice(0,500)},"*");
addEventListener("error",(e)=>{if(e.message)say(e.message+(e.lineno?" (line "+Math.max(1,e.lineno-LINES)+")":""))});addEventListener("unhandledrejection",(e)=>say(e.reason&&e.reason.message||e.reason));
document.addEventListener("securitypolicyviolation",(e)=>say(/^https?:/.test(e.blockedURI)?"BLOCKED "+new URL(e.blockedURI).host:"Blocked: "+e.blockedURI));
for(const n of["localStorage","sessionStorage"]){const m=new Map();const s={getItem:(k)=>m.has(String(k))?m.get(String(k)):null,setItem:(k,v)=>{m.set(String(k),String(v))},removeItem:(k)=>{m.delete(String(k))},clear:()=>m.clear(),key:(i)=>[...m.keys()][i]??null,get length(){return m.size}};try{Object.defineProperty(window,n,{value:s,configurable:true})}catch{}}
for(const n of["RTCPeerConnection","webkitRTCPeerConnection","WebTransport"])try{Object.defineProperty(window,n,{value:undefined})}catch{}})()</script>`;
export const pageRules = "sandbox allow-scripts allow-pointer-lock; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob: data:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; worker-src blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";
export function sendPage(res: ServerResponse, id: string) {
  const html = pages.get(id);
  if (html === undefined) throw new AppError("This preview is no longer kept. Close it and open it again.", 404);
  const start = `<!doctype html>${helper.replace("LINES", String(helper.split("\n").length - 1))}`;
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": pageRules, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cache-control": "no-store", "permissions-policy": "camera=(), microphone=(), geolocation=(), display-capture=(), clipboard-read=()" });
  // Any doctype the page has comes after the script, where it would be ignored, so one goes first.
  res.end(start + html.replace(/^\s*<!doctype[^>]*>/i, ""));
}
