// @ts-nocheck
// The full App Store dashboard data ("facts"), ported from the stats dashboard this project grew out of.
//
// Two halves:
// - fetchAscRaw(io, opts): everything that talks to Apple (and to the public iTunes lookup / currency rates). Every
//   daily report and every Analytics file goes through io.cache first: days older than a few days are final, so they
//   are downloaded once and kept per connection.
// - buildFacts(raw): pure. Turns what fetchAscRaw returned into compact column tables (every metric by day and by
//   dimension), so the dashboard can pick any period and compare it with the one before.
//
// The labels inside the facts (sources, page types, markers, app models) are the English ones the dashboard reads;
// they change together with the dashboard's own strings.
//
// No relative imports on purpose: the tests load this file directly with Node.

// ---------- storefronts and worldwide ratings ----------

// Every App Store storefront (ISO 3166 alpha-2), China excepted. A code without a storefront just returns no result.
export const STOREFRONTS = [
  'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AR', 'AT', 'AU', 'AZ', 'BA', 'BB', 'BD', 'BE', 'BF', 'BG', 'BH', 'BJ', 'BM',
  'BN', 'BO', 'BR', 'BS', 'BT', 'BW', 'BY', 'BZ', 'CA', 'CD', 'CG', 'CH', 'CI', 'CL', 'CM', 'CO', 'CR', 'CV', 'CY', 'CZ',
  'DE', 'DK', 'DM', 'DO', 'DZ', 'EC', 'EE', 'EG', 'ES', 'FI', 'FJ', 'FM', 'FR', 'GA', 'GB', 'GD', 'GE', 'GH', 'GM', 'GR',
  'GT', 'GW', 'GY', 'HK', 'HN', 'HR', 'HU', 'ID', 'IE', 'IL', 'IN', 'IQ', 'IS', 'IT', 'JM', 'JO', 'JP', 'KE', 'KG', 'KH',
  'KN', 'KR', 'KW', 'KY', 'KZ', 'LA', 'LB', 'LC', 'LK', 'LR', 'LT', 'LU', 'LV', 'LY', 'MA', 'MD', 'ME', 'MG', 'MK', 'ML',
  'MM', 'MN', 'MO', 'MR', 'MS', 'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ', 'NA', 'NE', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR',
  'NZ', 'OM', 'PA', 'PE', 'PG', 'PH', 'PK', 'PL', 'PT', 'PW', 'PY', 'QA', 'RO', 'RS', 'RU', 'RW', 'SA', 'SB', 'SC', 'SE',
  'SG', 'SI', 'SK', 'SL', 'SN', 'SR', 'ST', 'SV', 'SZ', 'TC', 'TD', 'TH', 'TJ', 'TM', 'TN', 'TO', 'TR', 'TT', 'TW', 'TZ',
  'UA', 'UG', 'US', 'UY', 'UZ', 'VC', 'VE', 'VG', 'VN', 'VU', 'XK', 'YE', 'ZA', 'ZM', 'ZW',
];

// Sums the per-storefront lookups into one worldwide rating per app, like App Store Connect shows it.
// results: [{ cc, items: [{ trackId, averageUserRating, userRatingCount }] }]
export function worldRatings(results) {
  const out = {};
  for (const { cc, items } of results) {
    for (const x of items || []) {
      const n = Number(x.userRatingCount) || 0;
      if (!n || !x.trackId) continue;
      const w = (out[String(x.trackId)] ??= { count: 0, sum: 0, countries: [] });
      w.count += n;
      w.sum += (Number(x.averageUserRating) || 0) * n;
      w.countries.push({ cc, count: n, rating: Number(x.averageUserRating) || null });
    }
  }
  for (const w of Object.values(out)) {
    w.rating = w.count ? Math.round((w.sum / w.count) * 100) / 100 : null;
    delete w.sum;
    w.countries.sort((a, b) => b.count - a.count || a.cc.localeCompare(b.cc));
  }
  return out;
}

// ---------- product pages ----------
// Per product page figures (default page, each custom product page), from Apple's Analytics reports.
// - custom product pages: the "Detailed" reports, the only ones with a "Page Title" column. Apple leaves out every
//   row under 5 there, so these figures are minimums.
// - default page: the app's total from the "Standard" reports, minus in-app events and minus what the Detailed
//   reports gave the custom pages.

export const DEFAULT_PAGE = 'Default product page';
export const DISCOVERY_STD = 'App Store Discovery and Engagement Standard';
export const DISCOVERY_DET = 'App Store Discovery and Engagement Detailed';
export const DOWNLOADS_STD = 'App Downloads Standard';
export const DOWNLOADS_DET = 'App Downloads Detailed';

const numP = (v) => { const n = Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };
const lc = (v) => String(v || '').trim().toLowerCase();
const isEvent = (r) => lc(r['Page Type']) === 'in-app event';
const isFirst = (r) => /first/i.test(r['Download Type'] || '');

export function pageOf(r) {
  if (isEvent(r)) return null;
  const t = String(r['Page Title'] || '').trim();
  if (!t || ['no page', 'default product page'].includes(lc(t))) return DEFAULT_PAGE;
  return t;
}

// Impressions and page views are counted as unique devices, like App Store Connect. Where a row only has totals, the
// totals are scaled by the app's own unique/total ratio, measured on the Standard report days that carry both columns.
export function uniqueRatios(an = {}) {
  const out = {};
  const gt = { impressions: [0, 0], pageViews: [0, 0] };
  for (const [appId, rows] of Object.entries(an)) {
    const s = { impressions: [0, 0], pageViews: [0, 0] };
    for (const r of rows || []) {
      if (r.report !== DISCOVERY_STD || isEvent(r) || r['Unique Counts'] === undefined || r['Unique Counts'] === '') continue;
      const ev = lc(r.Event), k = ev === 'impression' ? 'impressions' : ev.startsWith('page view') ? 'pageViews' : null;
      if (!k) continue;
      s[k][0] += numP(r['Unique Counts']); s[k][1] += numP(r.Counts ?? r.Count);
      gt[k][0] += numP(r['Unique Counts']); gt[k][1] += numP(r.Counts ?? r.Count);
    }
    out[appId] = s;
  }
  const ratio = ([u, c], fb) => (c > 0 ? Math.min(1, u / c) : fb);
  const fb = { impressions: ratio(gt.impressions, 1), pageViews: ratio(gt.pageViews, 1) };
  const res = { _default: fb };
  for (const [appId, s] of Object.entries(out)) res[appId] = { impressions: ratio(s.impressions, fb.impressions), pageViews: ratio(s.pageViews, fb.pageViews) };
  return res;
}
const ratioOf = (ratios, appId) => ratios?.[appId] || ratios?._default || { impressions: 1, pageViews: 1 };

