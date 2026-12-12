// Apple Ads Platform API client, one per account's key (OAuth client credentials, ES256 client secret).
// Ported from the stats dashboard's ads.mjs: the ids and the key come from the connection, never from the code.
import { createHash, createPrivateKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";

export type AdsCreds = { privateKey: string; clientId: string; teamId: string; keyId: string; accountId?: string | null };

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const API = "https://api.ads.apple.com/v1/";

// A new P-256 key pair: the private half stays on the server (encrypted), the public half goes into Apple Ads.
export function newKeyPair(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return {
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKey: publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
}

// A pasted key: PEM (EC or PKCS#8), \n allowed. null when it is not a P-256 private key.
export function readPrivateKey(raw: string): string | null {
  const pem = String(raw || "").replace(/\\n/g, "\n").trim();
  if (!/-----BEGIN (EC |)PRIVATE KEY-----/.test(pem)) return null;
  try {
    const k = createPrivateKey(pem);
    if (k.asymmetricKeyType !== "ec" || k.asymmetricKeyDetails?.namedCurve !== "prime256v1") return null;
    return k.export({ type: "pkcs8", format: "pem" }).toString();
  } catch {
    return null;
  }
}

export class AdsError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type FetchLike = (url: string, init?: any) => Promise<Response>;
// Access tokens, keyed by a hash of every id AND the private key: a token is only ever reused by the exact key that
// earned it (the ids alone are not secret).
const tokens = new Map<string, { value: string; exp: number }>();

export class AdsClient {
  private readonly key: KeyObject;
  private readonly creds: AdsCreds;
  private readonly fetchImpl: FetchLike;
  constructor(creds: AdsCreds, fetchImpl: FetchLike = (u, i) => fetch(u, i)) {
    this.creds = creds;
    this.fetchImpl = fetchImpl;
    this.key = createPrivateKey(creds.privateKey);
  }

  private clientSecret(): string {
    const now = Math.floor(Date.now() / 1000);
    const head = b64u(JSON.stringify({ alg: "ES256", kid: this.creds.keyId }));
    const body = b64u(JSON.stringify({ iss: this.creds.teamId, sub: this.creds.clientId, aud: "https://appleid.apple.com", iat: now, exp: now + 86400 }));
    const sig = sign("sha256", Buffer.from(`${head}.${body}`), { key: this.key, dsaEncoding: "ieee-p1363" });
    return `${head}.${body}.${b64u(sig)}`;
  }

  private cacheKey(): string {
    const { clientId, teamId, keyId, privateKey } = this.creds;
    return createHash("sha256").update(`${clientId}|${teamId}|${keyId}|${privateKey}`).digest("hex");
  }

  // fresh: always ask Apple (checking a key someone just entered).
  private async token(fresh = false): Promise<string> {
    const k = this.cacheKey();
    const hit = fresh ? undefined : tokens.get(k);
    if (hit && hit.exp > Date.now() + 60_000) return hit.value;
    const q = new URLSearchParams({ grant_type: "client_credentials", client_id: this.creds.clientId, client_secret: this.clientSecret(), scope: "searchadsorg" });
    const res = await this.fetchImpl(`https://appleid.apple.com/auth/oauth2/token?${q}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(20_000),
    });
    const j: any = await res.json().catch(() => ({}));
    // Apple's error names only (invalid_client…): never the request, which holds the signed secret.
    if (!res.ok || !j.access_token) throw new AdsError(`token ${res.status} ${String(j.error || "").slice(0, 40)}`, res.status);
    tokens.set(k, { value: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 });
    if (tokens.size > 2000) tokens.delete(tokens.keys().next().value!);
    return j.access_token;
  }

  // accountId null: no account context (listing the accounts this key can read).
  async call(method: string, path: string, body?: unknown, accountId: string | null | undefined = this.creds.accountId, fresh = false): Promise<any> {
    const res = await this.fetchImpl(API + path.replace(/^\//, ""), {
      method,
      signal: AbortSignal.timeout(30_000),
      headers: {
        Authorization: `Bearer ${await this.token(fresh)}`,
        "Content-Type": "application/json",
        ...(accountId ? { "X-AP-Context": `adAccountId=${accountId}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) throw new AdsError(`${method} ${path.split("?")[0]} ${res.status}`, res.status);
    return text ? JSON.parse(text) : null;
  }

  // The Apple Ads accounts this key can read (first one used). Always with a new token: this checks the key.
  async accounts(): Promise<{ id: string; name: string }[]> {
    const j = await this.call("GET", "acls", undefined, null, true);
    return (j?.result?.acls ?? []).map((a: any) => ({ id: String(a.adAccount?.id ?? a.orgId ?? ""), name: String(a.adAccount?.name ?? a.orgName ?? "").slice(0, 80) })).filter((a: any) => a.id);
  }
}
