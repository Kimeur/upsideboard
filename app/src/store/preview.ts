// @ts-nocheck: ported from the stats dashboard's storepreview.mjs (plain JavaScript in a .ts file, like play.ts).
// Store listing preview: how one app looks on the App Store in one language.
// Live listing from the public iTunes Lookup API (storefront + language), plus App Store Connect for what the lookup
// does not give (subtitle, promotional text) and for the languages that exist in App Store Connect but are not live yet.
// The pure helpers are exported for the tests; createStorePreview() does the network calls with a small in-memory cache.

// Storefront (country) and lookup language for each App Store Connect locale. A locale with a region uses that
// region's storefront; the others need a table. China stays out (no storefront there): Simplified Chinese is shown
// on the Singapore storefront.
const NO_REGION = {
  ar: 'sa', ca: 'es', cs: 'cz', da: 'dk', de: 'de', el: 'gr', en: 'us', es: 'es', fi: 'fi', fr: 'fr', he: 'il', hi: 'in',
  hr: 'hr', hu: 'hu', id: 'id', it: 'it', ja: 'jp', ko: 'kr', ms: 'my', nl: 'nl', no: 'no', pl: 'pl', pt: 'pt', ro: 'ro',
  ru: 'ru', sk: 'sk', sl: 'si', sv: 'se', th: 'th', tr: 'tr', uk: 'ua', vi: 'vn',
};
const SPECIAL = { 'zh-Hans': { cc: 'sg', lang: 'zh_cn' }, 'zh-Hant': { cc: 'tw', lang: 'zh_tw' } };
export function storefrontFor(locale) {
  if (SPECIAL[locale]) return { ...SPECIAL[locale] };
  const [ll, rr] = String(locale).split('-');
  const lang = ll.toLowerCase();
  const cc = /^[A-Za-z]{2}$/.test(rr || '') ? rr.toLowerCase() : NO_REGION[lang] || 'us';
  return { cc: cc === 'cn' ? 'sg' : cc, lang: `${lang}_${cc === 'cn' ? 'sg' : cc}` };
}

const LIVE = new Set(['READY_FOR_SALE', 'READY_FOR_DISTRIBUTION']);
const isLive = (attrs = {}) => LIVE.has(attrs.appStoreState) || LIVE.has(attrs.appVersionState) || LIVE.has(attrs.state);
const newestFirst = (a, b) => String(b.attributes?.createdDate || '').localeCompare(String(a.attributes?.createdDate || ''));

// The version that is on the store (the one whose number the lookup reports, else the newest live one),
// and the version being prepared after it, if any.
export function pickVersions(versions, liveVersionString) {
  const list = [...(versions || [])].sort(newestFirst);
  const live = list.find((v) => isLive(v.attributes) && v.attributes.versionString === liveVersionString) || list.find((v) => isLive(v.attributes)) || null;
  const liveAt = live ? list.indexOf(live) : list.length;
  // Newer than the live one and not on the store: the next version (waiting for review, in preparation, rejected…).
  const next = list.slice(0, liveAt).find((v) => !isLive(v.attributes) && v.attributes.appStoreState !== 'REPLACED_WITH_NEW_VERSION') || null;
  return { live, next };
}

// The live app info (name, subtitle) and the one being edited.
export function pickInfos(infos) {
  const live = (infos || []).find((i) => isLive(i.attributes)) || null;
  const next = (infos || []).find((i) => i !== live) || null;
  return { live, next };
}

// Localisations of a parent (version or app info), by locale, from a JSON:API answer with `included`.
export function locsOf(parent, included) {
  const ids = new Set((parent?.relationships?.appStoreVersionLocalizations?.data || parent?.relationships?.appInfoLocalizations?.data || []).map((r) => r.id));
  const out = {};
  for (const i of included || []) if (ids.has(i.id)) out[i.attributes.locale] = { id: i.id, ...i.attributes };
  return out;
}

// Every locale the app has in App Store Connect, live or not, with its storefront.
export function localeList({ liveVer, nextVer, liveInfo, nextInfo }) {
  const all = new Set([...Object.keys(liveVer), ...Object.keys(nextVer), ...Object.keys(liveInfo), ...Object.keys(nextInfo)]);
  return [...all].sort().map((locale) => ({
    locale,
    ...storefrontFor(locale),
    live: !!liveVer[locale],
    next: !!nextVer[locale] || !!nextInfo[locale],
    name: liveInfo[locale]?.name || nextInfo[locale]?.name || null,
  }));
}

