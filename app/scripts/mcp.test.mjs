// Tests for src/mcp/protocol.ts and src/mcp/tools.ts (the MCP server for AI assistants).
// node --experimental-strip-types --no-warnings --test scripts/mcp.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMessage, toolResult, toolError, SUPPORTED } from '../src/mcp/protocol.ts';
import { TOOLS, runTool, hasTool, ToolError } from '../src/mcp/tools.ts';

const COLS = ['date', 'app', 'impressions', 'pageViews', 'impressionsTotal', 'pageViewsTotal', 'downloads', 'redownloads', 'updates', 'installs', 'deletions', 'sessions', 'sessionSeconds', 'activeDevices', 'crashes', 'revenue', 'purchases', 'trials', 'conversions', 'cancels', 'refunds'];
const row = (date, app, m = {}) => COLS.map((c) => (c === 'date' ? date : c === 'app' ? app : m[c] ?? 0));
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

function facts() {
  const rows = [];
  // 2026-11-23 is a Monday; 14 days to 2026-12-06.
  for (let i = 0; i < 14; i++) {
    const d = addDays('2026-11-23', i);
    rows.push(row(d, '111', { downloads: 10, revenue: 1.5, impressions: 100 }));
    rows.push(row(d, '222', { downloads: 2, impressions: 20 }));
  }
  return {
    generatedAt: '2026-12-07T08:00:00.000Z', windowStart: '2026-06-07', latestSalesDate: '2026-12-06', latestAnalyticsDate: '2026-12-05', currency: 'EUR',
    apps: [
      { id: 111, name: 'Notes', storeName: 'Notes: Quick Ideas', bundleId: 'com.example.notes', model: 'Subscription', subscribers: 40, activeTrials: 3, ratingWorld: { rating: 4.7, count: 120 } },
      { id: 222, name: 'Timer', storeName: 'Timer Pro', bundleId: 'com.example.timer', model: 'Free', ratingWorld: { rating: null, count: 0 } },
    ],
    daily: { cols: COLS, rows },
    byCountry: { cols: ['date', 'app', 'country', 'downloads', 'revenue'], rows: [['2026-12-01', '111', 'US', 30, 2], ['2026-12-01', '111', 'FR', 10, 1], ['2026-12-01', '222', 'US', 5, 0], ['2026-10-01', '111', 'DE', 99, 0]] },
    byReferrer: { cols: ['date', 'app', 'source', 'referrer', 'downloads'], rows: [['2026-12-01', '111', 'Web referrer', 'example.com', 4]] },
  };
}

function store({ conns, f = facts(), alerts = [], weekly = [], live = null } = {}) {
  const list = conns ?? [{ id: 'c1', label: 'My apps', provider: 'app_store_connect', status: 'ok', lastSyncAt: '2026-12-07T08:00:00.000Z', hasPlay: false }];
  return {
    connections: async () => list,
    facts: async (id) => (id === 'c1' ? f : null),
    alerts: async () => ({ alerts, weekly }),
    live: async () => live,
  };
}

const tools = (s = store()) => ({
  list: () => TOOLS,
  has: hasTool,
  call: async (name, args) => {
    try { return toolResult(await runTool(name, args, s)); } catch (e) { if (e instanceof ToolError) return toolError(e.message); throw e; }
  },
});
const rpc = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });

// ---- protocol ----

test('initialize (2025 era): echoes a version it speaks, else its default; tools capability, no session', async () => {
  const a = await handleMessage(rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } }), {}, tools());
  assert.equal(a.status, 200);
  assert.equal(a.body.result.protocolVersion, '2025-06-18');
  assert.deepEqual(a.body.result.capabilities, { tools: { listChanged: false } });
  assert.equal(a.body.result.serverInfo.name, 'upsideboard');
  const b = await handleMessage(rpc('initialize', { protocolVersion: '1999-01-01' }), {}, tools());
  assert.equal(b.body.result.protocolVersion, '2025-11-25');
});

test('notifications and client responses: 202 with no body', async () => {
  assert.deepEqual(await handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, {}, tools()), { status: 202 });
  assert.deepEqual(await handleMessage({ jsonrpc: '2.0', id: 4, result: {} }, {}, tools()), { status: 202 });
});

test('2026-07-28: server/discover, resultType, header checks', async () => {
  const h = { 'mcp-protocol-version': '2026-07-28' };
  const meta = { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } };
  const d = await handleMessage(rpc('server/discover', meta), h, tools());
  assert.deepEqual(d.body.result.supportedVersions, SUPPORTED);
  assert.equal(d.body.result.resultType, 'complete');
  const l = await handleMessage(rpc('tools/list', meta), h, tools());
  assert.equal(l.body.result.resultType, 'complete');
  assert.equal(l.body.result.tools.length, TOOLS.length);
  const mismatch = await handleMessage(rpc('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2025-11-25' } }), h, tools());
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.body.error.code, -32020);
  const old = await handleMessage(rpc('tools/list'), { 'mcp-protocol-version': '2020-01-01' }, tools());
  assert.equal(old.body.error.code, -32022);
  const unknown = await handleMessage(rpc('nope', meta), h, tools());
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.error.code, -32601);
});

