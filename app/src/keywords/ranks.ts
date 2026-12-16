// @ts-nocheck: ported from the stats dashboard's ranks.mjs, plain JavaScript in a .ts file like play.ts.
// Where each app of one App Store Connect account ranks for its own name terms, once a day.
//   Tracked terms: the search term of each app's store name in every locale, live and upcoming
//   ("Tide Times: Jotly" → "tide times" in that locale's storefront), so a rename can be measured.
//   Position: the app's place in the first 200 results of the iTunes Search API (0 = not in the first 200). It is close
//   to the App Store's own search order, not identical.
// The whole state is one JSON object (the "history"), kept by the caller between runs. A run cut short resumes where it
// stopped: the list of terms is fixed for the day and each term is checked once a day.
import { brandOf, Busy, DEPTH, nameTerms, search, storefrontOf } from "./lookup";

export const SAME_DAY = 20 * 3600e3;
// One server address gets about 28,800 iTunes calls a day (one every 3 s). A quarter stays free for page searches;
// the rest is shared equally by the connections, minus what a connection's weekly keyword pass costs per day.
export const JOB_BUDGET = 21_600;
const TARGETS_PER_DAY = 80;
export const MIN_TERMS = 30;
// The number of terms one connection may track each day when `connections` share `budget` calls.
export function fairShare(connections, budget = JOB_BUDGET) {
  const n = Math.max(1, connections);
  return Math.max(MIN_TERMS, Math.min(MAX_TERMS, Math.floor(budget / n) - TARGETS_PER_DAY));
}
export const MAX_TERMS = 300; // per account: 300 × 3 s = 15 min of iTunes calls a day at most
const KEEP_DAYS = 400, TOP_DAYS = 90;
const isLive = (info) => /READY_FOR_(DISTRIBUTION|SALE)/.test(info.attributes.state || info.attributes.appStoreState || "");
const today = () => new Date().toISOString().slice(0, 10);

// Terms from the store names of the apps on sale, the ids of those apps, and each app's listing per locale
// (name, subtitle, keyword field; live and upcoming), so the page never advises a term a listing already holds.
// io.all(path): every item of an App Store Connect list.
export async function namesFromStore(io, log = (_m) => {}) {
  const terms = [], liveApps = new Set(), listings = {}, apps = [];
  for (const a of await io.all("/v1/apps?fields[apps]=name,bundleId,primaryLocale&limit=200")) {
    let infos = [];
    try { infos = await io.all(`/v1/apps/${a.id}/appInfos?fields[appInfos]=state,appStoreState,primaryCategory,secondaryCategory&include=primaryCategory,secondaryCategory&limit=10`); }
    catch (e) { log(`appInfos ${a.id}: ${e.message}`); continue; }
    const appLive = infos.some(isLive);
    if (appLive) liveApps.add(String(a.id));
    const list = [];
    for (const info of infos) {
      const live = isLive(info);
      let locs = [];
      try { locs = await io.all(`/v1/appInfos/${info.id}/appInfoLocalizations?fields[appInfoLocalizations]=locale,name,subtitle&limit=200`); }
      catch (e) { log(`names ${a.id}: ${e.message}`); continue; }
      for (const l of locs) list.push({ locale: l.attributes.locale, cc: storefrontOf(l.attributes.locale), primary: l.attributes.locale === a.attributes.primaryLocale, live, name: l.attributes.name || "", subtitle: l.attributes.subtitle || "", keywords: "" });
    }
    // The brand is what stays the same across this app's names; the rest of each name is its search term.
    // Live and upcoming names each have their own: a rename can change the brand too.
    const brands = { true: brandOf(list.filter((x) => x.live).map((x) => x.name)), false: brandOf(list.filter((x) => !x.live).map((x) => x.name)) };
    if (appLive) for (const x of list) {
      if (!x.cc) continue;
      for (const term of nameTerms(x.name, brands[x.live])) terms.push({ appId: String(a.id), app: brands.true || brands[x.live] || a.attributes.name, country: x.cc, term, source: x.live ? "name" : "nextName" });
    }
    // Keyword field per locale, from the version on sale and the one being prepared.
    try {
      const versions = await io.all(`/v1/apps/${a.id}/appStoreVersions?filter[platform]=IOS&fields[appStoreVersions]=appStoreState,appVersionState&limit=10`);
      const onSale = (v) => /READY_FOR_(SALE|DISTRIBUTION)/.test(v.attributes.appVersionState || v.attributes.appStoreState || "");
      const done = /READY_FOR_(SALE|DISTRIBUTION)|REPLACED|REMOVED|REJECTED_BY_DEVELOPER|DEVELOPER_REMOVED/;
      const pick = [versions.find(onSale), versions.find((v) => !done.test(v.attributes.appVersionState || v.attributes.appStoreState || ""))].filter(Boolean);
      for (const v of pick) {
        const live = onSale(v);
        for (const l of await io.all(`/v1/appStoreVersions/${v.id}/appStoreVersionLocalizations?fields[appStoreVersionLocalizations]=locale,keywords&limit=200`)) {
          const row = list.find((x) => x.locale === l.attributes.locale && x.live === live) || list.find((x) => x.locale === l.attributes.locale);
          if (row && !row.keywords) row.keywords = l.attributes.keywords || "";
        }
      }
    } catch (e) { log(`keyword fields ${a.id}: ${e.message}`); }
    listings[String(a.id)] = list;
    // Categories of the live version (else the upcoming one): the keyword targets read Apple Ads popularity in them.
    const info = infos.find(isLive) || infos[0];
    const categories = info ? [info.relationships?.primaryCategory?.data?.id, info.relationships?.secondaryCategory?.data?.id].filter(Boolean) : [];
    apps.push({ id: String(a.id), name: a.attributes.name, brand: brands.true || brands.false || a.attributes.name, categories, live: appLive });
  }
  return { terms, liveApps, listings, apps };
}

