// Tests for src/connectors/alerts.ts (ported with the stats.gazouzi.com alerts tests, English texts):
// node --experimental-strip-types --no-warnings --test scripts/alerts.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAlerts, buildWeekly, lastFullWeek, nextAlerts } from '../src/connectors/alerts.ts';

const COLS = ['date', 'app', 'impressions', 'pageViews', 'downloads', 'sessions', 'crashes', 'revenue', 'trials', 'conversions'];
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const row = (date, app, m = {}) => COLS.map((c) => (c === 'date' ? date : c === 'app' ? app : m[c] ?? 0));

// Two apps, 21 quiet days ending on 2026-11-10 (a Tuesday): app A gets 5 downloads a day, app B none.
function baseFacts() {
  const rows = [];
  for (let i = 20; i >= 0; i--) rows.push(row(addDays('2026-11-10', -i), 'A', { downloads: 5, impressions: 100, sessions: 50 }));
  return {
    generatedAt: '2026-11-11T08:00:00.000Z', latestSalesDate: '2026-11-10', latestAnalyticsDate: '2026-11-10', currency: 'EUR',
    apps: [
      { id: 'A', name: 'Alpha', storeName: 'Alpha: Store Name', ratings: { us: { rating: 4.8, count: 20, version: '1.0' }, fr: { rating: 4.5, count: 4, version: '1.0' } } },
      { id: 'B', name: 'Beta', storeName: 'Beta', ratings: {} },
    ],
    daily: { cols: COLS, rows },
    markers: [{ date: '2026-11-01', app: 'A', kind: 'launch', label: 'Launch (1.0)' }, { date: '2026-11-03', app: 'A', kind: 'version', label: 'Version 1.1' }],
  };
}
const baseRanks = () => ({
  generatedAt: '2026-11-11T08:00:00.000Z', depth: 200, lastDay: '2026-11-10',
  rows: [
    { appId: 'A', app: 'Alpha', country: 'US', term: 'alpha', source: 'name', tracked: true, ranks: [['2026-11-09', 40], ['2026-11-10', 40]] },
    { appId: 'A', app: 'Alpha', country: 'US', term: 'other', source: 'keyword', tracked: true, ranks: [['2026-11-09', 150], ['2026-11-10', 3]] },
  ],
});
const TODAY = '2026-11-11';
const baseline = () => computeAlerts({ facts: baseFacts(), ranks: baseRanks(), state: null, today: TODAY }).state;
const setDay = (facts, date, app, m) => { facts.daily.rows = facts.daily.rows.filter((r) => !(r[0] === date && r[1] === app)); facts.daily.rows.push(row(date, app, m)); };
// Runs twice on the same input: returns the first run's alerts and checks the second adds none.
function twice(facts, ranks, state = baseline(), today = TODAY) {
  const a = computeAlerts({ facts, ranks, state, today });
  const b = computeAlerts({ facts, ranks, state: a.state, today });
  assert.equal(b.alerts.length, 0, 'second identical run must be silent');
  return a.alerts;
}

test('first run is silent and records a baseline', () => {
  const facts = baseFacts();
  setDay(facts, '2026-11-10', 'A', { downloads: 80, trials: 2, conversions: 1, crashes: 9, sessions: 10 });
  facts.latestSalesDate = '2026-11-10';
  const { alerts, state } = computeAlerts({ facts, ranks: baseRanks(), state: null, today: '2026-11-20' });
  assert.deepEqual(alerts, []);
  assert.deepEqual(state.ratings['A|us'], { rating: 4.8, count: 20 });
  assert.ok(Object.keys(state.seen).length > 0);
  assert.equal(computeAlerts({ facts, ranks: baseRanks(), state, today: '2026-11-20' }).alerts.length, 0);
});

test('unreadable state is treated as a first run', () => {
  for (const bad of [null, undefined, 'x', 42, {}, { seen: null }])
    assert.deepEqual(computeAlerts({ facts: baseFacts(), ranks: baseRanks(), state: bad, today: TODAY }).alerts, []);
});

test('nothing changed: no alert', () => {
  assert.deepEqual(twice(baseFacts(), baseRanks()), []);
});

