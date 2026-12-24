// Tests for the store connectors' pure modules (no Wasp, no network).
// Run: npm test (Node 24 strips the TypeScript types).
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { test } from "node:test";
import { AscClient, AscError, normalizePem, statusAfterFailure } from "../src/connectors/asc/client.ts";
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

test("a key that has synced is only \"broken\" at its second refusal in a row; other failures never break it", () => {
  const at = new Date();
  const no = new AscError("refused", "auth", 401);
  assert.equal(statusAfterFailure(no, { status: "ok", lastSyncAt: at }), "error");
  assert.equal(statusAfterFailure(no, { status: "syncing", lastSyncAt: at }), "error"); // Sync now
  assert.equal(statusAfterFailure(no, { status: "error", lastSyncAt: at }), "broken");
  assert.equal(statusAfterFailure(no, { status: "broken", lastSyncAt: at }), "broken");
  assert.equal(statusAfterFailure(no, { status: "syncing", lastSyncAt: null }), "broken"); // first sync
  assert.equal(statusAfterFailure(new AscError("role", "forbidden", 403), { status: "error", lastSyncAt: at }), "broken");
  assert.equal(statusAfterFailure(new AscError("down", "network"), { status: "error", lastSyncAt: at }), "error");
  assert.equal(statusAfterFailure(new Error("x"), { status: "broken", lastSyncAt: at }), "error");
});

test("one 401 in the middle of a sync is asked again; a key refused three times fails", async (t) => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const client = new AscClient({ keyId: "ABCDEFGHIJ", issuerId: "69a6de70-03db-47e3-e053-5b8c7c11a4d1", privateKey: pem }, 1);
  const answers = [401, 200];
  const mock = t.mock.method(globalThis, "fetch", async () => new Response("{\"data\":[1]}", { status: answers.shift() ?? 401 }));
  assert.deepEqual(await client.json("/v1/apps"), { data: [1] });
  assert.equal(mock.mock.callCount(), 2);
  await assert.rejects(client.json("/v1/apps"), (e) => e instanceof AscError && e.kind === "auth" && e.status === 401);
  assert.equal(mock.mock.callCount(), 5);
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

// ---------- dashboard facts (report.ts) ----------
import { ascHasNew, buildFacts, fetchAscRaw } from "../src/connectors/asc/report.ts";

const SALES_HEAD = "Provider\tProvider Country\tSKU\tDeveloper\tTitle\tVersion\tProduct Type Identifier\tUnits\tDeveloper Proceeds\tBegin Date\tEnd Date\tCustomer Currency\tCountry Code\tCurrency of Proceeds\tApple Identifier\tCustomer Price\tPromo Code\tParent Identifier\tSubscription\tPeriod\tCategory\tCMB\tDevice\tSupported Platforms\tProceeds Reason\tPreserved Pricing\tClient\tOrder Type";
const salesLine = (o) => SALES_HEAD.split("\t").map((c) => o[c] ?? "").join("\t");

// A fake Apple: two days of sales, one app, an Analytics downloads file covering the second day only.
function fakeIo({ appsStatus = 200, analytics = true, salesStatus = 200, metaStatus = 200, productsStatus = 200, sells = true } = {}) {
  const store = new Map(), calls = [];
  const err = (status) => Object.assign(new Error(`status ${status}`), { status });
  const day = (date) => [SALES_HEAD,
    salesLine({ SKU: "demo", Title: "Demo", Version: "1.0", "Product Type Identifier": "1", Units: "4", "Developer Proceeds": "0", "Country Code": "FR", "Currency of Proceeds": "EUR", "Apple Identifier": "111", Device: "iPhone" }),
    ...(sells ? [salesLine({ SKU: "demo.pro", Title: "Pro", "Product Type Identifier": "IAY", Units: "2", "Developer Proceeds": "3.5", "Customer Price": "4.99", "Country Code": "US", "Currency of Proceeds": "USD", "Apple Identifier": "222", "Parent Identifier": "demo", Device: "iPhone" })] : []),
  ].join("\n");
  const io = {
    calls,
    async gzReport(path) {
      calls.push(path);
      if (salesStatus !== 200) throw err(salesStatus);
      const date = path.match(/reportDate\]=([\d-]+)/)[1];
      return path.includes("reportType]=SALES") && date >= "2026-03-01" ? day(date) : null;
    },
    async all(path) {
      calls.push(path);
      if (path.startsWith("/v1/apps?")) {
        if (appsStatus !== 200) throw err(appsStatus);
        return [{ id: "111", attributes: { name: "Demo", bundleId: "com.example.demo" } }];
      }
      if (metaStatus !== 200 && /\/(appEvents|appCustomProductPages)\b/.test(path)) throw err(metaStatus);
      if (path.endsWith("/analyticsReportRequests")) return analytics ? [{ id: "rq", attributes: { accessType: "ONGOING" } }] : [];
      if (path.includes("/reports?")) return [{ id: "rp", attributes: { name: "App Downloads Standard" } }];
      if (path.includes("/instances?")) return [{ id: "in1", attributes: { processingDate: "2026-03-03" } }];
      if (path.includes("/segments")) return [{ attributes: { url: "https://example.invalid/seg" } }];
      return [];
    },
    async json(path, method) { calls.push(`${method ?? "GET"} ${path}`); if (productsStatus !== 200 && /\/(subscriptionGroups|inAppPurchases)\b/.test(path)) throw err(productsStatus); if (metaStatus !== 200 && /\/(appCustomProductPages|appStoreVersionExperimentsV2)\b/.test(path)) throw err(metaStatus); return { data: [] }; },
    async download() { return "Date\tApp Apple Identifier\tDownload Type\tCounts\tTerritory\tDevice\tSource Type\tPage Type\n2026-03-02\t111\tFirst-time download\t7\tFR\tiPhone\tApp Store Search\tProduct Page"; },
    async publicJson(url) { if (url.includes("currency-api")) return { eur: { usd: 1.25 } }; return { results: [] }; },
    cache: { get: async (k, key) => store.get(`${k}|${key}`) ?? null, put: async (k, key, t) => void store.set(`${k}|${key}`, t) },
  };
  return { io, store };
}
const NOW = Date.parse("2026-03-04T12:00:00Z");

