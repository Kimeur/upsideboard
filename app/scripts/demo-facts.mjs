// Builds the figures of the public demo (/demo): seven made-up apps (src/site/demo/data.ts) run through the real
// pipeline. A fake App Store Connect answers fetchAscRaw like Apple would (daily sales, subscription events,
// Analytics reports, store metadata, public lookups), buildFacts turns that into the dashboard's facts, and the
// alerts, weekly summaries, tracked positions, keyword targets and live events are made up around them.
// Every name, id and figure here is made up. Same output on every run (seeded randomness, fixed date): the page
// moves the dates to the visitor's today when it loads them (src/site/demo/bridge.ts).
//   node --experimental-strip-types --no-warnings scripts/demo-facts.mjs
// Writes public/dashboard-ui/demo/data.json and the app icons next to it.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEMO_APPS } from "../src/site/demo/data.ts";
import { buildFacts, fetchAscRaw, worldRatings } from "../src/connectors/asc/report.ts";
import { buildWeekly } from "../src/connectors/alerts.ts";
import { admobFacts } from "../src/connectors/admob.ts";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../public/dashboard-ui/demo");
const NOW = Date.parse("2026-12-01T10:00:00Z");
const DAYS = 110;
const DAY = 864e5;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const daysBack = (n) => iso(NOW - n * DAY);
const TODAY = daysBack(0);

// ---------- seeded randomness ----------
function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const rnd = mulberry(20261201);
const between = (a, b) => a + (b - a) * rnd();
// A whole number around x (keeps the expected value).
const whole = (x) => { const f = Math.floor(x); return f + (rnd() < x - f ? 1 : 0); };
function pickW(entries) {
  const total = entries.reduce((t, [, w]) => t + w, 0);
  let r = rnd() * total;
  for (const [k, w] of entries) { r -= w; if (r <= 0) return k; }
  return entries[entries.length - 1][0];
}
// n units spread over the weighted keys, each unit drawn on its own: { key: count }.
function spread(n, entries) {
  const out = new Map();
  for (let i = 0; i < n; i++) { const k = pickW(entries); out.set(k, (out.get(k) || 0) + 1); }
  return out;
}

// ---------- the apps ----------
const COUNTRIES = { US: 30, GB: 8, DE: 8, FR: 7, JP: 6, CA: 5, AU: 4, BR: 4, IN: 5, ES: 3, IT: 3, MX: 3, KR: 2 };
const CURRENCY = { US: "USD", GB: "GBP", DE: "EUR", FR: "EUR", ES: "EUR", IT: "EUR", NL: "EUR", JP: "JPY", CA: "CAD", AU: "AUD", BR: "BRL", IN: "INR", MX: "MXN", KR: "KRW", SE: "SEK", CH: "CHF" };
const FX = { usd: 1.08, gbp: 0.85, jpy: 162, cad: 1.5, aud: 1.66, brl: 6.4, inr: 91, mxn: 21.5, krw: 1490, sek: 11.4, chf: 0.94 };
const rate = (cur) => (cur === "EUR" ? 1 : FX[cur.toLowerCase()]);
const DEVICES = [["iPhone", 82], ["iPad", 14], ["Desktop", 4]];
const SOURCES = [["App Store Search", 52], ["App Store Browse", 24], ["Web Referrer", 9], ["App Referrer", 8], ["Unavailable", 7]];
const REFERRERS = { "Web Referrer": [["example.com", 6], ["blog.example.net", 3]], "App Referrer": [["com.example.reader", 5], ["com.example.notes", 2]] };
const DL_PAGES = [["Product Page", 55], ["No Page", 35], ["Store Sheet", 10]];
const IMP_PAGES = [["No Page", 75], ["Product Page", 25]];

// Per app: versions (with the day the new one went out), session length, deletion rate, crash rate, products.
const EXTRA = {
  hushcove: { versions: ["3.3.0", "3.4.0"], bump: 40, next: { version: "3.5.0", state: "WAITING_FOR_REVIEW" }, secs: 420, del: 0.22, crash: 0.0012, page: "Rain at night", event: { name: "Winter sleep week", badge: "CHALLENGE", from: 25, to: 18 }, langs: 12 },
  moodfern: { versions: ["1.8.2", "1.9.0"], bump: 20, next: { version: "1.10.0", state: "PREPARE_FOR_SUBMISSION" }, secs: 150, del: 0.34, crash: 0.002, test: { name: "Calmer screenshots", from: 10 }, langs: 6 },
  pantrova: { versions: ["2.6.1"], secs: 200, del: 0.3, crash: 0.0015, langs: 9 },
  larkhollow: { versions: ["1.4.0"], secs: 260, del: 0.18, crash: 0.001, oneTime: { id: "fullpack", name: "Larkhollow Full Song Pack", price: 9.99 }, langs: 4 },
  fennory: { versions: ["2.1.0", "2.2.0"], bump: 12, secs: 110, del: 0.4, crash: 0.0018, crashAfter: 0.009, event: { name: "New year reset", badge: "SPECIAL_EVENT", from: -20, to: -27 }, langs: 7 },
  brineleaf: { versions: ["1.0.3"], secs: 300, del: 0.25, crash: 0.0008, langs: 3 },
  saltmoor: { versions: ["4.0.1", "4.1.0"], bump: 60, secs: 90, del: 0.2, crash: 0.0011, page: "Surf check", langs: 10 },
};
const SUB = { monthly: { name: "Pro Monthly", price: 4.99 }, yearly: { name: "Pro Yearly", price: 29.99 } };
const PROCEEDS = 0.85; // small business program