test('rating drop: exactly one alert, then none', () => {
  const facts = baseFacts();
  facts.apps[0].ratings.us = { rating: 4.6, count: 20, version: '1.0' };
  const alerts = twice(facts, baseRanks());
  assert.equal(alerts.length, 1);
  const a = alerts[0];
  assert.equal(a.kind, 'rating-drop');
  assert.equal(a.level, 'high');
  assert.equal(a.key, `rating-drop|A|us|${TODAY}`);
  assert.equal(a.app, 'A');
  assert.equal(a.day, TODAY);
  assert.match(a.title, /Alpha: rating down \(US\)/);
  assert.match(a.text, /4\.8 → 4\.6/);
  assert.match(a.id, /^[0-9a-f]{12}$/);
  assert.ok(!Number.isNaN(Date.parse(a.at)));
});

test('rating: a small move is ignored but a slow slide ends up reported; a rise is good', () => {
  const s0 = baseline();
  const f1 = baseFacts(); f1.apps[0].ratings.us.rating = 4.75;
  const r1 = computeAlerts({ facts: f1, ranks: baseRanks(), state: s0, today: TODAY });
  assert.equal(r1.alerts.length, 0);
  const f2 = baseFacts(); f2.apps[0].ratings.us.rating = 4.7;
  const r2 = computeAlerts({ facts: f2, ranks: baseRanks(), state: r1.state, today: '2026-11-12' });
  assert.deepEqual(r2.alerts.map((a) => a.kind), ['rating-drop']);
  const f3 = baseFacts(); f3.apps[0].ratings.us.rating = 4.9;
  const r3 = computeAlerts({ facts: f3, ranks: baseRanks(), state: r2.state, today: '2026-11-13' });
  assert.deepEqual(r3.alerts.map((a) => [a.kind, a.level]), [['rating-up', 'good']]);
});

test('new ratings: info, with the count, at most once a day', () => {
  const f1 = baseFacts(); f1.apps[0].ratings.us.count = 23;
  const r1 = computeAlerts({ facts: f1, ranks: baseRanks(), state: baseline(), today: TODAY });
  assert.deepEqual(r1.alerts.map((a) => [a.kind, a.level]), [['new-ratings', 'info']]);
  assert.match(r1.alerts[0].title, /3 new ratings \(US\)/);
  // Two more the same day: nothing. The next day they are reported.
  const f2 = baseFacts(); f2.apps[0].ratings.us.count = 25;
  const r2 = computeAlerts({ facts: f2, ranks: baseRanks(), state: r1.state, today: TODAY });
  assert.equal(r2.alerts.length, 0);
  const r3 = computeAlerts({ facts: f2, ranks: baseRanks(), state: r2.state, today: '2026-11-12' });
  assert.equal(r3.alerts.length, 1);
  assert.match(r3.alerts[0].title, /2 new ratings/);
  // An empty lookup (count 0) is not a change.
  const f4 = baseFacts(); f4.apps[0].ratings.us = { rating: 0, count: 0 };
  assert.equal(computeAlerts({ facts: f4, ranks: baseRanks(), state: r3.state, today: '2026-11-13' }).alerts.length, 0);
});

test('downloads spike: exactly one alert, then none', () => {
  const facts = baseFacts();
  setDay(facts, '2026-11-10', 'A', { downloads: 12 });
  const alerts = twice(facts, baseRanks());
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'downloads-spike');
  assert.equal(alerts[0].level, 'good');
  assert.equal(alerts[0].key, 'downloads-spike|A|2026-11-10');
  assert.equal(alerts[0].day, '2026-11-10');
  assert.match(alerts[0].text, /12 downloads on November 10/);
  // +100 % but under 10 downloads: nothing.
  const small = baseFacts(); setDay(small, '2026-11-10', 'A', { downloads: 9 });
  assert.deepEqual(twice(small, baseRanks()), []);
});

test('downloads drop needs an average of at least 10', () => {
  const low = baseFacts(); setDay(low, '2026-11-10', 'A', { downloads: 0 });
  assert.deepEqual(twice(low, baseRanks()), []);
  const facts = baseFacts();
  for (let i = 1; i <= 7; i++) setDay(facts, addDays('2026-11-10', -i), 'A', { downloads: 20 });
  setDay(facts, '2026-11-10', 'A', { downloads: 10 });
  const alerts = twice(facts, baseRanks());
  assert.deepEqual(alerts.map((a) => [a.kind, a.level]), [['downloads-drop', 'medium']]);
});

