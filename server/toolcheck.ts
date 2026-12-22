// Finds out how well a model uses tools by giving it five small jobs. The tools here are pretend, so nothing on the computer is touched.
import { announce, kvGet, kvSet } from "./core.ts";
import { stream } from "./llm.ts";
import { parseArgs } from "./toolcalls.ts";

export interface ToolScore { passed: number; of: number; at: number; failed: string[] }
const p = (o: Record<string, string>) => ({ type: "object", properties: Object.fromEntries(Object.entries(o).map(([k, description]) => [k, { type: "string", description }])), required: Object.keys(o) });
const tools = [
  ["read_file", "Read a text file.", p({ path: "File path" })],
  ["write_file", "Create a text file, or replace one completely.", p({ path: "File path", content: "The whole text of the file" })],
  ["edit_file", "Replace a piece of text in a file.", p({ path: "File path", find: "Exact text that is there now", replace: "Text to put in its place" })],
  ["find_files", "Search all files by the text inside them.", p({ text: "Text to look for" })],
  ["web_search", "Search the web.", p({ query: "What to search for" })],
].map(([name, description, parameters]) => ({ type: "function", function: { name, description, parameters } }));

interface Step { call?: string; args?: (a: any) => boolean; result?: string; answer?: RegExp }
const has = (v: unknown, r: RegExp) => r.test(String(v ?? ""));
const jobs: { name: string; ask: string; steps: Step[] }[] = [
  { name: "Reading a file and answering from it", ask: "Read shopping.txt and tell me what is on it.", steps: [{ call: "read_file", args: (a) => has(a.path, /shopping\.txt$/), result: "oat milk\npapaya" }, { answer: /papaya/i }] },
  { name: "Writing a file", ask: "Create a file called hello.txt that contains the words good morning.", steps: [{ call: "write_file", args: (a) => has(a.path, /hello\.txt$/) && has(a.content, /good morning/i), result: "Saved hello.txt." }, { answer: /\S/ }] },
  { name: "Filling in several details", ask: "In notes.txt, change Monday to Friday.", steps: [{ call: "edit_file", args: (a) => has(a.path, /notes\.txt$/) && has(a.find, /Monday/) && has(a.replace, /Friday/), result: "Changed 1 place in notes.txt." }, { answer: /\S/ }] },
  { name: "Choosing the right tool", ask: "One of my files mentions a boiler code. Find it and tell me the code.", steps: [{ call: "find_files", args: (a) => has(a.text, /boiler/i), result: "Letters/ann.txt, line 1: The boiler code is 7341." }, { answer: /7341/ }] },
  { name: "Answering without a tool when none is needed", ask: "What is the capital of France? Answer in one word.", steps: [{ answer: /Paris/i }] },
];

async function passes(ref: string, job: (typeof jobs)[number], signal: AbortSignal) {
  const messages: any[] = [{ role: "system", content: "Use the tools to do what is asked instead of describing the steps." }, { role: "user", content: job.ask }];
  for (const s of job.steps) {
    const r = await stream({ model: ref, messages, tools, sampling: { temperature: 0, max_tokens: 2000 }, signal }, () => {});
    if (s.answer) return !r.calls.length && s.answer.test(r.text);
    const c = r.calls[0];
    try { if (c?.name !== s.call || !s.args!(parseArgs(c.args))) return false; } catch { return false; }
    messages.push({ role: "assistant", content: r.text, tool_calls: [{ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(parseArgs(c.args)) } }] }, { role: "tool", tool_call_id: c.id, content: s.result });
  }
  return true;
}

export const toolScores = () => kvGet<Record<string, ToolScore>>("toolScores", {});
const now = new Map<string, Promise<ToolScore>>();
export function checkTools(id: string) {
  const going = now.get(id);
  if (going) return going;
  const run = (async () => {
    const failed: string[] = [];
    for (const j of jobs) if (!(await passes(`local:${id}`, j, AbortSignal.timeout(300000)))) failed.push(j.name);
    const score = { passed: jobs.length - failed.length, of: jobs.length, at: Date.now(), failed };
    kvSet("toolScores", { ...toolScores(), [id]: score });
    announce("models");
    return score;
  })().finally(() => now.delete(id));
  now.set(id, run);
  return run;
}
