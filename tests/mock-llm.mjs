// A stand-in for a chat model. What it does depends on the last message, so tests are repeatable.
import http from "node:http";
export function mockLlm(port = 0) {
  const seen = [];
  const s = http.createServer(async (q, r) => {
    if (q.url.endsWith("/models")) return r.end(JSON.stringify({ data: [{ id: "mock-large" }] }));
    let b = ""; for await (const c of q) b += c;
    const j = JSON.parse(b); seen.push(j);
    r.writeHead(200, { "content-type": "text/event-stream" });
    const send = (delta, finish_reason = null) => r.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`);
    const last = j.messages.at(-1), text = typeof last.content === "string" ? last.content : last.content.at(-1).text;
    const call = (name, args, raw) => { send({ tool_calls: [{ index: 0, id: `c${seen.length}`, function: { name, arguments: raw ?? JSON.stringify(args) } }] }); send({}, "tool_calls"); };
    if (j.response_format) {
      const p = j.response_format.json_schema.schema.properties;
      send({ content: JSON.stringify(Object.fromEntries(Object.keys(p).map((k) => [k, k === "score" ? (/reject/i.test(text) ? 1 : 5) : `${k} for ${text.slice(0, 20)}`]))) });
    } else if (last.role === "tool") send({ content: `The tool said: ${last.content.trim()}` });
    else if (/python/i.test(text)) call("run_python", null, '{"code": "print(6*7)",}');
    else if (/private/i.test(text)) call("read_page", { url: "http://169.254.169.254/latest" });
    else if (/slow/i.test(text)) { for (let i = 0; i < 200 && !r.destroyed; i++) { send({ content: `word${i} ` }); await new Promise((ok) => setTimeout(ok, 30)); } }
    else {
      send({ reasoning_content: "The person wants a short overview, so a table and one code sample should do." });
      for (const w of "Here is a **quick comparison** of the two sorts.\n\n| Sort | Average | Stable |\n|---|---|---|\n| Merge | $O(n \\log n)$ | Yes |\n| Quick | $O(n \\log n)$ | No |\n\n```python\ndef merge(a, b):\n    # Take the smaller head each time\n    out = []\n    while a and b:\n        out.append((a if a[0] <= b[0] else b).pop(0))\n    return out + a + b\n```\n\nPick merge sort when equal items must keep their order.".split(/(?<= )/)) send({ content: w });
    }
    send({}, "stop");
    r.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 20, completion_tokens: 120 } })}\n\ndata: [DONE]\n\n`); r.end();
  });
  return new Promise((ok) => s.listen(port, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${s.address().port}/v1`, seen, close: () => s.close() })));
}
if (process.argv[2] === "serve") console.log((await mockLlm(9913)).url);
