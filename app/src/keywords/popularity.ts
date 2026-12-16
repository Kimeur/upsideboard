// @ts-nocheck: ported from the stats dashboard (kwsearch.mjs related/ideas/popular, keywords.mjs, kwvocab.mjs), plain
// JavaScript in a .ts file like play.ts. Everything here goes through one account's Apple Ads client (ads.call).
//   related(ads, term, country, appId)  Apple Ads keyword suggestions seeded with the term (its popularity, even rare);
//   ideas(ads, country, appId)          Apple's own keyword ideas for one app;
//   popular(ads, term, country)         the top App Store searches containing the term (Search Term Popularity);
//   nicheOf(app)                        what an app is about, read from its own store listing (no list in the code);
//   keywordTargets(...)                 the daily "terms to aim for" of an account (stats' keywords.json).
import { Busy, competition, squash } from "./lookup";

export const GENRES = ["BUSINESS", "EDUCATION", "ENTERTAINMENT", "FINANCE", "FOOD_DRINK", "GAMES", "HEALTH_FITNESS", "LIFESTYLE", "PHOTO_VIDEO", "PRODUCTIVITY_UTILITIES", "SHOPPING", "SOCIAL_NETWORKING", "SPORTS", "TRAVEL"];
// App Store Connect category → Apple Ads popularity genre.
const GENRE_OF = {
  BUSINESS: "BUSINESS", EDUCATION: "EDUCATION", BOOKS: "EDUCATION", REFERENCE: "EDUCATION", ENTERTAINMENT: "ENTERTAINMENT", MUSIC: "ENTERTAINMENT",
  NEWS: "ENTERTAINMENT", MAGAZINES_AND_NEWSPAPERS: "ENTERTAINMENT", FINANCE: "FINANCE", FOOD_AND_DRINK: "FOOD_DRINK", GAMES: "GAMES",
  HEALTH_AND_FITNESS: "HEALTH_FITNESS", MEDICAL: "HEALTH_FITNESS", LIFESTYLE: "LIFESTYLE", PHOTO_AND_VIDEO: "PHOTO_VIDEO", GRAPHICS_AND_DESIGN: "PHOTO_VIDEO",
  PRODUCTIVITY: "PRODUCTIVITY_UTILITIES", UTILITIES: "PRODUCTIVITY_UTILITIES", DEVELOPER_TOOLS: "PRODUCTIVITY_UTILITIES", WEATHER: "PRODUCTIVITY_UTILITIES",
  NAVIGATION: "TRAVEL", SHOPPING: "SHOPPING", SOCIAL_NETWORKING: "SOCIAL_NETWORKING", SPORTS: "SPORTS", TRAVEL: "TRAVEL",
};
export const genreOf = (category) => GENRE_OF[String(category || "").toUpperCase()] ?? null;

const HOUR = 3600e3;
const cache = new Map();
async function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 800) for (const [k, v] of cache) if (Date.now() - v.at > 6 * HOUR) cache.delete(k);
  if (cache.size > 800) cache.delete(cache.keys().next().value);
  return value;
}
export const _clearCache = () => cache.clear();

const iso = (d) => d.toISOString().slice(0, 10);
// Last full Sunday–Saturday week in UTC.
export function lastWeek(now = new Date()) {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  end.setUTCDate(end.getUTCDate() - end.getUTCDay() - 1);
  const start = new Date(end); start.setUTCDate(end.getUTCDate() - 6);
  return { start: iso(start), end: iso(end) };
}

// Cache keys carry the Apple Ads account: two accounts never share an answer.
export function related(ads, account, term, country, appId) {
  return cached(`rel|${account}|${appId}|${country}|${term}`, 6 * HOUR, async () => {
    const r = await ads.call("POST", "suggestions/keywords/query", {
      filters: [
        { field: "promotedObjectId", operator: "EQUALS", value: [String(appId)] },
        { field: "promotedObjectType", operator: "EQUALS", value: ["APPSTORE_APP"] },
        { field: "terms", operator: "IN", value: [term] },
        { field: "countriesOrRegions", operator: "IN", value: [country] },
      ],
      pagination: { offset: 0, pageSize: 50 },
    });
    const rows = (r?.result ?? []).map((x) => ({ term: x.text, popularity: x.popularity ?? null })).sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
    const t = squash(term);
    return { exact: rows.find((x) => squash(x.term) === t)?.popularity ?? null, rows };
  });
}

