// Store keys (App Store Connect .p8, later RevenueCat and Google Play) are encrypted
// by the server before they reach the database, and are never sent back to a browser.
//
// Format: enc:v1:<key id>:<base64 of iv (12 bytes) + ciphertext + GCM tag (16 bytes)>
// - AES-256-GCM with ENCRYPTION_KEY (32 random bytes, base64) from the server env.
// - <key id> = first 8 hex characters of SHA-256(key): after a key change, values
//   written with the old key are still read with ENCRYPTION_KEY_PREVIOUS.
// - The associated data (AAD) binds each value to its database row and owner, so a
//   ciphertext copied into another row or account does not decrypt.
//
// Pure module (node:crypto only): tested by scripts/connectors.test.mjs.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const PREFIX = "enc:v1:";

export function parseKey(raw: string | undefined, name = "ENCRYPTION_KEY"): Buffer | null {
  if (!raw || !raw.trim()) return null;
  const key = Buffer.from(raw.trim(), "base64");
  if (key.length !== 32) {
    throw new Error(`${name} must be 32 random bytes in base64. Generate one with: openssl rand -base64 32`);
  }
  return key;
}

export function keyIdOf(key: Buffer): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 8);
}

export function encrypt(plain: string, key: Buffer, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const packed = Buffer.concat([iv, data, cipher.getAuthTag()]).toString("base64");
  return `${PREFIX}${keyIdOf(key)}:${packed}`;
}

export function decrypt(value: string, keys: Buffer[], aad: string): string {
  if (!value.startsWith(PREFIX)) throw new Error("Not an encrypted value.");
  const [kid, packed] = value.slice(PREFIX.length).split(":");
  const key = keys.find((k) => keyIdOf(k) === kid);
  if (!key) {
    throw new Error(
      `This value was encrypted with key ${kid}, which is neither ENCRYPTION_KEY nor ENCRYPTION_KEY_PREVIOUS.`,
    );
  }
  const buf = Buffer.from(packed ?? "", "base64");
  if (buf.length < 12 + 16) throw new Error("Encrypted value is truncated.");
  const decipher = createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(buf.subarray(buf.length - 16));
  return Buffer.concat([decipher.update(buf.subarray(12, buf.length - 16)), decipher.final()]).toString("utf8");
}

// The keys of this server, from its env. null when ENCRYPTION_KEY is not set:
// store keys can then not be saved (the page says so).
export function serverKeys(env: Record<string, string | undefined> = process.env) {
  const current = parseKey(env.ENCRYPTION_KEY);
  if (!current) return null;
  const previous = parseKey(env.ENCRYPTION_KEY_PREVIOUS, "ENCRYPTION_KEY_PREVIOUS");
  return { current, all: previous ? [current, previous] : [current] };
}

// What a connection's secret is bound to (see AAD above).
export const secretContext = (connectionId: string, userId: string) => `store-connection:${connectionId}:${userId}`;
// The Google Play service account of the same connection: another context, so one secret can never be read as the other.
export const playSecretContext = (connectionId: string, userId: string) => `${secretContext(connectionId, userId)}:google-play`;
// Apple Ads keys get their own context, like Google Play's.
export const adsSecretContext = (connectionId: string, userId: string) => `${secretContext(connectionId, userId)}:apple-ads`;
// The AdMob refresh token too.
export const admobSecretContext = (connectionId: string, userId: string) => `${secretContext(connectionId, userId)}:admob`;
