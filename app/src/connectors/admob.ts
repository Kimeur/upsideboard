// @ts-nocheck
// AdMob ad revenue for the apps of a connection, shaped like the Google Play block (facts.admob).
// The AdMob API takes OAuth 2.0 only ("No other authorization protocols are supported"): the person signs in with
// Google and allows read-only access (admob.readonly); the server keeps the refresh token, encrypted like the store keys.
// Flow, and why it looks like this:
// - startAdmob (a logged-in action) returns Google's consent address with a signed `state` (connection, user, expiry);
// - Google sends the browser back to <site>/connections?code=...&state=...; that page calls finishAdmob, another
//   logged-in action, which accepts the code only when the state names the same user. Saving straight from an
//   unauthenticated callback would let someone send their own consent link to a victim and collect the victim's
//   AdMob data on their own connection.
// Pure module (node:crypto and fetch only, no Wasp): tested by scripts/admob.test.mjs.
// Google's hosts are fixed here; nothing the person sends is used as a URL.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const ADMOB_SCOPE = 'https://www.googleapis.com/auth/admob.readonly';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const API = 'https://admob.googleapis.com/v1';
const TIMEOUT_MS = 60_000;
export const STATE_TTL_MS = 15 * 60_000;
export const MAX_REPORT = 60 * 1024 * 1024; // one month of DATE x APP x COUNTRY is a few MB at most
// Days AdMob may still revise: the months they fall in are fetched again at every sync.
export const OPEN_DAYS = 5;

// The OAuth client of this install (Google Cloud, Credentials, OAuth client ID, type Web application).
// null when the admin did not set it: the AdMob part is then hidden.
export function admobClient(env = process.env) {
  const id = String(env.ADMOB_CLIENT_ID || '').trim(), secret = String(env.ADMOB_CLIENT_SECRET || '').trim();
  return id && secret ? { id, secret } : null;
}

// Where Google sends the browser back: the Connections page of this install. The same string goes into the
// OAuth client's "Authorized redirect URIs".
export function redirectUri(frontendUrl) {
  return `${String(frontendUrl || '').replace(/\/+$/, '')}/connections`;
}

// ---------- state (signed, short-lived) ----------

const b64u = (b) => Buffer.from(b).toString('base64url');
// A key of its own, derived from the server's encryption key with a label, so the state can't be confused with
// anything else signed or encrypted with it.
const stateKey = (key) => createHmac('sha256', key).update('upsideboard:admob-oauth-state:v1').digest();

export function signState({ connectionId, userId, now = Date.now() }, key) {
  const body = b64u(JSON.stringify({ c: connectionId, u: userId, e: now + STATE_TTL_MS, n: randomBytes(9).toString('base64url') }));
  return `${body}.${b64u(createHmac('sha256', stateKey(key)).update(body).digest())}`;
}

// The connection and user a state was made for, or null (bad signature, expired, malformed). Tries every key, so a
// state made just before a key change still works.
export function readState(state, keys, now = Date.now()) {
  const [body, sig] = String(state || '').split('.');
  if (!body || !sig || state.length > 600) return null;
  const given = Buffer.from(sig, 'base64url');
  const ok = keys.some((k) => {
    const want = createHmac('sha256', stateKey(k)).update(body).digest();
    return given.length === want.length && timingSafeEqual(given, want);
  });
  if (!ok) return null;
  let p;
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
  if (!p || typeof p.c !== 'string' || typeof p.u !== 'string' || typeof p.e !== 'number' || p.e < now) return null;
  return { connectionId: p.c, userId: p.u };
}

export function consentUrl({ client, redirect, state, loginHint = '' }) {
  const q = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirect,
    response_type: 'code',
    scope: ADMOB_SCOPE,
    access_type: 'offline', // a refresh token, so the hourly sync can read without the person
    prompt: 'consent', // Google gives a refresh token again even if this client was allowed before
    include_granted_scopes: 'false',
    state,
  });
  if (loginHint) q.set('login_hint', loginHint);
  return `${AUTH_URL}?${q}`;
}

// ---------- Google calls ----------

class GoogleError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}
export { GoogleError };

