// @ts-nocheck
// Google Play figures for the apps that are also on Android, shaped like the App Store tables (ported from the
// stats dashboard's play.mjs). Sources, all read-only, with a Google Cloud service account the person adds:
// - the Play Console bulk reports in Cloud Storage (gs://<bucket>): installs, store listing visitors and acquisitions,
//   crashes and ANRs, ratings (stats/...) and the monthly sales reports (sales/...). Needs the service account to have
//   "View app information and download bulk reports" and "View financial data" in Play Console, Users and permissions;
// - the Play Developer Reporting API (vitals): crash rate and user-perceived ANR rate per day;
// - the Android Publisher API: reviews (Google keeps 7 days only, so they are kept between syncs).
// Every source is optional: a missing permission is reported in `status` and the page shows what it has.
// No file system and no environment: the caller passes the account, the bucket and a cache (RawReport rows).
// Google's hosts are fixed here; nothing from the uploaded account JSON is used as a URL.
import { createSign } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

// The bucket is chosen by the person: every file is capped, downloaded and unzipped, so one huge object or zip bomb
// can't fill the server's memory. Play's real monthly reports are a few MB.
export const MAX_FILE = 50 * 1024 * 1024;
export const MAX_UNZIPPED = 200 * 1024 * 1024;

export const PLAY_FEE = 0.85; // developer share of a Play sale (15% service fee: subscriptions and the first $1M a year)

// ---------- parsing (pure, tested) ----------

// Play's stats CSVs are UTF-16LE with a byte-order mark; sales reports are UTF-8.
export function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2));
  const t = new TextDecoder('utf-8').decode(buf);
  return t.charCodeAt(0) === 0xfeff ? t.slice(1) : t;
}

// RFC 4180 CSV into objects keyed by the header row.
export function csv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  if (!head) return [];
  const keys = head.map((h) => h.trim());
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

// The first column whose name matches, so a renamed header ("Package Name" / "Package name") still reads.
export const col = (row, ...res) => {
  for (const re of res) for (const k of Object.keys(row)) if (re.test(k)) return row[k];
  return '';
};
const n = (v) => Number(String(v ?? '').replace(/,/g, '')) || 0;

// Files inside a .zip (the monthly sales reports), with no dependency: central directory + raw deflate.
export function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = {};
  let total = 0;
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    const file = method === 0 ? Buffer.from(data) : method === 8 ? inflateRawSync(data, { maxOutputLength: MAX_UNZIPPED - total }) : null;
    total += file?.length || 0;
    if (total > MAX_UNZIPPED) throw new Error('zip too large');
    out[name] = file;
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

// What a bulk-report object is: stats/<kind>/<kind>_<package>_<YYYYMM>_<dimension>.csv.
export function statsFile(name) {
  const m = /^stats\/([a-z_]+)\/(.+)_(\d{6})_([a-z_]+)\.csv$/.exec(name);
  if (!m || !m[2].startsWith(`${m[1]}_`)) return null;
  return { kind: m[1], pkg: m[2].slice(m[1].length + 1), month: m[3], dim: m[4] };
}

// Play package → App Store app id: same identifier, else the same last part (com.a.notes ↔ com.b.notes).
export function packageMap(apps, packages) {
  const out = {};
  for (const p of packages) {
    const a = apps.find((x) => x.bundleId === p) || apps.find((x) => x.bundleId.split('.').pop() === p.split('.').pop());
    if (a) out[p] = a.id;
  }
  return out;
}