const apps = DEMO_APPS.map((d, i) => {
  const x = EXTRA[d.key];
  const id = String(9000000001 + i);
  const products = d.model === "Subscription"
    ? Object.entries(SUB).map(([k, p]) => ({ id: `com.example.${d.key}.pro.${k}`, name: `${d.name} ${p.name}`, price: p.price, kind: k, type: "IAY" }))
    : x.oneTime ? [{ id: `com.example.${d.key}.${x.oneTime.id}`, name: x.oneTime.name, price: x.oneTime.price, kind: "once", type: "IA1" }] : [];
  // Each app sells a little differently from country to country.
  const countries = Object.entries(COUNTRIES).map(([c, w]) => [c, w * between(0.5, 1.5)]);
  return { ...d, ...x, id, sku: `example.${d.key}`, bundleId: `com.example.${d.key}`, products, countries };
});

// ---------- the made-up days ----------
const dates = [];
for (let i = DAYS; i >= 1; i--) dates.push(daysBack(i));
const lastSales = dates[dates.length - 1];
const lastAnalytics = dates[dates.length - 2]; // Apple publishes Analytics a day after the sales report

const SALES_HEAD = "Provider\tProvider Country\tSKU\tDeveloper\tTitle\tVersion\tProduct Type Identifier\tUnits\tDeveloper Proceeds\tBegin Date\tEnd Date\tCustomer Currency\tCountry Code\tCurrency of Proceeds\tApple Identifier\tCustomer Price\tPromo Code\tParent Identifier\tSubscription\tPeriod\tCategory\tCMB\tDevice\tSupported Platforms\tProceeds Reason\tPreserved Pricing\tClient\tOrder Type";
const line = (head, o) => head.split("\t").map((c) => o[c] ?? "").join("\t");
const EVENT_HEAD = "Event Date\tEvent\tApp Name\tApp Apple ID\tSubscription Name\tSubscription Apple ID\tCountry\tQuantity";
const SUBS_HEAD = "App Name\tApp Apple ID\tActive Standard Price Subscriptions\tActive Free Trial Introductory Offer Subscriptions";
const AN = {
  "App Store Discovery and Engagement Standard": "Date\tApp Apple Identifier\tEvent\tPage Type\tSource Type\tTerritory\tDevice\tCounts\tUnique Counts",
  "App Store Discovery and Engagement Detailed": "Date\tApp Apple Identifier\tEvent\tPage Type\tPage Title\tSource Type\tTerritory\tDevice\tCounts",
  "App Downloads Standard": "Date\tApp Apple Identifier\tDownload Type\tSource Type\tSource Info\tPage Type\tTerritory\tDevice\tCounts",
  "App Downloads Detailed": "Date\tApp Apple Identifier\tDownload Type\tPage Type\tPage Title\tSource Type\tTerritory\tDevice\tCounts",
  "App Store Installation and Deletion Standard": "Date\tApp Apple Identifier\tEvent\tDownload Type\tTerritory\tDevice\tCounts",
  "App Sessions Standard": "Date\tApp Apple Identifier\tApp Version\tSource Type\tTerritory\tDevice\tSessions\tTotal Session Duration\tUnique Devices",
  "App Crashes": "Date\tApp Apple Identifier\tApp Version\tDevice\tCrashes",
};

const salesByDay = new Map(dates.map((d) => [d, []]));
const eventsByDay = new Map(dates.map((d) => [d, []]));
const subsByDay = new Map();
const anRows = new Map(apps.map((a) => [a.id, Object.fromEntries(Object.keys(AN).map((k) => [k, []]))]));