async function tokenCall(params) {
  const r = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams(params), signal: AbortSignal.timeout(TIMEOUT_MS) });
  let j = {};
  try { j = await r.json(); } catch {}
  // Only Google's error code is kept (invalid_grant, invalid_client...), never a token or the body.
  if (!r.ok || j.error) throw new GoogleError(`Google token ${r.status} ${String(j.error || '').slice(0, 40)}`.trim(), r.status, String(j.error || ''));
  return j;
}

// The code Google sent back, for a refresh token. Throws when the person did not allow AdMob (unticked the box).
export async function exchangeCode({ client, code, redirect }) {
  const j = await tokenCall({ grant_type: 'authorization_code', code, client_id: client.id, client_secret: client.secret, redirect_uri: redirect });
  const scopes = String(j.scope || '').split(/\s+/);
  if (!scopes.includes(ADMOB_SCOPE)) throw new GoogleError('AdMob access was not allowed', 400, 'scope');
  if (!j.refresh_token) throw new GoogleError('Google gave no refresh token', 400, 'no_refresh_token');
  return { refreshToken: j.refresh_token, accessToken: j.access_token };
}

export async function accessToken({ client, refreshToken }) {
  return (await tokenCall({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: client.id, client_secret: client.secret })).access_token;
}

// Best effort: the person can also remove access at myaccount.google.com.
export async function revoke(refreshToken) {
  try {
    await fetch(REVOKE_URL, { method: 'POST', body: new URLSearchParams({ token: refreshToken }), signal: AbortSignal.timeout(15_000) });
  } catch {}
}

