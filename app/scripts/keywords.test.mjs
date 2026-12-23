// Tests for src/keywords (ported from the stats dashboard's kwsearch.mjs, explore.mjs, tops.mjs and ranks.mjs).
// Apple is faked: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// The server code imports its neighbours without an extension (the bundler adds it): let Node try ".ts".
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[cm]?[jt]s$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const L = await import('../src/keywords/lookup.ts');
const { runRanks, ranksView, namesFromStore } = await import('../src/keywords/ranks.ts');

const app = (id, name, ratings = 100, extra = {}) => ({ trackId: Number(id), trackName: name, sellerName: 'Seller', userRatingCount: ratings, averageUserRating: 4.5, currentVersionReleaseDate: '2026-12-01T00:00:00Z', ...extra });
function fakeItunes(byTerm, calls = []) {
  return async (url) => {
    const u = new URL(url);
    calls.push(u.searchParams.get('term'));
    if (u.hostname === 'search.itunes.apple.com') return new Response('<plist><dict><key>term</key><string>bite &amp; tide</string></dict></plist>', { status: 200 });
    const results = byTerm[u.searchParams.get('term')] ?? [];
    return new Response(JSON.stringify({ results }), { status: 200 });
  };
}

test('brand of an app: the part its names share, else the last part; one-part names give no term', () => {
  assert.equal(L.brandOf(['Tide Times: Jotly', 'Horaires des marées : Jotly', 'Gezeiten: Jotly']), 'Jotly');
  assert.equal(L.brandOf(['Note Taker - Jotly']), 'Jotly');
  assert.equal(L.brandOf(['Jotly']), 'Jotly');
  assert.deepEqual(L.nameTerms('Tide Times: Jotly', 'Jotly'), ['tide times']);
  assert.deepEqual(L.nameTerms('Jotly', 'Jotly'), []);
  assert.equal(L.storefrontOf('fr-FR'), 'FR');
  assert.equal(L.storefrontOf('ja'), 'JP');
  assert.equal(L.storefrontOf('zh-Hans'), null);
});

test('competition: verdicts, difficulty, and "ours" worked out per request from a shared cache', async () => {
  const calls = [];
  L._setFetch(fakeItunes({ 'meal planner': [app(2, 'Recipe Box', 200_000), app(1, 'Meal Planner Pro'), app(3, 'Meal Planner: Cook')], brandy: [app(9, 'Brandy', 50)] }, calls));
  const a = await L.competition('meal planner', 'US', ['3'], { gap: 0 });
  assert.equal(a.verdict, 'Hard');
  assert.equal(a.startsWith, 2);
  assert.deepEqual(a.ours, [{ id: '3', pos: 3 }]);
  assert.ok(['Low', 'Medium', 'High'].includes(a.difficulty.level));
  const b = await L.competition('meal planner', 'US', ['1'], { gap: 0 });
  assert.deepEqual(b.ours, [{ id: '1', pos: 2 }], 'another account sees its own app, not the first one');
  assert.equal(calls.length, 1, 'second lookup came from the cache');
  assert.equal((await L.competition('brandy', 'US', [], { gap: 0 })).verdict, 'Brand');
  assert.equal((await L.competition('nothing here', 'US', [], { gap: 0 })).verdict, 'Free');
  assert.deepEqual((await L.hints('bite', 'US')).rows, ['bite & tide']);
  assert.deepEqual(await L.hints('bite', 'CN'), { rows: [], supported: false });
});

test('explorer verdict in English, popularity marked unavailable without Apple Ads', async () => {
  assert.equal(L.exploreVerdict({ total: 0 }).label, 'winnable');
  assert.equal(L.exploreVerdict({ total: 25, startsWith: 6 }).key, 'eviter');
  assert.match(L.exploreVerdict({ total: 25, startsWith: 1, firstRatings: 10 }).why, /^Only one name of the first 25 starts with this term and the first app has fewer than 5,000 ratings\.$/);
  assert.match(L.exploreVerdict({ total: 25, startsWith: 0, firstRatings: 12_000 }).why, /12,000 ratings/);
  L._setFetch(fakeItunes({ 'fish tide': [app(5, 'Fish Tide'), app(6, 'Other')] }));
  const r = await L.explore('fish tide', 'US', { ourIds: ['6'] });
  assert.equal(r.popularity.unavailable, true);
  assert.equal(r.competition.startsWith, 1);
  assert.deepEqual(r.competition.ours, [{ id: '6', pos: 2 }]);
});