test("facts: Analytics downloads win on the days they cover, sales elsewhere; revenue in EUR", async () => {
  const { io } = fakeIo();
  const raw = await fetchAscRaw(io, { vendor: "123456", days: 3, now: NOW, worldRatings: false });
  const f = buildFacts(raw);
  const c = f.daily.cols, at = (d) => f.daily.rows.find((r) => r[0] === d && r[1] === "111");
  assert.equal(at("2026-03-01")[c.indexOf("downloads")], 4); // before Analytics: sales report
  assert.equal(at("2026-03-02")[c.indexOf("downloads")], 7); // Analytics day
  assert.equal(at("2026-03-03")[c.indexOf("downloads")], 4); // after Analytics: sales report
  assert.equal(at("2026-03-02")[c.indexOf("purchases")], 2);
  assert.equal(at("2026-03-02")[c.indexOf("revenue")], 5.6); // 2 × 3.5 USD / 1.25
  assert.equal(f.apps[0].name, "Demo");
});

test("facts: final days come from the cache, a second run asks Apple only for recent days", async () => {
  const { io } = fakeIo();
  await fetchAscRaw(io, { vendor: "123456", days: 10, now: NOW, worldRatings: false });
  io.calls.length = 0;
  await fetchAscRaw(io, { vendor: "123456", days: 10, now: NOW, worldRatings: false });
  const asked = io.calls.filter((p) => p.startsWith("/v1/salesReports")).map((p) => p.match(/reportDate\]=([\d-]+)/)[1]);
  // Reports that exist are kept for good; days without one are only kept once older than 4 days.
  assert.ok(asked.every((d) => d >= "2026-02-28"), asked.join(","));
});

test("facts: a key that may not list apps still gets them from its sales reports", async () => {
  const { io } = fakeIo({ appsStatus: 403 });
  const f = buildFacts(await fetchAscRaw(io, { vendor: "123456", days: 3, now: NOW, worldRatings: false }));
  assert.deepEqual(f.apps.map((a) => a.id), ["111"]);
});