async function api(path, tok, init = {}) {
  const r = await fetch(`${API}/${path}`, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' } });
  if (!r.ok) throw new GoogleError(`AdMob ${r.status}`, r.status, '');
  const len = Number(r.headers.get('content-length') || 0);
  if (len > MAX_REPORT) throw new GoogleError('AdMob: report too large', 413, '');
  const text = await r.text();
  if (text.length > MAX_REPORT) throw new GoogleError('AdMob: report too large', 413, '');
  return JSON.parse(text);
}

// The AdMob accounts this Google user can read (a user has one publisher account in practice).
export async function listAccounts(tok) {
  const j = await api('accounts', tok);
  return (j.account || []).map((a) => ({ publisherId: String(a.publisherId || ''), name: String(a.name || ''), currency: String(a.currencyCode || ''), timeZone: String(a.reportingTimeZone || '') }))
    .filter((a) => /^pub-\d+$/.test(a.publisherId));
}

export async function listApps(tok, publisherId) {
  const out = [];
  let page = '';
  for (let i = 0; i < 20; i++) {
    const j = await api(`accounts/${publisherId}/apps?pageSize=20000${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`, tok);
    for (const a of j.apps || []) {
      out.push({
        appId: String(a.appId || ''), // ca-app-pub-...~..., the value of the report's APP dimension
        platform: String(a.platform || ''), // IOS | ANDROID
        name: String(a.linkedAppInfo?.displayName || a.manualAppInfo?.displayName || ''),
        storeId: a.linkedAppInfo?.appStoreId ? String(a.linkedAppInfo.appStoreId) : null, // Apple id, or Play package
      });
    }
    page = j.nextPageToken || '';
    if (!page) break;
  }
  return out;
}

// ---------- report ----------

export const METRICS = ['ESTIMATED_EARNINGS', 'IMPRESSIONS', 'CLICKS', 'AD_REQUESTS', 'MATCHED_REQUESTS'];
const ymd = (s) => { const [year, month, day] = s.split('-').map(Number); return { year, month, day }; };

export function reportSpec(from, to) {
  return {
    reportSpec: {
      dateRange: { startDate: ymd(from), endDate: ymd(to) },
      dimensions: ['DATE', 'APP', 'COUNTRY'],
      metrics: METRICS,
      // Asked in USD and converted with the dashboard's own rates, like the store sales.
      localizationSettings: { currencyCode: 'USD' },
      maxReportRows: 100000,
    },
  };
}

// The REST answer of networkReport:generate is one JSON array: a header, the rows, a footer.
// Rows come out as [date, admobAppId, country, earningsUSD, impressions, clicks, requests, matched].
export function parseReport(messages) {
  if (!Array.isArray(messages)) throw new Error('AdMob: unexpected report format');
  const rows = [];
  let matching = null, currency = null;
  for (const m of messages) {
    if (m.header) currency = m.header.localizationSettings?.currencyCode || null;
    if (m.footer) matching = m.footer.matchingRowCount != null ? Number(m.footer.matchingRowCount) : null;
    const r = m.row;
    if (!r) continue;
    const d = String(r.dimensionValues?.DATE?.value || '');
    if (!/^\d{8}$/.test(d)) continue;
    const mv = r.metricValues || {};
    const n = (k) => Number(mv[k]?.integerValue ?? mv[k]?.microsValue ?? mv[k]?.doubleValue ?? 0) || 0;
    rows.push([
      `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`,
      String(r.dimensionValues?.APP?.value || ''),
      String(r.dimensionValues?.COUNTRY?.value || '').toUpperCase() || 'ZZ',
      n('ESTIMATED_EARNINGS') / 1e6,
      n('IMPRESSIONS'), n('CLICKS'), n('AD_REQUESTS'), n('MATCHED_REQUESTS'),
    ]);
  }
  if (currency && currency !== 'USD') throw new Error(`AdMob: report in ${currency}, expected USD`);
  return { rows, truncated: matching != null && matching > rows.length };
}

async function fetchRange(tok, publisherId, from, to) {
  const j = await api(`accounts/${publisherId}/networkReport:generate`, tok, { method: 'POST', body: JSON.stringify(reportSpec(from, to)) });
  return parseReport(j);
}

// Months from `from` to `to` (YYYY-MM-DD) as [first, last] day pairs, clipped to the range.
export function months(from, to) {
  const out = [];
  let [y, m] = from.split('-').map(Number);
  while (true) {
    const first = `${y}-${String(m).padStart(2, '0')}-01`;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const last = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    if (first > to) break;
    out.push([first < from ? from : first, last > to ? to : last]);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

// AdMob apps to dashboard apps: iOS by Apple id, Android by package (the same rule as Google Play).
// An app's name as people write it in AdMob: "Notes: Quick Memo" and "Notes - Pro" are "notes".
export const nameKey = (s) => String(s || '').toLowerCase().split(/\s*(?::|\s[-–—|]\s)/)[0].normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');

export function appMap(apps, admobApps) {
  const map = {}, unlinked = [], byName = [];
  for (const a of admobApps) {
    let id = null;
    if (a.storeId && a.platform === 'IOS') id = apps.find((x) => String(x.id) === a.storeId)?.id ?? null;
    if (a.storeId && a.platform === 'ANDROID') {
      id = (apps.find((x) => x.bundleId === a.storeId) || apps.find((x) => String(x.bundleId || '').split('.').pop() === a.storeId.split('.').pop()))?.id ?? null;
    }
    // Not linked to a store in AdMob: matched by name when exactly one app of this dashboard has it.
    if (!id && !a.storeId && nameKey(a.name)) {
      const same = apps.filter((x) => nameKey(x.name) === nameKey(a.name));
      if (same.length === 1) {
        id = same[0].id;
        byName.push({ name: a.name, platform: a.platform, app: String(id) });
      }
    }
    if (id) map[a.appId] = { app: String(id), platform: a.platform };
    else unlinked.push({ name: a.name || a.appId, platform: a.platform, linked: !!a.storeId });
  }
  return { map, unlinked, byName };
}

const r4 = (x) => Math.round(x * 10000) / 10000;

// Reads the report month by month (closed months once, then from the cache) and builds facts.admob.
// cache: { get(kind, key), put(kind, key, text) }; kind "admob", key "YYYY-MM", text { closed, rows }.
export async function admobFacts({ apps, from, toEUR, client, refreshToken, publisherId, cache, log = console.error, today = new Date() }) {
  const status = {};
  const to = new Date(today.getTime() - 864e5).toISOString().slice(0, 10); // yesterday (Pacific days lag a bit)
  const openSince = new Date(today.getTime() - OPEN_DAYS * 864e5).toISOString().slice(0, 10);
  if (!(toEUR(1, 'USD') > 0)) throw new Error('no USD rate to convert AdMob earnings');
  const tok = await accessToken({ client, refreshToken }); // throws invalid_grant when access was removed

  let map = {}, unlinked = [], byName = [];
  try {
    ({ map, unlinked, byName } = appMap(apps, await listApps(tok, publisherId)));
    status.apps = 'ok';
  } catch (e) { status.apps = `error ${e.status || e.message}`; }

  const daily = new Map(), countries = new Map();
  let fetched = 0, cached = 0;
  try {
    for (const [a, b] of months(from, to)) {
      const key = a.slice(0, 7);
      let entry = null;
      try { entry = JSON.parse((await cache.get('admob', key)) || 'null'); } catch {}
      // An entry of another AdMob account (a sync of the account connected before) is never used.
      if (!entry || !entry.closed || entry.from > a || entry.pub !== publisherId) {
        const { rows, truncated } = await fetchRange(tok, publisherId, a, b);
        if (truncated) log(`admob: ${key} truncated at ${rows.length} rows`);
        // A month is closed once its last day is older than the days AdMob may still revise.
        entry = { pub: publisherId, closed: b < openSince && b.slice(0, 7) === key && !truncated, from: a, rows };
        await cache.put('admob', key, JSON.stringify(entry));
        fetched++;
      } else cached++;
      for (const [date, admobApp, country, usd, imp, clk, req, mat] of entry.rows) {
        const app = map[admobApp]?.app;
        if (!app || date < from) continue;
        const os = map[admobApp].platform === 'ANDROID' ? 'android' : 'ios';
        const eur = toEUR(usd, 'USD');
        const dk = `${date}\u0001${app}\u0001${os}`;
        const d = daily.get(dk) || [0, 0, 0, 0, 0];
        d[0] += eur; d[1] += imp; d[2] += clk; d[3] += req; d[4] += mat;
        daily.set(dk, d);
        const ck = `${date}\u0001${app}\u0001${os}\u0001${country}`;
        const c = countries.get(ck) || [0, 0];
        c[0] += eur; c[1] += imp;
        countries.set(ck, c);
      }
    }
    status.report = `ok (${fetched} fetched, ${cached} kept)`;
  } catch (e) { status.report = `error ${e.status || e.message}`; }

  const rowsOf = (m) => [...m.entries()].sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, v]) => [...k.split('\u0001'), ...v.map(r4)]);
  const dailyRows = rowsOf(daily);
  log(`admob: ${Object.keys(map).length} apps linked, ${unlinked.length} not · ${Object.entries(status).map(([k, v]) => `${k} ${v}`).join(' · ')}`);
  return {
    publisherId,
    apps: Object.fromEntries(Object.entries(map).map(([k, v]) => [k, v.app])),
    unlinked,
    byName,
    status,
    until: dailyRows.reduce((m, r) => (r[0] > m ? r[0] : m), '') || null,
    // Named apart from the store measures (revenue, impressions...), so the dashboard can sum both tables by column.
    // os: the platform of the AdMob app (an app on iOS and Android has one AdMob app for each).
    daily: { cols: ['date', 'app', 'os', 'adRevenue', 'adImpressions', 'adClicks', 'adRequests', 'adMatched'], rows: dailyRows },
    byCountry: { cols: ['date', 'app', 'os', 'country', 'adRevenue', 'adImpressions'], rows: rowsOf(countries) },
  };
}

// What the Connections page says when AdMob failed while the store part worked. Parts and HTTP status only.
export function admobFailure(admob): string | null {
  if (!admob) return 'AdMob could not be read this time. The App Store figures are up to date.';
  const parts = ['apps', 'report']
    .filter((k) => String(admob.status?.[k] || '').startsWith('error'))
    .map((k) => {
      const code = /^error (\d{3})\b/.exec(String(admob.status[k]))?.[1];
      return code ? `${k} (HTTP ${code})` : k;
    });
  if (!parts.length) return null;
  return `AdMob: ${parts.join(', ')} failed this time; the last good AdMob figures are kept where there are some. The App Store figures are up to date.`;
}