test('older clients: errors are JSON-RPC errors with HTTP 200; batches and junk are refused', async () => {
  const m = await handleMessage(rpc('resources/list'), {}, tools());
  assert.equal(m.status, 200);
  assert.equal(m.body.error.code, -32601);
  const t = await handleMessage(rpc('tools/call', { name: 'drop_tables' }), {}, tools());
  assert.equal(t.body.error.code, -32602);
  assert.equal((await handleMessage([rpc('ping')], {}, tools())).status, 400);
  assert.equal((await handleMessage({}, {}, tools())).body.error.code, -32600);
  assert.deepEqual((await handleMessage(rpc('ping'), {}, tools())).body.result, {});
});

test('every tool: object input schema, read-only annotation, valid name', () => {
  for (const t of TOOLS) {
    assert.match(t.name, /^[A-Za-z0-9_.-]{1,128}$/);
    assert.equal(t.inputSchema.type, 'object');
    assert.equal(t.annotations.readOnlyHint, true);
    assert.ok(t.description.length > 40);
  }
});

// ---- tools ----

const call = async (name, args, s) => (await handleMessage(rpc('tools/call', { name, arguments: args }), {}, tools(s))).body.result;

test('list_apps: connection, freshness and apps, no secrets', async () => {
  const r = await call('list_apps', {});
  const c = r.structuredContent.connections[0];
  assert.equal(c.connection_id, 'c1');
  assert.equal(c.latest_sales_date, '2026-12-06');
  assert.deepEqual(c.apps.map((a) => a.id), ['111', '222']);
  assert.equal(c.apps[0].subscribers, 40);
  assert.equal(c.apps[0].rating, 4.7);
  assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
  const none = await call('list_apps', {}, store({ conns: [] }));
  assert.match(none.structuredContent.note, /No store connection/);
});

test('get_metrics: weeks start on Monday; defaults end on the latest sales day', async () => {
  const r = (await call('get_metrics', { metrics: ['downloads', 'revenue'] })).structuredContent;
  assert.equal(r.to, '2026-12-06');
  assert.equal(r.from, '2026-11-09');
  assert.deepEqual(r.rows, [
    { period: '2026-11-23', downloads: 84, revenue: 10.5 },
    { period: '2026-11-30', downloads: 84, revenue: 10.5 },
  ]);
});

test('get_metrics: one app by name, by day, total, by_app', async () => {
  const one = (await call('get_metrics', { app: 'timer', interval: 'total', metrics: ['downloads'] })).structuredContent;
  assert.deepEqual(one.rows, [{ period: 'total', downloads: 28 }]);
  assert.deepEqual(one.apps, ['222']);
  const days = (await call('get_metrics', { from: '2026-12-01', to: '2026-12-02', interval: 'day', metrics: ['downloads'] })).structuredContent;
  assert.deepEqual(days.rows.map((x) => x.downloads), [12, 12]);
  const per = (await call('get_metrics', { interval: 'month', by_app: true, metrics: ['impressions'] })).structuredContent;
  assert.deepEqual(per.rows.map((x) => [x.period, x.app_name, x.impressions]), [['2026-11', 'Notes', 800], ['2026-11', 'Timer', 160], ['2026-12', 'Notes', 600], ['2026-12', 'Timer', 120]]);
});

test('get_metrics: wrong arguments come back as tool errors the assistant can fix', async () => {
  for (const [args, re] of [
    [{ metrics: ['money'] }, /Unknown metric money/],
    [{ app: 'nothing' }, /Unknown app "nothing"/],
    [{ from: '2026-13-40' }, /date like/],
    [{ from: '2026-12-05', to: '2026-12-01' }, /after/],
    [{ interval: 'year' }, /interval/],
    [{ connection_id: 'zzz' }, /Unknown connection_id/],
  ]) {
    const r = await call('get_metrics', args);
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.match(r.content[0].text, re);
  }
  const notYet = await call('get_metrics', {}, store({ f: null }));
  assert.match(notYet.content[0].text, /first sync/);
});

