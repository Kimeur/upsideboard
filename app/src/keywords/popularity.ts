// @ts-nocheck: ported from the stats dashboard (kwsearch.mjs related/ideas/popular, keywords.mjs, kwvocab.mjs), plain
// JavaScript in a .ts file like play.ts. Everything here goes through one account's Apple Ads client (ads.call).
//   related(ads, term, country, appId)  Apple Ads keyword suggestions seeded with the term (its popularity, even rare);
//   ideas(ads, country, appId)          Apple's own keyword ideas for one app;
//   popular(ads, term, country)         the top App Store searches containing the term (Search Term Popularity);
//   nicheOf(app)                        what an app is about, read from its own store listing (no list in the code);
//   keywordTargets(...)                 the daily "terms to aim for" of an account (stats' keywords.json).
import { Busy, competition, squash, unaccent } from "./lookup";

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
 und für fur der die das mit ohne mein meine kostenlos y el los las para con sin mi gratis e o do da dos das em com sem meu minha
 для до на не по от из за или без мой моя бесплатно бесплатный бесплатные безкоштовно приложение приложения додаток додатки программа айфон айфона
 в с и к о у з і й та від при про що как что
 في من مع على عن الى إلى او أو بدون مجاني مجانا مجانية تطبيق تطبيقات برنامج ايفون للايفون
 של עם על את בלי חינם אפליקציה אפליקציות אייפון για με και το τα του της στο δωρεάν εφαρμογή εφαρμογές
 के का की में से और लिए मुफ्त फ्री ऐप एप
 無料 アプリ 免費 免费 應用 应用 軟體 软件 무료 앱 어플 ฟรี แอป แอพ`.split(/\s+/);
const plain = unaccent;
const stop = new Set(STOP.map(plain));
const wordsOf = (s) => plain(s).replace(/&/g, " and ").split(/[^\p{L}\p{N}\p{M}']+/u).filter(Boolean);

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

// The listing words that count in one storefront: its own languages, English (indexed next to them almost everywhere) and
// the app's primary language. "metas" in the Spanish keyword field says nothing about "meta ai" searched in Ukraine.
export function vocabFor(app, country) {
  return nicheOf({ ...app, listing: (app.listing || []).filter((x) => x.cc === country || x.primary || /^en\b/i.test(x.locale || "")) }).vocab;
}

const LATIN = /^[\p{Script=Latin}\p{N}']+$/u;
// Scripts written without spaces (or, for Korean, with words glued together): a word is looked for inside the text.
// Everywhere else (Cyrillic, Arabic, Hebrew, Greek, Indic…) words are compared whole: "до" is not a word of "документов".
const GLUED = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]/u;
const stem = (w) => w.replace(/(ies|es|s)$/, "");
const bareOf = (w) => w.replace(/'s$|'$/g, "");
const weak = (w) => stop.has(w) || stop.has(bareOf(w)) || (LATIN.test(w) && w.length < 3);
// Without the Arabic article ("المعلم" is "معلم").
const core = (w) => (/^ال\p{L}{3,}$/u.test(w) ? w.slice(2) : w);
// Same word, give or take its ending: English plurals, or up to two letters after a shared start of four or more in the
// other alphabets ("виджет" and "виджеты").
function sameWord(a, b) {
  if (a === b) return true;
  if (LATIN.test(a) !== LATIN.test(b) || GLUED.test(a) || GLUED.test(b)) return false;
  if (LATIN.test(a)) return stem(a).length >= 3 && stem(a) === stem(b);
  const [x, y] = [core(a), core(b)].sort((u, v) => u.length - v.length);
  return x === y || (x.length >= 4 && y.length - x.length <= 2 && y.startsWith(x));
}
// Words too vague to put a term in the niche on their own: "times" in Japan is a car park, whatever "tide times" says in
// the listing. They stay known words: "tide times" is kept for its "tide".
const VAGUE = new Set("time times day days hour hours one first".split(" "));
// Letters of a word, vowel signs not counted.
const letters = (w) => w.replace(/\p{M}/gu, "").length;
// The text without a listing word written inside it, or the text unchanged when it is not there. A katakana word of one or
// two characters only counts as a word of its own: "バス" (bass) is not in "バスケット" (basketball) or "ウイルスバスター".
const KATA = "[\\p{Script=Katakana}ー]";
const shortKata = new RegExp(`^${KATA}{1,2}$`, "u");
const without = (text, v) => (shortKata.test(v) ? text.replace(new RegExp(`(?<!${KATA})${v}(?!${KATA})`, "gu"), " ") : text.split(v).join(" "));
const gluedIn = (vocab) => [...vocab].filter((v) => GLUED.test(v) && v.length > 1).sort((a, b) => b.length - a.length);

// A popular search may be about the app when one of its words is a word of the app's listing (or, in a script without
// spaces, when it holds one). Filler words and Latin words of one or two letters never make a match ("ai" is not "ais").
export function matches(term, vocab) {
  const inside = gluedIn(vocab);
  return wordsOf(term).some((w) => !weak(w) && !VAGUE.has(bareOf(w)) && (GLUED.test(w) ? inside.some((v) => without(w, v) !== w) : [...vocab].some((v) => sameWord(bareOf(w), v))));
}
// The first word of the term that is neither in the app's listing nor a filler word: most of the time another brand,
// an organisation, a place or another kind of app. null when every word is known.
export function unknownWord(term, vocab) {
  const inside = gluedIn(vocab), fillers = [...stop].filter((w) => GLUED.test(w));
  for (const w of wordsOf(term)) {
    const bare = bareOf(w);
    if (/^\d+$/.test(w) || letters(w) <= 1 || stop.has(w) || stop.has(bare)) continue;
    if (GLUED.test(w)) {
      // What is left once the known words are taken out ("구글캘린더" minus "캘린더" leaves "구글"). One character is a particle.
      let rest = w;
      for (const v of [...inside, ...fillers]) rest = without(rest, v);
      if (rest.split(/[\s\p{N}']+/u).some((x) => letters(x) > 1 && !stop.has(x) && !vocab.has(x) && !inside.some((v) => v.includes(x)))) return w;
      continue;
    }
    if (![...vocab].some((v) => sameWord(bare, v))) return w;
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

// The dashboard reads the rows when rules >= 3 (the stats dashboard's keywords.json). A new number makes every account's
// list be computed again: 4 = words compared per storefront language, and unknown words judged in every script; 5 = vague words ("times") no longer enough alone;
// 6 = Japanese voicing marks and Indic and Thai vowel signs kept, short katakana words compared whole.
export const RULES = 6;
// The terms to aim for, per live app and storefront (stats' keywords.json).
// apps: [{ id, name, brand, categories, listing }]; the Search Term Popularity tables are read once per country and genre.
// Resumable: progress ({ rules, week, done: ["<app>|<country>"], rows, errors }) carries what earlier slices finished, and at
// deadline (ms) the pass returns { partial: true, progress } after the market in hand. A new week starts over.
export async function keywordTargets({ ads, account, apps, candidates = 8, log = (_m) => {}, gap, progress = null, deadline = Infinity, background = false }) {
  const week = lastWeek();
  const tables = new Map();
  const same = progress && progress.rules === RULES && progress.week?.start === week.start && Array.isArray(progress.done);
  const done = new Set(same ? progress.done : []);
  const rows = same ? [...(progress.rows || [])] : [];
  let errors = same ? progress.errors || 0 : 0;
  for (const app of apps) {
    const n = nicheOf(app);
    if (!n.genres.length || !n.vocab.size) { log(`${app.id}: no category or listing words, skipped`); continue; }
    for (const country of n.markets) {
      const mk = `${app.id}|${country}`;
      if (done.has(mk)) continue;
      if (Date.now() >= deadline) return { partial: true, progress: { rules: RULES, week, done: [...done], rows, errors } };
      const found = new Map(), vocab = vocabFor(app, country);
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
          if (!term || !matches(term, vocab)) continue;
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
          if (e instanceof Busy) return { partial: true, progress: { rules: RULES, week, done: [...done], rows, errors } };
          errors++; log(`competition ${country}: ${e.message}`);
        }
        const unknown = unknownWord(p.term, vocab);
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