for (const a of apps) {
  const growth = a.prevRevenue ? (a.revenue - a.prevRevenue) / a.prevRevenue : between(-0.04, 0.06);
  const sub = a.model === "Subscription";
  let subscribers = Math.round(a.paid * 4.5);
  dates.forEach((d, i) => {
    const back = DAYS - i; // 1 = the last day
    // Month-over-month growth carried back over the whole window, a weekend lift, day-to-day noise.
    const trend = Math.max(0.35, 1 + growth * (-back / 30));
    const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
    const ev = a.event && back <= a.event.from && back >= a.event.to ? 1.35 : 1;
    const f = trend * (dow === 0 || dow === 6 ? 1.15 : 0.94) * between(0.8, 1.2) * ev;
    const version = a.bump && back > a.bump ? a.versions[0] : a.versions[a.versions.length - 1];
    const oldShare = a.bump && back <= a.bump ? Math.max(0.05, 0.6 * (1 - (a.bump - back) / 10)) : 0;
    const verOf = () => (oldShare && rnd() < oldShare ? a.versions[0] : version);
    const country = () => pickW(a.countries);

    // First-time downloads, each with a country, device, source and page.
    const dl = whole((a.downloads / 30) * f);
    const units = new Map();
    for (let k = 0; k < dl; k++) {
      const c = country(), dev = pickW(DEVICES), s = pickW(SOURCES), p = pickW(DL_PAGES);
      const info = REFERRERS[s] ? pickW(REFERRERS[s]) : "";
      const key = [c, dev, s, info, p].join("|");
      units.set(key, (units.get(key) || 0) + 1);
    }
    const sales = salesByDay.get(d);
    const byCD = new Map();
    for (const [key, n] of units) { const [c, dev] = key.split("|"); byCD.set(`${c}|${dev}`, (byCD.get(`${c}|${dev}`) || 0) + n); }
    for (const [cd, n] of byCD) {
      const [c, dev] = cd.split("|");
      sales.push(line(SALES_HEAD, { Provider: "APPLE", SKU: a.sku, Developer: "Sample Studio", Title: a.name, Version: version, "Product Type Identifier": "1", Units: n, "Developer Proceeds": "0", "Begin Date": d, "End Date": d, "Customer Currency": CURRENCY[c], "Country Code": c, "Currency of Proceeds": CURRENCY[c], "Apple Identifier": a.id, "Customer Price": "0", Device: dev }));
    }
    const redl = whole(dl * 0.12);
    if (redl) sales.push(line(SALES_HEAD, { Provider: "APPLE", SKU: a.sku, Title: a.name, Version: version, "Product Type Identifier": "3", Units: redl, "Developer Proceeds": "0", "Country Code": "US", "Currency of Proceeds": "USD", "Apple Identifier": a.id, Device: "iPhone" }));

    // Money: subscriptions (trials at price 0, then monthly and yearly payments) or the one-time purchase.
    const trials = sub ? whole((a.trials / 30) * f) : 0;
    const conversions = sub ? Math.min(trials + 2, whole((a.paid / 30) * f)) : 0;
    const iap = (p, c, n) => {
      if (!n) return;
      const cur = CURRENCY[c], r = rate(cur), dec = cur === "JPY" || cur === "KRW" ? 0 : 2;
      sales.push(line(SALES_HEAD, { Provider: "APPLE", SKU: p.id, Title: p.name, "Product Type Identifier": p.type, Units: n, "Developer Proceeds": (p.price * PROCEEDS * r).toFixed(dec), "Customer Price": (p.price * r).toFixed(dec), "Begin Date": d, "End Date": d, "Customer Currency": cur, "Country Code": c, "Currency of Proceeds": cur, "Apple Identifier": `${a.id}${p.kind === "yearly" ? 2 : 1}`, "Parent Identifier": a.sku, Subscription: p.type === "IAY" ? "Renewal" : "", Period: p.kind === "yearly" ? "1 Year" : p.kind === "monthly" ? "1 Month" : "", Device: "iPhone" }));
    };
    if (sub) {
      const [monthly, yearly] = a.products;
      const target = (a.revenue / 30) * f; // in euros
      const y = whole((target * 0.35) / (yearly.price * PROCEEDS));
      const m = Math.max(0, Math.round((target - y * yearly.price * PROCEEDS) / (monthly.price * PROCEEDS)));
      for (const [c, n] of spread(m, a.countries)) iap(monthly, c, n);
      for (const [c, n] of spread(y, a.countries)) iap(yearly, c, n);
      for (const [c, n] of spread(trials, a.countries)) {
        sales.push(line(SALES_HEAD, { Provider: "APPLE", SKU: monthly.id, Title: monthly.name, "Product Type Identifier": "IAY", Units: n, "Developer Proceeds": "0", "Customer Price": "0", "Country Code": c, "Currency of Proceeds": CURRENCY[c], "Apple Identifier": `${a.id}1`, "Parent Identifier": a.sku, Subscription: "New", Period: "3 Days", Device: "iPhone" }));
      }
      const events = eventsByDay.get(d);
      const ev = (name, c, n) => n && events.push(line(EVENT_HEAD, { "Event Date": d, Event: name, "App Name": a.name, "App Apple ID": a.id, "Subscription Name": monthly.name, "Subscription Apple ID": `${a.id}1`, Country: c, Quantity: n }));
      for (const [c, n] of spread(trials, a.countries)) ev("Start Introductory Offer", c, n);
      for (const [c, n] of spread(conversions, a.countries)) ev("Paid Subscription from Introductory Offer", c, n);
      for (const [c, n] of spread(whole(trials * 0.3 + m * 0.04), a.countries)) ev("Cancel", c, n);
      if (rnd() < 0.08) ev("Refund", country(), 1);
      subscribers = Math.max(0, subscribers + conversions - whole(subscribers * 0.006));
      if (back <= 30) {
        if (!subsByDay.has(d)) subsByDay.set(d, []);
        subsByDay.get(d).push(line(SUBS_HEAD, { "App Name": a.name, "App Apple ID": a.id, "Active Standard Price Subscriptions": subscribers, "Active Free Trial Introductory Offer Subscriptions": Math.round((a.trials / 30) * 3) }));
      }
    } else if (a.oneTime) {
      for (const [c, n] of spread(whole((a.paid / 30) * f), a.countries)) iap(a.products[0], c, n);
    }

    // Apple Analytics (a day behind the sales reports).
    if (d > lastAnalytics) return;
    const R = anRows.get(a.id);
    const push = (rep, o) => R[rep].push(line(AN[rep], { Date: d, "App Apple Identifier": a.id, ...o }));
    for (const [key, n] of units) {
      const [c, dev, s, info, p] = key.split("|");
      push("App Downloads Standard", { "Download Type": "First-time download", "Source Type": s, "Source Info": info, "Page Type": p, Territory: c, Device: dev, Counts: n });
    }
    push("App Downloads Standard", { "Download Type": "Redownload", "Source Type": "App Store Search", "Page Type": "No Page", Territory: "US", Device: "iPhone", Counts: redl });
    const ups = whole(dl * 4 * (a.bump && back <= a.bump && back > a.bump - 4 ? 3 : 0.5));
    if (ups) push("App Downloads Standard", { "Download Type": "Auto-update", "Source Type": "Unavailable", "Page Type": "No Page", Territory: "US", Device: "iPhone", Counts: ups });
    // Impressions and product page views: unique devices, and every view (a bit more).
    for (const [ev, per, pages, more] of [["Impression", a.impressions, IMP_PAGES, 1.35], ["Page view", a.pageViews, [["Product Page", 1]], 1.22]]) {
      const n = whole((per / 30) * f);
      const m = new Map();
      for (let k = 0; k < n; k++) { const key = [country(), pickW(DEVICES), pickW(SOURCES), pickW(pages)].join("|"); m.set(key, (m.get(key) || 0) + 1); }
      for (const [key, u] of m) {
        const [c, dev, s, p] = key.split("|");
        push("App Store Discovery and Engagement Standard", { Event: ev, "Page Type": p, "Source Type": s, Territory: c, Device: dev, Counts: Math.round(u * more * between(0.95, 1.05)) || u, "Unique Counts": u });
      }
      // A custom product page takes a share of the traffic (Apple leaves out rows under 5 in these reports).
      if (a.page) {
        const share = whole(n * 0.12);
        if (share >= 5) push("App Store Discovery and Engagement Detailed", { Event: ev, "Page Type": "Product Page", "Page Title": a.page, "Source Type": "App Referrer", Territory: "US", Device: "iPhone", Counts: share });
      }
    }
    if (a.page) {
      const share = whole(dl * 0.15);
      if (share >= 5) push("App Downloads Detailed", { "Download Type": "First-time download", "Page Type": "Product Page", "Page Title": a.page, "Source Type": "App Referrer", Territory: "US", Device: "iPhone", Counts: share });
    }
    push("App Store Installation and Deletion Standard", { Event: "Install", "Download Type": "First-time download", Territory: "US", Device: "iPhone", Counts: whole(dl * 0.93) });
    push("App Store Installation and Deletion Standard", { Event: "Delete", "Download Type": "", Territory: "US", Device: "iPhone", Counts: whole(dl * a.del * between(0.8, 1.2)) });
    // Sessions: the people who kept the app open it a couple of times a day.
    const devices = whole((a.downloads / 30) * 9 * trend * between(0.92, 1.08));
    const sessions = whole(devices * between(1.8, 2.3));
    const sm = new Map();
    for (let k = 0; k < sessions; k++) { const key = [verOf(), pickW(SOURCES), country(), pickW(DEVICES)].join("|"); sm.set(key, (sm.get(key) || 0) + 1); }
    for (const [key, n] of sm) {
      const [v, s, c, dev] = key.split("|");
      push("App Sessions Standard", { "App Version": v, "Source Type": s, Territory: c, Device: dev, Sessions: n, "Total Session Duration": Math.round(n * a.secs * between(0.8, 1.2)), "Unique Devices": Math.max(1, Math.round((n * devices) / Math.max(1, sessions))) });
    }
    // Crashes, by version and device (Fennory's latest version crashes more).
    const cm = new Map();
    for (let k = 0; k < sessions; k++) {
      const v = verOf();
      const p = a.crashAfter && v === a.versions[a.versions.length - 1] ? a.crashAfter : a.crash;
      if (rnd() < p) { const key = `${v}|${pickW(DEVICES)}`; cm.set(key, (cm.get(key) || 0) + 1); }
    }
    for (const [key, n] of cm) { const [v, dev] = key.split("|"); push("App Crashes", { "App Version": v, Device: dev, Crashes: n }); }
  });
}