test('get_breakdown: largest first with shares; period and app filters; referrers under their source', async () => {
  const r = (await call('get_breakdown', { dimension: 'country' })).structuredContent;
  assert.equal(r.metric, 'downloads');
  assert.deepEqual(r.rows, [{ value: 'US', downloads: 35, share_pct: 77.78 }, { value: 'FR', downloads: 10, share_pct: 22.22 }]);
  const rev = (await call('get_breakdown', { dimension: 'country', metric: 'revenue', app: '111', limit: 1 })).structuredContent;
  assert.deepEqual(rev.rows, [{ value: 'US', revenue: 2, share_pct: 66.67 }]);
  assert.equal(rev.more, 1);
  assert.equal(rev.currency, 'EUR');
  const ref = (await call('get_breakdown', { dimension: 'referrer' })).structuredContent;
  assert.equal(ref.rows[0].value, 'Web referrer / example.com');
  const bad = await call('get_breakdown', { dimension: 'country', metric: 'crashes' });
  assert.match(bad.content[0].text, /has no crashes/);
  const nodim = await call('get_breakdown', { dimension: 'planet' });
  assert.equal(nodim.isError, true);
});

test('get_alerts: newest first, level filter, weekly summaries', async () => {
  const alerts = [
    { at: '2026-12-01T00:00:00Z', day: '2026-11-30', level: 'info', kind: 'rank', app: 'Notes', title: 'a', text: 'x', key: 'k1' },
    { at: '2026-12-03T00:00:00Z', day: '2026-12-02', level: 'high', kind: 'dlDrop', app: 'Notes', title: 'b', text: 'y', key: 'k2' },
  ];
  const weekly = [{ start: '2026-11-30', end: '2026-12-06', totals: { downloads: 84 }, text: 'Week', apps: [] }];
  const r = (await call('get_alerts', {}, store({ alerts, weekly }))).structuredContent;
  assert.deepEqual(r.alerts.map((a) => a.title), ['b', 'a']);
  assert.equal(r.alerts[0].key, undefined);
  assert.equal(r.weekly[0].text, 'Week');
  const high = (await call('get_alerts', { level: 'high', weeks: 0 }, store({ alerts, weekly }))).structuredContent;
  assert.deepEqual(high.alerts.map((a) => a.title), ['b']);
  assert.deepEqual(high.weekly, []);
  const empty = (await call('get_alerts', {})).structuredContent;
  assert.match(empty.note, /second sync/);
});

test('get_live_events: off until the webhook exists; counts and proceeds by kind', async () => {
  const off = (await call('get_live_events', {})).structuredContent;
  assert.equal(off.enabled, false);
  const events = [
    { at: '2026-12-07T10:00:00.000Z', kind: 'trial', product: 'pro_yearly', store: 'APP_STORE', country: 'FR', eur: 0, id: 'e1', app: null },
    { at: '2026-12-07T09:00:00.000Z', kind: 'conversion', product: 'pro_yearly', store: 'APP_STORE', country: 'US', eur: 25.5, id: 'e2', app: null },
    { at: '2026-12-06T09:00:00.000Z', kind: 'conversion', product: 'pro_yearly', store: 'APP_STORE', country: 'US', eur: 25.5, id: 'e3', app: null },
  ];
  const r = (await call('get_live_events', { limit: 1 }, store({ live: { events } }))).structuredContent;
  assert.equal(r.total_events, 3);
  assert.equal(r.estimated_proceeds_eur, 51);
  assert.deepEqual(r.by_kind.conversion, { count: 2, eur: 51 });
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].id, undefined);
  const bad = await call('get_live_events', { days: 90 });
  assert.match(bad.content[0].text, /days must be/);
});

test('arguments that are not an object are refused', async () => {
  const r = await call('list_apps', ['x']);
  assert.equal(r.isError, true);
});

test('get_breakdown by product defaults to revenue', async () => {
  const f = { ...facts(), byProduct: { cols: ['date', 'app', 'product', 'purchases', 'revenue'], rows: [['2026-12-01', '111', 'pro', 1, 9.99]] } };
  const r = (await call('get_breakdown', { dimension: 'product' }, store({ f }))).structuredContent;
  assert.equal(r.metric, 'revenue');
  assert.deepEqual(r.rows, [{ value: 'pro', revenue: 9.99, share_pct: 100 }]);
});

// ---- growth tools: opportunities, keyword rankings, terms to aim for, the Explorer ----

const { EXPLORE_COUNTRIES: LOOKUP_COUNTRIES } = await import('../src/keywords/lookup.ts');
const { EXPLORE_COUNTRIES } = await import('../src/mcp/tools.ts');
const O = globalThis.Opportunities; // set by src/shared/opportunities.js, the file the dashboard loads too