function metricOf(r, ratio = { impressions: 1, pageViews: 1 }) {
  const n = numP(r.Counts ?? r.Count);
  if (r.report === DISCOVERY_STD || r.report === DISCOVERY_DET) {
    const ev = lc(r.Event), k = ev === 'impression' ? 'impressions' : ev.startsWith('page view') ? 'pageViews' : null;
    if (!k) return null;
    const hasU = r['Unique Counts'] !== undefined && r['Unique Counts'] !== '';
    return { [k]: hasU ? numP(r['Unique Counts']) : Math.round(n * ratio[k]) };
  }
  if ((r.report === DOWNLOADS_STD || r.report === DOWNLOADS_DET) && isFirst(r)) return { downloads: n };
  return null;
}

const blank = () => ({ impressions: 0, pageViews: 0, downloads: 0 });
const addTo = (o, m) => { for (const [k, v] of Object.entries(m)) o[k] += v; };

// an: { appId: [rows tagged with `report`] }.
// Returns { rows: [[date, appId, page, { impressions, pageViews, downloads }]], coverage: { appId: {...} } }.
export function productPages({ appIds, an = {} }) {
  const rows = [];
  const ratios = uniqueRatios(an);
  const coverage = {};
  for (const appId of appIds) {
    const cov = (coverage[appId] = { until: null, seedFrom: null, seedUntil: null, discovery: null, downloads: null });
    const later = (k, d) => { if (d && (!cov[k] || d > cov[k])) cov[k] = d; };
    const std = new Map(), stdHas = { discovery: new Set(), downloads: new Set() }, cpp = new Map();
    for (const r of an[appId] || []) {
      const d = r.Date;
      if (!d) continue;
      if (r.report === DISCOVERY_STD) { stdHas.discovery.add(d); later('until', d); }
      if (r.report === DOWNLOADS_STD) stdHas.downloads.add(d);
      const m = metricOf(r, ratioOf(ratios, appId));
      if (!m) continue;
      if (r.report === DISCOVERY_STD || r.report === DOWNLOADS_STD) {
        if (isEvent(r)) continue;
        if (!std.has(d)) std.set(d, blank());
        addTo(std.get(d), m);
      } else {
        const page = pageOf(r);
        if (!page || page === DEFAULT_PAGE) continue;
        const k = `${d}\u0001${page}`;
        if (!cpp.has(k)) cpp.set(k, blank());
        addTo(cpp.get(k), m);
        later(r.report === DISCOVERY_DET ? 'discovery' : 'downloads', d);
      }
    }
    const cppDay = new Map();
    for (const [k, m] of cpp) {
      const [d, page] = k.split('\u0001');
      rows.push([d, appId, page, m]);
      if (!cppDay.has(d)) cppDay.set(d, blank());
      addTo(cppDay.get(d), m);
    }
    for (const d of new Set([...stdHas.discovery, ...stdHas.downloads])) {
      const t = std.get(d) || blank(), c = cppDay.get(d) || blank(), m = {};
      if (stdHas.discovery.has(d)) { m.impressions = Math.max(0, t.impressions - c.impressions); m.pageViews = Math.max(0, t.pageViews - c.pageViews); }
      if (stdHas.downloads.has(d)) m.downloads = Math.max(0, t.downloads - c.downloads);
      rows.push([d, appId, DEFAULT_PAGE, { ...blank(), ...m }]);
    }
  }
  return { rows, coverage };
}

// ---------- fetching ----------

const iso = (d) => d.toISOString().slice(0, 10);

export function tsv(text) {
  if (!text) return [];
  const [head, ...rows] = text.trim().split('\n');
  const cols = head.split('\t').map((c) => c.trim());
  return rows.filter(Boolean).map((r) => {
    const v = r.split('\t');
    return Object.fromEntries(cols.map((c, i) => [c, (v[i] ?? '').trim()]));
  });
}

// Keeps only the Analytics reports the dashboard needs.
export const WANTED = [
  'App Store Discovery and Engagement Standard',
  'App Store Installation and Deletion Standard',
  'App Downloads Standard',
  'App Sessions Standard',
  'App Crashes',
  DISCOVERY_DET,
  DOWNLOADS_DET,
];

/**
 * io:
 *   json(path, method?, body?)  App Store Connect JSON call; throws an error with .status
 *   all(path)                   every item of a paged list
 *   gzReport(path)              gzipped TSV report text, or null when Apple has none (404); throws with .status
 *   download(url)               a signed report-segment URL, as text
 *   publicJson(url)             a public JSON URL (iTunes lookup, currency rates); throws on failure
 *   cache.get(kind, key)        stored text or null
 *   cache.put(kind, key, text)
 *   log(message)
 * opts: { vendor, days = 185, createRequests = false, now = Date.now(), worldRatings = true }
 */
