// @ts-nocheck: ported from the stats dashboard (kwsearch.mjs, explore.mjs, tops.mjs, ranks.mjs), plain JavaScript in
// a .ts file like play.ts. Pure functions and Apple's public endpoints only: no database, no account data.
//   search(term, country)       the iTunes Search API, one shared queue for the whole server (Apple allows about
//                               20 calls a minute per address), answers kept an hour;
//   hints(term, country)        what the App Store search field suggests while typing the term;
//   competition(term, country)  who ranks for the term, how hard it looks, and where the account's own apps are;
//   explore(term, country)      the same for the Explorer view, with a naming verdict;
//   summarizeTops, nameTerms, brandOf, storefrontOf: helpers of the daily ranks job and the term history.

// Apple's public endpoints get a generic client name: nothing about the account or the person.
const UA = "Mozilla/5.0 (compatible; upsideboard/1.0)";
const HOUR = 3600e3;
export const DEPTH = 200;
export const ITUNES_GAP_MS = 3000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BACKGROUND_POLL_MS = 500;
// Lower case, without accents (Latin, Greek, Cyrillic), Hebrew points, Arabic short vowels or the invisible marks of emoji. Every other mark is part
// of the letter and stays: without its voicing marks "パス" (pass) would read as "ハス", like "バス" (bass), and without
// its vowel signs a Hindi or Thai word would read as another one.
export const unaccent = (x) => String(x || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u20d0-\u20f0\ufe00-\ufe0f]/g, "").normalize("NFC");
export const squash = (x) => unaccent(x).replace(/&/g, "and").replace(/[^\p{L}\p{N}\p{M}]/gu, "");

// ---------- iTunes Search: one queue, one cache ----------
let lastCall = 0;
let fetchImpl = (url, init) => fetch(url, init);
let pauseMs = 60_000; // how long everyone waits after Apple says "slow down"
export function _setFetch(f, pause = 60_000) { fetchImpl = f; lastCall = 0; blockedUntil = 0; pauseMs = pause; cache.clear(); store = memStore; }
const cache = new Map(); // key → { at, value }
function remember(key, value) {
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 600) for (const [k, v] of cache) if (Date.now() - v.at > HOUR) cache.delete(k);
  if (cache.size > 600) cache.delete(cache.keys().next().value);
}
let blockedUntil = 0; // set when Apple says "slow down": nobody calls before then
export class Busy extends Error {}

// Where search answers and the pace live. memStore: this process only (tests, a lone script). The server installs a
// database store at start (setItunesStore), so every process and every account share one pace and one set of answers.
//   get(country, term, maxAge) → { value, at } | null     put(country, term, value)
//   take(gap, maxWait) → ms to wait before calling, or null when that is longer than maxWait
//   block(ms): Apple said "slow down"      blockedFor() → ms left in that pause
const memStore = {
  async get() { return null; }, // the in-memory cache in search() already is this store's cache
  async put() {},
  async take(gap, maxWait) {
    const start = Math.max(Date.now(), lastCall + gap, blockedUntil);
    if (start - Date.now() > maxWait) return null;
    lastCall = start;
    return start - Date.now();
  },
  async block(ms) { blockedUntil = Date.now() + ms; lastCall = Math.max(lastCall, blockedUntil); },
  async blockedFor() { return Math.max(0, blockedUntil - Date.now()); },
};
let store = memStore;
export function setItunesStore(s) { store = s || memStore; }
// The pace through the store; if the store does not answer (database away), this process keeps the pace alone.
const pace = {
  take: (gap, maxWait) => store.take(gap, maxWait).catch(() => memStore.take(gap, maxWait)),
  block: (ms) => store.block(ms).catch(() => memStore.block(ms)),
  blockedFor: () => store.blockedFor().catch(() => memStore.blockedFor()),
};

// Where answers came from since the last read: fetched from Apple, from the shared store, or from this process.
const stats = { fetched: 0, shared: 0, memory: 0 };
export function itunesStats() { const s = { ...stats }; stats.fetched = stats.shared = stats.memory = 0; return s; }