// Rows of one stats file into table additions. `add(table, keys, metrics)`; dates are already YYYY-MM-DD in Play's files.
export function addStats(file, rows, appId, add) {
  const dim = { country: /^country/i, device: /^device/i, app_version: /app version code/i, traffic_source: /^traffic source/i }[file.dim];
  for (const r of rows) {
    const d = col(r, /^date$/i);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const key = dim ? col(r, dim) || '—' : null;
    if (file.kind === 'installs') {
      const m = { downloads: n(col(r, /^daily user installs$/i)), deletions: n(col(r, /^daily user uninstalls$/i)) };
      const base = n(col(r, /^active device installs$/i));
      if (file.dim === 'overview') add('daily', [d, appId], { ...m, installs: m.downloads, installedBase: base });
      else if (file.dim === 'country') add('byCountry', [d, appId, key.toUpperCase()], { downloads: m.downloads });
      else if (file.dim === 'device') add('byDevice', [d, appId, key], { downloads: m.downloads });
      else if (file.dim === 'app_version') add('byVersion', [d, appId, key], { installedBase: base });
    } else if (file.kind === 'store_performance') {
      const m = { pageViews: n(col(r, /visitors/i)), acquisitions: n(col(r, /acquisitions/i)) };
      if (file.dim === 'country') { add('daily', [d, appId], m); add('byCountry', [d, appId, key.toUpperCase()], { pageViews: m.pageViews }); }
      else if (file.dim === 'traffic_source') add('bySource', [d, appId, key], { pageViews: m.pageViews, downloads: m.acquisitions });
    } else if (file.kind === 'crashes') {
      const m = { crashes: n(col(r, /^daily crashes$/i)), anrs: n(col(r, /^daily anrs$/i)) };
      if (file.dim === 'overview') add('daily', [d, appId], m);
      else if (file.dim === 'app_version') add('byVersion', [d, appId, key], m);
      else if (file.dim === 'device') add('byDevice', [d, appId, key], { crashes: m.crashes });
    } else if (file.kind === 'ratings' && file.dim === 'overview') {
      const avg = Number(col(r, /^daily average rating$/i));
      if (avg > 0) add('ratings', [d, appId], { rating: avg });
    }
  }
}