export async function fetchAscRaw(io, opts) {
  const vendor = opts.vendor;
  const DAYS = opts.days ?? 185;
  const now = opts.now ?? Date.now();
  const log = io.log ?? (() => {});
  const daysBack = (n) => iso(new Date(now - n * 864e5));
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const cached = async (kind, key) => io.cache.get(kind, key);
  const keep = async (kind, key, text) => io.cache.put(kind, key, text);
  let salesServerErrors = 0, salesAsked = 0;

  // One daily report. Days older than 4 days are final, so a missing report is kept as empty and never asked again.
  async function daily(type, version, date) {
    const have = await cached(type, date);
    if (have !== null) return have;
    salesAsked++;
    let text;
    try {
      text = await io.gzReport(
        `/v1/salesReports?filter[frequency]=DAILY&filter[reportType]=${type}&filter[reportSubType]=SUMMARY` +
          `&filter[version]=${version}&filter[vendorNumber]=${vendor}&filter[reportDate]=${date}`,
      );
    } catch (e) {
      // Apple's own server error on one day: skip that day for this run and ask again at the next one.
      if (e.status >= 500) { salesServerErrors++; log(`${type} ${date}: Apple server error, retried next run`); return ''; }
      throw e;
    }
    const age = (now - Date.parse(date)) / 864e5;
    if (text !== null || age > 4) await keep(type, date, text ?? '');
    return text ?? '';
  }

  // Currency rates to EUR (about 300 currencies), the last good answer kept as a fallback.
  async function fx() {
    const old = await cached('fx', 'eur');
    try {
      const j = await io.publicJson('https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/eur.json');
      if (!j?.eur || typeof j.eur.usd !== 'number') throw new Error('bad fx answer');
      const rates = Object.fromEntries(Object.entries(j.eur).map(([k, v]) => [k.toUpperCase(), v]));
      rates.EUR = 1;
      await keep('fx', 'eur', JSON.stringify(rates));
      return rates;
    } catch (e) {
      log(`fx fetch failed (${e.message}), using ${old ? 'cached' : 'no'} rates`);
      return old ? JSON.parse(old) : { EUR: 1 };
    }
  }

  // ---------- Analytics Reports API ----------
  const noAccess = (e) => { if (e.status === 403 || e.status === 404) return []; throw e; };
  const anFailed = new Set();
  const requestsCreated = [];
  // The downloads reports of each app, kept for ascHasNew (the hourly check between full syncs).
  const downloadReports = [];
  // Per app, each downloads file read: its processing date and its newest day (null when it has no row).
  const anDl = {};
  async function analytics(appId) {
    const out = [];
    let requests = await io.all(`/v1/apps/${appId}/analyticsReportRequests`).catch(noAccess);
    if (!requests.length && opts.createRequests) {
      // Apple only makes Analytics reports for an app once someone asks: an ongoing request (new days from now on)
      // and a one-time snapshot (the past). Needs an Admin key; the first files arrive a day or two later.
      for (const accessType of ['ONGOING', 'ONE_TIME_SNAPSHOT']) {
        try {
          await io.json('/v1/analyticsReportRequests', 'POST', {
            data: { type: 'analyticsReportRequests', attributes: { accessType }, relationships: { app: { data: { type: 'apps', id: appId } } } },
          });
          requestsCreated.push(`${appId}:${accessType}`);
        } catch (e) {
          log(`analytics request ${appId} ${accessType}: ${e.message}`);
        }
      }
      return out;
    }
    // ONGOING first; the one-time snapshot only fills dates ONGOING doesn't have (else every figure would double).
    requests.sort((a, b) => (a.attributes.accessType === 'ONGOING' ? -1 : 1) - (b.attributes.accessType === 'ONGOING' ? -1 : 1));
    const seen = {};
    for (const req of requests) {
      const reports = await io.all(`/v1/analyticsReportRequests/${req.id}/reports?limit=200`).catch(noAccess);
      for (const rep of reports) {
        const name = rep.attributes.name;
        if (!WANTED.includes(name)) continue;
        if (name === DOWNLOADS_STD || name === DOWNLOADS_DET) downloadReports.push({ app: appId, rep: rep.id });
        const have = (seen[name] ??= new Set());
        // Apple's daily instances overlap: each one restates the day before as well as its own day. Per date, only the
        // rows of the most recently processed instance are kept.
        const perDate = new Map();
        const instances = await io.all(`/v1/analyticsReports/${rep.id}/instances?filter[granularity]=DAILY&limit=200`).catch(noAccess);
        for (const inst of instances) {
          let text = await cached('analytics', `${appId}/${inst.id}`);
          if (text === null) {
            try {
              const segs = await io.all(`/v1/analyticsReportInstances/${inst.id}/segments`);
              const parts = [];
              for (const sg of segs) parts.push((await io.download(sg.attributes.url)).trim());
              text = parts.map((p, i) => (i === 0 ? p : p.split('\n').slice(1).join('\n'))).filter(Boolean).join('\n');
              await keep('analytics', `${appId}/${inst.id}`, text);
            } catch (e) {
              log(`analytics ${appId} ${name} ${inst.id}: ${e.message} (retry next run)`);
              const proc = inst.attributes?.processingDate;
              if (proc) for (let k = 0; k <= 2; k++) anFailed.add(`${appId}|${name}|${iso(new Date(Date.parse(proc) - k * 864e5))}`);
              continue;
            }
          }
          const proc = inst.attributes?.processingDate || '';
          const mine = new Map();
          let newest = '';
          for (const r of tsv(text)) {
            if (r.Date && r.Date > newest) newest = r.Date;
            if (!r.Date || have.has(r.Date)) continue;
            if (!mine.has(r.Date)) mine.set(r.Date, []);
            mine.get(r.Date).push({ report: name, ...r });
          }
          if (name === DOWNLOADS_STD && /^\d{4}-\d{2}-\d{2}/.test(proc)) (anDl[appId] ??= []).push({ proc: proc.slice(0, 10), newest: newest || null });
          for (const [d, rows] of mine) {
            const cur = perDate.get(d);
            if (!cur || proc > cur.proc) perDate.set(d, { proc, rows });
          }
        }
        for (const [d, { rows }] of perDate) { have.add(d); for (const r of rows) out.push(r); }
      }
    }
    return out;
  }

  const rates = await fx();

  const dates = [];
  for (let i = DAYS; i >= 1; i--) dates.push(daysBack(i));
  const sales = [], subs = {}, events = [];
  for (const d of dates) {
    for (const r of tsv(await daily('SALES', '1_1', d))) sales.push({ date: d, ...r });
    for (const r of tsv(await daily('SUBSCRIPTION_EVENT', '1_4', d))) events.push({ date: d, ...r });
  }
  for (const d of dates.slice(-30)) subs[d] = tsv(await daily('SUBSCRIPTION', '1_4', d));
  // Every report Apple was asked for failed on its side: almost always a wrong vendor number, not an outage.
  if (salesAsked >= 10 && salesServerErrors === salesAsked) {
    const e = new Error("Apple couldn't make any sales report (500). Check the vendor number in Payments and Financial Reports.");
    e.status = 500;
    e.kind = 'input';
    throw e;
  }

  // The key's apps. A key that may not list apps (403) still has them in its sales reports.
  let apps;
  try {
    apps = (await io.all('/v1/apps?fields[apps]=name,bundleId,sku&limit=200')).map((a) => ({ id: a.id, name: a.attributes.name, bundleId: a.attributes.bundleId }));
  } catch (e) {
    if (e.status !== 403) throw e;
    log('apps: this key may not list apps, using the apps found in the sales reports');
    const seenApps = new Map();
    for (const r of sales) {
      const id = r['Apple Identifier'];
      if (id && !['IA1', 'IA9', 'IAY', 'IAC', 'FI1'].includes(r['Product Type Identifier'])) seenApps.set(id, { id, name: r.Title || id, bundleId: r.SKU || id });
    }
    apps = [...seenApps.values()];
  }

  // Parts Apple refused for this key (401/403): its role is too narrow (Sales and Reports can't read app metadata).
  // The dashboard says so instead of showing an empty list.
  const denied = new Set();
  const refused = (part, e) => { if (e?.status === 401 || e?.status === 403) denied.add(part); };

  // Which apps sell something (subscription group or in-app purchase), and every product id of each app.
  // When Apple refuses the list, the app's model is guessed from the sales reports later (buildFacts), never "Free".
  const productApp = {};
  for (const a of apps) {
    const productsRefused = (e) => { refused('products', e); if (e?.status !== 404) a.productsUnknown = true; log(`products ${a.id}: ${e?.status ?? e?.message ?? e}`); return { data: [] }; };
    const g = await io.json(`/v1/apps/${a.id}/subscriptionGroups?include=subscriptions&fields[subscriptions]=productId&limit=50&limit[subscriptions]=50`).catch(productsRefused);
    const i = await io.json(`/v2/apps/${a.id}/inAppPurchases?fields[inAppPurchases]=productId&limit=200`).catch(productsRefused);
    a.hasSubs = (g?.data ?? []).length > 0;
    a.monetized = a.hasSubs || (i?.data ?? []).length > 0;
    for (const x of [...(g?.included ?? []), ...(i?.data ?? [])]) if (x.attributes?.productId) productApp[x.attributes.productId] = a.id;
  }

  const an = {};
  for (const a of apps) an[a.id] = await analytics(a.id);
  await keep('probe', 'downloads', JSON.stringify(downloadReports));

  // Store assets: last versions, custom product pages, in-app events, product page tests.
  const storeAssets = {};
  for (const a of apps) {
    const S = (storeAssets[a.id] = { pages: [], events: [], tests: [], versions: [] });
    try {
      const v = await io.json(`/v1/apps/${a.id}/appStoreVersions?limit=4&fields[appStoreVersions]=versionString,appStoreState,appVersionState,platform,createdDate`);
      for (const x of v.data || []) if ((x.attributes.platform || 'IOS') === 'IOS') S.versions.push({ version: x.attributes.versionString, state: x.attributes.appVersionState || x.attributes.appStoreState || null, created: (x.attributes.createdDate || '').slice(0, 10) || null });
    } catch (e) { refused('versions', e); log(`versions ${a.id}: ${e.message}`); }
    // How many search keywords a live page is linked to, over its languages. null: Apple did not say.
    const linkedKeywords = async (version) => {
      try {
        const locs = await io.all(`/v1/appCustomProductPageVersions/${version}/appCustomProductPageLocalizations?fields[appCustomProductPageLocalizations]=locale,searchKeywords&include=searchKeywords&limit=200`);
        const counts = locs.map((l) => l.relationships?.searchKeywords).map((k) => k?.meta?.paging?.total ?? k?.data?.length).filter((n) => n != null);
        return counts.length ? counts.reduce((x, y) => x + y, 0) : null;
      } catch (e) { log(`page keywords ${a.id}: ${e.message}`); return null; }
    };
    try {
      const c = await io.json(`/v1/apps/${a.id}/appCustomProductPages?limit=200&include=appCustomProductPageVersions`);
      const versions = Object.fromEntries((c.included || []).filter((x) => x.type === 'appCustomProductPageVersions').map((x) => [x.id, { id: x.id, ...x.attributes }]));
      for (const p of c.data || []) {
        const vs = (p.relationships?.appCustomProductPageVersions?.data || []).map((v) => versions[v.id]).filter(Boolean);
        const latest = vs.sort((x, y) => Number(y.version || 0) - Number(x.version || 0))[0];
        const onSale = p.attributes.visible !== false ? vs.find((v) => ['ACCEPTED', 'APPROVED', 'READY_FOR_DISTRIBUTION', 'READY_FOR_SALE'].includes(v.state)) : null;
        S.pages.push({ name: p.attributes.name, visible: p.attributes.visible, url: p.attributes.url, state: latest?.state || null, live: !!onSale, keywords: onSale ? await linkedKeywords(onSale.id) : null });
      }
    } catch (e) { refused('pages', e); log(`cpp ${a.id}: ${e.message}`); }
    try {
      for (const x of await io.all(`/v1/apps/${a.id}/appEvents?limit=200`)) {
        const sch = x.attributes.territorySchedules?.[0] || {};
        S.events.push({ name: x.attributes.referenceName, badge: x.attributes.badge, state: x.attributes.eventState, publishStart: sch.publishStart || null, start: sch.eventStart || null, end: sch.eventEnd || null });
      }
    } catch (e) { refused('events', e); log(`events ${a.id}: ${e.message}`); }
    try {
      const t = await io.json(`/v1/apps/${a.id}/appStoreVersionExperimentsV2?limit=200&include=appStoreVersionExperimentTreatments`);
      const treatments = Object.fromEntries((t.included || []).filter((x) => x.type === 'appStoreVersionExperimentTreatments').map((x) => [x.id, x.attributes?.name || null]));
      for (const x of t.data || []) S.tests.push({
        name: x.attributes.name, state: x.attributes.state, traffic: x.attributes.trafficProportion, start: x.attributes.startDate || null, end: x.attributes.endDate || null,
        treatments: (x.relationships?.appStoreVersionExperimentTreatments?.data || []).map((v) => treatments[v.id]).filter(Boolean),
      });
    } catch (e) { refused('tests', e); log(`tests ${a.id}: ${e.message}`); }
  }

  // Ratings and store page details, live from the public App Store (US storefront first, France otherwise).
  const ratings = {}, storeInfo = {};
  const short = (t, n) => (typeof t === 'string' ? t.slice(0, n) : '');
  for (const a of apps) {
    for (const c of ['us', 'fr']) {
      try {
        const x = (await io.publicJson(`https://itunes.apple.com/lookup?id=${a.id}&country=${c}`)).results?.[0];
        if (x) (ratings[a.id] ??= {})[c] = { rating: x.averageUserRating ?? null, count: x.userRatingCount ?? 0, version: x.version, released: x.currentVersionReleaseDate, firstReleased: x.releaseDate, icon: x.artworkUrl100 || x.artworkUrl60 || null };
        if (x && !storeInfo[a.id]) storeInfo[a.id] = {
          url: /^https:\/\/apps\.apple\.com\//.test(x.trackViewUrl || '') ? x.trackViewUrl : null, seller: x.sellerName || null, genre: x.primaryGenreName || null, price: x.formattedPrice || null,
          minOs: x.minimumOsVersion || null, size: Number(x.fileSizeBytes) || null, age: x.contentAdvisoryRating || null,
          languages: Array.isArray(x.languageCodesISO2A) ? x.languageCodesISO2A.length : null,
          description: short(x.description, 4000), notes: short(x.releaseNotes, 2000),
          shots: (Array.isArray(x.screenshotUrls) ? x.screenshotUrls : []).filter((u) => /^https:\/\/[a-z0-9-]+\.mzstatic\.com\//.test(u)).slice(0, 8),
        };
      } catch {}
    }
  }

  // Worldwide ratings: the same lookup in every storefront, all apps per request. About 175 requests, so it runs once
  // a day per connection (kept in the cache); a failed storefront is counted so a partial total is never shown as whole.
  let worldRes = [], worldFailed = 0;
  if (opts.worldRatings !== false && apps.length) {
    const key = `${daysBack(0)}/${apps.map((a) => a.id).sort().join(',')}`;
    const old = await cached('world', key);
    if (old) ({ worldRes, worldFailed } = JSON.parse(old));
    else {
      const ids = apps.map((a) => a.id).join(',');
      for (const cc of STOREFRONTS) {
        try {
          // Only what worldRatings reads: a full lookup answer is ~70 KB per storefront.
          const items = (await io.publicJson(`https://itunes.apple.com/lookup?id=${ids}&country=${cc.toLowerCase()}`)).results || [];
          worldRes.push({ cc, items: items.map((x) => ({ trackId: x.trackId, averageUserRating: x.averageUserRating, userRatingCount: x.userRatingCount })) });
        } catch { worldFailed++; }
        await sleep(250);
      }
      await keep('world', key, JSON.stringify({ worldRes, worldFailed }));
    }
  }

  return { now, dates, today: daysBack(0), apps, sales, events, subs, productApp, an, anDl, anFailed: [...anFailed], storeAssets, storeDenied: [...denied].sort(), ratings, storeInfo, world: worldRatings(worldRes), worldFailed, rates, requestsCreated };
}

// ---------- facts ----------

const FIRST = new Set(['1', '1F', '1T', 'F1', '1E', '1EP', '1EU']);
const REDOWN = new Set(['3', '3F', '3T', 'F3']);
const UPDATE = new Set(['7', '7F', '7T', 'F7']);
const IAP = new Set(['IA1', 'IA9', 'IAY', 'IAC', 'FI1']);
const num = (v) => Number(String(v ?? '').replace(/,/g, '')) || 0;
const r2 = (x) => Math.round(x * 100) / 100;
const pick = (r, ...names) => { for (const n of names) if (r[n] !== undefined && r[n] !== '') return r[n]; return ''; };

function table(fields) {
  const m = new Map();
  return {
    add(keyParts, metrics) {
      const k = keyParts.join('\u0001');
      let row = m.get(k);
      if (!row) { row = Object.fromEntries(fields.map((f) => [f, 0])); m.set(k, row); }
      for (const [f, v] of Object.entries(metrics)) row[f] += v;
    },
    rows() {
      return [...m.entries()].map(([k, v]) => [...k.split('\u0001'), ...fields.map((f) => (Number.isInteger(v[f]) ? v[f] : r2(v[f])))]);
    },
    cols(keyNames) { return [...keyNames, ...fields]; },
  };
}

const SRC = { 'App Store Search': 'App Store search', 'App Store Browse': 'App Store browse', 'App Referrer': 'App referrer', 'Web Referrer': 'Web referrer', 'Institutional Purchase': 'Institutional purchase', Event: 'In-app event', Unavailable: 'Unknown' };
const SRC_LC = Object.fromEntries(Object.entries(SRC).map(([k, v]) => [k.toLowerCase(), v]));
const PAGE_TYPE = { 'Product Page': 'Product page', 'In-App Event': 'In-app event', 'Store Sheet': 'App Store sheet', 'No Page': 'No page (search, lists)' };
const PT_LC = Object.fromEntries(Object.entries(PAGE_TYPE).map(([k, v]) => [k.toLowerCase(), v]));
const pageType = (v) => PT_LC[(v || '').toLowerCase()] ?? (v || '—');
const src = (v) => SRC_LC[(v || '').toLowerCase()] ?? (v || 'Unknown');

export function buildFacts(raw, log = (_message) => {}) {
  const { dates, sales, events, subs, an, storeAssets, storeDenied, ratings, storeInfo, world, worldFailed, rates } = raw;
  const apps = raw.apps.map((a) => ({ ...a, short: a.name }));
  const productApp = { ...raw.productApp };
  const anFailed = new Set(raw.anFailed);
  const appIds = new Set(apps.map((a) => a.id));
  const missingFx = new Set();
  const toEUR = (amount, cur) => {
    const a = Number(amount) || 0;
    if (!a) return 0;
    if (!rates[cur]) { missingFx.add(cur); return 0; }
    return a / rates[cur];
  };

  // impressions / pageViews: unique devices (the base of every rate). *Total: every impression and view.
  const DAILY_F = ['impressions', 'pageViews', 'impressionsTotal', 'pageViewsTotal', 'downloads', 'redownloads', 'updates', 'installs', 'deletions', 'sessions', 'sessionSeconds', 'activeDevices', 'crashes', 'revenue', 'purchases', 'trials', 'conversions', 'cancels', 'refunds'];
  const dailyT = table(DAILY_F);
  const bySource = table(['impressions', 'pageViews', 'impressionsTotal', 'pageViewsTotal', 'downloads', 'sessions']);
  const byCountry = table(['impressions', 'pageViews', 'impressionsTotal', 'pageViewsTotal', 'downloads', 'revenue', 'trials', 'conversions', 'sessions']);
  const byDevice = table(['downloads', 'sessions', 'crashes']);
  const byPage = table(['impressions', 'pageViews', 'impressionsTotal', 'pageViewsTotal', 'downloads']);
  const byReferrer = table(['downloads']);
  const byVersion = table(['sessions', 'activeDevices', 'crashes']);
  const byProduct = table(['purchases', 'revenue']);

  // Sales: downloads, updates, in-app purchases and revenue, by country and device.
  const salesDownloads = [];
  const skuToApp = {};
  // Apps the reports show selling: a fallback for the app's model when Apple's product list was not readable.
  const soldIn = new Set(), soldSubs = new Set();
  for (const r of sales) if (!IAP.has(r['Product Type Identifier'])) skuToApp[r.SKU] = r['Apple Identifier'];
  for (const r of sales) {
    const t = r['Product Type Identifier'];
    const appId = IAP.has(t) ? skuToApp[r['Parent Identifier']] : r['Apple Identifier'];
    if (!appIds.has(appId)) continue;
    if (IAP.has(t) && r.SKU && !productApp[r.SKU]) productApp[r.SKU] = appId;
    if (IAP.has(t)) (t === 'IAY' ? soldSubs : soldIn).add(appId);
    const units = num(r.Units);
    const revenue = toEUR(num(r['Developer Proceeds']) * units, r['Currency of Proceeds']);
    const d = r.date, cc = r['Country Code'] || '—', dev = r.Device || '—';
    if (FIRST.has(t)) {
      // Revenue always comes from the sales reports; downloads come from Analytics where it covers the day (below).
      dailyT.add([d, appId], { revenue });
      byCountry.add([d, appId, cc], { revenue });
      salesDownloads.push({ d, appId, cc, dev, units });
    } else if (REDOWN.has(t)) salesDownloads.push({ d, appId, redownloads: units });
    else if (UPDATE.has(t)) salesDownloads.push({ d, appId, updates: units });
    else if (IAP.has(t)) {
      // A free trial start is an IAY row at price 0: counted as a trial (subscription events), not a purchase.
      const bought = num(r['Customer Price']) > 0 || num(r['Developer Proceeds']) !== 0 ? units : 0;
      dailyT.add([d, appId], { purchases: bought, revenue });
      byCountry.add([d, appId, cc], { revenue });
      if (bought) byProduct.add([d, appId, r.Title || '—'], { purchases: bought, revenue });
    } else dailyT.add([d, appId], { revenue });
  }

  // Subscription events: trials, conversions, cancellations, refunds.
  for (const r of events) {
    const appId = r['App Apple ID'];
    if (!appIds.has(appId)) continue;
    soldSubs.add(appId);
    const q = num(r.Quantity) || 1, ev = r.Event, d = r['Event Date'] || r.date, cc = r.Country || '—';
    if (/^Start Introductory Offer/.test(ev)) { dailyT.add([d, appId], { trials: q }); byCountry.add([d, appId, cc], { trials: q }); }
    else if (/Paid Subscription from Introductory Offer/.test(ev)) { dailyT.add([d, appId], { conversions: q }); byCountry.add([d, appId, cc], { conversions: q }); }
    else if (/^Cancel/.test(ev)) dailyT.add([d, appId], { cancels: q });
    else if (/^Refund/.test(ev)) dailyT.add([d, appId], { refunds: q });
  }

  // Active subscriptions today (last snapshot).
  const lastSnap = Object.keys(subs).filter((d) => subs[d].length).sort().pop();
  const subsNow = {};
  for (const r of subs[lastSnap] ?? []) {
    if (appIds.has(r['App Apple ID'])) soldSubs.add(r['App Apple ID']);
    const s = (subsNow[r['App Apple ID']] ??= { subscribers: 0, activeTrials: 0 });
    s.subscribers += num(r['Active Standard Price Subscriptions']);
    s.activeTrials += num(r['Active Free Trial Introductory Offer Subscriptions']);
  }

  // Apple Analytics reports.
  const apiDownloads = new Set();
  for (const a of apps) for (const r of an[a.id] || []) if (r.Date && /Downloads Standard/.test(r.report)) apiDownloads.add(`${a.id}|${r.Date}`);
  // First-time downloads: Analytics for every day between the first and the last day its downloads report covers for
  // the app, the sales reports before and after (Analytics arrives a day or two later). The two reports cut days
  // differently (UTC and Pacific time), so they never agree day by day.
  const dlRange = {};
  for (const k of apiDownloads) {
    const [appId, d] = k.split('|');
    const g = (dlRange[appId] ??= { lo: d, hi: d });
    if (d < g.lo) g.lo = d;
    if (d > g.hi) g.hi = d;
  }
  const dlFailed = (appId, d) => !apiDownloads.has(`${appId}|${d}`) && WANTED.some((n) => /Downloads Standard/.test(n) && anFailed.has(`${appId}|${n}|${d}`));
  for (const x of salesDownloads) {
    const g = dlRange[x.appId];
    if (g && x.d >= g.lo && x.d <= g.hi && !dlFailed(x.appId, x.d)) continue;
    if (x.redownloads) { dailyT.add([x.d, x.appId], { redownloads: x.redownloads }); continue; }
    if (x.updates) { dailyT.add([x.d, x.appId], { updates: x.updates }); continue; }
    dailyT.add([x.d, x.appId], { downloads: x.units });
    byCountry.add([x.d, x.appId, x.cc], { downloads: x.units });
    byDevice.add([x.d, x.appId, x.dev], { downloads: x.units });
  }
  const UNIQ = uniqueRatios(an);
  for (const a of apps) {
    for (const r of an[a.id] || []) {
      const d = r.Date; if (!d) continue;
      const cc = pick(r, 'Territory', 'Storefront') || '—', dev = r.Device || '—', s = src(r['Source Type']);
      const counts = num(pick(r, 'Counts', 'Count'));
      if (r.report === 'App Store Discovery and Engagement Standard') {
        const ev = (r.Event || '').toLowerCase();
        const hasU = r['Unique Counts'] !== undefined && r['Unique Counts'] !== '';
        const k = ev === 'impression' ? 'impressions' : 'pageViews';
        const uniq = hasU ? num(r['Unique Counts']) : Math.round(counts * (UNIQ[a.id] || UNIQ._default)[k]);
        const m = ev === 'impression' ? { impressions: uniq, impressionsTotal: counts } : ev.startsWith('page view') ? { pageViews: uniq, pageViewsTotal: counts } : null;
        if (!m) continue;
        dailyT.add([d, a.id], m); bySource.add([d, a.id, s], m); byCountry.add([d, a.id, cc], m);
        byPage.add([d, a.id, pageType(r['Page Type'])], m);
      } else if (/Downloads Standard/.test(r.report)) {
        // Same split as App Store Connect's Analytics: first-time downloads, redownloads, updates.
        const dt = (r['Download Type'] || '').toLowerCase();
        if (dt === 'redownload') { dailyT.add([d, a.id], { redownloads: counts }); continue; }
        if (dt === 'manual update' || dt === 'auto-update') { dailyT.add([d, a.id], { updates: counts }); continue; }
        if (!/first/i.test(dt)) continue;
        dailyT.add([d, a.id], { downloads: counts }); byCountry.add([d, a.id, cc], { downloads: counts }); byDevice.add([d, a.id, dev], { downloads: counts });
        bySource.add([d, a.id, s], { downloads: counts });
        byPage.add([d, a.id, pageType(r['Page Type'])], { downloads: counts });
        const info = r['Source Info'];
        if (info && info !== 'Unavailable') byReferrer.add([d, a.id, s, info], { downloads: counts });
      } else if (r.report === 'App Store Installation and Deletion Standard') {
        const ev = (r.Event || '').toLowerCase();
        if (ev.startsWith('install') && /first/i.test(r['Download Type'] || '')) dailyT.add([d, a.id], { installs: counts });
        else if (ev.startsWith('delet')) dailyT.add([d, a.id], { deletions: counts });
      } else if (r.report === 'App Sessions Standard') {
        const ses = num(r.Sessions), dur = num(r['Total Session Duration']), dv = num(pick(r, 'Unique Devices', 'Active Devices'));
        dailyT.add([d, a.id], { sessions: ses, sessionSeconds: dur, activeDevices: dv });
        bySource.add([d, a.id, s], { sessions: ses });
        byCountry.add([d, a.id, cc], { sessions: ses });
        byDevice.add([d, a.id, dev], { sessions: ses });
        byVersion.add([d, a.id, r['App Version'] || '—'], { sessions: ses, activeDevices: dv });
      } else if (r.report === 'App Crashes') {
        const c = num(pick(r, 'Crashes', 'Counts'));
        dailyT.add([d, a.id], { crashes: c });
        byDevice.add([d, a.id, dev], { crashes: c });
        byVersion.add([d, a.id, r['App Version'] || '—'], { crashes: c });
      }
    }
  }

  // Per product page metrics (default page and each custom page).
  const byProductPage = table(['impressions', 'pageViews', 'downloads']);
  const pp = productPages({ appIds: apps.map((a) => a.id), an });
  for (const [d, appId, page, m] of pp.rows) byProductPage.add([d, appId, page], m);

  // Markers: launch, new versions and new store names (first day they show up in the sales reports), in-app events.
  const markers = [];
  {
    const cmpVer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };
    const seen = {};
    for (const r of sales) {
      if (IAP.has(r['Product Type Identifier'])) continue;
      const appId = r['Apple Identifier'];
      if (!appIds.has(appId)) continue;
      const s = (seen[appId] ??= { first: r.date, title: null, top: null });
      const title = (r.Title || '').trim(), ver = (r.Version || '').trim();
      if (title && title !== s.title) {
        if (!(s.titles ??= new Set()).has(title)) {
          if (s.title) markers.push({ date: r.date, app: appId, kind: 'rename', label: `New name: ${title}` });
          s.titles.add(title); s.title = title;
        }
      }
      if (/^\d+(\.\d+)*$/.test(ver) && (!s.top || cmpVer(ver, s.top) > 0)) {
        // The app's first version inside the window is its launch only when the App Store's release date agrees.
        if (!s.top) {
          const rel = Object.values(ratings[appId] ?? {}).map((x) => (x.firstReleased || '').slice(0, 10)).filter(Boolean).sort()[0];
          const gap = rel ? (Date.parse(r.date) - Date.parse(rel)) / 864e5 : null;
          if (gap == null ? r.date > dates[1] : gap >= -1 && gap <= 5) markers.push({ date: r.date, app: appId, kind: 'launch', label: `Launch (${ver})` });
        } else markers.push({ date: r.date, app: appId, kind: 'version', label: `Version ${ver}` });
        s.top = ver;
      }
    }
    for (const a of apps)
      for (const e of storeAssets[a.id]?.events ?? []) {
        const d = (e.start || '').slice(0, 10);
        if (d && d >= dates[0] && d <= raw.today && !['DRAFT', 'REJECTED', 'ARCHIVED'].includes(e.state)) markers.push({ date: d, app: a.id, kind: 'event', label: `In-app event: ${e.name}` });
      }
    markers.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
  }

  if (missingFx.size) log(`fx: no rate for ${[...missingFx].join(', ')} (counted as 0)`);
  const pack = (t, keys) => ({ cols: t.cols(keys), rows: t.rows() });
  const lastSales = [...new Set(sales.map((r) => r.date))].sort().pop() ?? null;
  const lastAnalytics = Object.values(an).flat().map((r) => r.Date).filter(Boolean).sort().pop() ?? null;
  // The last day of Analytics downloads, which Apple publishes before the sales report, so the dashboard can show
  // that day's downloads while its sales are still to come. Analytics has no row on a day without downloads, so a
  // day counts as published for an app when its daily downloads file for that day exists, rows or not. The day a
  // file covers is its processing date plus an offset, learnt from the files that have rows.
  const lastSold = {};
  for (const x of salesDownloads) if (x.units > 0 && (!lastSold[x.appId] || x.d > lastSold[x.appId])) lastSold[x.appId] = x.d;
  const anDl = raw.anDl || {};
  const offsets = {};
  for (const list of Object.values(anDl)) for (const f of list) if (f.newest) {
    const k = Math.round((Date.parse(f.newest) - Date.parse(f.proc)) / 864e5);
    offsets[k] = (offsets[k] || 0) + 1;
  }
  const offset = Object.entries(offsets).sort((x, y) => y[1] - x[1])[0];
  let lastDownloads = null;
  // Per app, the last day its downloads files cover (shown on the sync status, and to trace a held-back date).
  const downloadsCoverage = {};
  if (offset) {
    for (const [appId, list] of Object.entries(anDl)) {
      const proc = list.map((f) => f.proc).sort().pop();
      if (!proc) continue;
      const covered = iso(new Date(Date.parse(proc) + Number(offset[0]) * 864e5));
      downloadsCoverage[appId] = covered;
      // Analytics stopped (no new file) and no first-time download since: an idle app, it would only hold the date back.
      if (lastSales && covered < lastSales && !(lastSold[appId] > covered)) continue;
      if (!lastDownloads || covered < lastDownloads) lastDownloads = covered;
    }
  }
  // Never past the newest day any app has a downloads row for.
  const newestRow = Object.values(an).flat().filter((r) => r.report === DOWNLOADS_STD && r.Date).map((r) => r.Date).sort().pop() ?? null;
  if (lastDownloads && (!newestRow || lastDownloads > newestRow)) lastDownloads = newestRow;
  return {
    generatedAt: new Date(raw.now).toISOString(),
    windowStart: dates[0],
    latestSalesDate: lastSales,
    latestAnalyticsDate: lastAnalytics,
    latestDownloadsDate: lastDownloads,
    downloadsCoverage,
    downloadsOffset: offset ? Number(offset[0]) : null,
    currency: 'EUR',
    store: storeAssets,
    // Store metadata Apple refused for this key: versions, pages (custom product pages), events, tests.
    storeDenied: storeDenied ?? [],
    markers,
    pagesDataUntil: null,
    crashesSeededUntil: null,
    pagesCoverage: pp.coverage,
    apps: apps.map((a) => ({ id: a.id, name: a.short, storeName: a.name, bundleId: a.bundleId, icon: Object.values(ratings[a.id] ?? {}).map((x) => x.icon).find(Boolean) ?? null, model: a.hasSubs || soldSubs.has(a.id) ? 'Subscription' : a.monetized || soldIn.has(a.id) ? 'In-app purchase' : a.productsUnknown ? 'Unknown' : 'Free', ...(subsNow[a.id] ?? { subscribers: 0, activeTrials: 0 }), ratings: ratings[a.id] ?? {}, ratingWorld: world[String(a.id)] ? { ...world[String(a.id)], partial: worldFailed > 0 } : { count: 0, rating: null, countries: [], partial: worldFailed > 0 }, info: storeInfo[a.id] ?? null })),
    products: Object.fromEntries(Object.entries(productApp).sort(([a], [b]) => (a < b ? -1 : 1))),
    daily: pack(dailyT, ['date', 'app']),
    bySource: pack(bySource, ['date', 'app', 'source']),
    byCountry: pack(byCountry, ['date', 'app', 'country']),
    byDevice: pack(byDevice, ['date', 'app', 'device']),
    byPage: pack(byPage, ['date', 'app', 'pageType']),
    byReferrer: pack(byReferrer, ['date', 'app', 'source', 'referrer']),
    byVersion: pack(byVersion, ['date', 'app', 'version']),
    byProduct: pack(byProduct, ['date', 'app', 'product']),
    byProductPage: pack(byProductPage, ['date', 'app', 'page']),
    play: null,
    todo: [],
    issues: [],
    calendar: [],
  };
}