test('revenue day, trials, conversions, crashes', () => {
  const facts = baseFacts();
  setDay(facts, '2026-11-10', 'B', { revenue: 4.99, trials: 2, conversions: 1, crashes: 6, sessions: 100 });
  const alerts = twice(facts, baseRanks());
  assert.deepEqual(alerts.map((a) => [a.kind, a.level]).sort(), [['conversion', 'good'], ['crashes', 'high'], ['revenue-day', 'good'], ['trial-started', 'info']]);
  assert.equal(alerts[0].level, 'high', 'most serious first');
  assert.match(alerts.find((a) => a.kind === 'revenue-day').text, /€4\.99/);
  assert.match(alerts.find((a) => a.kind === 'trial-started').title, /Beta: 2 trials started/);
  // Revenue the day before too: not a "first day after 7 at zero". Crashes under 1 % of sessions: nothing.
  const f2 = baseFacts();
  setDay(f2, '2026-11-09', 'B', { revenue: 1 });
  setDay(f2, '2026-11-10', 'B', { revenue: 4.99, crashes: 6, sessions: 1000 });
  assert.deepEqual(twice(f2, baseRanks()), []);
});

test('rank move: exactly one alert, then none; only name terms', () => {
  const ranks = baseRanks();
  ranks.rows[0].ranks.unshift(['2026-11-08', 40]);
  ranks.rows[0].ranks.push(['2026-11-11', 25], ['2026-11-12', 25]);
  ranks.rows[1].ranks.push(['2026-11-11', 190]);
  const alerts = twice(baseFacts(), ranks);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'rank-move');
  assert.equal(alerts[0].level, 'good');
  assert.equal(alerts[0].key, 'rank-move|A|US|alpha|2026-11-12');
  assert.match(alerts[0].text, /"alpha" \(US\): #40 → #25/);
});

test('rank move: small moves, top 10, out of the list, untracked rows', () => {
  const kinds = (pts, extra = {}) => {
    const ranks = baseRanks(); Object.assign(ranks.rows[0], extra); ranks.rows[0].ranks = pts;
    return twice(baseFacts(), ranks).map((a) => `${a.level}:${a.title.replace(/^Alpha: /, '')}`);
  };
  const d = (...v) => v.map((x, i) => [`2026-11-${String(8 + i).padStart(2, '0')}`, x]);
  assert.deepEqual(kinds(d(40, 40, 45, 45)), []);
  assert.deepEqual(kinds(d(12, 12, 9, 9)), ['good:entered the top 10 (US)']);
  assert.deepEqual(kinds(d(8, 8, 11, 11)), ['medium:left the top 10 (US)']);
  assert.deepEqual(kinds(d(195, 195, 0, 0)), []); // 0 counts as 201: 6 places
  assert.deepEqual(kinds(d(28, 28, 52)), []); // one bad day is noise
  assert.deepEqual(kinds(d(28, 28, 52, 26)), []); // and so is a swing that comes back
  assert.deepEqual(kinds(d(30, 30, 30, 60, 60)), ['medium:rank down (US)']); // held two days: one alert
  assert.deepEqual(kinds(d(150, 150, 0, 0)), ['medium:rank down (US)']); // out of the list for two days
  assert.deepEqual(kinds([['2026-11-10', 40], ['2026-11-11', 80]], { tracked: false }), []);
  assert.deepEqual(kinds([['2026-11-11', 3]]), []);
});

test('new marker: exactly one alert, then none; versions are skipped', () => {
  const facts = baseFacts();
  facts.markers.push({ date: '2026-11-11', app: 'B', kind: 'price', label: 'Monthly price: €4.99 → €3.99' }, { date: '2026-11-11', app: 'B', kind: 'version', label: 'Version 2.0' });
  const alerts = twice(facts, baseRanks());
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, 'marker');
  assert.equal(alerts[0].level, 'info');
  assert.equal(alerts[0].day, '2026-11-11');
  assert.equal(alerts[0].title, 'Beta: price change');
});

test('stale data: once per day', () => {
  const s0 = baseline();
  assert.equal(computeAlerts({ facts: baseFacts(), ranks: baseRanks(), state: s0, today: '2026-11-13' }).alerts.length, 0); // 3 days: not yet
  const r1 = computeAlerts({ facts: baseFacts(), ranks: baseRanks(), state: s0, today: '2026-11-14' });
  assert.deepEqual(r1.alerts.map((a) => [a.kind, a.level, a.key]), [['stale-data', 'high', 'stale-data|2026-11-14']]);
  assert.equal(computeAlerts({ facts: baseFacts(), ranks: baseRanks(), state: r1.state, today: '2026-11-14' }).alerts.length, 0);
  assert.equal(computeAlerts({ facts: baseFacts(), ranks: baseRanks(), state: r1.state, today: '2026-11-15' }).alerts.length, 1);
});

