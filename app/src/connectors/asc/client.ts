// App Store Connect API client, ported from the dashboard Upsideboard is built from.
// One instance per connected key. Only GET requests: Upsideboard reads, never writes.
// Pure module (node built-ins only).
import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import { gunzipSync } from "node:zlib";

export type AscCredentials = { keyId: string; issuerId: string; privateKey: string };

// auth: Apple refused the key (401). forbidden: key accepted, role too low (403).
// input: something the person typed. apple: Apple's side (5xx, odd answers). network: no answer.
export type AscErrorKind = "auth" | "forbidden" | "input" | "apple" | "network";

// (No TypeScript parameter properties in this file: the tests run it with Node's type stripping.)
export class AscError extends Error {
  readonly kind: AscErrorKind;
  readonly status: number;
  constructor(message: string, kind: AscErrorKind, status = 0) {
    super(message);
    this.name = "AscError";
    this.kind = kind;
    this.status = status;
  }
}

// The connection's status after a failed sync. Apple sometimes answers one 401 or 403 to a key that is fine, so the
// first refusal of a key that has already synced counts as a failed sync ("error"); refused again at the next try,
// or on its very first sync, the key is "broken". An "error" is retried within the hour, a
// "broken" key at the next full sync.
export function statusAfterFailure(e: unknown, before: { status: string; lastSyncAt: Date | null }): "error" | "broken" {
  if (!(e instanceof AscError) || (e.kind !== "auth" && e.kind !== "forbidden")) return "error";
  return before.lastSyncAt && before.status !== "error" && before.status !== "broken" ? "error" : "broken";
}

const API = "https://api.appstoreconnect.apple.com";