test('term history: entries, exits and the leader, from daily snapshots and lookups', () => {
  let store = L.noteTop(null, 'fish', 'US', [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], '2026-12-01');
  store = L.noteTop(store, 'fish', 'US', [{ id: 'b', name: 'B' }, { id: 'c', name: 'C' }], '2026-12-02');
  const h = L.topHistory('fish', 'US', null, store);
  assert.equal(h.days, 2);
  assert.equal(h.entries, 1);
  assert.equal(h.exits, 1);
  assert.equal(h.leaderChanges, 1);
  assert.equal(h.apps.find((x) => x.id === 'c').entered, '2026-12-02');
  assert.equal(h.apps.find((x) => x.id === 'a').left, true);
});

// A fake App Store Connect account: one live app named "Fish Tide: Jotly" in en-US and fr-FR, one app not on sale.
const asc = {
  '/v1/apps?fields[apps]=name,bundleId,primaryLocale&limit=200': [
    { id: '100', attributes: { name: 'Fish Tide: Jotly', bundleId: 'com.example.jotly', primaryLocale: 'en-US' } },
    { id: '200', attributes: { name: 'Draft', bundleId: 'com.example.draft', primaryLocale: 'en-US' } },
  ],
  '/v1/apps/100/appInfos?fields[appInfos]=state,appStoreState,primaryCategory,secondaryCategory&include=primaryCategory,secondaryCategory&limit=10': [{ id: 'i1', attributes: { state: 'READY_FOR_DISTRIBUTION' }, relationships: { primaryCategory: { data: { id: 'WEATHER' } }, secondaryCategory: { data: { id: 'SPORTS' } } } }, { id: 'i0', attributes: { state: 'PREPARE_FOR_SUBMISSION' } }],
  '/v1/appInfos/i1/appInfoLocalizations?fields[appInfoLocalizations]=locale,name,subtitle&limit=200': [
    { attributes: { locale: 'en-US', name: 'Fish Tide: Jotly', subtitle: 'Tides' } },
    { attributes: { locale: 'fr-FR', name: 'Marées de pêche : Jotly', subtitle: '' } },
  ],
  '/v1/appInfos/i0/appInfoLocalizations?fields[appInfoLocalizations]=locale,name,subtitle&limit=200': [
    { attributes: { locale: 'en-US', name: 'Fish Tide: Old Brand', subtitle: '' } },
    { attributes: { locale: 'de-DE', name: 'Gezeiten: Old Brand', subtitle: '' } },
  ],
  '/v1/apps/100/appStoreVersions?filter[platform]=IOS&fields[appStoreVersions]=appStoreState,appVersionState&limit=10': [{ id: 'v1', attributes: { appVersionState: 'READY_FOR_DISTRIBUTION' } }],
  '/v1/appStoreVersions/v1/appStoreVersionLocalizations?fields[appStoreVersionLocalizations]=locale,keywords&limit=200': [{ attributes: { locale: 'en-US', keywords: 'fish,tide' } }],
  '/v1/apps/200/appInfos?fields[appInfos]=state,appStoreState,primaryCategory,secondaryCategory&include=primaryCategory,secondaryCategory&limit=10': [{ id: 'i2', attributes: { state: 'PREPARE_FOR_SUBMISSION' } }],
  '/v1/appInfos/i2/appInfoLocalizations?fields[appInfoLocalizations]=locale,name,subtitle&limit=200': [{ attributes: { locale: 'en-US', name: 'Draft', subtitle: '' } }],
  '/v1/apps/200/appStoreVersions?filter[platform]=IOS&fields[appStoreVersions]=appStoreState,appVersionState&limit=10': [],
};
const io = { all: async (p) => { if (!(p in asc)) throw new Error(`unexpected ${p}`); return asc[p]; } };

