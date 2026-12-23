// @ts-nocheck
// The MCP server's tools: read-only views of one account's figures, small enough for an assistant to read.
// Pure: no database, no network. The handler (operations.ts) passes a `store` that loads only the signed-in key
// owner's rows (and, for explore_keyword, asks Apple). The only relative import is the dashboard's Opportunities rules,
// a plain .js file that Node's type stripping, the server build and the browser all load as is.
import "../shared/opportunities.js";

const Opportunities = globalThis.Opportunities;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const r2 = (n) => Math.round(n * 100) / 100;

export const METRICS = ["impressions", "pageViews", "impressionsTotal", "pageViewsTotal", "downloads", "redownloads", "updates", "installs", "deletions", "sessions", "sessionSeconds", "activeDevices", "crashes", "revenue", "purchases", "trials", "conversions", "cancels", "refunds"];
const DEFAULT_METRICS = ["impressions", "pageViews", "downloads", "sessions", "crashes", "revenue", "trials", "conversions"];

// Breakdown name -> the facts table and its dimension column.
export const DIMENSIONS = {
  country: ["byCountry", "country"],
  source: ["bySource", "source"],
  device: ["byDevice", "device"],
  page_type: ["byPage", "pageType"],
  referrer: ["byReferrer", "referrer"],
  version: ["byVersion", "version"],
  product: ["byProduct", "product"],
  product_page: ["byProductPage", "page"],
};

const connectionArg = { type: "string", description: "Connection id from list_apps. Default: the first connection." };
const appArg = { type: "string", description: "App id or name from list_apps. Default: every app of the connection." };
const fromArg = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "First day, YYYY-MM-DD (UTC). Default: 27 days before `to`." };
const toArg = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "Last day, YYYY-MM-DD (UTC). Default: the latest day with sales data." };
const READ_ONLY = { readOnlyHint: true, openWorldHint: false };
// The dashboard's period presets (app.js PRESETS), with the labels its Opportunities view puts in the prompts.
const PERIODS = { "1d": "Last day", "7d": "Last 7 days", "30d": "Last 30 days", "90d": "Last 90 days", tw: "This week", lw: "Last week", tm: "This month", lm: "Last month", all: "All time" };
// The Explorer's storefronts (src/keywords/lookup.ts EXPLORE_COUNTRIES; the tests check they match). China stays out.
// The page compares up to 10; Apple is asked about 3 s apart for every account, so the tool stops at 5 to answer
// well within the proxy's 60-second limit.
const EXPLORE_MAX = 5;
export const EXPLORE_COUNTRIES = ["US", "JP", "GB", "DE", "FR", "CA", "AU", "KR", "IT", "ES", "BR", "MX", "IN", "NL", "CH", "SE", "BE", "AT", "IE", "NZ", "SG", "TW", "HK", "SA", "AE", "TR", "ID", "PL", "NO", "DK", "FI", "PT"];