const keyOf = (t) => `${t.appId}|${t.country}|${t.term}`;

// A term where the app has been outside the first 200 at its last UNRANKED_RUN checks is checked once a week, not
// every day: the answer barely changes and each check costs a call from the iTunes budget every account shares.
export const UNRANKED_RUN = 7;
const WEEK_DAYS = 7;
export function weeklyNow(ranks, day) {
  const days = Object.keys(ranks || {}).filter((d) => d < day).sort();
  if (days.length < UNRANKED_RUN) return false;
  if (!days.slice(-UNRANKED_RUN).every((d) => ranks[d] === 0)) return false;
  const last = days[days.length - 1];
  return (Date.parse(day) - Date.parse(last)) / 864e5 < WEEK_DAYS;
}
const topKey = (t) => `${t.country}|${t.term}`;

// One pass. Returns { history, checked, errors, done }; save(history) is called every 25 terms and at the end.
// opts.extra: more terms to track ({ appId, app, country, term, source }), after the name terms.
// opts.deadline: stop at that time (ms) with the day still open, so the job can give other accounts a turn; the next
// slice resumes where this one stopped. Returns stopped: true then.
export async function runRanks({ history, io, save, log = (_m) => {}, force = false, extra = [], maxTerms = MAX_TERMS, gap, deadline = Infinity, background = false }) {
  history = history && history.series ? history : { day: null, done: false, series: {} };
  const day = today();
  if (!force && history.day === day && history.done) return { history, checked: 0, errors: 0, skipped: true };

  // The list of terms is built once a day, then kept so a run that was cut short resumes on the same list.
  if (history.day !== day || !history.tracked || force) {
    let names = [], liveApps = null, listings = null, apps = null;
    let ascFailed = false;
    try { ({ terms: names, liveApps, listings, apps } = await namesFromStore(io, log)); } catch (e) { ascFailed = true; log(`store names: ${e.message}`); }
    if (listings && Object.keys(listings).length) history.listings = listings;
    if (apps && apps.length) history.apps = apps;
    // App Store Connect did not answer: yesterday's name terms are reused.
    if (!liveApps && history.tracked) names = history.tracked.filter((t) => t.source === "name" || t.source === "nextName");
    const onSale = (t) => !liveApps || liveApps.has(String(t.appId));
    const list = [], seen = new Set();
    const order = { name: 0, nextName: 1, manual: 2, keyword: 3 };
    for (const t of [...names, ...(typeof extra === "function" ? extra(history) : extra).filter(onSale)].sort((x, y) => order[x.source] - order[y.source])) {
      const k = keyOf(t);
      if (seen.has(k)) continue;
      seen.add(k); list.push(t);
    }
    if (list.length > maxTerms) log(`${list.length} terms, only the first ${maxTerms} are checked`);
    history.tracked = list.slice(0, maxTerms);
    history.day = day; history.done = false;
    // App Store Connect did not answer and there was no list to reuse: try again at the next pass.
    if (ascFailed && !history.tracked.length) history.tracked = null;
    for (const s of Object.values(history.series)) s.tracked = false;
  }

  let checked = 0, errors = history.tracked ? 0 : 1, streak = 0, stopped = false, weekly = 0;
  for (const t of history.tracked || []) {
    // Several failures in a row mean iTunes is blocking us: stop, and let the next pass pick up what is missing.
    if (streak >= 5) { errors++; log("5 failures in a row, stopping until the next pass"); break; }
    const s = (history.series[keyOf(t)] ??= { appId: t.appId, app: t.app, country: t.country, term: t.term, source: t.source, ranks: {} });
    s.source = t.source; s.app = t.app || s.app; s.tracked = true;
    if (s.ranks[day] !== undefined && !force) continue;
    if (!force && weeklyNow(s.ranks, day)) { weekly++; continue; }
    if (Date.now() >= deadline) { stopped = true; break; }
    try {
      // An answer fetched in the last 20 hours (by any account) is as good as a new one for a daily position.
      const results = await search(t.term, t.country, { maxAge: SAME_DAY, background, until: deadline, ...(gap ? { gap } : {}) });
      const i = results.findIndex((r) => r.id === String(t.appId));
      s.ranks[day] = i < 0 ? 0 : i + 1;
      // The first ten apps for the term that day, whoever they are: the term history shows who entered and who left.
      (((history.tops ??= {})[topKey(t)] ??= {}))[day] = results.slice(0, 10).map((x) => x.id);
      const names = (history.topNames ??= {});
      for (const x of results.slice(0, 10)) names[`${t.country}:${x.id}`] = x.name.slice(0, 80);
      checked++; streak = 0;
      if (checked % 25 === 0) await save(history);
    } catch (e) {
      // The slice ran out while waiting for a moment with Apple: not a failure, the next slice goes on.
      if (e instanceof Busy) { stopped = true; break; }
      errors++; streak++; log(`rank ${t.country}: ${e.message}`);
    }
  }
  // Old days go, so the record stays small.
  const cut = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  for (const [k, s] of Object.entries(history.series)) {
    for (const d of Object.keys(s.ranks)) if (d < cut) delete s.ranks[d];
    if (!Object.keys(s.ranks).length) delete history.series[k];
  }
  const topCut = new Date(Date.now() - TOP_DAYS * 864e5).toISOString().slice(0, 10);
  for (const [k, days] of Object.entries(history.tops || {})) {
    for (const d of Object.keys(days)) if (d < topCut) delete days[d];
    if (!Object.keys(days).length) delete history.tops[k];
  }
  if (history.topNames) {
    const used = new Set(Object.entries(history.tops || {}).flatMap(([k, days]) => Object.values(days).flat().map((id) => `${k.split("|")[0]}:${id}`)));
    for (const id of Object.keys(history.topNames)) if (!used.has(id)) delete history.topNames[id];
  }
  // A day with errors stays open: the next pass retries only what is missing.
  history.done = errors === 0 && !stopped;
  await save(history);
  return { history, checked, errors, done: history.done, skipped: false, stopped, weekly };
}

// What the dashboard reads (the stats ranks.json): the last 180 days of each series, and the account's listings.
export function ranksView(history) {
  if (!history?.series) return null;
  const cut = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10);
  const rows = Object.values(history.series)
    .map((s) => ({ appId: s.appId, app: s.app, country: s.country, term: s.term, source: s.source, tracked: s.tracked !== false, ranks: Object.entries(s.ranks).filter(([d]) => d >= cut).sort(), unknown: null, offTopic: false }))
    .filter((r) => r.ranks.length);
  return { generatedAt: new Date().toISOString(), depth: DEPTH, lastDay: history.day || null, markets: {}, listings: history.listings || {}, rows };
}