test('robust to missing pieces', () => {
  const shapes = [
    {},
    { apps: [], daily: { cols: [], rows: [] } },
    { apps: [{ id: 'A', name: 'Alpha' }], daily: { cols: COLS, rows: [] }, latestSalesDate: '2026-11-10' },
    { apps: [{ id: 'A', name: 'Alpha', ratings: { us: null, fr: {} } }], latestSalesDate: null, latestAnalyticsDate: null },
  ];
  for (const facts of shapes)
    for (const ranks of [null, undefined, {}, { rows: [{ source: 'name' }, null] }]) {
      const first = computeAlerts({ facts, ranks, state: null, today: TODAY });
      assert.deepEqual(first.alerts, []);
      assert.doesNotThrow(() => computeAlerts({ facts, ranks, state: first.state, today: TODAY }));
      assert.doesNotThrow(() => buildWeekly({ facts, ranks, alertsLog: null, today: TODAY }));
    }
});

test('weekly summary: waits for the Sunday, is built once, never twice', () => {
  assert.deepEqual(lastFullWeek('2026-11-11'), { start: '2026-11-02', end: '2026-11-08' });
  assert.deepEqual(lastFullWeek('2026-11-09'), { start: '2026-11-02', end: '2026-11-08' }); // Monday
  assert.deepEqual(lastFullWeek('2026-11-08'), { start: '2026-10-26', end: '2026-11-01' }); // Sunday: the week is not over

  const facts = baseFacts();
  setDay(facts, '2026-11-05', 'B', { downloads: 3, revenue: 9.98, trials: 2, conversions: 1 });
  const ranks = baseRanks();
  ranks.rows[0].ranks = [['2026-11-02', 60], ['2026-11-05', 50], ['2026-11-08', 20], ['2026-11-10', 40]];
  const log = [{ day: '2026-11-04', level: 'good' }, { day: '2026-11-08', level: 'info' }, { day: '2026-11-09', level: 'high' }];

  // Monday morning, sales known up to Saturday only: wait.
  assert.equal(buildWeekly({ facts: { ...facts, latestSalesDate: '2026-11-07' }, ranks, alertsLog: log, today: '2026-11-09' }), null);
  // Sunday reached.
  const w = buildWeekly({ facts: { ...facts, latestSalesDate: '2026-11-08' }, ranks, alertsLog: log, today: '2026-11-09' });
  assert.equal(w.start, '2026-11-02');
  assert.equal(w.end, '2026-11-08');
  assert.deepEqual(w.totals.downloads, { cur: 38, prev: 35 });
  assert.deepEqual(w.totals.revenue, { cur: 9.98, prev: 0 });
  assert.deepEqual(w.totals.trials, { cur: 2, prev: 0 });
  assert.deepEqual(w.totals.conversions, { cur: 1, prev: 0 });
  assert.deepEqual(w.totals.impressions, { cur: 700, prev: 700 });
  assert.deepEqual(w.totals.sessions, { cur: 350, prev: 350 });
  assert.deepEqual(w.apps.map((a) => a.id), ['A', 'B']);
  assert.deepEqual(w.apps[1], { id: 'B', name: 'Beta', downloads: { cur: 3, prev: 0 }, revenue: { cur: 9.98, prev: 0 }, trials: { cur: 2, prev: 0 } });
  assert.deepEqual(w.ranks, [{ app: 'Alpha', country: 'US', term: 'alpha', from: 60, to: 20 }]);
  assert.deepEqual(w.markers.map((m) => m.kind), ['version']);
  assert.equal(w.alerts, 2);
  const lines = w.text.split('\n');
  assert.ok(lines.length >= 8 && lines.length <= 15, `${lines.length} lines`);
  assert.equal(lines[0], 'Week of November 2 to November 8, 2026');
  assert.match(w.text, /Downloads: 38 \(\+9%, 35 the week before\)/);
  // Already present: not rebuilt, whether the same day or later in the week.
  assert.equal(buildWeekly({ facts, ranks, alertsLog: log, today: '2026-11-09', existing: [w] }), null);
  assert.equal(buildWeekly({ facts, ranks, alertsLog: log, today: '2026-11-15', existing: [w] }), null);
  // The following Monday, before the new Sunday is covered: still nothing.
  assert.equal(buildWeekly({ facts, ranks, alertsLog: log, today: '2026-11-16', existing: [w] }), null);
});