test("facts: an app without Analytics requests gets them created only when allowed", async () => {
  const a = fakeIo({ analytics: false });
  await fetchAscRaw(a.io, { vendor: "123456", days: 2, now: NOW, worldRatings: false });
  assert.equal(a.io.calls.filter((p) => p.startsWith("POST")).length, 0);
  const b = fakeIo({ analytics: false });
  const raw = await fetchAscRaw(b.io, { vendor: "123456", days: 2, now: NOW, worldRatings: false, createRequests: true });
  assert.deepEqual(raw.requestsCreated, ["111:ONGOING", "111:ONE_TIME_SNAPSHOT"]);
});

test("facts: every sales report failing with 500 is reported as a vendor number problem", async () => {
  const { io } = fakeIo({ salesStatus: 500 });
  await assert.rejects(fetchAscRaw(io, { vendor: "123456", days: 10, now: NOW, worldRatings: false }), /vendor number/);
});

test("store metadata Apple refuses (403, a Sales and Reports key) is listed in facts.storeDenied; other errors are not", async () => {
  const denied = buildFacts(await fetchAscRaw(fakeIo({ metaStatus: 403 }).io, { vendor: "123456", days: 2, now: NOW, worldRatings: false }));
  assert.deepEqual(denied.storeDenied, ["events", "pages", "tests"]);
  const ok = buildFacts(await fetchAscRaw(fakeIo().io, { vendor: "123456", days: 2, now: NOW, worldRatings: false }));
  assert.deepEqual(ok.storeDenied, []);
  const flaky = buildFacts(await fetchAscRaw(fakeIo({ metaStatus: 500 }).io, { vendor: "123456", days: 2, now: NOW, worldRatings: false }));
  assert.deepEqual(flaky.storeDenied, []);
});

test("products Apple refuses: listed in storeDenied, and the model comes from the sales reports, never a false Free", async () => {
  const opts = { vendor: "123456", days: 2, now: NOW, worldRatings: false };
  const selling = buildFacts(await fetchAscRaw(fakeIo({ productsStatus: 403 }).io, opts));
  assert.deepEqual(selling.storeDenied, ["products"]);
  assert.equal(selling.apps[0].model, "Subscription"); // an IAY row in the sales reports
  assert.equal(selling.products["demo.pro"], "111");
  const quiet = buildFacts(await fetchAscRaw(fakeIo({ productsStatus: 403, sells: false }).io, opts));
  assert.equal(quiet.apps[0].model, "Unknown");
  const free = buildFacts(await fetchAscRaw(fakeIo({ sells: false }).io, opts));
  assert.equal(free.apps[0].model, "Free");
  assert.deepEqual(free.storeDenied, []);
  const flaky = buildFacts(await fetchAscRaw(fakeIo({ productsStatus: 500, sells: false }).io, opts));
  assert.deepEqual(flaky.storeDenied, []);
  assert.equal(flaky.apps[0].model, "Unknown");
});

test("first-sync email: one link to the dashboard, escaped label, app count", async () => {
  const { firstSyncMail } = await import("../src/connectors/firstSyncMail.ts");
  const m = firstSyncMail({ to: "a@b.c", label: "Mine <&>", keyId: "2X9R4HXF34", apps: 6, base: "https://upsideboard.com/", layout: (c) => `<div>${c.body}|${c.cta.href}</div>`, footerText: "\n--\nfoot" });
  assert.equal(m.to, "a@b.c");
  assert.equal(m.subject, "Your App Store figures are in");
  assert.match(m.text, /6 apps, up to six months back/);
  assert.match(m.text, /https:\/\/upsideboard\.com\/dashboard/);
  assert.match(m.html, /^<div>/);
  assert.match(m.html, /\|https:\/\/upsideboard\.com\/dashboard<\/div>$/);
  assert.match(m.text, /\n--\nfoot$/);
  assert.match(m.html, /Mine &lt;&amp;&gt;/);
  assert.ok(!m.html.includes("Mine <&>"));
  assert.match(firstSyncMail({ to: "x", label: "L", keyId: "K", apps: 1, base: "", layout: (c) => c.body }).text, /1 app,/);
  assert.match(firstSyncMail({ to: "x", label: "L", keyId: "K", apps: 0, base: "", layout: (c) => c.body }).text, /: your account\./);
});