// ---------- the fake Apple ----------
const segments = new Map();
const json = (o) => o;
const io = {
  async gzReport(path) {
    const type = path.match(/reportType\]=(\w+)/)[1], date = path.match(/reportDate\]=([\d-]+)/)[1];
    if (type === "SALES") return salesByDay.has(date) ? [SALES_HEAD, ...salesByDay.get(date)].join("\n") : null;
    if (type === "SUBSCRIPTION_EVENT") return eventsByDay.get(date)?.length ? [EVENT_HEAD, ...eventsByDay.get(date)].join("\n") : null;
    if (type === "SUBSCRIPTION") return subsByDay.get(date)?.length ? [SUBS_HEAD, ...subsByDay.get(date)].join("\n") : null;
    return null;
  },
  async all(path) {
    if (path.startsWith("/v1/apps?")) return apps.map((a) => ({ id: a.id, attributes: { name: a.name, bundleId: a.bundleId, sku: a.sku } }));
    let m;
    if ((m = path.match(/^\/v1\/apps\/(\d+)\/analyticsReportRequests$/))) return [{ id: `rq-${m[1]}`, attributes: { accessType: "ONGOING" } }];
    if ((m = path.match(/^\/v1\/analyticsReportRequests\/rq-(\d+)\/reports/))) return Object.keys(AN).map((name, k) => ({ id: `rp-${m[1]}-${k}`, attributes: { name } }));
    if ((m = path.match(/^\/v1\/analyticsReports\/rp-(\d+)-(\d+)\/instances/))) return [{ id: `in-${m[1]}-${m[2]}`, attributes: { processingDate: TODAY } }];
    if ((m = path.match(/^\/v1\/analyticsReportInstances\/in-(\d+)-(\d+)\/segments$/))) {
      const name = Object.keys(AN)[Number(m[2])];
      const url = `https://example.invalid/${m[1]}/${m[2]}`;
      segments.set(url, [AN[name], ...anRows.get(m[1])[name]].join("\n"));
      return [{ attributes: { url } }];
    }
    if ((m = path.match(/^\/v1\/apps\/(\d+)\/appEvents/))) {
      const a = apps.find((x) => x.id === m[1]);
      if (!a.event) return [];
      const at = (n, h) => new Date(Date.parse(`${daysBack(n)}T${h}:00:00Z`)).toISOString();
      const past = a.event.to > 0;
      return [{ attributes: { referenceName: a.event.name, badge: a.event.badge, eventState: past ? "PAST" : "ACCEPTED", territorySchedules: [{ publishStart: at(a.event.from + 7, "16"), eventStart: at(a.event.from, "16"), eventEnd: at(a.event.to, "16") }] } }];
    }
    return [];
  },
  async json(path) {
    let m;
    const appOf = (id) => apps.find((x) => x.id === id);
    if ((m = path.match(/^\/v1\/apps\/(\d+)\/subscriptionGroups/))) {
      const a = appOf(m[1]);
      const subs = a.products.filter((p) => p.type === "IAY");
      return json(subs.length ? { data: [{ id: `grp-${a.id}` }], included: subs.map((p, k) => ({ type: "subscriptions", id: `${a.id}${k + 1}`, attributes: { productId: p.id } })) } : { data: [] });
    }
    if ((m = path.match(/^\/v2\/apps\/(\d+)\/inAppPurchases/))) return { data: appOf(m[1]).products.filter((p) => p.type !== "IAY").map((p) => ({ attributes: { productId: p.id } })) };
    if ((m = path.match(/^\/v1\/apps\/(\d+)\/appStoreVersions/))) {
      const a = appOf(m[1]);
      const data = [];
      if (a.next) data.push({ attributes: { versionString: a.next.version, appVersionState: a.next.state, platform: "IOS", createdDate: `${daysBack(3)}T09:00:00Z` } });
      [...a.versions].reverse().forEach((v, k) => data.push({ attributes: { versionString: v, appVersionState: k === 0 ? "READY_FOR_DISTRIBUTION" : "REPLACED_WITH_NEW_VERSION", platform: "IOS", createdDate: `${daysBack(k === 0 ? (a.bump ?? 150) + 2 : 160)}T09:00:00Z` } }));
      return { data };
    }
    if ((m = path.match(/^\/v1\/apps\/(\d+)\/appCustomProductPages/))) {
      const a = appOf(m[1]);
      if (!a.page) return { data: [] };
      return { data: [{ id: `cpp-${a.id}`, attributes: { name: a.page, visible: true, url: null }, relationships: { appCustomProductPageVersions: { data: [{ type: "appCustomProductPageVersions", id: `cppv-${a.id}` }] } } }], included: [{ type: "appCustomProductPageVersions", id: `cppv-${a.id}`, attributes: { version: "1", state: "APPROVED" } }] };
    }
    if ((m = path.match(/^\/v1\/apps\/(\d+)\/appStoreVersionExperimentsV2/))) {
      const a = appOf(m[1]);
      if (!a.test) return { data: [] };
      return { data: [{ attributes: { name: a.test.name, state: "ACCEPTED", trafficProportion: 50, startDate: `${daysBack(a.test.from)}T08:00:00Z`, endDate: null }, relationships: { appStoreVersionExperimentTreatments: { data: [{ id: `tr-${a.id}` }] } } }], included: [{ type: "appStoreVersionExperimentTreatments", id: `tr-${a.id}`, attributes: { name: a.test.name } }] };
    }
    return { data: [] };
  },
  async download(url) { return segments.get(url); },
  async publicJson(url) {
    if (url.includes("currency-api")) return { eur: FX };
    const m = url.match(/lookup\?id=(\d+)&country=(\w+)/);
    const a = apps.find((x) => x.id === m?.[1]);
    if (!a) return { results: [] };
    const share = m[2] === "us" ? 0.42 : 0.07;
    const cur = a.versions[a.versions.length - 1];
    return { results: [{
      trackId: Number(a.id), averageUserRating: Math.round((a.rating + (m[2] === "us" ? 0 : -0.1)) * 100) / 100, userRatingCount: Math.round(a.ratings * share),
      version: cur, currentVersionReleaseDate: `${daysBack((a.bump ?? 150) + 1)}T07:00:00Z`, releaseDate: "2024-03-12T07:00:00Z",
      artworkUrl100: `/dashboard-ui/demo/icons/${a.key}.svg`, sellerName: "Sample Studio", primaryGenreName: a.cat, formattedPrice: "Free",
      minimumOsVersion: "17.0", fileSizeBytes: Math.round(between(30, 140) * 1e6), contentAdvisoryRating: "4+",
      languageCodesISO2A: ["EN", "FR", "DE", "ES", "IT", "JA", "KO", "NL", "PT", "SV", "ZH", "HI"].slice(0, a.langs),
      description: `${a.name} is a made-up ${a.cat.toLowerCase()} app from the Upsideboard demo. Nothing about it is real: not the app, not the figures.`,
      releaseNotes: `Version ${cur}: made-up release notes for the demo.`,
    }] };
  },
  cache: (() => { const s = new Map(); return { get: async (k, key) => s.get(`${k}|${key}`) ?? null, put: async (k, key, t) => void s.set(`${k}|${key}`, t) }; })(),
};