export const TOOLS = [
  {
    name: "list_apps",
    title: "List apps",
    description:
      "Lists the store connections of this Upsideboard account and the apps in each: ids, names, business model, current subscribers and trials, world rating, and how fresh the data is. Call this first: the other tools take its ids.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { title: "List apps", ...READ_ONLY },
  },
  {
    name: "get_metrics",
    title: "Metrics over time",
    description:
      "App Store figures by day, week, month or for the whole period: impressions, product page views, first-time downloads, sessions, crashes, proceeds (revenue, in the connection's currency), purchases, trials, trial conversions, cancellations, refunds and more. Up to 6 months back.",
    inputSchema: {
      type: "object",
      properties: {
        connection_id: connectionArg,
        app: appArg,
        metrics: { type: "array", items: { type: "string", enum: METRICS }, description: `Default: ${DEFAULT_METRICS.join(", ")}.` },
        from: fromArg,
        to: toArg,
        interval: { type: "string", enum: ["day", "week", "month", "total"], description: "Default: week (weeks start on Monday)." },
        by_app: { type: "boolean", description: "One row per app and period instead of the apps added together. Default: false." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Metrics over time", ...READ_ONLY },
  },
  {
    name: "get_breakdown",
    title: "Breakdown",
    description:
      "Splits one metric over a period by country, traffic source, device, page type, referrer, app version, in-app product or product page, largest first, with each value's share. Use it to find where a funnel leaks or grows.",
    inputSchema: {
      type: "object",
      properties: {
        dimension: { type: "string", enum: Object.keys(DIMENSIONS) },
        metric: { type: "string", description: "A metric the dimension has, e.g. downloads, impressions, pageViews, revenue, trials, sessions, crashes. Default: downloads (revenue for product)." },
        connection_id: connectionArg,
        app: appArg,
        from: fromArg,
        to: toArg,
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Rows returned. Default: 20." },
      },
      required: ["dimension"],
      additionalProperties: false,
    },
    annotations: { title: "Breakdown", ...READ_ONLY },
  },
  {
    name: "get_alerts",
    title: "Alerts and weekly summaries",
    description:
      "What Upsideboard flagged after each sync: download spikes and drops, rating moves, crash rises, ranking moves, revenue gaps, ranked by level (high, medium, good, info), plus the latest weekly summaries.",
    inputSchema: {
      type: "object",
      properties: {
        connection_id: connectionArg,
        level: { type: "string", enum: ["high", "medium", "good", "info"], description: "Only alerts of this level." },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "Alerts returned, newest first. Default: 50." },
        weeks: { type: "integer", minimum: 0, maximum: 12, description: "Weekly summaries returned. Default: 2." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Alerts and weekly summaries", ...READ_ONLY },
  },
  {
    name: "get_live_events",
    title: "Live purchases",
    description:
      "Real-time purchases from the RevenueCat webhook (production only): trials, new subscriptions, conversions, renewals, cancellations, refunds, with estimated proceeds in EUR, and counts by kind. Empty until the webhook is set up in Upsideboard.",
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "integer", minimum: 1, maximum: 30, description: "How far back. Default: 7." },
        limit: { type: "integer", minimum: 0, maximum: 200, description: "Events listed, newest first. Default: 50." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Live purchases", ...READ_ONLY },
  },
  {
    name: "get_opportunities",
    title: "Opportunities",
    description:
      "The dashboard's Opportunities list: for each app, what would bring the most downloads or revenue over a period (search taps, product page conversion, trials, trial-to-paid, silent or promising countries, ratings, custom product pages, deletions, crashes, momentum, keywords to take, rankings near the top 10 or lost), biggest first. Each item has the figure that shows it, the next step, an estimated gain when one can be computed, and a ready-to-paste prompt for the app's work session. When one app is asked, also one prompt for all its items. Same items, figures and wording as the page.",
    inputSchema: {
      type: "object",
      properties: {
        connection_id: connectionArg,
        app: appArg,
        period: { type: "string", enum: Object.keys(PERIODS), description: "A period as the dashboard offers it: 1d, 7d, 30d, 90d (last N days), tw / lw (this / last week), tm / lm (this / last month), all. Default: 30d. Ignored when from or to is given." },
        from: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "First day of a custom period, YYYY-MM-DD (UTC)." },
        to: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "Last day of a custom period, YYYY-MM-DD (UTC). Default: the latest day with data." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Opportunities", ...READ_ONLY },
  },
  {
    name: "get_keyword_opportunities",
    title: "Keyword opportunities",
    description:
      "The search terms each app can still win, per country, best expected gain first: popularity, competition, current rank, where to put the term (start of the name, subtitle or keyword field), the action and a ready-to-paste prompt. Also lists the terms set aside and why (already in the name or subtitle, another app's brand, off topic, country not served, too contested, held by Apple apps, already in the top 3). Same list as the Keyword opportunities panel. When one app is asked, also one prompt for all its terms.",
    inputSchema: {
      type: "object",
      properties: {
        app: { type: "string", description: "App id or name from list_apps. Default: every app." },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Terms per app. Default: 6, as on the page." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Keyword opportunities", ...READ_ONLY },
  },
  {
    name: "get_keyword_rankings",
    title: "Tracked keyword rankings",
    description:
      "Where each app ranks in App Store search for its tracked terms, per country, checked daily: today's rank, the rank 7 days ago, the places gained or lost, the best rank, the move over 30 days, and whether the rank swings too much to trust. With a summary (terms in the top 10, from 11 to 50, not ranked, up and down over 7 days).",
    inputSchema: {
      type: "object",
      properties: {
        app: { type: "string", description: "App id or name from list_apps. Default: every app." },
        country: { type: "string", description: "Two-letter storefront code, e.g. US. Default: every country." },
        filter: { type: "string", enum: ["all", "top10", "mid", "far", "moving"], description: "all, top10 (ranks 1 to 10), mid (11 to 50), far (beyond 50 or not ranked), moving (rank changed over 7 days). Default: all." },
        term: { type: "string", description: "Only terms containing this text." },
        history: { type: "boolean", description: "Add each term's daily ranks over the last 30 days. Default: false." },
        limit: { type: "integer", minimum: 1, maximum: 300, description: "Rows returned, best rank first. Default: 50." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Tracked keyword rankings", ...READ_ONLY },
  },
  {
    name: "get_keyword_targets",
    title: "Terms to aim for",
    description:
      "The most frequent App Store searches in each app's niche and countries (Apple Ads Search Term Popularity, renewed weekly), with popularity out of 100, how many of the top 25 apps start their name with the term, the #1 app and its ratings, your rank and a verdict: Target (little competition), Possible, Hard, Brand (the name of an app) or To check (a word outside the app's niche). Needs an Apple Ads key on a connection.",
    inputSchema: {
      type: "object",
      properties: {
        app: { type: "string", description: "App id or name from list_apps. Default: every app." },
        country: { type: "string", description: "Two-letter storefront code, e.g. US. Default: every country." },
        verdict: { type: "string", enum: ["top", "Target", "Possible", "Hard", "Brand", "To check", "all"], description: "top = Target and Possible (the page's default). Default: top." },
        term: { type: "string", description: "Only terms containing this text." },
        limit: { type: "integer", minimum: 1, maximum: 300, description: "Rows returned, most popular first. Default: 50." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Terms to aim for", ...READ_ONLY },
  },
  {
    name: "explore_keyword",
    title: "Explore a keyword",
    description:
      "The Explorer: any search term compared across up to 5 App Store countries, looked up live. For each country: popularity out of 100 (with an Apple Ads key), a verdict (winnable, hard, avoid), how many of the first 25 names start with the term, the #1 app and its ratings, a difficulty score, where your apps rank, the first ten apps, the App Store's suggestions and related searches. Slower than the other tools (Apple is asked a few seconds apart): look up one term at a time, as calls made in parallel wait in line. A popularity of 5 is Apple's lowest value and means too few searches to measure. Limited to 120 lookups a minute.",
    inputSchema: {
      type: "object",
      properties: {
        term: { type: "string", minLength: 2, maxLength: 60, description: "The search term, 2 to 60 characters." },
        countries: { type: "array", items: { type: "string", enum: EXPLORE_COUNTRIES }, minItems: 1, maxItems: EXPLORE_MAX, description: `Storefronts to compare, at most ${EXPLORE_MAX} (China is not offered). Default: US.` },
      },
      required: ["term"],
      additionalProperties: false,
    },
    annotations: { title: "Explore a keyword", readOnlyHint: true, openWorldHint: true },
  },
];

// A wrong argument: reported to the assistant as a tool error (isError), so it can correct the call.
export class ToolError extends Error {}

const int = (v, def, min, max, name) => {
  if (v === undefined || v === null) return def;
  if (!Number.isInteger(v) || v < min || v > max) throw new ToolError(`${name} must be a whole number from ${min} to ${max}.`);
  return v;
};
const str = (v, name) => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new ToolError(`${name} must be a string.`);
  return v;
};
const day = (v, name) => {
  const s = str(v, name);
  if (s !== undefined && (!DAY.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`)))) throw new ToolError(`${name} must be a date like 2026-12-01.`);
  return s;
};

// Packed facts table ({ cols, rows }) -> index of each column.
function tableOf(facts, name) {
  const t = facts?.[name];
  const cols = Array.isArray(t?.cols) ? t.cols : [];
  const rows = Array.isArray(t?.rows) ? t.rows : [];
  return { cols, rows, ix: Object.fromEntries(cols.map((c, i) => [c, i])) };
}

async function pickFacts(store, connectionId) {
  const id = str(connectionId, "connection_id");
  const conns = await store.connections();
  if (!conns.length) throw new ToolError("This account has no store connection yet. Add one on the Connections page of Upsideboard.");
  const conn = id ? conns.find((c) => c.id === id) : conns[0];
  if (!conn) throw new ToolError(`Unknown connection_id. Known: ${conns.map((c) => c.id).join(", ")}.`);
  const facts = await store.facts(conn.id);
  if (!facts) throw new ToolError(`The connection "${conn.label}" has no figures yet: its first sync is still running (status ${conn.status}).`);
  return { conn, facts };
}

function pickApps(facts, app) {
  const apps = Array.isArray(facts.apps) ? facts.apps : [];
  const q = str(app, "app");
  if (q === undefined) return { ids: null, apps };
  const lc = q.trim().toLowerCase();
  const hit = apps.filter((a) => String(a.id) === q.trim() || String(a.name ?? "").toLowerCase() === lc || String(a.storeName ?? "").toLowerCase() === lc);
  const found = hit.length ? hit : apps.filter((a) => String(a.name ?? "").toLowerCase().includes(lc) || String(a.storeName ?? "").toLowerCase().includes(lc));
  if (found.length !== 1) {
    const known = apps.map((a) => `${a.name} (${a.id})`).join(", ") || "none";
    throw new ToolError(found.length ? `"${q}" matches several apps: ${found.map((a) => `${a.name} (${a.id})`).join(", ")}. Use the id.` : `Unknown app "${q}". Apps: ${known}.`);
  }
  return { ids: new Set([String(found[0].id)]), apps: found };
}

function period(facts, from, to) {
  const end = day(to, "to") ?? facts.latestSalesDate ?? facts.latestAnalyticsDate ?? new Date().toISOString().slice(0, 10);
  const start = day(from, "from") ?? addDays(end, -27);
  if (start > end) throw new ToolError("from is after to.");
  return { start, end };
}

function bucket(date, interval) {
  if (interval === "day") return date;
  if (interval === "month") return date.slice(0, 7);
  if (interval === "total") return "total";
  const dow = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  return addDays(date, -dow);
}

const appName = (apps) => Object.fromEntries(apps.map((a) => [String(a.id), a.name ?? a.storeName ?? String(a.id)]));

async function listApps(_args, store) {
  const conns = await store.connections();
  const out = [];
  for (const c of conns) {
    const f = await store.facts(c.id);
    out.push({
      connection_id: c.id,
      label: c.label,
      provider: c.provider,
      status: c.status,
      last_sync_at: c.lastSyncAt ?? null,
      google_play: !!c.hasPlay,
      latest_sales_date: f?.latestSalesDate ?? null,
      latest_analytics_date: f?.latestAnalyticsDate ?? null,
      data_from: f?.windowStart ?? null,
      currency: f?.currency ?? null,
      apps: (Array.isArray(f?.apps) ? f.apps : []).map((a) => ({
        id: String(a.id),
        name: a.name ?? null,
        store_name: a.storeName ?? null,
        bundle_id: a.bundleId ?? null,
        model: a.model ?? null,
        subscribers: a.subscribers ?? 0,
        active_trials: a.activeTrials ?? 0,
        rating: a.ratingWorld?.rating ?? null,
        rating_count: a.ratingWorld?.count ?? 0,
      })),
    });
  }
  return { connections: out, note: conns.length ? undefined : "No store connection yet: add one on the Connections page of Upsideboard." };
}

async function getMetrics(args, store) {
  const { conn, facts } = await pickFacts(store, args.connection_id);
  const { ids, apps } = pickApps(facts, args.app);
  const { start, end } = period(facts, args.from, args.to);
  const interval = args.interval ?? "week";
  if (!["day", "week", "month", "total"].includes(interval)) throw new ToolError("interval must be day, week, month or total.");
  let metrics = args.metrics ?? DEFAULT_METRICS;
  if (!Array.isArray(metrics) || !metrics.length) throw new ToolError("metrics must be a non-empty list.");
  const bad = metrics.filter((m) => !METRICS.includes(m));
  if (bad.length) throw new ToolError(`Unknown metric ${bad.join(", ")}. Known: ${METRICS.join(", ")}.`);
  metrics = [...new Set(metrics)];
  const byApp = args.by_app === true;
  const t = tableOf(facts, "daily");
  const names = appName(apps);
  const sums = new Map();
  for (const r of t.rows) {
    const date = r[t.ix.date], app = String(r[t.ix.app]);
    if (date < start || date > end || (ids && !ids.has(app))) continue;
    const key = `${bucket(date, interval)}\u0001${byApp ? app : ""}`;
    let s = sums.get(key);
    if (!s) sums.set(key, (s = Object.fromEntries(metrics.map((m) => [m, 0]))));
    for (const m of metrics) if (t.ix[m] !== undefined) s[m] += Number(r[t.ix[m]]) || 0;
  }
  const rows = [...sums.entries()]
    .map(([k, s]) => {
      const [p, app] = k.split("\u0001");
      return { period: p, ...(byApp ? { app, app_name: names[app] ?? app } : {}), ...Object.fromEntries(metrics.map((m) => [m, r2(s[m])])) };
    })
    .sort((a, b) => (a.period < b.period ? -1 : a.period > b.period ? 1 : String(a.app ?? "").localeCompare(String(b.app ?? ""))));
  const MAX = 400;
  return {
    connection_id: conn.id,
    currency: facts.currency ?? null,
    from: start,
    to: end,
    interval,
    apps: ids ? [...ids] : "all",
    rows: rows.slice(-MAX),
    truncated: rows.length > MAX ? `Only the last ${MAX} of ${rows.length} rows: use a longer interval or a shorter period.` : undefined,
    notes: "downloads are first-time downloads; revenue is proceeds in the connection's currency; impressions and pageViews count unique devices.",
  };
}

async function getBreakdown(args, store) {
  const dim = str(args.dimension, "dimension");
  if (!dim || !DIMENSIONS[dim]) throw new ToolError(`dimension must be one of ${Object.keys(DIMENSIONS).join(", ")}.`);
  const { conn, facts } = await pickFacts(store, args.connection_id);
  const { ids, apps } = pickApps(facts, args.app);
  const { start, end } = period(facts, args.from, args.to);
  const limit = int(args.limit, 20, 1, 100, "limit");
  const [tableName, col] = DIMENSIONS[dim];
  const t = tableOf(facts, tableName);
  const keyCols = new Set(["date", "app", col, "source"]);
  const available = t.cols.filter((c) => !keyCols.has(c));
  const metric = str(args.metric, "metric") ?? (dim === "product" ? "revenue" : available.includes("downloads") ? "downloads" : available[0]);
  if (!available.includes(metric)) throw new ToolError(`The ${dim} breakdown has no ${metric}. It has: ${available.join(", ") || "nothing yet"}.`);
  const sums = new Map();
  let total = 0;
  for (const r of t.rows) {
    const date = r[t.ix.date], app = String(r[t.ix.app]);
    if (date < start || date > end || (ids && !ids.has(app))) continue;
    // Referrers are listed under their source: "Web referrer / example.com".
    const value = dim === "referrer" && t.ix.source !== undefined ? `${r[t.ix.source]} / ${r[t.ix[col]]}` : String(r[t.ix[col]]);
    const v = Number(r[t.ix[metric]]) || 0;
    sums.set(value, (sums.get(value) ?? 0) + v);
    total += v;
  }
  const rows = [...sums.entries()]
    .filter(([, v]) => v !== 0)
    .sort((a, b) => b[1] - a[1])
    .map(([value, v]) => ({ value, [metric]: r2(v), share_pct: total ? r2((v / total) * 100) : null }));
  return {
    connection_id: conn.id,
    dimension: dim,
    metric,
    currency: metric === "revenue" ? facts.currency ?? null : undefined,
    from: start,
    to: end,
    apps: ids ? [...ids] : "all",
    total: r2(total),
    rows: rows.slice(0, limit),
    more: rows.length > limit ? rows.length - limit : undefined,
  };
}

async function getAlerts(args, store) {
  const { conn } = await pickFacts(store, args.connection_id);
  const level = str(args.level, "level");
  if (level !== undefined && !["high", "medium", "good", "info"].includes(level)) throw new ToolError("level must be high, medium, good or info.");
  const limit = int(args.limit, 50, 1, 200, "limit");
  const weeks = int(args.weeks, 2, 0, 12, "weeks");
  const { alerts, weekly } = await store.alerts(conn.id);
  const list = (Array.isArray(alerts) ? alerts : [])
    .filter((a) => !level || a.level === level)
    .sort((a, b) => String(b.at ?? b.day ?? "").localeCompare(String(a.at ?? a.day ?? "")))
    .slice(0, limit)
    .map((a) => ({ day: a.day ?? null, level: a.level, kind: a.kind, app: a.app ?? null, title: a.title, text: a.text }));
  const weeksOut = (Array.isArray(weekly) ? weekly : []).slice(0, weeks).map((w) => ({ start: w.start, end: w.end, totals: w.totals, text: w.text }));
  return {
    connection_id: conn.id,
    alerts: list,
    weekly: weeksOut,
    note: list.length || weeksOut.length ? undefined : "No alerts yet: they start after the second sync (the first one records the baseline).",
  };
}

async function getLiveEvents(args, store) {
  const days = int(args.days, 7, 1, 30, "days");
  const limit = int(args.limit, 50, 0, 200, "limit");
  const live = await store.live(days);
  if (!live) return { enabled: false, note: "The RevenueCat webhook is not set up: create it on the Live page of Upsideboard, then paste it in RevenueCat." };
  const byKind = {};
  let eur = 0;
  for (const e of live.events) {
    const k = (byKind[e.kind] ??= { count: 0, eur: 0 });
    k.count++;
    k.eur = r2(k.eur + (Number(e.eur) || 0));
    eur += Number(e.eur) || 0;
  }
  return {
    enabled: true,
    days,
    last_event_at: live.events[0]?.at ?? null,
    total_events: live.events.length,
    estimated_proceeds_eur: r2(eur),
    by_kind: byKind,
    events: live.events.slice(0, limit).map((e) => ({ at: e.at, kind: e.kind, product: e.product, store: e.store, country: e.country, eur: e.eur })),
  };
}

// ---------- growth: opportunities, keyword rankings, terms to aim for, the Explorer ----------
// The rules and their wording are the dashboard's own (src/shared/opportunities.js). What follows builds their input
// the way the dashboard's app.js does (opportunities(), agg(), range(), kwInputs(), rkRow()), on the same facts and
// keyword files, with the dashboard's number, percent and country formats: keep the two in step.

const nfEn = new Intl.NumberFormat("en-US");
const nf1En = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const pctEn = (v, d = 1) => (v == null || !isFinite(v) ? "—" : new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: d }).format(v));
const regionName = (() => {
  try {
    const dn = new Intl.DisplayNames(["en"], { type: "region" });
    return (c) => {
      try {
        return dn.of(c) || c;
      } catch {
        return c;
      }
    };
  } catch {
    return (c) => c;
  }
})();
const DASH_FMT = { nf: (v) => nfEn.format(v), dec: (v) => nf1En.format(v), pct: pctEn, region: regionName };
const dayFmt = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC" });
const longDay = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { day: "numeric", month: "long", timeZone: "UTC" });
const weekStart = (d) => addDays(d, -((new Date(d + "T12:00:00Z").getUTCDay() + 6) % 7)); // Monday

// The facts tables as app.js unpacks them: App Store, Google Play twins (p:) and AdMob (a:).
function dashTables(F) {
  const unpack = (t) => ({ cols: t.cols, idx: Object.fromEntries(t.cols.map((c, i) => [c, i])), rows: t.rows });
  const T = {};
  for (const k of ["daily", "bySource", "byCountry", "byDevice", "byPage", "byReferrer", "byVersion", "byProduct", "byProductPage"]) if (F[k]?.cols && F[k]?.rows) T[k] = unpack(F[k]);
  if (F.admob) for (const k of ["daily", "byCountry"]) if (F.admob[k]?.rows?.length && F.admob[k].cols?.includes("adRevenue")) T[`a:${k}`] = unpack(F.admob[k]);
  if (F.play) for (const k of ["daily", "byCountry", "bySource", "byDevice", "byVersion", "byProduct", "ratings", "vitals"]) if (F.play[k]?.rows?.length) T[`p:${k}`] = unpack(F.play[k]);
  return T;
}

// app.js setUsageLast(), for the impressions and page views report: the last day Apple has published it. A report with
// nothing on the newest App Analytics days, in any app, but figures within the 3 days before, is not out yet for them.
function viewsUntil(F) {
  const top = F.latestAnalyticsDate, cols = F.daily?.cols;
  if (!top || !cols) return top || null;
  const from = addDays(top, -3), di = cols.indexOf("date");
  const at = [...VIEW_METRICS].map((m) => cols.indexOf(m)).filter((i) => i >= 0);
  let last = "";
  for (const r of F.daily.rows) if (r[di] > last && r[di] >= from && r[di] <= top && at.some((i) => r[i] > 0)) last = r[di];
  return last || top;
}

// app.js bounds() and range(): the period, the one before it, and the days whose sales report is not out yet.
function dashRange(F, args) {
  const rows = F.daily?.rows || [];
  const s = F.latestSalesDate, dl = F.latestDownloadsDate;
  const last = (s && dl ? (dl > s ? dl : s) : s || dl) || rows.reduce((m, r) => (r[0] > m ? r[0] : m), "");
  const first = rows.reduce((m, r) => (r[0] < m ? r[0] : m), last);
  if (!last) throw new ToolError("This connection has no daily figures yet.");
  const from = day(args.from, "from"), to = day(args.to, "to");
  const custom = from !== undefined || to !== undefined;
  const p = custom ? "" : str(args.period, "period") ?? "30d";
  if (p && !PERIODS[p]) throw new ToolError(`period must be one of ${Object.keys(PERIODS).join(", ")}.`);
  let start, end = last;
  if (!p) { start = from ?? addDays(to ?? last, -29); end = to ?? last; }
  else if (p === "all") start = first;
  else if (p === "tw") start = weekStart(last);
  else if (p === "lw") { start = addDays(weekStart(last), -7); end = addDays(start, 6); }
  else if (p === "tm") start = `${last.slice(0, 7)}-01`;
  else if (p === "lm") { end = addDays(`${last.slice(0, 7)}-01`, -1); start = `${end.slice(0, 7)}-01`; }
  else start = addDays(last, -(parseInt(p, 10) - 1));
  if (end > last) end = last;
  if (start > end) start = end;
  if (start < first && p !== "all" && !/^\d+d$/.test(p)) start = first > end ? end : first;
  const n = Math.round((Date.parse(end) - Date.parse(start)) / 864e5) + 1;
  const pStart = addDays(start, -n), pEnd = addDays(start, -1);
  const gap = F.latestSalesDate && end > F.latestSalesDate ? Math.round((Date.parse(end) - Date.parse(F.latestSalesDate)) / 864e5) : 0;
  const salesCut = gap ? new Map([[end, F.latestSalesDate], [pEnd, addDays(pEnd, -gap)]]) : null;
  const views = viewsUntil(F), vGap = views && end > views ? Math.min(n, Math.round((Date.parse(end) - Date.parse(views)) / 864e5)) : 0;
  const viewsCut = vGap ? new Map([[end, addDays(end, -vGap)], [pEnd, addDays(pEnd, -vGap)]]) : null;
  const label = p ? PERIODS[p] : start === end ? longDay(start) : `${dayFmt(start)} – ${dayFmt(end)}`;
  return { start, end, pStart, pEnd, days: n, salesGap: gap, salesCut, viewsCut, viewsNone: vGap === n, viewsUntil: vGap ? views : end, label };
}

// app.js agg() with the platform switch on "All" (the Opportunities view ignores it): sums a table over [a, b] for one
// app, grouped by a key function or not grouped. Sales figures, impressions and page views stop at the last day Apple
// published them; salesDownloads and viewDownloads count the downloads of those same days, for the rates.
const KEY_COLS = ["date", "app", "os", "source", "country", "device", "pageType", "referrer", "version", "product", "page"];
const SALES_METRICS = new Set(["revenue", "purchases", "trials", "conversions", "cancels", "refunds"]);
const VIEW_METRICS = new Set(["impressions", "pageViews", "impressionsTotal", "pageViewsTotal"]);
function makeAgg(T, salesCut, viewsCut) {
  const salesEnd = (b) => salesCut?.get(b) ?? b, viewsEnd = (b) => viewsCut?.get(b) ?? b;
  return function agg(name, a, b, app, keyFn = null) {
    const ts = [T[name], T[`p:${name}`], T[`a:${name}`]].filter(Boolean);
    const base = [...new Set(ts.flatMap((t) => t.cols.filter((c) => !KEY_COLS.includes(c))))];
    const playCols = T[`p:${name}`] ? T[`p:${name}`].cols.filter((c) => !KEY_COLS.includes(c)) : [];
    const metrics = [...base, ...playCols.map((m) => `android_${m}`), ...(base.includes("downloads") ? ["salesDownloads", "viewDownloads"] : [])];
    const out = new Map();
    for (const t of ts) {
      const i = t.idx, own = base.filter((m) => m in i), play = t === T[`p:${name}`];
      const sEnd = salesEnd(b), vEnd = viewsEnd(b);
      for (const r of t.rows) {
        const d = r[i.date];
        if (d < a || d > b) continue;
        if (app && r[i.app] !== app) continue;
        const k = keyFn ? keyFn(r, i) : "_";
        let o = out.get(k);
        if (!o) { o = Object.fromEntries(metrics.map((m) => [m, 0])); out.set(k, o); }
        for (const m of own) { if ((d > sEnd && SALES_METRICS.has(m)) || (d > vEnd && VIEW_METRICS.has(m))) continue; o[m] += r[i[m]] || 0; if (play) o[`android_${m}`] += r[i[m]] || 0; }
        if ("downloads" in i && d <= sEnd) o.salesDownloads += r[i.downloads] || 0;
        if ("downloads" in i && d <= vEnd) o.viewDownloads += r[i.downloads] || 0;
      }
    }
    return keyFn ? out : out.get("_") || Object.fromEntries(metrics.map((m) => [m, 0]));
  };
}

// app.js rkRow(): one tracked term with its latest rank, the one a week before, the best one and its last 30 days.
function rankTools(RK) {
  const depth = RK?.depth || 200;
  const eff = (v) => (v === 0 ? depth + 1 : v);
  const first = (RK?.rows || []).reduce((m, r) => (r.ranks?.[0]?.[0] < m ? r.ranks[0][0] : m), "9999-12-31");
  const med = (ranks, i) => { if (i < 0) return null; const s = ranks.slice(Math.max(0, i - 2), i + 1).map((x) => eff(x[1])).sort((a, b) => a - b); const m = s[Math.floor((s.length - 1) / 2)]; return m > depth ? 0 : m; };
  function rkRow(r) {
    const ranks = r.ranks || [];
    const [lastDay, cur] = ranks[ranks.length - 1] || [null, null];
    const before = lastDay ? [...ranks].reverse().find(([d]) => d <= addDays(lastDay, -7)) : null;
    const found = ranks.map((x) => x[1]).filter((v) => v > 0);
    const last30 = lastDay ? ranks.filter(([d]) => d > addDays(lastDay, -30)) : [];
    return {
      ...r, ranks, key: `${r.appId}|${r.country}|${r.term}`, cur, pos: eff(cur), lastDay,
      weekAgo: before ? before[1] : null,
      change: before ? eff(before[1]) - eff(cur) : null,
      best: found.length ? Math.min(...found) : null,
      curMed: med(ranks, ranks.length - 1),
      weekAgoMed: before ? med(ranks, ranks.indexOf(before)) : null,
      last30, trend30: last30.length > 1 ? eff(last30[0][1]) - eff(cur) : 0,
      entered: !!before && before[1] === 0 && cur > 0, left: !!before && before[1] > 0 && cur === 0,
      isNew: !before && !!lastDay && first <= addDays(lastDay, -7),
    };
  }
  const tracked = () => (RK?.rows || []).filter((x) => x.tracked && x.ranks?.length).map(rkRow);
  return { depth, rkRow, tracked };
}

// app.js kwInputs(): what the keyword rules need for one app. Keyword rows written before the topic and brand checks
// (rules < 3) are left out until the next weekly run rewrites them.
function kwInputs(id, KW, RK, rk) {
  const sid = String(id);
  return {
    kw: (KW?.rules >= 3 ? KW.rows || [] : []).filter((k) => String(k.appId) === sid),
    kwListed: KW?.rules >= 3,
    ranks: (RK?.rows || []).filter((x) => x.tracked && x.ranks?.length && String(x.appId) === sid).map(rk.rkRow),
    only: (RK?.markets || KW?.markets || {})[sid] || null,
    listings: RK?.listings?.[sid] || null,
  };
}

// The keyword files as the dashboard holds them: KW is null while the first list is still being computed.
async function keywordFiles(store) {
  const [rk, kw] = await Promise.all([store.ranks(), store.targets()]);
  const pending = !!kw?.pending;
  return { RK: rk || null, KW: pending ? null : kw || null, kwPending: pending };
}

// What app.js opportunities(r) gathers for each app in scope.
function opportunityInputs(F, T, r, apps, KW, RK, rk) {
  const agg = makeAgg(T, r.salesCut, r.viewsCut);
  const firstDay = new Map();
  if (T.daily) for (const row of T.daily.rows) { const id = row[T.daily.idx.app], d = row[T.daily.idx.date]; if (!firstDay.has(id) || d < firstDay.get(id)) firstDay.set(id, d); }
  return apps.map((a) => {
    const by = (name, from, to, col) => (T[name] ? agg(name, from, to, a.id, (row, i) => row[i[col]]) : new Map());
    const sc = by("bySource", r.start, r.end, "source"), sp = by("bySource", r.pStart, r.pEnd, "source");
    const S = F.store?.[a.id];
    const pUntil = F.pagesCoverage?.[a.id]?.until || F.pagesDataUntil || null;
    const pEnd = pUntil && pUntil < r.end ? pUntil : r.end;
    const pDays = pUntil ? Math.round((Date.parse(pEnd) - Date.parse(r.start)) / 864e5) + 1 : 0;
    const covered = S?.pages?.length && T.byProductPage && pDays >= 14;
    return {
      id: a.id, name: a.name, model: a.model, live: !!a.icon, ratings: a.ratings,
      cur: agg("daily", r.start, r.end, a.id), prev: agg("daily", r.pStart, r.pEnd, a.id),
      prevCovered: firstDay.has(a.id) && firstDay.get(a.id) <= r.pStart,
      viewDays: F.latestAnalyticsDate ? Math.max(0, Math.round((Date.parse(F.latestAnalyticsDate < r.end ? F.latestAnalyticsDate : r.end) - Date.parse(firstDay.get(a.id) > r.start ? firstDay.get(a.id) : r.start)) / 864e5) + 1) : 0,
      countries: [...by("byCountry", r.start, r.end, "country")].map(([cc, x]) => ({ cc, ...x })),
      downloads7: F.latestSalesDate && T.byCountry ? Object.fromEntries([...by("byCountry", addDays(F.latestSalesDate, -6), F.latestSalesDate, "country")].map(([cc, x]) => [cc, x.downloads || 0])) : null,
      sources: [...new Set([...sc.keys(), ...sp.keys()])].map((name) => ({ name, cur: sc.get(name)?.downloads || 0, prev: sp.get(name)?.downloads || 0 })),
      pages: S?.pages || [],
      pageImpressions: covered ? Object.fromEntries([...by("byProductPage", r.start, pEnd, "page")].map(([k, x]) => [k, x.impressions])) : null,
      pageWindow: covered ? { from: r.start, to: pEnd, days: pDays } : null,
      ...kwInputs(a.id, KW, RK, rk),
    };
  });
}

const IMPACT_LABEL = { high: "High", medium: "Medium", watch: "To watch" };
const VIEW_LABEL = { acquisition: "Acquisition", store: "App Store page", keywords: "Keywords", countries: "Countries", revenue: "Monetization", engagement: "Engagement" };
const promptOf = (items, period) => Opportunities.prompt(items, { period, nf: DASH_FMT.nf });
const gainOut = (g) => (g ? { value: g.value, unit: g.unit, when: g.when, how: g.how } : null);

async function getOpportunities(args, store) {
  const { conn, facts } = await pickFacts(store, args.connection_id);
  const { ids } = pickApps(facts, args.app);
  const r = dashRange(facts, args);
  const { KW, RK, kwPending } = await keywordFiles(store);
  const rk = rankTools(RK);
  const T = dashTables(facts);
  const scoped = (Array.isArray(facts.apps) ? facts.apps : []).filter((a) => !ids || ids.has(String(a.id)));
  const inputs = opportunityInputs(facts, T, r, scoped, KW, RK, rk);
  const { apps, items } = Opportunities.compute({ apps: inputs, analytics: !!facts.latestAnalyticsDate && !r.viewsNone, depth: RK?.depth, fmt: DASH_FMT });
  const period = r.label.toLowerCase();
  const full = apps.filter((x) => x.items.length);
  const strong = items.filter((x) => x.impact === "high").length;
  const missing = [
    facts.latestAnalyticsDate ? (r.viewsNone ? "Apple has not published impressions for this period yet: search and the product page are not assessed." : "") : "Apple Analytics reports have not arrived yet: search and the product page are not assessed.",
    KW ? "" : kwPending ? "Keyword targets are still being computed." : "Keyword targets need an Apple Ads key (Connections page).",
    RK ? "" : "Rankings not collected yet.",
  ].filter(Boolean).join(" ");
  const model = Object.fromEntries(scoped.map((a) => [String(a.id), a.model ?? null]));
  return {
    connection_id: conn.id,
    period: { label: r.label, from: r.start, to: r.end, previous_from: r.pStart, previous_to: r.pEnd, sales_until: r.salesGap ? facts.latestSalesDate : r.end, views_until: facts.latestAnalyticsDate ? r.viewsUntil : null },
    summary: `${items.length ? `${nfEn.format(items.length)} open opportunit${items.length !== 1 ? "ies" : "y"} across ${nfEn.format(full.length)} app${full.length !== 1 ? "s" : ""}${strong ? `, ${nfEn.format(strong)} of them high impact` : ""}, ${period}.` : `No opportunities found, ${period}.`}${missing ? ` ${missing}` : ""}`,
    note: "Opportunities marked done or dismissed on the dashboard are remembered in that browser only, so every one is listed here.",
    apps: apps.map((x) => ({
      app_id: String(x.appId),
      app: x.app,
      model: model[String(x.appId)] ?? null,
      downloads: x.downloads,
      note: x.note ?? undefined,
      opportunities: x.items.map((o) => ({
        title: o.title,
        impact: IMPACT_LABEL[o.impact] ?? o.impact,
        level: o.level,
        kind: o.lever,
        evidence: o.evidence,
        action: o.action,
        estimated_gain: gainOut(o.gain),
        dashboard_view: VIEW_LABEL[o.view] ?? o.view,
        prompt: promptOf(o, period),
      })),
      // The page's "Copy all for this app": only when one app is asked, to keep the answer small.
      prompt_all: ids && x.items.length > 1 ? promptOf(x.items, period) : undefined,
    })),
  };
}

// The page writes the Opportunities view's period into these prompts too; the keyword list does not depend on it, so
// the tool uses the page's default.
const KW_PERIOD = PERIODS["30d"].toLowerCase();
const SET_ASIDE_MAX = 20;
const KW_WHERE = { name: "Start of name", subtitle: "Subtitle", keywords: "Keyword field", launch: "Name, at launch" };
async function getKeywordOpportunities(args, store) {
  const limit = int(args.limit, 6, 1, 50, "limit");
  const apps = await allApps(store);
  const scoped = pickFromList(apps, args.app);
  const one = args.app !== undefined && args.app !== null;
  const { KW, RK, kwPending } = await keywordFiles(store);
  if (!KW && !RK) return { apps: [], note: "Rankings not collected yet: the first pass runs within the hour after a key is added." };
  const rk = rankTools(RK);
  const per = scoped
    .map((a) => ({ a, ...Opportunities.keywordOpps({ id: a.id, name: a.name, live: !!a.icon, ...kwInputs(a.id, KW, RK, rk) }, { depth: RK?.depth, fmt: { nf: DASH_FMT.nf, region: regionName } }) }))
    .filter((x) => x.items.length || x.dropped.length)
    .sort((u, v) => (v.items[0]?.score ?? -1) - (u.items[0]?.score ?? -1));
  const total = per.reduce((t, x) => t + x.items.length, 0);
  const stale = KW && !(KW.rules >= 3);
  return {
    summary: `${total ? `${nfEn.format(total)} term${total !== 1 ? "s" : ""} to work on` : "No terms to work on for now"}, from the largest expected gain to the smallest. Set aside: terms already in the name or subtitle for that country, other apps' brands, off-topic terms, countries not served, terms that 5 or more top apps put at the start of their name, terms held by Apple apps.${stale ? " The keyword file predates these rules: only tracked terms count until the next daily run." : ""}${!KW && kwPending ? " Keyword targets are still being computed: only tracked terms count for now." : ""}`,
    apps: per.map((x) => ({
      app_id: String(x.a.id),
      app: x.a.name,
      terms_total: x.items.length,
      terms: x.items.slice(0, limit).map((o) => ({
        term: o.term,
        country: o.country,
        country_name: regionName(o.country),
        gain: o.gainLabel,
        score: o.score,
        rank: o.rank,
        rank_text: o.rank > 0 ? `#${nfEn.format(o.rank)}` : o.rank === 0 ? `outside top ${nfEn.format(RK?.depth || 200)}` : null,
        popularity: o.popularity,
        starts_with: o.startsWith,
        top1_name: o.top1Name,
        top1_ratings: o.top1Ratings,
        verdict: o.verdict,
        where: KW_WHERE[o.where] ?? o.where,
        evidence: o.evidence,
        action: o.action,
        prompt: promptOf(o, KW_PERIOD),
      })),
      prompt_all: one && x.items.length > 1 ? promptOf(x.items.slice(0, limit), KW_PERIOD) : undefined,
      set_aside: x.dropped.slice(0, SET_ASIDE_MAX).map((d) => ({ term: d.term, country: d.country, reason: d.reason })),
      set_aside_more: x.dropped.length > SET_ASIDE_MAX ? x.dropped.length - SET_ASIDE_MAX : undefined,
    })),
  };
}

// The apps of every connection (the keyword files cover all of them), first connection first, each id once.
async function allApps(store) {
  const seen = new Map();
  for (const c of await store.connections()) {
    const f = await store.facts(c.id);
    for (const a of Array.isArray(f?.apps) ? f.apps : []) if (!seen.has(String(a.id))) seen.set(String(a.id), a);
  }
  return [...seen.values()];
}
function pickFromList(apps, app) {
  if (app === undefined || app === null) return apps;
  return pickApps({ apps }, app).apps;
}
// An app filter for rows that carry appId: the ids of the matching apps, or null for every app.
async function appFilter(store, app) {
  if (app === undefined || app === null) return null;
  return new Set(pickFromList(await allApps(store), app).map((a) => String(a.id)));
}
const ccArg = (v) => {
  const c = str(v, "country");
  if (c === undefined) return undefined;
  if (!/^[A-Za-z]{2}$/.test(c.trim())) throw new ToolError("country must be a two-letter storefront code, e.g. US.");
  return c.trim().toUpperCase();
};
const termArg = (v) => {
  const t = str(v, "term");
  return t === undefined ? undefined : t.trim().toLowerCase();
};

const RK_SRC = { name: "App name", nextName: "Upcoming name", keyword: "Target keyword", manual: "Added manually" };
const RK_FILTERS = { all: () => true, top10: (x) => x.cur > 0 && x.cur <= 10, mid: (x) => x.cur > 10 && x.cur <= 50, far: (x) => x.cur === 0 || x.cur > 50, moving: (x) => !!x.change };
async function getKeywordRankings(args, store) {
  const filter = str(args.filter, "filter") ?? "all";
  if (!RK_FILTERS[filter]) throw new ToolError(`filter must be one of ${Object.keys(RK_FILTERS).join(", ")}.`);
  const limit = int(args.limit, 50, 1, 300, "limit");
  const country = ccArg(args.country), q = termArg(args.term);
  const ids = await appFilter(store, args.app);
  const RK = await store.ranks();
  if (!RK) return { rows: [], note: "Rankings not collected yet: the first pass runs within the hour after a key is added." };
  const rk = rankTools(RK);
  const depth = rk.depth;
  const text = (v) => (v == null ? null : v === 0 ? `not in top ${depth}` : `#${v}`);
  const rows = rk.tracked().filter((x) => (!ids || ids.has(String(x.appId))) && (!country || x.country === country) && (!q || x.term.includes(q)));
  const c = (f) => rows.filter(f).length;
  const compared = rows.some((x) => x.change != null);
  const list = rows.filter(RK_FILTERS[filter]).sort((u, v) => u.pos - v.pos || String(u.term).localeCompare(String(v.term)));
  return {
    last_day: RK.lastDay ?? null,
    depth,
    summary: {
      tracked_terms: rows.length,
      apps: new Set(rows.map((x) => String(x.appId))).size,
      countries: new Set(rows.map((x) => x.country)).size,
      top10: c(RK_FILTERS.top10),
      from_11_to_50: c(RK_FILTERS.mid),
      beyond_50: c((x) => x.cur > 50),
      not_ranked: c((x) => x.cur === 0),
      up_7_days: compared ? c((x) => x.change > 0) : null,
      down_7_days: compared ? c((x) => x.change < 0) : null,
    },
    rows: list.slice(0, limit).map((x) => ({
      app_id: String(x.appId),
      app: x.app,
      country: x.country,
      term: x.term,
      source: RK_SRC[x.source] ?? x.source ?? null,
      rank: x.cur,
      rank_text: text(x.cur),
      week_ago: x.weekAgo,
      week_ago_text: text(x.weekAgo),
      change_7_days: x.change,
      best: x.best,
      change_30_days: x.trend30,
      unstable: Opportunities.jumpy(x.ranks, depth),
      entered_top: x.entered || undefined,
      left_top: x.left || undefined,
      new: x.isNew || undefined,
      last_checked: x.lastDay,
      history: args.history === true ? x.last30.map(([d, v]) => ({ day: d, rank: v })) : undefined,
    })),
    more: list.length > limit ? list.length - limit : undefined,
    notes: `rank 0 means not in the first ${depth} results. change_7_days counts places gained (+) or lost (−) since the check 7 days before.`,
  };
}

const KW_VERDICTS = { top: (x) => x.verdict === "Target" || x.verdict === "Possible", Target: null, Possible: null, Hard: null, Brand: null, "To check": null, all: () => true };
const VERDICT_TXT = { Target: "Little competition on the name, and the top app is still small.", Possible: "Doable, but the spot is not empty.", Hard: "Many apps already carry this term, or the top app is well established.", Brand: "This is the name of an app: people are looking for that one.", "To check": "Contains a word outside the app niche: often a brand, an organization or a place.", Free: "No app shows up for this term." };
async function getKeywordTargets(args, store) {
  const verdict = str(args.verdict, "verdict") ?? "top";
  if (!(verdict in KW_VERDICTS)) throw new ToolError(`verdict must be one of ${Object.keys(KW_VERDICTS).join(", ")}.`);
  const limit = int(args.limit, 50, 1, 300, "limit");
  const country = ccArg(args.country), q = termArg(args.term);
  const ids = await appFilter(store, args.app);
  const kw = await store.targets();
  if (kw?.pending) return { pending: true, rows: [], note: "Apple Ads is connected and the first list of terms to aim for is still being computed in the background; it can take a few hours." };
  if (!kw) return { rows: [], note: "Terms to aim for need Apple Ads: add an Apple Ads key to a connection (Connections page). The first list takes a few hours, then it is renewed each week." };
  const test = KW_VERDICTS[verdict] || ((x) => x.verdict === verdict);
  const scoped = (kw.rows || []).filter((x) => (!ids || ids.has(String(x.appId))) && (!country || x.country === country) && (!q || String(x.term).includes(q)));
  const byVerdict = {};
  for (const x of scoped) byVerdict[x.verdict] = (byVerdict[x.verdict] ?? 0) + 1;
  const list = scoped.filter(test).sort((u, v) => (v.popularity ?? -1) - (u.popularity ?? -1));
  return {
    week: kw.week ? { from: kw.week.start, to: kw.week.end } : null,
    source: kw.week ? `Most frequent App Store searches (Apple Ads), week of ${longDay(kw.week.start)} to ${longDay(kw.week.end)}, in each app's niche.` : undefined,
    counts: { terms: scoped.length, by_verdict: byVerdict, open_targets: scoped.filter((x) => x.verdict === "Target" && x.ourRank == null).length },
    verdicts: VERDICT_TXT,
    rows: list.slice(0, limit).map((x) => ({
      app_id: String(x.appId),
      app: x.app,
      country: x.country,
      term: x.term,
      category: x.genre ?? null,
      rank_in_category: x.rankInGenre ?? null,
      popularity: x.popularity ?? null,
      names_starting_with_term: x.startsWith ?? null,
      top1_name: x.top1Name ?? null,
      top1_ratings: x.top1Ratings ?? null,
      your_rank: x.ourRank ?? null,
      your_rank_text: x.ourRank == null ? "not in top 200" : `#${x.ourRank}`,
      verdict: x.verdict,
      outside_niche_word: x.unknown || undefined,
    })),
    more: list.length > limit ? list.length - limit : undefined,
  };
}

// The Explorer page's messages for a failed country.
const EXPLORE_ERR = {
  429: "Not looked up: this account already has too many searches running. Ask again for this country, one term at a time.",
  503: "Not looked up: many searches are waiting for Apple right now. Ask again for this country in a minute.",
};
// Lookups asked in parallel wait for a place rather than fail. Apple's own queue comes on top, and an assistant gives up on a tool after about a minute.
const EXPLORE_WAIT_MS = 20_000;
// The lowest value Apple Ads gives, returned even for a made-up term (checked 23 Dec 2026).
const POP_FLOOR = 5;
const POP_SRC = { popularity: "Search Term Popularity, last full week, for this country", suggestions: "Approximation: term outside the 500 most frequent searches in this country. Value from Apple Ads suggestions, the same for every country and on another scale." };
async function exploreKeyword(args, store) {
  const t = String(str(args.term, "term") ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (t.length < 2 || t.length > 60) throw new ToolError("term must be 2 to 60 characters.");
  let countries = args.countries ?? ["US"];
  if (!Array.isArray(countries) || !countries.length) throw new ToolError("countries must be a non-empty list.");
  countries = [...new Set(countries.map((c) => String(c).toUpperCase()))];
  const bad = countries.filter((c) => !EXPLORE_COUNTRIES.includes(c));
  if (bad.length) throw new ToolError(`Unknown or unsupported country ${bad.join(", ")}. Known: ${EXPLORE_COUNTRIES.join(", ")}.`);
  if (countries.length > EXPLORE_MAX) throw new ToolError(`At most ${EXPLORE_MAX} countries at once.`);
  const ownIds = new Set((await allApps(store)).map((a) => String(a.id)));
  // At most 3 countries asked at once, like the page: the server takes 4 lookups per account at a time.
  const out = new Array(countries.length), until = Date.now() + EXPLORE_WAIT_MS;
  let next = 0;
  const worker = async () => {
    while (next < countries.length) {
      const i = next++, cc = countries[i];
      try {
        out[i] = exploreRow(cc, await store.explore(t, cc, Math.max(0, until - Date.now())), ownIds);
      } catch (e) {
        out[i] = { country: cc, country_name: regionName(cc), error: EXPLORE_ERR[e?.statusCode] ?? "Apple did not respond for this country. Try again." };
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return { term: t, countries: out };
}
function exploreRow(cc, d, ownIds) {
  const comp = d.competition;
  const pop = d.popularity || {};
  const floor = !pop.unavailable && pop.source === "suggestions" && pop.value != null && pop.value <= POP_FLOOR;
  return {
    country: cc,
    country_name: regionName(cc),
    popularity: pop.unavailable ? null : pop.value ?? null,
    popularity_too_small: floor || undefined,
    popularity_note: floor ? `${POP_FLOOR} is the lowest value Apple gives, even for a term nobody types: too few searches to measure. Do not compare it with another ${POP_FLOOR}.` : pop.unavailable ? "No Apple Ads key: add one on the Connections page to see popularity and related searches." : pop.value == null ? "Apple gives no popularity for this term in this country: too rare, or unknown." : POP_SRC[pop.source],
    verdict: comp ? comp.verdict.label : null,
    verdict_why: comp ? comp.verdict.why : null,
    names_starting_with_term_top25: comp ? comp.startsWith : null,
    first_app: comp?.first ? { name: comp.first.name, ratings: comp.first.ratings } : null,
    difficulty: comp?.difficulty?.score ?? null,
    your_apps: comp ? (comp.ours || []).filter((o) => ownIds.has(String(o.id))).sort((a, b) => a.pos - b.pos).map((o) => ({ app_id: String(o.id), rank: o.pos })) : null,
    top10: comp ? comp.top.map((x) => ({ rank: x.pos, app: x.name, seller: x.seller || null, ratings: x.ratings, name_starts_with_term: !!x.starts, yours: (!!x.ours && ownIds.has(String(x.id))) || undefined })) : null,
    ranking_error: comp ? undefined : "Ranking unavailable: the iTunes Search API did not respond. Try again.",
    suggestions: d.hints?.error ? null : d.hints?.supported === false ? null : d.hints?.rows ?? [],
    suggestions_note: d.hints?.error ? "Suggestions unavailable." : d.hints?.supported === false ? "The App Store does not give suggestions for this country." : undefined,
    related_searches: pop.unavailable ? null : (d.related || []).map((x) => ({ term: x.term, popularity: x.popularity ?? null })),
  };
}

const RUN = {
  list_apps: listApps,
  get_metrics: getMetrics,
  get_breakdown: getBreakdown,
  get_alerts: getAlerts,
  get_live_events: getLiveEvents,
  get_opportunities: getOpportunities,
  get_keyword_opportunities: getKeywordOpportunities,
  get_keyword_rankings: getKeywordRankings,
  get_keyword_targets: getKeywordTargets,
  explore_keyword: exploreKeyword,
};

export const hasTool = (name) => Object.prototype.hasOwnProperty.call(RUN, name);

// Runs a tool. Throws ToolError for a wrong argument or missing data; anything else is a server fault.
export async function runTool(name, args, store) {
  if (!hasTool(name)) throw new Error(`Unknown tool ${name}`);
  if (args !== undefined && (args === null || typeof args !== "object" || Array.isArray(args))) throw new ToolError("arguments must be an object.");
  return RUN[name](args ?? {}, store);
}