export function ideas(ads, account, country, appId) {
  return cached(`ideas|${account}|${appId}|${country}`, 6 * HOUR, async () => {
    const r = await ads.call("POST", "suggestions/keywords/query", {
      filters: [
        { field: "promotedObjectId", operator: "EQUALS", value: [String(appId)] },
        { field: "promotedObjectType", operator: "EQUALS", value: ["APPSTORE_APP"] },
        { field: "countriesOrRegions", operator: "IN", value: [country] },
      ],
      pagination: { offset: 0, pageSize: 100 },
    });
    return { rows: (r?.result ?? []).map((x) => ({ term: x.text, popularity: x.popularity ?? null })).sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0)) };
  });
}

export function popular(ads, account, term, country) {
  const week = lastWeek();
  return cached(`pop|${account}|${country}|${term}|${week.start}`, 6 * HOUR, async () => {
    const r = await ads.call("POST", "insights/apps/search-term-popularity/query", {
      fields: ["rankInGenre", "searchPopularity1to100"],
      filters: [
        { field: "countryOrRegion", operator: "EQUALS", value: country },
        { field: "genre", operator: "IN", value: GENRES },
        { field: "searchTerm", operator: "CONTAINS", value: term },
      ],
      sorting: [{ field: "searchPopularity1to100", order: "DESC" }],
      timeRange: { start: week.start, end: week.end, granularity: "WEEKLY_SUN_SAT" },
      pagination: { offset: 0, pageSize: 100 },
    });
    const best = new Map();
    for (const x of r?.result?.rows ?? []) {
      const k = String(x.searchTerm).toLowerCase();
      if (!best.has(k)) best.set(k, { term: k, genre: x.genre, rankInGenre: x.rankInGenre, popularity: x.searchPopularity1to100 ?? null });
    }
    return { week, rows: [...best.values()] };
  });
}

// Exact popularity of a term for the Explorer: Search Term Popularity first, then the keyword suggestions seen from one
// of the account's live apps (Apple gives a popularity for rare terms there too).
export async function explorePopularity(ads, account, term, country, refApp) {
  let rows = [];
  try {
    const p = await popular(ads, account, term, country);
    rows = p.rows || [];
    const hit = rows.find((x) => x.term === term);
    if (hit?.popularity != null) return { value: hit.popularity, source: "popularity", rows, week: p.week };
  } catch (e) { console.error(`explore popular: ${String(e.message).slice(0, 200)}`); }
  if (refApp) {
    try {
      const r = await related(ads, account, term, country, refApp);
      if (r.exact != null) return { value: r.exact, source: "suggestions", rows };
    } catch (e) { console.error(`explore related: ${String(e.message).slice(0, 200)}`); }
  }
  return { value: null, source: null, rows };
}

// ---------- what an app is about ----------
// Filler words of the languages the App Store mostly serves: never a sign that a term is about the app.
const STOP = `a an and the for of to in on my with near me by at is it's your you app apps free pro plus best top new easy simple daily online offline
 mobile iphone ipad ios lite hd ai et de du des la le les l d pour en un une au aux avec sans mon ma mes gratuit gratuite gratuits appli application
 und für fur der die das mit ohne mein meine kostenlos y el los las para con sin mi gratis e o do da dos das em com sem meu minha`.split(/\s+/);