// One row of the daily sales report into revenue (developer share, EUR) and purchases.
export function addSale(r, pkgApp, toEUR, add) {
  const appId = pkgApp[col(r, /^product id$/i)];
  const d = col(r, /^order charged date$/i);
  if (!appId || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
  const status = col(r, /^financial status$/i).toLowerCase();
  const sign = status === 'refund' ? -1 : status === 'charged' ? 1 : 0;
  if (!sign) return;
  const revenue = sign * toEUR(n(col(r, /^item price$/i)) * PLAY_FEE, col(r, /^currency of sale$/i));
  const cc = (col(r, /^country of buyer$/i) || '—').toUpperCase();
  add('daily', [d, appId], sign > 0 ? { revenue, purchases: 1 } : { revenue, refunds: 1 });
  add('byCountry', [d, appId, cc], { revenue });
  add('byProduct', [d, appId, col(r, /^sku id$/i) || '—'], sign > 0 ? { revenue, purchases: 1 } : { revenue });
}

// ---------- the account and the bucket (checked before anything is stored) ----------

export const BUCKET_RE = /^pubsite_prod(_rev)?_\d{10,25}$/;
// The bucket id from what Play Console shows ("gs://pubsite_prod_123.../" or the bare id), or null.
export function bucketOf(input) {
  const s = String(input || '').trim().replace(/^gs:\/\//, '').replace(/\/.*$/, '');
  return BUCKET_RE.test(s) ? s : null;
}
// The service account JSON as Google downloads it: only these fields are kept and used.
export function parseServiceAccount(text) {
  let j;
  try { j = JSON.parse(String(text || '')); } catch { return null; }
  if (!j || j.type !== 'service_account') return null;
  if (typeof j.client_email !== 'string' || !/^[^@\s]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/i.test(j.client_email)) return null;
  if (typeof j.private_key !== 'string' || !j.private_key.includes('PRIVATE KEY')) return null;
  return { type: 'service_account', client_email: j.client_email, private_key: j.private_key };
}

// ---------- Google APIs ----------

export async function token(sa, scope) {
  const b = (x) => Buffer.from(x).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const u = `${b(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b(JSON.stringify({ iss: sa.client_email, scope, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }))}`;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${u}.${createSign('RSA-SHA256').update(u).sign(sa.private_key, 'base64url')}` }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error(`Google auth ${r.status}`);
  return j.access_token;
}
// Every Google call has a time limit: one stalled request must not hold the App Store refresh until the server kills it.
const TIMEOUT_MS = 60_000;
export async function getJson(url, tok, init = {}) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  if (!r.ok) throw Object.assign(new Error(`${r.status} ${(await r.text()).slice(0, 200)}`), { status: r.status });
  return r.json();
}

// A response body read as a stream, stopped as soon as it passes `max` bytes (after any transfer decompression), so
// neither a wrong Content-Length nor a compressed response can make it allocate more.
export async function readCapped(r, max, what = 'file') {
  if (!r.body?.getReader) {
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > max) throw new Error(`${what}: too large`);
    return buf;
  }
  const reader = r.body.getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) { await reader.cancel().catch(() => {}); throw new Error(`${what}: too large`); }
    parts.push(value);
  }
  return Buffer.concat(parts, total);
}

// ---------- the run ----------


// The apps this account can see on Play (Reporting API). Used by the save check and by the sync.
export async function playPackages(sa) {
  const tok = await token(sa, 'https://www.googleapis.com/auth/playdeveloperreporting');
  const packages = [];
  let next = '';
  do {
    const j = await getJson(`https://playdeveloperreporting.googleapis.com/v1beta1/apps:search?pageSize=100${next ? `&pageToken=${encodeURIComponent(next)}` : ''}`, tok);
    packages.push(...(j.apps || []).map((a) => a.packageName));
    next = j.nextPageToken || '';
  } while (next);
  return { tok, packages };
}

// ---------- the run ----------

const TABLES = {
  daily: ['pageViews', 'acquisitions', 'downloads', 'installs', 'deletions', 'installedBase', 'crashes', 'anrs', 'revenue', 'purchases', 'refunds'],
  byCountry: ['pageViews', 'downloads', 'revenue'],
  bySource: ['pageViews', 'downloads'],
  byDevice: ['downloads', 'crashes'],
  byVersion: ['installedBase', 'crashes', 'anrs'],
  byProduct: ['purchases', 'revenue'],
  ratings: ['rating'],
  vitals: ['crashRate', 'anrRate', 'users'],
};
const KEYS = { daily: ['date', 'app'], byCountry: ['date', 'app', 'country'], bySource: ['date', 'app', 'source'], byDevice: ['date', 'app', 'device'], byVersion: ['date', 'app', 'version'], byProduct: ['date', 'app', 'product'], ratings: ['date', 'app'], vitals: ['date', 'app'] };

export function tables() {
  const m = Object.fromEntries(Object.keys(TABLES).map((t) => [t, new Map()]));
  const add = (t, keys, metrics) => {
    const k = keys.join('\u0001');
    let row = m[t].get(k);
    if (!row) { row = Object.fromEntries(TABLES[t].map((f) => [f, 0])); m[t].set(k, row); }
    for (const [f, v] of Object.entries(metrics)) if (f in row) row[f] = t === 'ratings' || t === 'vitals' ? v : row[f] + v;
  };
  const r2 = (x) => (Number.isInteger(x) ? x : Math.round(x * 10000) / 10000);
  const pack = (from) => Object.fromEntries(Object.keys(TABLES).map((t) => [t, {
    cols: [...KEYS[t], ...TABLES[t]],
    rows: [...m[t].entries()].filter(([k]) => k >= from).map(([k, v]) => [...k.split('\u0001'), ...TABLES[t].map((f) => r2(v[f]))]),
  }]));
  return { add, pack };
}

// Reads every source; `log` gets one line per source. Returns the facts.play block (null when no Android app exists).
// cache: { get(kind, key), put(kind, key, text) } (text only: files are kept as "<generation>\n<base64>").
export async function playFacts({ apps, from, toEUR, sa, bucket, cache, log = console.error }) {
  const BUCKET = bucket;
  const status = { bucket: BUCKET };
  const { add, pack } = tables();

  // Which of our apps are on Play (the Reporting API lists the apps the account can see).
  let pkgApp = {};
  try {
    const { tok, packages } = await playPackages(sa);
    pkgApp = packageMap(apps, packages);
    status.apps = 'ok';
    // Vitals: daily crash rate and user-perceived ANR rate (Google shows them only above a minimum number of users).
    const day = (s) => { const [y, mo, d] = s.split('-').map(Number); return { year: y, month: mo, day: d, timeZone: { id: 'America/Los_Angeles' } }; };
    const end = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
    for (const [pkg, appId] of Object.entries(pkgApp)) {
      for (const [set, metric, field] of [['crashRateMetricSet', 'userPerceivedCrashRate', 'crashRate'], ['anrRateMetricSet', 'userPerceivedAnrRate', 'anrRate']]) {
        try {
          const q = await getJson(`https://playdeveloperreporting.googleapis.com/v1beta1/apps/${pkg}/${set}:query`, tok, { method: 'POST', body: JSON.stringify({ timelineSpec: { aggregationPeriod: 'DAILY', startTime: day(from), endTime: day(end) }, metrics: [metric, 'distinctUsers'] }) });
          for (const row of q.rows || []) {
            const s = row.startTime; const d = `${s.year}-${String(s.month).padStart(2, '0')}-${String(s.day).padStart(2, '0')}`;
            const v = Object.fromEntries((row.metrics || []).map((x) => [x.metric, Number(x.decimalValue?.value) || 0]));
            add('vitals', [d, appId], { [field]: v[metric] || 0, users: v.distinctUsers || 0 });
          }
        } catch (e) { status.vitals = `error ${e.status || e.message}`; }
      }
    }
    status.vitals ??= 'ok';
  } catch (e) { status.apps = `error ${e.status || e.message}`; log(`play: apps ${status.apps}`); }
  if (!Object.keys(pkgApp).length) return null;

  // Bulk reports in Cloud Storage: every month that touches the window, cached by object generation.
  // Installs/listing stats and sales are read apart: a failure in one leaves the other's figures in place.
  let tok = null;
  try { tok = await token(sa, 'https://www.googleapis.com/auth/devstorage.read_only'); } catch (e) { status.stats = status.sales = `error ${e.status || e.message}`; }
  if (tok) {
    const months = new Set();
    for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(); d.setUTCMonth(d.getUTCMonth() + 1, 1)) months.add(d.toISOString().slice(0, 7).replace('-', ''));
    const list = async (prefix) => {
      const out = [];
      let page = '';
      do {
        const j = await getJson(`https://storage.googleapis.com/storage/v1/b/${BUCKET}/o?prefix=${encodeURIComponent(prefix)}&fields=items(name,generation,size),nextPageToken${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`, tok);
        out.push(...(j.items || [])); page = j.nextPageToken || '';
      } while (page);
      return out;
    };
    const get = async (o) => {
      if (Number(o.size) > MAX_FILE) throw new Error(`file too large: ${o.name}`);
      const gen = String(o.generation);
      const hit = await cache.get('play', o.name);
      if (hit && hit.slice(0, hit.indexOf('\n')) === gen) return Buffer.from(hit.slice(hit.indexOf('\n') + 1), 'base64');
      const r = await fetch(`https://storage.googleapis.com/storage/v1/b/${BUCKET}/o/${encodeURIComponent(o.name)}?alt=media`, { headers: { Authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!r.ok) throw Object.assign(new Error(String(r.status)), { status: r.status });
      const buf = await readCapped(r, MAX_FILE, o.name);
      // One row per object: a newer generation (the current month is rewritten daily) replaces the older one.
      await cache.put('play', o.name, `${gen}\n${buf.toString('base64')}`);
      return buf;
    };
    try {
      let files = 0;
      for (const kind of ['installs', 'store_performance', 'crashes', 'ratings']) {
        for (const o of await list(`stats/${kind}/`)) {
          const f = statsFile(o.name);
          if (!f || !months.has(f.month) || !pkgApp[f.pkg]) continue;
          addStats(f, csv(decodeText(await get(o))), pkgApp[f.pkg], add);
          files++;
        }
      }
      status.stats = `ok (${files} files)`;
    } catch (e) { status.stats = `error ${e.status || e.message}`; }
    try {
      let sales = 0;
      for (const o of await list('sales/salesreport_')) {
        const m = /salesreport_(\d{6})\.zip$/.exec(o.name);
        if (!m || !months.has(m[1])) continue;
        for (const buf of Object.values(unzip(await get(o)))) if (buf) for (const r of csv(decodeText(buf))) { addSale(r, pkgApp, toEUR, add); sales++; }
      }
      status.sales = `ok (${sales} orders)`;
    } catch (e) { status.sales = `error ${e.status || e.message}`; }
  }

  // Reviews: Google returns the last 7 days only, so each run adds to what earlier runs kept.
  let reviews = [];
  try { reviews = JSON.parse((await cache.get('play-reviews', 'all')) || '[]'); } catch {}
  if (!Array.isArray(reviews)) reviews = [];
  try {
    const tok = await token(sa, 'https://www.googleapis.com/auth/androidpublisher');
    const seen = new Set(reviews.map((r) => r.id));
    for (const [pkg, appId] of Object.entries(pkgApp)) {
      let page = '';
      do {
        const j = await getJson(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${pkg}/reviews?maxResults=100${page ? `&token=${encodeURIComponent(page)}` : ''}`, tok);
        for (const r of j.reviews || []) {
          const c = r.comments?.find((x) => x.userComment)?.userComment;
          if (!c || seen.has(r.reviewId)) continue;
          seen.add(r.reviewId);
          reviews.push({ id: r.reviewId, app: appId, date: new Date(Number(c.lastModified?.seconds || 0) * 1000).toISOString().slice(0, 10), stars: c.starRating || 0, text: String(c.text || '').trim().slice(0, 1000), lang: c.reviewerLanguage || null, version: c.appVersionName || null, device: c.deviceMetadata?.productName || null });
        }
        page = j.tokenPagination?.nextPageToken || '';
      } while (page);
    }
    reviews.sort((a, b) => (a.date < b.date ? 1 : -1));
    // Two years at most: the page shows 185 days.
    reviews = reviews.filter((x) => x.date >= new Date(Date.now() - 730 * 864e5).toISOString().slice(0, 10)).slice(0, 5000);
    await cache.put('play-reviews', 'all', JSON.stringify(reviews));
    status.reviews = 'ok';
  } catch (e) { status.reviews = `error ${e.status || e.message}`; }

  log(`play: ${Object.keys(pkgApp).join(', ')} · ${Object.entries(status).map(([k, v]) => `${k} ${v}`).join(' · ')}`);
  const out = pack(from);
  const last = (t) => out[t].rows.reduce((m, r) => (r[0] > m ? r[0] : m), '') || null;
  return { apps: pkgApp, status, statsUntil: last('daily'), vitalsUntil: last('vitals'), reviews: reviews.filter((r) => r.date >= from).slice(0, 500), ...out };
}

// What the Connections page says when Google Play failed while the App Store part worked. Only the parts and the
// HTTP status: Google's error text is never shown.
export function playFailure(play): string | null {
  if (!play) return "Google Play could not be read this time (see that the service account can open the app in Play Console). The App Store figures are up to date.";
  const parts = ["apps", "stats", "sales", "vitals", "reviews"]
    .filter((k) => String(play.status?.[k] || "").startsWith("error"))
    .map((k) => {
      const code = /^error (\d{3})\b/.exec(String(play.status[k]))?.[1];
      return code ? `${k} (HTTP ${code})` : k;
    });
  if (!parts.length) return null;
  return `Google Play: ${parts.join(", ")} failed this time; the last good Play figures are kept where there are some. The App Store figures are up to date.`;
}
