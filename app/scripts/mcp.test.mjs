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
  assert.equal(l.body.result.tools.length, 5);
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
