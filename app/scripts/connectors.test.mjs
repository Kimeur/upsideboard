// Tests for the store connectors' pure modules (no Wasp, no network).
// Run: npm test (Node 24 strips the TypeScript types).
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { test } from "node:test";
import { AscClient, AscError, normalizePem } from "../src/connectors/asc/client.ts";
import { downloadsByApp, isFinal, parseTsv, reportDates, salesReportPath } from "../src/connectors/asc/sales.ts";
import { decrypt, encrypt, keyIdOf, parseKey, serverKeys } from "../src/connectors/crypto.ts";

test("encrypt and decrypt round trip, bound to its context", () => {
  const key = randomBytes(32);
  const v = encrypt("secret p8", key, "store-connection:a:u");
  assert.match(v, new RegExp(`^enc:v1:${keyIdOf(key)}:`));
  assert.ok(!v.includes("secret"));
  assert.equal(decrypt(v, [key], "store-connection:a:u"), "secret p8");
  assert.throws(() => decrypt(v, [key], "store-connection:b:u")); // copied to another row
  assert.throws(() => decrypt(v, [randomBytes(32)], "store-connection:a:u"), /neither ENCRYPTION_KEY/);
  const tampered = v.slice(0, -4) + (v.endsWith("AAAA") ? "BBBB" : "AAAA");
  assert.throws(() => decrypt(tampered, [key], "store-connection:a:u"));
});

test("two encryptions of the same value differ (random IV)", () => {
  const key = randomBytes(32);
  assert.notEqual(encrypt("x", key, "c"), encrypt("x", key, "c"));
});

test("old values still read with ENCRYPTION_KEY_PREVIOUS", () => {
  const oldKey = randomBytes(32), newKey = randomBytes(32);
  const v = encrypt("p8", oldKey, "c");
  const keys = serverKeys({ ENCRYPTION_KEY: newKey.toString("base64"), ENCRYPTION_KEY_PREVIOUS: oldKey.toString("base64") });
  assert.equal(decrypt(v, keys.all, "c"), "p8");
});

test("ENCRYPTION_KEY must be 32 bytes of base64; unset means no keys", () => {
  assert.equal(parseKey(undefined), null);
  assert.equal(serverKeys({}), null);
  assert.throws(() => parseKey("too-short"), /32 random bytes/);
  assert.equal(parseKey(randomBytes(32).toString("base64")).length, 32);
});

test("normalizePem accepts mangled line breaks and rejects junk", () => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const mangled = pem.replace(/\n/g, "\\n");
  assert.equal(normalizePem(mangled), normalizePem(pem));
  assert.throws(() => normalizePem("hello world!"), AscError);
  const client = new AscClient({ keyId: "ABCDEFGHIJ", issuerId: "69a6de70-03db-47e3-e053-5b8c7c11a4d1", privateKey: pem });
  const [h, b, s] = client.jwt().split(".");
  assert.deepEqual(JSON.parse(Buffer.from(h, "base64url")), { alg: "ES256", kid: "ABCDEFGHIJ", typ: "JWT" });
  assert.equal(JSON.parse(Buffer.from(b, "base64url")).aud, "appstoreconnect-v1");
  assert.equal(Buffer.from(s, "base64url").length, 64); // raw r||s, not DER
  assert.throws(() => new AscClient({ keyId: "A", issuerId: "B", privateKey: "MIIBroken" }), AscError);
});

test("sales report: first-time downloads per app only", () => {
  const head = ["Provider", "SKU", "Title", "Units", "Product Type Identifier", "Apple Identifier", "Country Code"].join("\t");
  const rows = [
    ["APPLE", "app1", "Days Duo", "3", "1F", "111", "US"],
    ["APPLE", "app1", "Days Duo", "2", "1F", "111", "FR"],
    ["APPLE", "app1", "Days Duo", "9", "7F", "111", "US"], // update
    ["APPLE", "app1", "Days Duo", "4", "3F", "111", "US"], // redownload
    ["APPLE", "pro", "Pro yearly", "1", "IAY", "999", "US"], // subscription
    ["APPLE", "app2", "Quran Duo", "7", "1", "222", "DE"],
  ].map((r) => r.join("\t"));
  const parsed = parseTsv([head, ...rows].join("\n") + "\n");
  assert.equal(parsed.length, 6);
  assert.deepEqual(downloadsByApp(parsed), [
    { appleId: "111", title: "Days Duo", units: 5 },
    { appleId: "222", title: "Quran Duo", units: 7 },
  ]);
  assert.deepEqual(parseTsv(null), []);
});

test("report dates and finality", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  assert.deepEqual(reportDates(now, 3), ["2026-12-07", "2026-12-08", "2026-12-09"]);
  assert.equal(isFinal("2026-12-09", now), false);
  assert.equal(isFinal("2026-12-06", now), true);
  const path = salesReportPath("89012345", "2026-12-09");
  assert.ok(path.startsWith("/v1/salesReports?"));
  assert.equal(new URL("https://x" + path).searchParams.get("filter[vendorNumber]"), "89012345");
});