test("email layout: wordmark, escaped title, bulletproof button with Outlook fallback, footer", async () => {
  const { makeLayout, esc } = await import("../src/server/emailLayout.ts");
  const html = makeLayout({ line: "© 2026 Marouane Gazouzi", contact: "hello@aveniaconsulting.com" }, "https://x.test/email/marble-hero.jpg")({
    title: "A <b> title", paragraphs: ["x < y"], facts: [{ label: "Revenue", value: "$1 & more" }],
    rows: [{ title: "Rating dropped", text: "4.1 <now>", tone: "high" }],
    cta: { label: "Go", href: "https://x.test/a?b=1&c=2" }, ctaFallback: true, links: [{ label: "Stop these emails", href: "https://x.test/account" }],
  });
  assert.match(html, /^<!DOCTYPE html>/);
  assert.ok(html.includes(">upside</span>board<"));
  assert.ok(html.includes("A &lt;b&gt; title") && !html.includes("<b>"));
  assert.ok(html.includes("x &lt; y") && html.includes("$1 &amp; more") && html.includes("4.1 &lt;now&gt;"));
  assert.equal(html.match(/href="https:\/\/x\.test\/a\?b=1&amp;c=2"/g).length, 3); // button, Outlook button, fallback link
  assert.match(html, /<v:rect[^>]*fillcolor="#f0735a"/);
  assert.match(html, /<img src="https:\/\/x\.test\/email\/marble-hero\.jpg" width="560" height="240" alt=""/);
  assert.ok(!makeLayout({ line: "x" })({ title: "t" }).includes("<img")); // no picture address: a coral band
  assert.ok(html.includes("Stop these emails") && html.includes("© 2026 Marouane Gazouzi") && html.includes("mailto:hello@aveniaconsulting.com"));
  assert.match(html, /prefers-color-scheme: dark/);
  assert.equal(esc(`<"'&>`), "&lt;&quot;&#39;&amp;&gt;");
});

test("hourly check: a new day at Apple, and nothing to do once yesterday's sales are kept", async () => {
  const opts = { vendor: "123456", days: 3, now: NOW, worldRatings: false };
  // A full sync records the downloads report it read, and its instance.
  const { io, store } = fakeIo();
  await fetchAscRaw(io, opts);
  assert.deepEqual(JSON.parse(store.get("probe|downloads")), [{ app: "111", rep: "rp" }]);
  // Yesterday's sales report is kept: no call at all.
  const calls0 = [];
  const quiet = { ...io, gzReport: async (p) => { calls0.push(p); return null; }, all: async (p) => { calls0.push(p); return []; } };
  assert.equal(await ascHasNew(quiet, opts), false);
  assert.equal(calls0.length, 0);
  // Yesterday missing: Apple now has the sales report.
  store.delete("SALES|2026-03-03");
  assert.equal(await ascHasNew({ ...io, gzReport: async () => "rows" }, opts), true);
  // No sales report yet, Analytics has an instance not downloaded: new.
  const fresh = { ...io, gzReport: async () => null, all: async () => [{ id: "in1" }, { id: "in2" }] };
  assert.equal(await ascHasNew(fresh, opts), true);
  // No sales report yet and every instance already downloaded: wait.
  assert.equal(await ascHasNew({ ...io, gzReport: async () => null, all: async () => [{ id: "in1" }] }, opts), false);
  // A report the key may no longer read doesn't count as new.
  const denied = { ...io, gzReport: async () => null, all: async () => { const e = new Error("no"); e.status = 403; throw e; } };
  assert.equal(await ascHasNew(denied, opts), false);
});