/**
 * The cheap check run every hour between full syncs: has Apple published a day this connection doesn't have yet?
 * Nothing to wait for once yesterday's sales report is kept. Until then: yesterday's sales report now exists, or a
 * downloads Analytics report has an instance not downloaded yet (Analytics often comes first). Reads the kept
 * reports only (io.cache.get) and asks Apple one sales report plus one instance list per downloads report.
 * io: gzReport, all, cache.get, as for fetchAscRaw. opts: { vendor, now = Date.now() }
 */
export async function ascHasNew(io, opts) {
  const now = opts.now ?? Date.now();
  const yesterday = iso(new Date(now - 864e5));
  if ((await io.cache.get('SALES', yesterday)) !== null) return false;
  const sales = await io.gzReport(
    `/v1/salesReports?filter[frequency]=DAILY&filter[reportType]=SALES&filter[reportSubType]=SUMMARY` +
      `&filter[version]=1_1&filter[vendorNumber]=${opts.vendor}&filter[reportDate]=${yesterday}`,
  );
  if (sales !== null) return true;
  const saved = await io.cache.get('probe', 'downloads');
  for (const { app, rep } of saved ? JSON.parse(saved) : []) {
    const instances = await io.all(`/v1/analyticsReports/${rep}/instances?filter[granularity]=DAILY&limit=200`).catch((e) => {
      if (e.status === 403 || e.status === 404) return [];
      throw e;
    });
    for (const inst of instances) if ((await io.cache.get('analytics', `${app}/${inst.id}`)) === null) return true;
  }
  return false;
}