// A screenshot URL from App Store Connect's template, at a width the page can show sharply.
export function shotFromTemplate(asset, w = 460) {
  if (!asset?.templateUrl || !asset.width || !asset.height) return null;
  const h = Math.round((w * asset.height) / asset.width);
  return asset.templateUrl.replace('{w}', w).replace('{h}', h).replace('{f}', 'jpg');
}
// The lookup gives 392x696-ish thumbnails; ask for a sharper one of the same picture.
export const biggerShot = (u) => String(u).replace(/\/\d+x\d+(bb|w)\.(jpg|png|webp)$/, '/460x0w.jpg');
const MZ = /^https:\/\/[a-z0-9-]+\.mzstatic\.com\//;

// iPhone sets, largest first: Apple shows the largest one on every iPhone.
const IPHONE = ['APP_IPHONE_67', 'APP_IPHONE_65', 'APP_IPHONE_61', 'APP_IPHONE_58', 'APP_IPHONE_55', 'APP_IPHONE_47', 'APP_IPHONE_40'];
export function iphoneShots(answer) {
  const sets = answer?.data || [];
  const shots = Object.fromEntries((answer?.included || []).map((s) => [s.id, s.attributes]));
  for (const type of IPHONE) {
    const set = sets.find((s) => s.attributes?.screenshotDisplayType === type);
    const urls = (set?.relationships?.appScreenshots?.data || []).map((r) => shotFromTemplate(shots[r.id]?.imageAsset)).filter((u) => u && MZ.test(u));
    if (urls.length) return urls;
  }
  return [];
}

const clip = (t, n) => (typeof t === 'string' ? t.slice(0, n) : null);

// The live listing for one storefront and language, as the page shows it.
export function fromLookup(x) {
  if (!x) return null;
  return {
    name: x.trackName || null,
    icon: MZ.test(x.artworkUrl512 || '') ? x.artworkUrl512 : MZ.test(x.artworkUrl100 || '') ? x.artworkUrl100 : null,
    seller: x.sellerName || null,
    genre: x.primaryGenreName || null,
    rating: x.userRatingCount ? x.averageUserRating ?? null : null,
    count: x.userRatingCount || 0,
    price: x.formattedPrice || null,
    version: x.version || null,
    released: x.currentVersionReleaseDate || null,
    description: clip(x.description, 4000),
    whatsNew: clip(x.releaseNotes, 4000),
    shots: (Array.isArray(x.screenshotUrls) ? x.screenshotUrls : []).filter((u) => MZ.test(u)).slice(0, 10).map(biggerShot),
    url: /^https:\/\/apps\.apple\.com\//.test(x.trackViewUrl || '') ? x.trackViewUrl : null,
    age: x.contentAdvisoryRating || x.trackContentRating || null,
    languages: Array.isArray(x.languageCodesISO2A) ? [...new Set(x.languageCodesISO2A)] : [],
  };
}