test("facts: last day of Analytics downloads, for a dashboard ahead of the sales report", async () => {
  const f = buildFacts(await fetchAscRaw(fakeIo().io, { vendor: "123456", days: 3, now: NOW, worldRatings: false }));
  // The newest downloads file covers 2026-03-02 (sales go to 03-03): the date stays there.
  assert.equal(f.latestDownloadsDate, "2026-03-02");
  assert.equal(f.latestSalesDate, "2026-03-03");
  // Same, but the app's sales report only has updates (no first-time download): an idle app whose Analytics stopped.
  const idleIo = fakeIo().io, gz = idleIo.gzReport;
  idleIo.gzReport = async (p) => (await gz(p))?.replace("\t1\t4\t", "\t7\t4\t") ?? null;
  const idle = buildFacts(await fetchAscRaw(idleIo, { vendor: "123456", days: 3, now: NOW, worldRatings: false }));
  assert.equal(idle.latestSalesDate, "2026-03-03");
  assert.equal(idle.latestDownloadsDate, null);
  // A newer downloads file with no first-time download (only a redownload that day) still covers its day.
  const two = fakeIo().io, all0 = two.all, dl0 = two.download;
  two.all = async (p) => p.includes("/instances?")
    ? [{ id: "in1", attributes: { processingDate: "2026-03-03" } }, { id: "in2", attributes: { processingDate: "2026-03-04" } }]
    : p.includes("/analyticsReportInstances/in2/segments") ? [{ attributes: { url: "https://example.invalid/empty" } }] : all0(p);
  two.download = async (u) => (u.endsWith("/empty") ? "Date\tApp Apple Identifier\tDownload Type\tCounts\tTerritory\tDevice\tSource Type\tPage Type\n2026-03-03\t111\tRedownload\t2\tFR\tiPhone\tApp Store Search\tProduct Page" : dl0(u));
  const covered = buildFacts(await fetchAscRaw(two, { vendor: "123456", days: 3, now: NOW, worldRatings: false }));
  assert.equal(covered.latestDownloadsDate, "2026-03-03");
  assert.deepEqual(covered.downloadsCoverage, { 111: "2026-03-03" });
  assert.equal(covered.downloadsOffset, -1);
  const ahead = buildFacts(await fetchAscRaw(fakeIo().io, { vendor: "123456", days: 3, now: Date.parse("2026-03-03T12:00:00Z"), worldRatings: false }));
  assert.equal(ahead.latestSalesDate, "2026-03-02");
  assert.equal(ahead.latestDownloadsDate, "2026-03-02");
  const none = buildFacts(await fetchAscRaw(fakeIo({ analytics: false }).io, { vendor: "123456", days: 3, now: NOW, worldRatings: false }));
  assert.equal(none.latestDownloadsDate, null);
});

test("custom product pages: search keywords linked to a live page are counted over its languages; unknown when Apple refuses", async () => {
  const run = async (locs) => {
    const { io } = fakeIo(), json = io.json, all = io.all;
    io.json = async (p, m) => p.includes("/appCustomProductPages?")
      ? { data: [{ attributes: { name: "Bass", visible: true, url: "u" }, relationships: { appCustomProductPageVersions: { data: [{ id: "v1" }, { id: "v2" }] } } }],
          included: [{ type: "appCustomProductPageVersions", id: "v1", attributes: { version: "1", state: "APPROVED" } }, { type: "appCustomProductPageVersions", id: "v2", attributes: { version: "2", state: "PREPARE_FOR_SUBMISSION" } }] }
      : json(p, m);
    io.all = async (p) => { if (p.includes("/appCustomProductPageLocalizations")) { assert.ok(p.includes("/v1/appCustomProductPageVersions/v1/")); return locs(); } return all(p); };
    const f = buildFacts(await fetchAscRaw(io, { vendor: "123456", days: 2, now: NOW, worldRatings: false }));
    return f.store["111"].pages[0];
  };
  const loc = (k) => ({ relationships: { searchKeywords: k } });
  const page = await run(() => [loc({ data: [{ id: "a" }, { id: "b" }] }), loc({ meta: { paging: { total: 12 } }, data: [{ id: "a" }] }), loc({ data: [] })]);
  assert.deepEqual([page.live, page.keywords], [true, 14]);
  assert.equal((await run(() => [loc({ data: [] })])).keywords, 0);
  assert.equal((await run(() => [{ relationships: {} }])).keywords, null);
  assert.equal((await run(() => { throw new Error("403"); })).keywords, null);
});
