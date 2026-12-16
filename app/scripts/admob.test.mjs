// Tests for src/connectors/admob.ts (AdMob ad revenue): state signing, report parsing, app matching, the month cache.
// Google is faked with a stubbed fetch: no network.
// node --experimental-strip-types --no-warnings --test scripts/admob.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { signState, readState, STATE_TTL_MS, consentUrl, redirectUri, admobClient, parseReport, months, appMap, admobFacts, admobFailure, exchangeCode, ADMOB_SCOPE } from '../src/connectors/admob.ts';

const k1 = randomBytes(32), k2 = randomBytes(32);

test('a state reads back for its connection and user, and only with a key of this server', () => {
  const s = signState({ connectionId: 'c1', userId: 'u1' }, k1);
  assert.deepEqual(readState(s, [k1]), { connectionId: 'c1', userId: 'u1' });
  assert.deepEqual(readState(s, [k2, k1]), { connectionId: 'c1', userId: 'u1' }); // made before a key change
  assert.equal(readState(s, [k2]), null);
});

test('a state that is changed, expired or malformed is refused', () => {
  const s = signState({ connectionId: 'c1', userId: 'u1' }, k1);
  const [body, sig] = s.split('.');
  const forged = Buffer.from(JSON.stringify({ c: 'c1', u: 'attacker', e: Date.now() + 1e6, n: 'x' })).toString('base64url');
  assert.equal(readState(`${forged}.${sig}`, [k1]), null);
  assert.equal(readState(s, [k1], Date.now() + STATE_TTL_MS + 1000), null);
  for (const bad of ['', 'x', `${body}.`, `.${sig}`, `${body}.${sig}x`, 'a.b.c'.repeat(300)]) assert.equal(readState(bad, [k1]), null);
});

test('consent address asks read-only AdMob offline access and comes back to Connections', () => {
  const redirect = redirectUri('https://board.example.com/');
  assert.equal(redirect, 'https://board.example.com/connections');
  const u = new URL(consentUrl({ client: { id: 'cid', secret: 's' }, redirect, state: 'st' }));
  assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(u.searchParams.get('scope'), ADMOB_SCOPE);
  assert.equal(u.searchParams.get('access_type'), 'offline');
  assert.equal(u.searchParams.get('redirect_uri'), redirect);
  assert.equal(u.searchParams.get('state'), 'st');
  assert.equal(u.searchParams.has('client_secret'), false);
});

test('the AdMob part needs both client values', () => {
  assert.equal(admobClient({}), null);
  assert.equal(admobClient({ ADMOB_CLIENT_ID: 'a' }), null);
  assert.deepEqual(admobClient({ ADMOB_CLIENT_ID: ' a ', ADMOB_CLIENT_SECRET: 'b' }), { id: 'a', secret: 'b' });
});

const row = (date, app, country, micros, imp = 10) => ({ row: { dimensionValues: { DATE: { value: date }, APP: { value: app, displayLabel: 'x' }, COUNTRY: { value: country } }, metricValues: { ESTIMATED_EARNINGS: { microsValue: String(micros) }, IMPRESSIONS: { integerValue: String(imp) }, CLICKS: { integerValue: '1' }, AD_REQUESTS: { integerValue: '20' }, MATCHED_REQUESTS: { integerValue: '18' } } } });
const header = { header: { localizationSettings: { currencyCode: 'USD' } } };

test('report rows are read from the header, rows, footer array; micros become units', () => {
  const { rows, truncated } = parseReport([header, row('20261201', 'ca-app-pub-1~2', 'fr', 6500000), { footer: { matchingRowCount: '1' } }]);
  assert.deepEqual(rows, [['2026-12-01', 'ca-app-pub-1~2', 'FR', 6.5, 10, 1, 20, 18]]);
  assert.equal(truncated, false);
  assert.equal(parseReport([header, row('20261201', 'a', 'FR', 1), { footer: { matchingRowCount: '5' } }]).truncated, true);
  assert.throws(() => parseReport({ rows: [] }));
  assert.throws(() => parseReport([{ header: { localizationSettings: { currencyCode: 'EUR' } } }]));
});