const plain = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
const stop = new Set(STOP.map(plain));
const wordsOf = (s) => plain(s).replace(/&/g, " and ").split(/[^\p{L}\p{N}']+/u).filter(Boolean);

// The niche of one app, from its own listing in every locale: Apple Ads genres (its categories), storefronts (where its
// listing is localized), and the words of its names, subtitles and keyword fields (minus the brand and filler words).
// app: { categories: [ASC category ids], listing: [{ cc, live, primary, name, subtitle, keywords }], brand }
export function nicheOf(app, maxMarkets = 8) {
  const genres = [...new Set((app.categories || []).map(genreOf).filter(Boolean))];
  const live = (app.listing || []).filter((x) => x.live && x.cc);
  const rows = live.length ? live : (app.listing || []).filter((x) => x.cc);
  const markets = [...new Set([...rows.filter((x) => x.primary), ...rows].map((x) => x.cc))].slice(0, maxMarkets);
  const brand = new Set(wordsOf(app.brand));
  const vocab = new Set();
  for (const x of app.listing || []) {
    for (const w of wordsOf(`${x.name} ${x.subtitle} ${String(x.keywords || "").replace(/,/g, " ")}`)) {
      const bare = w.replace(/'s$|'$/g, "");
      if (stop.has(bare) || brand.has(bare) || /^\d+$/.test(bare)) continue;
      // Latin words of one or two letters say nothing; other scripts are kept as they are.
      if (/^[\p{Script=Latin}']+$/u.test(bare) && bare.length < 3) continue;
      vocab.add(bare);
    }
  }
  return { genres, markets, vocab };
}

// A popular search is about the app when one of its words is a word of the app's listing (or, for a script we cannot
// split into words, when it holds one). Plurals and simple endings count ("recipe" matches "recipes").
// Filler words and Latin words of one or two letters never make a match ("ai" is not "ais").
const stem = (w) => w.replace(/(ies|es|s)$/, "");
const weak = (w) => stop.has(w) || stop.has(w.replace(/'s$|'$/g, "")) || (/^[\p{Script=Latin}\p{N}']+$/u.test(w) && w.length < 3);
export function matches(term, vocab) {
  const ws = wordsOf(term).filter((w) => !weak(w));
  const stems = new Set([...vocab].map(stem).filter((s) => s.length >= 3));
  if (ws.some((w) => vocab.has(w) || (stem(w).length >= 3 && stems.has(stem(w))))) return true;
  return [...vocab].some((v) => !/^[\p{Script=Latin}\p{N}']+$/u.test(v) && v.length > 1 && plain(term).includes(v));
}
// The first word of the term that is neither in the app's listing nor a filler word: most of the time another brand,
// an organisation or a place. null when every word is known (or written in a script we cannot judge).
export function unknownWord(term, vocab) {
  const stems = new Set([...vocab].map(stem));
  for (const w of wordsOf(term)) {
    if (/^\d+$/.test(w) || w.length === 1) continue;
    if (!/^[\p{Script=Latin}\p{N}']+$/u.test(w)) continue;
    const bare = w.replace(/'s$|'$/g, "");
    if (stop.has(w) || stop.has(bare) || vocab.has(bare) || stems.has(stem(bare))) continue;
    return w;
  }
  return null;
}

// Verdict of a term for an app (labels the dashboard shows): a term that is the #1 app's own name is a brand search.
const isBrand = (c, term) => { const n = squash(c?.list?.[0]?.name), t = squash(term); return !!n && !!t && (n.startsWith(t) || t.startsWith(n)); };
export function verdict(c, pop, term, unknown) {
  if (!c) return "Unknown";
  const first = c.list?.[0];
  if (isBrand(c, term) && c.startsWith <= 2) return "Brand";
  if (unknown) return "To check";
  if (c.startsWith >= 5 || (first?.ratings ?? 0) > 100_000) return "Hard";
  if (c.startsWith <= 2 && (first?.ratings ?? 0) < 5_000 && pop >= 20) return "Target";
  return "Possible";
}

// Same version as the stats dashboard's keywords.json: the dashboard reads the rows when rules >= 3.
export const RULES = 3;
// The terms to aim for, per live app and storefront (stats' keywords.json).
// apps: [{ id, name, brand, categories, listing }]; the Search Term Popularity tables are read once per country and genre.
// Resumable: progress ({ week, done: ["<app>|<country>"], rows, errors }) carries what earlier slices finished, and at
// deadline (ms) the pass returns { partial: true, progress } after the market in hand. A new week starts over.
export async function keywordTargets({ ads, account, apps, candidates = 8, log = (_m) => {}, gap, progress = null, deadline = Infinity, background = false }) {
  const week = lastWeek();
  const tables = new Map();
  const same = progress && progress.week?.start === week.start && Array.isArray(progress.done);
  const done = new Set(same ? progress.done : []);
  const rows = same ? [...(progress.rows || [])] : [];
  let errors = same ? progress.errors || 0 : 0;
  for (const app of apps) {
    const n = nicheOf(app);
    if (!n.genres.length || !n.vocab.size) { log(`${app.id}: no category or listing words, skipped`); continue; }
    for (const country of n.markets) {
      const mk = `${app.id}|${country}`;
      if (done.has(mk)) continue;
      if (Date.now() >= deadline) return { partial: true, progress: { week, done: [...done], rows, errors } };
      const found = new Map();
      for (const genre of n.genres) {
        const key = `${country}|${genre}`;
        if (!tables.has(key)) {
          const got = [];
          try {
            for (let offset = 0; offset < 1000; offset += 500) {
              const r = await ads.call("POST", "insights/apps/search-term-popularity/query", {
                fields: ["searchTerm", "rankInGenre", "searchPopularity1to100", "searchPopularityInGenre"],
                filters: [{ field: "countryOrRegion", operator: "EQUALS", value: country }, { field: "genre", operator: "EQUALS", value: genre }],
                sorting: [{ field: "rankInGenre", order: "ASC" }],
                timeRange: { start: week.start, end: week.end, granularity: "WEEKLY_SUN_SAT" },
                pagination: { offset, pageSize: 500 },
              });
              const page = r?.result?.rows ?? [];
              got.push(...page);
              if (page.length < 500) break;
            }
          } catch (e) { errors++; log(`popularity ${key}: ${e.message}`); }
          tables.set(key, got);
        }
        for (const r of tables.get(key)) {
          const term = String(r.searchTerm || "").toLowerCase();
          if (!term || !matches(term, n.vocab)) continue;
          const prev = found.get(term);
          if (!prev || r.searchPopularity1to100 > prev.popularity) found.set(term, { term, genre, rankInGenre: r.rankInGenre, popularity: r.searchPopularity1to100 ?? null });
        }
      }
      const picked = [...found.values()].sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0)).slice(0, candidates);
      // This market's rows join the pass only once the market is whole: a slice that ends inside it redoes it.
      const marketRows = [];
      for (const p of picked) {
        let c = null;
        try { c = await competition(p.term, country, [app.id], { maxAge: 20 * 3600e3, background, until: deadline, ...(gap ? { gap } : {}) }); }
        catch (e) {
          if (e instanceof Busy) return { partial: true, progress: { week, done: [...done], rows, errors } };
          errors++; log(`competition ${country}: ${e.message}`);
        }
        const unknown = unknownWord(p.term, n.vocab);
        const first = c?.list?.[0];
        marketRows.push({
          appId: String(app.id), app: app.brand || app.name, country, term: p.term, genre: p.genre, rankInGenre: p.rankInGenre, popularity: p.popularity,
          startsWith: c?.startsWith ?? null, top1Name: first?.name ?? null, top1Ratings: first?.ratings ?? null,
          ourRank: c?.ours?.[0]?.pos ?? null, verdict: verdict(c, p.popularity ?? 0, p.term, unknown), unknown, offTopic: false,
          topNames: c ? c.list.slice(0, 5).map((x) => x.name.slice(0, 80)) : null,
          apple: c ? c.list.slice(0, 3).filter((x) => /^apple( inc\.?)?$/i.test(String(x.seller || "").trim())).length : null,
        });
      }
      rows.push(...marketRows);
      done.add(mk);
    }
  }
  return { generatedAt: new Date().toISOString(), rules: RULES, week, markets: {}, rows, errors };
}

// The best Target terms (3 per app and storefront) join the daily ranks list.
export function targetTerms(kw, perMarket = 3) {
  const per = new Map();
  for (const r of (kw?.rows || []).filter((x) => x.verdict === "Target").sort((x, y) => (y.popularity ?? 0) - (x.popularity ?? 0))) {
    const k = `${r.appId}|${r.country}`;
    const list = per.get(k) ?? per.set(k, []).get(k);
    if (list.length < perMarket) list.push({ appId: String(r.appId), app: r.app, country: r.country, term: r.term, source: "keyword" });
  }
  return [...per.values()].flat();
}
