// Asks Hugging Face whether every page and file on the Create page's list is still there, open to everyone, and the size
// the list says. It prints the license each page names next to LocAI's, so a person can compare them.
import { licenses, makers, others } from "../dist-test/testing.mjs";

const seen = new Map(), bad = [], notes = [];
const read = async (p) => {
  for (let i = 0; ; i++) {
    const r = await fetch(`https://huggingface.co/api/models/${p}`);
    if ((r.status === 429 || r.status >= 500) && i < 6) { await new Promise((ok) => setTimeout(ok, 15000 * (i + 1))); continue; }
    return { status: r.status, json: r.ok ? await r.json() : null };
  }
};
const ask = (p) => { if (!seen.has(p)) seen.set(p, read(p)); return seen.get(p); };
const all = [...makers, ...others];
for (const m of all) {
  if (m.page) {
    const repo = m.page.replace("https://huggingface.co/", ""), { status, json } = await ask(repo);
    if (!json) bad.push(`${m.id}: the page ${repo} answers ${status}`);
    else notes.push(`${m.id} | ${licenses[m.license].name} | ${(json.tags || []).filter((t) => t.startsWith("license:")).map((t) => t.slice(8)).join()} ${json.cardData?.license_name || ""}`);
  }
  for (const f of m.files || []) {
    const { status, json } = await ask(f.repo);
    if (!json) { bad.push(`${m.id}: ${f.repo} answers ${status}`); continue; }
    if (json.gated) bad.push(`${m.id}: ${f.repo} asks for an account`);
    const hit = (await ask(`${f.repo}/tree/main?recursive=true`)).json?.find((x) => x.path === f.path);
    if (!hit) bad.push(`${m.id}: ${f.repo}/${f.path} is gone`); else if (hit.size !== f.size) bad.push(`${m.id}: ${f.path} has ${hit.size} bytes, not ${f.size}`);
  }
}
console.log(notes.join("\n")); console.log(`\nLooked at ${all.length} models. ${bad.length} problems.\n${bad.join("\n")}`);
process.exit(bad.length ? 1 : 0);
