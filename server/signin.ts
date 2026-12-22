// Keeps the sign-in for one online tool server. Everything here is stored encrypted, and the password never passes through LocAI.
import { UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/client";
import { randomBytes } from "node:crypto";
import { secretGet, secretSet } from "./core.ts";

interface Kept { client?: any; tokens?: any; verifier?: string; state?: string; port?: number; found?: any }
export class SignIn implements OAuthClientProvider {
  /** The page to open in a browser. Filled in when the service asks for a sign-in. */
  address = "";
  constructor(private id: string, private clientId?: string, private port?: number) {}
  private get kept(): Kept { return JSON.parse(secretGet(`mcp-auth:${this.id}`) || "{}"); }
  private keep(k: Kept) { secretSet(`mcp-auth:${this.id}`, JSON.stringify({ ...this.kept, ...k })); }

  get redirectUrl() { return `http://127.0.0.1:${this.port ?? this.kept.port ?? 41951}/callback`; }
  get clientMetadata(): any { return { client_name: "LocAI", redirect_uris: [this.redirectUrl], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", application_type: "native" }; }
  clientInformation() {
    const secret = secretGet(`mcp-client:${this.id}`);
    if (this.clientId) return { client_id: this.clientId, ...(secret ? { client_secret: secret } : {}) } as any;
    const k = this.kept;
    // A registration names its return address, so another port needs a new one.
    // Registering is part of signing in, so it waits until the person starts that.
    if (!this.port && !k.client) throw new UnauthorizedError("Sign in first.");
    return this.port && k.port !== this.port ? undefined : k.client;
  }
  saveClientInformation(client: any) { this.keep({ client, port: this.port }); }
  tokens() { return this.kept.tokens; }
  saveTokens(tokens: any) { this.keep({ tokens }); }
  // Outside a sign-in there is nobody to send to a page, so the connection just reports that a sign-in is needed.
  redirectToAuthorization(url: URL) { if (this.port && /^https?:$/.test(url.protocol)) this.address = url.href; }
  state() { const state = randomBytes(24).toString("base64url"); if (this.port) this.keep({ state, port: this.port }); return state; }
  checks(p: URLSearchParams) { const s = this.kept.state; return !!s && p.get("state") === s; }
  saveCodeVerifier(verifier: string) { if (this.port) this.keep({ verifier }); }
  codeVerifier() { return this.kept.verifier || ""; }
  saveDiscoveryState(found: any) { this.keep({ found }); }
  discoveryState() { return this.kept.found; }
  invalidateCredentials(what: string) {
    const k = this.kept;
    if (what === "all" || what === "client") delete k.client;
    if (what === "all" || what === "tokens") delete k.tokens;
    if (what === "all" || what === "verifier") delete k.verifier;
    if (what === "all" || what === "discovery") delete k.found;
    secretSet(`mcp-auth:${this.id}`, JSON.stringify(k));
  }
}

const safe = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const signInPage = (title: string, text: string) => `<!doctype html><meta charset="utf-8"><title>LocAI</title><style>body{font:16px/1.5 system-ui,sans-serif;display:grid;place-content:center;min-height:90vh;color:#17212b;background:#f3f6f8;padding:0 24px}h1{font-size:22px;margin:0 0 6px}p{margin:0}</style><h1>${safe(title)}</h1><p>${safe(text)}</p>`;