const raw = await fetchAscRaw(io, { vendor: "80000000", days: DAYS, now: NOW, worldRatings: false });
// Worldwide ratings: the per-storefront lookups, made up (about twenty storefronts per app).
const world = Object.keys(COUNTRIES).concat(["NL", "SE", "CH", "PL", "PT", "IE", "NZ", "SG", "TR"]).map((cc) => ({
  cc, items: apps.map((a) => ({ trackId: Number(a.id), averageUserRating: Math.min(5, Math.round((a.rating + between(-0.3, 0.2)) * 10) / 10), userRatingCount: Math.round(a.ratings * (cc === "US" ? 0.42 : cc === "FR" ? 0.07 : (COUNTRIES[cc] ?? 0.6) * 0.012) * between(0.8, 1.2)) })),
}));
raw.world = worldRatings(world);
const facts = buildFacts(raw, (m) => console.warn(m));
if (facts.latestSalesDate !== lastSales) throw new Error(`latest sales day ${facts.latestSalesDate}, expected ${lastSales}`);

// ---------- around the facts ----------
const byId = Object.fromEntries(apps.map((a) => [a.id, a]));
const col = (t, name) => t.cols.indexOf(name);
const sumDaily = (id, metric, from, to) => facts.daily.rows.filter((r) => r[1] === id && r[0] >= from && r[0] <= to).reduce((s, r) => s + r[col(facts.daily, metric)], 0);