// A subscription app with plenty of downloads and few trials, live (it has an icon), over 60 days to 2026-12-06.
// Sales figures stop on 2026-12-04 (two days behind the downloads).
function growthFacts() {
  const rows = [];
  for (let i = 0; i < 60; i++) {
    const d = addDays('2026-10-08', i);
    const sales = d <= '2026-12-04';
    rows.push(row(d, '111', { impressions: 400, pageViews: 40, downloads: 12, trials: sales ? (i % 4 === 0 ? 1 : 0) : 5, revenue: sales ? 3 : 50, sessions: 30, installs: 12, deletions: 1 }));
  }
  return {
    generatedAt: '2026-12-07T08:00:00.000Z', latestSalesDate: '2026-12-04', latestDownloadsDate: '2026-12-06', latestAnalyticsDate: '2026-12-06', currency: 'EUR',
    apps: [{ id: '111', name: 'Notes', storeName: 'Notes: Quick Ideas', model: 'Subscription', icon: 'https://example.com/icon.png', ratings: { us: { rating: 4.8, count: 300 } } }],
    daily: { cols: COLS, rows },
    byCountry: { cols: ['date', 'app', 'country', 'downloads', 'trials', 'revenue', 'conversions', 'impressions', 'pageViews'], rows: [] },
    store: {},
  };
}
const day0 = (i) => addDays('2026-11-10', i);
// Tracked positions as ranksView gives them: one term near the top 10, one that fell from #6 to #30 in a week, one not ranked.
const RANKS = {
  depth: 200, lastDay: day0(20), markets: {}, listings: { 111: [{ cc: 'US', primary: true, name: 'Notes', subtitle: 'Quick ideas' }] },
  rows: [
    { appId: '111', app: 'Notes', country: 'US', term: 'idea journal', source: 'keyword', tracked: true, unknown: null, offTopic: false, ranks: Array.from({ length: 21 }, (_, i) => [day0(i), 14]) },
    { appId: '111', app: 'Notes', country: 'US', term: 'memo pad', source: 'keyword', tracked: true, unknown: null, offTopic: false, ranks: Array.from({ length: 21 }, (_, i) => [day0(i), i < 14 ? 6 : 30]) },
    { appId: '111', app: 'Notes', country: 'GB', term: 'notes', source: 'name', tracked: true, unknown: null, offTopic: false, ranks: Array.from({ length: 21 }, (_, i) => [day0(i), 0]) },
    { appId: '111', app: 'Notes', country: 'US', term: 'untracked', source: 'keyword', tracked: false, unknown: null, offTopic: false, ranks: [[day0(20), 3]] },
  ],
};
const TARGETS = {
  rules: 3, week: { start: '2026-11-29', end: '2026-12-05' }, markets: {},
  rows: [
    { appId: '111', app: 'Notes', country: 'US', term: 'thought diary', genre: 'Productivity', rankInGenre: 40, popularity: 42, startsWith: 0, top1Name: 'Example Diary', top1Ratings: 800, ourRank: null, verdict: 'Target', unknown: null, offTopic: false, topNames: ['Example Diary'], apple: 0 },
    { appId: '111', app: 'Notes', country: 'US', term: 'quick ideas', genre: 'Productivity', rankInGenre: 12, popularity: 60, startsWith: 1, top1Name: 'Example Pad', top1Ratings: 900, ourRank: 4, verdict: 'Possible', unknown: null, offTopic: false, topNames: ['Example Pad'], apple: 0 },
    { appId: '111', app: 'Notes', country: 'GB', term: 'big brand', genre: 'Productivity', rankInGenre: 2, popularity: 70, startsWith: 6, top1Name: 'Big Brand', top1Ratings: 500000, ourRank: null, verdict: 'Hard', unknown: null, offTopic: false, topNames: ['Big Brand'], apple: 0 },
  ],
};
function growthStore({ f = growthFacts(), ranks = RANKS, targets = TARGETS, explore } = {}) {
  return { ...store({ f }), ranks: async () => ranks, targets: async () => targets, explore: explore ?? (async () => { throw new Error('no network in tests'); }) };
}

test('growth tools: listed, read-only; the Explorer is the only one that reaches outside; same storefronts as lookup.ts', () => {
  const names = TOOLS.map((t) => t.name);
  for (const n of ['get_opportunities', 'get_keyword_opportunities', 'get_keyword_rankings', 'get_keyword_targets', 'explore_keyword']) assert.ok(names.includes(n) && hasTool(n), n);
  for (const t of TOOLS) assert.equal(t.annotations.openWorldHint, t.name === 'explore_keyword');
  assert.deepEqual(EXPLORE_COUNTRIES, LOOKUP_COUNTRIES);
  assert.ok(!EXPLORE_COUNTRIES.includes('CN'));
  assert.equal(typeof O.compute, 'function');
});