test('ranks: name terms of live apps per storefront, one check a day, resumes, listings kept', async () => {
  const { terms, liveApps, listings } = await namesFromStore(io);
  // The upcoming names carry another brand: still split on their own brand, never the live one.
  assert.deepEqual(terms.map((t) => `${t.country} ${t.term} ${t.source}`).sort(), ['DE gezeiten nextName', 'FR marées de pêche name', 'US fish tide name', 'US fish tide nextName']);
  assert.deepEqual([...liveApps], ['100']);
  assert.equal(listings['100'].find((x) => x.locale === 'en-US').keywords, 'fish,tide');

  const calls = [];
  L._setFetch(fakeItunes({ 'fish tide': [app(7, 'Other'), app(100, 'Fish Tide: Jotly')], 'marées de pêche': [], gezeiten: [] }, calls));
  let saved = null;
  const save = async (h) => { saved = JSON.parse(JSON.stringify(h)); };
  const r = await runRanks({ history: null, io, save, gap: 0 });
  assert.equal(r.checked, 3);
  assert.equal(r.done, true);
  const view = ranksView(saved);
  const us = view.rows.find((x) => x.country === 'US');
  assert.equal(us.ranks[0][1], 2);
  assert.equal(view.rows.find((x) => x.country === 'FR').ranks[0][1], 0, 'not in the first 200');
  assert.ok(view.listings['100']);
  const again = await runRanks({ history: saved, io, save, gap: 0 });
  assert.equal(again.skipped, true, 'already done today');
  assert.equal(calls.length, 3);
  // A pass cut short: the term already checked today is not checked again.
  const half = JSON.parse(JSON.stringify(saved)); half.done = false; delete half.series[Object.keys(half.series).find((k) => k.includes('|FR|'))];
  const resumed = await runRanks({ history: half, io, save, gap: 0 });
  assert.equal(resumed.checked, 1);
});

test('the shared iTunes queue: page lookups give up instead of waiting long, and a "slow down" pauses everyone in line', async () => {
  let n = 0, firstAt = 0, after = [];
  L._setFetch(async (url) => {
    n++;
    if (n === 1) { firstAt = Date.now(); return new Response('', { status: 429 }); }
    after.push(Date.now() - firstAt);
    return new Response(JSON.stringify({ results: [] }), { status: 200 });
  }, 600);
  // Three callers line up 200 ms apart; a page lookup that would wait more than 10 ms is refused.
  // (200 ms, checked at 100: timers drift by tens of ms on a busy machine.)
  const queued = Array.from({ length: 3 }, (_, i) => L.search(`t${i}`, 'US', { gap: 200 }));
  await assert.rejects(L.search('late', 'US', { gap: 200, maxWait: 10 }), (e) => e instanceof L.Busy);
  // The first answer is a 429: nobody else reaches Apple during the minute that follows.
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(n, 1, 'callers already in line waited for the pause');
  await Promise.all(queued);
  assert.ok(after.every((ms) => ms >= 600), 'nobody called Apple before the pause ended');
  const sorted = [...after].sort((a, b) => a - b);
  assert.ok(sorted.at(-1) - sorted[0] >= 300, `after the pause, calls are spaced again: ${sorted.join(',')}`);
});

test('a brand inside a word does not remove the term', () => {
  assert.deepEqual(L.nameTerms('Running Log: Run', 'Run'), ['running log']);
  assert.deepEqual(L.nameTerms('Tides: Tides Pro', 'Tides Pro'), ['tides']);
  assert.deepEqual(L.nameTerms('Go Tracker: Go', L.brandOf(['Go Tracker: Go'])), ['go tracker']);
});

