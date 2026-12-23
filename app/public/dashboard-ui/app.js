// Upsideboard dashboard: App Store analytics for the whole portfolio.
// Reads /data/facts.json (every metric by day and dimension), aggregates it for the chosen app and period,
// compares with the period before, and draws each view. State (view, app, days, trend metric) lives in the URL hash.
(() => {
  'use strict';
  // This file is served fresh on every load, but the markup comes with the page's bundle, which a browser may still
  // hold from before a deploy. Different markup version (MARKUP here, data-markup on #main in dashboard.html): reload
  // the page once to fetch the current one, instead of drawing into elements that are not there.
  const MARKUP = '2';
  if ((document.getElementById('main')?.dataset.markup || '') !== MARKUP) {
    let again = false;
    try { again = sessionStorage.getItem('ub.markup') === MARKUP; sessionStorage.setItem('ub.markup', MARKUP); } catch { again = true; }
    if (!again) { location.reload(); return; }
  }
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const nf = new Intl.NumberFormat('en-US');
  const nf1 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
  // Amounts are stored in euros. They show in the currency picked in Settings, Appearance (localStorage ub.prefs),
  // at the euro rates the server last fetched (UB.fx); euros until those rates are in, or when one is missing.
  const money = { code: 'EUR', rate: 1, rates: { EUR: 1 } };
  const moneyFmt = (opts) => {
    let key = '', f = null;
    return { format: (v) => {
      if (key !== money.code) { key = money.code; f = new Intl.NumberFormat('en-US', { style: 'currency', currency: key, ...opts }); }
      return f.format((Number(v) || 0) * money.rate);
    } };
  };
  const eur = moneyFmt({}); // each currency's own decimals (2 for the euro and dollar, none for the yen)
  const eur0 = moneyFmt({ maximumFractionDigits: 0 });
  const pct = (v, d = 1) => (v == null || !isFinite(v) ? '—' : new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: d }).format(v));
  const regionName = (() => { try { const dn = new Intl.DisplayNames(['en'], { type: 'region' }); return (c) => { try { return dn.of(c) || c; } catch { return c; } }; } catch { return (c) => c; } })();
  const dayFmt = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const longDay = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else n.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null) n.append(k.nodeType ? k : document.createTextNode(String(k)));
    return n;
  };

  // ---------- what this server offers ----------
  // The page is mounted by the app's /dashboard route (src/dashboard/DashboardPage.tsx), which sets window.__ub:
  // `facts()` returns the signed-in user's figures (null when no connection has synced yet), `base` is where these files are served,
  // `off` lists the views whose data has no backend here yet (they are hidden, and their loaders ask nothing).
  const UB = window.__ub || { base: '', off: [] };
  const OFF = new Set(UB.off || []);
  // The small per-browser memory below (alerts read, live strip, notifications…): the public demo (src/site/demo) passes
  // its own, so it never marks a signed-in account's alerts as read on the same site.
  const localStorage = UB.storage || { getItem: (k) => window.localStorage.getItem(k), setItem: (k, v) => window.localStorage.setItem(k, v), removeItem: (k) => window.localStorage.removeItem(k) };

  // ---------- state in the URL ----------
  const VIEWS = ['overview', 'live', 'acquisition', 'store', 'engagement', 'retention', 'crashes', 'calendar', 'revenue', 'countries', 'keywords', 'explore', 'opportunities', 'alerts', 'apps', 'app', 'settings', 'users'];
  // Views drawn by React (DashboardPage.tsx), not from the figures: shown even before any figures exist, with no filters.
  const SELF = { settings: 'Settings', users: 'Users' };
  // The period is a preset (state.preset) or two dates (state.from / state.to). state.days is always its length in days.
  const PRESETS = [
    ['1d', 'Last day'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['90d', 'Last 90 days'],
    ['tw', 'This week'], ['lw', 'Last week'], ['tm', 'This month'], ['lm', 'Last month'], ['all', 'All time'],
  ];
  // A real calendar day ("2025-13-01" is not one).
  const isDay = (s) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false; const d = new Date(`${s}T12:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; };
  const state = { view: 'overview', app: '', os: '', preset: '30d', from: '', to: '', days: 30, metric: 'downloads', sort: {}, page: {}, q: {}, size: {} };
  function readHash() {
    const [v, q] = location.hash.slice(1).split('?');
    state.view = v === 'alerts' ? 'opportunities' : VIEWS.includes(v) ? v : 'overview'; // old #alerts links land on Opportunities
    if (OFF.has(state.view)) state.view = 'overview';
    if (state.view === 'users') state.view = 'settings'; // Users is a tab of Settings now (SettingsViews.tsx)
    const p = new URLSearchParams(q || '');
    state.app = p.get('app') || '';
    state.os = ['ios', 'android'].includes(p.get('os')) ? p.get('os') : '';
    if (isDay(p.get('from')) && isDay(p.get('to')) && p.get('from') <= p.get('to')) { state.preset = ''; state.from = p.get('from'); state.to = p.get('to'); }
    else {
      const legacy = { 7: '7d', 30: '30d', 90: '90d' }[+p.get('days')];
      state.preset = PRESETS.some(([k]) => k === p.get('p')) ? p.get('p') : legacy || '30d';
      state.from = state.to = '';
    }
    state.metric = p.get('m') || 'downloads';
    state.tab = p.get('tab') || ''; // sub-tab of the keywords view
    state.xq = p.get('q') || ''; state.xc = p.get('c') || ''; // term and countries of the Explorer view
  }
  // Another view or another app is a step the browser's Back button undoes (a new history entry); period, metric, sort and
  // page only correct the address. The first draw, a Back/Forward and a redirect never add an entry (histReplace).
  let histReplace = true;
  function writeHash() {
    const p = new URLSearchParams();
    if (state.app) p.set('app', state.app);
    if (state.os) p.set('os', state.os);
    if (!state.preset) { p.set('from', state.from); p.set('to', state.to); }
    else if (state.preset !== '30d') p.set('p', state.preset);
    if (state.metric !== 'downloads') p.set('m', state.metric);
    if (state.view === 'keywords' && state.tab) p.set('tab', state.tab);
    if (state.view === 'explore') { if (state.xq) p.set('q', state.xq); if (state.xc) p.set('c', state.xc); }
    const h = `#${state.view}${p.toString() ? '?' + p : ''}`;
    if (location.hash !== h) {
      const [v, q] = location.hash.slice(1).split('?');
      const moved = (VIEWS.includes(v) ? v : 'overview') !== state.view || (new URLSearchParams(q || '').get('app') || '') !== state.app
        || (state.view === 'explore' && (new URLSearchParams(q || '').get('q') || '') !== state.xq); // a new term in the Explorer
      history[moved && !histReplace ? 'pushState' : 'replaceState'](null, '', h);
    }
    histReplace = false;
  }

  // ---------- data ----------
  // Loads in flight, by name (live, alerts, ranks, targets, world, store:<app>): one request at a time for each, and
  // the gate below (pending) waits on them before a view is drawn.
  const INF = {};
  let F = null;
  const T = {};
  function unpack(t) {
    const idx = Object.fromEntries(t.cols.map((c, i) => [c, i]));
    return { cols: t.cols, idx, rows: t.rows };
  }
  // First and last day with data: every period is cut to fit inside. The last day is the later of the last sales
  // report and the last day of Analytics downloads, which Apple publishes first.
  function bounds() {
    const s = F.latestSalesDate, dl = F.latestDownloadsDate;
    const last = (s && dl ? (dl > s ? dl : s) : s || dl) || F.daily.rows.reduce((m, r) => (r[0] > m ? r[0] : m), '');
    const first = F.daily.rows.reduce((m, r) => (r[0] < m ? r[0] : m), last);
    return { first, last };
  }
  const weekStart = (d) => addDays(d, -((new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7)); // Monday
  function range() {
    const { first, last } = bounds();
    let start, end = last;
    const p = state.preset;
    if (!p) { start = state.from; end = state.to; }
    else if (p === 'all') start = first;
    else if (p === 'tw') start = weekStart(last);
    else if (p === 'lw') { start = addDays(weekStart(last), -7); end = addDays(start, 6); }
    else if (p === 'tm') start = `${last.slice(0, 7)}-01`;
    else if (p === 'lm') { end = addDays(`${last.slice(0, 7)}-01`, -1); start = `${end.slice(0, 7)}-01`; }
    else start = addDays(last, -(parseInt(p, 10) - 1));
    if (end > last) end = last;
    if (start > end) start = end;
    if (start < first && p !== 'all' && !/^\d+d$/.test(p)) start = first > end ? end : first;
    const n = Math.round((Date.parse(end) - Date.parse(start)) / 864e5) + 1;
    state.days = n;
    const pStart = addDays(start, -n), pEnd = addDays(start, -1);
    // Days at the end of the period whose sales report Apple hasn't published: the sales figures of both periods stop
    // that many days early, so they still compare windows of the same length.
    const gap = F.latestSalesDate && end > F.latestSalesDate ? Math.round((Date.parse(end) - Date.parse(F.latestSalesDate)) / 864e5) : 0;
    salesCut = gap ? new Map([[end, F.latestSalesDate], [pEnd, addDays(pEnd, -gap)]]) : null;
    // Same for the Analytics figures, which Apple publishes one to two days late, each report at its own pace: a day
    // not out yet is not a zero.
    usageCut = {};
    for (const k of Object.keys(USAGE_REPORTS)) {
      const g = usageLast[k] && end > usageLast[k] ? Math.min(n, Math.round((Date.parse(end) - Date.parse(usageLast[k])) / 864e5)) : 0;
      if (g) usageCut[k] = { days: g, none: g === n, at: new Map([[end, addDays(end, -g)], [pEnd, addDays(pEnd, -g)]]) };
    }
    return { start, end, pStart, pEnd, days: n, salesGap: gap };
  }
  // Figures that only Apple's sales reports give: missing on the days the report isn't out yet.
  // The reports each view draws from, for the note in the header.
  const USAGE_VIEWS = { overview: ['views', 'sessions'], acquisition: ['views'], countries: ['views', 'sessions'], app: ['views'], engagement: ['sessions', 'installs'], retention: ['installs', 'sessions'], crashes: ['sessions'] };
  const USAGE_NAMES = { views: 'Impressions and page views', sessions: 'Sessions', installs: 'Installs' };
  const SALES_METRICS = new Set(['revenue', 'purchases', 'trials', 'conversions', 'cancels', 'refunds']);
  // Period end → last day to count sales figures (set by range()).
  let salesCut = null;
  const salesEnd = (b) => salesCut?.get(b) ?? b;
  // Figures from Apple's Analytics reports, by report. Downloads and redownloads are not here: they come first, with
  // their own last day (bounds).
  const USAGE_REPORTS = {
    views: ['impressions', 'pageViews', 'impressionsTotal', 'pageViewsTotal'],
    installs: ['installs', 'deletions'],
    sessions: ['sessions', 'sessionSeconds', 'activeDevices', 'crashes'],
  };
  const USAGE_OF = Object.fromEntries(Object.entries(USAGE_REPORTS).flatMap(([k, ms]) => ms.map((m) => [m, k])));
  // Report → last published day (setUsageLast, at each load) and → its cut for the period on screen (set by range()).
  let usageLast = {}, usageCut = {};
  // latestAnalyticsDate is the newest of all the reports. A report with nothing at all on the newest days, across every
  // app, but figures within the 3 days before, is not out yet for those days. Longer without a figure: real zeros.
  function setUsageLast() {
    usageLast = {};
    const top = F.latestAnalyticsDate;
    if (!top) return;
    const { rows, idx } = T.daily, from = addDays(top, -3);
    for (const [k, ms] of Object.entries(USAGE_REPORTS)) {
      const cols = ms.filter((m) => m !== 'crashes' && m in idx).map((m) => idx[m]);
      let last = '';
      for (const r of rows) if (r[0] > last && r[0] >= from && r[0] <= top && cols.some((c) => r[c] > 0)) last = r[0];
      usageLast[k] = last || top;
    }
  }
  const usageEnd = (b, m) => { const e = usageCut[USAGE_OF[m]]?.at.get(b) ?? b; return m === 'crashes' && F.crashesSeededUntil > e ? b : e; };
  // No day of the period is out yet for this figure.
  const usageNone = (m) => !android() && !!usageCut[USAGE_OF[m]]?.none;
  function rangeLabel(r) {
    const preset = PRESETS.find(([k]) => k === state.preset);
    if (preset) return preset[1];
    return r.start === r.end ? longDay(r.start) : `${dayFmt(r.start)} – ${dayFmt(r.end)}`;
  }
  // Sum a table's metrics over [a,b] for the chosen app, grouped by a key function (or not grouped).
  // The App Store table and, when there is one, its Google Play twin (T['p:' + name]); the platform switch picks either or both.
  const KEY_COLS = ['date', 'app', 'os', 'source', 'country', 'device', 'pageType', 'referrer', 'version', 'product', 'page'];
  // AdMob ad revenue (T['a:' + name]): its own measures (adRevenue, adImpressions...), summed next to the store tables.
  // Each row has the platform of its AdMob app, so the platform switch applies to it too.
  const hasAds = () => !!T['a:daily'];
  const AD_METRICS = new Set(['adRevenue', 'adImpressions', 'adClicks', 'adRequests', 'adMatched']);
  // A ratio whose denominator only the App Store reports (sessions, impressions): Google Play's part of the numerator is left out.
  const iosOnly = (x, m) => (x[m] || 0) - (x[`android_${m}`] || 0);
  // Impressions and page views as App Store Connect shows them: every view (impressionsTotal / pageViewsTotal, App Store),
  // plus Google Play's listing visitors. The rates keep unique devices (impressions / pageViews), as Apple's conversion
  // rate does. Without App Store totals (Android filter, older data) the unique figure stands.
  const shown = (x, m) => (x[`${m}Total`] ? x[`${m}Total`] + (x[`android_${m}`] || 0) : x[m] || 0);
  const withShown = (v) => ({ ...v, impTot: shown(v, 'impressions'), pvTot: shown(v, 'pageViews') });
  function sources(name) {
    const list = [];
    if (state.os !== 'android' && T[name]) list.push(T[name]);
    if (state.os !== 'ios' && T[`p:${name}`]) list.push(T[`p:${name}`]);
    if (T[`a:${name}`]) list.push(T[`a:${name}`]);
    return list;
  }
  function agg(name, a, b, keyFn = null) {
    const ts = sources(name);
    const base = [...new Set([T[name], T[`p:${name}`], T[`a:${name}`]].filter(Boolean).flatMap((t) => t.cols.filter((c) => !KEY_COLS.includes(c))))];
    const playCols = T[`p:${name}`] ? T[`p:${name}`].cols.filter((c) => !KEY_COLS.includes(c)) : [];
    // salesDownloads: the downloads of the days that have sales figures, to divide a sales figure by downloads.
    // viewDownloads: those of the days that have page views, for the page view → download rate.
    const metrics = [...base, ...playCols.map((m) => `android_${m}`), ...(base.includes('downloads') ? ['salesDownloads', 'viewDownloads'] : [])];
    const out = new Map();
    for (const t of ts) {
      const i = t.idx, own = base.filter((m) => m in i), play = t === T[`p:${name}`], ads = t === T[`a:${name}`];
      const sEnd = play && state.os === 'android' ? b : salesEnd(b);
      const uEnd = Object.fromEntries(own.filter((m) => m in USAGE_OF).map((m) => [m, play && state.os === 'android' ? b : usageEnd(b, m)]));
      const vEnd = play && state.os === 'android' ? b : usageEnd(b, 'pageViews');
      for (const r of t.rows) {
        const d = r[i.date];
        if (d < a || d > b) continue;
        if (state.app && r[i.app] !== state.app) continue;
        if (ads && state.os && r[i.os] !== state.os) continue;
        const k = keyFn ? keyFn(r, i) : '_';
        let o = out.get(k);
        if (!o) { o = Object.fromEntries(metrics.map((m) => [m, 0])); out.set(k, o); }
        for (const m of own) { if ((d > sEnd && SALES_METRICS.has(m)) || d > uEnd[m]) continue; o[m] += r[i[m]] || 0; if (play) o[`android_${m}`] += r[i[m]] || 0; }
        if ('downloads' in i && d <= sEnd) o.salesDownloads += r[i.downloads] || 0;
        if ('downloads' in i && d <= vEnd) o.viewDownloads += r[i.downloads] || 0;
      }
    }
    return keyFn ? out : out.get('_') || Object.fromEntries(metrics.map((m) => [m, 0]));
  }
  function series(metric, a, b) {
    const byDay = agg('daily', a, b, (r, i) => r[i.date]);
    // A sales figure stops at the last published day (its previous period as many days early).
    // allRevenue: store revenue plus AdMob ad revenue, cut like the sales figures.
    const end = state.os === 'android' ? b : SALES_METRICS.has(metric) || metric === 'allRevenue' ? salesEnd(b) : metric in USAGE_OF ? usageEnd(b, metric) : b;
    const v = metric === 'allRevenue' ? (x) => (x?.revenue || 0) + (x?.adRevenue || 0) : (x) => x?.[metric] || 0;
    const out = [];
    for (let d = a; d <= end; d = addDays(d, 1)) out.push({ date: d, v: v(byDay.get(d)) });
    return out;
  }
  // Revenue as the overview and app pages show it: the store's, plus AdMob's when it is connected.
  const revMetric = () => (hasAds() ? 'allRevenue' : 'revenue');
  const allRev = (x) => (x.revenue || 0) + (x.adRevenue || 0);
  const adsNote = (x) => (hasAds() ? `${eur.format(x.adRevenue || 0)} from ads` : undefined);
  const appById = (id) => F.apps.find((x) => String(x.id) === String(id));
  const appName = (id) => appById(id)?.name || id;
  // App Store icon, or the app's initial on a tile when it is not on the store yet.
  function appIcon(id, size = 22) {
    const a = appById(id);
    if (a?.icon) return el('img', { class: 'app-ic', src: a.icon, alt: '', width: size, height: size, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
    return el('span', { class: 'app-ic app-ic-none', style: `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.5)}px`, 'aria-hidden': 'true', text: (a?.name || '?').slice(0, 1) });
  }
  const appCell = (id, sub) => el('span', { class: 'app-cell' }, appIcon(id), el('span', {}, el('span', { class: 'name', text: appName(id) }), sub ? [el('br'), el('span', { class: 'sub', text: sub })] : null));
  // Country flag (emoji built from the two-letter code) and a "flag + name" cell for tables.
  const flag = (cc) => (/^[A-Za-z]{2}$/.test(cc || '') ? String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0))) : '');
  const countryCell = (cc, sub) => el('span', { class: 'cc-cell' }, el('span', { class: 'cc-flag', 'aria-hidden': 'true', text: flag(cc) }), el('span', {}, el('span', { class: 'name', text: regionName(cc) }), sub ? [el('br'), el('span', { class: 'sub', text: sub })] : null));
  // Small inline "icon + app name" for places where the app is secondary information (sub lines, lists, feeds).
  const appTag = (id, text) => el('span', { class: 'app-tag' }, appIcon(id, 16), el('span', { text: text ?? appName(id) }));
  const scopedApps = () => F.apps.filter((a) => !state.app || a.id === state.app);
  // With a figure's name: also out for at least one day of the period.
  const analyticsLive = (m) => !!F.latestAnalyticsDate && !usageNone(m);

  // ---------- small pieces ----------
  function delta(cur, prev, { goodIsUp = true } = {}) {
    if (!prev && !cur) return el('span', { class: 'delta flat', text: '0%' });
    if (!prev) return el('span', { class: 'delta flat', text: 'new' });
    const ch = cur / prev - 1;
    const good = goodIsUp ? ch >= 0 : ch <= 0;
    const cls = Math.abs(ch) < 0.005 ? 'flat' : good ? 'up' : 'down';
    return el('span', { class: `delta ${cls}`, text: `${ch >= 0 ? '+' : '−'}${nf1.format(Math.abs(ch * 100))}%` });
  }
  function spark(values, { w = 140, h = 28 } = {}) {
    const svg = d3.create('svg').attr('viewBox', `0 0 ${w} ${h}`).attr('preserveAspectRatio', 'none').attr('aria-hidden', 'true').attr('class', 'spark');
    const max = d3.max(values) || 1;
    const x = d3.scaleLinear([0, Math.max(1, values.length - 1)], [1, w - 1]);
    const y = d3.scaleLinear([0, max], [h - 2, 3]);
    const fill = gradient(svg, 0.22);
    svg.append('path').attr('d', d3.area().curve(d3.curveMonotoneX).x((_, j) => x(j)).y0(h).y1((v) => y(v))(values)).attr('fill', `url(#${fill})`);
    svg.append('path').attr('d', d3.line().curve(d3.curveMonotoneX).x((_, j) => x(j)).y((v) => y(v))(values)).attr('class', 'c-line').style('stroke-width', 1.5).attr('vector-effect', 'non-scaling-stroke');
    return svg.node();
  }
  const fmt = { int: (v) => nf.format(Math.round(v)), eur: (v) => eur.format(v), pct: (v) => pct(v), dur: (s) => (s >= 60 ? `${nf1.format(s / 60)} min` : `${Math.round(s)} s`), dec: (v) => nf1.format(v) };
  function kpiStrip(host, items) {
    host.replaceChildren(...items.map((k) => {
      const gap = osGap(k.m);
      const na = android() && k.m ? !!gap : k.na || usageNone(k.m);
      const naText = gap ? '—' : k.naText, naNote = gap || k.naNote;
      return el('div', { class: 'kpi' },
        el('span', { class: 'kpi-l', text: k.label }),
        el('span', { class: `kpi-v${na ? ' na' : ''}`, text: na ? naText || 'Pending' : k.format(k.cur) }),
        el('span', { class: 'kpi-d' }, na ? el('span', { text: naNote || 'Apple delivers this report within 1 to 2 days' }) : [k.prev !== undefined ? delta(k.cur, k.prev, k) : null, k.note ? el('span', { text: k.note }) : el('span', { text: 'vs previous period' })]),
        !na && k.spark ? spark(k.spark) : null,
      );
    }));
  }
  function emptyState(host, title, text) { host.replaceChildren(el('div', { class: 'empty' }, el('strong', { text: title }), el('span', { text })) ); }
  const NOT_YET = ['Apple has not delivered this report yet', 'Apple delivers Analytics reports one to two days after the request; this fills in at the next sync, nothing to do.'];

  // ---------- platform filter (All / iOS / Android) ----------
  // What Google Play reports (play.mjs). Every other measure (impressions, sessions, trials, subscribers, ratings, store
  // listing...) only exists on the App Store: with the Android filter it shows as "—", never as an App Store figure or a 0.
  const PLAY_METRICS = new Set(['pageViews', 'acquisitions', 'downloads', 'installs', 'deletions', 'installedBase', 'crashes', 'anrs', 'revenue', 'purchases', 'refunds']);
  const STORE_METRICS = new Set(['impressions', 'sessions', 'activeDevices', 'sessionSeconds', 'trials', 'conversions', 'cancels', 'redownloads']);
  // Under the Android filter, except on App Store-only views (they always show App Store figures, even on a later redraw).
  const android = () => state.os === 'android' && !(state.view in NO_OS);
  const playOpen = () => String(F?.play?.status?.stats || '').startsWith('ok');
  const PLAY_CLOSED = ['No Google Play figures yet', 'Google has not opened the Play Console bulk reports yet: this fills in as soon as access is active, nothing to do.'];
  const STORE_ONLY = ['No Android figure here', 'Google Play does not report this measure: it exists only for the App Store.'];
  const NOT_ON_PLAY = ['Not on Google Play', 'This app is only on the App Store: nothing to show for Android.'];
  // Why a measure has no value under the current filter (short text), or null when it has one.
  function osGap(m, app = state.app) {
    if (!android() || !m) return null;
    if (AD_METRICS.has(m)) return null;
    if (!PLAY_METRICS.has(m)) return 'App Store only';
    if (app && !onPlay(app)) return 'not on Google Play';
    if (!playOpen()) return 'Google Play reports not open yet';
    return null;
  }
  // Draws the reason in place of a chart when the measure has no value under the filter; true when it did.
  function chartGap(host, m) {
    const g = osGap(m);
    if (!g) return false;
    emptyState(host, ...(!PLAY_METRICS.has(m) ? STORE_ONLY : g === 'not on Google Play' ? NOT_ON_PLAY : PLAY_CLOSED));
    return true;
  }
  // Markers are App Store history (versions, events, prices): none on Android charts.
  const periodMarkers = (a, b) => (android() ? [] : markersIn(a, b));

  // Table with sorting, search and pages. cols: [{key, label, num, fmt, cls(row), cell(row), text(row)}].
  // opts: pageSize (any number, 10 by default), pager (false: no pages; 'always': the pager stays visible on a single page),
  // limit (keeps only the first rows after sorting; none unless the caller gives one).
  // The search field and the pager live next to the <table> (around its .scroll wrapper) and are created once per table id,
  // so typing keeps the focus while the rows are redrawn. Sort, page, page size and query are kept in `state` per id.
  const PAGE_SIZES = [10, 25, 50, 100];
  // Back to page one everywhere: called when the app, the period or a filter changes what the tables hold.
  const resetPages = () => { state.page = {}; };
  // Hides a table's search field and pager and forgets its page: used while new rows are loading or when loading failed,
  // so the controls of the previous rows cannot be used.
  function tableReset(host, id) {
    const wrap = host.closest('.scroll') || host;
    for (const s of [wrap.previousElementSibling, wrap.nextElementSibling]) if (s?.dataset?.for === id) s.hidden = true;
    state.page[id] = 0; state.q[id] = '';
    const input = wrap.previousElementSibling?.dataset?.for === id ? $('input', wrap.previousElementSibling) : null;
    if (input) input.value = '';
  }
  function table(host, id, cols, rows, opts = {}) {
    const { defaultSort, limit = Infinity, empty, pageSize = 10, search, pager = true } = opts;
    const wrap = host.closest('.scroll') || host;
    const redraw = () => table(host, id, cols, rows, opts);
    let tools = wrap.previousElementSibling, foot = wrap.nextElementSibling;
    if (!tools?.matches?.(`.tbl-tools[data-for="${id}"]`)) tools = null;
    if (!foot?.matches?.(`.tbl-pager[data-for="${id}"]`)) foot = null;
    const wantSearch = (search ?? rows.length > Math.min(pageSize, 8)) || !!state.q[id];
    if (wantSearch && !tools) {
      const input = el('input', { type: 'search', class: 'tbl-search', placeholder: 'Search the table', 'aria-label': 'Search the table', autocomplete: 'off', spellcheck: 'false' });
      input.value = state.q[id] || '';
      input.addEventListener('input', () => { state.q[id] = input.value; state.page[id] = 0; table(host, id, tools._cols, tools._rows, tools._opts); });
      tools = el('div', { class: 'tbl-tools', 'data-for': id }, input, el('span', { class: 'tbl-count', 'aria-live': 'polite' }));
      wrap.before(tools);
    }
    // The input listener is created once: it must always redraw with the latest rows.
    if (tools) { tools._cols = cols; tools._rows = rows; tools._opts = opts; tools.hidden = !wantSearch; }
    if (!rows.length) {
      if (tools) tools.hidden = true;
      if (foot) foot.hidden = true;
      host.replaceChildren(); const td = el('td', { colspan: cols.length });
      emptyState(td, ...(android() && !playOpen() && opts.playEmpty !== false ? PLAY_CLOSED : empty || ['Nothing in this period', 'Try a longer period or another app.']));
      host.append(el('tbody', {}, el('tr', {}, td))); return;
    }
    const q = (state.q[id] || '').trim().toLowerCase();
    const textOf = (r) => cols.map((c) => { if (c.text) return c.text(r); const v = r[c.key]; return typeof v === 'string' ? `${v} ${c.fmt ? c.fmt(v, r) : ''}` : ''; }).join(' ') + ` ${typeof r.app === 'string' ? r.app : ''} ${typeof r.name === 'string' ? r.name : ''}`;
    const found = q ? rows.filter((r) => q.split(/\s+/).every((w) => textOf(r).toLowerCase().includes(w))) : rows;
    const s = state.sort[id] || defaultSort || { key: cols.find((c) => c.num)?.key, dir: -1 };
    const sorted = [...found].sort((a, b) => { const x = a[s.key], y = b[s.key]; return (typeof x === 'string' ? x.localeCompare(y ?? '') : (x ?? -Infinity) - (y ?? -Infinity)) * s.dir; }).slice(0, limit);
    const size = pager ? state.size[id] || pageSize : Math.max(1, sorted.length);
    const pages = Math.max(1, Math.ceil(sorted.length / size));
    const page = Math.min(state.page[id] || 0, pages - 1);
    const shown = sorted.slice(page * size, page * size + size);
    const head = el('tr', {}, cols.map((c) => {
      const btn = el('button', { type: 'button', text: c.label + (s.key === c.key ? (s.dir < 0 ? ' ↓' : ' ↑') : '') });
      btn.addEventListener('click', () => { state.sort[id] = { key: c.key, dir: s.key === c.key ? -s.dir : (c.num ? -1 : 1) }; state.page[id] = 0; redraw(); });
      return el('th', { class: c.num ? 'n' : null, scope: 'col', 'aria-sort': s.key === c.key ? (s.dir < 0 ? 'descending' : 'ascending') : null }, btn);
    }));
    const body = el('tbody', {}, shown.length ? shown.map((r) => el('tr', {}, cols.map((c) => {
      const cm = c.m ?? (PLAY_METRICS.has(c.key) || STORE_METRICS.has(c.key) ? c.key : null);
        const gap = osGap(cm, r.appId ?? r.id ?? state.app) || (usageNone(cm) ? 'not published by Apple yet' : null);
      const td = el('td', { class: [c.num ? 'n' : '', gap ? 'gap' : c.cls ? c.cls(r) : ''].join(' ').trim() || null, title: gap || null });
      if (gap) td.textContent = '—';
      else if (c.cell) td.append(c.cell(r)); else td.textContent = r[c.key] == null ? '—' : (c.fmt ? c.fmt(r[c.key], r) : r[c.key]);
      return td;
    }))) : el('tr', {}, el('td', { colspan: cols.length, class: 'tbl-none', text: `No row contains "${state.q[id].trim()}".` })));
    host.replaceChildren(el('thead', {}, head), body);
    if (tools) $('.tbl-count', tools).textContent = q ? `${nf.format(found.length)} of ${nf.format(rows.length)}` : '';
    // Pager: only when there is more than one page (or a page size other than the default was picked), unless the caller wants it always.
    const needPager = !!pager && (pager === 'always' || pages > 1 || (!!state.size[id] && sorted.length > Math.min(pageSize, PAGE_SIZES[0])));
    if (needPager && !foot) { foot = el('div', { class: 'tbl-pager', 'data-for': id }); wrap.after(foot); }
    if (foot) {
      foot.hidden = !needPager;
      if (needPager) {
        const go = (p) => { state.page[id] = p; redraw(); };
        const prev = el('button', { type: 'button', class: 'pg', text: 'Previous', disabled: page === 0 ? '' : null });
        const next = el('button', { type: 'button', class: 'pg', text: 'Next', disabled: page >= pages - 1 ? '' : null });
        prev.addEventListener('click', () => go(page - 1)); next.addEventListener('click', () => go(page + 1));
        const sel = el('select', { class: 'select pg-size', 'aria-label': 'Rows per page' }, [...new Set([...PAGE_SIZES, pageSize, size])].sort((x, y) => x - y).map((n) => el('option', { value: n, text: `${n} per page`, selected: n === size ? '' : null })));
        sel.addEventListener('change', () => { state.size[id] = +sel.value; state.page[id] = 0; redraw(); });
        foot.replaceChildren(
          el('span', { class: 'pg-info', text: `${nf.format(page * size + 1)}–${nf.format(Math.min(sorted.length, page * size + size))} of ${nf.format(sorted.length)}` }),
          el('span', { class: 'pg-nav' }, prev, el('span', { class: 'pg-page', text: `Page ${page + 1} of ${pages}` }), next), sel);
      }
    }
  }
  const BENCH = { tap: [0.04, 0.08], page: [0.25, 0.35], trial: [0.08, 0.15], paid: [0.35, 0.5] };
  const rateCls = (v, k) => (v == null ? '' : v >= BENCH[k][1] ? 'rate ok' : v >= BENCH[k][0] ? 'rate warn' : 'rate bad');
  const div = (a, b) => (b > 0 ? a / b : null);
  const minibar = (v, max) => { const w = max > 0 && v > 0 ? Math.max(2, (v / max) * 100) : 0; /* a 0 gets an empty track, not a 2% sliver */ return el('div', { class: 'minibar', role: 'img', 'aria-label': `${Math.round(w)}% of the maximum` }, Object.assign(el('i'), { style: `width:${w}%` })); };

  // ---------- line chart: current vs previous period ----------
  const tip = $('#tip');

  // ---------- markers: what changed and when (launch, version, new name, in-app event, price, trial) ----------
  const MK = { launch: 'Launch', version: 'Version', rename: 'Name', event: 'Event', price: 'Price', trial: 'Trial', note: 'Note' };
  const markersIn = (a, b, app = state.app) => (F.markers || []).filter((m) => m.date >= a && m.date <= b && (!app || m.app === app));
  // With every app on one chart, plain version releases would crowd it: they stay in the list under the chart only.
  const onChart = (ms) => (state.app ? ms : ms.filter((m) => m.kind !== 'version'));
  const markerText = (m, withApp) => `${withApp ? `${appName(m.app)} · ` : ''}${m.label}`;
  // Vertical dashed lines with a small diamond on top, one per day that has markers. xOf(date) gives the x of a day.
  function drawMarkers(svg, ms, xOf, top, bottom) {
    const days = [...new Set(ms.map((m) => m.date))];
    const g = svg.append('g').attr('class', 'mark').attr('aria-hidden', 'true');
    for (const d of days) {
      const px = xOf(d);
      if (px == null) continue;
      g.append('line').attr('x1', px).attr('x2', px).attr('y1', top + 4).attr('y2', bottom);
      g.append('rect').attr('x', px - 3).attr('y', top - 3).attr('width', 6).attr('height', 6).attr('transform', `rotate(45 ${px} ${top})`);
    }
  }
  const markerTip = (ms, date, withApp) => { const of = ms.filter((m) => m.date === date); return of.length ? '\n' + of.slice(0, 4).map((m) => `◆ ${markerText(m, withApp)}`).join('\n') + (of.length > 4 ? `\n… and ${of.length - 4} more` : '') : ''; };
  // The same markers as a list under the chart, newest first, for touch screens and keyboards.
  function markerList(host, ms, withApp) {
    if (!host) return;
    const sorted = [...ms].sort((x, y) => (x.date < y.date ? 1 : -1));
    host.replaceChildren(...sorted.slice(0, 8).map((m) => el('li', {},
      el('time', { datetime: m.date, text: dayFmt(m.date) }),
      el('span', { class: 'mk-kind', text: MK[m.kind] || MK.note }),
      withApp ? el('span', { class: 'mk-label' }, appTag(m.app), ` · ${m.label}`) : el('span', { class: 'mk-label', text: m.label }))));
    const more = sorted.length - 8;
    if (more > 0) host.append(el('li', {}, el('span', { text: more === 1 ? 'and 1 older change in this period' : `and ${more} older changes in this period` })));
  }

  // ---------- chart parts every chart shares ----------
  // The charts draw in the coral of the brand (--chart, #F0735A), on light horizontal gridlines with the values on the
  // left and the days below, no axis lines. Hovering (or touching) shows a crosshair and a small card with the figures.
  let chartSeq = 0;
  // A vertical coral gradient for areas, with an id of its own (two charts never share one: the first would win).
  function gradient(svg, top = 0.26) {
    const id = `cg-${++chartSeq}`;
    const g = svg.append('defs').append('linearGradient').attr('id', id).attr('x1', 0).attr('x2', 0).attr('y1', 0).attr('y2', 1);
    g.append('stop').attr('offset', '0%').style('stop-color', 'var(--chart)').style('stop-opacity', top);
    g.append('stop').attr('offset', '100%').style('stop-color', 'var(--chart)').style('stop-opacity', 0);
    return id;
  }
  const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
  const eurCompact = moneyFmt({ notation: 'compact', maximumFractionDigits: 1 });
  // Money ticks keep the cents when the axis steps by less than a unit (small amounts, e.g. ad revenue), else none.
  const axisNum = (money, step = 1) => (v) => (money ? (Math.abs(v) >= 1e4 ? eurCompact.format(v) : step < 1 ? eur.format(v) : eur0.format(v)) : Math.abs(v) >= 1e4 ? compact.format(v) : nf.format(v));
  // Left margin that fits the widest value label.
  const leftFor = (labels) => Math.max(28, 12 + 6.6 * Math.max(0, ...labels.map((t) => String(t).length)));
  // Horizontal gridlines with their values; the zero line a little stronger.
  function yGrid(svg, y, ticks, x0, x1, f) {
    const g = svg.append('g').attr('class', 'c-grid');
    for (const v of ticks) {
      g.append('line').attr('x1', x0).attr('x2', x1).attr('y1', y(v)).attr('y2', y(v)).attr('class', v === 0 ? 'zero' : null);
      g.append('text').attr('x', x0 - 8).attr('y', y(v)).attr('dy', '0.32em').attr('text-anchor', 'end').text(f(v));
    }
  }
  // Day labels under the chart, every `step` days, the first and last kept clear of the edges.
  function xDays(svg, xs, labels, yPos) {
    const g = svg.append('g').attr('class', 'c-x');
    xs.forEach((x, j) => g.append('text').attr('x', x).attr('y', yPos).attr('text-anchor', 'middle').text(labels[j]));
  }
  function dayTicks(n, W) {
    const tickN = Math.max(2, Math.min(n, Math.floor(W / 96)));
    const step = Math.max(1, Math.round((n - 1) / (tickN - 1)));
    const t = d3.range(0, n, step);
    // The last day gets its label when it is not too close to the one before.
    if (n > 1 && t[t.length - 1] !== n - 1 && n - 1 - t[t.length - 1] >= step * 0.6) t.push(n - 1);
    return t;
  }
  // The card under the pointer: a title, then a row per figure (swatch, label, value, change), then notes.
  let tipTimer = 0;
  function tipShow(ev, title, rows = [], notes = []) {
    clearTimeout(tipTimer);
    tip.classList.add('tip-card');
    tip.replaceChildren(
      el('p', { class: 'tip-t', text: title }),
      rows.length ? el('dl', { class: 'tip-rows' }, rows.map((r) => el('div', {}, el('dt', {}, el('i', { class: `tip-sw ${r.sw || ''}`, 'aria-hidden': 'true' }), r.label), el('dd', {}, r.value, r.delta || null)))) : null,
      ...notes.map((n) => el('p', { class: 'tip-n', text: n })));
    tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const left = ev.clientX + 16 + w > innerWidth - 8 ? ev.clientX - 16 - w : ev.clientX + 16;
    tip.style.left = `${Math.max(8, left)}px`;
    tip.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, ev.clientY - h - 12))}px`;
    // A finger has no "leave": the card goes after a moment.
    if (ev.pointerType === 'touch') tipTimer = setTimeout(tipHide, 2600);
  }
  function tipHide() { clearTimeout(tipTimer); tip.hidden = true; tip.classList.remove('tip-card'); }
  addEventListener('scroll', () => { if (!tip.hidden) tipHide(); }, { passive: true, capture: true });
  // A bar with rounded top corners (radius r), from y down to the baseline y + h.
  function barPath(x, y, w, h, r = 3) {
    if (!(h > 0) || !(w > 0)) return '';
    r = Math.min(r, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }
  const changeTag = (cur, prev) => { if (!prev) return null; const ch = cur / prev - 1; return el('span', { class: `tip-d ${Math.abs(ch) < 0.005 ? 'flat' : ch > 0 ? 'up' : 'down'}`, text: `${ch >= 0 ? '+' : '−'}${nf1.format(Math.abs(ch * 100))}%` }); };
  // The line draws itself in once per chart box; later redraws (another period, a resize) show it at once.
  const animate = (host) => { const first = !host.dataset.drawn; host.dataset.drawn = '1'; return first && !reduceMotion; };

  function lineChart(host, cur, prev, { money = false, label = '', markers = [] } = {}) {
    // A sales figure over days whose report Apple hasn't published yet has no day to draw.
    if (!cur.length) return emptyState(host, 'Not published by Apple yet', 'Apple publishes sales the morning after, Pacific time, and App Analytics one to two days later. It shows here at the next sync.');
    host.replaceChildren();
    const W = host.clientWidth || 800, H = host.classList.contains('small') ? 200 : 260;
    const max = Math.max(money ? 0.01 : 1, d3.max(cur, (d) => d.v) || 0, d3.max(prev || [], (d) => d.v) || 0);
    const y = d3.scaleLinear([0, max], [H - 30, 14]).nice(4);
    // Money steps no finer than a cent: fewer ticks on tiny ranges (an all-zero day, a few cents of ad revenue).
    let n = 4, yAll = y.ticks(n);
    while (money && n > 1 && yAll.length > 1 && yAll[1] - yAll[0] < 0.01) yAll = y.ticks(--n);
    yAll = yAll.filter((v) => money || Number.isInteger(v));
    const f = axisNum(money, yAll.length > 1 ? yAll[1] - yAll[0] : 1);
    // Steps finer than the currency's smallest unit would print the same label twice: keep the first of each.
    const yTicks = yAll.filter((v, i) => i === 0 || f(v) !== f(yAll[i - 1]));
    const m = { t: 14, r: 14, b: 30, l: leftFor(yTicks.map(f)) };
    const x = d3.scaleLinear([0, Math.max(1, cur.length - 1)], [m.l, W - m.r]);
    const svg = d3.select(host).append('svg').attr('class', 'c-svg').attr('width', '100%').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', `${label} per day, period and previous period`);
    yGrid(svg, y, yTicks, m.l, W - m.r, f);
    const ticks = dayTicks(cur.length, W - m.l);
    xDays(svg, ticks.map((j) => x(j)), ticks.map((j) => dayFmt(cur[j].date)), H - 8);
    const dayIndex = new Map(cur.map((d, j) => [d.date, j]));
    drawMarkers(svg, markers, (d) => (dayIndex.has(d) ? x(dayIndex.get(d)) : null), m.t, H - m.b);
    const line = d3.line().curve(d3.curveMonotoneX).x((_, j) => x(j)).y((d) => y(d.v));
    if (prev) svg.append('path').attr('d', line(prev)).attr('class', 'c-prev');
    const fill = gradient(svg);
    const area = svg.append('path').attr('d', d3.area().curve(d3.curveMonotoneX).x((_, j) => x(j)).y0(y(0)).y1((d) => y(d.v))(cur)).attr('fill', `url(#${fill})`);
    const path = svg.append('path').attr('d', line(cur)).attr('class', 'c-line');
    const last = cur.length - 1;
    svg.append('circle').attr('cx', x(last)).attr('cy', y(cur[last].v)).attr('r', 7).attr('class', 'c-halo');
    svg.append('circle').attr('cx', x(last)).attr('cy', y(cur[last].v)).attr('r', 3.5).attr('class', 'c-dot');
    if (animate(host)) {
      const len = path.node().getTotalLength?.() || 0;
      if (len) path.style('stroke-dasharray', `${len} ${len}`).style('stroke-dashoffset', len).transition().duration(700).ease(d3.easeCubicOut).style('stroke-dashoffset', 0).on('end', () => path.style('stroke-dasharray', null));
      area.style('opacity', 0).transition().delay(200).duration(600).style('opacity', 1);
    }
    // Crosshair: a line down the day under the pointer, a dot on each curve, and the card.
    const hair = svg.append('g').attr('class', 'c-hair').style('display', 'none');
    const vline = hair.append('line').attr('y1', m.t).attr('y2', y(0));
    const pdot = prev ? hair.append('circle').attr('r', 3.5).attr('class', 'c-pdot') : null;
    const cdot = hair.append('circle').attr('r', 4.5).attr('class', 'c-dot c-dot-ring');
    const fv = money ? eur.format : nf.format;
    svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).attr('class', 'c-hit')
      .on('pointermove pointerdown', (ev) => {
        const [px] = d3.pointer(ev); const j = Math.max(0, Math.min(last, Math.round(x.invert(px))));
        hair.style('display', null);
        vline.attr('x1', x(j)).attr('x2', x(j));
        cdot.attr('cx', x(j)).attr('cy', y(cur[j].v));
        if (pdot && prev[j]) pdot.attr('cx', x(j)).attr('cy', y(prev[j].v));
        const notes = markerTip(markers, cur[j].date, !state.app).split('\n').filter(Boolean);
        tipShow(ev, longDay(cur[j].date), [
          { sw: 'cur', label: label || 'Period', value: fv(cur[j].v), delta: prev?.[j] ? changeTag(cur[j].v, prev[j].v) : null },
          ...(prev?.[j] ? [{ sw: 'prev', label: `Previous, ${dayFmt(prev[j].date)}`, value: fv(prev[j].v) }] : []),
        ], notes);
      })
      .on('pointerleave', () => { hair.style('display', 'none'); tipHide(); });
  }
  // Two series as bars side by side, per day (installs and deletions).
  function dualBars(host, a, b, la, lb) {
    host.replaceChildren();
    const W = host.clientWidth || 600, H = 200;
    const max = Math.max(1, d3.max(a, (d) => d.v) || 0, d3.max(b, (d) => d.v) || 0);
    const y = d3.scaleLinear([0, max], [H - 30, 12]).nice(4);
    const yTicks = y.ticks(4).filter((v) => Number.isInteger(v));
    const f = axisNum(false);
    const m = { t: 12, r: 10, b: 30, l: leftFor(yTicks.map(f)) };
    const x = d3.scaleBand(a.map((d) => d.date), [m.l, W - m.r]).paddingInner(0.28).paddingOuter(0.1);
    const svg = d3.select(host).append('svg').attr('class', 'c-svg').attr('width', '100%').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', `${la} and ${lb} per day`);
    yGrid(svg, y, yTicks, m.l, W - m.r, f);
    const bw = x.bandwidth() / 2, r = Math.min(3, bw / 2);
    const band = svg.append('rect').attr('class', 'c-band').attr('y', m.t).attr('height', y(0) - m.t).attr('width', x.step()).style('display', 'none');
    svg.append('g').selectAll('path').data(a).join('path').attr('class', 'c-bar').attr('d', (d) => barPath(x(d.date), y(d.v), bw - 0.5, y(0) - y(d.v), r));
    svg.append('g').selectAll('path').data(b).join('path').attr('class', 'c-bar2').attr('d', (d) => barPath(x(d.date) + bw + 0.5, y(d.v), bw - 0.5, y(0) - y(d.v), r));
    const ticks = dayTicks(a.length, W - m.l);
    xDays(svg, ticks.map((j) => x(a[j].date) + x.bandwidth() / 2), ticks.map((j) => dayFmt(a[j].date)), H - 8);
    svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).attr('class', 'c-hit')
      .on('pointermove pointerdown', (ev) => {
        const [px] = d3.pointer(ev);
        const j = Math.max(0, Math.min(a.length - 1, Math.floor((px - m.l - x.step() * x.paddingOuter()) / x.step())));
        band.style('display', null).attr('x', x(a[j].date) - (x.step() - x.bandwidth()) / 2);
        tipShow(ev, longDay(a[j].date), [{ sw: 'cur', label: la, value: nf.format(a[j].v) }, { sw: 'bar2', label: lb, value: nf.format(b[j]?.v || 0) }]);
      })
      .on('pointerleave', () => { band.style('display', 'none'); tipHide(); });
  }

  // ---------- opportunities (period aware) ----------
  // Gathers what the rules need for each app in scope, then lets the pure logic (web/opportunities.js) decide.
  // Keywords and positions take part once their files are loaded; without them the other rules still apply.
  function opportunities(r) {
    const was = state.app, apps = [];
    const firstDay = new Map();
    for (const row of T.daily.rows) { const id = row[T.daily.idx.app], d = row[T.daily.idx.date]; if (!firstDay.has(id) || d < firstDay.get(id)) firstDay.set(id, d); }
    try {
      for (const a of scopedApps()) {
        state.app = a.id;
        const by = (name, from, to, col) => (T[name] ? agg(name, from, to, (row, i) => row[i[col]]) : new Map());
        const sc = by('bySource', r.start, r.end, 'source'), sp = by('bySource', r.pStart, r.pEnd, 'source');
        const S = F.store?.[a.id];
        // Idle pages are judged on the days Apple has published per-page figures for this app (1 to 2 days behind),
        // and only when that leaves at least 14 days of the period.
        const pUntil = F.pagesCoverage?.[a.id]?.until || F.pagesDataUntil || null;
        const pEnd = pUntil && pUntil < r.end ? pUntil : r.end;
        const pDays = pUntil ? Math.round((Date.parse(pEnd) - Date.parse(r.start)) / 864e5) + 1 : 0;
        const covered = S?.pages?.length && T.byProductPage && pDays >= 14;
        apps.push({
          id: a.id, name: a.name, model: a.model, live: !!a.icon, ratings: a.ratings,
          cur: agg('daily', r.start, r.end), prev: agg('daily', r.pStart, r.pEnd),
          prevCovered: firstDay.has(a.id) && firstDay.get(a.id) <= r.pStart,
          // Days of the period with impressions published, from the app's first day.
          viewDays: F.latestAnalyticsDate ? Math.max(0, Math.round((Date.parse(F.latestAnalyticsDate < r.end ? F.latestAnalyticsDate : r.end) - Date.parse(firstDay.get(a.id) > r.start ? firstDay.get(a.id) : r.start)) / 864e5) + 1) : 0,
          countries: [...by('byCountry', r.start, r.end, 'country')].map(([cc, x]) => ({ cc, ...x })),
          // First-time downloads per country over the last 7 days of sales: a lost position with none behind it is not a fault in the listing.
          downloads7: F.latestSalesDate && T.byCountry ? Object.fromEntries([...by('byCountry', addDays(F.latestSalesDate, -6), F.latestSalesDate, 'country')].map(([cc, x]) => [cc, x.downloads || 0])) : null,
          sources: [...new Set([...sc.keys(), ...sp.keys()])].map((name) => ({ name, cur: sc.get(name)?.downloads || 0, prev: sp.get(name)?.downloads || 0 })),
          pages: S?.pages || [],
          pageImpressions: covered ? Object.fromEntries([...by('byProductPage', r.start, pEnd, 'page')].map(([k, x]) => [k, x.impressions])) : null,
          pageWindow: covered ? { from: r.start, to: pEnd, days: pDays } : null,
          ...kwInputs(a.id),
        });
      }
    } finally { state.app = was; }
    return Opportunities.compute({ apps, analytics: analyticsLive('impressions'), depth: RK?.depth, bench: BENCH, fmt: { nf: (v) => nf.format(v), dec: (v) => nf1.format(v), pct, region: regionName } });
  }
  // What the keyword rules need for one app. Keyword rows written before the topic and brand checks (rules < 3) are
  // left out until the next daily run rewrites them: advice built on them was the kind the app teams had to throw away.
  function kwInputs(id) {
    const sid = String(id);
    return {
      kw: (KW?.rules >= 3 ? KW.rows || [] : []).filter((k) => String(k.appId) === sid),
      kwListed: KW?.rules >= 3,
      ranks: (RK?.rows || []).filter((x) => x.tracked && x.ranks?.length && String(x.appId) === sid).map(rkRow),
      only: (RK?.markets || KW?.markets || {})[sid] || null,
      listings: RK?.listings?.[sid] || null,
    };
  }
  // The same items in the shape the overview lists: level, app, stage and text, plus everything an opportunity carries (appId, gain, view).
  const insights = (r) => opportunities(r).items.map((x) => ({ ...x, stage: x.title, text: `${x.evidence}. ${x.action}` }));
  const PRIO = { high: 'High', medium: 'Medium', good: 'Opportunity', info: 'Info' };
  const ACTIONS_PER_PAGE = 5;
  // Pager under a plain list (same look as a table's pager, without the page-size choice). The page lives in state.page[id].
  function listPager(list, id, page, pages, total, per, redraw) {
    let foot = list.nextElementSibling;
    if (!foot?.matches?.(`.tbl-pager[data-for="${id}"]`)) foot = null;
    if (pages < 2) { if (foot) foot.hidden = true; return; }
    if (!foot) { foot = el('div', { class: 'tbl-pager', 'data-for': id }); list.after(foot); }
    foot.hidden = false;
    const prev = el('button', { type: 'button', class: 'pg', text: 'Previous', disabled: page === 0 ? '' : null });
    const next = el('button', { type: 'button', class: 'pg', text: 'Next', disabled: page >= pages - 1 ? '' : null });
    prev.addEventListener('click', () => { state.page[id] = page - 1; redraw(); }); next.addEventListener('click', () => { state.page[id] = page + 1; redraw(); });
    foot.replaceChildren(
      el('span', { class: 'pg-info', text: `${nf.format(page * per + 1)}–${nf.format(Math.min(total, page * per + per))} of ${nf.format(total)}` }),
      el('span', { class: 'pg-nav' }, prev, el('span', { class: 'pg-page', text: `Page ${page + 1} of ${pages}` }), next));
  }

  // ---------- store state, to-do, calendar ----------
  // The newest App Store version of an app and what Apple says about it, in words.
  const VSTATE = {
    READY_FOR_DISTRIBUTION: ['live', 'ok'], READY_FOR_SALE: ['live', 'ok'], ACCEPTED: ['approved', 'ok'],
    PENDING_DEVELOPER_RELEASE: ['approved, ready to release', 'info'], WAITING_FOR_REVIEW: ['waiting for review', 'info'], IN_REVIEW: ['in review', 'info'],
    PROCESSING_FOR_DISTRIBUTION: ['being released', 'info'], PREPARE_FOR_SUBMISSION: ['in preparation', 'muted'],
    REJECTED: ['rejected', 'bad'], METADATA_REJECTED: ['rejected', 'bad'], DEVELOPER_REJECTED: ['withdrawn from review', 'muted'], INVALID_BINARY: ['rejected', 'bad'],
  };
  function versionsOf(id) {
    return (F.store?.[id]?.versions || []).map((v) => ({ ...v, label: VSTATE[v.state]?.[0] || (v.state || '').toLowerCase().replace(/_/g, ' '), tone: VSTATE[v.state]?.[1] || 'muted' }));
  }
  function storeChip(id) {
    const vs = versionsOf(id);
    const live = vs.find((v) => v.tone === 'ok'), next = vs.find((v) => v !== live && v.tone !== 'ok' && !/preparation|withdrawn/.test(v.label));
    const out = el('span', { class: 'chips' });
    if (live) out.append(el('span', { class: 'chip-s ok', text: live.version }));
    if (next) out.append(el('span', { class: `chip-s ${next.tone}`, text: `${next.version} ${next.label}` }));
    if (!live && !next) out.append(el('span', { class: 'chip-s muted', text: vs[0] ? `${vs[0].version} ${vs[0].label}` : 'no version' }));
    return out;
  }
  const onPlay = (id) => Object.values(F.play?.apps || {}).includes(String(id));
  // What waits on someone: the hand-kept list (F.todo, empty unless an install fills it) and what the data says by itself.
  function todoItems() {
    const today = localDay(Date.now());
    const out = (F.todo || []).map((x) => ({ who: x.who === 'toi' ? 'toi' : 'moi', app: x.app, text: x.text }));
    const named = new Set(out.map((x) => x.app));
    for (const a of F.apps) {
      for (const e of F.store?.[a.id]?.events || []) if (e.state === 'DRAFT' && (e.start || '').slice(0, 10) <= today && (e.end || '').slice(0, 10) >= today)
        out.push({ who: 'toi', app: a.id, text: `Event "${e.name}" is still a draft but should have started.` });
      if (named.has(a.id)) continue;
      for (const v of versionsOf(a.id)) if (['WAITING_FOR_REVIEW', 'IN_REVIEW', 'PENDING_DEVELOPER_RELEASE'].includes(v.state) || v.tone === 'bad')
        out.push({ who: v.tone === 'bad' || v.state === 'PENDING_DEVELOPER_RELEASE' ? 'toi' : 'apple', app: a.id, text: `Version ${v.version} ${v.label}.` });
    }
    const st = F.play?.status || {};
    if (F.play && String(st.stats || '').startsWith('error')) out.push({ who: 'google', app: null, text: 'Install and sales reports are not yet open to the service account.' });
    return out;
  }
  const WHO = { toi: 'You', moi: 'Upsideboard', apple: 'Apple', google: 'Google' };
  // Display names for the page types Apple reports (already in English in the Analytics reports).
  const PAGE_FR = { 'Developer page': 'Developer page', 'App version history': 'Version history', 'App privacy': 'App privacy', 'Media view': 'Media view', 'App Store browse': 'App Store browse', 'App Store search': 'App Store search', 'Ratings and reviews': 'Ratings and reviews', 'In-app event': 'In-app event', 'Product page': 'Product page' };
  function todoList(host, items, empty) {
    host.replaceChildren(...(items.length ? items.map((x) => el('li', {},
      el('span', { class: `who ${x.who}`, text: x.date ? dayFmtY(x.date) : WHO[x.who] || x.who }),
      el('span', { class: 't-text' }, x.app ? appLink(x.app) : el('strong', { text: 'Google Play' }), ' ', el('span', { text: x.text })),
      x.date ? el('span', { class: `who ${x.who}`, text: WHO[x.who] || x.who }) : null)) : [el('li', { class: 'empty-row' }, el('span', { class: 'hint', text: empty }))]));
  }

  // Dates the store data sets by itself: when an event shows on the App Store (a draft must be approved before then) and
  // when a product page test ends. They join the hand-kept list (F.calendar), which a self-hosted install may fill.
  function storeDeadlines() {
    const out = [];
    for (const a of F.apps) {
      for (const e of F.store?.[a.id]?.events || []) {
        if (!e.publishStart || ['ARCHIVED', 'PAST'].includes(e.state)) continue;
        const draft = ['DRAFT', 'READY_FOR_REVIEW', 'REJECTED'].includes(e.state);
        out.push({ app: a.id, date: dayOf(e.publishStart), who: draft ? 'toi' : 'apple', text: draft ? `Event "${e.name}" shows on the store: submit it before.` : `Event "${e.name}" shows on the store.` });
      }
      for (const t of F.store?.[a.id]?.tests || []) if (t.end && ['ACCEPTED', 'APPROVED'].includes(t.state)) out.push({ app: a.id, date: dayOf(t.end), who: 'toi', text: `Product page test "${t.name}" ends: pick the winner.` });
    }
    return out;
  }
  // Store metadata Apple refused for the connected key (its role is too narrow): said in the views instead of an empty list.
  const denied = (part) => (F.storeDenied || []).includes(part);
  const DENIED_TEXT = 'Apple refused this to the connected App Store Connect key: its role is too narrow (a Sales and Reports key can\'t read in-app events, custom product pages or product page tests). On Connections, add a key with the App Manager or Admin role.';
  // ---------- the store calendar: a Gantt of what each app has on the App Store ----------
  // Eight weeks from the Monday two weeks back, moved four weeks at a time. One group of rows per app, with, by type:
  // in-app events (the days they show on the store before they start are the lighter lead-in), product page tests (an
  // open edge while they run with no end set), dated releases and notes (F.markers) and hand-kept deadlines
  // (F.calendar). Every date is a local day, like "today". Featuring is not in Apple's API, so it has no row.
  const GT = { shift: 0, scrolled: '', bound: false, info: new WeakMap() };
  const GT_DAYS = 56, GT_STEP = 28, GT_ROW = 34;
  const dayOf = (s) => (!s ? null : /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : localDay(Date.parse(s)));
  const dayN = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
  const mondayOf = (d) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
  const dayFmtY = (s, year, d = dayOf(s)) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: year || d.slice(0, 4) !== localDay(Date.now()).slice(0, 4) ? 'numeric' : undefined, timeZone: 'UTC' });
  const words = (s) => { const t = String(s || '').toLowerCase().replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };
  const EV_STATE = { DRAFT: ['Draft', 'pend'], READY_FOR_REVIEW: ['Ready for review', 'pend'], WAITING_FOR_REVIEW: ['Waiting for review', 'pend'], IN_REVIEW: ['In review', 'pend'], REJECTED: ['Rejected', 'bad'], ACCEPTED: ['Approved', 'ok'], APPROVED: ['Approved', 'ok'], PUBLISHED: ['Published', 'ok'], PAST: ['Ended', 'past'] };
  const TEST_STATE = { PREPARE_FOR_SUBMISSION: ['In preparation', 'pend'], READY_FOR_REVIEW: ['Ready for review', 'pend'], WAITING_FOR_REVIEW: ['Waiting for review', 'pend'], IN_REVIEW: ['In review', 'pend'], REJECTED: ['Rejected', 'bad'], ACCEPTED: ['Running', 'ok'], APPROVED: ['Running', 'ok'], COMPLETED: ['Ended', 'past'], STOPPED: ['Stopped', 'past'] };
  function gtItems(a, today) {
    const S = F.store?.[a.id] || {}, out = [];
    for (const e of S.events || []) {
      if (e.state === 'ARCHIVED' || !e.start) continue;
      const start = dayOf(e.start), to = dayOf(e.end) || start, pub = dayOf(e.publishStart);
      let [status, st] = EV_STATE[e.state] || [words(e.state), 'ok'];
      if (st === 'ok' && to < today) [status, st] = ['Ended', 'past'];
      else if (st === 'ok' && start <= today) status = 'Running';
      out.push({ kind: 'event', type: 'In-app event', name: e.name || 'In-app event', from: pub && pub < start ? pub : start, start, to, status, st, badge: e.badge });
    }
    for (const t of S.tests || []) {
      if (!t.start) continue;
      const start = dayOf(t.start);
      let [status, st] = TEST_STATE[t.state] || [words(t.state), 'ok'], to = dayOf(t.end), open = false;
      if (!to) { if (st === 'ok' && start <= today) { to = today; open = true; } else to = start; }
      else if (st === 'ok' && to < today) [status, st] = ['Ended', 'past'];
      out.push({ kind: 'test', type: 'Product page test', name: t.name || 'Product page test', from: start, start, to, open, status, st, traffic: t.traffic, treatments: t.treatments });
    }
    for (const m of F.markers || []) if (String(m.app) === String(a.id) && m.kind !== 'event' && m.date)
      out.push({ kind: ['version', 'launch', 'rename'].includes(m.kind) ? 'ver' : 'note', ms: true, type: MK[m.kind] || 'Note', name: m.label, from: m.date, start: m.date, to: m.date, st: 'ok' });
    for (const c of F.calendar || []) if (String(c.app) === String(a.id) && c.date)
      out.push({ kind: 'pin', ms: true, type: 'Deadline', name: c.text, from: c.date, start: c.date, to: c.date, st: 'ok', who: c.who });
    return out;
  }
  // What the card under the pointer (or the focus) says about an item.
  function gtTip(ev, n) {
    const x = GT.info.get(n);
    if (!x) return;
    const rows = [{ label: 'App', value: appName(x.app) }, { label: 'Type', value: x.type }];
    if (!x.ms) rows.push({ label: 'Status', value: x.status });
    if (x.ms) rows.push({ label: 'Date', value: dayFmtY(x.start, true) });
    else {
      rows.push({ label: x.kind === 'event' ? 'Runs' : 'Dates', value: x.open ? `From ${dayFmtY(x.start)}` : x.start === x.to ? dayFmtY(x.start) : `${dayFmtY(x.start)} – ${dayFmtY(x.to)}` });
      if (!x.open) { const n = dayN(x.start, x.to) + 1; rows.push({ label: 'Length', value: `${nf.format(n)} day${n > 1 ? 's' : ''}` }); }
    }
    if (x.from < x.start) rows.push({ label: 'On the store from', value: dayFmtY(x.from) });
    if (x.badge) rows.push({ label: 'Badge', value: words(x.badge) });
    if (x.traffic != null) rows.push({ label: 'Traffic', value: `${nf.format(x.traffic)}%` });
    rows.forEach((r) => { r.sw = 'none'; });
    const notes = [];
    if (x.open) notes.push('Still running: Apple has no end date for it.');
    if (x.kind === 'event' && x.st === 'pend' && x.from >= localDay(Date.now())) notes.push(`Submit it before ${dayFmtY(x.from)}, the day it shows on the store.`);
    if (x.st === 'bad') notes.push('Apple rejected it: fix and submit again in App Store Connect.');
    if (x.treatments?.length) notes.push(`Variants: ${x.treatments.join(', ')}`);
    if (x.who && WHO[x.who]) notes.push(`${WHO[x.who]} handles it.`);
    tipShow(ev, x.name, rows, notes);
  }
  function gtBind(host) {
    if (GT.bound) return;
    GT.bound = true;
    const move = (by) => { GT.shift = by == null ? 0 : GT.shift + by; if (by == null) GT.scrolled = ''; calendar(); };
    $('#gt-prev').addEventListener('click', () => move(-1));
    $('#gt-next').addEventListener('click', () => move(1));
    $('#gt-today').addEventListener('click', () => move(null));
    const item = (ev) => ev.target.closest?.('.gt-item');
    host.addEventListener('pointerover', (ev) => { const n = item(ev); if (n) gtTip(ev, n); });
    host.addEventListener('pointermove', (ev) => { const n = item(ev); if (n && ev.pointerType !== 'touch') gtTip(ev, n); });
    host.addEventListener('pointerout', (ev) => { const n = item(ev); if (n && !n.contains(ev.relatedTarget)) tipHide(); });
    host.addEventListener('focusin', (ev) => { const n = item(ev); if (!n) return; const r = n.getBoundingClientRect(); gtTip({ clientX: r.left + Math.min(r.width / 2, 48), clientY: r.top, pointerType: 'focus' }, n); });
    host.addEventListener('focusout', () => tipHide());
  }
  let gtCtx = null;
  function calendar() {
    const today = localDay(Date.now());
    const start = addDays(mondayOf(today), -14 + GT.shift * GT_STEP), end = addDays(start, GT_DAYS - 1);
    const host = $('#cal-lanes');
    gtBind(host);
    $('#gt-range').textContent = `${dayFmtY(start, start.slice(0, 4) !== end.slice(0, 4))} – ${dayFmtY(end, true)}`;
    $('#gt-today').disabled = GT.shift === 0;
    const deniedNow = denied('events') || denied('tests');
    $('#gt-denied').hidden = !deniedNow; $('#gt-denied').textContent = deniedNow ? DENIED_TEXT : '';

    // Sizes: the days share the width; below a readable day they scroll sideways, under the app names that stay put.
    const avail = host.clientWidth || Math.max(320, $('#main').clientWidth - 48);
    const narrow = avail < 640, labelW = narrow ? 128 : 184;
    const dayW = Math.max(narrow ? 28 : 15, Math.floor(((avail - labelW) / GT_DAYS) * 100) / 100), trackW = dayW * GT_DAYS;
    const ti = dayN(start, today), todayIn = ti >= 0 && ti < GT_DAYS;
    gtCtx ??= document.createElement('canvas').getContext('2d');
    gtCtx.font = `600 11px ${getComputedStyle(host).fontFamily}`;
    const textW = (t) => Math.ceil(gtCtx.measureText(t).width);

    // The scale: months over day numbers (every day when there is room, else Mondays), weekends shaded, today marked.
    const months = [], days = [];
    for (let i = 0; i < GT_DAYS;) {
      const d = addDays(start, i), m = d.slice(0, 7);
      let n = 0;
      while (i + n < GT_DAYS && addDays(start, i + n).slice(0, 7) === m) n++;
      const span = el('span', { class: 'gt-month' }, n * dayW < 44 ? null : el('b', { text: new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: n * dayW < 90 ? 'short' : 'long', year: i === 0 || m.endsWith('-01') ? 'numeric' : undefined, timeZone: 'UTC' }) }));
      span.style.cssText = `left:${i * dayW}px;width:${n * dayW}px`;
      months.push(span); i += n;
    }
    for (let i = 0; i < GT_DAYS; i++) {
      const d = addDays(start, i), dow = i % 7; // the window starts on a Monday
      const show = dayW >= 21 || dow === 0 || d === today;
      days.push(el('span', { class: `gt-day${dow >= 5 ? ' we' : ''}${dow === 0 ? ' mon' : ''}${d === today ? ' today' : ''}`, title: d === today ? 'Today' : null }, show ? el('b', { text: String(+d.slice(8)) }) : null));
    }
    const head = el('div', { class: 'gt-head' },
      el('div', { class: 'gt-corner' }, el('span', { text: 'App' })),
      el('div', { class: 'gt-scale', 'aria-hidden': 'true' }, el('div', { class: 'gt-months' }, months), el('div', { class: 'gt-days' }, days)));

    // One group per app: bars and milestones packed on as few rows as they fit, labels inside or beside.
    const groups = [];
    for (const a of scopedApps()) {
      const items = gtItems(a, today).filter((x) => x.to >= start && x.from <= end);
      const nextV = versionsOf(a.id).find((v) => v.tone === 'info' || v.tone === 'bad');
      if (!items.length && !nextV) continue;
      const placed = items.map((x) => {
        const i0 = Math.max(0, dayN(start, x.from)), i1 = Math.min(GT_DAYS - 1, dayN(start, x.to)), tw = textW(x.name);
        if (x.ms) { const left = i0 * dayW + dayW / 2 - 7; return { x, left, w: 14, side: 'out-r', occ: [left, left + 14 + 6 + tw] }; }
        const left = i0 * dayW + 2, w = Math.max(6, (i1 - i0 + 1) * dayW - 4);
        const lead = x.from < x.start ? Math.max(0, Math.min(GT_DAYS, dayN(start, x.start)) - i0) * dayW : 0;
        const room = w - lead - 16;
        let side = 'in', occ = [left, left + w];
        if (tw > room && room < 56) {
          if (left + w + 6 + tw <= trackW) { side = 'out-r'; occ = [left, left + w + 6 + tw]; }
          else if (left - 6 - tw >= 0) { side = 'out-l'; occ = [left - 6 - tw, left + w]; }
        }
        return { x, left, w, lead: Math.min(lead, w), side, occ, clipL: dayN(start, x.from) < 0, clipR: dayN(start, x.to) > GT_DAYS - 1 };
      }).sort((p, q) => p.occ[0] - q.occ[0]);
      const ends = [];
      const track = el('div', { class: 'gt-track' });
      for (const p of placed) {
        let row = ends.findIndex((e) => e + 6 <= p.occ[0]);
        if (row < 0) { row = ends.length; ends.push(p.occ[1]); } else ends[row] = p.occ[1];
        const { x } = p, top = 6 + row * GT_ROW;
        const when = x.ms ? dayFmtY(x.start, true) : x.open ? `from ${dayFmtY(x.start, true)}, still running` : `${dayFmtY(x.start, true)} to ${dayFmtY(x.to, true)}`;
        const n = el('button', {
          type: 'button', class: `gt-item ${x.ms ? 'gt-ms' : 'gt-bar'} k-${x.kind} s-${x.st} ${p.side}${p.clipL ? ' clip-l' : ''}${p.clipR ? ' clip-r' : ''}${x.open ? ' open' : ''}`,
          'aria-label': `${x.type}: ${x.name}, ${appName(a.id)}, ${when}${x.ms ? '' : `, ${x.status.toLowerCase()}`}`,
        });
        n.style.cssText = `left:${p.left}px;width:${p.w}px;top:${top}px${p.lead ? `;--lead:${p.lead}px` : ''}`;
        n.append(el('i', { class: 'gt-fill', 'aria-hidden': 'true' }, p.lead ? el('i', { class: 'gt-lead' }) : null), el('span', { class: 'gt-t', 'aria-hidden': 'true', text: x.name }));
        GT.info.set(n, { ...x, app: a.id });
        track.append(n);
      }
      const h = Math.max(1, ends.length) * GT_ROW + 8;
      track.style.height = `${h}px`;
      if (todayIn) { const t = el('i', { class: 'gt-now', 'aria-hidden': 'true' }); t.style.left = `${ti * dayW + dayW / 2}px`; track.append(t); }
      const chip = nextV ? el('span', { class: `chip-s ${nextV.tone}`, title: `Version ${nextV.version}: ${nextV.label}`, text: `${nextV.version} ${nextV.label}` }) : null;
      groups.push(el('div', { class: 'gt-group', role: 'group', 'aria-label': appName(a.id) }, el('div', { class: 'gt-label' }, appLink(a.id), chip), track));
    }

    const g = el('div', { class: 'gantt' }, head, ...groups);
    g.style.cssText = `--day:${dayW}px;--label:${labelW}px;--track:${trackW}px;--past:${Math.max(0, Math.min(GT_DAYS, ti)) * dayW}px`;
    const empty = groups.length ? null : el('div', { class: 'gt-empty' },
      el('p', { class: 'gt-empty-t', text: `Nothing on the store calendar from ${dayFmtY(start)} to ${dayFmtY(end)}.` }),
      el('p', { class: 'hint', text: deniedNow ? 'The connected key cannot read events or tests, see above.' : 'In-app events, product page tests and releases show here as soon as App Store Connect has them.' }));
    if (empty) { empty.style.width = `${avail}px`; g.classList.add('is-empty'); }
    host.replaceChildren(g, empty || '');
    // When the days scroll sideways, start with today in view (once per window, so a redraw keeps where the person scrolled).
    if (GT.scrolled !== start) { GT.scrolled = start; host.scrollLeft = todayIn && labelW + (ti + 4) * dayW > host.clientWidth ? Math.max(0, (ti - 3) * dayW) : 0; }

    const due = [...(F.calendar || []), ...storeDeadlines()].filter((c) => c.date >= today && (!state.app || String(c.app) === String(state.app)))
      .sort((p, q) => (p.date < q.date ? -1 : 1)).map((c) => ({ ...c, date: dayOf(c.date), who: WHO[c.who] ? c.who : 'moi' }));
    todoList($('#cal-due'), [...todoItems().filter((t) => t.who === 'toi' && (!state.app || String(t.app) === String(state.app))), ...due], 'No deadlines.');
  }

  function retention(r) {
    const c = agg('daily', r.start, r.end), p = agg('daily', r.pStart, r.pEnd);
    const live = analyticsLive('installs');
    kpiStrip($('#kpi-ret'), [
      { label: 'First installs', m: 'installs', cur: c.installs, prev: p.installs, format: fmt.int, na: !live },
      { label: 'Deletions', m: 'deletions', cur: c.deletions, prev: p.deletions, format: fmt.int, na: !live, goodIsUp: false },
      { label: 'Deletions per 100 installs', m: 'deletions', cur: (div(c.deletions, c.installs) ?? 0) * 100, prev: (div(p.deletions, p.installs) ?? 0) * 100, format: fmt.dec, na: !live, goodIsUp: false },
      { label: 'Sessions per active device', m: 'sessions', cur: div(c.sessions, c.activeDevices) ?? 0, prev: div(p.sessions, p.activeDevices) ?? 0, format: fmt.dec, na: !live },
    ]);
    const rows = [...agg('daily', r.start, r.end, (row, i) => row[i.app]).entries()].map(([id, v]) => ({ id, name: appName(id), installs: v.installs, deletions: v.deletions, ratio: div(v.deletions, v.installs), perDevice: div(v.sessions, v.activeDevices), devices: v.activeDevices }))
      .filter((x) => x.installs || x.deletions || x.devices);
    const pctOr = (v) => (v == null ? '—' : pct(v));
    table($('#t-ret-apps'), 'ret-apps', [
      { key: 'name', label: 'App', cell: (x) => appLink(x.id), text: (x) => x.name },
      { key: 'installs', label: 'Installs', num: true, fmt: fmt.int },
      { key: 'deletions', label: 'Deletions', num: true, fmt: fmt.int },
      { key: 'ratio', label: 'Deleted', num: true, fmt: pctOr, cls: (x) => (x.ratio == null ? '' : x.ratio > 0.5 ? 'rate bad' : x.ratio > 0.3 ? 'rate warn' : 'rate ok') },
      { key: 'devices', label: 'Active devices', num: true, fmt: fmt.int },
      { key: 'perDevice', label: 'Sessions per device', num: true, fmt: (v) => (v == null ? '—' : nf1.format(v)) },
    ], rows, { defaultSort: { key: 'installs', dir: -1 }, empty: live ? ['Nothing in this period', 'Apple only counts devices that share their analytics data.'] : NOT_YET });
    const win = (a, b, label) => { const x = agg('daily', a, b); return { label, trials: x.trials, conversions: x.conversions, cancels: x.cancels, refunds: x.refunds, rate: div(x.conversions, x.trials) }; };
    table($('#t-ret-subs'), 'ret-subs', [
      { key: 'label', label: 'Period', cls: () => 'nw' },
      { key: 'trials', label: 'Trials', num: true, fmt: fmt.int },
      { key: 'conversions', label: 'Converted', num: true, fmt: fmt.int },
      { key: 'rate', label: 'Rate', num: true, fmt: pctOr },
      { key: 'cancels', label: 'Cancellations', num: true, fmt: fmt.int },
      { key: 'refunds', label: 'Refunds', num: true, fmt: fmt.int },
    ], [win(r.start, r.end, `${dayFmt(r.start)} – ${dayFmt(r.end)}`), win(r.pStart, r.pEnd, `${dayFmt(r.pStart)} – ${dayFmt(r.pEnd)}`)], { sortable: false });
  }

  // ---------- views ----------
  // ---------- "Since your last visit", at the top of the overview ----------
  // A small snapshot in this browser (ratings, rankings, open opportunities). The one shown against is the snapshot of the
  // previous visit: a visit starts when 6 hours or more have passed since the last snapshot. Downloads and revenue compare
  // the last published day with the day before, whatever the visit.
  const VISIT_KEY = 'ub.visit', VISIT_GAP = 6 * 3600_000;
  let visitPrev; // undefined until read once per page load; null on a first visit
  function visitRead() {
    if (visitPrev !== undefined) return visitPrev;
    let v = null; try { v = JSON.parse(localStorage.getItem(VISIT_KEY) || 'null'); } catch { v = null; }
    visitPrev = !v?.cur ? null : Date.now() - Date.parse(v.cur.at) >= VISIT_GAP ? v.cur : v.base || null;
    return visitPrev;
  }
  function visitWrite(cur) {
    try { localStorage.setItem(VISIT_KEY, JSON.stringify({ base: visitPrev || null, cur: { ...cur, at: new Date().toISOString() } })); } catch { /* private mode */ }
  }
  let sinceLoad = null;
  function sinceBlock() {
    const host = $('#since-list');
    if (!host) return;
    const prev = visitRead();
    if (!opsReady() && !sinceLoad && !OFF.has('keywords')) {
      const done = () => { if (state.view === 'overview') sinceBlock(); };
      sinceLoad = Promise.all([KW || kwTried ? null : loadKeywords(), RK || rkTried ? null : loadRanks()]).then(done, done);
    }
    const apps = scopedApps();
    const tiles = [];
    const tile = (label, value, subNode, view) => {
      const t = el(view ? 'a' : 'div', { class: 'since-i', ...(view ? { href: `#${view}` } : {}) }, el('span', { class: 'since-l', text: label }), el('span', { class: 'since-v', text: value }), el('span', { class: 'since-s' }, subNode));
      if (view) t.addEventListener('click', (ev) => { if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button) return; ev.preventDefault(); go(view, state.app); });
      tiles.push(t);
    };
    const day = (d) => agg('daily', d, d);
    // Downloads and revenue: last published day against the one before.
    const dl = state.os === 'android' ? F.play?.statsUntil : F.latestDownloadsDate;
    if (dl) { const c = day(dl).downloads || 0, p = day(addDays(dl, -1)).downloads || 0; tile(`Downloads, ${dayFmt(dl)}`, fmt.int(c), [delta(c, p), ` vs ${dayFmt(addDays(dl, -1))}`], 'acquisition'); }
    const sd = state.os === 'android' ? F.play?.statsUntil : F.latestSalesDate;
    if (sd && apps.some((a) => a.model !== 'Free')) { const c = allRev(day(sd)), p = allRev(day(addDays(sd, -1))); tile(`Revenue, ${dayFmt(sd)}`, fmt.eur(c), [delta(c, p), ` vs ${dayFmt(addDays(sd, -1))}`], 'revenue'); }
    // Ratings worldwide: new ones since the last visit.
    const ratings = Object.fromEntries(apps.map((a) => [a.id, a.ratingWorld?.count || 0]));
    const rTotal = Object.values(ratings).reduce((t, v) => t + v, 0);
    if (rTotal) {
      const before = prev?.ratings ? apps.reduce((t, a) => t + (prev.ratings[a.id] ?? ratings[a.id]), 0) : null;
      const n = before == null ? null : rTotal - before;
      tile('Ratings', n == null ? fmt.int(rTotal) : `${n > 0 ? '+' : ''}${fmt.int(n)}`, n == null ? 'worldwide, all your apps' : `new since your last visit, ${fmt.int(rTotal)} in all`, 'apps');
    }
    // Rankings: tracked terms that moved since the last visit (or since the day before on a first visit).
    let ranks = null;
    if (RK?.rows) {
      const rows = RK.rows.filter((x) => x.tracked && x.ranks?.length && apps.some((a) => String(a.id) === String(x.appId)));
      ranks = Object.fromEntries(rows.map((x) => [rkKey(x), x.ranks[x.ranks.length - 1][1]]));
      const moves = rows.map((x) => {
        const cur = x.ranks[x.ranks.length - 1][1];
        const was = prev?.ranks ? (rkKey(x) in prev.ranks ? prev.ranks[rkKey(x)] : cur) : x.ranks.length > 1 ? x.ranks[x.ranks.length - 2][1] : cur;
        return { x, cur, was, gain: rkEff(was) - rkEff(cur) };
      }).filter((m) => m.gain);
      const up = moves.filter((m) => m.gain > 0).length, down = moves.length - up;
      const best = [...moves].sort((a, b) => Math.abs(b.gain) - Math.abs(a.gain))[0];
      const rk = (v) => (v > 0 ? `#${nf.format(v)}` : `outside the top ${nf.format(rkDepth())}`);
      if (rows.length) tile('Rankings', moves.length ? `${nf.format(up)} up, ${nf.format(down)} down` : 'No change',
        best ? `"${best.x.term}" ${rk(best.was)} to ${rk(best.cur)}` : `${nf.format(rows.length)} tracked term${rows.length !== 1 ? 's' : ''}${prev?.ranks ? ' since your last visit' : ' since the day before'}`, 'keywords');
    }
    // Opportunities: open ones, and how many are new.
    let ops = null;
    if (opsReady() && !OFF.has('opportunities')) {
      const o = opsNow(range());
      ops = o.open.map(opKey);
      const opsDays = Math.round((Date.parse(range().end) - Date.parse(range().start)) / 864e5) + 1;
      const fresh = prev?.ops && prev.opsDays === opsDays ? ops.filter((k) => !prev.ops.includes(k)).length : null;
      const hi = o.open.filter((x) => x.impact === 'high').length;
      tile('Opportunities', `${fmt.int(o.open.length)} open`, fresh ? `${nf.format(fresh)} new since your last visit${hi ? `, ${nf.format(hi)} high impact` : ''}` : hi ? `${nf.format(hi)} high impact` : 'none high impact', 'opportunities');
    }
    host.replaceChildren(...tiles);
    $('#since').hidden = !tiles.length;
    $('#since-hint').textContent = prev ? `Compared with your last visit, ${timeFmt(prev.at)}. Downloads and revenue: the last day Apple published.` : 'First visit on this browser: compared with the day before.';
    // Only the full picture is remembered (all apps), so a visit scoped to one app does not hide the others' news.
    const opsDays = Math.round((Date.parse(range().end) - Date.parse(range().start)) / 864e5) + 1;
    if (!state.app && opsReady()) visitWrite({ ratings, ranks: ranks || prev?.ranks || null, ops: ops || prev?.ops || null, opsDays: ops ? opsDays : prev?.opsDays ?? null });
  }

  function overview(r) {
    sinceBlock();
    todoList($('#todo-list'), todoItems().filter((t) => !state.app || String(t.app) === String(state.app) || !t.app), 'Nothing is waiting right now.');
    const c = agg('daily', r.start, r.end), p = agg('daily', r.pStart, r.pEnd);
    const live = analyticsLive();
    const s = (m) => series(m, r.start, r.end).map((d) => d.v);
    kpiStrip($('#kpi-overview'), [
      { label: 'Impressions', m: 'impressions', cur: shown(c, 'impressions'), prev: shown(p, 'impressions'), format: fmt.int, na: !live, spark: s(android() ? 'impressions' : 'impressionsTotal') },
      { label: 'Product page views', m: 'pageViews', cur: shown(c, 'pageViews'), prev: shown(p, 'pageViews'), format: fmt.int, na: !live, spark: s(android() ? 'pageViews' : 'pageViewsTotal') },
      { label: 'Downloads', m: 'downloads', cur: c.downloads, prev: p.downloads, format: fmt.int, spark: s('downloads') },
      { label: 'Sessions', m: 'sessions', cur: c.sessions, prev: p.sessions, format: fmt.int, na: !live, spark: s('sessions') },
      { label: 'Trials', m: 'trials', cur: c.trials, prev: p.trials, format: fmt.int, spark: s('trials') },
      { label: 'Revenue', m: 'revenue', cur: allRev(c), prev: allRev(p), format: fmt.eur, spark: s(revMetric()), note: adsNote(c) },
    ]);

    // Funnel
    const steps = [
      { k: 'impressions', l: 'Impressions', v: c.impressions, bench: null },
      { k: 'pageViews', l: 'Product page views', v: c.pageViews, bench: 'tap' },
      { k: 'downloads', l: 'Downloads', v: c.downloads, bench: 'page' },
      { k: 'trials', l: 'Trials', v: c.trials, bench: 'trial' },
      { k: 'conversions', l: 'Paid', v: c.conversions, bench: 'paid' },
    ];
    const max = Math.max(1, ...steps.map((x) => x.v));
    const host = $('#funnel-chart');
    host.replaceChildren(...steps.map((st, j) => {
      const prevV = j ? steps[j - 1].v : null;
      // Trials over the downloads of the days that have sales figures: the same window on both sides.
      const den = st.k === 'trials' ? c.salesDownloads : prevV;
      const rate = j && den > 0 ? (st.k === 'pageViews' ? iosOnly(c, 'pageViews') : st.k === 'downloads' ? c.viewDownloads : st.v) / den : null;
      const waiting = j < 2 && (!live || usageNone(st.k));
      const h = waiting ? 0 : st.v / max;
      const col = el('div', { class: 'f-col', role: 'img', 'aria-label': `${st.l}: ${waiting ? 'pending' : nf.format(st.v)}${rate != null ? `, ${pct(rate)} of the previous step` : ''}` });
      const fill = el('div', { class: `f-fill${st.v === 0 ? ' muted' : ''}` });
      fill.style.setProperty('--part', Math.max(h, st.v ? 0.012 : 0));
      col.append(fill);
      if (rate != null && !(waiting || (j === 2 && (!live || usageNone('pageViews'))))) col.append(el('span', { class: `f-rate ${st.bench ? rateCls(rate, st.bench).replace('rate ', '') : ''}`, text: pct(rate) }));
      return el('div', { class: 'f-step' }, el('span', { class: 'f-val', text: waiting ? '—' : nf.format(st.v) }), col, el('span', { class: 'f-lab', text: st.l }));
    }));
    $('#funnel-hint').textContent = live ? 'The rate on each column is the share of the previous step.' : 'Impressions and product page views arrive with the Apple Analytics reports.';

    // Actions
    const ins = insights(r);
    const list = $('#actions-list');
    const aPages = Math.max(1, Math.ceil(ins.length / ACTIONS_PER_PAGE)), aPage = Math.min(state.page.actions || 0, aPages - 1);
    if (!ins.length) list.replaceChildren(el('li', {}, el('span', { class: 'prio info', text: 'None' }), el('span', { class: 'a-text', text: 'No notable change in this period.' })));
    else list.replaceChildren(...ins.slice(aPage * ACTIONS_PER_PAGE, (aPage + 1) * ACTIONS_PER_PAGE).map((x) => {
      const id = x.appId ?? F.apps.find((a) => a.name === x.app)?.id;
      return el('li', {}, el('span', { class: `prio ${x.level}`, text: PRIO[x.level] }), el('span', { class: 'a-head' }, id != null ? appTag(id, x.app) : x.app, `, ${x.stage.toLowerCase()}`), el('span', { class: 'a-text', text: x.text }));
    }));
    listPager(list, 'actions', aPage, aPages, ins.length, ACTIONS_PER_PAGE, () => overview(r));

    // Trend
    $$('#trend-metric button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.m === state.metric)));
    const tm = state.metric === 'revenue' ? revMetric() : state.metric;
    const cur = series(tm, r.start, r.end), prev = series(tm, r.pStart, r.pEnd);
    const label = $(`#trend-metric button[data-m="${state.metric}"]`)?.textContent || '';
    if (chartGap($('#trend-chart'), state.metric)) { /* the reason is drawn */ }
    else if (['impressions', 'sessions'].includes(state.metric) && !live) emptyState($('#trend-chart'), ...NOT_YET);
    else lineChart($('#trend-chart'), cur, prev, { money: state.metric === 'revenue', label, markers: onChart(periodMarkers(r.start, r.end)) });
    markerList($('#trend-markers'), periodMarkers(r.start, r.end), !state.app);

    appsTable($('#t-apps-mini'), r, true);
  }

  function appsTable(host, r, mini) {
    // The full list (Apps view) shows every app whatever the header says: the chosen one is only marked.
    const rows = (mini ? scopedApps() : F.apps).map((a) => {
      const was = state.app; state.app = a.id;
      const c = agg('daily', r.start, r.end), p = agg('daily', r.pStart, r.pEnd);
      const sp = series('downloads', r.start, r.end).map((d) => d.v);
      state.app = was;
      const us = a.ratings?.us, fr = a.ratings?.fr;
      return { id: a.id, name: a.name, model: a.model, downloads: c.downloads, dPrev: p.downloads, change: p.downloads ? c.downloads / p.downloads - 1 : null, revenue: c.revenue, adRevenue: c.adRevenue || 0, trials: c.trials, sessions: c.sessions, crashes: c.crashes, crashRate: div(iosOnly(c, 'crashes'), c.sessions), subscribers: a.subscribers, activeTrials: a.activeTrials, version: us?.version || fr?.version || '—', rUS: us?.count ? us.rating : null, rUSn: us?.count || 0, rFR: fr?.count ? fr.rating : null, rFRn: fr?.count || 0, rW: a.ratingWorld?.count ? a.ratingWorld.rating : null, rWn: a.ratingWorld?.count || 0, spark: sp };
    });
    const storeCol = { key: 'store', label: 'App Store', m: 'store', cell: (x) => storeChip(x.id), sortable: false };
    const playCol = { key: 'android', label: 'Google Play', cell: (x) => el('span', { class: `chip-s ${onPlay(x.id) ? 'ok' : 'muted'}`, text: onPlay(x.id) ? 'live' : '—' }), sortable: false };
    const cols = [
      { key: 'name', label: 'App', cell: (x) => appLink(x.id, !mini && state.app === x.id ? 'Selected in the header' : undefined) },
      ...(mini ? [android() ? playCol : storeCol] : []),
      { key: 'downloads', label: 'Downloads', num: true, fmt: fmt.int },
      { key: 'change', label: 'vs previous period', num: true, cell: (x) => (x.change == null ? document.createTextNode(x.downloads ? 'new' : '—') : delta(x.downloads, x.dPrev)) },
      { key: 'spark', label: 'Trend', cell: (x) => spark(x.spark, { w: 96, h: 24 }) },
      { key: 'trials', label: 'Trials', num: true, fmt: fmt.int },
      { key: 'revenue', label: hasAds() ? 'Store revenue' : 'Revenue', num: true, fmt: fmt.eur },
      ...(hasAds() && !mini ? [{ key: 'adRevenue', label: 'Ad revenue', m: 'adRevenue', num: true, fmt: fmt.eur }] : []),
      ...(mini ? [] : [{ key: 'rW', label: 'Rating worldwide', m: 'rating', num: true, fmt: (v, x) => `${nf1.format(v)} (${nf.format(x.rWn)})` }, { key: 'rUS', label: 'Rating US', m: 'rating', num: true, fmt: (v, x) => `${nf1.format(v)} (${nf.format(x.rUSn)})` }, { key: 'rFR', label: 'Rating FR', m: 'rating', num: true, fmt: (v, x) => `${nf1.format(v)} (${nf.format(x.rFRn)})` }]),
      ...(mini ? [] : [{ key: 'sessions', label: 'Sessions', num: true, fmt: (v) => (analyticsLive() ? nf.format(v) : '—') }, { key: 'crashes', label: 'Crashes', num: true, cell: (x) => document.createTextNode(analyticsLive() || android() ? (x.crashes ? `${nf.format(x.crashes)}${x.crashRate != null ? ` (${nf1.format(x.crashRate * 1000)} ‰)` : ''}` : '0') : '—') }, { key: 'subscribers', label: 'Subscribers', m: 'subscribers', num: true, fmt: fmt.int }, { key: 'activeTrials', label: 'Active trials', m: 'subscribers', num: true, fmt: fmt.int }]),
      // Figures first, so Downloads, Trend and Revenue show without scrolling; the model and the store states close the row.
      ...(mini ? [] : [{ key: 'model', label: 'Model' }, storeCol, playCol]),
    ];
    if (!mini) {
      // Worldwide total over every app, next to the table.
      const n = F.apps.reduce((t, a) => t + (a.ratingWorld?.count || 0), 0);
      const sum = F.apps.reduce((t, a) => t + (a.ratingWorld?.count || 0) * (a.ratingWorld?.rating || 0), 0);
      const partial = F.apps.some((a) => a.ratingWorld?.partial);
      $('#apps-ratings-total').textContent = n ? `Ratings worldwide, all apps: ${nf.format(n)}, average ${nf1.format(sum / n)} ★${partial ? ' (some countries did not respond)' : ''}.` : '';
    }
    table(host, mini ? 'apps-mini' : 'apps', cols, rows, { defaultSort: { key: 'downloads', dir: -1 }, pageSize: mini ? 5 : 10, search: !mini });
  }

  function acquisition(r) {
    const c = agg('daily', r.start, r.end), p = agg('daily', r.pStart, r.pEnd);
    const live = analyticsLive('impressions');
    kpiStrip($('#kpi-acq'), [
      { label: 'Impressions', m: 'impressions', cur: shown(c, 'impressions'), prev: shown(p, 'impressions'), format: fmt.int, na: !live },
      { label: 'Product page views', m: 'pageViews', cur: shown(c, 'pageViews'), prev: shown(p, 'pageViews'), format: fmt.int, na: !live },
      { label: 'Product page open rate', m: 'impressions', cur: div(iosOnly(c, 'pageViews'), c.impressions) ?? 0, prev: div(iosOnly(p, 'pageViews'), p.impressions) ?? 0, na: !live, format: fmt.pct },
      { label: 'Product page conversion', m: 'pageViews', cur: div(c.viewDownloads, c.pageViews) ?? 0, prev: div(p.viewDownloads, p.pageViews) ?? 0, format: fmt.pct, na: !live },
      { label: 'Downloads', m: 'downloads', cur: c.downloads, prev: p.downloads, format: fmt.int },
      { label: 'Redownloads', m: 'redownloads', cur: c.redownloads, prev: p.redownloads, format: fmt.int },
    ]);
    const src = [...agg('bySource', r.start, r.end, (row, i) => row[i.source]).entries()].map(([k, v]) => ({ name: k, ...withShown(v), tap: div(iosOnly(v, 'pageViews'), v.impressions), conv: div(v.viewDownloads, v.pageViews) }));
    const shareKey = android() ? 'downloads' : 'impTot';
    const maxImp = Math.max(0, ...src.map((x) => x[shareKey]));
    table($('#t-sources'), 'sources', [
      { key: 'name', label: 'Source', cell: (x) => el('span', { class: 'name', text: x.name }) },
      { key: 'impTot', m: 'impressions', label: 'Impressions', num: true, fmt: fmt.int },
      { key: 'share', label: 'Share', cell: (x) => minibar(x[shareKey], maxImp) },
      { key: 'pageViews', label: 'Views', num: true, fmt: fmt.int },
      { key: 'downloads', label: 'Downloads', num: true, fmt: fmt.int },
      { key: 'conv', label: 'Page → download', num: true, fmt: (v) => pct(v), cls: (x) => rateCls(x.conv, 'page') },
    ], src, { defaultSort: { key: shareKey, dir: -1 }, empty: live ? undefined : NOT_YET });
    const pages = [...agg('byPage', r.start, r.end, (row, i) => row[i.pageType]).entries()].map(([k, v]) => ({ name: k, ...withShown(v), conv: div(v.viewDownloads, v.pageViews) }));
    table($('#t-pages'), 'pages', [
      { key: 'name', label: 'Page type', cell: (x) => el('span', { class: 'name', text: PAGE_FR[x.name] || x.name }), text: (x) => PAGE_FR[x.name] || x.name },
      { key: 'impTot', m: 'impressions', label: 'Impressions', num: true, fmt: fmt.int },
      { key: 'pvTot', m: 'pageViews', label: 'Views', num: true, fmt: fmt.int },
      { key: 'downloads', label: 'Downloads', num: true, fmt: fmt.int },
      { key: 'conv', label: 'Conversion', num: true, fmt: (v) => pct(v), cls: (x) => rateCls(x.conv, 'page') },
    ], pages, { empty: live ? undefined : NOT_YET });
    const refs = [...agg('byReferrer', r.start, r.end, (row, i) => `${row[i.source]}\u0001${row[i.referrer]}`).entries()].map(([k, v]) => { const [s, n] = k.split('\u0001'); return { name: n, source: s, ...v }; });
    table($('#t-referrers'), 'refs', [
      { key: 'name', label: 'Referrer', cell: (x) => { const own = F.apps.find((a) => a.name === x.name); return own ? appLink(own.id, x.source) : el('span', {}, el('span', { class: 'name', text: x.name }), el('br'), el('span', { class: 'sub', text: x.source })); }, text: (x) => `${x.name} ${x.source}` },
      { key: 'downloads', label: 'Downloads', num: true, fmt: fmt.int },
    ], refs, { empty: live ? ['No referrers in this period', 'Apple only names a referring app or website above a small download threshold.'] : NOT_YET });
    const dev = [...agg('byDevice', r.start, r.end, (row, i) => row[i.device]).entries()].map(([k, v]) => ({ name: k, ...v }));
    const maxD = Math.max(0, ...dev.map((x) => x.downloads));
    table($('#t-devices'), 'devices', [
      { key: 'name', label: 'Device', cell: (x) => el('span', { class: 'name', text: x.name }) },
      { key: 'downloads', label: 'Downloads', num: true, fmt: fmt.int },
      { key: 'share', label: 'Share', cell: (x) => minibar(x.downloads, maxD) },
      { key: 'sessions', label: 'Sessions', num: true, fmt: (v) => (analyticsLive('sessions') ? nf.format(v) : '—') },
    ], dev);
  }

  function engagement(r) {
    const c = agg('daily', r.start, r.end), p = agg('daily', r.pStart, r.pEnd);
    const live = analyticsLive();
    const days = Math.max(1, r.days - (android() ? 0 : usageCut.sessions?.days || 0));
    kpiStrip($('#kpi-eng'), [
      { label: 'Sessions', m: 'sessions', cur: c.sessions, prev: p.sessions, format: fmt.int, na: !live },
      { label: 'Active devices per day', m: 'activeDevices', cur: c.activeDevices / days, prev: p.activeDevices / days, format: fmt.dec, na: !live },
      { label: 'Average session length', m: 'sessions', cur: div(c.sessionSeconds, c.sessions) ?? 0, prev: div(p.sessionSeconds, p.sessions) ?? 0, format: fmt.dur, na: !live },
      { label: 'Installs', m: 'installs', cur: c.installs, prev: p.installs, format: fmt.int, na: !live },
      { label: 'Deletions', m: 'deletions', cur: c.deletions, prev: p.deletions, format: fmt.int, na: !live, goodIsUp: false },
      { label: 'Crashes', m: 'crashes', cur: c.crashes, prev: p.crashes, format: fmt.int, na: !live, goodIsUp: false },
    ]);
    if (android()) {
      chartGap($('#eng-chart'), 'sessions');
      if (!chartGap($('#inst-chart'), 'installs')) dualBars($('#inst-chart'), series('installs', r.start, r.end), series('deletions', r.start, r.end), 'Installs', 'Deletions');
    } else if (!live) { emptyState($('#eng-chart'), ...NOT_YET); emptyState($('#inst-chart'), ...NOT_YET); }
    else {
      lineChart($('#eng-chart'), series('sessions', r.start, r.end), series('sessions', r.pStart, r.pEnd), { label: 'Sessions', markers: onChart(periodMarkers(r.start, r.end)) });
      if (usageNone('installs')) emptyState($('#inst-chart'), ...NOT_YET);
      else dualBars($('#inst-chart'), series('installs', r.start, r.end), series('deletions', r.start, r.end), 'Installs', 'Deletions');
    }
    const ver = [...agg('byVersion', r.start, r.end, (row, i) => `${row[i.app]}\u0001${row[i.version]}`).entries()].map(([k, v]) => { const [a, n] = k.split('\u0001'); return { name: state.app ? n : `${appName(a)} ${n}`, appId: a, version: n, ...v, rate: div(iosOnly(v, 'crashes'), v.sessions) }; });
    table($('#t-versions'), 'versions', [
      { key: 'name', label: 'Version', cell: (x) => (state.app ? el('span', { class: 'name', text: x.name }) : appLink(x.appId, `Version ${x.version}`)), text: (x) => x.name },
      { key: 'sessions', label: 'Sessions', num: true, fmt: fmt.int },
      { key: 'crashes', label: 'Crashes', num: true, fmt: fmt.int },
      { key: 'rate', label: 'Per 1,000 sessions', num: true, fmt: (v) => (v == null ? '—' : nf1.format(v * 1000)), cls: (x) => (x.rate == null ? '' : x.rate > 0.01 ? 'rate bad' : x.rate > 0.002 ? 'rate warn' : 'rate ok') },
    ], ver, { pager: 'always', empty: live ? undefined : NOT_YET });
  }

  function crashes(r) {
    const live = analyticsLive('crashes');
    const c = agg('daily', r.start, r.end), p = agg('daily', r.pStart, r.pEnd);
    const rate = (x) => div(iosOnly(x, 'crashes'), x.sessions);
    const per1k = (v) => (v == null ? '—' : nf1.format(v * 1000));
    const rateCls = (x) => (x.rate == null ? '' : x.rate > 0.01 ? 'rate bad' : x.rate > 0.002 ? 'rate warn' : 'rate ok');
    const byKey = (name, a, b, key) => [...agg(name, a, b, key).entries()].map(([k, v]) => ({ k, ...v, rate: rate(v) }));
    const apps = byKey('daily', r.start, r.end, (row, i) => row[i.app]).map((x) => ({ ...x, id: x.k, name: appName(x.k) }));
    const hit = (rows) => rows.filter((x) => x.crashes > 0).length;
    kpiStrip($('#kpi-crash'), [
      { label: 'Crashes', m: 'crashes', cur: c.crashes, prev: p.crashes, format: fmt.int, na: !live, goodIsUp: false },
      { label: 'Per 1,000 sessions', m: 'sessions', cur: (rate(c) ?? 0) * 1000, prev: (rate(p) ?? 0) * 1000, format: fmt.dec, na: !live, goodIsUp: false },
      { label: 'Apps affected', m: 'crashes', cur: hit(apps), prev: hit(byKey('daily', r.pStart, r.pEnd, (row, i) => row[i.app])), format: fmt.int, na: !live, goodIsUp: false },
    ]);
    if (chartGap($('#crash-chart'), 'crashes')) { /* the reason is drawn */ }
    else if (!live && !android()) emptyState($('#crash-chart'), ...NOT_YET);
    else lineChart($('#crash-chart'), series('crashes', r.start, r.end), series('crashes', r.pStart, r.pEnd), { label: 'Crashes', markers: onChart(periodMarkers(r.start, r.end)) });
    $('#crash-src').textContent = F.crashesSeededUntil && !android() ? `Collected from App Store Connect (web) up to ${longDay(F.crashesSeededUntil)}: the "App Crashes" report of the Apple API returns nothing for these apps.` : '';
    const none = android() ? ['No crashes in this period', 'Google Play only counts crashes from devices that share their diagnostics.'] : live ? ['No crashes in this period', 'Apple only counts devices that share their analytics data.'] : NOT_YET;
    const nums = [
      { key: 'sessions', label: 'Sessions', num: true, fmt: fmt.int },
      { key: 'crashes', label: 'Crashes', num: true, fmt: fmt.int },
      { key: 'rate', label: 'Per 1,000 sessions', num: true, fmt: per1k, cls: rateCls },
    ];
    table($('#t-crash-apps'), 'crash-apps', [{ key: 'name', label: 'App', cell: (x) => appLink(x.id), text: (x) => x.name }, ...nums], apps, { defaultSort: { key: 'crashes', dir: -1 }, empty: none });
    const ver = byKey('byVersion', r.start, r.end, (row, i) => `${row[i.app]}\u0001${row[i.version]}`).map((x) => { const [a, n] = x.k.split('\u0001'); return { ...x, appId: a, version: n, name: state.app ? n : `${appName(a)} ${n}` }; });
    table($('#t-crash-versions'), 'crash-versions', [{ key: 'name', label: 'Version', cell: (x) => (state.app ? el('span', { class: 'name', text: x.name }) : appLink(x.appId, `Version ${x.version}`)), text: (x) => x.name }, ...nums], ver, { defaultSort: { key: 'crashes', dir: -1 }, pager: 'always', empty: none });
    const dev = byKey('byDevice', r.start, r.end, (row, i) => row[i.device]).map((x) => ({ ...x, name: x.k }));
    table($('#t-crash-devices'), 'crash-devices', [{ key: 'name', label: 'Device', cell: (x) => el('span', { class: 'name', text: x.name }) }, ...nums], dev, { defaultSort: { key: 'crashes', dir: -1 }, empty: none });
    const ISSUE = { fixed: ['Fixed', 'ok'], watch: ['To check', 'info'], open: ['Open', 'bad'] };
    table($('#t-crash-issues'), 'crash-issues', [
      { key: 'cause', label: 'Cause' },
      { key: 'app', label: 'App', cell: (x) => appLink(x.app), text: (x) => appName(x.app) },
      { key: 'reports', label: 'Reports', num: true, fmt: fmt.int },
      { key: 'versions', label: 'Versions' },
      { key: 'state', label: 'Status', cell: (x) => el('span', { class: `chip-s ${ISSUE[x.state]?.[1] || 'muted'}`, text: x.note || ISSUE[x.state]?.[0] || x.state }) },
    ], (F.issues || []).filter((x) => !state.app || String(x.app) === String(state.app)), { defaultSort: { key: 'reports', dir: -1 }, empty: ['No causes recorded', 'Causes come from Xcode Organizer reports, once read.'] });
    // Android: Play Vitals rates (share of daily users hit), averaged over the period weighted by users, and Play's crash and ANR counts.
    const vit = $('#crash-vitals');
    vit.hidden = !F.play || state.os === 'ios';
    if (!vit.hidden) {
      const per = new Map();
      for (const name of ['p:vitals', 'p:daily']) {
        const t = T[name]; if (!t) continue;
        for (const row of t.rows) {
          const i = t.idx, d = row[i.date], id = row[i.app];
          if (d < r.start || d > r.end || (state.app && id !== state.app)) continue;
          const o = per.get(id) || { id, name: appName(id), users: 0, cw: 0, aw: 0, crashes: 0, anrs: 0 };
          if (name === 'p:vitals') { o.users += row[i.users]; o.cw += row[i.crashRate] * row[i.users]; o.aw += row[i.anrRate] * row[i.users]; }
          else { o.crashes += row[i.crashes]; o.anrs += row[i.anrs]; }
          per.set(id, o);
        }
      }
      const rows = [...per.values()].map((o) => ({ ...o, crashRate: o.users ? o.cw / o.users : null, anrRate: o.users ? o.aw / o.users : null }));
      const pct = (v) => (v == null ? '—' : `${(v * 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`);
      const cls = (lim, v) => (v == null ? '' : v > lim ? 'rate bad' : v > lim / 2 ? 'rate warn' : 'rate ok');
      table($('#t-crash-vitals'), 'crash-vitals', [
        { key: 'name', label: 'App', cell: (x) => appLink(x.id), text: (x) => x.name },
        { key: 'crashes', label: 'Crashes', num: true, fmt: fmt.int },
        { key: 'anrs', label: 'ANR', num: true, fmt: fmt.int },
        { key: 'crashRate', label: 'Crash rate', num: true, fmt: pct, cls: (x) => cls(0.0109, x.crashRate) },
        { key: 'anrRate', label: 'ANR rate', num: true, fmt: pct, cls: (x) => cls(0.0047, x.anrRate) },
      ], rows, { defaultSort: { key: 'crashes', dir: -1 }, playEmpty: false, empty: ['Nothing from Google Play in this period', String(F.play?.status?.stats || '').startsWith('error') ? 'Play reports are not accessible yet: the service account lacks the "bulk reports" permission.' : 'Google only publishes these figures above a minimum number of users.'] });
    }
  }

  function revenue(r) {
    const c = agg('daily', r.start, r.end), p = agg('daily', r.pStart, r.pEnd);
    const apps = scopedApps();
    const subs = apps.reduce((s, a) => s + (a.subscribers || 0), 0), act = apps.reduce((s, a) => s + (a.activeTrials || 0), 0);
    kpiStrip($('#kpi-rev'), [
      { label: hasAds() ? 'Store revenue' : 'Revenue', m: 'revenue', cur: c.revenue, prev: p.revenue, format: fmt.eur },
      { label: 'Purchases', m: 'purchases', cur: c.purchases, prev: p.purchases, format: fmt.int },
      { label: 'Trials started', m: 'trials', cur: c.trials, prev: p.trials, format: fmt.int },
      { label: 'Paid conversions', m: 'conversions', cur: c.conversions, prev: p.conversions, format: fmt.int },
      { label: 'Cancellations', m: 'cancels', cur: c.cancels, prev: p.cancels, format: fmt.int, goodIsUp: false },
      { label: 'Revenue per download', m: 'revenue', cur: div(c.revenue, c.salesDownloads) ?? 0, prev: div(p.revenue, p.salesDownloads) ?? 0, format: fmt.eur },
    ]);
    if (!chartGap($('#rev-chart'), 'revenue')) lineChart($('#rev-chart'), series('revenue', r.start, r.end), series('revenue', r.pStart, r.pEnd), { money: true, label: 'Revenue', markers: onChart(periodMarkers(r.start, r.end)) });
    const prods = [...agg('byProduct', r.start, r.end, (row, i) => `${row[i.app]}\u0001${row[i.product]}`).entries()].map(([k, v]) => { const [a, n] = k.split('\u0001'); return { name: n, app: appName(a), appId: a, ...v }; });
    table($('#t-products'), 'products', [
      { key: 'name', label: 'Product', cell: (x) => el('span', {}, el('span', { class: 'name', text: x.name }), el('br'), el('span', { class: 'sub' }, appTag(x.appId))), text: (x) => `${x.name} ${x.app}` },
      { key: 'purchases', label: 'Purchases', num: true, fmt: fmt.int },
      { key: 'revenue', label: 'Revenue', num: true, fmt: fmt.eur },
    ], prods, { empty: ['No purchases in this period', 'Sales and renewals show up here the next day.'] });
    table($('#t-subs'), 'subs', [
      { key: 'name', label: 'App', cell: (x) => appLink(x.id), text: (x) => x.name },
      { key: 'subscribers', label: 'Paid subscribers', num: true, fmt: fmt.int },
      { key: 'activeTrials', label: 'Active trials', num: true, fmt: fmt.int },
    ], apps.filter((a) => a.model === 'Subscription').map((a) => ({ id: a.id, name: a.name, subscribers: a.subscribers, activeTrials: a.activeTrials })), { empty: ['No subscription apps', 'Choose "All apps".'] });
    adsPanel(r, c, p);
  }

  // AdMob: ad revenue, impressions, eCPM (revenue per 1,000 impressions) and fill rate (requests that got an ad).
  function adsPanel(r, c, p) {
    const box = $('#earn-panel');
    box.hidden = !hasAds();
    // AdMob can be connected here and isn't: one button, straight to Google's screen.
    $('#earn-offer').hidden = hasAds() || !F.admobOffer;
    if (!hasAds()) return;
    const ecpm = (x) => div((x.adRevenue || 0) * 1000, x.adImpressions) ?? 0;
    const fill = (x) => div(x.adMatched, x.adRequests) ?? 0;
    kpiStrip($('#kpi-earn'), [
      { label: 'Ad revenue', m: 'adRevenue', cur: c.adRevenue, prev: p.adRevenue, format: fmt.eur },
      { label: 'Total revenue', m: 'adRevenue', cur: allRev(c), prev: allRev(p), format: fmt.eur, note: 'store and ads' },
      { label: 'Ad impressions', m: 'adImpressions', cur: c.adImpressions, prev: p.adImpressions, format: fmt.int },
      { label: 'eCPM', m: 'adRevenue', cur: ecpm(c), prev: ecpm(p), format: fmt.eur },
      { label: 'Fill rate', m: 'adRequests', cur: fill(c), prev: fill(p), format: fmt.pct },
      { label: 'Ad clicks', m: 'adClicks', cur: c.adClicks, prev: p.adClicks, format: fmt.int },
    ]);
    lineChart($('#earn-chart'), series('adRevenue', r.start, r.end), series('adRevenue', r.pStart, r.pEnd), { money: true, label: 'Ad revenue' });
    const rows = [...agg('daily', r.start, r.end, (row, i) => row[i.app]).entries()].filter(([, v]) => v.adImpressions || v.adRevenue)
      .map(([id, v]) => ({ id, name: appName(id), adRevenue: v.adRevenue, adImpressions: v.adImpressions, ecpm: ecpm(v), fill: fill(v), share: div(v.adRevenue, allRev(v)) }));
    table($('#t-earn'), 'earn', [
      { key: 'name', label: 'App', cell: (x) => appLink(x.id), text: (x) => x.name },
      { key: 'adRevenue', label: 'Ad revenue', num: true, fmt: fmt.eur },
      { key: 'adImpressions', label: 'Impressions', num: true, fmt: fmt.int },
      { key: 'ecpm', label: 'eCPM', num: true, fmt: fmt.eur },
      { key: 'fill', label: 'Fill rate', num: true, fmt: (v) => pct(v) },
      { key: 'share', label: 'Share of its revenue', num: true, fmt: (v) => (v == null ? '—' : pct(v)) },
    ], rows, { defaultSort: { key: 'adRevenue', dir: -1 }, empty: ['No ad revenue in this period', 'AdMob publishes a day the next morning.'] });
    const un = F.admob?.unlinked || [];
    $('#earn-hint').textContent = [
      F.admob?.until ? `Up to ${longDay(F.admob.until)}.` : 'Waiting for the first AdMob report.',
      F.admob?.byName?.length ? `Matched by name (not linked to a store in AdMob): ${F.admob.byName.map((x) => `${x.name} (${x.platform === 'ANDROID' ? 'Android' : 'iOS'}) as ${appName(x.app)}`).join(', ')}.` : '',
      un.length ? `Not counted: ${un.map((x) => `${x.name} (${x.platform === 'ANDROID' ? 'Android' : 'iOS'})`).join(', ')}. ${un.some((x) => !x.linked) ? 'Link these apps to their store in AdMob (Apps, App settings) so their earnings show here.' : 'These apps are not in this dashboard.'}` : '',
      F.admob?.stale ? 'AdMob could not be read at the last sync: these are the last figures received.' : '',
    ].filter(Boolean).join(' ');
  }

  function countries(r) {
    drawGlobe(r);
    const live = analyticsLive();
    const rows = [...agg('byCountry', r.start, r.end, (row, i) => row[i.country]).entries()].map(([cc, v]) => ({ cc, name: regionName(cc), ...withShown(v), conv: div(v.viewDownloads, v.pageViews), paidRate: div(v.conversions, v.trials) }));
    const maxD = Math.max(0, ...rows.map((x) => x.downloads));
    table($('#t-countries'), 'countries', [
      { key: 'name', label: 'Country', cell: (x) => countryCell(x.cc), text: (x) => `${x.name} ${x.cc}` },
      { key: 'downloads', label: 'Downloads', num: true, fmt: fmt.int },
      { key: 'share', label: 'Share', cell: (x) => minibar(x.downloads, maxD) },
      ...(live ? [{ key: 'impTot', m: 'impressions', label: 'Impressions', num: true, fmt: fmt.int }, { key: 'pvTot', m: 'pageViews', label: 'Views', num: true, fmt: fmt.int }, { key: 'conv', label: 'Page → download', num: true, fmt: (v) => pct(v), cls: (x) => rateCls(x.conv, 'page') }, { key: 'sessions', label: 'Sessions', num: true, fmt: fmt.int }] : []),
      { key: 'trials', label: 'Trials', num: true, fmt: fmt.int },
      { key: 'conversions', label: 'Paid', num: true, fmt: fmt.int },
      ...(hasAds() ? [{ key: 'adRevenue', label: 'Ad revenue', m: 'adRevenue', num: true, fmt: fmt.eur }] : []),
      { key: 'revenue', label: hasAds() ? 'Store revenue' : 'Revenue', num: true, fmt: fmt.eur, cls: (x) => (!android() && state.app && ['Subscription', 'In-app purchase'].includes(F.apps.find((a) => a.id === state.app)?.model) && x.downloads >= 10 && !x.trials && !x.revenue ? 'rate bad' : '') },
    ], rows, { defaultSort: { key: 'downloads', dir: -1 } });
  }


  // ---------- globe (Countries) ----------
  const CCN = Object.fromEntries('533:AW,4:AF,24:AO,660:AI,248:AX,8:AL,20:AD,784:AE,32:AR,51:AM,16:AS,10:AQ,260:TF,28:AG,36:AU,40:AT,31:AZ,108:BI,56:BE,204:BJ,854:BF,50:BD,100:BG,48:BH,44:BS,70:BA,652:BL,654:SH,112:BY,84:BZ,60:BM,68:BO,535:BQ,76:BR,52:BB,96:BN,64:BT,74:BV,72:BW,140:CF,124:CA,166:CC,756:CH,152:CL,156:CN,384:CI,120:CM,180:CD,178:CG,184:CK,170:CO,174:KM,132:CV,188:CR,192:CU,531:CW,162:CX,136:KY,196:CY,203:CZ,276:DE,262:DJ,212:DM,208:DK,214:DO,12:DZ,218:EC,818:EG,232:ER,732:EH,724:ES,233:EE,231:ET,246:FI,242:FJ,238:FK,250:FR,234:FO,583:FM,266:GA,826:GB,268:GE,831:GG,288:GH,292:GI,324:GN,312:GP,270:GM,624:GW,226:GQ,300:GR,308:GD,304:GL,320:GT,254:GF,316:GU,328:GY,344:HK,334:HM,340:HN,191:HR,332:HT,348:HU,360:ID,833:IM,356:IN,86:IO,372:IE,364:IR,368:IQ,352:IS,376:IL,380:IT,388:JM,832:JE,400:JO,392:JP,398:KZ,404:KE,417:KG,116:KH,296:KI,659:KN,410:KR,414:KW,418:LA,422:LB,430:LR,434:LY,662:LC,438:LI,144:LK,426:LS,440:LT,442:LU,428:LV,446:MO,663:MF,504:MA,492:MC,498:MD,450:MG,462:MV,484:MX,584:MH,807:MK,466:ML,470:MT,104:MM,499:ME,496:MN,580:MP,508:MZ,478:MR,500:MS,474:MQ,480:MU,454:MW,458:MY,175:YT,516:NA,540:NC,562:NE,574:NF,566:NG,558:NI,570:NU,528:NL,578:NO,524:NP,520:NR,554:NZ,512:OM,586:PK,591:PA,612:PN,604:PE,608:PH,585:PW,598:PG,616:PL,630:PR,408:KP,620:PT,600:PY,275:PS,258:PF,634:QA,638:RE,642:RO,643:RU,646:RW,682:SA,729:SD,686:SN,702:SG,239:GS,744:SJ,90:SB,694:SL,222:SV,674:SM,706:SO,666:PM,688:RS,728:SS,678:ST,740:SR,703:SK,705:SI,752:SE,748:SZ,534:SX,690:SC,760:SY,796:TC,148:TD,768:TG,764:TH,762:TJ,772:TK,795:TM,626:TL,776:TO,780:TT,788:TN,792:TR,798:TV,158:TW,834:TZ,800:UG,804:UA,581:UM,858:UY,840:US,860:UZ,336:VA,670:VC,862:VE,92:VG,850:VI,704:VN,548:VU,876:WF,882:WS,887:YE,710:ZA,894:ZM,716:ZW'.split(',').map((x) => x.split(':')));
  const G = { features: null, rot: [-10, -25, 0], sel: null, metric: 'downloads' };
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function loadWorld() { return G.features ? Promise.resolve() : (INF.world ??= loadWorldNow().finally(() => { INF.world = null; G.worldTried = true; })); }
  async function loadWorldNow() {
    if (G.features) return;
    const t = await (await fetch(`${UB.base}vendor/countries-110m.json`)).json();
    G.features = topojson.feature(t, t.objects.countries).features.map((f) => Object.assign(f, { cc: CCN[String(+f.id)] }));
  }
  const MAP_FMT = { revenue: (v) => eur.format(v), adRevenue: (v) => eur.format(v) };
  async function drawGlobe(r) {
    const host = $('#globe');
    if (G.metric === 'adRevenue' && !hasAds()) G.metric = 'downloads';
    $$('#map-metric button').forEach((b) => { b.setAttribute('aria-checked', String(b.dataset.m === G.metric)); if (b.dataset.m === 'adRevenue') b.hidden = !hasAds(); });
    const live = analyticsLive(G.metric);
    const needsAnalytics = ['impressions', 'sessions'].includes(G.metric);
    const mapGap = osGap(G.metric);
    const vals = new Map([...agg('byCountry', r.start, r.end, (row, i) => row[i.country]).entries()].map(([cc, v]) => [cc, v[G.metric] || 0]));
    const f = MAP_FMT[G.metric] || ((v) => nf.format(Math.round(v)));
    const label = $(`#map-metric button[data-m="${G.metric}"]`)?.textContent || '';
    const total = [...vals.values()].reduce((a, b) => a + b, 0);
    const ranked = [...vals.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const max = ranked[0]?.[1] || 0;
    $('#globe-total').replaceChildren(el('strong', { text: mapGap || (needsAnalytics && !total) ? '—' : f(total) }), `${label.toLowerCase()} in ${nf.format(ranked.length)} ${ranked.length !== 1 ? 'countries' : 'country'}`);
    $('#globe-max').textContent = max ? f(max) : '';
    const list = $('#globe-list');
    if (mapGap) { const [t, s] = PLAY_METRICS.has(G.metric) ? PLAY_CLOSED : STORE_ONLY; list.replaceChildren(el('li', { class: 'empty' }, el('strong', { text: t }), el('span', { text: s }))); }
    else if (needsAnalytics && !total) list.replaceChildren(el('li', { class: 'empty' }, el('strong', { text: NOT_YET[0] }), el('span', { text: 'Choose Downloads or Revenue in the meantime.' })));
    else if (!ranked.length) list.replaceChildren(el('li', { class: 'empty', text: 'Nothing in this period.' }));
    else list.replaceChildren(...ranked.slice(0, 10).map(([cc, v]) => {
      const b = el('button', { type: 'button', 'aria-pressed': String(G.sel === cc), 'data-cc': cc }, el('span', { class: 'gl-n', text: `${flag(cc)} ${regionName(cc)}`.trim() }), el('span', { class: 'gl-v', text: f(v) }), minibar(v, max));
      b.addEventListener('click', () => focusCountry(cc));
      return el('li', {}, b);
    }));

    try { await loadWorld(); } catch { emptyState(host, 'The map could not load', 'The base map did not respond. The ranking next to it is still correct.'); return; }
    const size = Math.max(260, Math.min(560, host.clientWidth || 480));
    const proj = d3.geoOrthographic().scale(size / 2 - 10).translate([size / 2, size / 2]).rotate(G.rot).clipAngle(90).precision(0.5);
    const path = d3.geoPath(proj);
    const color = (v) => (v > 0 && max > 0 ? `color-mix(in oklab, var(--color-series) ${Math.round(18 + 82 * Math.sqrt(v / max))}%, var(--color-paper-3))` : 'var(--color-paper-3)');
    host.replaceChildren();
    const svg = d3.select(host).append('svg').attr('viewBox', `0 0 ${size} ${size}`).attr('role', 'img').attr('aria-label', `Globe: ${label.toLowerCase()} by country. The top countries are listed next to it.`);
    const glow = svg.append('defs').append('radialGradient').attr('id', 'g-glow');
    glow.append('stop').attr('offset', '82%').style('stop-color', 'var(--color-series)').style('stop-opacity', 0.16);
    glow.append('stop').attr('offset', '100%').style('stop-color', 'var(--color-series)').style('stop-opacity', 0);
    svg.append('circle').attr('cx', size / 2).attr('cy', size / 2).attr('r', size / 2).style('fill', 'url(#g-glow)');
    svg.append('path').datum({ type: 'Sphere' }).attr('class', 'sphere').style('fill', 'var(--color-paper)').style('stroke', 'var(--color-rule-2)');
    svg.append('path').datum(d3.geoGraticule10()).attr('class', 'grat').style('fill', 'none').style('stroke', 'var(--color-grid)').style('stroke-width', 0.5);
    const countries = svg.append('g').selectAll('path').data(G.features).join('path')
      .attr('class', (d) => `country${d.cc && d.cc === G.sel ? ' sel' : ''}`).style('fill', (d) => color(vals.get(d.cc) || 0));
    const labs = svg.append('g');
    const top = new Set(ranked.slice(0, 6).map(([cc]) => cc));
    const labFeatures = ranked.slice(0, 6).map(([cc]) => G.features.find((d) => d.cc === cc)).filter(Boolean);
    function redraw() {
      proj.rotate(G.rot);
      svg.selectAll('path.sphere, path.grat').attr('d', path);
      countries.attr('d', path);
      const center = [-G.rot[0], -G.rot[1]];
      // Labels in rank order; one is skipped when it would sit on top of a bigger country's label.
      const placed = [];
      const shown = labFeatures.filter((d) => {
        if (d3.geoDistance(d3.geoCentroid(d), center) >= 1.25) return false;
        const p = proj(d3.geoCentroid(d));
        if (!p || placed.some((q) => Math.abs(q[0] - p[0]) < 70 && Math.abs(q[1] - p[1]) < 16)) return false;
        placed.push(p); d.lp = p; return true;
      });
      labs.selectAll('text').data(shown, (d) => d.cc).join('text').attr('class', 'lab').attr('text-anchor', 'middle')
        .text((d) => regionName(d.cc)).attr('transform', (d) => `translate(${d.lp[0]},${d.lp[1]})`);
    }
    redraw();
    countries.on('pointermove', (ev, d) => {
      const v = vals.get(d.cc) || 0;
      tip.hidden = false;
      tip.textContent = `${d.cc ? `${flag(d.cc)} ${regionName(d.cc)}`.trim() : d.properties.name}: ${needsAnalytics && !total ? 'pending' : f(v)}`;
      tip.style.left = `${Math.min(ev.clientX + 12, innerWidth - tip.offsetWidth - 8)}px`; tip.style.top = `${ev.clientY - 36}px`;
    }).on('pointerleave', () => { tip.hidden = true; }).on('click', (ev, d) => d.cc && focusCountry(d.cc));
    svg.call(d3.drag().on('drag', (ev) => {
      const k = 120 / proj.scale();
      G.rot = [G.rot[0] + ev.dx * k, Math.max(-80, Math.min(80, G.rot[1] - ev.dy * k)), 0];
      tip.hidden = true; redraw();
    }));
    G.redraw = redraw; G.svg = svg;
  }
  function focusCountry(cc) {
    G.sel = G.sel === cc ? null : cc;
    $$('#globe-list button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cc === G.sel)));
    G.svg?.selectAll('path.country').classed('sel', (d) => !!d.cc && d.cc === G.sel);
    const feat = G.features?.find((x) => x.cc === cc);
    if (!feat || !G.redraw || !G.sel) return;
    const [lon, lat] = d3.geoCentroid(feat);
    const target = [-lon, Math.max(-60, Math.min(60, -lat)), 0];
    if (reduceMotion) { G.rot = target; G.redraw(); return; }
    const it = d3.interpolate(G.rot, target);
    d3.transition().duration(650).ease(d3.easeCubicOut).tween('rotate', () => (t) => { G.rot = it(t); G.redraw(); });
  }


  // ---------- App Store page: custom product pages, in-app events, product page tests ----------
  const ST_PAGE = { PREPARE_FOR_SUBMISSION: ['Draft, never submitted', 'bad'], READY_FOR_REVIEW: ['Ready to submit', 'warn'], WAITING_FOR_REVIEW: ['Waiting for review', 'warn'], IN_REVIEW: ['In review', 'warn'], ACCEPTED: ['Live', 'ok'], APPROVED: ['Live', 'ok'], READY_FOR_DISTRIBUTION: ['Live', 'ok'], REJECTED: ['Rejected', 'bad'] };
  const ST_EVENT = { DRAFT: ['Draft', 'warn'], READY_FOR_REVIEW: ['Ready to submit', 'warn'], WAITING_FOR_REVIEW: ['Waiting for review', 'warn'], IN_REVIEW: ['In review', 'warn'], ACCEPTED: ['Accepted', 'ok'], APPROVED: ['Approved', 'ok'], PUBLISHED: ['Published', 'ok'], PAST: ['Ended', ''], ARCHIVED: ['Archived', ''], REJECTED: ['Rejected', 'bad'] };
  const ST_TEST = { PREPARE_FOR_SUBMISSION: ['Draft', 'warn'], READY_FOR_REVIEW: ['Ready to submit', 'warn'], WAITING_FOR_REVIEW: ['Waiting for review', 'warn'], IN_REVIEW: ['In review', 'warn'], ACCEPTED: ['Accepted', 'ok'], APPROVED: ['Approved', 'ok'], REJECTED: ['Rejected', 'bad'], COMPLETED: ['Completed', ''], STOPPED: ['Stopped', ''] };
  const BADGE = { LIVE_EVENT: 'Live event', PREMIERE: 'Premiere', CHALLENGE: 'Challenge', COMPETITION: 'Competition', NEW_SEASON: 'New season', MAJOR_UPDATE: 'Major update', SPECIAL_EVENT: 'Special event' };
  const stateCell = (map, s) => { const [l, c] = map[s] || [s || '—', '']; return el('span', { class: c ? `rate ${c}` : null, text: l }); };
  // "Dec 11" this year, "Jan 10, 2027" otherwise: a two-digit year ("Jan 10, 27") reads like a day.
  const shortDate = (iso) => {
    if (!iso) return '—';
    const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00` : iso); // a bare day stays that day in every time zone
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
  };

  // Per page figures: the web export up to cov.seedUntil, Apple's reports after it (fetch side: pages.mjs). In the reports a
  // custom page row under 5 is left out, so after the export a custom page's 0 is "not published", shown as —.
  const pageCov = (id) => F.pagesCoverage?.[id] || { until: F.pagesDataUntil || null, seedFrom: null, seedUntil: F.pagesDataUntil || null, discovery: null, downloads: null };
  function store(r) {
    const apps = scopedApps();
    const pageM = agg('byProductPage', r.start, r.end, (row, i) => `${row[i.app]}\u0001${row[i.page]}`);
    const typeM = agg('byPage', r.start, r.end, (row, i) => `${row[i.app]}\u0001${row[i.pageType]}`);
    const rows = [];
    const NONE = { impressions: null, pageViews: null, downloads: null };
    let pendingN = 0, partialUntil = null, apiFrom = null;
    for (const a of apps) {
      const S = F.store?.[a.id] || { pages: [], events: [], tests: [] };
      const cov = pageCov(a.id);
      const pending = !cov.until || r.start > cov.until; // nothing published yet for this period
      // Part of the period comes from the reports: any day outside the export's unbroken run for this app.
      const api = !pending && (!cov.seedUntil || r.end > cov.seedUntil || (cov.seedFrom && r.start < cov.seedFrom));
      const seedPart = !pending && cov.seedUntil && r.start <= cov.seedUntil && (!cov.seedFrom || r.end >= cov.seedFrom);
      if (pending) pendingN++;
      else if (r.end > cov.until && (!partialUntil || cov.until < partialUntil)) partialUntil = cov.until;
      // apiFrom: the day after which the reports take over ('' when they cover days before or without the export too).
      if (api && S.pages.length) {
        const from = cov.seedUntil && !(cov.seedFrom && r.start < cov.seedFrom) ? cov.seedUntil : '';
        apiFrom = apiFrom == null ? from : from < apiFrom ? from : apiFrom;
      }
      const pendingNote = 'not yet published by Apple';
      const d = pageM.get(`${a.id}\u0001Default product page`) || { impressions: 0, pageViews: 0, downloads: 0 };
      const dv = pending ? NONE : d;
      rows.push({ app: a.name, appId: a.id, name: 'Default product page', state: 'DEFAULT', ...dv, conv: pending ? null : div(d.viewDownloads ?? d.downloads, d.pageViews), note: pending ? pendingNote : null });
      const known = new Set(S.pages.map((p) => p.name));
      const treat = new Map((S.tests || []).flatMap((t) => (t.treatments || []).map((n) => [n, t.name])));
      const custom = S.pages.map((p) => ({ name: p.name, live: p.live, url: p.url, state: p.live ? (p.state && !['ACCEPTED', 'APPROVED', 'READY_FOR_DISTRIBUTION'].includes(p.state) ? `LIVE+${p.state}` : 'APPROVED') : p.state }));
      // Titles Apple counted that match no current page: a page deleted or renamed since, or a test treatment.
      for (const k of pageM.keys()) {
        const [id, name] = k.split('\u0001');
        if (id === a.id && name !== 'Default product page' && !known.has(name)) custom.push({ name, live: true, state: 'OTHER', other: treat.has(name) ? `Treatment of the test "${treat.get(name)}"` : 'Page deleted or renamed since' });
      }
      for (const p of custom) {
        const m = pageM.get(`${a.id}\u0001${p.name}`) || { impressions: 0, pageViews: 0, downloads: 0 };
        // After the export, a live page's 0 means Apple published no row for it (under 5), not that nobody saw it.
        const v = (k) => (pending ? null : m[k] > 0 || !p.live || !api ? m[k] : null);
        const x = { impressions: v('impressions'), pageViews: v('pageViews'), downloads: v('downloads') };
        const hidden = !pending && p.live && api && [x.impressions, x.pageViews, x.downloads].some((y) => y == null);
        rows.push({ app: a.name, appId: a.id, name: p.name, state: p.state, url: p.url, ...x,
          conv: x.downloads != null && x.pageViews ? div(x.downloads, x.pageViews) : null,
          note: p.other || (pending ? pendingNote : hidden ? (seedPart ? 'partly hidden by Apple (under 5 per row)' : 'hidden by Apple: under 5 per row') : null) });
      }
    }
    const custom = rows.filter((x) => x.state !== 'DEFAULT');
    const liveN = custom.filter((x) => x.state !== 'OTHER' && String(x.state).startsWith('LIVE') || ['APPROVED', 'ACCEPTED', 'READY_FOR_DISTRIBUTION'].includes(x.state)).length;
    const cImp = custom.reduce((s, x) => s + (x.impressions || 0), 0), allImp = rows.reduce((s, x) => s + (x.impressions || 0), 0);
    const events = apps.flatMap((a) => (F.store?.[a.id]?.events || []).map((e) => ({ app: a.name, appId: a.id, ...e })));
    const tests = apps.flatMap((a) => (F.store?.[a.id]?.tests || []).map((t) => ({ app: a.name, appId: a.id, ...t })));
    const now = new Date().toISOString();
    kpiStrip($('#kpi-store'), [
      { label: 'Custom product pages live', cur: liveN, format: (v) => `${nf.format(v)} of ${nf.format(custom.filter((x) => x.state !== 'OTHER').length)}`, note: 'the others are not visible' },
      { label: 'Custom product page impressions', cur: cImp, format: fmt.int, note: allImp ? `${pct(div(cImp, allImp))} of product page impressions` : 'in the period' },
      { label: 'In-app events running', cur: events.filter((e) => e.state === 'PUBLISHED' && (!e.end || e.end > now) && (!e.start || e.start <= now)).length, format: fmt.int, note: `${nf.format(events.length)} in total` },
      { label: 'Product page optimization tests', cur: tests.filter((t) => ['APPROVED', 'ACCEPTED'].includes(t.state)).length, format: fmt.int, note: `${nf.format(tests.length)} in total` },
    ]);
    const cppHint = $('#cpp-hint');
    if (cppHint) cppHint.textContent = [
      pendingN ? `Apple has not yet published the per-page figures for this period${pendingN < apps.length ? ' for some of the apps' : ''}: they arrive one to two days late.` : '',
      partialUntil ? `Per-page figures up to ${longDay(partialUntil)}; Apple publishes the rest one to two days later.` : '',
      apiFrom != null ? `${apiFrom ? `After ${longDay(apiFrom)}, the` : 'The'} custom product pages come from Apple's detailed reports, which hide every row under 5 (country, device, iOS version): these are minimums, and "—" means Apple published nothing. The default product page gets the rest of the app's traffic.` : '',
      pendingN || partialUntil || apiFrom != null ? '' : 'A custom product page only gets traffic once it is live, through keywords or an Apple Ads campaign.',
      denied('pages') ? DENIED_TEXT : '',
    ].filter(Boolean).join(' ');
    table($('#t-cpp'), 'cpp', [
      { key: 'name', label: 'Page', cell: (x) => el('span', {}, el('span', { class: 'name', text: x.name }), el('br'), el('span', { class: 'sub' }, appTag(x.appId), x.note ? `, ${x.note}` : null)), text: (x) => `${x.name} ${x.app} ${x.note || ''}` },
      { key: 'state', label: 'Status', cell: (x) => (x.state === 'OTHER' ? el('span', { class: 'sub', text: 'Not listed' }) : x.state === 'DEFAULT' ? el('span', { class: 'rate ok', text: 'Live' }) : String(x.state).startsWith('LIVE+') ? el('span', {}, el('span', { class: 'rate ok', text: 'Live' }), el('br'), el('span', { class: 'sub', text: `new version: ${(ST_PAGE[x.state.slice(5)] || [x.state.slice(5)])[0].toLowerCase()}` })) : stateCell(ST_PAGE, x.state)) },
      { key: 'impressions', label: 'Impressions', num: true, fmt: fmt.int },
      { key: 'pageViews', label: 'Views', num: true, fmt: fmt.int },
      { key: 'downloads', label: 'Downloads', num: true, fmt: fmt.int },
      { key: 'conv', label: 'View → download', num: true, fmt: (v) => pct(v), cls: (x) => rateCls(x.conv, 'page') },
    ], rows, { defaultSort: { key: 'impressions', dir: -1 } });
    const evImp = (appId) => { let s = 0; for (const [k, v] of typeM) if (k.startsWith(appId + '\u0001') && k.endsWith('In-app event')) s += v.impressions; return s; };
    table($('#t-events'), 'events', [
      { key: 'name', label: 'Event', cell: (x) => el('span', {}, el('span', { class: 'name', text: x.name }), el('br'), el('span', { class: 'sub' }, appTag(x.appId), BADGE[x.badge] || x.badge ? `, ${BADGE[x.badge] || x.badge}` : null)), text: (x) => `${x.name} ${x.app} ${BADGE[x.badge] || x.badge || ''}` },
      { key: 'state', label: 'Status', cell: (x) => stateCell(ST_EVENT, x.end && x.end < now && x.state === 'PUBLISHED' ? 'PAST' : x.state) },
      { key: 'start', label: 'From', fmt: shortDate, cls: () => 'nw' },
      { key: 'end', label: 'To', fmt: shortDate, cls: () => 'nw' },
      { key: 'imp', label: 'In-app event impressions (app)', num: true, cell: (x) => document.createTextNode(nf.format(evImp(x.appId))) },
    ], events, { defaultSort: { key: 'start', dir: -1 }, empty: denied('events') ? ['In-app events not readable', DENIED_TEXT] : ['No in-app events', 'Create one for a real moment in the app: a new feature, a season, a challenge.'] });
    table($('#t-tests'), 'tests', [
      { key: 'name', label: 'Test', cell: (x) => el('span', {}, el('span', { class: 'name', text: x.name }), el('br'), el('span', { class: 'sub' }, appTag(x.appId), x.treatments?.length ? `, ${x.treatments.length !== 1 ? 'treatments' : 'treatment'}: ${x.treatments.join(', ')}` : null)), text: (x) => `${x.name} ${x.app} ${(x.treatments || []).join(' ')}` },
      { key: 'state', label: 'Status', cell: (x) => stateCell(ST_TEST, x.state) },
      { key: 'traffic', label: 'Traffic tested', num: true, fmt: (v) => (v == null ? '—' : `${v}%`) },
      { key: 'start', label: 'Start', fmt: shortDate, cls: () => 'nw' },
      { key: 'end', label: 'Planned end', fmt: shortDate, cls: () => 'nw' },
    ], tests, { defaultSort: { key: 'start', dir: -1 }, empty: denied('tests') ? ['Product page tests not readable', DENIED_TEXT] : ['No product page optimization tests', 'Test the first screenshot once the app gets enough visits.'] });
  }


  // ---------- live: RevenueCat events, received by the server's webhook and fetched every 20 seconds ----------
  const LIVE_KIND = { refund: 'Refund', trial: 'Trial started', subscription: 'New subscription', conversion: 'Trial converted to paid', renewal: 'Renewal', purchase: 'Purchase', cancellation: 'Cancellation', uncancellation: 'Cancellation reversed', expiration: 'Subscription expired', billing: 'Billing issue' };
  const LIVE_TOTALS = [['trial', 'Trials'], ['subscription', 'Subscriptions'], ['conversion', 'Paid conversions'], ['renewal', 'Renewals'], ['cancellation', 'Cancellations'], ['revenue', 'Revenue']];
  const MONEY_KINDS = ['subscription', 'conversion', 'renewal', 'purchase', 'refund'];
  const HOUR_KINDS = ['trial', 'subscription', 'conversion', 'renewal', 'purchase'];
  const bundleApp = (b) => F?.apps.find((a) => a.bundleId.split('.').pop() === b);
  // The app behind a live event. RevenueCat names a product; only some product ids carry the bundle id,
  // so: bundle suffix, then Apple's product list (facts.products), then a product id under the app's bundle id,
  // then a product id that starts with the app's name.
  const plain = (v) => String(v || '').normalize('NFD').replace(/[^a-z0-9]/gi, '').toLowerCase();
  const evAppMemo = new Map();
  function evApp(x) {
    if (!F) return undefined;
    const key = `${x.app || ''}|${x.product || ''}`;
    if (!evAppMemo.has(key)) {
      const p = plain(x.product);
      evAppMemo.set(key, bundleApp(x.app) || appById(F.products?.[x.product])
        || (x.product ? F.apps.find((a) => a.bundleId && x.product.startsWith(`${a.bundleId}.`)) : undefined)
        || (p ? F.apps.find((a) => [a.name, a.bundleId.split('.').pop()].some((n) => plain(n).length >= 4 && p.startsWith(plain(n)))) : undefined));
    }
    return evAppMemo.get(key);
  }
  const evName = (x) => evApp(x)?.name || x.app || '';
  let L = null; // { events: [...] } once the first answer is in, null while the live feed is off
  let liveKnown = false; // false until live.json has answered: the strip keeps its place with a skeleton meanwhile
  let streamOk = false;
  // Small per-browser memory (was the strip there last time, how tall): a bonus, so every failure is ignored.
  const mem = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, String(v)); } catch { /* private mode */ } return null; };
  // Days and hours in the viewer's own time zone.
  const parisDay = (d) => new Date(d).toLocaleDateString('sv-SE');
  const parisHour = (d) => new Date(d).getHours();
  const timeFmt = (d) => new Date(d).toLocaleString('en-US', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  // RevenueCat says which store sold it: PLAY_STORE is Android, everything else (APP_STORE, MAC_APP_STORE, unknown) is Apple.
  const evOs = (x) => (x.store === 'PLAY_STORE' ? 'android' : 'ios');
  const liveEvents = () => (L?.events || []).filter((x) => (!state.app || evApp(x)?.id === state.app) && (!state.os || evOs(x) === state.os));
  function tally(rows) {
    const t = { revenue: 0 };
    for (const x of rows) { t[x.kind] = (t[x.kind] || 0) + 1; if (MONEY_KINDS.includes(x.kind)) t.revenue += x.eur || 0; }
    return t;
  }
  const liveWhere = (cc) => (cc ? `, ${`${flag(cc)} ${regionName(cc)}`.trim()}` : '');
  const liveWhat = (x) => `${LIVE_KIND[x.kind] || x.kind}${evName(x) ? `, ${evName(x)}` : ''}${liveWhere(x.country)}`;
  const feedItem = (x) => el('li', {},
    el('time', { datetime: x.at, text: timeFmt(x.at) }),
    el('span', { class: 'lf-what' }, appIcon(evApp(x)?.id, 18), el('span', { text: liveWhat(x) })),
    el('span', { class: 'lf-eur', text: x.eur ? eur.format(x.eur) : '' }));
  // A webhook that never received anything is probably not set up on RevenueCat's side: say it rather than "connected".
  const neverHeard = () => !!L && !L.hookAt && !L.events.length;
  const feedEmpty = () => el('li', { class: 'empty' }, neverHeard()
    ? el('span', {}, 'RevenueCat has never sent an event. Check that the webhook from your ', el('a', { href: '/connections', text: 'Connections page' }), ' is added in RevenueCat, then use its “Send test event” button.')
    : el('span', { text: 'No events in the last 30 days. The next purchase or trial will show up here within 20 seconds.' }));

  function loadLive() { return (INF.live ??= loadLiveNow().finally(() => { INF.live = null; })); }
  async function loadLiveNow() {
    try {
      if (OFF.has('live') || !UB.live) throw new Error('off');
      // The app's server keeps the events its RevenueCat webhook received (getLiveFeed); null when none is set up.
      const j = await UB.live();
      L = j?.enabled ? { events: j.events || [], stored: true, hookAt: j.hookLastEventAt || null } : null;
    } catch { L = null; }
    liveKnown = true;
    mem('stats.live', L ? '1' : '0');
    drawLive();
  }
  // Everything that shows live figures: the strip on the overview and, when it is open, the live view.
  // It can be called before the figures (F) are there: the strip then stays a skeleton. `stripOnly` leaves the views alone.
  function drawLive(stripOnly) {
    const box = $('#live'), off = liveKnown && !L;
    if ($('#boot-live')) $('#boot-live').hidden = off || state.view !== 'overview';
    if (box) {
      // Hidden only once we know the live feed is off; until then the block holds its place.
      box.hidden = off;
      if (L && F) {
        const t = tally(liveEvents().filter((x) => parisDay(x.at) === parisDay(Date.now())));
        $('#live-totals').replaceChildren(...LIVE_TOTALS.map(([k, l]) => el('div', {}, el('dt', { text: l }), el('dd', { text: neverHeard() ? '—' : k === 'revenue' ? eur.format(t.revenue || 0) : nf.format(t[k] || 0) }))));
        const latest = liveEvents().slice(0, 6);
        $('#live-feed').replaceChildren(...(latest.length ? latest.map(feedItem) : [feedEmpty()]));
        box.removeAttribute('aria-busy'); box.style.minHeight = '';
        if (box.offsetHeight) mem('stats.liveH', box.offsetHeight);
      }
    }
    if (stripOnly) return;
    if (F && state.view === 'live') liveView();
    appActivity();
  }
  function setStreamState() {
    const txt = !streamOk ? 'Live feed: reconnecting…' : neverHeard() ? 'Live feed: waiting for RevenueCat' : 'Live feed connected';
    const a = $('#lv-state-text'); if (a) a.textContent = !streamOk ? 'Reconnecting to the feed…' : neverHeard() ? 'Waiting for the first event from RevenueCat' : 'Connected: new events show up within 20 seconds';
    $('#lv-dot')?.classList.toggle('on', streamOk && !neverHeard());
    const s = $('#st-stream'); if (s) { s.textContent = txt; s.classList.toggle('warn', !streamOk); }
    const p = $('#nav-pulse'); if (p) p.hidden = !streamOk || neverHeard();
  }

  function liveView() {
    setStreamState();
    const all = liveEvents();
    const now = Date.now(), today = parisDay(now), yday = parisDay(now - 864e5);
    const tNow = tally(all.filter((x) => parisDay(x.at) === today));
    // Yesterday up to the same time of day, so the comparison is fair at 10 in the morning too.
    const tPrev = tally(all.filter((x) => parisDay(x.at) === yday && Date.parse(x.at) <= now - 864e5));
    const k = (label, key, extra = {}) => ({ label, cur: tNow[key] || 0, prev: tPrev[key] || 0, format: key === 'revenue' ? fmt.eur : fmt.int, note: 'vs yesterday at the same time', na: !L || neverHeard(), naText: '—', naNote: L ? 'No event received yet' : 'RevenueCat not connected', ...extra });
    // Downloads: Apple publishes them once a day, so the last published day and the 30 days up to it.
    const last = android() ? (playOpen() ? F.play.statsUntil : null) : F.latestSalesDate;
    const dayBefore = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10);
    const prevDay = last ? dayBefore(last, 1) : '', from30 = last ? dayBefore(last, 29) : '';
    const dl = { last: 0, prev: 0, apps: new Map(), countries: new Map() };
    for (const D of last ? sources('daily') : []) for (const r of D.rows) {
      const di = D.idx, id = r[di.app], d = r[di.date], n = r[di.downloads] || 0;
      if (!n || (state.app && id !== state.app)) continue;
      if (d === last) dl.last += n; else if (d === prevDay) dl.prev += n;
      if (d >= from30 && d <= last) { const a = dl.apps.get(id) ?? dl.apps.set(id, { d30: 0, dLast: 0 }).get(id); a.d30 += n; if (d === last) a.dLast += n; }
    }
    for (const C of last ? sources('byCountry') : []) for (const r of C.rows) {
      const ci = C.idx, n = r[ci.downloads] || 0, d = r[ci.date];
      if (!n || d < from30 || d > last || (state.app && r[ci.app] !== state.app)) continue;
      dl.countries.set(r[ci.country], (dl.countries.get(r[ci.country]) || 0) + n);
    }
    const dlLabel = last ? `Downloads ${dayFmt(last)}` : 'Downloads, last day';
    kpiStrip($('#kpi-live'), [
      { label: last ? `Downloads, ${dayFmt(last)}` : 'Downloads', m: 'downloads', cur: dl.last, prev: dl.prev, format: fmt.int, note: 'vs the day before', na: !last },
      k('Trials started', 'trial'), k('New subscriptions', 'subscription'), k('Trials converted to paid', 'conversion'),
      k('Renewals', 'renewal'), k('Cancellations', 'cancellation', { goodIsUp: false }), k('Revenue today', 'revenue'),
    ]);
    $('#lv-last').textContent = !L ? (liveKnown ? 'RevenueCat is not connected: add its webhook on the Connections page to see purchases here as they happen.' : 'Loading the live feed.') : all[0] ? `Last event: ${timeFmt(all[0].at)}.` : L.hookAt ? `The webhook works (last call ${timeFmt(L.hookAt)}). Test and sandbox events are not shown: the first real purchase will appear here.` : 'Waiting for the first event.';
    $('#lv-feed').replaceChildren(...(all.length ? all.slice(0, 14).map(feedItem) : [feedEmpty()]));

    // Hour by hour, local time: today against yesterday.
    const hours = d3.range(24).map((h) => ({ h, cur: 0, prev: 0 }));
    for (const x of all) {
      if (!HOUR_KINDS.includes(x.kind)) continue;
      const d = parisDay(x.at);
      if (d === today) hours[parisHour(x.at)].cur++; else if (d === yday) hours[parisHour(x.at)].prev++;
    }
    hoursChart($('#lv-hours'), hours, parisHour(now));

    const group = (keyFn) => { const m = new Map(); for (const x of all) { const key = keyFn(x); const g = m.get(key) ?? m.set(key, { key, n: 0, t: { revenue: 0 } }).get(key); g.n++; g.t[x.kind] = (g.t[x.kind] || 0) + 1; if (MONEY_KINDS.includes(x.kind)) g.t.revenue += x.eur || 0; } return [...m.values()]; };
    const num = (key, label) => ({ key, label, num: true, fmt: fmt.int });
    const flat = (g) => ({ n: g.n, trial: g.t.trial || 0, paid: (g.t.subscription || 0) + (g.t.conversion || 0) + (g.t.purchase || 0), renewal: g.t.renewal || 0, cancellation: g.t.cancellation || 0, refund: g.t.refund || 0, revenue: g.t.revenue });
    const none = ['No events in 30 days', 'Purchases and trials show up here as soon as RevenueCat sends them.'];
    const zero = { n: 0, trial: 0, paid: 0, renewal: 0, cancellation: 0, refund: 0, revenue: 0 };
    const byApp = new Map(group((x) => evApp(x)?.id || '').map((g) => [g.key, { id: g.key || undefined, name: g.key ? appName(g.key) : 'Unrecognized app', d30: 0, dLast: 0, ...flat(g) }]));
    for (const [id, a] of dl.apps) byApp.set(id, { id, name: appName(id), ...zero, ...byApp.get(id), ...a });
    const byCountry = new Map(group((x) => x.country || '').map((g) => [g.key, { country: g.key, d30: 0, ...flat(g) }]));
    for (const [cc, n] of dl.countries) byCountry.set(cc, { country: cc, ...zero, ...byCountry.get(cc), d30: n });
    table($('#t-lv-apps'), 'lv-apps', [
      { key: 'name', label: 'App', cell: (x) => (x.id ? appLink(x.id) : document.createTextNode(x.name)), text: (x) => x.name },
      num('dLast', dlLabel), num('d30', 'Downloads 30 d'),
      num('trial', 'Trials'), num('paid', 'New paying'), num('renewal', 'Renewals'), num('cancellation', 'Cancellations'), num('refund', 'Refunds'),
      { key: 'revenue', label: 'Revenue', num: true, fmt: fmt.eur },
    ], [...byApp.values()], { defaultSort: { key: 'd30', dir: -1 }, pageSize: 10, empty: none });
    table($('#t-lv-countries'), 'lv-countries', [
      { key: 'country', label: 'Country', cell: (x) => (x.country ? countryCell(x.country) : document.createTextNode('Unknown')), text: (x) => (x.country ? `${regionName(x.country)} ${x.country}` : 'Unknown') },
      num('d30', 'Downloads 30 d'), num('n', 'Events'), num('trial', 'Trials'), num('paid', 'New paying'),
      { key: 'revenue', label: 'Revenue', num: true, fmt: fmt.eur },
    ], [...byCountry.values()], { defaultSort: { key: 'd30', dir: -1 }, pageSize: 10, empty: none });
    table($('#t-lv-log'), 'lv-log', [
      { key: 'at', label: 'Date', fmt: (v) => timeFmt(v) },
      { key: 'appName', label: 'App', cell: (x) => (x.appId ? appCell(x.appId) : document.createTextNode(x.appName)), text: (x) => x.appName },
      { key: 'what', label: 'Event' },
      { key: 'country', label: 'Country', cell: (x) => (x.country ? countryCell(x.country) : document.createTextNode('—')), text: (x) => (x.country ? `${regionName(x.country)} ${x.country}` : '') },
      { key: 'product', label: 'Product', fmt: (v) => String(v).split('.').slice(-2).join('.') },
      { key: 'eur', label: 'Amount', num: true, fmt: (v) => (v ? eur.format(v) : '—') },
    ], all.map((x) => ({ at: x.at, appId: evApp(x)?.id, appName: evName(x) || 'Unrecognized app', what: LIVE_KIND[x.kind] || x.kind, country: x.country || '', product: x.product || '', eur: x.eur })), { defaultSort: { key: 'at', dir: -1 }, pageSize: 25, empty: none });
  }
  function hoursChart(host, hours, nowHour) {
    host.replaceChildren();
    const W = host.clientWidth || 600, H = 200;
    const max = Math.max(3, d3.max(hours, (d) => Math.max(d.cur, d.prev)));
    const y = d3.scaleLinear([0, max], [H - 30, 12]).nice(3);
    const yTicks = y.ticks(3).filter((v) => Number.isInteger(v));
    const m = { t: 12, r: 8, b: 30, l: leftFor(yTicks.map(String)) };
    const x = d3.scaleBand(hours.map((d) => d.h), [m.l, W - m.r]).paddingInner(0.24).paddingOuter(0.1);
    const total = d3.sum(hours, (d) => d.cur);
    const svg = d3.select(host).append('svg').attr('class', 'c-svg').attr('width', '100%').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', `Events per hour today: ${total} in total, compared with yesterday`);
    yGrid(svg, y, yTicks, m.l, W - m.r, d3.format('d'));
    const bw = x.bandwidth() / 2, r = Math.min(3, bw / 2);
    const band = svg.append('rect').attr('class', 'c-band').attr('y', m.t).attr('height', y(0) - m.t).attr('width', x.step()).style('display', 'none');
    svg.append('g').selectAll('path').data(hours).join('path').attr('class', 'c-bar2').attr('d', (d) => barPath(x(d.h), y(d.prev), bw - 0.5, y(0) - y(d.prev), r));
    svg.append('g').selectAll('path').data(hours.filter((d) => d.h <= nowHour)).join('path').attr('class', 'c-bar').attr('d', (d) => barPath(x(d.h) + bw + 0.5, y(d.cur), bw - 0.5, y(0) - y(d.cur), r));
    const lab = hours.map((d) => d.h).filter((h) => h % (W < 420 ? 6 : 3) === 0);
    xDays(svg, lab.map((h) => x(h) + x.bandwidth() / 2), lab.map((h) => `${h}:00`), H - 8);
    // Now: a dashed line after the current hour.
    const nx = x(nowHour) + x.bandwidth() + (x.step() - x.bandwidth()) / 2;
    svg.append('line').attr('class', 'c-now').attr('x1', nx).attr('x2', nx).attr('y1', m.t).attr('y2', y(0));
    svg.append('text').attr('class', 'c-now-l').attr('x', nx + 4).attr('y', m.t + 8).text('now');
    svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).attr('class', 'c-hit')
      .on('pointermove pointerdown', (ev) => {
        const [px] = d3.pointer(ev);
        const d = hours[Math.max(0, Math.min(23, Math.floor((px - m.l - x.step() * x.paddingOuter()) / x.step())))];
        band.style('display', null).attr('x', x(d.h) - (x.step() - x.bandwidth()) / 2);
        tipShow(ev, `${d.h}:00 – ${d.h + 1}:00`, [{ sw: 'cur', label: 'Today', value: d.h <= nowHour ? nf.format(d.cur) : 'not yet' }, { sw: 'bar2', label: 'Yesterday', value: nf.format(d.prev) }]);
      })
      .on('pointerleave', () => { band.style('display', 'none'); tipHide(); });
  }

  // Small messages in the corner (a new purchase, a finished refresh).
  function toast(title, text, id) {
    const host = $('#toasts'); if (!host) return;
    const t = el('div', { class: 'toast', role: 'status' }, id ? appIcon(id, 28) : null, el('div', {}, el('strong', { text: title }), text ? el('span', { text }) : null));
    host.append(t);
    setTimeout(() => t.classList.add('out'), 6000);
    setTimeout(() => t.remove(), 6400);
  }
  let unseen = 0;
  function onPurchase(x) {
    if (!L) L = { events: [], stored: true };
    if (L.events.some((e) => e.id === x.id)) return;
    L.events.unshift(x);
    L.events.sort((a, b) => (a.at < b.at ? 1 : -1));
    drawLive();
    const title = LIVE_KIND[x.kind] || x.kind, text = `${evName(x)}${liveWhere(x.country)}${x.eur ? `, ${eur.format(x.eur)}` : ''}`.replace(/^, /, '');
    toast(title, text, evApp(x)?.id);
    if (document.hidden) { unseen++; document.title = `(${unseen}) ${document.title.replace(/^\(\d+\) /, '')}`; }
    try { if (localStorage.getItem('stats.notify') === '1' && 'Notification' in window && Notification.permission === 'granted' && HOUR_KINDS.includes(x.kind)) new Notification(title, { body: text, tag: x.id }); } catch { /* notifications are a bonus */ }
  }
  // The page asks the server for new events every 20 seconds (a sign-in header can't ride on an EventSource), and
  // announces the ones it had not seen. A failed answer shows "reconnecting" until the next good one.
  // Only while someone can see it: nothing while the tab is hidden (it asks once when the tab comes back), and every
  // minute instead of every 20 seconds on the views that show no live figures (the toasts still come, a little later).
  const POLL_MS = 20_000;
  const LIVE_VIEWS = new Set(['overview', 'live']);
  let skipped = 0;
  function startStream() {
    if (OFF.has('live') || !UB.live) return;
    const every = () => {
      if (document.hidden) return;
      if (!LIVE_VIEWS.has(state.view) && ++skipped < 3) return;
      skipped = 0;
      tick();
    };
    const tick = async () => {
      let j;
      try { j = await UB.live(); } catch { streamOk = false; setStreamState(); return; }
      streamOk = true;
      if (!j?.enabled) { if (L) { L = null; drawLive(); } setStreamState(); return; }
      if (!L) { L = { events: j.events || [], stored: true, hookAt: j.hookLastEventAt || null }; drawLive(); setStreamState(); return; }
      const first = !L.hookAt && !!j.hookLastEventAt;
      L.hookAt = j.hookLastEventAt || null;
      if (first) drawLive(); // the first call, even a test one, ends the "never sent an event" state
      const known = new Set(L.events.map((x) => x.id));
      const fresh = (j.events || []).filter((x) => !known.has(x.id)).reverse(); // oldest first, so the newest toast is last
      for (const x of fresh) onPurchase(x);
      setStreamState();
    };
    setInterval(every, POLL_MS);
    addEventListener('visibilitychange', () => { if (!document.hidden) { skipped = 0; tick(); if (unseen) { unseen = 0; document.title = document.title.replace(/^\(\d+\) /, ''); } } });
    streamOk = true;
  }
  // ---------- keywords (Apple Ads popularity + iTunes competition) ----------
  // The view answers three questions in order: where do I stand (summary strip), what should I do (short list),
  // then three tabs: tracked positions, terms to aim for, live explorer. The tab lives in the URL (state.tab).
  let KW = null, kwTried = false, kwPending = false, kwVerdict = 'top';
  function loadKeywords() { return (INF.targets ??= loadKeywordsNow().finally(() => { INF.targets = null; })); }
  async function loadKeywordsNow() {
    kwTried = true;
    if (OFF.has('keywords')) { KW = null; return; }
    // Terms to aim for: computed once a week for the connections that have an Apple Ads key (null: none yet).
    // pending: Apple Ads is connected and the first list is still being computed.
    try { const t = await UB.targets(); kwPending = !!t?.pending; KW = kwPending ? null : t; } catch { KW = null; kwPending = false; }
  }
  const KW_CLS = { Target: 'rate ok', Possible: 'rate warn', Hard: 'rate bad', Brand: 'kw-brand', 'To check': 'kw-brand', Free: 'rate ok' };
  const KW_TABS = ['positions', 'viser', 'explorer'];
  const kwTab = () => (KW_TABS.includes(state.tab) ? state.tab : 'positions');
  const kwGo = (tab) => { state.tab = tab === 'positions' ? '' : tab; render(); };
  const kwRows = () => (KW?.rows || []).filter((r) => !state.app || String(r.appId) === String(state.app));
  const KW_VERDICTS = [['top', 'Target + Possible', (r) => r.verdict === 'Target' || r.verdict === 'Possible'], ['Target', 'Target'], ['Possible', 'Possible'], ['Hard', 'Hard'], ['Brand', 'Brand'], ['To check', 'To check'], ['', 'All', () => true]];
  const KW_LEGEND = [['Target', 'name rarely taken, top app still small'], ['Possible', 'doable, but the spot is not empty'], ['Hard', 'name crowded or top app widely installed'], ['Brand', 'this is the name of an app'], ['To check', 'contains a word outside the app niche: often a brand, an organization or a place']];
  const ccTag = (c) => el('span', { class: 'kw-cc' }, el('span', { class: 'cc-flag', 'aria-hidden': 'true', text: flag(c) }), el('span', { text: regionName(c) }));
  const verdictTag = (v, unknown) => el('span', { class: `chip ${KW_CLS[v] || ''}`, text: v, title: unknown ? `Word outside the app's niche: "${unknown}"` : null });
  // A row of radio buttons in a groove, redrawn with its counts; the focus stays on the picked one.
  function radioBar(host, items, cur, onPick) {
    const had = host.contains(document.activeElement);
    host.replaceChildren(...items.map(([k, label, n]) => {
      const b = el('button', { type: 'button', role: 'radio', 'aria-checked': String(k === cur), disabled: n === 0 && k !== cur ? '' : null }, label, n == null ? null : el('span', { class: 'kw-n', text: nf.format(n) }));
      b.addEventListener('click', () => onPick(k));
      return b;
    }));
    if (had) $('[aria-checked="true"]', host)?.focus();
  }

  // ---------- tracked positions: where each app ranks for its terms, day after day ----------
  let RK = null, rkTried = false, rkSel = null, rkFilter = 'all';
  function loadRanks() { return (INF.ranks ??= loadRanksNow().finally(() => { INF.ranks = null; })); }
  async function loadRanksNow() {
    rkTried = true;
    if (OFF.has('keywords')) { RK = null; return; }
    try { RK = UB.ranks ? await UB.ranks() : null; } catch { RK = null; }
  }
  const RK_SRC = { name: 'App name', nextName: 'Upcoming name', keyword: 'Target keyword', manual: 'Added manually' };
  const rkKey = (r) => `${r.appId}|${r.country}|${r.term}`;
  const rkDepth = () => RK?.depth || 200;
  const rkText = (v) => (v == null ? '—' : v === 0 ? `not in top ${rkDepth()}` : `#${v}`);
  // "Not in the first 200" counts as one place below the last one when two days are compared.
  const rkEff = (v) => (v === 0 ? rkDepth() + 1 : v);
  // First day of the whole record: a term is "new" only when the record is older than the term.
  const rkFirst = () => (RK ? (RK._first ??= (RK.rows || []).reduce((m, r) => (r.ranks?.[0]?.[0] < m ? r.ranks[0][0] : m), '9999-12-31')) : '9999-12-31');
  // Median of a term's position over the 3 days ending at index i (0 = not in the depth, kept as 0 if it wins).
  const rkMed = (ranks, i) => { if (i < 0) return null; const s = ranks.slice(Math.max(0, i - 2), i + 1).map((x) => rkEff(x[1])).sort((a, b) => a - b); const m = s[Math.floor((s.length - 1) / 2)]; return m > rkDepth() ? 0 : m; };
  // One tracked term with its latest position, the one a week before, the best one and its last 30 days.
  function rkRow(r) {
      const ranks = r.ranks || [];
      const [lastDay, cur] = ranks[ranks.length - 1] || [null, null];
      const before = lastDay ? [...ranks].reverse().find(([d]) => d <= addDays(lastDay, -7)) : null;
      const found = ranks.map((x) => x[1]).filter((v) => v > 0);
      const last30 = lastDay ? ranks.filter(([d]) => d > addDays(lastDay, -30)) : [];
      return {
        ...r, ranks, key: rkKey(r), cur, pos: rkEff(cur), lastDay,
        weekAgo: before ? before[1] : null,
        change: before ? rkEff(before[1]) - rkEff(cur) : null, // places gained (+) or lost (−) in 7 days
        best: found.length ? Math.min(...found) : null,
        // Smoothed (median of 3 days: that day and the two before), for the opportunity cards: one bad day is noise.
        curMed: rkMed(ranks, ranks.length - 1),
        weekAgoMed: before ? rkMed(ranks, ranks.indexOf(before)) : null,
        last30, trend30: last30.length > 1 ? rkEff(last30[0][1]) - rkEff(cur) : 0,
        entered: !!before && before[1] === 0 && cur > 0, left: !!before && before[1] > 0 && cur === 0,
        isNew: !before && !!lastDay && rkFirst() <= addDays(lastDay, -7),
      };
  }
  const rkRows = () => (RK?.rows || []).filter((r) => r.tracked && r.ranks?.length && (!state.app || String(r.appId) === String(state.app))).map(rkRow);
  const RK_FILTERS = [['all', 'All', () => true], ['top10', 'Top 10', (x) => x.cur > 0 && x.cur <= 10], ['mid', '11 to 50', (x) => x.cur > 10 && x.cur <= 50], ['far', 'Beyond 50', (x) => x.cur === 0 || x.cur > 50], ['moving', 'Moving', (x) => !!x.change]];
  // Movement over 7 days: ▲ +3, ▼ −5, entered, left, new, stable.
  function rkMove(x) {
    const tag = (cls, text, label) => el('span', { class: `delta ${cls}`, text, 'aria-label': label, title: label });
    if (x.isNew) return tag('flat', 'new', 'Tracked for less than 7 days');
    if (x.change == null || (x.cur === 0 && x.weekAgo === 0)) return document.createTextNode('—');
    if (x.entered) return tag('up', '▲ entered', `Not in top ${rkDepth()} 7 days ago, ${rkText(x.cur)} today`);
    if (x.left) return tag('down', '▼ left', `${rkText(x.weekAgo)} 7 days ago, not in top ${rkDepth()} today`);
    if (x.change === 0) return tag('flat', 'stable', `${rkText(x.cur)}, same as 7 days ago`);
    const n = Math.abs(x.change), s = n !== 1 ? 's' : '';
    return x.change > 0 ? tag('up', `▲ +${nf.format(n)}`, `${nf.format(n)} place${s} gained in 7 days (${rkText(x.weekAgo)} before)`) : tag('down', `▼ −${nf.format(n)}`, `${nf.format(n)} place${s} lost in 7 days (${rkText(x.weekAgo)} before)`);
  }
  // Thirty days of positions in a cell: the best place is at the top, days outside the ranking sit on the bottom line.
  function rkSpark(x) {
    const pts = x.last30, w = 96, h = 24;
    if (!pts.length) return document.createTextNode('—');
    const ranked = pts.filter((p) => p[1] > 0).map((p) => p[1]);
    const label = ranked.length ? `30 days: between ${rkText(Math.min(...ranked))} and ${rkText(Math.max(...ranked))}${ranked.length < pts.length ? `, ${pts.length - ranked.length} day${pts.length - ranked.length !== 1 ? 's' : ''} unranked` : ''}` : `30 days: ${rkText(0)} every day`;
    const svg = d3.create('svg').attr('viewBox', `0 0 ${w} ${h}`).attr('width', w).attr('height', h).attr('class', 'rk-spark').attr('role', 'img').attr('aria-label', label);
    svg.append('title').text(label);
    const day0 = addDays(x.lastDay, -29), dx = (d) => Math.round((Date.parse(d) - Date.parse(day0)) / 864e5);
    const px = d3.scaleLinear([0, 29], [3, w - 4]);
    const lo = d3.min(ranked) ?? 1, hi = d3.max(ranked) ?? 1;
    const py = lo === hi ? () => (h - 6) / 2 : d3.scaleLinear([lo, hi], [3, h - 9]);
    const out = h - 2.5;
    svg.append('line').attr('x1', 0).attr('x2', w).attr('y1', out).attr('y2', out).attr('class', 'rk-spark-out');
    svg.append('path').attr('d', d3.line().defined((p) => p[1] > 0).x((p) => px(dx(p[0]))).y((p) => py(p[1]))(pts)).attr('class', 'rk-spark-line');
    svg.append('g').selectAll('circle').data(pts.filter((p) => p[1] === 0)).join('circle').attr('cx', (p) => px(dx(p[0]))).attr('cy', out).attr('r', 1).attr('class', 'rk-spark-miss');
    const last = pts[pts.length - 1];
    svg.append('circle').attr('cx', px(dx(last[0]))).attr('cy', last[1] > 0 ? py(last[1]) : out).attr('r', 2.5).attr('class', last[1] > 0 ? 'rk-spark-end' : 'rk-spark-end miss');
    return svg.node();
  }
  // Open a tracked term's curve from outside the table: pick the filter and the order that put it first.
  function rkShow(key, filter, sort) {
    rkSel = key; rkFilter = filter; state.sort.ranks = sort; state.page.ranks = 0; state.q.ranks = '';
    const input = $('.tbl-tools[data-for="ranks"] input'); if (input) input.value = '';
    state.tab = ''; render();
    $('.rk-inline-row')?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  // The curve of the picked term, in a row of its own right under it. Drawn again after each redraw of the table.
  function rkInline() {
    const host = $('#t-ranks');
    $$('.rk-inline-row', host).forEach((n) => n.remove());
    const btns = $$('[data-rk]', host);
    btns.forEach((b) => { const on = b.dataset.rk === rkSel; b.setAttribute('aria-expanded', String(on)); b.closest('tr').classList.toggle('is-open', on); });
    const btn = rkSel && btns.find((b) => b.dataset.rk === rkSel);
    const x = btn && rkRows().find((r) => r.key === rkSel);
    if (!x) return;
    const tr = btn.closest('tr');
    const close = el('button', { type: 'button', class: 'linkbtn', text: 'Close' });
    close.addEventListener('click', () => { rkSel = null; rkInline(); btn.focus(); });
    const chart = el('div', { class: 'chart small' }), marks = el('ul', { class: 'markers' });
    const facts = [['Today', rkText(x.cur)], ['7 days ago', rkText(x.weekAgo)], ['Best', rkText(x.best)], ['Checked', `${nf.format(x.ranks.length)} day${x.ranks.length !== 1 ? 's' : ''}`]];
    const box = el('div', { class: 'rk-inline' },
      el('div', { class: 'rk-detail-h' }, el('h3', {}, `"${x.term}"`, el('span', { class: 'sub' }, appTag(String(x.appId), x.app), ccTag(x.country))), close),
      el('dl', { class: 'rk-facts' }, facts.map(([l, v]) => el('div', {}, el('dt', { text: l }), el('dd', { text: v })))),
      chart, marks);
    tr.after(el('tr', { class: 'rk-inline-row' }, el('td', { colspan: tr.children.length }, box)));
    const ms = markersIn(x.ranks[0][0], x.lastDay, String(x.appId));
    rankChart(chart, x, ms);
    markerList(marks, ms, false);
  }
  function ranksPanel(rows) {
    const host = $('#t-ranks'), bar = $('#rk-filter');
    if (!RK) {
      bar.hidden = true;
      if (!rkTried) { skelTable(host, 'ranks'); return; }
      tableReset(host, 'ranks'); host.replaceChildren(); const td = el('td');
      emptyState(td, 'Rankings not checked yet', 'The server checks them once a day, after the keywords. The first check takes 20 to 30 minutes; the chart then builds up day by day.');
      host.append(el('tbody', {}, el('tr', {}, td))); return;
    }
    const n = rows.length, days = new Set((RK.rows || []).flatMap((r) => (r.ranks || []).map((x) => x[0]))).size;
    $('#rk-hint').textContent = n
      ? `Last checked on ${longDay(RK.lastDay || rows[0].lastDay)}, ${nf.format(days)} day${days !== 1 ? 's' : ''} of history.${days < 8 ? ' The 7-day comparison appears after a week of checks.' : ''}`
      : 'Where each app ranks in search, for the term in its name and for its target keywords, checked every day (a term outside the first 200 for a week is checked once a week).';
    if (!RK_FILTERS.some(([k]) => k === rkFilter)) rkFilter = 'all';
    bar.hidden = !n;
    radioBar(bar, RK_FILTERS.map(([k, label, f]) => [k, label, rows.filter(f).length]), rkFilter, (k) => { rkFilter = k; state.page.ranks = 0; render(); });
    const keep = RK_FILTERS.find(([k]) => k === rkFilter)[2];
    table(host, 'ranks', [
      { key: 'term', label: 'Term', cell: (x) => el('span', {}, el('button', { type: 'button', class: 'term', 'data-rk': x.key, 'aria-expanded': String(rkSel === x.key), title: 'Show chart', text: x.term }), el('br'), el('span', { class: 'kw-src', text: RK_SRC[x.source] || x.source })), text: (x) => `${x.term} ${RK_SRC[x.source] || ''}` },
      { key: 'app', label: 'App', cell: (x) => (appById(x.appId) ? appLink(String(x.appId)) : document.createTextNode(x.app || '—')) },
      { key: 'countryName', label: 'Country', cell: (x) => countryCell(x.country) },
      { key: 'pos', label: 'Rank', num: true, cell: (x) => el('span', { class: x.cur > 0 ? 'rk-pos' : 'rk-pos out', text: rkText(x.cur) }), cls: (x) => (x.cur > 0 && x.cur <= 10 ? 'rate ok' : '') },
      { key: 'change', label: 'Over 7 days', num: true, cell: rkMove },
      { key: 'best', label: 'Best', num: true, fmt: (v) => rkText(v) },
      { key: 'trend30', label: '30 days', cell: rkSpark },
    ], rows.filter(keep).map((x) => ({ ...x, countryName: regionName(x.country) })), { defaultSort: { key: 'pos', dir: 1 }, limit: 400, pageSize: 10, search: true, empty: n ? ['No terms in this group', 'Pick another filter above the table.'] : ['No tracked terms for this app', 'Terms come from the app name in each language and from its target keywords.'] });
    rkInline();
  }
  // Rank over time: #1 at the top, "not in the first 200" drawn as hollow dots on the bottom line.
  function rankChart(host, r, ms) {
    host.replaceChildren();
    const first = r.ranks[0][0], lastDay = r.ranks[r.ranks.length - 1][0];
    const byDay = new Map(r.ranks);
    const daysList = []; for (let d = first; d <= lastDay; d = addDays(d, 1)) daysList.push(d);
    const pts = daysList.map((d, j) => ({ d, j, v: byDay.has(d) ? byDay.get(d) : null })).filter((p) => p.v != null);
    const W = host.clientWidth || 800, H = 200, m = { t: 14, r: 16, b: 30, l: 62 };
    const worst = Math.max(10, d3.max(pts, (p) => p.v) || 10);
    const x = d3.scaleLinear([0, Math.max(1, daysList.length - 1)], [m.l, W - m.r]);
    const y = d3.scaleLinear([1, worst], [m.t, H - m.b - 16]);
    const out = H - m.b; // the "not in the first 200" line
    const svg = d3.select(host).append('svg').attr('class', 'c-svg').attr('width', '100%').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', `Rank by day for "${r.term}", ${r.app}, ${regionName(r.country)}. Latest rank: ${rkText(r.cur)}.`);
    // #1, the worst rank seen, and a few round values that sit clear of both labels.
    const yt = [...new Set([1, ...y.ticks(3).filter((v) => Number.isInteger(v) && v > 1 + worst * 0.12 && v < worst * 0.85), worst])];
    yGrid(svg, y, yt, m.l, W - m.r, (v) => `#${v}`);
    svg.append('text').attr('class', 'c-out-l').attr('x', m.l - 8).attr('y', out).attr('dy', '0.32em').attr('text-anchor', 'end').text('not in top');
    svg.append('line').attr('class', 'c-out').attr('x1', m.l).attr('x2', W - m.r).attr('y1', out).attr('y2', out);
    const ticks = dayTicks(daysList.length, W - m.l);
    xDays(svg, ticks.map((j) => x(j)), ticks.map((j) => dayFmt(daysList[j])), H - 8);
    drawMarkers(svg, ms, (d) => { const j = daysList.indexOf(d); return j < 0 ? null : x(j); }, m.t, out);
    const py = (p) => (p.v === 0 ? out : y(p.v));
    svg.append('path').attr('d', d3.line().curve(d3.curveMonotoneX).defined((p) => p.v > 0).x((p) => x(p.j)).y(py)(pts)).attr('class', 'c-line');
    const many = pts.length > 45;
    svg.append('g').selectAll('circle').data(many ? pts.filter((p, i) => p.v === 0 || i === pts.length - 1) : pts).join('circle').attr('cx', (p) => x(p.j)).attr('cy', py).attr('r', 3)
      .attr('class', (p) => (p.v === 0 ? 'c-miss' : 'c-dot'));
    const hair = svg.append('g').attr('class', 'c-hair').style('display', 'none');
    const vline = hair.append('line').attr('y1', m.t).attr('y2', out);
    const dot = hair.append('circle').attr('r', 4.5).attr('class', 'c-dot c-dot-ring');
    svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b + 6).attr('class', 'c-hit')
      .on('pointermove pointerdown', (ev) => {
        const [px] = d3.pointer(ev);
        const p = pts.reduce((a, b) => (Math.abs(x(b.j) - px) < Math.abs(x(a.j) - px) ? b : a));
        hair.style('display', null); vline.attr('x1', x(p.j)).attr('x2', x(p.j)); dot.attr('cx', x(p.j)).attr('cy', py(p));
        tipShow(ev, longDay(p.d), [{ sw: 'cur', label: `"${r.term}"`, value: rkText(p.v) }], markerTip(ms, p.d, false).split('\n').filter(Boolean));
      })
      .on('pointerleave', () => { hair.style('display', 'none'); tipHide(); });
  }

  // Where do I stand: six figures, each one opens the list behind it.
  function kwSummary(rows) {
    const host = $('#kw-kpis');
    const tile = (label, value, note, go, cls = '') => {
      const b = el('button', { type: 'button', class: 'kpi kw-kpi' }, el('span', { class: 'kpi-l', text: label }), el('span', { class: `kpi-v ${cls}`.trim() }, value), el('span', { class: 'kpi-d' }, el('span', { text: note })));
      b.addEventListener('click', go);
      return b;
    };
    const wait = (label) => el('div', { class: 'kpi' }, el('span', { class: 'kpi-l', text: label }), el('span', { class: 'skel', style: 'height:30px;width:64px' }), el('span', { class: 'kpi-d' }));
    const toFilter = (k) => () => { rkFilter = k; state.page.ranks = 0; kwGo('positions'); };
    const labels = ['Tracked terms', 'In the top 10', 'From 11 to 50', `Not in top ${rkDepth()}`, 'Over 7 days'];
    const tiles = [];
    if (!RK && !rkTried) tiles.push(...labels.map(wait));
    else if (!RK || !rows.length) tiles.push(...labels.map((l) => tile(l, '—', RK ? 'no tracked terms' : 'not checked yet', toFilter('all'), 'na')));
    else {
      const n = rows.length, c = (f) => rows.filter(f).length;
      const top = c((x) => x.cur > 0 && x.cur <= 10), mid = c((x) => x.cur > 10 && x.cur <= 50), out = c((x) => x.cur === 0), deep = c((x) => x.cur > 50);
      const up = c((x) => x.change > 0), down = c((x) => x.change < 0), compared = rows.some((x) => x.change != null);
      const apps = new Set(rows.map((x) => String(x.appId))).size, ccs = new Set(rows.map((x) => x.country)).size;
      tiles.push(
        tile(labels[0], nf.format(n), `${nf.format(apps)} app${apps !== 1 ? 's' : ''}, ${nf.format(ccs)} ${ccs !== 1 ? 'countries' : 'country'}`, toFilter('all')),
        tile(labels[1], nf.format(top), `${pct(top / n, 0)} of terms`, toFilter('top10'), top ? 'rate ok' : ''),
        tile(labels[2], nf.format(mid), 'within reach of the top 10', toFilter('mid')),
        tile(labels[3], nf.format(out), deep ? `and ${nf.format(deep)} between 51 and ${rkDepth()}` : 'unranked', toFilter('far')),
        tile(labels[4], compared ? [el('span', { class: 'rate ok', text: `▲ ${nf.format(up)}` }), ' ', el('span', { class: 'rate bad', text: `▼ ${nf.format(down)}` })] : '—', compared ? 'terms up, down' : 'after 7 days of checks', toFilter('moving'), compared ? 'kw-updown' : 'na'));
    }
    const toTargets = () => { kwVerdict = 'Target'; state.page.keywords = 0; state.sort.keywords = { key: 'rankSort', dir: -1 }; kwGo('viser'); };
    if (!KW && !kwTried) tiles.push(wait('Open targets'));
    else if (!KW) tiles.push(tile('Open targets', '—', 'not computed yet', toTargets, 'na'));
    else { const free = kwRows().filter((r) => r.verdict === 'Target' && r.ourRank == null).length; tiles.push(tile('Open targets', nf.format(free), 'Target verdict, not ranked yet', toTargets)); }
    host.replaceChildren(...tiles);
  }
  // What should I do: at most three lines, each with the action that follows.
  function kwNext(rows) {
    const box = $('#kw-next-box'), items = [];
    const act = (label, fn) => { const b = el('button', { type: 'button', class: 'btn kw-act', text: label }); b.addEventListener('click', fn); return b; };
    const who = (x) => el('span', { class: 'kw-who' }, appTag(String(x.appId), x.app), ccTag(x.country));
    const first = (list, better) => list.reduce((a, b) => (a && !better(b, a) ? a : b), null);
    const drop = first(rows.filter((x) => x.change < 0), (b, a) => b.change < a.change);
    if (drop) items.push(['high', 'Drop', `"${drop.term}"`, who(drop), `${rkText(drop.weekAgo)} 7 days ago, ${rkText(drop.cur)} today.`, act('Show chart', () => rkShow(drop.key, 'moving', { key: 'change', dir: 1 }))]);
    const near = first(rows.filter((x) => x.cur > 10 && x.cur <= 20), (b, a) => b.cur < a.cur);
    if (near) items.push(['medium', 'Near the top 10', `"${near.term}"`, who(near), `${rkText(near.cur)}: ${nf.format(near.cur - 10)} place${near.cur - 10 !== 1 ? 's' : ''} from the first page of results.`, act('Show chart', () => rkShow(near.key, 'mid', { key: 'pos', dir: 1 }))]);
    const free = first(kwRows().filter((r) => r.verdict === 'Target' && r.ourRank == null), (b, a) => b.popularity > a.popularity);
    if (free) items.push(['good', 'Open target', `"${free.term}"`, who(free), `Popularity ${nf.format(free.popularity)} out of 100, ${nf.format(free.startsWith)} name${free.startsWith !== 1 ? 's' : ''} on this term, and you are not ranked for it.`, act('Explore', () => kwsOpen(free.term, free.country, String(free.appId)))]);
    const rise = items.length < 3 ? first(rows.filter((x) => x.change > 0), (b, a) => b.change > a.change) : null;
    if (rise) items.splice(drop ? 1 : 0, 0, ['good', 'Rise', `"${rise.term}"`, who(rise), `${rkText(rise.weekAgo)} 7 days ago, ${rkText(rise.cur)} today.`, act('Show chart', () => rkShow(rise.key, 'moving', { key: 'change', dir: -1 }))]);
    box.hidden = !items.length;
    $('#kw-next').replaceChildren(...items.map(([lvl, tag, term, whoEl, text, btn]) => el('li', {}, el('span', { class: `prio ${lvl}`, text: tag }), el('span', { class: 'kw-next-t' }, el('strong', { text: term }), whoEl, el('span', { class: 'kw-next-d', text })), btn)));
  }
  // Popular terms of each app's niche, with the verdict on the name.
  function targetsPanel() {
    const host = $('#t-keywords'), tools = $('#kw-tools'), legend = $('#kw-legend');
    if (!KW) {
      tools.hidden = legend.hidden = true;
      if (!kwTried) { skelTable(host, 'keywords'); return; }
      tableReset(host, 'keywords'); host.replaceChildren(); const td = el('td');
      if (kwPending) emptyState(td, 'Computing your terms to aim for', 'Apple Ads is connected. The list is built in the background from the most frequent App Store searches in each app\'s categories and countries; the first one can take a few hours. Positions and the explorer already work.');
      else emptyState(td, 'Terms to aim for need Apple Ads', 'They are picked from the most frequent App Store searches, which only Apple Ads gives. Add an Apple Ads key to a connection (Connections page): the first list takes a few hours, then it is renewed each week with Apple\'s figures. Positions and the explorer work without it.');
      host.append(el('tbody', {}, el('tr', {}, td))); return;
    }
    const csel = $('#kw-country'), all = kwRows();
    // The chosen app has no term at all: no filter can change that, so say why and offer what works.
    const picked = state.app && !all.length ? appById(state.app) : null;
    tools.hidden = legend.hidden = !!picked;
    if (picked) {
      tableReset(host, 'keywords');
      const td = el('td');
      // On sale as the server judges it (ranks.ts isLive): only those apps get terms. Without version data, a store icon stands in.
      const vs = versionsOf(picked.id), onSale = vs.length ? vs.some((v) => /READY_FOR_(DISTRIBUTION|SALE)/.test(v.state)) : !!picked.icon;
      if (onSale) emptyState(td, `No terms for ${picked.name} this week`, 'None of the most frequent searches in its categories and main countries shares a word with its name, subtitle or keywords. The list is renewed each week, and an app that has just gone on sale joins the next one. In the meantime, look up any term in the Explorer.');
      else emptyState(td, `${picked.name} has no terms yet`, 'Terms are picked for apps on sale, from the words of their App Store page. Until then, look up any term in the Explorer.');
      const btn = (label, cls, fn) => { const b = el('button', { type: 'button', class: cls, text: label }); b.addEventListener('click', fn); return b; };
      $('.empty', td).append(el('div', { class: 'acts' },
        btn('Open the Explorer', 'btn primary', () => { state.tab = 'explorer'; render(); }),
        btn('Show all apps', 'btn', () => { state.app = ''; state.page.keywords = 0; render(); })));
      host.replaceChildren(el('tbody', {}, el('tr', {}, td)));
      return;
    }
    const countries = [...new Set((KW.rows || []).map((r) => r.country))].sort((a, b) => regionName(a).localeCompare(regionName(b)));
    if (csel.options.length !== countries.length + 1) {
      const keep = csel.value;
      csel.replaceChildren(el('option', { value: '', text: 'All countries' }), ...countries.map((c) => el('option', { value: c, text: `${flag(c)} ${regionName(c)}` })));
      csel.value = countries.includes(keep) ? keep : '';
    }
    if (KW.week) $('#kw-hint').textContent = `Most frequent App Store searches (Apple Ads), week of ${longDay(KW.week.start)} to ${longDay(KW.week.end)}, in each app's niche.`;
    const inCountry = all.filter((r) => !csel.value || r.country === csel.value);
    const test = (k) => KW_VERDICTS.find(([v]) => v === k)?.[2] || ((r) => r.verdict === k);
    radioBar($('#kw-verdict-bar'), KW_VERDICTS.map(([k, label]) => [k, label, inCountry.filter(test(k)).length]), kwVerdict, (k) => { kwVerdict = k; state.page.keywords = 0; render(); });
    if (!legend.childElementCount) legend.replaceChildren(...KW_LEGEND.map(([v, text]) => el('li', {}, verdictTag(v), el('span', { text }))));
    const genre = (x) => GENRE_FR[x.genre] || x.genre || '';
    table(host, 'keywords', [
      { key: 'term', label: 'Term', cell: (x) => el('span', {}, el('span', { class: 'name', text: x.term }), el('br'), el('span', { class: 'sub', title: 'Apple Ads category and rank of the term in that category', text: [genre(x), x.rankInGenre ? `#${nf.format(x.rankInGenre)}` : ''].filter(Boolean).join(' · ') })), text: (x) => `${x.term} ${genre(x)}` },
      { key: 'app', label: 'App and country', cell: (x) => (appById(x.appId) ? appLink(String(x.appId), ccLabel(x.country)) : countryCell(x.country, x.app)), text: (x) => `${x.app} ${x.countryName}` },
      { key: 'popularity', label: 'Popularity /100', num: true, cell: (x) => popCell(x.popularity) },
      { key: 'startsWith', label: 'Names taken', num: true, fmt: (v) => nf.format(v) },
      { key: 'top1Ratings', label: 'Ratings of #1', num: true, cell: (x) => el('span', {}, x.top1Ratings == null ? '—' : nf.format(x.top1Ratings), x.top1Name ? [el('br'), el('span', { class: 'sub kw-top1', title: x.top1Name, text: x.top1Name })] : null), text: (x) => x.top1Name || '' },
      { key: 'rankSort', label: 'Your rank', num: true, cell: (x) => el('span', { class: x.ourRank == null ? 'rk-pos out' : 'rk-pos', text: x.ourRank == null ? 'not in top 200' : `#${x.ourRank}` }), cls: (x) => (x.ourRank != null && x.ourRank <= 10 ? 'rate ok' : '') },
      { key: 'verdict', label: 'Verdict', cell: (x) => verdictTag(x.verdict, x.unknown) },
      { key: 'live', label: 'Live', cell: (x) => { const b = el('button', { type: 'button', class: 'btn kw-act', text: 'Explore', 'aria-label': `Explore "${x.term}", ${regionName(x.country)}` }); b.addEventListener('click', () => kwsOpen(x.term, x.country, String(x.appId))); return b; } },
    ], inCountry.filter(test(kwVerdict)).map((x) => ({ ...x, countryName: regionName(x.country), rankSort: x.ourRank ?? 999 })), { defaultSort: { key: 'popularity', dir: -1 }, limit: 300, pageSize: 10, search: true, empty: ['No terms for this filter', 'Try another verdict, country or app. Only the most frequent searches in each category are known.'] });
  }
  function kwSetup() {
    if (kwSetup.done) return;
    kwSetup.done = true;
    $$('#kw-tabs button').forEach((b) => b.addEventListener('click', () => kwGo(b.dataset.t)));
    const host = $('#t-ranks');
    // A click anywhere on a row opens its curve; links and the curve itself keep their own clicks.
    host.addEventListener('click', (ev) => {
      if (ev.target.closest('a, .rk-inline-row, thead')) return;
      const b = $('[data-rk]', ev.target.closest('tr') || host);
      if (!b || !ev.target.closest('tr')) return;
      rkSel = rkSel === b.dataset.rk ? null : b.dataset.rk;
      rkInline();
    });
    // The table redraws itself on sort, search and page changes: put the curve back under its row.
    new MutationObserver(() => { if (rkSel && !$('.rk-inline-row', host)) rkInline(); }).observe(host, { childList: true });
  }
  function keywords() {
    kwSetup();
    if (!RK && !rkTried) loadRanks().then(() => state.view === 'keywords' && render());
    if (!KW && !kwTried) loadKeywords().then(() => state.view === 'keywords' && render());
    const rows = rkRows(), tab = kwTab();
    kwSummary(rows);
    kwNext(rows);
    $$('#kw-tabs button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.t === tab)));
    $$('#view-keywords .kw-tab').forEach((p) => (p.hidden = p.dataset.t !== tab));
    if (tab === 'positions') ranksPanel(rows);
    if (tab === 'viser') targetsPanel();
    if (tab === 'explorer') kwsRecent();
  }

  // ---------- pickers: app and period ----------
  const POPS = [['#f-app-btn', '#app-pop'], ['#f-range-btn', '#range-pop']];
  function closePops() { for (const [btn, pop] of POPS) { $(pop).hidden = true; $(btn).setAttribute('aria-expanded', 'false'); } }
  function togglePop(btn, pop, onOpen) {
    const open = $(pop).hidden;
    closePops();
    if (open) { $(pop).hidden = false; $(btn).setAttribute('aria-expanded', 'true'); onOpen?.(); }
  }
  function drawAppPicker() {
    $('#f-app-val').replaceChildren(...(state.app ? [appIcon(state.app, 20), el('span', { text: appName(state.app) })] : [el('span', { text: 'All apps' })]));
    const q = $('#app-q').value.trim().toLowerCase();
    const apps = [...F.apps].sort((a, b) => a.name.localeCompare(b.name)).filter((a) => !q || `${a.name} ${a.storeName || ''}`.toLowerCase().includes(q));
    // The way back to every app, next to the name: shown only when an app is chosen.
    $('#f-app-clear').hidden = !state.app;
    $('#pick-app').classList.toggle('has-app', !!state.app);
    const item = (id, kids) => {
      const b = el('button', { type: 'button', class: 'pop-item', role: 'option', 'data-id': id, 'aria-selected': String(state.app === id) }, kids);
      b.addEventListener('click', () => { pickApp(id); $('#f-app-btn').focus(); });
      return b;
    };
    $('#app-list').replaceChildren(
      ...([item('', [el('span', { class: 'app-ic app-ic-all', 'aria-hidden': 'true', text: '∑' }), el('span', { class: 'pop-name', text: 'All apps' })])]),
      ...apps.map((a) => item(a.id, [appIcon(a.id, 24), el('span', { class: 'pop-name' }, a.name, el('span', { class: 'sub', text: a.icon ? a.model : `${a.model}, not live yet` }))])),
      ...(apps.length ? [] : [el('p', { class: 'hint', text: 'No app matches.' })]));
  }
  // Choose an app (or all of them, id '') from the header. On an app's own page, "all" means the list of apps.
  function pickApp(id) {
    closePops();
    if (!id && state.view === 'app') state.view = 'apps';
    state.app = id; resetPages(); render();
  }
  function drawRangePicker(r) {
    $('#f-range-val').textContent = rangeLabel(r);
    const { first, last } = bounds();
    $('#range-presets').replaceChildren(...PRESETS.map(([k, label]) => {
      const b = el('button', { type: 'button', class: 'pop-item', 'aria-pressed': String(state.preset === k), text: label });
      b.addEventListener('click', () => { state.preset = k; state.from = state.to = ''; resetPages(); closePops(); $('#f-range-btn').focus(); render(); });
      return b;
    }));
    // The calendar shows the period on screen each time it opens; while it is open, it keeps what is being picked.
    if ($('#range-pop').hidden) calReset(r);
    $('#r-hint').textContent = `Data from ${longDay(first)} to ${longDay(last)}.`;
  }

  // ---------- the calendar of the period picker ----------
  // Two months side by side (one on a phone), weeks from Monday. "From – to": a first click sets the start, a second the
  // end (in either order); "Single day": one click. Days without data are shown but cannot be picked. Keyboard: arrows move
  // by day and week, Home/End to the week's ends, Page Up/Down by month (with Shift, by year), Enter or Space picks.
  // Dates are "YYYY-MM-DD" strings, computed at noon UTC (addDays) so no time zone moves a day.
  const svgIcon = (d) => {
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
    svg.setAttribute('class', 'ic'); svg.setAttribute('viewBox', '0 0 20 20'); svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', d); svg.append(path); return svg;
  };
  const CAL = { mode: 'range', a: '', b: '', hover: '', month: '', focus: '' };
  const monthOf = (d) => d.slice(0, 7);
  const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number), t = y * 12 + (m - 1) + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
  const monthName = (ym) => new Date(`${ym}-01T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const calMonths = () => (matchMedia('(min-width: 46rem)').matches ? 2 : 1);
  const calDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  function calReset(r) {
    CAL.mode = !state.preset && r.start === r.end ? 'day' : 'range';
    CAL.a = r.start; CAL.b = r.end; CAL.hover = ''; CAL.focus = r.end;
    CAL.month = addMonths(monthOf(r.end), 1 - calMonths());
  }
  function calOpen() { calReset(range()); drawCal(); }
  // Keeps `d` inside the months shown, moving them when it falls outside.
  function calShow(d) {
    const n = calMonths(), m = monthOf(d);
    if (m < CAL.month) CAL.month = m;
    else if (m > addMonths(CAL.month, n - 1)) CAL.month = addMonths(m, 1 - n);
  }
  function calPick(d) {
    const { first, last } = bounds();
    if (d < first || d > last) return;
    if (CAL.mode === 'day' || !CAL.a || CAL.b) { CAL.a = d; CAL.b = CAL.mode === 'day' ? d : ''; }
    else if (d < CAL.a) { CAL.b = CAL.a; CAL.a = d; }
    else CAL.b = d;
    CAL.focus = d; CAL.hover = '';
    drawCal(true);
  }
  function drawCal(keepFocus) {
    const { first, last } = bounds();
    const host = $('#r-cal'), n = calMonths();
    const had = keepFocus || host.contains(document.activeElement);
    $$('#r-mode button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === CAL.mode)));
    // What is picked so far, in words, and whether it can be applied.
    const a = CAL.a;
    const days = a && CAL.b ? Math.round((Date.parse(CAL.b) - Date.parse(a)) / 864e5) + 1 : 0;
    $('#r-sel').replaceChildren(...(CAL.mode === 'day'
      ? [el('span', { class: 'cal-l', text: 'Day' }), el('strong', { text: a ? calDay(a) : 'Pick a day' })]
      : [el('span', { class: 'cal-l', text: 'From' }), el('strong', { text: a ? calDay(a) : 'Pick a day' }), el('span', { class: 'cal-l', text: 'to' }), el('strong', { class: CAL.b ? null : 'cal-todo', text: CAL.b ? calDay(CAL.b) : a ? 'Pick the last day' : '—' }), days ? el('span', { class: 'cal-n', text: `${nf.format(days)} day${days !== 1 ? 's' : ''}` }) : null].filter(Boolean)));
    $('#r-apply').disabled = !a; // with only a start, the period is that day
    // The range drawn: what is picked, or while the end is being chosen, up to the day under the pointer or focus.
    const lo = a, hi = CAL.b || (CAL.mode === 'range' && a ? (CAL.hover || '') : '');
    const [r0, r1] = hi && hi < lo ? [hi, lo] : [lo, hi || lo];
    const today = localDay(Date.now());
    const canPrev = CAL.month > monthOf(first), canNext = addMonths(CAL.month, n - 1) < monthOf(last);
    const nav = (dir, label, ok) => {
      const bt = el('button', { type: 'button', class: `cal-nav cal-${dir < 0 ? 'prev' : 'next'}`, 'aria-label': label, disabled: ok ? null : '' }, svgIcon(dir < 0 ? 'm12 5-5 5 5 5' : 'm8 5 5 5-5 5'));
      bt.addEventListener('click', () => { CAL.month = addMonths(CAL.month, dir); const f = `${addMonths(monthOf(CAL.focus || CAL.a || last), dir)}-01`; CAL.focus = f; drawCal(); });
      return bt;
    };
    const months = d3.range(n).map((k) => {
      const ym = addMonths(CAL.month, k), start = `${ym}-01`;
      const lead = (new Date(`${start}T12:00:00Z`).getUTCDay() + 6) % 7;
      const count = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
      const cells = [...Array(lead).fill(null), ...d3.range(count).map((j) => addDays(start, j))];
      while (cells.length % 7) cells.push(null);
      const rows = d3.range(cells.length / 7).map((w) => el('div', { class: 'cal-row', role: 'row' }, cells.slice(w * 7, w * 7 + 7).map((d) => {
        if (!d) return el('span', { class: 'cal-pad', role: 'gridcell' });
        const off = d < first || d > last;
        const inR = r0 && d >= r0 && d <= r1;
        const cls = ['cal-d', off ? 'off' : '', inR ? 'in' : '', d === r0 ? 'start' : '', d === r1 ? 'end' : '', d === today ? 'today' : ''].filter(Boolean).join(' ');
        const bt = el('button', { type: 'button', class: cls, 'data-d': d, tabindex: d === CAL.focus ? '0' : '-1', 'aria-selected': String(!!(a && (d === a || d === CAL.b))), 'aria-disabled': off ? 'true' : null, 'aria-label': `${new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}${off ? ', no data' : ''}`, text: String(+d.slice(8)) });
        return el('span', { role: 'gridcell', class: `cal-c${inR && r0 !== r1 ? ` band${d === r0 ? ' b-start' : ''}${d === r1 ? ' b-end' : ''}` : ''}` }, bt);
      })));
      return el('div', { class: 'cal-m' },
        el('p', { class: 'cal-mh', id: `cal-mh-${k}`, text: monthName(ym) }),
        el('div', { class: 'cal-grid', role: 'grid', 'aria-labelledby': `cal-mh-${k}` },
          el('div', { class: 'cal-row cal-wk', role: 'row' }, ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((w, j) => el('span', { role: 'columnheader', 'aria-label': ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][j], text: w }))),
          rows));
    });
    // The focused day must be one of the days drawn (else Tab could not reach the grid).
    const shown = [`${CAL.month}-01`, addDays(`${addMonths(CAL.month, n)}-01`, -1)];
    if (!CAL.focus || CAL.focus < shown[0] || CAL.focus > shown[1]) CAL.focus = CAL.a && CAL.a >= shown[0] && CAL.a <= shown[1] ? CAL.a : shown[0];
    host.replaceChildren(el('div', { class: 'cal-navs' }, nav(-1, 'Previous month', canPrev), nav(1, 'Next month', canNext)), el('div', { class: 'cal-ms' }, months));
    const fb = $(`.cal-d[data-d="${CAL.focus}"]`, host);
    if (fb) { $$('.cal-d[tabindex="0"]', host).forEach((x) => x.setAttribute('tabindex', '-1')); fb.setAttribute('tabindex', '0'); if (had) fb.focus(); }
  }
  // Only the classes move while the pointer or the focus runs over the days (no redraw, so clicks are never lost).
  function calPreview(d) {
    if (CAL.mode !== 'range' || !CAL.a || CAL.b || CAL.hover === d) return;
    CAL.hover = d;
    const [r0, r1] = d < CAL.a ? [d, CAL.a] : [CAL.a, d];
    $$('#r-cal .cal-d').forEach((bt) => {
      const x = bt.dataset.d, inR = x >= r0 && x <= r1;
      bt.classList.toggle('in', inR); bt.classList.toggle('start', x === r0); bt.classList.toggle('end', x === r1);
      const c = bt.parentElement;
      c.classList.toggle('band', inR && r0 !== r1); c.classList.toggle('b-start', inR && x === r0 && r0 !== r1); c.classList.toggle('b-end', inR && x === r1 && r0 !== r1);
    });
  }
  function calKey(ev) {
    const bt = ev.target.closest?.('.cal-d');
    if (!bt) return;
    const d = bt.dataset.d, wd = (new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -wd, End: 6 - wd }[ev.key];
    let to = null;
    if (step != null) to = addDays(d, step);
    else if (ev.key === 'PageUp' || ev.key === 'PageDown') {
      const ym = addMonths(monthOf(d), (ev.key === 'PageUp' ? -1 : 1) * (ev.shiftKey ? 12 : 1));
      const len = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
      to = `${ym}-${String(Math.min(+d.slice(8), len)).padStart(2, '0')}`;
    }
    if (!to) return;
    ev.preventDefault();
    const { first, last } = bounds();
    if (to < first) to = first; if (to > last) to = last;
    const was = CAL.month;
    CAL.focus = to; calShow(to);
    const shownBtn = CAL.month === was ? $(`#r-cal .cal-d[data-d="${to}"]`) : null;
    if (shownBtn) { $$('#r-cal .cal-d[tabindex="0"]').forEach((x) => x.setAttribute('tabindex', '-1')); shownBtn.setAttribute('tabindex', '0'); shownBtn.focus(); calPreview(to); }
    else drawCal(true);
  }
  function applyDates(from, to) {
    const { first, last } = bounds();
    if (!isDay(from) || !isDay(to)) { $('#r-hint').textContent = 'Pick two dates.'; return; }
    if (from > to) [from, to] = [to, from];
    if (to < first || from > last) { $('#r-hint').textContent = `No data for these dates: data runs from ${longDay(first)} to ${longDay(last)}.`; return; }
    state.preset = ''; state.from = from < first ? first : from; state.to = to > last ? last : to;
    resetPages(); closePops(); $('#f-range-btn').focus(); render();
  }
  function setNav(open) {
    document.body.classList.toggle('nav-open', open);
    $('#scrim').hidden = !open;
    $('#menu-btn').setAttribute('aria-expanded', String(open));
  }

  // ---------- live keyword search: questions sent to Apple while you wait ----------
  // Answers are kept for the session (KWS.cache), so coming back to a term asks Apple nothing new.
  const KWS = { seq: 0, ready: false, cache: new Map() };
  const KW_COUNTRIES = ['US', 'GB', 'FR', 'DE', 'CA', 'AU', 'ES', 'IT', 'NL', 'JP', 'KR', 'BR', 'MX', 'IN', 'SA', 'AE', 'TR', 'ID'];
  const GENRE_FR = { BUSINESS: 'Business', EDUCATION: 'Education', ENTERTAINMENT: 'Entertainment', FINANCE: 'Finance', FOOD_DRINK: 'Food & Drink', GAMES: 'Games', HEALTH_FITNESS: 'Health & Fitness', LIFESTYLE: 'Lifestyle', NEW_PUBLICATION: 'News', PHOTO_VIDEO: 'Photo & Video', PRODUCTIVITY_UTILITIES: 'Productivity', SHOPPING: 'Shopping', SOCIAL_NETWORKING: 'Social Networking', SPORTS: 'Sports', TRAVEL: 'Travel' };
  const onStore = () => F.apps.filter((a) => a.icon);
  const ccLabel = (c) => `${flag(c)} ${regionName(c)}`.trim();
  function kwsSetup() {
    if (KWS.ready || !F) return;
    KWS.ready = true;
    $('#kws-country').replaceChildren(...KW_COUNTRIES.map((c) => el('option', { value: c, text: ccLabel(c) })));
    $('#kws-app').replaceChildren(...onStore().sort((a, b) => a.name.localeCompare(b.name)).map((a) => el('option', { value: a.id, text: a.name })));
    $('#kws-form').addEventListener('submit', (ev) => { ev.preventDefault(); kwsRun($('#kws-q').value); });
    $('#kws-ideas-btn').addEventListener('click', kwsIdeas);
    $('#kws-app').addEventListener('change', kwsIdeasTitle);
    $('#kws-country').addEventListener('change', kwsIdeasTitle);
  }
  // The reference app follows the app picked at the top, when that app is on the store.
  function kwsSync() {
    kwsSetup();
    const sel = $('#kws-app');
    if (state.app && [...sel.options].some((o) => o.value === state.app)) sel.value = state.app;
    $('#kws-ideas-box').hidden = !sel.options.length;
    kwsIdeasTitle();
  }
  function kwsIdeasTitle() {
    const sel = $('#kws-app'), key = `${sel.value}|${$('#kws-country').value}`;
    $('#kws-ideas-h').replaceChildren(...(sel.value ? ['Ideas from Apple for ', appTag(sel.value), `, ${ccLabel($('#kws-country').value)}`] : ['Ideas from Apple']));
    // The list on screen belongs to another app or country: drop it, so the heading never sits above someone else's rows.
    if (KWS.ideasFor && KWS.ideasFor !== key) { KWS.ideasFor = null; KWS.iseq = (KWS.iseq || 0) + 1; tableReset($('#t-kws-ideas'), 'kws-ideas'); $('#t-kws-ideas').replaceChildren(); }
  }
  async function kwsFetch(what, params) {
    let j;
    try { j = await UB.kw(what, params); }
    catch (e) { if (e?.demo) throw e; throw new Error(e?.statusCode === 429 ? 'Too many searches at once. Try again in a moment.' : e?.statusCode === 503 ? 'Many searches are waiting for Apple right now. Try again in a moment.' : 'Apple did not answer for this part. Try again.'); }
    if (j?.unavailable) throw new Error('Search popularity needs Apple Ads: add an Apple Ads key on the Connections page.');
    return j;
  }
  // One request per question and per session; a failed one is forgotten, so the next try asks again.
  function kwsApi(what, params) {
    const key = `${what}?${new URLSearchParams(params)}`;
    let p = KWS.cache.get(key);
    if (!p) { p = kwsFetch(what, params); KWS.cache.set(key, p); p.catch(() => KWS.cache.delete(key)); }
    return p;
  }
  const skelIn = (host, h = 96) => host.replaceChildren(el('div', { class: 'skel', style: `height:${h}px` }));
  const skelTable = (host, id) => { if (id) tableReset(host, id); host.replaceChildren(el('tbody', {}, el('tr', {}, el('td', {}, el('div', { class: 'skel', style: 'height:120px' }))))); };
  const failIn = (host, e) => host.replaceChildren(el('p', { class: 'empty error', text: e.message }));
  const failTable = (host, e, id) => { if (id) tableReset(host, id); host.replaceChildren(el('tbody', {}, el('tr', {}, el('td', {}, el('p', { class: 'empty error', text: e.message }))))); };
  const termBtn = (t) => { const b = el('button', { type: 'button', class: 'term', text: t }); b.addEventListener('click', () => kwsRun(t)); return b; };
  const popCell = (v) => (v == null ? document.createTextNode('—') : el('span', { class: 'pop-cell' }, el('span', { text: nf.format(v) }), minibar(v, 100)));
  const VERDICT_TXT = { Target: 'Little competition on the name, and the top app is still small.', Possible: 'Doable, but the spot is not empty.', Hard: 'Many apps already carry this term, or the top app is well established.', Brand: 'This is the name of an app: people are looking for that one.', Free: 'No app shows up for this term.' };
  // Our own apps stand out in the rankings: tinted row, and the icon and name we use everywhere else.
  const oursCols = (cols, isOurs) => cols.map((c) => ({ ...c, cls: (x) => [c.cls ? c.cls(x) : '', isOurs(x) ? 'is-ours' : ''].join(' ').trim() }));

  // Recent searches (this browser only), as chips under the form. Before the first search: the best free targets.
  const KWS_RECENT = 'stats.kwRecent';
  const kwsRecentList = () => { try { const v = JSON.parse(localStorage.getItem(KWS_RECENT) || '[]'); return Array.isArray(v) ? v.filter((x) => x && typeof x.term === 'string' && typeof x.country === 'string').slice(0, 8) : []; } catch { return []; } };
  function kwsRemember(x) {
    const list = [x, ...kwsRecentList().filter((y) => !(y.term === x.term && y.country === x.country))].slice(0, 8);
    try { localStorage.setItem(KWS_RECENT, JSON.stringify(list)); } catch { /* private mode: the chips simply do not persist */ }
    kwsRecent(list);
  }
  function kwsRecent(given) {
    const host = $('#kws-recent'), list = given || kwsRecentList();
    const chip = (x) => { const b = el('button', { type: 'button', class: 'chip-btn', 'aria-label': `${x.term}, ${regionName(x.country)}` }, el('span', { class: 'cc-flag', 'aria-hidden': 'true', text: flag(x.country) }), ` ${x.term}`); b.addEventListener('click', () => kwsOpen(x.term, x.country, x.app)); return b; };
    if (list.length) {
      const clear = el('button', { type: 'button', class: 'linkbtn', text: 'Clear' });
      clear.addEventListener('click', () => { try { localStorage.removeItem(KWS_RECENT); } catch { /* nothing stored */ } kwsRecent([]); $('#kws-q').focus(); });
      host.replaceChildren(el('span', { class: 'kws-recent-l', text: 'Recent searches' }), el('div', { class: 'chips' }, list.map(chip)), clear);
    } else {
      const seen = new Set(), start = kwRows().filter((r) => r.verdict === 'Target').sort((a, b) => b.popularity - a.popularity).filter((r) => !seen.has(`${r.term}|${r.country}`) && seen.add(`${r.term}|${r.country}`)).slice(0, 6);
      host.replaceChildren(...(start.length ? [el('span', { class: 'kws-recent-l', text: 'To start, your targets' }), el('div', { class: 'chips' }, start.map((r) => chip({ term: r.term, country: r.country, app: String(r.appId) })))] : []));
    }
    host.hidden = !host.childElementCount;
  }
  // Open the explorer on a term, from a chip, the list of targets or the "to do" list.
  function kwsOpen(term, country, app) {
    if (kwTab() !== 'explorer') { state.tab = 'explorer'; render(); }
    const cs = $('#kws-country'), as = $('#kws-app');
    if (country && ![...cs.options].some((o) => o.value === country)) cs.append(el('option', { value: country, text: ccLabel(country) }));
    if (country) cs.value = country;
    if (app && [...as.options].some((o) => o.value === String(app))) as.value = String(app);
    kwsIdeasTitle();
    kwsRun(term);
    const top = $('#kw-tabs').getBoundingClientRect().top;
    if (top < 0 || top > innerHeight * 0.5) $('#kw-tabs').scrollIntoView({ block: 'start' });
  }
  function kwsRun(raw) {
    const term = String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (term.length < 2) return;
    const country = $('#kws-country').value, app = $('#kws-app').value, seq = ++KWS.seq;
    $('#kws-q').value = term;
    kwsRemember({ term, country, app });
    const out = $('#kws-out'), head = $('#kws-head'), hintsBox = $('#kws-hints');
    out.hidden = false;
    // While answers are on their way every block keeps the room of a full answer (see .kws-out.loading in the CSS),
    // so a block that lands early never pushes the others around. The room is released once, when all have landed.
    out.classList.add('loading');
    out.setAttribute('aria-busy', 'true');
    skelIn(hintsBox, 64);
    for (const id of ['kws-related', 'kws-popular', 'kws-comp', 'kws-hist']) skelTable($(`#t-${id}`), id);
    skelIn($('#kws-diff'), 150); $('#kws-hist-note').textContent = ''; $('#kws-hist-stats').replaceChildren();
    const live = () => seq === KWS.seq;
    let pending = 0;
    const ask = (what, params, ok, ko) => {
      pending++;
      return kwsApi(what, params).then((j) => live() && ok(j), (e) => live() && ko(e)).catch((e) => console.error(e))
        .finally(() => { if (--pending === 0 && live()) { out.classList.remove('loading'); out.removeAttribute('aria-busy'); } });
    };
    const parts = { pop: undefined, comp: undefined, popErr: null, compErr: null };
    // The header needs two answers (popularity and competition): each figure has its own fixed slot, filled as its answer lands.
    const drawHead = () => {
      if (!live()) return;
      const slot = (label, value, sub) => el('div', {}, el('dt', { text: label }), el('dd', {}, value), el('p', { class: 'sub', text: sub || '' }));
      const wait = (label) => el('div', {}, el('dt', { text: label }), el('dd', {}, el('span', { class: 'skel kws-wait' })), el('p', { class: 'sub' }));
      const fail = (label, e) => el('div', {}, el('dt', { text: label }), el('dd', { class: 'na', text: '—' }), el('p', { class: 'sub error', text: e.message }));
      const stats = [];
      if (parts.popErr) stats.push(fail('Popularity', parts.popErr));
      else if (parts.pop === undefined) stats.push(wait('Popularity'));
      else stats.push(slot('Popularity', [el('span', { class: 'kws-pop-n', text: parts.pop == null ? '—' : nf.format(parts.pop) }), parts.pop == null ? null : el('span', { class: 'sub', text: 'out of 100' })], parts.pop == null ? 'Apple gives no popularity for this term: too rare, or unknown.' : parts.pop <= 5 ? '5 is the lowest value Apple gives: too few searches to measure.' : 'Apple Ads popularity, last week.'));
      const c = parts.comp;
      if (parts.compErr) stats.push(fail('Difficulty', parts.compErr), fail('Name verdict', parts.compErr), fail('Your best app', parts.compErr));
      else if (c === undefined) stats.push(wait('Difficulty'), wait('Name verdict'), wait('Your best app'));
      else {
        const d = c.difficulty, ours = [...(c.ours || [])].sort((a, b) => a.pos - b.pos);
        stats.push(d
          ? slot('Difficulty', [el('span', { class: `kws-pop-n ${DIFF_CLS[d.level] || ''}`, text: nf.format(d.score) }), el('span', { class: `chip ${DIFF_CLS[d.level] || ''}`, text: d.level })], 'Out of 100: 0 = easy. Details below.')
          : slot('Difficulty', el('span', { class: 'kws-pop-n', text: '—' }), 'No ranked apps: the term is free.'));
        stats.push(slot('Name verdict', el('span', { class: `chip kws-verdict ${KW_CLS[c.verdict] || ''}`, text: c.verdict }), `${VERDICT_TXT[c.verdict] || ''} ${nf.format(c.startsWith)} name${c.startsWith !== 1 ? 's' : ''} in the top 25 start${c.startsWith !== 1 ? '' : 's'} with this term.`.trim()));
        stats.push(ours.length
          ? slot('Your best app', [appTag(String(ours[0].id)), el('span', { class: 'kws-pos', text: `#${ours[0].pos}` })], ours.length > 1 ? `Also: ${ours.slice(1, 4).map((o) => `${appName(o.id)} #${o.pos}`).join(', ')}.` : `Out of ${nf.format(c.total)} ranked apps.`)
          : slot('Your best app', el('span', { class: 'kws-none', text: 'Not ranked' }), `None of your apps in the top ${nf.format(c.total)} results.`));
      }
      head.replaceChildren(
        el('div', { class: 'kws-head-t' }, el('p', { class: 'kws-term', text: `"${term}"` }), el('p', { class: 'sub' }, ccTag(country), app ? [' · seen from ', appTag(app)] : null)),
        el('dl', { class: 'kws-stats' }, stats));
    };
    drawHead();
    const noneYet = (t, d) => ({ empty: [t, d], search: false });
    if (app) ask('related', { q: term, country, app }, (j) => {
      parts.pop = j.exact; drawHead();
      table($('#t-kws-related'), 'kws-related', [
        { key: 'term', label: 'Term', cell: (x) => termBtn(x.term) },
        { key: 'popularity', label: 'Popularity /100', num: true, cell: (x) => popCell(x.popularity) },
      ], j.rows, { defaultSort: { key: 'popularity', dir: -1 }, ...noneYet('No related searches', 'Apple Ads links no other term to this one in this country.') });
    }, (e) => { parts.popErr = e; drawHead(); failTable($('#t-kws-related'), e, 'kws-related'); });
    else { parts.popErr = new Error('None of your apps is live: Apple Ads cannot give the popularity.'); drawHead(); failTable($('#t-kws-related'), parts.popErr, 'kws-related'); }
    ask('popular', { q: term, country }, (j) => {
      table($('#t-kws-popular'), 'kws-popular', [
        { key: 'term', label: 'Term', cell: (x) => termBtn(x.term) },
        { key: 'genreLabel', label: 'Category' },
        { key: 'rankInGenre', label: 'Rank', num: true, fmt: (v) => `#${nf.format(v)}` },
        { key: 'popularity', label: 'Popularity /100', num: true, cell: (x) => popCell(x.popularity) },
      ], j.rows.map((x) => ({ ...x, genreLabel: GENRE_FR[x.genre] || x.genre })), { defaultSort: { key: 'popularity', dir: -1 }, ...noneYet('No very popular search contains this term', 'Only the most frequent searches in each category are ranked, over the last full week.') });
    }, (e) => failTable($('#t-kws-popular'), e, 'kws-popular'));
    ask('hints', { q: term, country }, (j) => {
      hintsBox.replaceChildren(j.supported === false
        ? el('p', { class: 'sub', text: 'Suggestions are not available for this country.' })
        : j.rows.length ? el('div', { class: 'chips' }, j.rows.map((t) => { const b = termBtn(t); b.className = 'chip-btn'; return b; }))
          : el('p', { class: 'sub', text: 'No suggestions: the App Store does not autocomplete this term.' }));
    }, (e) => failIn(hintsBox, e));
    ask('competition', { q: term, country }, (j) => {
      parts.comp = j; drawHead();
      const mine = (x) => !!x.ours && !!appById(x.id);
      table($('#t-kws-comp'), 'kws-comp', oursCols([
        { key: 'pos', label: 'Rank', num: true, fmt: (v) => `#${v}` },
        { key: 'name', label: 'App', cell: (x) => (mine(x) ? appLink(String(x.id), 'Your app') : el('span', { class: 'app-cell' }, x.icon ? el('img', { class: 'app-ic', src: x.icon, alt: '', width: 22, height: 22, loading: 'lazy', referrerpolicy: 'no-referrer' }) : null, el('span', {}, el('span', { class: 'name', text: x.name }), el('br'), el('span', { class: 'sub', text: x.ours ? 'Your app' : x.seller || '' })))), text: (x) => `${x.name} ${x.ours ? 'Your app' : x.seller || ''}` },
        { key: 'ratings', label: 'Ratings', num: true, fmt: fmt.int },
        { key: 'rating', label: 'Average', num: true, fmt: (v) => nf1.format(v) },
        { key: 'updated', label: 'Updated', fmt: (v) => shortDate(v) },
        { key: 'title', label: 'Term in name', fmt: (v) => TITLE_FR[v] || '—', cls: (x) => (x.title ? 'rate warn' : '') },
      ], (x) => x.ours), j.list || j.top, { defaultSort: { key: 'pos', dir: 1 }, search: true, limit: 200, empty: ['No ranked apps', 'The App Store returns no results for this term in this country.'] });
      kwsDifficulty(j.difficulty);
      // Asked after the ranking: that lookup is what records today's first ten.
      ask('history', { q: term, country }, (h) => kwsHistory(h, j.ours), (e) => { $('#kws-hist-note').textContent = e.message; failTable($('#t-kws-hist'), e, 'kws-hist'); });
    }, (e) => { parts.compErr = e; drawHead(); failTable($('#t-kws-comp'), e, 'kws-comp'); failIn($('#kws-diff'), e); failTable($('#t-kws-hist'), e, 'kws-hist'); });
  }
  const TITLE_FR = { start: 'At the start', in: 'In the name' };
  const DIFF_CLS = { Low: 'rate ok', Medium: 'rate warn', High: 'rate bad' };
  const levelOf = (v) => (v < 35 ? 'Low' : v < 65 ? 'Medium' : 'High');
  // Why the term is hard: the overall score, its four parts, and the figures behind them.
  function kwsDifficulty(d) {
    const host = $('#kws-diff');
    if (!d) { host.replaceChildren(el('p', { class: 'empty', text: 'No ranked apps: nothing to analyze, the term is free.' })); return; }
    const rows = [
      ['ratings', 'They have many ratings', `median: ${nf.format(d.medianRatings)} ratings`],
      ['title', 'They put the term in their name', `${nf.format(d.titled)} of ${nf.format(d.analyzed)}, ${nf.format(d.startsWith)} of them at the start`],
      ['rating', 'They are well rated', d.avgRating == null ? 'not enough ratings for an average' : `average: ${nf1.format(d.avgRating)} out of 5`],
      ['freshness', 'They are updated often', `${nf.format(d.fresh)} of ${nf.format(d.dated)} in the last 90 days`],
    ];
    const weak = d.weak
      ? `#${d.weak.pos}, ${d.weak.name}: ${d.weak.why === 'ratings' ? `only ${nf.format(d.weak.ratings)} rating${d.weak.ratings !== 1 ? 's' : ''}` : `no update since ${shortDate(d.weak.updated)}`}`
      : 'none: the top ten all have at least 500 ratings and an update less than a year old';
    host.replaceChildren(
      el('div', { class: 'kws-diff-score' },
        el('span', { class: `kws-pop-n ${DIFF_CLS[d.level] || ''}`, text: nf.format(d.score) }),
        el('span', {}, el('span', { class: `chip ${DIFF_CLS[d.level] || ''}`, text: `Difficulty: ${d.level.toLowerCase()}` }), el('br'), el('span', { class: 'sub', text: 'out of 100, 0 = easy' }))),
      el('ul', { class: 'kws-diff-rows' }, rows.map(([k, label, detail]) => {
        const v = d.scores[k];
        return el('li', {},
          el('span', { class: 'kws-diff-l', text: label }),
          el('span', { class: 'sub', text: detail }),
          el('span', { class: 'kws-diff-bar', role: 'img', 'aria-label': `${levelOf(v)}, ${v} out of 100` }, Object.assign(el('i', { class: v < 35 ? 'lo' : v < 65 ? 'mid' : 'hi' }), { style: `width:${Math.max(3, v)}%` })),
          el('span', { class: 'kws-diff-v', text: `${levelOf(v)} · ${nf.format(v)}` }));
      })),
      el('p', { class: 'sub' }, el('strong', { text: 'Weak spot in the top 10: ' }), weak));
  }
  // Who entered and who left the first ten over the measured days.
  function kwsHistory(h, ours) {
    const note = $('#kws-hist-note'), stats = $('#kws-hist-stats'), mine = new Set((ours || []).map((o) => String(o.id)));
    if (!h.days) { note.textContent = 'No snapshot yet for this term.'; stats.replaceChildren(); tableReset($('#t-kws-hist'), 'kws-hist'); $('#t-kws-hist').replaceChildren(); return; }
    note.textContent = h.days === 1
      ? `First snapshot today. ${h.tracked ? 'This term is tracked: one snapshot per day.' : 'This term is not tracked: a snapshot is added each day you search for it.'} Entries and exits show up from the second snapshot.`
      : `Snapshots from ${dayFmt(h.first)} to ${dayFmt(h.last)} (${nf.format(h.days)} days measured). ${h.tracked ? 'Tracked term: one snapshot per day.' : 'Untracked term: one snapshot per day you search.'}`;
    stats.replaceChildren(...[['Days measured', nf.format(h.days)], ['Entries', nf.format(h.entries)], ['Exits', nf.format(h.exits)], ['Changes at #1', nf.format(h.leaderChanges)], ['#1 stability', h.leaderShare == null ? '—' : `${nf.format(h.leaderShare)}%`]]
      .map(([l, v]) => el('div', {}, el('dt', { text: l }), el('dd', {}, el('span', { text: v })))));
    const isMine = (x) => mine.has(String(x.id));
    table($('#t-kws-hist'), 'kws-hist', oursCols([
      { key: 'name', label: 'App', cell: (x) => (isMine(x) && appById(x.id) ? appLink(String(x.id), 'Your app') : el('span', {}, el('span', { class: 'name', text: x.name }), isMine(x) ? [el('br'), el('span', { class: 'sub', text: 'Your app' })] : null)) },
      { key: 'posN', label: 'Last snapshot', num: true, fmt: (_, x) => (x.pos ? `#${x.pos}` : 'out'), cls: (x) => (x.pos ? '' : 'rate bad') },
      { key: 'best', label: 'Best', num: true, fmt: (v) => `#${v}` },
      { key: 'daysIn', label: 'Days in the top 10', num: true, fmt: (v) => `${nf.format(v)} of ${nf.format(h.days)}` },
      { key: 'move', label: 'Movement', fmt: (v) => v || '—', cls: (x) => (x.left ? 'rate bad' : x.entered ? 'rate ok' : '') },
    ], isMine), h.apps.map((x) => ({ ...x, posN: x.pos ?? 99, move: x.left ? 'left the top 10' : x.entered ? `entered ${dayFmt(x.entered)}` : '' })), { defaultSort: { key: 'posN', dir: 1 }, search: false, pageSize: 10 });
  }
  function kwsIdeas() {
    const app = $('#kws-app').value, country = $('#kws-country').value, host = $('#t-kws-ideas');
    if (!app) return;
    const seq = (KWS.iseq = (KWS.iseq || 0) + 1);
    KWS.ideasFor = `${app}|${country}`;
    skelTable(host, 'kws-ideas');
    kwsApi('ideas', { country, app })
      .then((j) => seq === KWS.iseq && table(host, 'kws-ideas', [
        { key: 'term', label: 'Term', cell: (x) => termBtn(x.term) },
        { key: 'popularity', label: 'Popularity /100', num: true, cell: (x) => popCell(x.popularity) },
      ], j.rows, { defaultSort: { key: 'popularity', dir: -1 }, empty: ['Apple suggests nothing for this app here', 'Try another country, or search for a term by hand.'] }))
      .catch((e) => seq === KWS.iseq && failTable(host, e, 'kws-ideas'));
  }

  // ---------- alerts and the weekly summary ----------
  let AL = null, WK = null, alLevel = '', wkSel = 0;
  const AL_LABEL = { high: 'Urgent', medium: 'To watch', good: 'Good news', info: 'Info' };
  function loadAlerts() { return (INF.alerts ??= loadAlertsNow().finally(() => { INF.alerts = null; })); }
  async function loadAlertsNow() {
    // The app's server keeps both lists next to the facts (getDashboardAlerts); a failed call leaves them empty.
    let r = null;
    if (!OFF.has('opportunities') && UB.alerts) { try { r = await UB.alerts(); } catch { r = null; } }
    AL = r?.alerts || []; WK = r?.weekly || [];
    drawBell();
    appActivity();
  }
  const seenAt = () => { try { return localStorage.getItem('stats.alertsSeen') || ''; } catch { return ''; } };
  // The side menu's number next to Opportunities: the high-impact ones still open (not marked done or dismissed),
  // the same count the page shows. Unknown until the opportunities have been computed once.
  let opOpenHigh = null;
  function drawBell() {
    const n = opOpenHigh || 0;
    const b = $('#nav-alerts-n');
    b.hidden = !n; b.textContent = n > 99 ? '99+' : String(n);
    b.setAttribute('aria-label', `${n} high-impact opportunit${n !== 1 ? 'ies' : 'y'} open`);
  }
  // Done or dismissed opportunities, kept in this browser. "Done" hides one for 30 days: if the figures still show the
  // problem after that, it comes back. "Dismissed" hides it until restored. The key leaves out figures (counts in a title
  // change from day to day), so the same advice keeps its mark.
  const OP_KEY = 'ub.opHandled', OP_DONE_DAYS = 30;
  const opKey = (x) => `${x.appId}|${x.lever}|${x.term ? `${x.term}|${x.country}` : String(x.title).replace(/\d[\d,.]*/g, '#')}`;
  function opHandledAll() { try { return JSON.parse(localStorage.getItem(OP_KEY) || '{}') || {}; } catch { return {}; } }
  function opHandled(x, all = opHandledAll()) {
    const h = all[opKey(x)];
    if (!h) return null;
    if (h.how === 'done' && Date.now() - Date.parse(h.at) > OP_DONE_DAYS * 864e5) return null;
    return h;
  }
  function opMark(x, how) {
    const all = opHandledAll();
    if (how) all[opKey(x)] = { how, at: new Date().toISOString() }; else delete all[opKey(x)];
    try { localStorage.setItem(OP_KEY, JSON.stringify(all)); } catch { /* private mode */ }
    render();
  }
  // Opportunities over the range, split into open and handled, computed once per range, app and data state.
  let opCache = null;
  function opsNow(r) {
    const k = [F?.generatedAt, r.start, r.end, state.app, state.os, !!KW, !!RK, analyticsLive('impressions'), localStorage.getItem(OP_KEY) || ''].join('~');
    if (opCache?.k !== k) {
      const res = opportunities(r), all = opHandledAll();
      const open = [], handled = [];
      for (const x of res.items) (opHandled(x, all) ? handled : open).push(x);
      opCache = { k, ...res, open, handled, isOpen: (x) => !opHandled(x, all) };
      if (!state.app) { opOpenHigh = open.filter((x) => x.impact === 'high').length; drawBell(); }
    }
    return opCache;
  }
  const opsReady = () => (KW || kwTried) && (RK || rkTried);
  // ---------- the Opportunities view: opportunities by app, then what changed and the weekly summary ----------
  const IMPACT = { high: 'High', medium: 'Medium', watch: 'To watch' };
  const OP_VIEW = { acquisition: 'Acquisition', store: 'App Store page', keywords: 'Keywords', countries: 'Countries', revenue: 'Monetization', engagement: 'Engagement' };
  let opLoad = null; // keywords and positions on their way: the list waits for them, so it is drawn once and in its final order
  // Puts a text on the clipboard and says so on the button for two seconds.
  async function copyText(btn, text) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      // No clipboard permission (old browser, http): the classic hidden field.
      const t = el('textarea', { class: 'visually-hidden', 'aria-hidden': 'true' }); t.value = text; document.body.append(t); t.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      t.remove();
    }
    const label = btn.dataset.label || (btn.dataset.label = btn.textContent);
    btn.textContent = ok ? 'Copied' : 'Could not copy: select the text';
    btn.classList.toggle('done', ok);
    clearTimeout(btn._t); btn._t = setTimeout(() => { btn.textContent = label; btn.classList.remove('done'); }, 2000);
  }
  const opPrompt = (items) => Opportunities.prompt(items, { period: opPeriod, nf: (v) => nf.format(v) });
  const copyBtn = (label, items, cls = 'btn kw-act') => { const b = el('button', { type: 'button', class: cls, text: label }); b.addEventListener('click', () => copyText(b, opPrompt(items))); return b; };
  let opPeriod = '';
  function opMarkBtns(x, handled) {
    const b = (label, how, cls) => { const e = el('button', { type: 'button', class: cls, text: label, 'aria-label': `${label}: ${x.title}, ${x.app}` }); e.addEventListener('click', () => opMark(x, how)); return e; };
    return el('div', { class: 'op-mark' }, handled ? b('Restore', null, 'btn kw-act') : [b('Done', 'done', 'btn kw-act'), b('Dismiss', 'dismissed', 'linkbtn')]);
  }
  function opRow(x, withApp = false) {
    const link = el('a', { class: 'linkbtn', href: `#${x.view}?app=${encodeURIComponent(x.appId)}`, text: `See ${OP_VIEW[x.view]}` });
    link.addEventListener('click', (ev) => { if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button) return; ev.preventDefault(); go(x.view, x.appId); });
    return el('li', { class: 'op' },
      el('span', { class: `prio ${x.level}`, text: IMPACT[x.impact] }),
      el('div', { class: 'op-main' },
        withApp ? el('span', { class: 'op-for' }, appTag(x.appId, x.app)) : null,
        el('h3', { class: 'op-title', text: x.title }),
        el('p', { class: 'op-ev', text: `${x.evidence}.` }),
        el('p', { class: 'op-act' }, el('strong', { text: 'To do: ' }), x.action),
        el('details', { class: 'op-prompt' },
          el('summary', { text: 'Ready-to-paste prompt' }),
          el('pre', { class: 'op-prompt-text', tabindex: '0', text: opPrompt(x) }))),
      el('div', { class: 'op-side' },
        x.gain ? el('p', { class: 'op-gain', title: `Estimate. ${x.gain.how}` }, el('span', { class: 'op-gain-v', text: `≈ +${nf.format(x.gain.value)} ${x.gain.unit}` }), el('span', { class: 'sub', text: `estimate for the period, ${x.gain.when}` })) : null,
        copyBtn('Copy prompt', x),
        link,
        opMarkBtns(x, false)));
  }
  // "Keyword opportunities": per app, the terms it can still win, best expected gain first, each with its prompt.
  const KW_WHERE = { name: 'Start of name', subtitle: 'Subtitle', keywords: 'Keyword field', launch: 'Name, at launch' };
  const KW_PER_APP = 6;
  function kwOppRow(x) {
    const link = el('a', { class: 'linkbtn', href: `#keywords?app=${encodeURIComponent(x.appId)}`, text: 'See Keywords' });
    link.addEventListener('click', (ev) => { if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button) return; ev.preventDefault(); go('keywords', x.appId); });
    const fact = (k, v) => el('div', {}, el('dt', { text: k }), el('dd', { text: v }));
    return el('li', { class: 'op' },
      el('span', { class: `prio ${x.level}`, text: `Gain: ${x.gainLabel}` }),
      el('div', { class: 'op-main' },
        el('h3', { class: 'op-title', text: `${x.term}` }),
        el('dl', { class: 'kwo-facts' },
          fact('Country', regionName(x.country)),
          fact('Rank', x.rank > 0 ? `#${nf.format(x.rank)}` : x.rank === 0 ? `outside top ${nf.format(RK?.depth || 200)}` : '—'),
          fact('Popularity', x.popularity != null ? `${nf.format(x.popularity)} / 100` : 'unknown'),
          fact('Competition', x.startsWith == null ? 'not measured' : `${x.startsWith ? `${nf.format(x.startsWith)} name${x.startsWith !== 1 ? 's' : ''} start${x.startsWith !== 1 ? '' : 's'}` : 'no name starts'} with the term${x.top1Ratings != null ? `; #1: ${nf.format(x.top1Ratings)} ratings` : ''}`),
          fact('Where', KW_WHERE[x.where])),
        el('p', { class: 'op-act' }, el('strong', { text: 'To do: ' }), x.action),
        el('details', { class: 'op-prompt' },
          el('summary', { text: 'Ready-to-paste prompt' }),
          el('pre', { class: 'op-prompt-text', tabindex: '0', text: opPrompt(x) }))),
      el('div', { class: 'op-side' }, copyBtn('Copy prompt', x), link, opMarkBtns(x, false)));
  }
  function kwOppsPanel() {
    const host = $('#op-kw');
    if (!host) return;
    if (!KW && !RK) { host.replaceChildren(el('p', { class: 'hint', text: 'Rankings not collected yet: the first pass runs within the hour after a key is added.' })); return; }
    const stale = KW && !(KW.rules >= 3);
    const per = scopedApps().map((a) => ({ a, ...Opportunities.keywordOpps({ id: a.id, name: a.name, live: !!a.icon, ...kwInputs(a.id) }, { depth: RK?.depth, fmt: { nf: (v) => nf.format(v), region: regionName } }) }))
      .filter((x) => x.items.length || x.dropped.length)
      .sort((u, v) => (v.items[0]?.score ?? -1) - (u.items[0]?.score ?? -1));
    // Terms marked done or dismissed leave the lists (same marks as the opportunities above).
    const marks = opHandledAll(), handled = [];
    for (const x of per) { handled.push(...x.items.filter((y) => opHandled(y, marks))); x.items = x.items.filter((y) => !opHandled(y, marks)); }
    const total = per.reduce((t, x) => t + x.items.length, 0);
    $('#op-kw-hint').textContent = `${total ? `${nf.format(total)} term${total !== 1 ? 's' : ''} to work on` : 'No terms to work on for now'}, from the largest expected gain to the smallest. Set aside: terms already in the name or subtitle for that country, other apps' brands, off-topic terms, countries not served, terms that 5 or more top apps put at the start of their name, terms held by Apple apps.${stale ? ' The keyword file predates these rules: only tracked terms count until the next daily run.' : ''}`;
    // Folded per app, like the opportunities: the summary says how many terms and the best expected gain.
    host.replaceChildren(...per.map((x) => el('details', { class: 'panel op-app op-fold' },
      el('summary', {}, el('span', { class: 'op-fold-h' }, el('strong', {}, appTag(x.a.id, x.a.name)),
        el('span', { class: 'hint', text: `${nf.format(x.items.length)} term${x.items.length !== 1 ? 's' : ''}${x.items.length > KW_PER_APP ? `, the first ${KW_PER_APP} here` : ''}${x.items[0] ? `, best gain: ${x.items[0].gainLabel}` : ''}` }))),
      x.items.length > 1 ? el('div', { class: 'op-fold-tools' }, copyBtn('Copy all for this app', x.items.slice(0, KW_PER_APP))) : null,
      x.items.length ? el('ol', { class: 'op-rows' }, x.items.slice(0, KW_PER_APP).map(kwOppRow)) : el('p', { class: 'op-note', text: 'No open terms: all the ones found were set aside.' }),
      x.dropped.length ? el('details', { class: 'kwo-dropped' },
        el('summary', { text: `${nf.format(x.dropped.length)} term${x.dropped.length !== 1 ? 's' : ''} set aside` }),
        el('ul', {}, x.dropped.map((d) => el('li', { text: `${d.term} (${regionName(d.country)}) : ${d.reason}` })))) : null)),
      handled.length ? el('details', { class: 'panel op-app op-fold op-handled' },
        el('summary', {}, el('span', { class: 'op-fold-h' }, el('strong', { text: 'Terms done or dismissed' }), el('span', { class: 'hint', text: `${nf.format(handled.length)}, kept in this browser.` }))),
        el('ul', { class: 'op-rows' }, handled.map((y) => el('li', { class: 'op-quiet' }, appLink(y.appId), el('span', { class: 'op-note' }, el('span', { text: `${y.term} (${regionName(y.country)}). ${opHandled(y, marks)?.how === 'done' ? 'Done' : 'Dismissed'}.` }), opMarkBtns(y, true)))))) : '');
  }
  function opportunitiesView(r) {
    const host = $('#op-list'), count = $('#op-count');
    if ((!KW && !kwTried) || (!RK && !rkTried)) {
      const done = () => { opLoad = null; if (state.view === 'opportunities') render(); };
      opLoad = Promise.all([KW || kwTried ? null : loadKeywords(), RK || rkTried ? null : loadRanks()]).then(done, done);
    }
    if (opLoad) {
      count.textContent = 'Computing…';
      $('#op-top').replaceChildren(); $('#op-done').replaceChildren();
      if (!$('.skel', host)) host.replaceChildren(...[0, 1, 2].map(() => el('article', { class: 'panel op-app', 'aria-hidden': 'true' }, el('div', { class: 'skel', style: 'height:22px;width:220px' }), el('div', { class: 'skel', style: 'height:132px' }))));
    } else {
      const { apps, open, handled, isOpen } = opsNow(r);
      opPeriod = rangeLabel(r).toLowerCase();
      const items = open;
      const full = apps.filter((x) => x.items.some(isOpen)), calm = apps.filter((x) => !x.items.length);
      const strong = items.filter((x) => x.impact === 'high').length;
      const missing = [analyticsLive('impressions') ? '' : F.latestAnalyticsDate ? 'Apple has not published impressions for this period yet: search and the product page are not assessed.' : 'Apple Analytics reports have not arrived yet: search and the product page are not assessed.', KW ? '' : kwPending ? 'Keyword targets are still being computed.' : 'Keyword targets need an Apple Ads key (Connections page).', RK ? '' : 'Rankings not collected yet.'].filter(Boolean).join(' ');
      const done = handled.length ? ` ${nf.format(handled.length)} marked done or dismissed.` : '';
      count.textContent = `${items.length ? `${nf.format(items.length)} open opportunit${items.length !== 1 ? 'ies' : 'y'} across ${nf.format(full.length)} app${full.length !== 1 ? 's' : ''}${strong ? `, ${nf.format(strong)} of them high impact` : ''}, ${rangeLabel(r).toLowerCase()}.` : handled.length ? `Every opportunity is done or dismissed, ${rangeLabel(r).toLowerCase()}.` : `No opportunities found, ${rangeLabel(r).toLowerCase()}.`}${done}${missing ? ` ${missing}` : ''}`;
      // Start here: the biggest open ones across apps (high impact first, then the expected gain). The rest wait, folded per app.
      const top = items.slice(0, 5), inTop = new Set(top);
      $('#op-top').replaceChildren(...(top.length ? [el('article', { class: 'panel op-app op-top' },
        el('header', { class: 'panel-h' }, el('h2', { text: 'Start here' }), el('p', { class: 'hint', text: 'The biggest open opportunities across your apps. Mark one done or dismiss it and the next one moves up.' })),
        el('ol', { class: 'op-rows' }, top.map((x) => opRow(x, true))))] : []));
      $('#op-done').replaceChildren(...(handled.length ? [el('details', { class: 'panel op-app op-fold op-handled' },
        el('summary', {}, el('span', { class: 'op-fold-h' }, el('strong', { text: 'Done or dismissed' }), el('span', { class: 'hint', text: `${nf.format(handled.length)}, kept in this browser. Done ones come back after ${OP_DONE_DAYS} days if the figures still show them.` }))),
        el('ul', { class: 'op-rows' }, handled.map((x) => { const h = opHandled(x); return el('li', { class: 'op-quiet' }, appLink(x.appId), el('span', { class: 'op-note' }, el('span', { text: `${x.title}. ${h?.how === 'done' ? 'Done' : 'Dismissed'} ${h ? dayFmt(h.at.slice(0, 10)) : ''}.` }), opMarkBtns(x, true))); })))] : []));
      const sub = (x) => `${appById(x.appId)?.model ? `${appById(x.appId).model}, ` : ''}${nf.format(x.downloads)} download${x.downloads !== 1 ? 's' : ''} in the period`;
      host.replaceChildren(
        ...full.map((x) => {
          const its = x.items.filter(isOpen), rest = its.filter((y) => !inTop.has(y)), hi = rest.filter((y) => y.impact === 'high').length;
          if (!rest.length) return '';
          return el('details', { class: 'panel op-app op-fold' },
            el('summary', {}, el('span', { class: 'op-fold-h' }, el('strong', {}, appTag(x.appId, x.app)), el('span', { class: 'hint', text: `${nf.format(rest.length)} ${its.length > rest.length ? 'more ' : ''}open${hi ? `, ${nf.format(hi)} high impact` : ''}. ${sub(x)}` }))),
            its.length > 1 ? el('div', { class: 'op-fold-tools' }, copyBtn('Copy all for this app', its)) : null,
            el('ol', { class: 'op-rows' }, rest.map((y) => opRow(y))));
        }),
        calm.length ? el('article', { class: 'panel op-app op-calm' },
          el('header', { class: 'panel-h' }, el('h2', { text: full.length ? 'No opportunities in the period' : 'Nothing to report in the period' })),
          el('ul', { class: 'op-rows' }, calm.map((x) => el('li', { class: 'op-quiet' }, appLink(x.appId), el('span', { class: 'op-note', text: x.note }))))) : '');
      kwOppsPanel();
    }
    alertsPanels();
  }
  function alertsPanels() {
    if (!AL) { skelTable($('#t-alerts')); skelIn($('#wk-body'), 200); loadAlerts().then(() => state.view === 'opportunities' && render()); return; }
    $$('#al-level button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.l === alLevel)));
    const rows = AL.filter((x) => (!alLevel || x.level === alLevel) && (!state.app || !x.app || String(x.app) === String(state.app)));
    const unread = seenAt();
    $('#al-hint').textContent = AL.length ? `${nf.format(AL.length)} change${AL.length !== 1 ? 's' : ''} detected by the server, newest first.` : 'Nothing yet: the first pass served as the baseline, only new changes are added here.';
    table($('#t-alerts'), 'alerts', [
      { key: 'at', label: 'Date', fmt: (v) => timeFmt(v) },
      { key: 'level', label: 'Level', cell: (x) => el('span', { class: `prio ${x.level}`, text: AL_LABEL[x.level] || x.level }), text: (x) => AL_LABEL[x.level] || '' },
      { key: 'title', label: 'Change', cell: (x) => el('span', { class: `al-what${x.at > unread && x.level !== 'info' ? ' al-new' : ''}` }, el('span', { class: 'name wrap-ok', text: x.title }), el('span', { class: 'sub wrap-ok' }, x.app && appById(x.app) ? [appTag(x.app), ' · '] : null, x.text)), text: (x) => `${x.title} ${x.text}` },
    ], rows.map((x) => ({ ...x, appName: x.app ? appName(x.app) : 'All' })), { defaultSort: { key: 'at', dir: -1 }, pageSize: 10, search: false, empty: ['No changes here', 'Change the level or the app, or come back after the next update.'] });
    // Opening the view marks everything as read.
    if (AL[0]) { try { localStorage.setItem('stats.alertsSeen', AL.reduce((m, x) => (x.at > m ? x.at : m), '')); } catch { /* private mode */ } }

    const pick = $('#wk-pick'), body = $('#wk-body');
    pick.hidden = WK.length < 2;
    if (pick.options.length !== WK.length) pick.replaceChildren(...WK.map((w, i) => el('option', { value: i, text: `Week of ${dayFmt(w.start)} to ${dayFmt(w.end)}` })));
    if (wkSel >= WK.length) wkSel = 0;
    pick.value = String(wkSel);
    const w = WK[wkSel];
    if (!w) { body.replaceChildren(el('div', { class: 'empty' }, el('strong', { text: 'No summary yet' }), el('span', { text: 'The first one arrives as soon as a full week, Monday to Sunday, is covered by Apple reports.' }))); return; }
    const T_ = [['downloads', 'Downloads', fmt.int], ['revenue', 'Revenue', fmt.eur], ['trials', 'Trials', fmt.int], ['conversions', 'Paid conversions', fmt.int], ['impressions', 'Impressions', fmt.int], ['sessions', 'Sessions', fmt.int]];
    body.replaceChildren(
      el('p', { class: 'sub', text: `From ${longDay(w.start)} to ${longDay(w.end)}, vs the week before.` }),
      el('dl', { class: 'wk-totals' }, T_.filter(([k]) => w.totals?.[k]).map(([k, l, f]) => el('div', {}, el('dt', { text: l }), el('dd', {}, el('span', { text: f(w.totals[k].cur) }), delta(w.totals[k].cur, w.totals[k].prev))))),
      el('p', { class: 'wk-text', text: w.text || '' }));
  }

  // ---------- one app's own page: everything about it in one place ----------
  const RATE_ROWS = [
    ['tap', 'Impression → product page view', 'pageViews', 'impressions', true],
    ['page', 'Product page view → download', 'viewDownloads', 'pageViews', true],
    // Trials over the downloads of the days that have sales figures (see agg).
    ['trial', 'Download → trial', 'trials', 'salesDownloads', false],
    ['paid', 'Trial → paid', 'conversions', 'trials', false],
  ];
  const AP_MORE = [['acquisition', 'Acquisition'], ['store', 'App Store page and events'], ['engagement', 'Engagement'], ['retention', 'Retention'], ['crashes', 'Quality'], ['revenue', 'Monetization'], ['countries', 'Countries'], ['keywords', 'Keywords'], ['opportunities', 'Opportunities']];
  let apOpen = '';
  // Google Play reviews of the app (kept by the server, since Google returns the last 7 days only).
  function playReviews(a, r) {
    const box = $('#ap-play'), list = (F.play?.reviews || []).filter((x) => String(x.app) === String(a.id));
    box.hidden = !F.play || state.os === 'ios' || !Object.values(F.play.apps || {}).includes(String(a.id));
    if (box.hidden) return;
    const inRange = list.filter((x) => x.date >= r.start && x.date <= r.end);
    $('#ap-play-hint').textContent = list.length ? `${nf.format(inRange.length)} in the period, ${nf.format(list.length)} kept in total.` : 'No reviews received since the dashboard started collecting them (Google keeps only 7 days).';
    $('#ap-play-list').replaceChildren(...inRange.slice(0, 20).map((x) => el('li', {},
      el('p', { class: 'pr-head' }, el('span', { class: 'pr-stars', 'aria-label': `${x.stars} out of 5 stars`, text: '★'.repeat(x.stars) + '☆'.repeat(Math.max(0, 5 - x.stars)) }), el('span', { class: 'hint', text: [shortDate(x.date), x.version && `version ${x.version}`, x.device, x.lang].filter(Boolean).join(' · ') })),
      el('p', { class: 'pr-text', text: x.text || '(no text)' }))));
  }
  function appPage(r) {
    const a = appById(state.app), info = a.info || {};
    playReviews(a, r);
    const us = a.ratings?.us, fr = a.ratings?.fr, any = us || fr;
    const live = analyticsLive();
    if (apOpen !== a.id) { apOpen = a.id; tableReset($('#t-ap-ranks'), 'ap-ranks'); tableReset($('#t-ap-countries'), 'ap-countries'); tableReset($('#t-ap-sources'), 'ap-sources'); tableReset($('#t-ap-ratings'), 'ap-ratings'); }

    // Header: who the app is on the store.
    const back = el('button', { type: 'button', class: 'linkbtn', text: '← All apps' });
    back.addEventListener('click', () => go('apps', ''));
    const pkg = Object.entries(F.play?.apps || {}).find(([, id]) => String(id) === String(a.id))?.[0];
    const droid = state.os === 'android';
    // The version people get now: the one App Store Connect marks ready for distribution, else the store lookup.
    const liveV = versionsOf(a.id).find((v) => v.state === 'READY_FOR_DISTRIBUTION');
    const lst = SP.lists[String(a.id)], WAIT = {};
    const iosVersion = liveV ? liveV.version : any?.version ? `${any.version}${any.released ? `, ${shortDate(any.released)}` : ''}` : null;
    const facts = droid ? [
      ['Model', a.model], ['Platform', 'Android'], ['Package', pkg || null],
      ['On Google Play', pkg ? 'yes' : 'no'],
    ].filter(([, v]) => v) : [
      ['Model', a.model], ['Category', info.genre], ['Price', info.price === 'Free' ? 'Free' : info.price],
      ['Version', iosVersion],
      ['First release', any?.firstReleased ? shortDate(any.firstReleased) : null],
      ['Compatibility', info.minOs ? `iOS ${info.minOs}+` : null],
      ['Size', info.size ? `${nf.format(Math.round(info.size / 1e6))} MB` : null],
      // What the App Store calls "Languages": the languages of the app itself (its binary), not the store listings.
      ['Languages', info.languages ? nf.format(info.languages) : null],
      // Store listings come with the product page panel (loaded before the page shows); a skeleton holds their place
      // only if that answer is still on its way.
      ['Listings', lst ? (lst.locales.length ? listingsText(lst) : null) : !OFF.has('store-page') && !SP.err[String(a.id)] ? WAIT : null],
      ['Age rating', info.age],
    ].filter(([, v]) => v);
    $('#ap-head').replaceChildren(
      back,
      el('div', { class: 'ap-id' },
        appIcon(a.id, 72),
        el('div', { class: 'ap-name' },
          el('h2', { text: a.storeName || a.name }),
          el('p', { class: 'sub', text: droid ? (pkg ? `Google Play · ${pkg}` : 'Not on Google Play') : [info.seller, a.bundleId].filter(Boolean).join(' · ') }),
          droid
            ? (pkg ? el('a', { class: 'btn ap-store', href: `https://play.google.com/store/apps/details?id=${encodeURIComponent(pkg)}`, target: '_blank', rel: 'noopener noreferrer', text: 'See on Google Play' }) : el('span', { class: 'chip', text: 'Not on Google Play' }))
          : info.url
            ? el('a', { class: 'btn ap-store', href: info.url, target: '_blank', rel: 'noopener noreferrer', text: 'See on the App Store' })
            : el('span', { class: 'chip', text: 'Not on the App Store yet' }))),
      el('dl', { class: 'ap-facts' }, facts.map(([l, v]) => el('div', l === 'Listings' ? { id: 'ap-fiches' } : {}, el('dt', { text: l }), v === WAIT ? el('dd', {}, el('span', { class: 'skel sp-sk-line', style: 'width:72px;height:14px' })) : el('dd', { text: v })))));

    // Figures of the period.
    const c = agg('daily', r.start, r.end), p = agg('daily', r.pStart, r.pEnd);
    const s = (m) => series(m, r.start, r.end).map((d) => d.v);
    const w = a.ratingWorld?.count ? a.ratingWorld : null;
    kpiStrip($('#kpi-app'), [
      { label: 'Downloads', m: 'downloads', cur: c.downloads, prev: p.downloads, format: fmt.int, spark: s('downloads') },
      { label: 'Revenue', m: 'revenue', cur: allRev(c), prev: allRev(p), format: fmt.eur, spark: s(revMetric()), note: c.adRevenue || p.adRevenue ? adsNote(c) : undefined },
      { label: 'Trials', m: 'trials', cur: c.trials, prev: p.trials, format: fmt.int, spark: s('trials') },
      { label: 'Paid conversions', m: 'conversions', cur: c.conversions, prev: p.conversions, format: fmt.int, spark: s('conversions') },
      { label: 'Subscribers', m: 'subscribers', cur: a.subscribers || 0, format: fmt.int, note: `today, ${nf.format(a.activeTrials || 0)} trial${a.activeTrials !== 1 ? 's' : ''} running` },
      { label: 'Rating', m: 'rating', cur: w?.rating || 0, format: (v) => (w ? `${nf1.format(v)} ★` : '—'), note: w ? `${nf.format(w.count)} rating${w.count !== 1 ? 's' : ''} worldwide, ${nf.format(w.countries.length)} ${w.countries.length !== 1 ? 'countries' : 'country'}` : 'no rating yet' },
    ]);
    const ms = periodMarkers(r.start, r.end);
    if (!chartGap($('#ap-dl-chart'), 'downloads')) lineChart($('#ap-dl-chart'), series('downloads', r.start, r.end), series('downloads', r.pStart, r.pEnd), { label: 'Downloads', markers: ms });
    if (!chartGap($('#ap-rev-chart'), 'revenue')) lineChart($('#ap-rev-chart'), series('revenue', r.start, r.end), series('revenue', r.pStart, r.pEnd), { money: true, label: 'Revenue', markers: ms });

    // Conversion, step by step.
    $('#ap-rates').replaceChildren(...RATE_ROWS.map(([k, label, num, den, needsAnalytics]) => {
      const waiting = needsAnalytics && !analyticsLive('pageViews');
      const v = waiting ? null : div(num === 'pageViews' && den === 'impressions' ? iosOnly(c, 'pageViews') : c[num], c[den]);
      return el('div', {},
        el('dt', { text: label }),
        el('dd', {},
          el('span', { class: `ap-rate ${rateCls(v, k)}`, text: v == null ? '—' : pct(v) }),
          el('span', { class: 'sub', text: waiting ? 'waiting for Apple Analytics reports' : `${nf.format(c[num] || 0)} of ${nf.format(c[den] || 0)}, benchmark ${pct(BENCH[k][1], 0)}` })));
    }));

    // Everything that changed for this app, whatever the period.
    const all = markersIn('0000-00-00', '9999-12-31');
    markerList($('#ap-markers'), all, false);
    $('#ap-markers-none').hidden = all.length > 0;

    // Search positions.
    const rt = $('#t-ap-ranks');
    if (!RK && !rkTried) { skelTable(rt, 'ap-ranks'); loadRanks().then(() => state.view === 'app' && render()); }
    else {
      const rows = (RK?.rows || []).filter((x) => x.tracked && String(x.appId) === String(a.id)).map(rkRow);
      const top = rows.filter((x) => x.cur > 0 && x.cur <= 10).length;
      $('#ap-ranks-hint').textContent = rows.length ? `${nf.format(rows.length)} tracked term${rows.length !== 1 ? 's' : ''}, ${nf.format(top)} of them in the top 10.` : '';
      table(rt, 'ap-ranks', [
        { key: 'term', label: 'Term', cell: (x) => el('span', { class: 'name', text: x.term }) },
        { key: 'country', label: 'Country', fmt: (v) => regionName(v) },
        { key: 'source', label: 'Type', fmt: (v) => RK_SRC[v] || v },
        { key: 'pos', label: 'Rank', num: true, fmt: (_, x) => rkText(x.cur), cls: (x) => (x.cur > 0 && x.cur <= 10 ? 'rate ok' : x.cur === 0 ? 'rate bad' : '') },
        { key: 'change', label: 'Over 7 days', num: true, cell: (x) => (x.change == null ? document.createTextNode('—') : el('span', { class: `delta ${x.change > 0 ? 'up' : x.change < 0 ? 'down' : 'flat'}`, text: x.change === 0 ? 'stable' : `${x.change > 0 ? '+' : '−'}${nf.format(Math.abs(x.change))}` })) },
        { key: 'best', label: 'Best', num: true, fmt: (v) => rkText(v) },
      ], rows, { defaultSort: { key: 'pos', dir: 1 }, limit: 400, pageSize: 8, empty: a.icon ? ['No tracked terms yet', 'The first snapshot arrives within a day of going live.'] : ['App not on the App Store yet', 'Rankings are collected as soon as it is live.'] });
    }

    // Where the downloads come from.
    const cty = [...agg('byCountry', r.start, r.end, (row, i) => row[i.country]).entries()].filter(([, v]) => v.downloads || v.revenue || v.trials).map(([cc, v]) => ({ cc, name: regionName(cc), ...v }));
    const maxD = Math.max(0, ...cty.map((x) => x.downloads));
    table($('#t-ap-countries'), 'ap-countries', [
      { key: 'name', label: 'Country', cell: (x) => el('span', { class: 'name', text: x.name }) },
      { key: 'downloads', label: 'Downloads', num: true, fmt: fmt.int },
      { key: 'share', label: 'Share', cell: (x) => minibar(x.downloads, maxD) },
      { key: 'trials', label: 'Trials', num: true, fmt: fmt.int },
      { key: 'revenue', label: 'Revenue', num: true, fmt: fmt.eur },
    ], cty, { defaultSort: { key: 'downloads', dir: -1 }, pageSize: 8 });
    // Ratings in every storefront, with the worldwide total first.
    const rw = a.ratingWorld || { count: 0, rating: null, countries: [] };
    const maxR = Math.max(0, ...rw.countries.map((x) => x.count));
    $('#ap-ratings-hint').textContent = rw.count ? `Worldwide: ${nf1.format(rw.rating)} ★, ${nf.format(rw.count)} rating${rw.count !== 1 ? 's' : ''} in ${nf.format(rw.countries.length)} ${rw.countries.length !== 1 ? 'countries' : 'country'}${rw.partial ? ' (some countries did not answer)' : ''}.` : '';
    table($('#t-ap-ratings'), 'ap-ratings', [
      { key: 'name', label: 'Country', cell: (x) => el('span', { class: 'name', text: x.name }) },
      { key: 'rating', label: 'Rating', num: true, fmt: (v) => (v ? `${nf1.format(v)} ★` : '—') },
      { key: 'count', label: 'Ratings', num: true, fmt: fmt.int },
      { key: 'share', label: 'Share', cell: (x) => minibar(x.count, maxR) },
    ], rw.countries.map((x) => ({ ...x, name: regionName(x.cc) })), { defaultSort: { key: 'count', dir: -1 }, pageSize: 8, empty: ['No ratings yet', 'No ratings on the App Store, in any country.'] });
    const src = [...agg('bySource', r.start, r.end, (row, i) => row[i.source]).entries()].map(([k, v]) => ({ name: k, ...withShown(v), conv: div(v.viewDownloads, v.pageViews) }));
    table($('#t-ap-sources'), 'ap-sources', [
      { key: 'name', label: 'Source', cell: (x) => el('span', { class: 'name', text: x.name }) },
      { key: 'impTot', m: 'impressions', label: 'Impressions', num: true, fmt: fmt.int },
      { key: 'pvTot', m: 'pageViews', label: 'Page views', num: true, fmt: fmt.int },
      { key: 'downloads', label: 'Downloads', num: true, fmt: fmt.int },
      { key: 'conv', label: 'Page → download', num: true, fmt: (v) => pct(v), cls: (x) => rateCls(x.conv, 'page') },
    ], src, { defaultSort: { key: android() ? 'downloads' : 'impTot', dir: -1 }, pageSize: 8, empty: live ? undefined : NOT_YET });

    // The store page itself, in the language picked (loads after the first draw).
    storePanel(a);

    // Alerts and purchases of this app, newest first. Both lists load after the first draw: appActivity() runs again then.
    appActivity(a);

    $('#ap-more').replaceChildren(el('span', { class: 'sub', text: 'This app in the other views:' }), ...AP_MORE.map(([v, l]) => {
      const b = el('button', { type: 'button', class: 'chip-btn', text: l });
      b.addEventListener('click', () => go(v, a.id));
      return b;
    }));
  }
  function appActivity(a = F && state.view === 'app' ? appById(state.app) : null) {
    if (!a) return;
    if (AL == null) { $('#ap-activity').replaceChildren(el('li', {}, el('div', { class: 'skel', style: 'height:48px' }))); return; }
    const acts = [
      ...(AL || []).filter((x) => String(x.app) === String(a.id)).map((x) => ({ at: x.at, node: () => el('li', {}, el('time', { datetime: x.at, text: timeFmt(x.at) }), el('span', { class: 'lf-what' }, el('span', { class: `prio ${x.level}`, text: AL_LABEL[x.level] || x.level }), el('span', { text: `${x.title}. ${x.text}` })), el('span')) })),
      ...liveEvents().map((x) => ({ at: x.at, node: () => feedItem(x) })),
    ].sort((x, y) => (x.at < y.at ? 1 : -1)).slice(0, 12);
    $('#ap-activity').replaceChildren(...(acts.length ? acts.map((x) => x.node()) : [el('li', { class: 'empty' }, el('span', { text: 'No alerts or purchases for this app in the last 30 days.' }))]));
  }
  // ---------- store listing preview, one language at a time ----------
  // UB.store({ app }) gives the app's localisations (App Store Connect) and UB.store({ app, locale }) the listing:
  // live from the App Store in that storefront and language, and the version being prepared from App Store Connect.
  const SP = { lists: {}, pages: {}, locale: {}, src: {}, tried: {}, err: {}, ratio: {} };
  const langName = (() => { try { const dn = new Intl.DisplayNames(['en'], { type: 'language' }); return (l) => { try { const n = dn.of(l); return n ? n[0].toUpperCase() + n.slice(1) : l; } catch { return l; } }; } catch { return (l) => l; } })();
  const RTL = /^(ar|he|fa|ur)\b/;
  const NEXT_STATE = { PREPARE_FOR_SUBMISSION: 'in preparation', WAITING_FOR_REVIEW: 'waiting for review', IN_REVIEW: 'in review', PENDING_DEVELOPER_RELEASE: 'accepted, to release', PENDING_APPLE_RELEASE: 'accepted, release in progress', PROCESSING_FOR_DISTRIBUTION: 'accepted, release in progress', REJECTED: 'rejected', METADATA_REJECTED: 'metadata rejected', DEVELOPER_REJECTED: 'removed from review', READY_FOR_REVIEW: 'ready to submit', ACCEPTED: 'accepted', INVALID_BINARY: 'invalid build' };
  const spGet = (key, params) => (SP.pages[key] ??= UB.store(params).catch((e) => { delete SP.pages[key]; throw e; }));
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  // The language shown first: the one picked before, else US English when live, else the first live one.
  const spPick = (id, list) => (SP.locale[id] && list.locales.some((l) => l.locale === SP.locale[id]) ? SP.locale[id]
    : (list.locales.find((l) => l.locale === 'en-US' && l.live) || list.locales.find((l) => l.live) || list.locales[0])?.locale);
  // Screenshots are decoded before the listing shows (never as thin grey bars filling one by one), and their shape is
  // kept so the strip can be sized to span the panel. A slow image does not hold the listing more than 5 seconds.
  const SHOT_RATIO = 1290 / 2796; // iPhone portrait, until the real one is known
  function spShots(page) {
    const urls = [...new Set([...(page?.live?.shots || []), ...(page?.next?.shots || [])])].filter((u) => !(u in SP.ratio)).slice(0, 12);
    const one = (u) => new Promise((res) => {
      const i = new Image();
      i.referrerPolicy = 'no-referrer';
      i.onload = () => { SP.ratio[u] = i.naturalWidth && i.naturalHeight ? i.naturalWidth / i.naturalHeight : SHOT_RATIO; (i.decode ? i.decode().catch(() => {}) : Promise.resolve()).then(res); };
      i.onerror = () => { SP.ratio[u] = SHOT_RATIO; res(); };
      i.src = u;
    });
    return Promise.race([Promise.allSettled(urls.map(one)), sleep(5000)]);
  }
  // The app's languages, then its listing in `pick` (or the first language shown), screenshots included. Never throws:
  // a failure is kept in SP.err (the panel offers to try again), SP.tried says the first load was asked.
  function spLoad(id, pick) {
    const k = `store:${id}|${pick || ''}`;
    return (INF[k] ??= (async () => {
      try {
        if (!SP.lists[id]) {
          try { SP.lists[id] = await spGet(id, { app: id }); delete SP.err[id]; } catch { SP.err[id] = true; return; }
        }
        const loc = pick || spPick(id, SP.lists[id]);
        const key = `${id}|${loc}`;
        if (!loc || SP.pages[`${key}|done`]) return;
        try { const page = await spGet(key, { app: id, locale: loc }); await spShots(page); SP.pages[`${key}|done`] = page; delete SP.err[key]; } catch { SP.err[key] = true; }
      } finally { if (!pick) SP.tried[id] = true; }
    })().finally(() => { INF[k] = null; }));
  }
  // One skeleton in the shape of the listing: shown for the whole panel while a language loads.
  // `locale`: the language about to show (when known), so a right-to-left listing waits in a right-to-left skeleton,
  // laid out like the listing it turns into (the figures row stays left to right, as there).
  function spSkeleton(locale) {
    const dir = locale && RTL.test(locale) ? 'rtl' : 'ltr';
    const line = (w, h = 12) => el('span', { class: 'skel sp-sk-line', style: `width:${w};height:${h}px` });
    return el('div', { class: 'sp-card sp-wait', 'aria-hidden': 'true', 'data-dir': dir },
      el('div', { class: 'sp-head', dir },
        el('div', { class: 'sp-top', dir }, el('span', { class: 'skel sp-icon' }), el('div', { class: 'sp-id' }, line('min(320px, 60vw)', 22), line('min(240px, 50vw)', 14), line('160px'))),
        el('div', { class: 'sp-meta', dir: 'ltr' }, [0, 1, 2].map(() => el('div', {}, line('56px', 10), line('110px', 14))))),
      el('div', { class: 'ap-shots sp-shots' }, d3.range(7).map(() => el('span', { class: 'skel sp-shot-sk' }))),
      el('div', { class: 'sp-texts', dir }, [0, 1].map(() => el('div', { class: 'sp-sec' }, line('120px', 14), line('100%'), line('96%'), line('88%'), line('64%')))));
  }
  function storePanel(a) {
    $('#ap-store').hidden = OFF.has('store-page');
    if (OFF.has('store-page')) return;
    const id = String(a.id), sel = $('#sp-locale'), body = $('#sp-body'), note = $('#sp-note'), g = $('#sp-src');
    const list = SP.lists[id];
    // Waiting: the note, the version switch and the listing turn into one skeleton together, so the panel never shows the
    // new language next to the old storefront's text.
    const wait = (locale) => {
      note.replaceChildren(el('span', { class: 'skel sp-sk-line', style: 'width:min(460px, 80%);height:12px' }));
      g.hidden = true; body.setAttribute('aria-busy', 'true');
      const dir = locale && RTL.test(locale) ? 'rtl' : 'ltr';
      if ($('.sp-wait', body)?.dataset.dir !== dir) body.replaceChildren(spSkeleton(locale));
    };
    const fail = (errKey) => {
      note.textContent = ''; g.hidden = true; body.removeAttribute('aria-busy');
      const b = el('button', { type: 'button', class: 'btn', text: 'Try again' });
      b.addEventListener('click', () => { delete SP.err[errKey]; storePanel(a); });
      body.replaceChildren(el('div', { class: 'empty' }, el('strong', { text: 'The product page could not be read' }), el('span', { text: 'Apple did not answer this time.' }), el('span', { class: 'acts' }, b)));
    };
    const fiches = $('#ap-fiches');
    if (!list) {
      sel.replaceChildren(); sel.disabled = true; delete sel.dataset.app;
      if (SP.err[id]) { if (fiches) fiches.hidden = true; fail(id); return; }
      wait(SP.locale[id]);
      spLoad(id).then(() => { if (state.view === 'app' && String(state.app) === id) storePanel(a); });
      return;
    }
    // Facts strip: how many store listings the app has, next to the languages of the app itself.
    if (fiches) {
      fiches.hidden = !list.locales.length;
      fiches.querySelector('dd').textContent = listingsText(list);
      fiches.title = `App Store listings: ${list.locales.map((l) => l.locale).join(', ')}`;
    }
    const factLang = [...$$('.ap-facts > div')].find((d) => d.querySelector('dt')?.textContent === 'Languages');
    if (factLang && list.appLanguages?.length) factLang.title = `App languages: ${list.appLanguages.join(', ')}`;
    if (!list.locales.length) {
      sel.replaceChildren(); sel.disabled = true; note.textContent = ''; g.hidden = true; body.removeAttribute('aria-busy');
      body.replaceChildren(el('p', { class: 'empty', text: list.asc ? 'No product page for this app.' : 'App Store Connect is not answering and the app is not live: no product page to show.' }));
      return;
    }
    const pick = spPick(id, list);
    SP.locale[id] = pick;
    sel.disabled = false;
    if (sel.dataset.app !== id || sel.options.length !== list.locales.length) {
      sel.dataset.app = id;
      sel.replaceChildren(...list.locales.map((l) => el('option', { value: l.locale, text: `${langName(l.locale.startsWith('zh') ? l.locale : l.locale.split('-')[0])} · ${flag(l.cc)} ${regionName(l.cc.toUpperCase())}${l.live ? '' : ' · not live yet'}` })));
      sel.onchange = () => { SP.locale[id] = sel.value; storePanel(a); };
    }
    sel.value = pick;
    const L = list.locales.find((l) => l.locale === pick);
    const key = `${id}|${pick}`;
    const page = SP.pages[`${key}|done`];
    if (!page) {
      if (SP.err[key]) { fail(key); return; }
      wait(pick);
      spLoad(id, pick).then(() => { if (state.view === 'app' && String(state.app) === id && SP.locale[id] === pick) storePanel(a); });
      return;
    }
    body.removeAttribute('aria-busy');
    // Which version to show: the one on the store, or the one being prepared.
    const srcs = [page.live ? ['live', 'Live'] : null, page.next ? ['next', `Version ${page.next.version}`] : null].filter(Boolean);
    let src = SP.src[id];
    if (!srcs.some(([k]) => k === src)) src = srcs[0]?.[0];
    g.hidden = srcs.length < 2;
    g.replaceChildren(...srcs.map(([k, label]) => {
      const b = el('button', { type: 'button', role: 'radio', 'aria-checked': String(k === src), text: label });
      b.addEventListener('click', () => { SP.src[id] = k; storePanel(a); });
      return b;
    }));
    const where = `${regionName(L.cc.toUpperCase())} storefront, in ${langName(pick.startsWith('zh') ? pick : pick.split('-')[0]).toLowerCase()}`;
    const nextTxt = page.next ? `version ${page.next.version} ${NEXT_STATE[page.next.state] || page.next.state?.toLowerCase().replaceAll('_', ' ') || ''}`.trim() : '';
    if (!src) { note.textContent = where; body.replaceChildren(el('p', { class: 'empty', text: 'Nothing to show for this language.' })); return; }
    const x = src === 'live' ? page.live : page.next;
    note.textContent = src === 'live'
      ? `${where}, as it is live (version ${x.version}).${x.fallback ? ' Note: Apple shows another language here than the one of the product page, because the storefront does not offer this language.' : ''}`
      : L.live ? `${where}: ${nextTxt}, from App Store Connect. Not live yet.`
        : `This language exists in App Store Connect but is not live yet: ${nextTxt}. Preview from App Store Connect.`;
    body.replaceChildren(storeListing(a, x, pick, src, body.clientWidth));
  }
  const listingsText = (list) => { const live = list.locales.filter((l) => l.live).length, soon = list.locales.length - live; return `${nf.format(live)}${soon ? ` + ${nf.format(soon)} upcoming` : ''}`; };
  // The listing itself: an original layout with the store's content, in the order the store shows it. `W`: the width it
  // gets, so the screenshots can be sized to span it (between a floor and a ceiling; past the floor the strip scrolls).
  function storeListing(a, x, locale, src, W) {
    const rtl = RTL.test(locale);
    const inApp = a.model === 'Subscription' || a.model === 'In-app purchase';
    const icon = x.icon ? el('img', { class: 'sp-icon', src: x.icon, alt: '', width: 96, height: 96, decoding: 'async', referrerpolicy: 'no-referrer' }) : appIcon(a.id, 96);
    const price = [x.price || (src === 'next' ? null : '—'), inApp ? 'In-app purchases' : null].filter(Boolean).join(' · ');
    const stars = x.count ? `${nf1.format(x.rating)} ★ · ${nf.format(x.count)} ratings` : src === 'live' ? 'No rating yet in this storefront' : null;
    const shots = x.shots || [];
    const ratio = (u) => SP.ratio[u] || SHOT_RATIO;
    const narrow = (W || 0) < 640, gap = 12;
    const fit = shots.length && W ? (W - gap * (shots.length - 1)) / shots.reduce((t, u) => t + ratio(u), 0) : 0;
    const shotH = Math.round(Math.max(narrow ? 240 : 320, Math.min(narrow ? 360 : 560, fit || 420)));
    const block = (title, text, max, sub) => (text ? el('section', { class: 'sp-sec' }, el('h3', { class: 'ap-h3' }, title, sub ? el('span', { class: 'sp-sub', text: sub }) : null), longText(text, max)) : null);
    return el('div', { class: 'sp-card' },
      // The whole head follows the language's direction, so in Arabic, Hebrew or Urdu the icon and name sit on the right
      // and the figures on the left; the figures keep their English labels, so they stay left to right inside.
      el('div', { class: 'sp-head', dir: rtl ? 'rtl' : 'ltr' },
        el('div', { class: 'sp-top', lang: locale, dir: rtl ? 'rtl' : 'ltr' },
          icon,
          el('div', { class: 'sp-id' },
            el('p', { class: 'sp-name', text: x.name || a.storeName || a.name }),
            x.subtitle ? el('p', { class: 'sp-subtitle', text: x.subtitle }) : null,
            el('p', { class: 'sp-seller', text: [x.seller, x.genre].filter(Boolean).join(' · ') }))),
        el('dl', { class: 'sp-meta', dir: 'ltr' },
          stars ? el('div', {}, el('dt', { text: 'Rating' }), el('dd', { text: stars })) : null,
          price ? el('div', {}, el('dt', { text: 'Price' }), el('dd', { text: price })) : null,
          x.age ? el('div', {}, el('dt', { text: 'Age rating' }), el('dd', { text: x.age })) : null)),
      x.promo ? el('p', { class: 'sp-promo', lang: locale, dir: rtl ? 'rtl' : 'ltr', text: x.promo }) : null,
      shots.length
        ? el('div', { class: 'ap-shots sp-shots', tabindex: '0', role: 'group', 'aria-label': 'iPhone screenshots of the product page', style: `--shot-h:${shotH}px` }, shots.map((u, j) => el('img', { src: u, alt: `Screenshot ${j + 1} of ${shots.length}`, width: Math.round(shotH * ratio(u)), height: shotH, style: `aspect-ratio:${ratio(u)}`, loading: j < 8 ? 'eager' : 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' })))
        : el('p', { class: 'empty', text: src === 'next' ? 'No iPhone screenshots specific to this language: the product page uses those of the primary language.' : 'No iPhone screenshots on this product page.' }),
      el('div', { class: 'sp-texts', lang: locale, dir: rtl ? 'rtl' : 'ltr' },
        block('Description', x.description, 360),
        block('What\'s New', x.whatsNew, 280, [`version ${x.version}`, x.released ? shortDate(x.released) : null].filter(Boolean).join(', '))));
  }
  // A long text cut after `max` characters, with a button to read the rest.
  function longText(text, max) {
    const p = el('p', { class: 'ap-text', text: text.length > max ? `${text.slice(0, max).trimEnd()}…` : text });
    if (text.length <= max) return p;
    const b = el('button', { type: 'button', class: 'linkbtn', 'aria-expanded': 'false', text: 'Read all' });
    b.addEventListener('click', () => { const open = b.getAttribute('aria-expanded') !== 'true'; b.setAttribute('aria-expanded', String(open)); p.textContent = open ? text : `${text.slice(0, max).trimEnd()}…`; b.textContent = open ? 'Show less' : 'Read all'; });
    return el('div', {}, p, b);
  }
  // Open a view for one app (or for all of them), from inside the page.
  function go(view, app) { state.view = view; state.app = app; resetPages(); render(); window.scrollTo({ top: 0 }); }
  // The app's name as a link to its page.
  function appLink(id, sub) {
    const a = el('a', { class: 'app-link', href: `#app?app=${encodeURIComponent(id)}`, title: `Open the page for ${appName(id)}` }, appCell(id, sub));
    a.addEventListener('click', (ev) => { if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button) return; ev.preventDefault(); go('app', id); });
    return a;
  }

  // ---------- the Explorer view (web/explore.js): any keyword, no app, several countries ----------
  let EX = null;
  function exploreView() {
    if (!globalThis.ExploreView) return;
    EX ??= globalThis.ExploreView({
      $, el, nf, flag, regionName, appTag, appById, table, minibar, skelTable, failTable,
      ranks: () => RK,
      // A new search is a step Back undoes; the view redraws from the address.
      setQuery: (q, c) => { state.xq = q; state.xc = c; render(); },
    });
    if (!RK && !rkTried) loadRanks().then(() => EX.ranksLoaded());
    EX.render({ q: state.xq, c: state.xc });
  }
  const TITLES = { overview: 'Overview', live: 'Live', opportunities: 'Opportunities', acquisition: 'Acquisition', store: 'App Store page and events', engagement: 'Engagement', retention: 'Retention', crashes: 'Quality', calendar: 'Store calendar', revenue: 'Monetization', countries: 'Countries', keywords: 'Keywords', explore: 'Explorer', apps: 'Apps', app: 'App' };
  // Views where the period picker does not apply get their own line under the title.
  const NO_PERIOD = { calendar: 'Eight weeks of in-app events, product page tests and releases, by app', live: 'Purchases and subscriptions as RevenueCat reports them', keywords: 'Tracked rankings, terms to target and live search at Apple', explore: 'Any keyword, no app, compared across several countries' };
  const RENDER = { overview, live: liveView, acquisition, store, engagement, retention, crashes, calendar, revenue, countries, keywords: () => { kwsSync(); keywords(); }, explore: exploreView, opportunities: opportunitiesView, alerts: () => { state.view = 'opportunities'; histReplace = true; render(); }, apps: (r) => appsTable($('#t-apps'), r, false), app: appPage };
  // Views that only hold App Store data (store listing, keywords, calendar, opportunities): the platform switch is hidden there.
  const NO_OS = { store: 1, keywords: 1, explore: 1, calendar: 1, opportunities: 1, alerts: 1 };
  // All / iOS / Android: shown once Google Play figures exist.
  function drawOsBar() {
    const bar = $('#os-bar');
    bar.hidden = !F.play || state.view in NO_OS;
    $$('button', bar).forEach((b) => b.setAttribute('aria-checked', String(b.dataset.os === state.os)));
    // App Store-only panels disappear under the Android filter, everywhere.
    $$('.ios-only').forEach((x) => { x.hidden = android(); });
    const note = $('#os-note');
    const app = state.view === 'app' ? appById(state.app) : null;
    const text = state.os !== 'android' ? ''
      : state.view in NO_OS ? 'This view covers only the App Store: the Android filter does not apply here.'
      : app && !onPlay(app.id) ? 'This app is not on Google Play: nothing to show for Android.'
      : !playOpen() ? 'Android filter: Google has not opened the Play Console bulk reports yet, so Android downloads, revenue and countries are empty for now. App Store-only metrics are hidden.'
      : '';
    note.hidden = !text; note.textContent = text;
  }
  // ---------- what a view waits for before it is drawn ----------
  // The figures (F) come in one file; the rest comes from other calls (live feed, alerts, rankings, keyword targets, the
  // store listing, the map). A view is drawn once what it shows is in, or failed, or GATE_MAX passed: until then one
  // skeleton stands in place of the view, never panels that fill in one by one. Returns the loads still to wait for.
  const GATE_MAX = 12_000;
  const gaveUp = new Set();
  let gateSeq = 0;
  function pending(view = state.view, app = state.app) {
    const w = [];
    // A refresh of data already on screen (background reloads) never holds the view.
    const need = (busy, done, start) => { if (!done) w.push(busy || start()); };
    const live = () => need(INF.live, liveKnown, loadLive);
    const alerts = () => need(INF.alerts, AL != null, loadAlerts);
    const ranks = () => need(INF.ranks, rkTried, loadRanks);
    const targets = () => need(INF.targets, kwTried, loadKeywords);
    if (view === 'overview' || view === 'live') live();
    if (view === 'opportunities') { alerts(); ranks(); targets(); }
    if (view === 'keywords') { ranks(); targets(); }
    if (view === 'explore' && !OFF.has('explore')) ranks();
    if (view === 'countries') need(INF.world, G.features || G.worldTried, () => loadWorld().catch(() => {}));
    if (view === 'app' && app) {
      live(); alerts(); ranks();
      const id = String(app);
      if (!OFF.has('store-page') && state.os !== 'android') need(INF[`store:${id}|`], SP.tried[id], () => spLoad(id));
    }
    return w;
  }
  // Waits for `wait` (at most GATE_MAX), then `then()`. Only the latest call of a view runs its `then`.
  function gate(key, wait, then) {
    const seq = ++gateSeq;
    let settled = false;
    const all = Promise.allSettled(wait).then(() => { settled = true; });
    Promise.race([all, sleep(GATE_MAX)]).then(() => { if (!settled) gaveUp.add(key); if (seq === gateSeq) then(); });
  }
  function render() {
    // A view still waiting from an earlier call is dropped: this call decides what shows.
    gateSeq++; $('#main').classList.remove('waiting'); $('#main').removeAttribute('aria-busy');
    // Settings and Users: only the frame here (title, nav, which section shows); React fills the sections.
    $('#main').classList.toggle('self', state.view in SELF);
    $('.controls').hidden = state.view in SELF;
    if (state.view in SELF) {
      writeHash();
      $$('.tabs a, .side-links a[data-view]').forEach((a) => (a.dataset.view === state.view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
      $$('.view[data-view]').forEach((v) => (v.hidden = v.dataset.view !== state.view));
      $('#view-title').textContent = SELF[state.view];
      $('#st-range').textContent = '';
      document.title = `${SELF[state.view]} · Upsideboard`;
      return;
    }
    $$('.side-links a[data-view]').forEach((a) => a.removeAttribute('aria-current'));
    if (!F) { $$('.view[data-view]').forEach((v) => (v.hidden = true)); return; }
    // The app page needs an app: without one (or with one that is gone) it falls back to the list.
    if (state.view === 'app' && !appById(state.app)) { state.view = 'apps'; state.app = ''; histReplace = true; }
    const title = state.view === 'app' ? appName(state.app) : TITLES[state.view];
    const navView = state.view === 'app' ? 'apps' : state.view;
    writeHash();
    $$('.tabs a').forEach((a) => (a.dataset.view === navView ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
    $$('.view[data-view]').forEach((v) => (v.hidden = v.dataset.view !== state.view));
    const r = range();
    drawAppPicker(); drawRangePicker(r); drawOsBar();
    $('#pick-range').classList.toggle('muted', state.view in NO_PERIOD);
    $('#view-title').textContent = title;
    const salesNote = r.salesGap && !android() ? `. Sales, trials and revenue up to ${longDay(F.latestSalesDate)}: Apple hasn't published the next day yet` : '';
    const late = android() ? [] : (USAGE_VIEWS[state.view] || []).filter((k) => usageCut[k]);
    const usageNote = late.map((k) => `. ${USAGE_NAMES[k]} up to ${longDay(usageLast[k])}`).join('');
    $('#st-range').textContent = NO_PERIOD[state.view] || (r.days === 1 ? `${longDay(r.start)}, vs the previous day` : `From ${longDay(r.start)} to ${longDay(r.end)}, ${nf.format(r.days)} days, vs the previous ${nf.format(r.days)} days`) + salesNote + usageNote;
    document.title = `${unseen ? `(${unseen}) ` : ''}${title} · Upsideboard`;
    $(`#view-${state.view} > .view-error`)?.remove();
    // Data still on its way for this view: one skeleton in its place, then the whole view at once.
    const main = $('#main'), gateKey = `${state.view}|${state.app}`;
    const wait = gaveUp.has(gateKey) ? [] : pending();
    if (wait.length) {
      main.classList.add('waiting'); main.setAttribute('aria-busy', 'true');
      $('#boot-live').hidden = state.view !== 'overview' || (liveKnown && !L);
      gate(gateKey, wait, render);
      return;
    }
    // App Store-only views ignore the platform filter: they draw their App Store figures under a note.
    const keepOs = state.os;
    if (state.view in NO_OS) state.os = '';
    try { RENDER[state.view](r); } catch (e) { console.error(e); $(`#view-${state.view}`).prepend(el('p', { class: 'empty error view-error', text: 'Part of this view could not be drawn. Reload the page; if it persists, the data from the last update may be incomplete.' })); }
    finally { state.os = keepOs; }
    if (!state.app && opsReady() && !OFF.has('opportunities')) { try { opsNow(r); } catch (e) { console.error(e); } }
    // The live strip follows the chosen app, and may have had its answer before the figures were there to draw it.
    if (state.view === 'overview') drawLive(true);
  }

  // ---------- boot ----------
  // ---------- freshness: what each source covers, when the server last asked Apple, when the next report is due ----------
  const SRV = { checkedAt: null, refreshMinutes: null, probeMinutes: null }; // sent by the server on the live stream
  const hourFmt = (d) => `${d.getHours()}${d.getMinutes() ? `:${String(d.getMinutes()).padStart(2, '0')}` : ':00'}`;
  const localDay = (d) => new Date(d).toLocaleDateString('sv-SE');
  const ago = (ms) => { const m = Math.max(0, Math.round(ms / 60_000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')} min` : ''} ago` : `${Math.floor(m / 1440)} d ago`; };
  // Apple writes the Sales report of a Pacific-time day the next morning, usually by 05:00 Pacific (about 14:00 Paris time).
  function salesDue(day) {
    const t = Date.parse(`${addDays(day, 1)}T13:00:00Z`); // 05:00 at Pacific standard time
    const h = Number(new Date(t).toLocaleString('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', hour12: false })) % 24;
    return new Date(t - (h - 5) * 3600_000); // one hour earlier in summer time
  }
  // The footer lines. Only text: called every minute for the "ago" part, it never redraws a view.
  function drawStatus() {
    if (!F) return;
    const now = Date.now();
    const line = (host, main, ...more) => host.replaceChildren(main, ...more.filter(Boolean).map((m) => el('span', { class: `st-more${m.warn ? ' warn' : ''}`, text: m.text || m })));
    const next = addDays(F.latestSalesDate, 1), due = salesDue(next);
    const nextName = longDay(next);
    const at = hourFmt(due), late = now - due.getTime();
    const when = localDay(due) === localDay(now) ? `around ${at}` : localDay(due) === localDay(now + 864e5) ? `tomorrow around ${at}` : `on ${dayFmt(localDay(due))} around ${at}`;
    const expect = late < 0 ? `Report for ${nextName} expected ${when}`
      : late < 864e5 ? `Report for ${nextName} not published by Apple yet (usually ${when})`
      : { text: `Report for ${nextName} is late at Apple`, warn: true };
    const checked = Math.max(Date.parse(SRV.checkedAt || '') || 0, Date.parse(F.generatedAt) || 0);
    const stale = now - checked > Math.max(2 * (SRV.refreshMinutes || 60), 120) * 60_000;
    line($('#st-sales'), `Apple sales up to ${longDay(F.latestSalesDate)}`, expect, { text: `${stale ? 'Last checked' : 'Checked'} ${ago(now - checked)}`, warn: stale });
    const an = $('#st-analytics');
    line(an, F.latestAnalyticsDate ? `Analytics up to ${longDay(F.latestAnalyticsDate)}` : 'Apple Analytics: waiting for the first report', F.latestAnalyticsDate ? 'Apple publishes it one to two days later' : null);
    an.classList.toggle('warn', !F.latestAnalyticsDate);
    const pl = $('#st-play');
    pl.hidden = !F.play;
    if (F.play) {
      const s = F.play.status || {}, denied = String(s.stats || '').startsWith('error');
      line(pl, F.play.statsUntil ? `Google Play up to ${longDay(F.play.statsUntil)}` : 'Google Play: waiting for reports', denied ? { text: 'Grant access to Play reports in Play Console', warn: true } : 'Google publishes them one to two days later');
      pl.classList.toggle('warn', denied);
    }
    const ad = $('#st-earn');
    ad.hidden = !F.admob;
    if (F.admob) {
      const bad = !!F.admob.stale;
      line(ad, F.admob.until ? `AdMob up to ${longDay(F.admob.until)}` : 'AdMob: waiting for the first report', bad ? { text: 'AdMob could not be read at the last sync', warn: true } : 'estimated earnings, final a few days later');
      ad.classList.toggle('warn', bad);
    }
    const sv = $('#st-server');
    sv.hidden = !SRV.refreshMinutes;
    if (SRV.refreshMinutes) {
      const full = SRV.refreshMinutes === 60 ? 'every hour' : `every ${nf.format(SRV.refreshMinutes)} min`;
      sv.textContent = SRV.probeMinutes > 0 && SRV.probeMinutes < SRV.refreshMinutes ? `The server asks Apple every ${nf.format(SRV.probeMinutes)} min whether a report is out, and collects everything ${full}.` : `The server collects Apple data ${full}.`;
    }
  }
  // Display currency: the choice in ub.prefs, at the server's rates. Redrawn when either changes.
  function pickCurrency() {
    let want = 'EUR';
    try { want = (JSON.parse(window.localStorage.getItem('ub.prefs') || '{}') || {}).currency || 'EUR'; } catch {}
    const rate = money.rates[want];
    const code = rate ? want : 'EUR';
    if (code === money.code && (rate || 1) === money.rate) return false;
    money.code = code; money.rate = rate || 1;
    const name = (() => { try { return new Intl.DisplayNames(['en'], { type: 'currency' }).of(code); } catch { return code; } })();
    $$('[data-cur]').forEach((n) => (n.textContent = code === 'EUR' ? 'euros' : name));
    return true;
  }
  if (UB.fx) UB.fx().then((r) => { if (r?.rates) { money.rates = { EUR: 1, ...r.rates }; if (pickCurrency() && F) render(); } }).catch(() => {});
  pickCurrency();
  addEventListener('ub:prefs', () => { if (pickCurrency() && F) render(); });
  addEventListener('storage', (e) => { if (e.key === 'ub.prefs' && pickCurrency() && F) render(); });
  let stamp = null, warmed = false;
  let tourTried = false;
  let firstTries = 0;
  async function load() {
    try {
      // "no-cache": the browser asks the server each time, and gets a 304 with no body when it already holds this version.
      const got = await UB.facts();
      if (!got) { if (!F) showNoData(); return; }
      const next = got.facts;
      // Same data as on screen: nothing to redraw (the page keeps its scroll, its open menus and its sort).
      if (F && next.generatedAt === stamp) { drawStatus(); return; }
      F = next; stamp = next.generatedAt; evAppMemo.clear();
      for (const k of ['daily', 'bySource', 'byCountry', 'byDevice', 'byPage', 'byReferrer', 'byVersion', 'byProduct', 'byProductPage']) if (F[k]) T[k] = unpack(F[k]);
      setUsageLast();
      for (const k of Object.keys(T)) if (k.startsWith('p:') || k.startsWith('a:')) delete T[k];
      // AdMob ad revenue (facts.admob), when connected.
      // Only the shape with ad measures of their own: an older one (revenue, impressions) would add to the store's.
      if (F.admob) for (const k of ['daily', 'byCountry']) if (F.admob[k]?.rows?.length && F.admob[k].cols?.includes('adRevenue')) T[`a:${k}`] = unpack(F.admob[k]);
      // Google Play twins of the App Store tables (only for apps that are also on Android).
      if (F.play) for (const k of ['daily', 'byCountry', 'bySource', 'byDevice', 'byVersion', 'byProduct', 'ratings', 'vitals']) if (F.play[k]?.rows?.length) T[`p:${k}`] = unpack(F.play[k]);
      if (!F.play) state.os = '';
      if (state.app && !appById(state.app)) state.app = '';
      drawStatus();
      $('#load-error')?.remove();
      $('#no-data')?.remove();
      // First draw: the loading screen stays up until the view on screen has everything it shows, the live strip and
      // the alerts (sidebar count) included. Background reloads redraw at once.
      if ($('#main').classList.contains('booting')) {
        let settled = false;
        // The live feed and the alerts were asked for at boot: wait on those answers, not on a second request.
        await Promise.race([Promise.allSettled([...pending(), liveKnown ? null : (INF.live || loadLive()), AL ? null : (INF.alerts || loadAlerts())]).then(() => { settled = true; }), sleep(GATE_MAX)]);
        if (!settled) gaveUp.add(`${state.view}|${state.app}`); // past the cap, show what is there, no second wait
        if (next !== F) return; // a newer load drew meanwhile
      }
      $('#main').classList.remove('booting', 'failed');
      render();
      // First connection: the tour starts by itself once, when this page load first shows figures (not when a
      // background reload brings them in while the person is already looking at the page).
      if (!tourTried) { tourTried = true; window.ubTour?.auto(); }
      // Keywords and positions are read only when their view opens; once the page is drawn and idle they are fetched
      // ahead, so that view opens at once.
      if (!warmed) {
        warmed = true;
        (window.requestIdleCallback || ((f) => setTimeout(f, 1500)))(() => {
          if (!kwTried) loadKeywords().then(() => state.view === 'keywords' && render());
          if (!rkTried) loadRanks().then(() => (state.view === 'keywords' || state.view === 'app') && render());
        }, { timeout: 5000 });
      }
    } catch (e) {
      if (F) { $('#main').classList.remove('booting'); return; } // a failed background reload keeps what is on screen
      // The first load can be slow right after the server restarted: try twice more, quickly, before showing an error
      // (the loading screen stays up meanwhile).
      if (firstTries < 2 && $('#main').classList.contains('booting')) { firstTries++; setTimeout(load, 3000); return; }
      // The views stay untouched (only hidden), so the next successful load can draw into them.
      $('#main').classList.remove('booting');
      $('#main').classList.add('failed');
      if (state.view in SELF) render(); // Settings and Users do not need the figures
      $('#st-range').textContent = '';
      $('#load-error')?.remove();
      $('#main').prepend(el('div', { class: 'panel', id: 'load-error' }, el('div', { class: 'empty' }, el('strong', { class: 'error', text: 'The data could not be loaded' }), el('span', { text: `${e.message} Retrying automatically in one minute.` }))));
      setTimeout(load, 60_000);
    }
  }
  // No figures yet. Either no App Store Connect key was added (point to the page that adds one), or the first sync is
  // still running: say so, ask again every 30 seconds until the figures are there, and offer the tour meanwhile.
  // The server answers null, not an error, in both cases.
  let firstSyncPoll = null;
  async function showNoData() {
    tourTried = true;
    let conns = null;
    // At most 10 s: a request that never answers must not leave the loading screen up.
    try { conns = UB.connections ? (await Promise.race([UB.connections(), sleep(10000).then(() => null)]))?.connections ?? null : null; } catch { conns = null; }
    if (F) return; // the figures arrived while the connections were being read
    // No connection of any kind yet (a first login lands here): the next step is adding a key, on Connections.
    if (Array.isArray(conns) && conns.length === 0 && !(state.view in SELF)) { location.replace('/connections'); return; }
    // Only now is the board shown: leaving for Connections above keeps the loading screen (main stays "booting").
    $('#main').classList.remove('booting', 'failed');
    $('#st-range').textContent = '';
    $$('.view[data-view]').forEach((v) => (v.hidden = true));
    if (state.view in SELF) render();
    const asc = (conns || []).filter((c) => c.provider === 'app_store_connect');
    const running = asc.filter((c) => c.status === 'syncing' || c.status === 'ok');
    const failed = asc.find((c) => c.status === 'error');
    const stopPoll = () => { if (firstSyncPoll) { clearInterval(firstSyncPoll); firstSyncPoll = null; } };
    const tour = () => el('button', { type: 'button', class: 'btn', 'data-tour': '', text: 'Take the tour' });
    let body;
    if (running.length) {
      const since = Math.min(...running.map((c) => new Date(c.createdAt).getTime() || Date.now()));
      const min = Math.max(0, Math.round((Date.now() - since) / 60_000));
      body = [
        el('strong', { text: 'Your first sync is running' }),
        el('span', { text: `Upsideboard is reading up to six months of App Store reports. It started ${min < 1 ? 'just now' : min === 1 ? 'a minute ago' : `${min} minutes ago`} and usually takes 5 to 15 minutes. This page fills in by itself.` }),
        el('span', { class: 'acts' }, tour(), el('a', { class: 'btn', href: '/connections', text: 'Connections' })),
      ];
      if (!firstSyncPoll) firstSyncPoll = setInterval(() => { if (F) { clearInterval(firstSyncPoll); firstSyncPoll = null; } else load(); }, 30_000);
      syncPopup(running[0].id);
    } else if (failed) {
      stopPoll();
      body = [
        el('strong', { text: 'The first sync failed' }),
        el('span', { class: 'error', text: failed.lastError || 'Sync failed on the server.' }),
        el('span', { text: 'It is tried again within 4 hours, or now with Sync now on the Connections page.' }),
        el('span', { class: 'acts' }, el('a', { class: 'btn primary', href: '/connections', text: 'Open Connections' }), tour()),
      ];
    } else if (asc.length) {
      stopPoll();
      body = [
        el('strong', { text: 'Your App Store Connect key stopped working' }),
        el('span', { text: asc[0].lastError || 'Apple refused it. Add a new key on the Connections page.' }),
        el('span', { class: 'acts' }, el('a', { class: 'btn primary', href: '/connections', text: 'Open Connections' })),
      ];
    } else {
      stopPoll();
      body = [
        el('strong', { text: 'No figures yet' }),
        el('span', { text: 'Add an App Store Connect key: the first sync takes 5 to 15 minutes, then this page fills in.' }),
        el('span', { class: 'acts' }, el('a', { class: 'btn primary', href: '/connections', text: 'Add a connection' }), tour()),
      ];
    }
    const panel = el('div', { class: 'panel', id: 'no-data' }, el('div', { class: 'empty' }, body));
    $$('[data-tour]', panel).forEach((b) => b.addEventListener('click', () => window.ubTour?.start()));
    const was = $('#no-data');
    if (was) was.replaceWith(panel); else $('#main').prepend(panel);
  }
  // Once per key, the first time its sync is seen running: a note that says to wait, with the tour as the thing to do meanwhile.
  function syncPopup(id) {
    if (!window.ubTour || typeof HTMLDialogElement !== 'function') return;
    const k = `ub.syncNote.${id}`;
    try { if (localStorage.getItem(k)) return; localStorage.setItem(k, '1'); } catch { return; }
    const d = el('dialog', { class: 'sync-note', 'aria-labelledby': 'sync-note-t', tabindex: '-1', autofocus: '' },
      el('p', { class: 'sync-note-t', id: 'sync-note-t', text: 'Your App Store data is on its way' }),
      el('p', { text: 'Upsideboard is reading up to six months of reports from Apple. The first sync takes 5 to 15 minutes, and this page fills in by itself: you can leave it open.' }),
      el('p', { text: 'Meanwhile, a one-minute tour of what you will find here.' }),
      el('div', { class: 'acts' },
        el('button', { type: 'button', class: 'btn primary', value: 'tour', text: 'Show me around' }),
        el('button', { type: 'button', class: 'btn', value: 'later', text: 'Later' })));
    $$('button', d).forEach((b) => b.addEventListener('click', () => d.close(b.value)));
    d.addEventListener('close', () => { const go = d.returnValue === 'tour'; d.remove(); if (go) window.ubTour.start(); });
    document.body.append(d);
    d.showModal();
  }
  function boot() {
    $$('.tabs a').forEach((a) => { if (OFF.has(a.dataset.view)) a.hidden = true; });
    // A nav heading whose views are all switched off goes too.
    $$('.tabs .nav-h').forEach((h) => { let n = h.nextElementSibling, any = false; while (n && !n.matches('.nav-h')) { if (!n.hidden) any = true; n = n.nextElementSibling; } h.hidden = !any; });
    readHash();
    // The live strip keeps its place from the first paint, at the height it had last time; a browser that saw the feed
    // switched off does not reserve anything.
    if (mem('stats.live') === '0') { $('#live').hidden = true; $('#boot-live').hidden = true; }
    else if (Number(mem('stats.liveH')) > 0) { $('#live').style.minHeight = `${Number(mem('stats.liveH'))}px`; $('#boot-live').style.height = `${Number(mem('stats.liveH'))}px`; }
    if (state.view !== 'overview') $('#boot-live').hidden = true;
    $$('.tabs a, .side-links a[data-view]').forEach((a) => a.addEventListener('click', (ev) => { ev.preventDefault(); state.view = a.dataset.view; setNav(false); render(); window.scrollTo({ top: 0 }); }));
    $$('.side [data-tour]').forEach((b) => b.addEventListener('click', () => { setNav(false); window.ubTour?.start(); }));
    $('.mark').addEventListener('click', (ev) => { ev.preventDefault(); state.view = 'overview'; setNav(false); render(); window.scrollTo({ top: 0 }); });
    // Pickers
    $('#f-app-btn').addEventListener('click', () => F && togglePop('#f-app-btn', '#app-pop', () => { $('#app-q').value = ''; drawAppPicker(); $('#app-q').focus(); }));
    $('#app-q').addEventListener('input', () => F && drawAppPicker());
    $('#f-app-clear').addEventListener('click', () => { pickApp(''); $('#f-app-btn').focus(); });
    $('#app-q').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); $($('#app-q').value.trim() ? '#app-list .pop-item:not([data-id=""])' : '#app-list .pop-item')?.click(); } if (ev.key === 'ArrowDown') { ev.preventDefault(); $('#app-list .pop-item')?.focus(); } });
    $('#app-list').addEventListener('keydown', (ev) => {
      if (!['ArrowDown', 'ArrowUp'].includes(ev.key)) return;
      ev.preventDefault();
      const items = $$('#app-list .pop-item'), i = items.indexOf(document.activeElement);
      (items[i + (ev.key === 'ArrowDown' ? 1 : -1)] || (ev.key === 'ArrowUp' ? $('#app-q') : items[i]))?.focus();
    });
    $('#f-range-btn').addEventListener('click', () => F && togglePop('#f-range-btn', '#range-pop', () => { drawRangePicker(range()); calOpen(); }));
    // The calendar: one listener per kind of event on its box, since the days are redrawn.
    const cal = $('#r-cal');
    cal.addEventListener('click', (ev) => { const bt = ev.target.closest('.cal-d'); if (bt && bt.getAttribute('aria-disabled') !== 'true') calPick(bt.dataset.d); });
    cal.addEventListener('pointerover', (ev) => { const bt = ev.target.closest('.cal-d'); if (bt && bt.getAttribute('aria-disabled') !== 'true') calPreview(bt.dataset.d); });
    cal.addEventListener('focusin', (ev) => { const bt = ev.target.closest('.cal-d'); if (bt) { CAL.focus = bt.dataset.d; if (bt.getAttribute('aria-disabled') !== 'true') calPreview(bt.dataset.d); } });
    cal.addEventListener('keydown', calKey);
    $$('#r-mode button').forEach((b) => b.addEventListener('click', () => {
      CAL.mode = b.dataset.mode; CAL.hover = '';
      if (CAL.mode === 'day') CAL.b = CAL.a; // a single day: the start of what was picked
      drawCal();
    }));
    $('#r-apply').addEventListener('click', () => { if (CAL.a) applyDates(CAL.a, CAL.mode === 'day' ? CAL.a : CAL.b || CAL.a); });
    // composedPath, not target.closest: opening the app list redraws the button's label, so the element that was clicked
    // is no longer in the page when the click reaches the document, and looked like a click outside.
    document.addEventListener('click', (ev) => { if (!ev.composedPath().some((n) => n.classList?.contains('pick'))) closePops(); });
    document.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape') return;
      const open = POPS.find(([, pop]) => !$(pop).hidden);
      if (open) { closePops(); $(open[0]).focus(); } else if (document.body.classList.contains('nav-open')) { setNav(false); $('#menu-btn').focus(); }
    });
    $('#menu-btn').addEventListener('click', () => setNav(!document.body.classList.contains('nav-open')));
    $('#scrim').addEventListener('click', () => setNav(false));
    // Inside the views
    ['#kw-country', '#kw-verdict'].forEach((id) => $(id)?.addEventListener('change', () => { state.page.keywords = 0; render(); }));
    // Links to a view from inside the page keep the app and the period (a bare "#live" in the address would reset them).
    $$('a.linkbtn[href^="#"]').forEach((a) => a.addEventListener('click', (ev) => { const v = a.getAttribute('href').slice(1); if (!VIEWS.includes(v)) return; ev.preventDefault(); state.view = v; render(); window.scrollTo({ top: 0 }); }));
    $('#rk-close')?.addEventListener('click', () => { rkSel = null; render(); });
    $$('#trend-metric button').forEach((b) => b.addEventListener('click', () => { state.metric = b.dataset.m; render(); }));
    $$('#os-bar button').forEach((b) => b.addEventListener('click', () => { state.os = b.dataset.os; resetPages(); render(); }));
    $$('#map-metric button').forEach((b) => b.addEventListener('click', () => { G.metric = b.dataset.m; drawGlobe(range()); }));
    $$('#al-level button').forEach((b) => b.addEventListener('click', () => { alLevel = b.dataset.l; state.page.alerts = 0; render(); }));
    $('#wk-pick').addEventListener('change', (ev) => { wkSel = +ev.target.value; render(); });
    const notify = $('#lv-notify');
    try { notify.checked = localStorage.getItem('stats.notify') === '1' && 'Notification' in window && Notification.permission === 'granted'; } catch { /* private mode */ }
    notify.addEventListener('change', async () => {
      let ok = false;
      if (notify.checked && 'Notification' in window) ok = (Notification.permission === 'granted') || (await Notification.requestPermission()) === 'granted';
      notify.checked = ok;
      try { localStorage.setItem('stats.notify', ok ? '1' : '0'); } catch { /* private mode */ }
      if (!ok && 'Notification' in window && Notification.permission === 'denied') toast('Notifications blocked', 'Allow them for this site in your browser settings.');
    });
    // Arrow keys move inside a radio groove.
    $$('.groove').forEach((g) => g.addEventListener('keydown', (ev) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
      const bs = $$('button', g), i = bs.indexOf(document.activeElement);
      const n = bs[(i + (ev.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length];
      n.focus(); n.click();
    }));
    // Back, Forward or an address typed by hand: draw what the address says, without adding a history entry.
    // The MCP key lines (Opportunities, Keywords) open Settings on its AI assistants tab; hidden where Settings is off (demo).
    $$('[data-mcp]').forEach((p) => { p.hidden = OFF.has('settings'); });
    document.addEventListener('click', (ev) => {
      const a = ev.target.closest?.('[data-mcp-link]');
      if (!a || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button) return;
      ev.preventDefault();
      window.dispatchEvent(new CustomEvent('ub:settings-tab', { detail: 'ai' }));
      go('settings');
    });
    addEventListener('hashchange', () => { const was = state.view; histReplace = true; readHash(); closePops(); render(); if (state.view !== was) window.scrollTo({ top: 0 }); });
    // Charts are sized from their box: redraw when the content column changes width (window resize, sidebar).
    let w = $('#main').clientWidth, timer = 0;
    new ResizeObserver(() => {
      const now = $('#main').clientWidth;
      if (Math.abs(now - w) < 24) return;
      w = now; clearTimeout(timer); timer = setTimeout(render, 120);
    }).observe($('#main'));
    // Everything starts together: the live strip, the alerts and the stream do not wait for the big facts file.
    load(); loadLive().then(startStream); loadAlerts();
    setInterval(drawStatus, 60_000);
    addEventListener('visibilitychange', () => { if (!document.hidden) drawStatus(); });
    // Safety net when the server stops answering: ask again every few minutes.
    setInterval(() => { if (!streamOk) { load(); loadLive(); } }, 5 * 60_000);
    setInterval(() => { if (streamOk) return; if (KW) loadKeywords(); loadAlerts(); }, 15 * 60_000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