test('months split a range and clip its ends', () => {
  assert.deepEqual(months('2026-10-15', '2026-12-03'), [['2026-10-15', '2026-10-31'], ['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-03']]);
  assert.deepEqual(months('2025-12-30', '2026-01-02'), [['2025-12-30', '2025-12-31'], ['2026-01-01', '2026-01-02']]);
});

test('AdMob apps match iOS by Apple id and Android by package; the others are listed', () => {
  const apps = [{ id: '111', bundleId: 'com.x.notes' }, { id: '222', bundleId: 'com.x.timer' }];
  const { map, unlinked } = appMap(apps, [
    { appId: 'A', platform: 'IOS', name: 'Notes', storeId: '111' },
    { appId: 'B', platform: 'ANDROID', name: 'Notes', storeId: 'com.x.notes' },
    { appId: 'C', platform: 'ANDROID', name: 'Timer', storeId: 'com.other.timer' },
    { appId: 'D', platform: 'IOS', name: 'Draft', storeId: null },
    { appId: 'E', platform: 'IOS', name: 'Other', storeId: '999' },
  ]);
  assert.deepEqual(map, { A: { app: '111', platform: 'IOS' }, B: { app: '111', platform: 'ANDROID' }, C: { app: '222', platform: 'ANDROID' } });
  assert.deepEqual(unlinked, [{ name: 'Draft', platform: 'IOS', linked: false }, { name: 'Other', platform: 'IOS', linked: true }]);
});

test('AdMob apps not linked to a store are matched by name when one app has it', () => {
  const apps = [{ id: '111', name: 'Notes: Quick Memo' }, { id: '222', name: 'Timer' }, { id: '333', name: 'Timer - Pro' }, { id: '444', name: 'Café Log' }];
  const { map, unlinked, byName } = appMap(apps, [
    { appId: 'A', platform: 'ANDROID', name: 'Notes', storeId: null },
    { appId: 'B', platform: 'IOS', name: 'timer', storeId: null },
    { appId: 'C', platform: 'IOS', name: 'Cafe log', storeId: null },
    { appId: 'D', platform: 'IOS', name: 'Notes', storeId: '999' },
  ]);
  assert.deepEqual(map, { A: { app: '111', platform: 'ANDROID' }, C: { app: '444', platform: 'IOS' } });
  assert.deepEqual(byName.map((x) => x.app), ['111', '444']);
  // Two apps named Timer: no guess. Linked to an app that isn't here: not guessed either.
  assert.deepEqual(unlinked.map((x) => x.name), ['timer', 'Notes']);
});

// A fake Google: token, apps list and one report per call (recorded), through a stubbed fetch.
function fakeGoogle({ report, tokenError } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, body: init.body ? String(init.body) : '' });
    const json = (status, j) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
    if (u.startsWith('https://oauth2.googleapis.com/token')) return tokenError ? json(400, { error: tokenError }) : json(200, { access_token: 'at', scope: ADMOB_SCOPE, refresh_token: 'rt' });
    if (u.includes('/apps?')) return json(200, { apps: [{ appId: 'A', platform: 'IOS', linkedAppInfo: { appStoreId: '111', displayName: 'Notes' } }, { appId: 'Z', platform: 'ANDROID', manualAppInfo: { displayName: 'Side' } }] });
    if (u.includes('networkReport:generate')) {
      const spec = JSON.parse(init.body).reportSpec;
      const d = spec.dateRange.startDate;
      return json(200, report ? report(d) : [header, row(`${d.year}${String(d.month).padStart(2, '0')}${String(d.day).padStart(2, '0')}`, 'A', 'US', 2000000), row(`${d.year}${String(d.month).padStart(2, '0')}${String(d.day).padStart(2, '0')}`, 'Z', 'US', 9000000), { footer: { matchingRowCount: '2' } }]);
    }
    return json(404, {});
  };
  return calls;
}

function memCache() {
  const m = new Map();
  return { m, get: async (k, key) => m.get(`${k}|${key}`) ?? null, put: async (k, key, t) => { m.set(`${k}|${key}`, t); } };
}