test('nextAlerts: first sync is the baseline, a later change is logged once, weeks accumulate', () => {
  const now1 = new Date('2026-11-11T08:00:00Z');
  const one = nextAlerts({ facts: baseFacts(), prev: null, now: now1 });
  assert.deepEqual(one.fresh, []);
  assert.deepEqual(one.alerts, []);
  assert.equal(one.weekly.length, 1); // week of Nov 2-8 is complete in the sales data
  const facts = baseFacts();
  setDay(facts, '2026-11-10', 'A', { downloads: 30 });
  const two = nextAlerts({ facts, prev: { alerts: one.alerts, weekly: one.weekly, state: one.state }, now: now1 });
  assert.deepEqual(two.fresh.map((a) => a.kind), ['downloads-spike']);
  assert.equal(two.alerts.length, 1);
  assert.equal(two.weekly.length, 1); // not rebuilt
  const three = nextAlerts({ facts, prev: { alerts: two.alerts, weekly: two.weekly, state: two.state }, now: now1 });
  assert.deepEqual(three.fresh, []);
  assert.equal(three.alerts.length, 1);
});

test('emails: none on the first pass or when switched off; serious alerts first, info left out, links at the bottom', async () => {
  const { mailsFor, formatMessage, weeklyMessage } = await import('../src/connectors/alerts.ts');
  const a = (level, title) => ({ level, title, text: `${title} text` });
  const fresh = [a('info', 'New ratings'), a('good', 'Downloads up'), a('high', 'Rating dropped <b>')];
  const user = { email: 'e2e@example.com', alertEmails: true };
  const week = { start: '2026-11-30', end: '2026-12-06', text: 'Week of …\nDownloads: 10' };
  assert.equal(formatMessage([a('info', 'x')]), null);
  assert.match(formatMessage(fresh).text, /^2 App Store alerts\n\n- Rating dropped <b>\. .*\n- Downloads up/);
  assert.equal(weeklyMessage(week).subject, 'Your week, November 30 to December 6, 2026');
  assert.deepEqual(mailsFor({ user, label: 'Main', fresh, week, firstPass: true, base: 'https://x.test' }), []);
  assert.deepEqual(mailsFor({ user: { ...user, alertEmails: false }, label: 'Main', fresh, week, firstPass: false, base: 'https://x.test' }), []);
  assert.deepEqual(mailsFor({ user: { email: null, alertEmails: true }, label: 'Main', fresh, week, firstPass: false, base: 'https://x.test' }), []);
  const mails = mailsFor({ user, label: 'Main', fresh, week, firstPass: false, base: 'https://x.test/' });
  assert.deepEqual(mails.map((m) => [m.kind, m.to, m.subject]), [['alerts', user.email, '2 App Store alerts (Main)'], ['weekly', user.email, 'Your week, November 30 to December 6, 2026 (Main)']]);
  assert.match(mails[0].text, /Stop these emails: https:\/\/x\.test\/account$/);
  assert.ok(mails[0].html.includes('Rating dropped &lt;b&gt;') && !mails[0].html.includes('<b>'));
  assert.deepEqual(mailsFor({ user, label: 'Main', fresh: [a('info', 'x')], week: null, firstPass: false, base: 'https://x.test' }), []);
});

test('nextAlerts says which week is new, once', async () => {
  const { nextAlerts } = await import('../src/connectors/alerts.ts');
  const facts = { apps: [{ id: '1', name: 'A' }], currency: 'EUR', daily: { cols: ['date', 'app', 'downloads'], rows: [['2026-12-01', '1', 5]] }, latestSalesDate: '2026-12-08' };
  const now = new Date('2026-12-09T08:00:00Z');
  const first = nextAlerts({ facts, prev: null, now });
  assert.equal(first.week?.start, '2026-11-30');
  const again = nextAlerts({ facts, prev: { alerts: first.alerts, weekly: first.weekly, state: first.state }, now });
  assert.equal(again.week, null);
});
