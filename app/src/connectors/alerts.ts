// @ts-nocheck
// Alerts and the weekly summary, ported from the stats.gazouzi.com alerts module. Pure: no database, no network.
// The sync job runs them after each sync of a connection and stores the result next to its facts
// (ConnectionFacts.alerts / weekly / alertState); the dashboard's Opportunities view reads them.
// Every alert has a stable key kept in the state: running twice on the same data records nothing twice.
// No relative imports (the tests load this file with Node's type stripping).
import { createHash } from "node:crypto";

// ---- Tuning ----
export const RULES = {
  ratingMove: 0.1, // average rating moved by at least this much
  dlWindow: 7, // days the latest sales day is compared with
  dlSpikeRatio: 2, // at least +100 %
  dlSpikeMin: 10, // ... with at least this many downloads
  dlDropRatio: 0.5, // at most -50 %
  dlDropMinAvg: 10, // ... when the average was at least this
  revenueQuietDays: 7, // revenue after this many days at zero
  crashMin: 5, // crashes on the latest analytics day
  crashShare: 0.01, // ... and at least this share of sessions
  rankMove: 10, // places gained or lost
  rankTop: 10, // entering or leaving the first N
  rankOut: 201, // what rank 0 ("not in the first 200") counts as
  markerKinds: ["launch", "rename", "price", "trial", "event"],
  staleDays: 3, // latest sales day older than this
  maxAlerts: 200,
  maxWeeks: 12,
  weeklyRankMoves: 8,
  seenKeepDays: 400, // seen keys older than this are forgotten
  messageMaxItems: 25, // alerts listed in one message
};
// Levels worth a message; "info" alerts stay on the dashboard.
const SENT_LEVELS = new Set(["high", "medium", "good"]);
const LEVEL_ORDER = { high: 0, medium: 1, good: 2, info: 3 };
const WEEK_METRICS = ["downloads", "revenue", "trials", "conversions", "impressions", "sessions"];

// ---- Dates (strings YYYY-MM-DD, UTC) ----
const isDay = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
const enDay = (day, year = false) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });

// ---- Formatting ----
const fmtInt = (n) => Math.round(n).toLocaleString("en-US");
const fmtNum = (n, digits = 1) => n.toLocaleString("en-US", { maximumFractionDigits: digits });
const fmtMoney = (n, currency = "EUR") => n.toLocaleString("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtPct = (cur, prev) => { const p = Math.round(((cur - prev) / prev) * 100); return `${p > 0 ? "+" : ""}${p}%`; };
const fmtRank = (r) => (r > 0 ? `#${r}` : "outside the top 200");
const plural = (n, one, many) => (n === 1 ? one : many);
const r2 = (n) => Math.round(n * 100) / 100;

// ---- Reading the daily table ----
// Returns get(app, date, metric) and the list of app ids present; missing cells are 0.
function dailyIndex(facts) {
  const cols = Array.isArray(facts?.daily?.cols) ? facts.daily.cols : [];
  const rows = Array.isArray(facts?.daily?.rows) ? facts.daily.rows : [];
  const ix = Object.fromEntries(cols.map((c, i) => [c, i]));
  const byApp = new Map();
  if (ix.date !== undefined && ix.app !== undefined)
    for (const r of rows) {
      const app = String(r[ix.app]);
      if (!byApp.has(app)) byApp.set(app, new Map());
      byApp.get(app).set(r[ix.date], r);
    }
  const get = (app, date, metric) => (ix[metric] === undefined ? 0 : Number(byApp.get(String(app))?.get(date)?.[ix[metric]]) || 0);
  // Sum over the days from..to, both included.
  const sum = (app, metric, from, to) => { let s = 0; for (let d = from; d <= to; d = addDays(d, 1)) s += get(app, d, metric); return s; };
  return { get, sum, apps: [...byApp.keys()] };
}

const appList = (facts) => (Array.isArray(facts?.apps) ? facts.apps.filter((a) => a && a.id != null) : []);
const rankValue = (r) => (r > 0 ? r : RULES.rankOut);
const nameRows = (ranks) => (Array.isArray(ranks?.rows) ? ranks.rows.filter((r) => r && r.source === "name" && Array.isArray(r.ranks)) : []);
const idOf = (key) => createHash("sha1").update(key).digest("hex").slice(0, 12);

// ---- Alerts ----
// `state` is the previous state or null (first run: the baseline is recorded and nothing is returned).
// Returns the new alerts (most serious first) and the state to save.
export function computeAlerts({ facts, ranks = null, state = null, today, now = null }) {
  const usable = state && typeof state === "object" && state.seen && typeof state.seen === "object";
  const first = !usable;
  const seen = usable ? { ...state.seen } : {};
  const ratings = usable && state.ratings && typeof state.ratings === "object" ? structuredClone(state.ratings) : {};
  const at = now || new Date().toISOString();
  const alerts = [];
  // Records the key; returns true when the alert is new (never on the first run).
  const add = (key, a) => {
    if (seen[key]) return false;
    seen[key] = today;
    if (first) return false;
    alerts.push({ id: idOf(key), key, at, day: a.day, level: a.level, kind: a.kind, app: a.app ?? null, title: a.title, text: a.text });
    return true;
  };

  const apps = appList(facts);
  const nameOf = Object.fromEntries(apps.map((a) => [String(a.id), a.name || a.storeName || String(a.id)]));
  const label = (id) => nameOf[String(id)] ?? String(id);
  const daily = dailyIndex(facts);
  const currency = facts?.currency || "EUR";

  // Ratings: compared with the reference kept in the state. The average's reference only moves when an alert fires,
  // so a slow slide (0.03 a day) still ends up reported.
  for (const a of apps)
    for (const [cc, cur] of Object.entries(a.ratings ?? {})) {
      if (!cur || typeof cur.rating !== "number" || typeof cur.count !== "number") continue;
      const k = `${a.id}|${cc}`, ref = ratings[k], CC = cc.toUpperCase();
      if (!ref) { ratings[k] = { rating: cur.rating, count: cur.count }; continue; }
      if (cur.count === 0 && ref.count > 0) continue; // a lookup that came back empty, not a real change
      const next = { ...ref };
      if (cur.count > ref.count) {
        const n = cur.count - ref.count;
        // At most once a day: later arrivals stay pending and are counted in tomorrow's alert.
        if (add(`new-ratings|${a.id}|${cc}|${today}`, {
          day: today, level: "info", kind: "new-ratings", app: String(a.id),
          title: `${label(a.id)}: ${n} new ${plural(n, "rating", "ratings")} (${CC})`,
          text: `${fmtInt(cur.count)} ${plural(cur.count, "rating", "ratings")} in all, average ${fmtNum(r2(cur.rating), 2)}.`,
        }) || first) next.count = cur.count;
      } else if (cur.count < ref.count) next.count = cur.count;
      if (ref.count > 0 && cur.count > 0) {
        const d = cur.rating - ref.rating;
        if (Math.abs(d) >= RULES.ratingMove - 1e-9) {
          const up = d > 0;
          add(`${up ? "rating-up" : "rating-drop"}|${a.id}|${cc}|${today}`, {
            day: today, level: up ? "good" : "high", kind: up ? "rating-up" : "rating-drop", app: String(a.id),
            title: `${label(a.id)}: rating ${up ? "up" : "down"} (${CC})`,
            text: `Average rating ${fmtNum(r2(ref.rating), 2)} → ${fmtNum(r2(cur.rating), 2)} (${fmtInt(cur.count)} ${plural(cur.count, "rating", "ratings")}).`,
          });
          next.rating = cur.rating;
        }
      } else next.rating = cur.rating;
      ratings[k] = next;
    }

  // Latest sales day: downloads against the week before, revenue, trials, conversions.
  const D = isDay(facts?.latestSalesDate) ? facts.latestSalesDate : null;
  if (D)
    for (const id of daily.apps) {
      const dl = daily.get(id, D, "downloads");
      const avg = daily.sum(id, "downloads", addDays(D, -RULES.dlWindow), addDays(D, -1)) / RULES.dlWindow;
      const versus = avg > 0
        ? `against ${fmtNum(r2(avg), 1)} a day over the previous ${RULES.dlWindow} days (${fmtPct(dl, avg)})`
        : `after ${RULES.dlWindow} days without a download`;
      if (dl >= RULES.dlSpikeMin && dl >= avg * RULES.dlSpikeRatio)
        add(`downloads-spike|${id}|${D}`, {
          day: D, level: "good", kind: "downloads-spike", app: id,
          title: `${label(id)}: downloads spike`,
          text: `${fmtInt(dl)} downloads on ${enDay(D)}, ${versus}.`,
        });
      else if (avg >= RULES.dlDropMinAvg && dl <= avg * RULES.dlDropRatio)
        add(`downloads-drop|${id}|${D}`, {
          day: D, level: "medium", kind: "downloads-drop", app: id,
          title: `${label(id)}: downloads drop`,
          text: `${fmtInt(dl)} ${plural(dl, "download", "downloads")} on ${enDay(D)}, ${versus}.`,
        });

      const rev = daily.get(id, D, "revenue");
      if (rev > 0.004 && Math.abs(daily.sum(id, "revenue", addDays(D, -RULES.revenueQuietDays), addDays(D, -1))) < 0.005)
        add(`revenue-day|${id}|${D}`, {
          day: D, level: "good", kind: "revenue-day", app: id,
          title: `${label(id)}: revenue after ${RULES.revenueQuietDays} days at zero`,
          text: `${fmtMoney(rev, currency)} on ${enDay(D)}.`,
        });

      const trials = daily.get(id, D, "trials");
      if (trials > 0)
        add(`trial-started|${id}|${D}`, {
          day: D, level: "info", kind: "trial-started", app: id,
          title: `${label(id)}: ${fmtInt(trials)} ${plural(trials, "trial", "trials")} started`,
          text: `${fmtInt(trials)} free ${plural(trials, "trial", "trials")} started on ${enDay(D)}.`,
        });

      const conv = daily.get(id, D, "conversions");
      if (conv > 0)
        add(`conversion|${id}|${D}`, {
          day: D, level: "good", kind: "conversion", app: id,
          title: `${label(id)}: ${fmtInt(conv)} ${plural(conv, "trial", "trials")} converted`,
          text: `${fmtInt(conv)} ${plural(conv, "trial became a paid subscription", "trials became paid subscriptions")} on ${enDay(D)}.`,
        });
    }

  // Latest analytics day: crashes.
  const A = isDay(facts?.latestAnalyticsDate) ? facts.latestAnalyticsDate : null;
  if (A)
    for (const id of daily.apps) {
      const crashes = daily.get(id, A, "crashes"), sessions = daily.get(id, A, "sessions");
      if (crashes >= RULES.crashMin && crashes >= sessions * RULES.crashShare)
        add(`crashes|${id}|${A}`, {
          day: A, level: "high", kind: "crashes", app: id,
          title: `${label(id)}: ${fmtInt(crashes)} crashes`,
          text: sessions > 0
            ? `${fmtInt(crashes)} crashes for ${fmtInt(sessions)} ${plural(sessions, "session", "sessions")} on ${enDay(A)} (${fmtNum(r2((crashes / sessions) * 100), 1)}%).`
            : `${fmtInt(crashes)} crashes on ${enDay(A)}, with no session measured.`,
        });
    }

  // Positions of the store-name terms, smoothed: each day's value is the median of that day and the two before, so a
  // one-day swing (28 → 52 → 26, common for an app with few ratings) is not an alert. A move shows once, on the day the
  // smoothed position moves, i.e. after it has held for two of the last three days.
  const med3 = (xs) => { const s = xs.slice(-3).map(rankValue).sort((a, b) => a - b); return s[Math.floor((s.length - 1) / 2)]; };
  for (const r of nameRows(ranks)) {
    if (r.tracked === false) continue;
    const pts = r.ranks.filter((p) => Array.isArray(p) && isDay(p[0]) && Number.isFinite(p[1])).sort((x, y) => (x[0] < y[0] ? -1 : 1));
    if (pts.length < 2) continue;
    const vals = pts.map((p) => p[1]), day = pts.at(-1)[0];
    const cur = med3(vals), prev = med3(vals.slice(0, -1));
    const curRaw = cur >= RULES.rankOut ? 0 : cur, prevRaw = prev >= RULES.rankOut ? 0 : prev;
    if (cur === prev) continue;
    if (Math.abs(cur - prev) < RULES.rankMove && (cur <= RULES.rankTop) === (prev <= RULES.rankTop)) continue;
    const better = cur < prev, CC = String(r.country || "").toUpperCase();
    const what = better
      ? (cur <= RULES.rankTop && prev > RULES.rankTop ? `entered the top ${RULES.rankTop}` : "rank up")
      : (prev <= RULES.rankTop && cur > RULES.rankTop ? `left the top ${RULES.rankTop}` : "rank down");
    add(`rank-move|${r.appId}|${r.country}|${r.term}|${day}`, {
      day, level: better ? "good" : "medium", kind: "rank-move", app: r.appId != null ? String(r.appId) : null,
      title: `${r.app || label(r.appId)}: ${what} (${CC})`,
      text: `"${r.term}" (${CC}): ${fmtRank(prevRaw)} → ${fmtRank(curRaw)} on ${enDay(day)} (over 3 days).`,
    });
  }

  // Markers: launches, renames, prices, trials, in-app events. Not versions.
  const MARKER_TITLE = { launch: "launch", rename: "new name", price: "price change", trial: "free trial changed", event: "in-app event" };
  for (const m of Array.isArray(facts?.markers) ? facts.markers : []) {
    if (!m || !RULES.markerKinds.includes(m.kind) || !isDay(m.date)) continue;
    add(`marker|${m.date}|${m.app}|${m.kind}|${m.label}`, {
      day: m.date, level: "info", kind: "marker", app: m.app != null ? String(m.app) : null,
      title: `${label(m.app)}: ${MARKER_TITLE[m.kind] ?? m.kind}`,
      text: `${m.label} (${enDay(m.date)}).`,
    });
  }

  // Sales reports that stopped coming.
  if (D && daysBetween(D, today) > RULES.staleDays)
    add(`stale-data|${today}`, {
      day: today, level: "high", kind: "stale-data", app: null,
      title: "Sales data is late",
      text: `Latest sales day received: ${enDay(D)}, ${daysBetween(D, today)} days ago.`,
    });

  // Forget very old keys so the state stays small.
  const cut = addDays(today, -RULES.seenKeepDays);
  for (const [k, d] of Object.entries(seen)) if (isDay(d) && d < cut) delete seen[k];

  alerts.sort((x, y) => LEVEL_ORDER[x.level] - LEVEL_ORDER[y.level]);
  return { alerts, state: { version: 1, updatedAt: at, ratings, seen } };
}

// ---- Weekly summary ----
// The last full Monday-Sunday week before `today`.
export function lastFullWeek(today) {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  const end = addDays(today, -(dow === 0 ? 7 : dow));
  return { start: addDays(end, -6), end };
}

// `existing` is the list of weeks already built: a week found there is not rebuilt (null). Null as well while the
// sales reports have not reached the week's Sunday.
export function buildWeekly({ facts, ranks = null, alertsLog = [], today, existing = [], now = null }) {
  const { start, end } = lastFullWeek(today);
  if (!isDay(facts?.latestSalesDate) || facts.latestSalesDate < end) return null;
  if (Array.isArray(existing) && existing.some((w) => w && w.start === start)) return null;
  const pStart = addDays(start, -7), pEnd = addDays(end, -7);
  const daily = dailyIndex(facts);
  const currency = facts.currency || "EUR";
  const pair = (id, metric) => ({ cur: r2(daily.sum(id, metric, start, end)), prev: r2(daily.sum(id, metric, pStart, pEnd)) });

  const known = appList(facts);
  const ids = [...new Set([...known.map((a) => String(a.id)), ...daily.apps])];
  const nameOf = Object.fromEntries(known.map((a) => [String(a.id), a.name || a.storeName || String(a.id)]));
  const apps = ids
    .map((id) => ({ id, name: nameOf[id] ?? id, downloads: pair(id, "downloads"), revenue: pair(id, "revenue"), trials: pair(id, "trials") }))
    .sort((x, y) => y.downloads.cur - x.downloads.cur || y.revenue.cur - x.revenue.cur);
  const totals = Object.fromEntries(WEEK_METRICS.map((m) => {
    let cur = 0, prev = 0;
    for (const id of daily.apps) { const p = pair(id, m); cur += p.cur; prev += p.prev; }
    return [m, { cur: r2(cur), prev: r2(prev) }];
  }));

  // Name terms: first and last value inside the week, on two different days.
  const moves = [];
  for (const r of nameRows(ranks)) {
    const pts = r.ranks.filter((p) => Array.isArray(p) && isDay(p[0]) && p[0] >= start && p[0] <= end && Number.isFinite(p[1])).sort((x, y) => (x[0] < y[0] ? -1 : 1));
    if (pts.length < 2) continue;
    const from = pts[0][1], to = pts.at(-1)[1];
    if (rankValue(from) === rankValue(to)) continue;
    moves.push({ app: r.app || nameOf[String(r.appId)] || String(r.appId), country: r.country, term: r.term, from, to });
  }
  moves.sort((x, y) => Math.abs(rankValue(y.from) - rankValue(y.to)) - Math.abs(rankValue(x.from) - rankValue(x.to)));
  const rankMoves = moves.slice(0, RULES.weeklyRankMoves);

  const markers = (Array.isArray(facts.markers) ? facts.markers : []).filter((m) => m && isDay(m.date) && m.date >= start && m.date <= end);
  // Alerts are counted on the day they are about, so Sunday's sales alert belongs to this week even though it was recorded on Monday.
  const alerts = (Array.isArray(alertsLog) ? alertsLog : []).filter((a) => a && isDay(a.day) && a.day >= start && a.day <= end).length;

  // Plain-text summary.
  const vs = (p, fmt) => (p.prev ? `${fmt(p.cur)} (${fmtPct(p.cur, p.prev)}, ${fmt(p.prev)} the week before)` : p.cur ? `${fmt(p.cur)} (0 the week before)` : fmt(0));
  const money = (n) => fmtMoney(n, currency);
  const lines = [
    `Week of ${enDay(start)} to ${enDay(end, true)}`,
    `Downloads: ${vs(totals.downloads, fmtInt)}`,
    `Revenue: ${vs(totals.revenue, money)}`,
    `Trials started: ${vs(totals.trials, fmtInt)}`,
    `Conversions: ${vs(totals.conversions, fmtInt)}`,
    `Impressions: ${vs(totals.impressions, fmtInt)}`,
    `Sessions: ${vs(totals.sessions, fmtInt)}`,
  ];
  if (isDay(facts.latestAnalyticsDate) && facts.latestAnalyticsDate < end) lines.push(`Impressions and sessions: figures known up to ${enDay(facts.latestAnalyticsDate)} only.`);
  const top = apps.filter((a) => a.downloads.cur > 0 || a.downloads.prev > 0).slice(0, 4);
  if (top.length) lines.push(`By app: ${top.map((a) => `${a.name} ${fmtInt(a.downloads.cur)} (${fmtInt(a.downloads.prev)} before)`).join(", ")}`);
  const earners = apps.filter((a) => a.revenue.cur > 0).sort((x, y) => y.revenue.cur - x.revenue.cur).slice(0, 3);
  if (earners.length) lines.push(`Revenue by app: ${earners.map((a) => `${a.name} ${money(a.revenue.cur)}`).join(", ")}`);
  if (rankMoves.length) lines.push(`Ranks: ${rankMoves.slice(0, 3).map((m) => `"${m.term}" ${String(m.country).toUpperCase()} ${fmtRank(m.from)} → ${fmtRank(m.to)}`).join("; ")}`);
  const notable = markers.filter((m) => m.kind !== "version");
  if (notable.length) lines.push(`Changes: ${notable.slice(0, 4).map((m) => `${nameOf[String(m.app)] ?? m.app}, ${String(m.label).replace(/^./, (c) => c.toLowerCase())}`).join("; ")}${notable.length > 4 ? `; and ${notable.length - 4} more` : ""}`);
  const versions = markers.length - notable.length;
  if (versions) lines.push(`New versions: ${versions}`);
  lines.push(alerts ? `Alerts this week: ${alerts}` : "No alert this week.");

  return { start, end, generatedAt: now || new Date().toISOString(), totals, apps, ranks: rankMoves, markers, alerts, text: lines.join("\n") };
}

// One pass for a connection: the previous stored values in, the values to store out.
// `prev` = { alerts: [...] | null, weekly: [...] | null, state: object | null }.
export function nextAlerts({ facts, ranks = null, prev, now }) {
  const at = now.toISOString(), today = at.slice(0, 10);
  const { alerts, state } = computeAlerts({ facts, ranks, state: prev?.state ?? null, today, now: at });
  const log = [...alerts, ...(Array.isArray(prev?.alerts) ? prev.alerts : [])].slice(0, RULES.maxAlerts);
  const weeks = Array.isArray(prev?.weekly) ? prev.weekly : [];
  const week = buildWeekly({ facts, ranks, alertsLog: log, today, existing: weeks, now: at });
  return { fresh: alerts, week, alerts: log, weekly: (week ? [week, ...weeks] : weeks).slice(0, RULES.maxWeeks), state };
}

// ---- Messages ----
export const deliverable = (alerts) => (Array.isArray(alerts) ? alerts : []).filter((a) => SENT_LEVELS.has(a.level));

// One message for the new alerts of a pass, most serious first. null: nothing worth sending.
export function formatMessage(alerts) {
  const list = deliverable(alerts).sort((x, y) => (LEVEL_ORDER[x.level] ?? 9) - (LEVEL_ORDER[y.level] ?? 9));
  if (!list.length) return null;
  if (list.length === 1) return { subject: list[0].title, text: `${list[0].title}\n${list[0].text}`, ...withContent(alerts) };
  const subject = `${list.length} App Store alerts`;
  const shown = list.slice(0, RULES.messageMaxItems);
  const lines = shown.map((a) => `- ${a.title}. ${a.text}`);
  if (list.length > shown.length) lines.push(`… and ${list.length - shown.length} more on the dashboard.`);
  return { subject, text: `${subject}\n\n${lines.join("\n")}`, ...withContent(alerts) };
}

export function weeklyMessage(week) {
  if (!week?.text) return null;
  const { preheader, ...content } = weeklyContent(week);
  return { subject: `Your week, ${enDay(week.start)} to ${enDay(week.end, true)}`, text: week.text, preheader, content };
}

// The emails one pass sends: none on the first pass (it only records where things stand), none when the account has
// no email or switched them off. `base` is the site address, for the links. `layout` is the house email layout
// (src/server/emailLayout.ts, bound in src/auth/email-and-pass/emails.ts); without it, plain HTML.
export function mailsFor({ user, label, fresh, week, firstPass, base, layout = plainLayout }) {
  if (firstPass || !user?.email || !user.alertEmails) return [];
  const site = String(base || "").replace(/\/+$/, "");
  const cta = { label: "Open the dashboard", href: `${site}/dashboard` };
  const links = [{ label: "Stop these emails", href: `${site}/account` }];
  const out = [];
  for (const [kind, m] of [["alerts", formatMessage(fresh)], ["weekly", weeklyMessage(week)]]) {
    if (!m) continue;
    out.push({
      kind,
      to: user.email,
      subject: `${m.subject} (${label})`.slice(0, 180),
      text: `${m.text}\n\nDashboard: ${site}/dashboard\nStop these emails: ${site}/account`,
      html: layout({ eyebrow: label, preheader: m.preheader, title: m.subject, ...m.content, cta, links }),
    });
  }
  return out;
}

// What one alert or weekly email shows, as data for the layout. Same words and figures as the plain text.
function withContent(fresh) {
  const { preheader, ...content } = alertsContent(fresh);
  return { preheader, content };
}
function alertsContent(fresh) {
  const list = deliverable(fresh).sort((x, y) => (LEVEL_ORDER[x.level] ?? 9) - (LEVEL_ORDER[y.level] ?? 9));
  if (list.length === 1) return { paragraphs: [list[0].text], preheader: list[0].text };
  const shown = list.slice(0, RULES.messageMaxItems);
  return {
    rows: shown.map((a) => ({ title: a.title, text: a.text, tone: a.level })),
    notes: list.length > shown.length ? [`… and ${list.length - shown.length} more on the dashboard.`] : [],
    preheader: shown.map((a) => a.title).slice(0, 3).join(" · "),
  };
}

function weeklyContent(week) {
  const [first, ...rest] = String(week.text).split("\n").filter(Boolean);
  const facts = [], notes = [];
  for (const line of rest) {
    const at = line.indexOf(": ");
    if (at > 0) facts.push({ label: line.slice(0, at), value: line.slice(at + 2) });
    else notes.push(line);
  }
  // The first line ("Week of … to …") repeats the title, so the HTML leaves it out.
  return { paragraphs: /^Week of /.test(first) ? [] : [first], facts, notes, preheader: facts.slice(0, 2).map((f) => `${f.label}: ${f.value}`).join(" · ") };
}

const escHtml = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
function plainLayout(m) {
  const para = (t) => `<p style="margin:0 0 6px">${escHtml(t)}</p>`;
  const body = [
    ...(m.paragraphs ?? []).map(para),
    ...(m.facts ?? []).map((f) => para(`${f.label}: ${f.value}`)),
    ...(m.rows ?? []).map((r) => para(`${r.title}. ${r.text ?? ""}`)),
    ...(m.notes ?? []).map(para),
  ].join("");
  const links = [m.cta, ...(m.links ?? [])].filter(Boolean).map((l) => `<a href="${escHtml(l.href)}">${escHtml(l.label)}</a>`).join(" · ");
  return `<div style="font:15px/1.5 system-ui,sans-serif"><p style="margin:0 0 8px;font-weight:600">${escHtml(m.title)}</p>${body}<p style="margin:16px 0 0;font-size:13px">${links}</p></div>`;
}