// Every caller waits its turn: the daily ranks job and people's searches share the same budget.
// maxWait: a page lookup gives up at once (Busy) rather than queue behind a long line; the daily job waits.
// background (the daily jobs): never reserve a moment ahead; take one only when it is free right now, else look again
// shortly. A page search reserves the next free moment, so it never waits more than one gap behind a job.
// until: a background caller gives up (Busy) at that time, so a job slice ends even while page searches keep the
// pace busy.
async function turn(gap, maxWait, background = false, until = Infinity) {
  if (background) {
    let w;
    while ((w = await pace.take(gap, 0)) == null) {
      if (Date.now() >= until) throw new Busy("slice over");
      await sleep(BACKGROUND_POLL_MS);
    }
    await sleep(w);
  } else {
    const wait = await pace.take(gap, maxWait);
    if (wait == null) throw new Busy("busy");
    await sleep(wait);
  }
  // Apple may have said "slow down" while this caller was waiting: wait for the end of that pause, then take a
  // fresh turn, so the callers who were in line do not all reach Apple in the same instant.
  let left;
  while ((left = await pace.blockedFor()) > 0) {
    await sleep(left);
    await sleep((await pace.take(gap, Infinity)) ?? 0);
  }
}

// At most `max` calls at once per account. waitMs: how long a caller waits for a free place; 0 answers "full" at once.
export class Full extends Error {}
export function accountSlots(max, pollMs = 200) {
  const used = new Map();
  return async (account, fn, waitMs = 0) => {
    const until = Date.now() + waitMs;
    while ((used.get(account) ?? 0) >= max) {
      if (Date.now() >= until) throw new Full("full");
      await sleep(pollMs);
    }
    used.set(account, (used.get(account) ?? 0) + 1);
    try { return await fn(); }
    finally {
      const left = used.get(account) - 1;
      if (left > 0) used.set(account, left); else used.delete(account);
    }
  };
}