// ---------- network, with a cache ----------
// io: { asc(path) → App Store Connect JSON (the account's own key), key: the connection id }. Every cached App Store
// Connect answer is keyed by connection, so one account never reads what another account's key fetched.
export function createStorePreview({ fetchImpl = (u, i) => fetch(u, i), ttl = 15 * 60_000, timeout = 25_000 } = {}) {
  const cache = new Map();
  // One answer per key for `ttl`; callers asking at the same time share the same request; failures are not kept.
  const cached = (key, fn, life = ttl) => {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < life) return hit.p;
    let timer;
    const p = Promise.race([fn(), new Promise((_, no) => { timer = setTimeout(() => no(new Error('timeout')), timeout); timer.unref?.(); })]).finally(() => clearTimeout(timer));
    cache.set(key, { at: Date.now(), p });
    p.catch(() => cache.delete(key));
    if (cache.size > 2000) cache.delete(cache.keys().next().value);
    return p;
  };

  // The public App Store: the same for everyone.
  const lookup = (id, cc, lang) => cached(`lk|${id}|${cc}|${lang}`, async () => {
    const q = new URLSearchParams({ id, country: cc, ...(lang ? { lang } : {}) });
    const res = await fetchImpl(`https://itunes.apple.com/lookup?${q}`, { signal: AbortSignal.timeout(timeout) });
    if (!res.ok) throw new Error(`lookup ${res.status}`);
    return (await res.json()).results?.[0] || null;
  });

  // Versions, app infos and their localisations: two requests per app.
  const ascApp = (io, id) => cached(`asc|${io.key}|${id}`, async () => {
    const [infos, vers] = await Promise.all([
      io.asc(`/v1/apps/${id}/appInfos?include=appInfoLocalizations&limit[appInfoLocalizations]=50`),
      io.asc(`/v1/apps/${id}/appStoreVersions?filter[platform]=IOS&limit=5&include=appStoreVersionLocalizations&limit[appStoreVersionLocalizations]=50`),
    ]);
    return { infos, vers };
  });
  const ascShots = (io, locId) => cached(`shots|${io.key}|${locId}`, async () => iphoneShots(await io.asc(`/v1/appStoreVersionLocalizations/${locId}/appScreenshotSets?include=appScreenshots&limit[appScreenshots]=10`)));
  // Everything the page needs for one app and one locale (or the app's locales only, when locale is empty).
  async function preview(io, id, locale) {
    // The US listing first: it says which version is live and which languages the app itself speaks.
    const base = fromLookup(await lookup(id, 'us', '').catch(() => null));
    let ascOk = true, A = null;
    try { A = await ascApp(io, id); } catch (e) { ascOk = false; console.error(`store: asc ${id}: ${String(e.message).slice(0, 200)}`); }
    let liveVer = {}, nextVer = {}, liveInfo = {}, nextInfo = {}, versions = { live: null, next: null };
    if (A) {
      versions = pickVersions(A.vers.data, base?.version);
      const infos = pickInfos(A.infos.data);
      liveVer = locsOf(versions.live, A.vers.included);
      nextVer = locsOf(versions.next, A.vers.included);
      liveInfo = locsOf(infos.live, A.infos.included);
      nextInfo = locsOf(infos.next, A.infos.included);
    }
    let locales = localeList({ liveVer, nextVer, liveInfo, nextInfo });
    // Without App Store Connect, the languages the live listing reports stand in (live by definition).
    if (!locales.length && base) locales = base.languages.map((l) => l.toLowerCase()).map((l) => ({ locale: l, ...storefrontFor(l), live: true, next: false, name: null }));
    const out = {
      app: id, asc: ascOk, locales, appLanguages: base?.languages || [],
      liveVersion: versions.live?.attributes?.versionString || base?.version || null,
      nextVersion: versions.next ? { version: versions.next.attributes.versionString, state: versions.next.attributes.appStoreState || versions.next.attributes.appVersionState } : null,
    };
    if (!locale) return out;
    const L = locales.find((x) => x.locale === locale);
    if (!L) return { ...out, error: 'locale' };
    out.locale = locale; out.cc = L.cc;

    // The live listing in that storefront and language.
    if (base && L.live) {
      const x = fromLookup(await lookup(id, L.cc, L.lang));
      if (x) {
        const ascName = liveInfo[locale]?.name;
        out.live = {
          ...x,
          subtitle: liveInfo[locale]?.subtitle || null,
          promo: liveVer[locale]?.promotionalText || null,
          // Apple falls back to the app's main language when a storefront does not show this one.
          fallback: !!ascName && !!x.name && ascName.trim() !== x.name.trim(),
        };
        if (!out.live.shots.length && liveVer[locale]) out.live.shots = await ascShots(io, liveVer[locale].id).catch(() => []);
      }
    }
    // The version being prepared, from App Store Connect.
    if (versions.next && (nextVer[locale] || nextInfo[locale])) {
      const v = nextVer[locale] || {}, i = nextInfo[locale] || liveInfo[locale] || {};
      out.next = {
        version: versions.next.attributes.versionString, state: out.nextVersion.state,
        name: i.name || null, subtitle: i.subtitle || null, promo: v.promotionalText || null,
        description: clip(v.description, 4000), whatsNew: clip(v.whatsNew, 4000),
        shots: v.id ? await ascShots(io, v.id).catch(() => []) : [],
        icon: base?.icon || null, seller: base?.seller || null, genre: base?.genre || null, price: null,
      };
    }
    return out;
  }
  return { preview };
}