// Rebuilds a clean PEM whatever happened to the line breaks (copied text, env vars, quotes).
export function normalizePem(raw: string): string {
  const body = raw
    .replace(/\\n/g, "\n")
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "")
    .replace(/["'\s]/g, "");
  if (!body || !/^[A-Za-z0-9+/=]+$/.test(body)) {
    throw new AscError("This is not a .p8 private key. Upload the AuthKey_XXXXXXXXXX.p8 file Apple gave you.", "input");
  }
  return `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
}

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Apple's error body, shortened for a message.
function appleDetail(text: string): string {
  try {
    const j = JSON.parse(text);
    const e = j?.errors?.[0];
    if (e) return [e.title, e.detail].filter(Boolean).join(": ").slice(0, 300);
  } catch {
    /* not JSON */
  }
  return text.slice(0, 200);
}

export class AscClient {
  private readonly key: KeyObject;
  private readonly creds: AscCredentials;
  private readonly retryBaseMs: number;

  constructor(creds: AscCredentials, retryBaseMs = 2000) {
    this.creds = creds;
    this.retryBaseMs = retryBaseMs;
    try {
      this.key = createPrivateKey(normalizePem(creds.privateKey));
    } catch (e) {
      if (e instanceof AscError) throw e;
      throw new AscError("This .p8 file could not be read as a private key. Upload the file exactly as Apple gave it.", "input");
    }
  }

  jwt(): string {
    const now = Math.floor(Date.now() / 1000);
    const head = b64u(JSON.stringify({ alg: "ES256", kid: this.creds.keyId, typ: "JWT" }));
    const body = b64u(
      JSON.stringify({ iss: this.creds.issuerId, iat: now, exp: now + 15 * 60, aud: "appstoreconnect-v1" }),
    );
    const sig = sign("sha256", Buffer.from(`${head}.${body}`), { key: this.key, dsaEncoding: "ieee-p1363" });
    return `${head}.${body}.${b64u(sig)}`;
  }

  private async get(path: string, accept?: string): Promise<Response> {
    return this.request("GET", path, accept);
  }

  private async request(method: string, path: string, accept?: string, body?: unknown): Promise<Response> {
    const url = path.startsWith("https://") ? path : API + path;
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await fetch(url, {
          method,
          headers: {
            Authorization: `Bearer ${this.jwt()}`,
            ...(accept ? { Accept: accept } : {}),
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(60_000),
        });
      } catch {
        if (attempt >= 3) throw new AscError("App Store Connect did not answer. Try again in a few minutes.", "network");
        await sleep(this.retryBaseMs * attempt);
        continue;
      }
      // Rate limit and Apple's own server errors are usually gone a few seconds later.
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await res.arrayBuffer().catch(() => {});
        await sleep(this.retryBaseMs * attempt * (res.status === 429 ? 5 : 1));
        continue;
      }
      // Apple sometimes answers one 401 to a key that is fine, in the middle of hundreds of accepted calls: ask again
      // with a fresh token before believing it. A key that is really refused fails after the same three tries.
      if (res.status === 401 && attempt < 3) {
        await res.arrayBuffer().catch(() => {});
        await sleep(this.retryBaseMs * attempt);
        continue;
      }
      return res;
    }
  }

  // A JSON API call (GET by default). Errors keep Apple's status in AscError.status.
  async json(path: string, method = "GET", body?: unknown): Promise<any> {
    const res = await this.request(method, path, undefined, body);
    if (!res.ok) return this.fail(res, path);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  // Every item of a paged list (follows links.next).
  async all(path: string): Promise<any[]> {
    const out: any[] = [];
    let next: string | undefined = path;
    while (next) {
      const j = await this.json(next);
      out.push(...(j?.data ?? []));
      next = j?.links?.next;
    }
    return out;
  }

  // A signed download URL (Analytics report segments): no Authorization header, gzipped or plain text.
  async download(url: string): Promise<string> {
    let res: Response | null = null;
    for (let attempt = 1; ; attempt++) {
      try {
        res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
        if (res.ok || res.status < 500 || attempt >= 3) break;
      } catch (e) {
        if (attempt >= 3) throw new AscError("An Analytics report file could not be downloaded.", "network");
      }
      await sleep(this.retryBaseMs * attempt);
    }
    if (!res || !res.ok) throw new AscError(`An Analytics report file answered ${res?.status}.`, "apple", res?.status);
    const buf = Buffer.from(await res.arrayBuffer());
    try {
      return gunzipSync(buf).toString("utf8");
    } catch {
      return buf.toString("utf8");
    }
  }

  private async fail(res: Response, path: string): Promise<never> {
    const detail = appleDetail(await res.text().catch(() => ""));
    if (res.status === 401) {
      throw new AscError(
        "Apple refused this key (401). Check that the Issuer ID and Key ID belong to this .p8 file, and that the key is still active in Users and Access › Integrations.",
        "auth",
        401,
      );
    }
    if (res.status === 403) {
      throw new AscError(
        path.includes("/v1/salesReports")
          ? "Apple accepted the key, but it may not read sales reports (403). Use a key with the Sales and Reports, Finance or Admin role."
          : `Apple accepted the key, but it may not read ${path.split("?")[0]} (403).`,
        "forbidden",
        403,
      );
    }
    // Tested 10 Dec 2026: a vendor number that isn't the key's account gets a 500
    // "unexpected error" from Apple on salesReports, not a 400.
    if (res.status === 500 && path.startsWith("/v1/salesReports")) {
      throw new AscError(
        "Apple couldn't make the sales report (500). Almost always the vendor number is wrong: copy it again from Payments and Financial Reports. If it is right, Apple is having trouble: try again later.",
        "input",
        500,
      );
    }
    if (res.status === 400 && /vendor/i.test(detail + path)) {
      throw new AscError(`Apple did not accept this vendor number (${detail}). Copy it from Payments and Financial Reports.`, "input", 400);
    }
    throw new AscError(`App Store Connect answered ${res.status}: ${detail || "no details"}.`, "apple", res.status);
  }

  // A gzipped TSV report (sales, finance). null when Apple has no report for it (404).
  async gzReport(path: string): Promise<string | null> {
    const res = await this.get(path, "application/a-gzip");
    if (res.status === 404) {
      await res.arrayBuffer().catch(() => {});
      return null;
    }
    if (!res.ok) return this.fail(res, path);
    return gunzipSync(Buffer.from(await res.arrayBuffer())).toString("utf8");
  }
}