// Tracked positions: each app's terms, day after day for 60 days, a week ago at `prev` and today at `rank`.
const rankRows = [];
for (const a of apps) {
  a.keywords.forEach((k, n) => {
    for (const country of n === 0 && a.keywords.length > 1 ? ["US", "GB"] : ["US"]) {
      const off = country === "GB" ? Math.round(between(-4, 8)) : 0;
      const cur = Math.max(1, k.rank + off), prev = Math.max(1, k.prev + off), start = Math.max(1, Math.round(prev * between(0.9, 1.4)));
      const ranks = [];
      for (let b = 59; b >= 0; b--) {
        const target = b >= 7 ? start + ((prev - start) * (59 - b)) / 52 : prev + ((cur - prev) * (7 - b)) / 7;
        const jitter = b === 0 || b === 7 ? 0 : Math.round(between(-1, 1) * Math.max(1, target * 0.06));
        ranks.push([daysBack(b), Math.max(1, Math.round(target) + jitter)]);
      }
      rankRows.push({ appId: a.id, app: a.name, country, term: k.term, source: "keyword", tracked: true, ranks, unknown: null, offTopic: false });
    }
  });
}
const ranks = { generatedAt: new Date(NOW).toISOString(), depth: 200, lastDay: TODAY, markets: {}, listings: {}, rows: rankRows };

// Terms to aim for (Apple Ads popularity, App Store competition), made up around each app's niche.
const MORE_TERMS = {
  hushcove: ["sleep timer", "fan noise"], moodfern: ["feelings diary"], pantrova: ["expiry tracker", "fridge list"], larkhollow: ["bird calls"],
  fennory: ["routine planner", "streak tracker"], brineleaf: ["fermentation guide"], saltmoor: ["surf forecast", "moon phases"],
};
const RIVALS = ["Rival app A", "Rival app B", "Rival app C", "Rival app D", "Rival app E"];
const lastWeek = (() => { const dow = new Date(`${TODAY}T00:00:00Z`).getUTCDay(); const end = daysBack(dow === 0 ? 7 : dow); return { start: iso(Date.parse(end) - 6 * DAY), end }; })();
const targetRows = [];
for (const a of apps) {
  const terms = [...a.keywords.map((k) => ({ term: k.term, ourRank: k.rank })), ...MORE_TERMS[a.key].map((term) => ({ term, ourRank: null }))];
  terms.forEach(({ term, ourRank }, n) => {
    const startsWith = Math.floor(between(0, 7));
    const top1Ratings = Math.round(between(40, 90000));
    const popularity = Math.round(between(8, 62));
    const verdict = startsWith >= 5 || top1Ratings > 40000 ? "Hard" : startsWith <= 2 && top1Ratings < 8000 ? "Target" : "Possible";
    targetRows.push({ appId: a.id, app: a.name, country: "US", term, genre: a.cat, rankInGenre: n + 1 + Math.floor(between(0, 40)), popularity, startsWith, top1Name: RIVALS[n % RIVALS.length], top1Ratings, ourRank, verdict, unknown: null, offTopic: false, topNames: RIVALS.slice(0, 5), apple: 0 });
  });
}
const targets = { generatedAt: new Date(NOW).toISOString(), rules: 3, week: lastWeek, markets: {}, rows: targetRows };

