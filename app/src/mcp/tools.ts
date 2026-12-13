// @ts-nocheck
// The MCP server's tools: read-only views of one account's figures, small enough for an assistant to read.
// Pure: no database, no network. The handler (operations.ts) passes a `store` that loads only the signed-in key
// owner's rows. No relative imports (the tests load this file with Node's type stripping).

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

const RUN = { list_apps: listApps, get_metrics: getMetrics, get_breakdown: getBreakdown, get_alerts: getAlerts, get_live_events: getLiveEvents };

export const hasTool = (name) => Object.prototype.hasOwnProperty.call(RUN, name);

// Runs a tool. Throws ToolError for a wrong argument or missing data; anything else is a server fault.
export async function runTool(name, args, store) {
  if (!hasTool(name)) throw new Error(`Unknown tool ${name}`);
  if (args !== undefined && (args === null || typeof args !== "object" || Array.isArray(args))) throw new ToolError("arguments must be an object.");
  return RUN[name](args ?? {}, store);
}
