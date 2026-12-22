// Does what the Android side of the app does, in Node: keeps a key, checks the computer's fingerprint and carries requests.
import { createHash, createHmac } from "node:crypto";
import https from "node:https";
import tls from "node:tls";
import WebSocket from "ws";

export const readLink = (link) => { const { n, a, p, f, s } = JSON.parse(Buffer.from(link.replace(/^LOCAI1\./, ""), "base64url")); return { name: n, addresses: a, port: p, print: f, secret: s }; };
export function fakePhone({ cert, key }, to, host = "127.0.0.1") {
  const mine = createHash("sha256").update(Buffer.from(cert.replace(/-----[^-]+-----|\s/g, ""), "base64")).digest("base64url");
  const base = { cert, key, rejectUnauthorized: false, checkServerIdentity: () => undefined };
  const agent = new https.Agent({ keepAlive: true, ...base });
  agent.createConnection = (o, done) => {
    const s = tls.connect({ ...o, ...base, host, port: to.port, servername: "" }, () => {
      if (createHash("sha256").update(s.getPeerCertificate(true).raw).digest("base64url") !== to.print) return s.destroy(new Error("This is another computer."));
      done(null, s);
    });
    s.once("error", done);
  };
  const request = (method, path, body, got = {}) => new Promise((ok, no) => {
    const q = https.request({ host, port: to.port, method, path, agent, headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...got.headers } }, (r) => {
      got.head?.(r.statusCode, r.headers["content-type"] || "");
      const all = [];
      if (got.body) r.setEncoding("utf8");
      r.on("data", (d) => (got.body ? got.body(d) : all.push(d)));
      r.on("end", () => { const b = got.body ? null : Buffer.concat(all); ok({ status: r.statusCode, headers: r.headers, raw: b, get json() { return JSON.parse(b.toString()); } }); });
      r.on("error", no);
    });
    got.stop?.(() => q.destroy());
    q.on("error", no);
    q.end(body);
  });
  return {
    code: String(createHmac("sha256", Buffer.from(to.secret, "base64url")).update(mine).digest().readUInt32BE(0) % 1e6).padStart(6, "0"),
    request, screen: () => new WebSocket(`wss://${host}:${to.port}/screen`, { ...base, perMessageDeflate: false }),
    pair: (name = "Test phone", secret = to.secret) => request("POST", "/pair", JSON.stringify({ secret, name })),
    close: () => agent.destroy(),
  };
}