// Alerts: what changed lately, written from the figures above.
const alerts = [];
const at = (b, h) => `${daysBack(b)}T${String(h).padStart(2, "0")}:12:00.000Z`;
const add = (b, level, kind, app, title, text) => alerts.push({ id: `demo-${alerts.length + 1}`, key: `demo:${kind}:${app ?? "all"}:${b}`, at: at(b, 14), day: daysBack(b + 1), level, kind, app, title, text });
const fmtPct = (c, p) => `${c >= p ? "+" : ""}${Math.round((c / p - 1) * 100)}%`;
{
  const w = (id, m, b) => sumDaily(id, m, daysBack(b + 6), daysBack(b));
  const ws = (id, m, b) => sumDaily(id, m, daysBack(b + 13), daysBack(b + 7));
  const H = apps.find((a) => a.key === "hushcove"), F = apps.find((a) => a.key === "fennory"), S = apps.find((a) => a.key === "saltmoor"), M = apps.find((a) => a.key === "moodfern"), P = apps.find((a) => a.key === "pantrova");
  const crashed = (id, v) => facts.byVersion.rows.filter((r) => r[1] === id && r[2] === v).reduce((t, r) => [t[0] + r[col(facts.byVersion, "sessions")], t[1] + r[col(facts.byVersion, "crashes")]], [0, 0]);
  const [fs, fc] = crashed(F.id, F.versions[1]), [os, oc] = crashed(F.id, F.versions[0]);
  add(10, "high", "crashes", F.id, `Crash rate up on version ${F.versions[1]}`, `${(fc / fs * 100).toFixed(2)}% of sessions crash on ${F.versions[1]}, against ${(oc / os * 100).toFixed(2)}% on ${F.versions[0]}.`);
  // Week-over-week moves: the title follows the sign of the figures it quotes.
  const move = (b, app, metric, noun, text) => {
    const c = w(app.id, metric, b), p = ws(app.id, metric, b);
    if (c === p) return;
    add(b, c > p ? "good" : "medium", metric, app.id, `${noun} ${c > p ? "up" : "down"} week over week`, text(c, p));
  };
  move(2, H, "revenue", "Revenue", (c, p) => `${Math.round(c)} € in the last 7 days (${fmtPct(c, p)} vs the 7 days before).`);
  move(3, M, "downloads", "Downloads", (c, p) => `${c} downloads in 7 days, ${p} the week before (${fmtPct(c, p)}).`);
  add(1, "good", "rank", S.id, "\"tide times\" climbs in the United States", "From #23 to #17 in a week.");
  add(4, "medium", "rank", M.id, "\"mood journal\" slips in the United States", "From #18 to #22 in a week.");
  add(6, "info", "version", H.id, `Version ${H.next.version} sent for review`, "Waiting for Apple's review.");
  add(12, "info", "version", F.id, `Version ${F.versions[1]} is live`, "First day in the sales reports.");
  move(5, S, "trials", "Trials", (c, p) => `${c} trials started in 7 days, ${p} the week before.`);
  move(5, F, "downloads", "Downloads", (c, p) => `${c} downloads in 7 days, ${p} the week before (${fmtPct(c, p)}).`);
  {
    const conv = sumDaily(F.id, "conversions", daysBack(30), daysBack(1)), tri = sumDaily(F.id, "trials", daysBack(30), daysBack(1));
    if (conv / tri > 0.25) throw new Error(`Fennory converts ${conv} of ${tri} trials: "few trials convert" would not hold`);
    add(8, "medium", "conversion", F.id, "Few trials convert", `${conv} paid conversions from ${tri} trials in 30 days (${Math.round((conv / tri) * 100)}%).`);
  }
  add(20, "info", "event", H.id, "In-app event started: Winter sleep week", "Seen on the App Store until the end of the week.");
  alerts.sort((x, y) => (x.at < y.at ? 1 : -1));
}
// Weekly summaries of the last four full weeks. Their first line repeats the dates, which the page moves to the
// visitor's today: it is left out (the view prints the dates itself).
const weekly = [];
for (let k = 0; k < 4; k++) {
  const w = buildWeekly({ facts, ranks: null, alertsLog: alerts, today: daysBack(7 * k), existing: weekly, now: new Date(NOW - 7 * k * DAY).toISOString() });
  if (w) weekly.push({ ...w, text: w.text.split("\n").slice(1).join("\n") });
}

// Live events (RevenueCat webhook), the last 30 days. `ago`: seconds before the moment the page is opened.
const live = [];
for (const a of apps) {
  if (!a.products.length) continue;
  const rates = a.model === "Subscription"
    ? [["trial", a.trials / 30, 0], ["conversion", a.paid / 30, 1], ["renewal", (a.paid / 30) * 1.6, 1], ["subscription", (a.paid / 30) * 0.3, 1], ["cancellation", (a.trials / 30) * 0.3, 0]]
    : [["purchase", a.paid / 30, 1]];
  for (let day = 0; day < 30; day++) {
    for (const [kind, per, paid] of rates) {
      for (let k = whole(per * between(0.7, 1.3)); k > 0; k--) {
        const p = paid && a.model === "Subscription" && rnd() < 0.3 ? a.products[1] : a.products[0];
        const c = pickW(a.countries);
        live.push({ id: `ev${live.length + 1}`, ago: Math.round((day + rnd()) * 86400), kind, app: null, store: "APP_STORE", product: p.id, country: c, eur: paid ? Math.round(p.price * PROCEEDS * 100) / 100 : 0 });
      }
    }
  }
}
live.sort((x, y) => x.ago - y.ago);