test('get_opportunities: the page\'s items, wording and prompt, over the page\'s default period (last 30 days)', async () => {
  const r = await runTool('get_opportunities', {}, growthStore());
  // Last day = the later of the sales and downloads days; 30 days back; the previous period just before.
  assert.deepEqual(r.period, { label: 'Last 30 days', from: '2026-11-07', to: '2026-12-06', previous_from: '2026-10-08', previous_to: '2026-11-06', sales_until: '2026-12-04', views_until: '2026-12-06' });
  const [app] = r.apps;
  assert.equal(app.app, 'Notes');
  const trials = app.opportunities.find((o) => o.kind === 'funnel-trial');
  // Trials are divided by the downloads of the days that have sales figures (28 days × 12 = 336), not all 360.
  assert.equal(trials.title, 'Few trials started');
  assert.match(trials.evidence, /^336 downloads, 7 trials: 2.1%, benchmark 8% to 15%$/);
  assert.deepEqual(trials.estimated_gain, { value: 20, unit: 'trials', when: 'if 8% of downloads start a trial', how: '336 downloads × 8% = 27 trials, minus the current 7.' });
  assert.match(trials.prompt, /^App: Notes \(App Store ID 111\)\.\nPeriod analyzed: last 30 days\.\n\nOpportunity: Few trials started\nFinding: 336 downloads, 7 trials/);
  assert.match(trials.prompt, /Ask before changing any price/);
  assert.equal(trials.dashboard_view, 'Monetization');
  // Tracked positions take part: the term just outside the top 10, the place lost in 7 days, and the open target.
  assert.ok(app.opportunities.some((o) => o.title === '2 terms just outside the top 10' && o.evidence === '"idea journal" #14 (United States); "memo pad" #30 (United States)'));
  assert.ok(app.opportunities.some((o) => o.title === 'One ranking down over 7 days' && o.evidence.startsWith('"memo pad" (United States): #6 → #30')));
  assert.ok(app.opportunities.some((o) => o.title === 'Keyword to take: thought diary'));
  // The same items as the shared rules give on the same input, and the summary line of the page.
  assert.equal(app.prompt_all, undefined); // the page's "Copy all for this app": only when one app is asked
  const one = (await runTool('get_opportunities', { app: 'Notes' }, growthStore())).apps[0];
  assert.deepEqual(one.opportunities, app.opportunities);
  assert.equal(one.prompt_all, O.prompt(one.opportunities.map((o) => ({ ...o, appId: '111', app: 'Notes', gain: o.estimated_gain })), { period: 'last 30 days' }));
  assert.match(r.summary, /^\d+ open opportunities across 1 app, \d+ of them high impact, last 30 days\.$/);
});

test('get_opportunities: page view → download rate over the days that have page views; none published, not assessed', async () => {
  // Downloads run to 2026-12-06, installs too, but the impressions and page views report stops on 2026-12-04.
  const f = growthFacts();
  const at = (m) => COLS.indexOf(m);
  for (const r of f.daily.rows) {
    r[at('downloads')] = r[0] > '2026-12-04' ? 100 : 4;
    if (r[0] > '2026-12-04') r[at('impressions')] = r[at('pageViews')] = 0;
  }
  const r = await runTool('get_opportunities', {}, growthStore({ f }));
  assert.equal(r.period.views_until, '2026-12-04');
  const page = r.apps[0].opportunities.find((o) => o.kind === 'funnel-page');
  // 28 days: 1,120 views and 112 downloads, not the 312 of all 30 days.
  assert.match(page.evidence, /^1,120 product page views, 112 downloads: 10%/);
  assert.match(page.estimated_gain.how, /minus the current 112\.$/);
  const day = await runTool('get_opportunities', { period: '1d' }, growthStore({ f }));
  assert.match(day.summary, /Apple has not published impressions for this period yet/);
  assert.ok(!day.apps.some((x) => x.opportunities.some((o) => o.kind === 'funnel-page' || o.kind === 'funnel-tap')));
});

test('get_opportunities: presets and custom periods as on the page; missing files are said; wrong period refused', async () => {
  const lw = await runTool('get_opportunities', { period: 'lw' }, growthStore());
  assert.deepEqual([lw.period.from, lw.period.to, lw.period.label], ['2026-11-23', '2026-11-29', 'Last week']);
  const c = await runTool('get_opportunities', { from: '2026-11-01', to: '2026-11-20' }, growthStore());
  assert.deepEqual([c.period.from, c.period.to, c.period.label, c.period.previous_from], ['2026-11-01', '2026-11-20', 'Nov 1 – Nov 20', '2026-10-12']);
  assert.match(c.apps[0].opportunities[0].prompt, /Period analyzed: nov 1 – nov 20\./);
  const none = await runTool('get_opportunities', {}, growthStore({ ranks: null, targets: { pending: true, rows: [] } }));
  assert.match(none.summary, /Keyword targets are still being computed\. Rankings not collected yet\.$/);
  assert.ok(!none.apps[0].opportunities.some((o) => o.kind.startsWith('rank') || o.kind === 'kw-target'));
  await assert.rejects(runTool('get_opportunities', { period: '14d' }, growthStore()), ToolError);
  await assert.rejects(runTool('get_opportunities', { app: 'Nope' }, growthStore()), /Unknown app/);
});