const base = { apps: [{ id: '111', bundleId: 'com.x.notes' }], toEUR: (a, cur) => (cur === 'USD' ? a / 2 : 0), client: { id: 'c', secret: 's' }, refreshToken: 'rt', publisherId: 'pub-1', log: () => {} };

test('facts: earnings in EUR per app and day, unlinked apps left out, closed months kept', async () => {
  const realFetch = globalThis.fetch;
  try {
    const calls = fakeGoogle();
    const cache = memCache();
    const today = new Date('2026-12-16T12:00:00Z');
    const f = await admobFacts({ ...base, from: '2026-10-20', cache, today });
    assert.equal(f.status.report, 'ok (3 fetched, 0 kept)');
    assert.deepEqual(f.apps, { A: '111' });
    assert.deepEqual(f.unlinked, [{ name: 'Side', platform: 'ANDROID', linked: false }]);
    assert.deepEqual(f.daily.cols, ['date', 'app', 'os', 'adRevenue', 'adImpressions', 'adClicks', 'adRequests', 'adMatched']);
    assert.deepEqual(f.daily.rows[0], ['2026-10-20', '111', 'ios', 1, 10, 1, 20, 18]); // $2 at 2 USD per EUR
    assert.equal(f.until, '2026-12-01');
    assert.deepEqual(f.byCountry.rows[0], ['2026-10-20', '111', 'ios', 'US', 1, 10]);
    // Every report asked in USD.
    assert.ok(calls.filter((c) => c.url.includes('networkReport')).every((c) => JSON.parse(c.body).reportSpec.localizationSettings.currencyCode === 'USD'));
    // October and November are closed: the next run asks only December again.
    fakeGoogle();
    const again = await admobFacts({ ...base, from: '2026-10-20', cache, today });
    assert.equal(again.status.report, 'ok (1 fetched, 2 kept)');
    // November ended under 5 days ago: still open.
    const early = memCache();
    fakeGoogle();
    await admobFacts({ ...base, from: '2026-11-01', cache: early, today: new Date('2026-12-03T12:00:00Z') });
    assert.equal(JSON.parse(early.m.get('admob|2026-11')).closed, false);
  } finally { globalThis.fetch = realFetch; }
});

test('facts: a refused refresh token throws invalid_grant; a failed report is reported, not thrown', async () => {
  const realFetch = globalThis.fetch;
  try {
    fakeGoogle({ tokenError: 'invalid_grant' });
    await assert.rejects(admobFacts({ ...base, from: '2026-12-01', cache: memCache(), today: new Date('2026-12-16T12:00:00Z') }), (e) => e.code === 'invalid_grant');
    fakeGoogle({ report: () => { throw new Error('boom'); } });
    const f = await admobFacts({ ...base, from: '2026-12-01', cache: memCache(), today: new Date('2026-12-16T12:00:00Z') });
    assert.match(f.status.report, /^error/);
    assert.match(admobFailure(f), /^AdMob: report failed/);
    assert.equal(admobFailure({ status: { apps: 'ok', report: 'ok' } }), null);
    await assert.rejects(admobFacts({ ...base, toEUR: () => 0, from: '2026-12-01', cache: memCache() }), /USD rate/);
  } finally { globalThis.fetch = realFetch; }
});

test('a sign-in without the AdMob box ticked is refused', async () => {
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ access_token: 'at', refresh_token: 'rt', scope: 'openid' }), { status: 200 });
    await assert.rejects(exchangeCode({ client: { id: 'c', secret: 's' }, code: 'x', redirect: 'r' }), (e) => e.code === 'scope');
  } finally { globalThis.fetch = realFetch; }
});

test('cached months of another AdMob account are fetched again', async () => {
  const realFetch = globalThis.fetch;
  try {
    const cache = memCache();
    const today = new Date('2026-12-16T12:00:00Z');
    fakeGoogle();
    await admobFacts({ ...base, from: '2026-11-01', cache, today });
    fakeGoogle();
    const other = await admobFacts({ ...base, publisherId: 'pub-2', from: '2026-11-01', cache, today });
    assert.equal(other.status.report, 'ok (2 fetched, 0 kept)');
    assert.equal(JSON.parse(cache.m.get('admob|2026-11')).pub, 'pub-2');
  } finally { globalThis.fetch = realFetch; }
});