// ---------- AdMob ----------
// Two apps show ads (Brineleaf, the free one, and Pantrova on iOS and Android), read by the real admobFacts from a fake
// AdMob API: impressions follow each app's downloads, earnings an eCPM per country (in USD, like AdMob is asked).
const ADS = [{ key: "brineleaf", per: 9, os: ["IOS"] }, { key: "pantrova", per: 2.5, os: ["IOS", "ANDROID"] }];
const ECPM = { US: 9, GB: 7, DE: 6.5, FR: 5.5, JP: 6, CA: 6, AU: 6.5, BR: 1.4, IN: 0.6, ES: 3.5, IT: 3.5, MX: 1.5, KR: 4 };
const adApps = ADS.flatMap((x) => { const a = apps.find((y) => y.key === x.key); return x.os.map((os) => ({ ...x, a, os, appId: `ca-app-pub-0000000000000000~${a.id}${os === "ANDROID" ? 2 : 1}` })); });
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  const json = (j) => new Response(JSON.stringify(j), { status: 200, headers: { "content-type": "application/json" } });
  if (u.startsWith("https://oauth2.googleapis.com/token")) return json({ access_token: "demo" });
  if (u.includes("/apps?")) return json({ apps: adApps.map((x) => ({ appId: x.appId, platform: x.os, linkedAppInfo: { appStoreId: x.os === "IOS" ? x.a.id : x.a.bundleId, displayName: x.a.name } })) });
  if (!u.includes("networkReport:generate")) throw new Error(`demo AdMob: unexpected ${u}`);
  const { startDate: s, endDate: e } = JSON.parse(init.body).reportSpec.dateRange;
  const day = (d) => `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
  const rows = [];
  for (let d = day(s); d <= day(e); d = iso(Date.parse(d) + DAY)) {
    for (const x of adApps) {
      const dl = sumDaily(x.a.id, "downloads", iso(Date.parse(d) - 30 * DAY), d); // users of the last month, roughly
      const imp = Math.round(dl * x.per * (x.os === "ANDROID" ? 0.6 : 1) * between(0.8, 1.2) * ([0, 6].includes(new Date(d).getUTCDay()) ? 1.15 : 1));
      for (const [cc, n] of spread(Math.min(imp, 4000), Object.entries(COUNTRIES))) {
        const k = imp > 4000 ? imp / 4000 : 1, i = Math.round(n * k), req = Math.round(i * between(1.05, 1.3));
        rows.push({ row: { dimensionValues: { DATE: { value: d.replaceAll("-", "") }, APP: { value: x.appId }, COUNTRY: { value: cc } },
          metricValues: { ESTIMATED_EARNINGS: { microsValue: String(Math.round(i * ECPM[cc] * between(0.7, 1.3) * 1000)) }, IMPRESSIONS: { integerValue: String(i) }, CLICKS: { integerValue: String(Math.round(i * between(0.005, 0.02))) }, AD_REQUESTS: { integerValue: String(req) }, MATCHED_REQUESTS: { integerValue: String(Math.round(req * between(0.85, 0.97))) } } } });
      }
    }
  }
  return json([{ header: { localizationSettings: { currencyCode: "USD" } } }, ...rows, { footer: { matchingRowCount: String(rows.length) } }]);
};
const rates = raw.rates || {};
facts.admob = await admobFacts({
  apps: facts.apps, from: facts.windowStart, toEUR: (v, cur) => (rates[cur] ? v / rates[cur] : 0),
  client: { id: "demo", secret: "demo" }, refreshToken: "demo", publisherId: "pub-0000000000000000",
  cache: { get: async () => null, put: async () => {} }, log: () => {}, today: new Date(NOW),
});
globalThis.fetch = realFetch;

// ---------- out ----------
mkdirSync(join(OUT, "icons"), { recursive: true });
const data = { note: "Upsideboard demo: seven made-up apps, made-up figures. Generated by scripts/demo-facts.mjs.", facts, alerts: { alerts, weekly }, ranks, targets, live };
const text = JSON.stringify(data);
writeFileSync(join(OUT, "data.json"), text);
for (const a of apps) {
  writeFileSync(join(OUT, "icons", `${a.key}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="hsl(${a.hue} 45% 46%)"/><text x="50" y="50" dy=".35em" text-anchor="middle" font-family="system-ui,sans-serif" font-size="52" font-weight="600" fill="#fff">${a.name[0]}</text></svg>\n`);
}
console.log(`data.json ${(text.length / 1024).toFixed(0)} kB, ${facts.daily.rows.length} daily rows, ${facts.byCountry.rows.length} country rows, ${alerts.length} alerts, ${weekly.length} weeks, ${rankRows.length} tracked terms, ${targetRows.length} targets, ${live.length} live events`);
for (const a of apps) console.log(`${a.name.padEnd(11)} 30d: ${sumDaily(a.id, "downloads", daysBack(30), daysBack(1))} dl, ${sumDaily(a.id, "trials", daysBack(30), daysBack(1))} trials, ${sumDaily(a.id, "conversions", daysBack(30), daysBack(1))} conv, ${Math.round(sumDaily(a.id, "revenue", daysBack(30), daysBack(1)))} EUR, ${sumDaily(a.id, "impressions", daysBack(30), daysBack(1))} imp`);