test('ranks: a pass past its deadline stops with the day open, the next slice finishes it', async () => {
  L._setFetch(fakeItunes({ 'fish tide': [app(100, 'Fish Tide: Jotly')], 'marées de pêche': [], gezeiten: [] }));
  let saved = null;
  const save = async (h) => { saved = JSON.parse(JSON.stringify(h)); };
  const cut = await runRanks({ history: null, io, save, gap: 0, deadline: Date.now() - 1 });
  assert.equal(cut.stopped, true);
  assert.equal(cut.done, false);
  assert.equal(cut.checked, 0);
  const rest = await runRanks({ history: saved, io, save, gap: 0 });
  assert.equal(rest.checked, 3);
  assert.equal(rest.done, true);
  assert.equal(rest.stopped, false);
});

test('the shared iTunes queue: a background caller never takes a moment ahead of a page search', async () => {
  const order = [];
  L._setFetch(async (url) => { order.push(new URL(url).searchParams.get('term')); return new Response(JSON.stringify({ results: [] }), { status: 200 }); });
  const a = L.search('bg-a', 'US', { gap: 300, background: true });
  await new Promise((r) => setTimeout(r, 20));
  const b = L.search('bg-b', 'US', { gap: 300, background: true });
  await new Promise((r) => setTimeout(r, 20));
  const p = L.search('page', 'US', { gap: 300, maxWait: 1000 });
  await Promise.all([a, b, p]);
  assert.deepEqual(order, ['bg-a', 'page', 'bg-b']);
});

test('the shared iTunes queue: a background caller gives up at its deadline while page searches hold the pace', async () => {
  L._setFetch(async () => new Response(JSON.stringify({ results: [] }), { status: 200 }));
  await L.search('first', 'US', { gap: 5000, maxWait: 10 }); // the pace is now held for 5 s
  const t0 = Date.now();
  await assert.rejects(L.search('bg', 'US', { gap: 5000, background: true, until: Date.now() + 700 }), (e) => e instanceof L.Busy);
  assert.ok(Date.now() - t0 < 2000);
});

test('ranks: a term outside the first 200 at its last 7 checks is checked once a week', async () => {
  const { weeklyNow } = await import('../src/keywords/ranks.ts');
  const days = (n, from = '2026-12-01', v = 0) => Object.fromEntries(Array.from({ length: n }, (_, i) => [new Date(Date.parse(from) + i * 864e5).toISOString().slice(0, 10), v]));
  const seven = days(7); // Dec 1 to Dec 7, all 0
  assert.equal(weeklyNow(seven, '2026-12-08'), true, 'checked yesterday: skip');
  assert.equal(weeklyNow(seven, '2026-12-13'), true, 'six days after the last check: still skip');
  assert.equal(weeklyNow(seven, '2026-12-14'), false, 'a week after the last check: check');
  assert.equal(weeklyNow(days(6), '2026-12-08'), false, 'fewer than 7 checks: daily');
  assert.equal(weeklyNow({ ...seven, '2026-12-07': 150 }, '2026-12-08'), false, 'ranked at the last check: daily');
  assert.equal(weeklyNow({ ...days(7), '2026-12-08': 0 }, '2026-12-08'), true, "today's own entry is ignored");
});

test('ranks: each connection tracks its fair share of the daily iTunes budget, between 30 and 300 terms', async () => {
  const { fairShare } = await import('../src/keywords/ranks.ts');
  assert.equal(fairShare(1), 300);
  assert.equal(fairShare(56), 300);
  assert.equal(fairShare(57), 298);
  assert.equal(fairShare(100), 136);
  assert.equal(fairShare(500), 30);
  assert.equal(fairShare(0), 300);
  assert.equal(fairShare(10, 2000), 120);
});

test('an account runs 4 lookups at once: the page is told so at once, an assistant waits for a place', async () => {
  const run = L.accountSlots(4, 5);
  let running = 0, most = 0;
  const job = () => run('a', async () => { most = Math.max(most, ++running); await new Promise((r) => setTimeout(r, 20)); running--; return 1; }, 2000);
  const all = Array.from({ length: 20 }, job);
  await assert.rejects(run('a', async () => 1), L.Full);
  assert.equal(await run('b', async () => 1), 1);
  assert.equal((await Promise.all(all)).length, 20);
  assert.equal(most, 4);
  await assert.rejects(run('a', async () => { throw new Error('x'); }), /x/);
  assert.equal(await run('a', async () => 1), 1);
});