test('get_keyword_opportunities: open terms with where to put them and a prompt; terms set aside with the reason', async () => {
  const r = await runTool('get_keyword_opportunities', {}, growthStore());
  const [app] = r.apps;
  const t = app.terms.find((x) => x.term === 'thought diary');
  assert.equal(t.where, 'Start of name');
  assert.equal(t.action, 'Put "thought diary" at the start of the name (United States): "Thought diary: Notes".');
  assert.match(t.prompt, /^App: Notes \(App Store ID 111\)\.\nPeriod analyzed: last 30 days\.\n\nOpportunity: Keyword to work on: thought diary \(United States\)/);
  assert.deepEqual(app.set_aside.find((d) => d.term === 'big brand'), { term: 'big brand', country: 'GB', reason: 'too contested' });
  assert.deepEqual(app.set_aside.find((d) => d.term === 'quick ideas'), { term: 'quick ideas', country: 'US', reason: 'already in the name or subtitle' });
  assert.match(r.summary, /term(s)? to work on, from the largest expected gain to the smallest/);
  assert.equal(app.prompt_all, undefined);
  assert.match((await runTool('get_keyword_opportunities', { app: '111' }, growthStore())).apps[0].prompt_all ?? '', /^App: Notes/);
  const empty = await runTool('get_keyword_opportunities', {}, growthStore({ ranks: null, targets: null }));
  assert.deepEqual(empty.apps, []);
  assert.match(empty.note, /Rankings not collected yet/);
});

test('get_keyword_rankings: tracked terms only, rank a week ago, change, filters and summary', async () => {
  const r = await runTool('get_keyword_rankings', {}, growthStore());
  assert.equal(r.rows.length, 3); // the untracked term is left out
  assert.deepEqual(r.summary, { tracked_terms: 3, apps: 1, countries: 2, top10: 0, from_11_to_50: 2, beyond_50: 0, not_ranked: 1, up_7_days: 0, down_7_days: 1 });
  const memo = r.rows.find((x) => x.term === 'memo pad');
  assert.deepEqual([memo.rank, memo.week_ago, memo.change_7_days, memo.best, memo.rank_text, memo.source], [30, 6, -24, 6, '#30', 'Target keyword']);
  assert.equal(r.rows.at(-1).rank_text, 'not in top 200'); // unranked terms last
  assert.deepEqual((await runTool('get_keyword_rankings', { filter: 'moving' }, growthStore())).rows.map((x) => x.term), ['memo pad']);
  assert.deepEqual((await runTool('get_keyword_rankings', { country: 'gb' }, growthStore())).rows.map((x) => x.term), ['notes']);
  const h = await runTool('get_keyword_rankings', { term: 'idea', history: true }, growthStore());
  assert.equal(h.rows[0].history.length, 21);
  assert.equal(r.rows[0].history, undefined);
  await assert.rejects(runTool('get_keyword_rankings', { country: 'USA' }, growthStore()), ToolError);
  assert.match((await runTool('get_keyword_rankings', {}, growthStore({ ranks: null }))).note, /not collected yet/);
});

test('get_keyword_targets: Target and Possible by default, most popular first; pending and no Apple Ads key are said', async () => {
  const r = await runTool('get_keyword_targets', {}, growthStore());
  assert.deepEqual(r.rows.map((x) => x.term), ['quick ideas', 'thought diary']);
  assert.deepEqual(r.counts, { terms: 3, by_verdict: { Target: 1, Possible: 1, Hard: 1 }, open_targets: 1 });
  assert.equal(r.rows[1].your_rank_text, 'not in top 200');
  assert.equal(r.source, "Most frequent App Store searches (Apple Ads), week of November 29 to December 5, in each app's niche.");
  assert.deepEqual((await runTool('get_keyword_targets', { verdict: 'Hard' }, growthStore())).rows.map((x) => x.term), ['big brand']);
  assert.deepEqual((await runTool('get_keyword_targets', { verdict: 'all', country: 'GB' }, growthStore())).rows.map((x) => x.term), ['big brand']);
  assert.equal((await runTool('get_keyword_targets', {}, growthStore({ targets: { pending: true, rows: [] } }))).pending, true);
  assert.match((await runTool('get_keyword_targets', {}, growthStore({ targets: null }))).note, /need Apple Ads/);
  await assert.rejects(runTool('get_keyword_targets', { verdict: 'Easy' }, growthStore()), ToolError);
});