// The first DEPTH results for a term, trimmed to the fields the dashboard reads. Shared by everyone: the answer does
// not depend on who asks. maxAge: how old an answer the caller accepts (an hour for a page; the daily jobs take one
// from earlier the same day).
export async function search(term, country, opts) {
  const gap = opts?.gap ?? ITUNES_GAP_MS;
  const maxWait = opts?.maxWait ?? Infinity;
  const maxAge = opts?.maxAge ?? HOUR;
  const key = `s|${country}|${term}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < Math.min(maxAge, HOUR)) { stats.memory++; return hit.value; }
  // The shared store may not answer (database away): then Apple is asked, as without it.
  const shared = await store.get(country, term, maxAge).catch(() => null);
  if (shared) {
    stats.shared++;
    cache.set(key, { at: shared.at, value: shared.value });
    return shared.value;
  }
  await turn(gap, maxWait, !!opts?.background, opts?.until ?? Infinity);
  const url = `https://itunes.apple.com/search?${new URLSearchParams({ term, country, entity: "software", limit: String(DEPTH) })}`;
  let res = await fetchImpl(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
  if (res.status === 429 || res.status === 403) {
    // Apple asks us to slow down: everyone waits a minute (callers already in line too), then one more try.
    await pace.block(pauseMs);
    // The retry takes a turn too: first in line after the pause, then the others, spaced.
    await turn(gap, Infinity);
    res = await fetchImpl(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
  }
  if (!res.ok) throw new Error(`itunes ${res.status}`);
  const { results = [] } = await res.json();
  const value = results.map((r) => ({
    id: String(r.trackId), name: String(r.trackName || "").slice(0, 120), seller: String(r.sellerName || r.artistName || "").slice(0, 120),
    ratings: r.userRatingCount ?? 0, rating: r.averageUserRating ?? null, icon: r.artworkUrl60 || null,
    updated: typeof r.currentVersionReleaseDate === "string" ? r.currentVersionReleaseDate.slice(0, 10) : null,
  }));
  remember(key, value);
  stats.fetched++;
  await store.put(country, term, value).catch((e) => console.error(`itunes store: ${e instanceof Error ? e.message : String(e)}`));
  return value;
}

// ---------- App Store search hints ----------
// Storefront ids for the autocomplete endpoint (X-Apple-Store-Front). Other countries simply get no hints.
const STOREFRONT = { US: 143441, GB: 143444, FR: 143442, DE: 143443, CA: 143455, AU: 143460, ES: 143454, IT: 143450, NL: 143452, BE: 143446, CH: 143459, JP: 143462, KR: 143466, BR: 143503, MX: 143468, IN: 143467, SA: 143479, AE: 143481, TR: 143480, ID: 143476, MY: 143473, EG: 143516, SE: 143456, DK: 143458, NO: 143457, FI: 143447, PL: 143478, PT: 143453, IE: 143449, AT: 143445 };
export async function hints(term, country) {
  const key = `h|${country}|${term}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < HOUR) return hit.value;
  const sf = STOREFRONT[country];
  if (!sf) return { rows: [], supported: false };
  const res = await fetchImpl(`https://search.itunes.apple.com/WebObjects/MZSearchHints.woa/wa/hints?${new URLSearchParams({ clientApplication: "Software", term })}`, { headers: { "X-Apple-Store-Front": `${sf}-1,29`, "User-Agent": UA }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`hints ${res.status}`);
  const xml = await res.text();
  const rows = [...xml.matchAll(/<key>term<\/key>\s*<string>([^<]*)<\/string>/g)].map((m) => m[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'"));
  const value = { rows: rows.slice(0, 12), supported: true };
  remember(key, value);
  return value;
}

// ---------- competition ----------
// How an app name uses the term: 'start' (the name begins with it), 'in' (every word of the term is in the name), or null.
const words = (x) => unaccent(x).split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);
export function titleMatch(name, term) {
  const n = squash(name), t = squash(term);
  if (!n || !t) return null;
  if (n.startsWith(t)) return "start";
  const nw = new Set(words(name));
  const tw = words(term);
  return tw.length && tw.every((w) => nw.has(w)) ? "in" : null;
}
const clamp = (v) => Math.max(0, Math.min(100, Math.round(v)));
const median = (xs) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// Why a term is hard or easy, read from the first ten apps that rank for it. Four scores from 0 (easy) to 100 (hard):
//   title      share of the ten that carry the term in their name (they target it on purpose);
//   ratings    their median number of ratings, on a log scale (10 or fewer → 0, 1 000 → 40, 100 000 → 80, a million → 100);
//   rating     their average rating (3.0 → 0, 5.0 → 100);
//   freshness  share of the ten updated in the last 90 days (an abandoned first page is easier to enter).
// The overall score weighs ratings 50 %, title 25 %, rating 10 %, freshness 15 %.
export function difficulty(top, now = Date.now()) {
  if (!top.length) return null;
  const n = top.length;
  const titled = top.filter((x) => x.title).length;
  const med = median(top.map((x) => x.ratings || 0));
  // An average over a handful of ratings says nothing: only apps with 20 ratings or more count.
  const rated = top.filter((x) => x.ratings >= 20 && x.rating != null);
  const avg = rated.length ? rated.reduce((s, x) => s + x.rating, 0) / rated.length : null;
  const dated = top.filter((x) => x.updated);
  const fresh = dated.filter((x) => now - Date.parse(x.updated) < 90 * 864e5).length;
  const scores = {
    title: clamp((titled / n) * 100),
    ratings: clamp(((Math.log10(med + 1) - 1) / 5) * 100),
    rating: avg == null ? 0 : clamp(((avg - 3) / 2) * 100),
    freshness: dated.length ? clamp((fresh / dated.length) * 100) : 0,
  };
  const score = clamp(scores.ratings * 0.5 + scores.title * 0.25 + scores.rating * 0.1 + scores.freshness * 0.15);
  // A weak spot: an app on the first page with few ratings, or left without an update for a year.
  const weak = top.find((x) => (x.ratings || 0) < 500) || top.find((x) => x.updated && now - Date.parse(x.updated) > 365 * 864e5) || null;
  return {
    score, level: score < 35 ? "Low" : score < 65 ? "Medium" : "High", scores,
    analyzed: n, titled, startsWith: top.filter((x) => x.title === "start").length, medianRatings: Math.round(med), avgRating: avg == null ? null : Math.round(avg * 10) / 10, fresh, dated: dated.length,
    weak: weak ? { pos: weak.pos, name: weak.name, ratings: weak.ratings || 0, updated: weak.updated, why: (weak.ratings || 0) < 500 ? "ratings" : "stale" } : null,
  };
}

// The name verdict of the Keywords view: Target, Possible, Hard, Brand, or Free when nothing ranks.
// A term that is the #1 app's own name is a brand search: people want that app, not an alternative.
export function nameVerdict(list, term) {
  const first = list[0] ?? null;
  if (!first) return "Free";
  const startsWith = list.slice(0, 25).filter((r) => r.name.toLowerCase().startsWith(term.toLowerCase())).length;
  const firstRatings = first.ratings ?? 0;
  const n = squash(first.name), s = squash(term);
  const brand = !!n && !!s && (n.startsWith(s) || s.startsWith(n));
  return brand && startsWith <= 2 ? "Brand" : startsWith >= 5 || firstRatings > 100_000 ? "Hard" : startsWith <= 2 && firstRatings < 5_000 ? "Target" : "Possible";
}

// ourIds: the App Store ids of the asking account's apps, so "ours" is computed per request, never cached.
export async function competition(term, country, ourIds, opts) {
  const results = await search(term, country, opts || {});
  const ours = new Set((ourIds || []).map(String)), t = term.toLowerCase();
  const list = results.map((r, i) => ({ pos: i + 1, ...r, ours: ours.has(r.id), title: titleMatch(r.name, term) }));
  return {
    total: list.length,
    startsWith: list.slice(0, 25).filter((r) => r.name.toLowerCase().startsWith(t)).length,
    verdict: nameVerdict(list, term),
    top: list.slice(0, 10), list,
    difficulty: difficulty(list.slice(0, 10)),
    ours: list.filter((x) => x.ours).map((x) => ({ id: x.id, pos: x.pos })),
  };
}

// ---------- Explorer ----------
// China stays out of every market. Storefronts the page offers; the server refuses any other code.
export const EXPLORE_COUNTRIES = ["US", "JP", "GB", "DE", "FR", "CA", "AU", "KR", "IT", "ES", "BR", "MX", "IN", "NL", "CH", "SE", "BE", "AT", "IE", "NZ", "SG", "TW", "HK", "SA", "AE", "TR", "ID", "PL", "NO", "DK", "FI", "PT"];
// Naming rule: the term at the very start of the name. A term is worth aiming at when 0 to 2 of the first 25 apps already
// start their name with it and the first app has few ratings (under 5 000); 5 or more such names: avoid.
export const FEW_RATINGS = 5000;
const en = (n) => n.toLocaleString("en-US");
export function exploreVerdict({ startsWith = 0, firstRatings = 0, total = 0 } = {}) {
  if (!total) return { key: "gagnable", label: "winnable", why: "No app shows up for this term." };
  if (startsWith >= 5) return { key: "eviter", label: "avoid", why: `${startsWith} of the first 25 names already start with this term.` };
  if (startsWith <= 2 && firstRatings < FEW_RATINGS) {
    const lead = startsWith === 0 ? "No name" : startsWith === 1 ? "Only one name" : "Only two names";
    return { key: "gagnable", label: "winnable", why: `${lead} of the first 25 start${startsWith === 1 ? "s" : ""} with this term and the first app has fewer than ${en(FEW_RATINGS)} ratings.` };
  }
  return {
    key: "difficile", label: "hard",
    why: startsWith > 2 ? `${startsWith} of the first 25 names already start with this term.` : `The first app has ${en(firstRatings)} ratings.`,
  };
}
export function exploreSummary(comp) {
  const list = comp?.list || [];
  const startsWith = list.slice(0, 25).filter((x) => x.title === "start").length;
  const first = list[0] || null;
  const firstRatings = first?.ratings || 0;
  return {
    total: list.length, startsWith, firstRatings,
    first: first ? { name: first.name, ratings: firstRatings } : null,
    top: list.slice(0, 10).map((x) => ({ pos: x.pos, id: x.id, name: x.name, seller: x.seller, ratings: x.ratings, rating: x.rating, icon: x.icon, starts: x.title === "start", ours: x.ours })),
    ours: comp?.ours || [],
    difficulty: comp?.difficulty ? { score: comp.difficulty.score, level: comp.difficulty.level } : null,
    verdict: exploreVerdict({ startsWith, firstRatings, total: list.length }),
  };
}
// One term in one country. Popularity needs Apple Ads (not connected here yet); hints and competition always answer.
// Parts that fail come back empty with an error flag instead of failing the whole answer.
export async function explore(term, country, opts) {
  const ourIds = opts?.ourIds || [];
  const [h, c] = await Promise.allSettled([hints(term, country), competition(term, country, ourIds, { maxWait: opts?.maxWait })]);
  const out = { term, country, popularity: { value: null, source: null, unavailable: true }, related: [] };
  out.hints = h.status === "fulfilled" ? { rows: h.value.rows.filter((t) => t.toLowerCase() !== term), supported: h.value.supported !== false } : { rows: [], supported: true, error: true };
  if (c.status === "fulfilled") { out.competition = exploreSummary(c.value); out.competitionRaw = c.value; }
  else if (c.reason instanceof Busy) throw c.reason;
  else { out.competition = null; out.competitionError = true; }
  return out;
}

// ---------- first ten over time ----------
// The history of one term from its daily snapshots ({ day, ids } oldest first): what moved, and each app seen in the first ten.
export function summarizeTops(days, names = {}) {
  if (!days.length) return { days: 0, first: null, last: null, entries: 0, exits: 0, leaderChanges: 0, leaderShare: null, apps: [] };
  let entries = 0, exits = 0, leaderChanges = 0;
  const seen = new Map();
  const leaders = new Map();
  days.forEach(({ day, ids }, i) => {
    const prev = i ? days[i - 1].ids : null;
    if (prev) {
      const before = new Set(prev), now = new Set(ids);
      entries += ids.filter((id) => !before.has(id)).length;
      exits += prev.filter((id) => !now.has(id)).length;
      if (prev[0] && ids[0] && prev[0] !== ids[0]) leaderChanges++;
    }
    if (ids[0]) leaders.set(ids[0], (leaders.get(ids[0]) || 0) + 1);
    ids.forEach((id, j) => {
      const s = seen.get(id) || { daysIn: 0, best: j + 1, firstDay: day };
      s.daysIn++; s.best = Math.min(s.best, j + 1);
      seen.set(id, s);
    });
  });
  const last = days[days.length - 1], first = days[0];
  const lastPos = new Map(last.ids.map((id, j) => [id, j + 1])), firstIds = new Set(first.ids);
  const apps = [...seen.entries()].map(([id, s]) => ({
    id, name: names[id] || id, pos: lastPos.get(id) ?? null, best: s.best, daysIn: s.daysIn,
    entered: !firstIds.has(id) ? s.firstDay : null, left: !lastPos.has(id),
  })).sort((a, b) => (a.pos ?? 99) - (b.pos ?? 99) || b.daysIn - a.daysIn);
  return {
    days: days.length, first: first.day, last: last.day, entries, exits, leaderChanges,
    leaderShare: leaders.size ? Math.round((Math.max(...leaders.values()) / days.length) * 100) : null, apps,
  };
}
// A term looked up by hand leaves today's first ten in a small store ({ names, tops, seen }), at most 400 terms for 90 days.
export function noteTop(store, term, country, top, day = new Date().toISOString().slice(0, 10)) {
  store = store && store.tops ? store : { names: {}, tops: {}, seen: {} };
  if (!Array.isArray(top) || !top.length) return store;
  const k = `${country}|${term}`;
  (store.tops[k] ??= {})[day] = top.slice(0, 10).map((x) => String(x.id));
  for (const x of top.slice(0, 10)) store.names[`${country}:${x.id}`] = String(x.name || "").slice(0, 80);
  store.seen[k] = day;
  const cut = new Date(Date.parse(day) - 90 * 864e5).toISOString().slice(0, 10);
  for (const [key, days] of Object.entries(store.tops)) {
    for (const d of Object.keys(days)) if (d < cut) delete days[d];
    if (!Object.keys(days).length) { delete store.tops[key]; delete store.seen[key]; }
  }
  const keys = Object.keys(store.tops);
  if (keys.length > 400) for (const key of keys.sort((a, b) => (store.seen[a] || "").localeCompare(store.seen[b] || "")).slice(0, keys.length - 400)) { delete store.tops[key]; delete store.seen[key]; }
  const used = new Set(Object.entries(store.tops).flatMap(([key, days]) => Object.values(days).flat().map((id) => `${key.split("|")[0]}:${id}`)));
  for (const id of Object.keys(store.names)) if (!used.has(id)) delete store.names[id];
  return store;
}
// Daily tops of the ranks job win over a lookup made the same day: that series never misses a day.
export function topHistory(term, country, tracked, explored) {
  const k = `${country}|${term}`;
  const byDay = { ...(explored?.tops?.[k] || {}), ...(tracked?.tops?.[k] || {}) };
  const all = { ...(explored?.names || {}), ...(tracked?.names || {}) }, names = {};
  for (const ids of Object.values(byDay)) for (const id of ids) names[id] = all[`${country}:${id}`] || id;
  const days = Object.keys(byDay).sort().map((day) => ({ day, ids: byDay[day] }));
  return { tracked: !!tracked?.tops?.[k], ...summarizeTops(days, names) };
}

// ---------- names → tracked terms ----------
// "Term: Brand", "Term - Brand", "Brand : Term" → the parts that are not the brand, lower-cased.
const parts = (name) => String(name || "").split(/\s*[:：]\s*|\s+[-–—]\s+/u).map((p) => p.trim()).filter(Boolean);
// Only a part that is the brand itself goes: "Running Log: Run" keeps "running log".
export function nameTerms(name, brand) {
  const b = squash(brand);
  return parts(name).filter((p) => { const s = squash(p); return s && s !== b; }).map((p) => p.toLowerCase());
}
// The brand of an app, from its names in every locale: the part that comes back most often across locales.
// With a tie (one locale, or every locale translated), the last part: names put the search term first and the brand last.
// A name of one part is all brand, so it gives no term.
export function brandOf(names) {
  const count = new Map(), sample = new Map();
  let last = null;
  for (const n of names) {
    const ps = parts(n);
    if (!ps.length) continue;
    for (const p of new Set(ps.map(squash))) count.set(p, (count.get(p) || 0) + 1);
    for (const p of ps) if (!sample.has(squash(p))) sample.set(squash(p), p);
    if (ps.length > 1 && !last) last = squash(ps[ps.length - 1]);
  }
  if (!count.size) return "";
  const top = Math.max(...count.values());
  const best = [...count.entries()].filter(([, c]) => c === top).map(([k]) => k);
  const pick = best.length === 1 ? best[0] : best.includes(last) ? last : best[best.length - 1];
  return sample.get(pick) || "";
}
// App Store Connect locale → storefront. Locales with a region ("fr-FR") use it; the rest are listed here. China stays out.
const LOCALE_CC = { ja: "JP", ko: "KR", it: "IT", sv: "SE", da: "DK", fi: "FI", no: "NO", cs: "CZ", sk: "SK", hu: "HU", ro: "RO", hr: "HR", el: "GR", he: "IL", id: "ID", ms: "MY", th: "TH", tr: "TR", uk: "UA", vi: "VN", pl: "PL", ru: "RU", hi: "IN", ca: "ES", "zh-Hant": "TW", "es-419": "MX" };
export function storefrontOf(locale) {
  if (LOCALE_CC[locale]) return LOCALE_CC[locale];
  const m = /^[a-z]{2,3}-([A-Z]{2})$/.exec(locale);
  return m && m[1] !== "CN" ? m[1] : null;
}