test('explore_keyword: one row per country, own apps marked, failed countries say why, bad input refused', async () => {
  const asked = [];
  const answer = (term, cc) => ({
    term, country: cc, popularity: { value: 35, source: 'popularity', unavailable: false }, related: [{ term: `${term} app`, popularity: 20 }],
    hints: { rows: [`${term} free`], supported: true },
    competition: {
      total: 3, startsWith: 1, firstRatings: 1200, first: { name: 'Example One', ratings: 1200 }, difficulty: { score: 33, level: 'medium' },
      verdict: { key: 'gagnable', label: 'winnable', why: 'Only one name of the first 25 starts with this term and the first app has fewer than 5,000 ratings.' },
      ours: [{ id: 111, pos: 3 }, { id: 999, pos: 2 }],
      top: [{ pos: 1, id: 5, name: 'Example One', seller: 'Example Co', ratings: 1200, starts: true }, { pos: 3, id: 111, name: 'Notes', seller: 'Me', ratings: 300, starts: false, ours: true }],
    },
  });
  const s = growthStore({ explore: async (term, cc) => { asked.push(cc); if (cc === 'JP') throw Object.assign(new Error('rate'), { statusCode: 429 }); return answer(term, cc); } });
  const r = await runTool('explore_keyword', { term: '  Idea   Board ', countries: ['US', 'fr', 'JP'] }, s);
  assert.equal(r.term, 'idea board');
  assert.deepEqual(asked.sort(), ['FR', 'JP', 'US']);
  const us = r.countries[0];
  assert.deepEqual([us.country, us.popularity, us.verdict, us.names_starting_with_term_top25, us.difficulty], ['US', 35, 'winnable', 1, 33]);
  assert.deepEqual(us.your_apps, [{ app_id: '111', rank: 3 }]); // an id outside the account is not "yours"
  assert.equal(us.top10[1].yours, true);
  assert.deepEqual(us.suggestions, ['idea board free']);
  assert.deepEqual(r.countries[2], { country: 'JP', country_name: 'Japan', error: 'Not looked up: this account already has too many searches running. Ask again for this country, one term at a time.' });
  assert.deepEqual((await runTool('explore_keyword', { term: 'idea board' }, s)).countries.map((x) => x.country), ['US']);
  await assert.rejects(runTool('explore_keyword', { term: 'x' }, s), ToolError);
  await assert.rejects(runTool('explore_keyword', { term: 'idea', countries: ['CN'] }, s), /Unknown or unsupported country CN/);
  await assert.rejects(runTool('explore_keyword', { term: 'idea', countries: EXPLORE_COUNTRIES.slice(0, 6) }, s), /At most 5/);
});

test('explore_keyword: popularity 5 is Apple\'s floor, said as such; lookups may wait for a place', async () => {
  const waits = [];
  const at = (value, source) => growthStore({ explore: async (term, country, waitMs) => { waits.push(waitMs); return { term, country, popularity: { value, source, unavailable: false }, related: [], hints: { rows: [] }, competition: null }; } });
  const low = (await runTool('explore_keyword', { term: 'zqxv' }, at(5, 'suggestions'))).countries[0];
  assert.equal(low.popularity_too_small, true);
  assert.match(low.popularity_note, /lowest value Apple gives/);
  const ok = (await runTool('explore_keyword', { term: 'idea' }, at(35, 'suggestions'))).countries[0];
  assert.equal(ok.popularity_too_small, undefined);
  assert.ok(waits.every((w) => w > 15_000));
});

// ---- the opportunity rules themselves ----
const days = (list) => list.map((v, i) => [addDays('2026-12-14', i), v]);
const rankRow = (term, country, list, o = {}) => {
  const r = days(list), eff = (v) => (v === 0 ? 201 : v), m = (a) => { const s = a.map(eff).sort((x, y) => x - y)[1]; return s > 200 ? 0 : s; };
  return { term, country, source: 'name', ranks: r, cur: list.at(-1), weekAgo: list.at(-8), change: eff(list.at(-8)) - eff(list.at(-1)), curMed: m(list.slice(-3)), weekAgoMed: m(list.slice(-10, -7)), ...o };
};
const rules = (a) => O.compute({ analytics: true, apps: [{ id: '1', name: 'Fish', model: 'Free', live: true, cur: {}, prev: {}, viewDays: 30, ...a }] }).apps[0].items;

test('a lost position must show in the readings, not only in the smoothed ones, and is written as read', () => {
  const items = rules({ ranks: [
    rankRow('up', 'SA', [45, 45, 101, 101, 72, 78, 78, 87, 89, 54]), // smoothed 45 → 87, read 101 → 54
    rankRow('flat', 'HR', [29, 29, 31, 31, 31, 31, 31, 36, 36, 31]),
    rankRow('one day', 'DK', [2, 2, 3, 3, 4, 4, 4, 4, 4, 23]),
    rankRow('down', 'CA', [43, 43, 48, 48, 49, 50, 50, 68, 69, 70]),
  ] });
  const lost = items.find((x) => x.lever === 'rank-lost');
  assert.equal(lost.title, 'One ranking down over 7 days');
  assert.match(lost.evidence, /^"down" \(CA\): #48 → #70/);
});

test('unstable: two reversals of 15 places, or one of 40 each way; a plain drop is not', () => {
  assert.ok(O.jumpy(days([152, 152, 142, 147, 147, 147, 36, 0])));
  assert.ok(O.jumpy(days([31, 62, 40, 68])));
  assert.ok(!O.jumpy(days([67, 67, 68, 68, 68, 68, 69, 0])));
  assert.ok(!O.jumpy(days([48, 48, 48, 77, 77, 49])));
  assert.ok(!O.jumpy([]));
});

test('few taps from search: one heavy country is named when the rate is fine without it', () => {
  const cur = { impressions: 2283, pageViews: 88, downloads: 17 };
  const vn = rules({ cur, countries: [{ cc: 'VN', impressions: 939, pageViews: 21 }, { cc: 'US', impressions: 1344, pageViews: 67 }] });
  assert.ok(!vn.some((x) => x.lever === 'funnel-tap'));
  assert.match(vn.find((x) => x.lever === 'tap-country').evidence, /^VN: 939 of 2,283 impressions \(41%\), 2\.2% open the product page\. Without it: 5%/);
  const all = rules({ cur, countries: [{ cc: 'VN', impressions: 939, pageViews: 36 }, { cc: 'US', impressions: 1344, pageViews: 52 }] });
  assert.ok(all.some((x) => x.lever === 'funnel-tap') && !all.some((x) => x.lever === 'tap-country'));
});

test('first places nobody searches: said when most top 3 countries give a handful of impressions', () => {
  const ones = ['MX', 'NO', 'TW', 'VN'].map((cc) => rankRow(`t ${cc}`, cc, Array(10).fill(1)));
  const countries = [{ cc: 'MX', impressions: 1 }, { cc: 'NO', impressions: 2 }, { cc: 'TW', impressions: 6 }, { cc: 'VN', impressions: 939 }];
  const x = rules({ ranks: ones, countries }).find((i) => i.lever === 'rank-quiet');
  assert.match(x.evidence, /^Top 3 on 4 terms in 4 countries, but 3 of these countries gave under 105 impressions each in 30 days, all sources together: "t MX" #1 \(MX\): 1 impression;/);
  assert.ok(!rules({ ranks: ones, countries, viewDays: 7 }).some((i) => i.lever === 'rank-quiet'), 'too few days');
  assert.ok(!rules({ ranks: ones, countries: countries.map((c) => ({ ...c, impressions: 900 })) }).some((i) => i.lever === 'rank-quiet'));
});

test('idle custom product pages: linking keywords is advised only for pages without any', () => {
  const page = (name, keywords) => ({ name, live: true, state: 'APPROVED', keywords });
  const act = (pages) => rules({ pages, pageImpressions: {} }).find((x) => x.lever === 'pages-idle').action;
  assert.match(act([page('Bass', 4), page('Carp', 2)]), /^These pages are already linked to search keywords\./);
  assert.match(act([page('Bass', 4), page('Carp', 0)]), /^1 of these pages is already linked to search keywords\. Link "Carp" in App Store Connect/);
  assert.match(act([page('Bass', 4), page('Carp', null)]), /^1 of these pages is already linked to search keywords\. Check the others/);
  assert.match(act([page('Bass', 0)]), /^Link this page to specific keywords .*"Keywords"\), or/);
  assert.match(act([page('Bass', null), page('Carp')]), /if that is not done yet/);
});

test('a term tracked from an old target list is no longer advised once the list dropped it', () => {
  const a = { id: '1', name: 'Fish', live: true, listings: [{ cc: 'UA', primary: true, name: 'Fish', subtitle: '' }], kw: [], ranks: [{ term: 'часы', country: 'UA', source: 'keyword', cur: 0, offTopic: false }] };
  assert.equal(O.keywordOpps(a).items.length, 1); // no list yet
  const r = O.keywordOpps({ ...a, kwListed: true });
  assert.deepEqual([r.items.length, r.dropped[0].reason], [0, 'no longer in the target list']);
});

test("a two-syllable Korean brand is still another app's brand", () => {
  const kw = [{ term: '토스', country: 'KR', verdict: 'Target', popularity: 60, startsWith: 1, top1Name: '은행 앱', top1Ratings: 10, topNames: ['은행 앱', '토스 - 금융'], unknown: null, offTopic: false }];
  const r = O.keywordOpps({ id: '1', name: 'Bankly', live: true, listings: [{ cc: 'KR', primary: true, name: 'Bankly', subtitle: '' }], kw, ranks: [] });
  assert.deepEqual([r.items.length, r.dropped[0]?.reason], [0, 'brand of another app']);
});
