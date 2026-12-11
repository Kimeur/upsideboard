// stats.gazouzi.com — App Store analytics for the whole portfolio.
// Reads /data/facts.json (every metric by day and dimension), aggregates it for the chosen app and period,
// compares with the period before, and draws each view. State (view, app, days, trend metric) lives in the URL hash.
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const nf = new Intl.NumberFormat('fr-FR');
  const nf1 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
  const eur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 });
  const eur0 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const pct = (v, d = 1) => (v == null || !isFinite(v) ? '—' : new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: d }).format(v));
  const regionName = (() => { try { const dn = new Intl.DisplayNames(['fr'], { type: 'region' }); return (c) => { try { return dn.of(c) || c; } catch { return c; } }; } catch { return (c) => c; } })();
  const dayFmt = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const longDay = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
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

  // ---------- state in the URL ----------
  const VIEWS = ['overview', 'live', 'acquisition', 'store', 'engagement', 'retention', 'crashes', 'calendar', 'revenue', 'countries', 'keywords', 'explore', 'opportunities', 'alerts', 'apps', 'app'];
  // The period is a preset (state.preset) or two dates (state.from / state.to). state.days is always its length in days.
  const PRESETS = [
    ['1d', 'Dernier jour'], ['7d', '7 derniers jours'], ['30d', '30 derniers jours'], ['90d', '90 derniers jours'],
    ['tw', 'Cette semaine'], ['lw', 'Semaine dernière'], ['tm', 'Ce mois'], ['lm', 'Mois dernier'], ['all', 'Tout l’historique'],
  ];
  // A real calendar day ("2025-13-01" is not one).
  const isDay = (s) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false; const d = new Date(`${s}T12:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; };
  const state = { view: 'overview', app: '', os: '', preset: '30d', from: '', to: '', days: 30, metric: 'downloads', sort: {}, page: {}, q: {}, size: {} };
  function readHash() {
    const [v, q] = location.hash.slice(1).split('?');
    state.view = v === 'alerts' ? 'opportunities' : VIEWS.includes(v) ? v : 'overview'; // old #alerts links land on Opportunités
    if (OFF.has(state.view)) state.view = 'overview';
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
    state.xq = p.get('q') || ''; state.xc = p.get('c') || ''; // term and countries of the Explorateur view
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
        || (state.view === 'explore' && (new URLSearchParams(q || '').get('q') || '') !== state.xq); // a new term in the Explorateur
      history[moved && !histReplace ? 'pushState' : 'replaceState'](null, '', h);
    }
    histReplace = false;
  }

  // ---------- data ----------
  let F = null;
  const T = {};
  function unpack(t) {
    const idx = Object.fromEntries(t.cols.map((c, i) => [c, i]));
    return { cols: t.cols, idx, rows: t.rows };
  }
  // First and last day with data: every period is cut to fit inside.
  function bounds() {
    const last = F.latestSalesDate || F.daily.rows.reduce((m, r) => (r[0] > m ? r[0] : m), '');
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
    return { start, end, pStart: addDays(start, -n), pEnd: addDays(start, -1), days: n };
  }
  function rangeLabel(r) {
    const preset = PRESETS.find(([k]) => k === state.preset);
    if (preset) return preset[1];
    return r.start === r.end ? longDay(r.start) : `${dayFmt(r.start)} – ${dayFmt(r.end)}`;
  }
  // Sum a table's metrics over [a,b] for the chosen app, grouped by a key function (or not grouped).
  // The App Store table and, when there is one, its Google Play twin (T['p:' + name]); the platform switch picks either or both.
  const KEY_COLS = ['date', 'app', 'source', 'country', 'device', 'pageType', 'referrer', 'version', 'product', 'page'];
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
    return list;
  }
  function agg(name, a, b, keyFn = null) {
    const ts = sources(name);
    const base = [...new Set([T[name], T[`p:${name}`]].filter(Boolean).flatMap((t) => t.cols.filter((c) => !KEY_COLS.includes(c))))];
    const playCols = T[`p:${name}`] ? T[`p:${name}`].cols.filter((c) => !KEY_COLS.includes(c)) : [];
    const metrics = [...base, ...playCols.map((m) => `android_${m}`)];
    const out = new Map();
    for (const t of ts) {
      const i = t.idx, own = base.filter((m) => m in i), play = t === T[`p:${name}`];
      for (const r of t.rows) {
        const d = r[i.date];
        if (d < a || d > b) continue;
        if (state.app && r[i.app] !== state.app) continue;
        const k = keyFn ? keyFn(r, i) : '_';
        let o = out.get(k);
        if (!o) { o = Object.fromEntries(metrics.map((m) => [m, 0])); out.set(k, o); }
        for (const m of own) { o[m] += r[i[m]] || 0; if (play) o[`android_${m}`] += r[i[m]] || 0; }
      }
    }
    return keyFn ? out : out.get('_') || Object.fromEntries(metrics.map((m) => [m, 0]));
  }
  function series(metric, a, b) {
    const byDay = agg('daily', a, b, (r, i) => r[i.date]);
    const out = [];
    for (let d = a; d <= b; d = addDays(d, 1)) out.push({ date: d, v: byDay.get(d)?.[metric] || 0 });
    return out;
  }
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
  const analyticsLive = () => !!F.latestAnalyticsDate;

  // ---------- small pieces ----------
  function delta(cur, prev, { goodIsUp = true } = {}) {
    if (!prev && !cur) return el('span', { class: 'delta flat', text: '0 %' });
    if (!prev) return el('span', { class: 'delta flat', text: 'nouveau' });
    const ch = cur / prev - 1;
    const good = goodIsUp ? ch >= 0 : ch <= 0;
    const cls = Math.abs(ch) < 0.005 ? 'flat' : good ? 'up' : 'down';
    return el('span', { class: `delta ${cls}`, text: `${ch >= 0 ? '+' : '−'}${nf1.format(Math.abs(ch * 100))} %` });
  }
  function spark(values, { w = 140, h = 28 } = {}) {
    const svg = d3.create('svg').attr('viewBox', `0 0 ${w} ${h}`).attr('preserveAspectRatio', 'none').attr('aria-hidden', 'true').attr('class', 'spark');
    const max = d3.max(values) || 1;
    const x = d3.scaleLinear([0, values.length - 1], [1, w - 1]);
    const y = d3.scaleLinear([0, max], [h - 2, 2]);
    svg.append('path').attr('d', d3.area().x((_, j) => x(j)).y0(h).y1((v) => y(v))(values)).style('fill', 'color-mix(in oklab, var(--color-series) 12%, transparent)');
    svg.append('path').attr('d', d3.line().x((_, j) => x(j)).y((v) => y(v))(values)).style('fill', 'none').style('stroke', 'var(--color-series)').style('stroke-width', 1.5).attr('vector-effect', 'non-scaling-stroke');
    return svg.node();
  }
  const fmt = { int: (v) => nf.format(Math.round(v)), eur: (v) => eur.format(v), pct: (v) => pct(v), dur: (s) => (s >= 60 ? `${nf1.format(s / 60)} min` : `${Math.round(s)} s`), dec: (v) => nf1.format(v) };
  function kpiStrip(host, items) {
    host.replaceChildren(...items.map((k) => {
      const gap = osGap(k.m);
      const na = android() && k.m ? !!gap : k.na;
      const naText = gap ? '—' : k.naText, naNote = gap || k.naNote;
      return el('div', { class: 'kpi' },
        el('span', { class: 'kpi-l', text: k.label }),
        el('span', { class: `kpi-v${na ? ' na' : ''}`, text: na ? naText || 'En attente' : k.format(k.cur) }),
        el('span', { class: 'kpi-d' }, na ? el('span', { text: naNote || 'Apple livre ce rapport sous 1 à 2 jours' }) : [k.prev !== undefined ? delta(k.cur, k.prev, k) : null, k.note ? el('span', { text: k.note }) : el('span', { text: 'vs période précédente' })]),
        !na && k.spark ? spark(k.spark) : null,
      );
    }));
  }
  function emptyState(host, title, text) { host.replaceChildren(el('div', { class: 'empty' }, el('strong', { text: title }), el('span', { text })) ); }
  const NOT_YET = ['Apple n’a pas encore livré ce rapport', 'Les rapports Analytics ont été demandés le 9 novembre ; Apple les livre sous 1 à 2 jours. Cette zone se remplit à la mise à jour suivante, sans rien faire.'];

  // ---------- platform filter (Tous / iOS / Android) ----------
  // What Google Play reports (play.mjs). Every other measure (impressions, sessions, trials, subscribers, ratings, store
  // listing...) only exists on the App Store: with the Android filter it shows as "—", never as an App Store figure or a 0.
  const PLAY_METRICS = new Set(['pageViews', 'acquisitions', 'downloads', 'installs', 'deletions', 'installedBase', 'crashes', 'anrs', 'revenue', 'purchases', 'refunds']);
  const STORE_METRICS = new Set(['impressions', 'sessions', 'activeDevices', 'sessionSeconds', 'trials', 'conversions', 'cancels', 'redownloads']);
  // Under the Android filter, except on App Store-only views (they always show App Store figures, even on a later redraw).
  const android = () => state.os === 'android' && !(state.view in NO_OS);
  const playOpen = () => String(F?.play?.status?.stats || '').startsWith('ok');
  const PLAY_CLOSED = ['Pas encore de chiffres Google Play', 'Google n’a pas encore ouvert les rapports groupés de la Play Console : cette zone se remplit dès que l’accès est actif, sans rien faire.'];
  const STORE_ONLY = ['Pas de chiffre Android ici', 'Google Play ne fournit pas cette mesure : elle n’existe que pour l’App Store.'];
  const NOT_ON_PLAY = ['Pas sur Google Play', 'Cette app n’existe que sur l’App Store : rien à montrer pour Android.'];
  // Why a measure has no value under the current filter (short text), or null when it has one.
  function osGap(m, app = state.app) {
    if (!android() || !m) return null;
    if (!PLAY_METRICS.has(m)) return 'App Store uniquement';
    if (app && !onPlay(app)) return 'pas sur Google Play';
    if (!playOpen()) return 'rapports Google Play pas encore ouverts';
    return null;
  }
  // Draws the reason in place of a chart when the measure has no value under the filter; true when it did.
  function chartGap(host, m) {
    const g = osGap(m);
    if (!g) return false;
    emptyState(host, ...(!PLAY_METRICS.has(m) ? STORE_ONLY : g === 'pas sur Google Play' ? NOT_ON_PLAY : PLAY_CLOSED));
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
      const input = el('input', { type: 'search', class: 'tbl-search', placeholder: 'Rechercher dans le tableau', 'aria-label': 'Rechercher dans le tableau', autocomplete: 'off', spellcheck: 'false' });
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
      emptyState(td, ...(android() && !playOpen() && opts.playEmpty !== false ? PLAY_CLOSED : empty || ['Rien sur cette période', 'Essayez une période plus longue ou une autre app.']));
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
      const gap = osGap(c.m ?? (PLAY_METRICS.has(c.key) || STORE_METRICS.has(c.key) ? c.key : null), r.appId ?? r.id ?? state.app);
      const td = el('td', { class: [c.num ? 'n' : '', gap ? 'gap' : c.cls ? c.cls(r) : ''].join(' ').trim() || null, title: gap || null });
      if (gap) td.textContent = '—';
      else if (c.cell) td.append(c.cell(r)); else td.textContent = r[c.key] == null ? '—' : (c.fmt ? c.fmt(r[c.key], r) : r[c.key]);
      return td;
    }))) : el('tr', {}, el('td', { colspan: cols.length, class: 'tbl-none', text: `Aucune ligne ne contient « ${state.q[id].trim()} ».` })));
    host.replaceChildren(el('thead', {}, head), body);
    if (tools) $('.tbl-count', tools).textContent = q ? `${nf.format(found.length)} sur ${nf.format(rows.length)}` : '';
    // Pager: only when there is more than one page (or a page size other than the default was picked), unless the caller wants it always.
    const needPager = !!pager && (pager === 'always' || pages > 1 || (!!state.size[id] && sorted.length > Math.min(pageSize, PAGE_SIZES[0])));
    if (needPager && !foot) { foot = el('div', { class: 'tbl-pager', 'data-for': id }); wrap.after(foot); }
    if (foot) {
      foot.hidden = !needPager;
      if (needPager) {
        const go = (p) => { state.page[id] = p; redraw(); };
        const prev = el('button', { type: 'button', class: 'pg', text: 'Précédent', disabled: page === 0 ? '' : null });
        const next = el('button', { type: 'button', class: 'pg', text: 'Suivant', disabled: page >= pages - 1 ? '' : null });
        prev.addEventListener('click', () => go(page - 1)); next.addEventListener('click', () => go(page + 1));
        const sel = el('select', { class: 'select pg-size', 'aria-label': 'Lignes par page' }, [...new Set([...PAGE_SIZES, pageSize, size])].sort((x, y) => x - y).map((n) => el('option', { value: n, text: `${n} par page`, selected: n === size ? '' : null })));
        sel.addEventListener('change', () => { state.size[id] = +sel.value; state.page[id] = 0; redraw(); });
        foot.replaceChildren(
          el('span', { class: 'pg-info', text: `${nf.format(page * size + 1)}–${nf.format(Math.min(sorted.length, page * size + size))} sur ${nf.format(sorted.length)}` }),
          el('span', { class: 'pg-nav' }, prev, el('span', { class: 'pg-page', text: `Page ${page + 1} sur ${pages}` }), next), sel);
      }
    }
  }
  const BENCH = { tap: [0.04, 0.08], page: [0.25, 0.35], trial: [0.08, 0.15], paid: [0.35, 0.5] };
  const rateCls = (v, k) => (v == null ? '' : v >= BENCH[k][1] ? 'rate ok' : v >= BENCH[k][0] ? 'rate warn' : 'rate bad');
  const div = (a, b) => (b > 0 ? a / b : null);
  const minibar = (v, max) => { const w = max > 0 ? Math.max(2, (v / max) * 100) : 0; return el('div', { class: 'minibar', role: 'img', 'aria-label': `${Math.round(w)} % du maximum` }, Object.assign(el('i'), { style: `width:${w}%` })); };

  // ---------- line chart: current vs previous period ----------
  const tip = $('#tip');

  // ---------- markers: what changed and when (launch, version, new name, in-app event, price, trial) ----------
  const MK = { launch: 'Lancement', version: 'Version', rename: 'Nom', event: 'Événement', price: 'Prix', trial: 'Essai', note: 'Note' };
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
  const markerTip = (ms, date, withApp) => { const of = ms.filter((m) => m.date === date); return of.length ? '\n' + of.slice(0, 4).map((m) => `◆ ${markerText(m, withApp)}`).join('\n') + (of.length > 4 ? `\n… et ${of.length - 4} autres` : '') : ''; };
  // The same markers as a list under the chart, newest first, for touch screens and keyboards.
  function markerList(host, ms, withApp) {
    if (!host) return;
    const sorted = [...ms].sort((x, y) => (x.date < y.date ? 1 : -1));
    host.replaceChildren(...sorted.slice(0, 8).map((m) => el('li', {},
      el('time', { datetime: m.date, text: dayFmt(m.date) }),
      el('span', { class: 'mk-kind', text: MK[m.kind] || MK.note }),
      withApp ? el('span', { class: 'mk-label' }, appTag(m.app), ` · ${m.label}`) : el('span', { class: 'mk-label', text: m.label }))));
    const more = sorted.length - 8;
    if (more > 0) host.append(el('li', {}, el('span', { text: more === 1 ? 'et 1 autre changement plus ancien sur la période' : `et ${more} autres changements plus anciens sur la période` })));
  }

  function lineChart(host, cur, prev, { money = false, label = '', markers = [] } = {}) {
    host.replaceChildren();
    const W = host.clientWidth || 800, H = host.classList.contains('small') ? 200 : 260, m = { t: 12, r: 12, b: 26, l: money ? 52 : 40 };
    const max = Math.max(1, d3.max(cur, (d) => d.v) || 0, d3.max(prev || [], (d) => d.v) || 0);
    const x = d3.scaleLinear([0, cur.length - 1], [m.l, W - m.r]);
    const y = d3.scaleLinear([0, max], [H - m.b, m.t]).nice();
    const svg = d3.select(host).append('svg').attr('width', '100%').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', `${label} par jour, période et période précédente`);
    const yTicks = y.ticks(4).filter((v) => Number.isInteger(v));
    svg.append('g').attr('class', 'grid').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).tickValues(yTicks).tickSize(-(W - m.l - m.r)).tickFormat((v) => (money ? eur0.format(v) : nf.format(v)))).call((g) => g.select('.domain').remove()).call((g) => g.selectAll('line').style('stroke', 'var(--color-grid)'));
    const tickN = Math.max(2, Math.min(cur.length, Math.floor(W / 90)));
    const step = Math.max(1, Math.round((cur.length - 1) / (tickN - 1)));
    const ticks = d3.range(0, cur.length, step);
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickValues(ticks).tickFormat((j) => dayFmt(cur[j].date)).tickSizeOuter(0)).call((g) => g.selectAll('line,path').style('stroke', 'var(--color-rule-2)'));
    const line = d3.line().x((_, j) => x(j)).y((d) => y(d.v));
    if (prev) svg.append('path').attr('d', line(prev)).style('fill', 'none').style('stroke', 'var(--color-series-2)').style('stroke-width', 1.5).style('stroke-dasharray', '4 3');
    svg.append('path').attr('d', d3.area().x((_, j) => x(j)).y0(H - m.b).y1((d) => y(d.v))(cur)).style('fill', 'color-mix(in oklab, var(--color-series) 10%, transparent)');
    svg.append('path').attr('d', line(cur)).style('fill', 'none').style('stroke', 'var(--color-series)').style('stroke-width', 2);
    const last = cur.length - 1;
    svg.append('circle').attr('cx', x(last)).attr('cy', y(cur[last].v)).attr('r', 3.5).style('fill', 'var(--color-series)');
    const dayIndex = new Map(cur.map((d, j) => [d.date, j]));
    drawMarkers(svg, markers, (d) => (dayIndex.has(d) ? x(dayIndex.get(d)) : null), m.t, H - m.b);
    const focus = svg.append('line').attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--color-rule-2)').style('opacity', 0);
    const f = money ? eur.format : nf.format;
    svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).style('fill', 'transparent')
      .on('pointermove', (ev) => {
        const [px] = d3.pointer(ev); const j = Math.max(0, Math.min(last, Math.round(x.invert(px))));
        focus.attr('x1', x(j)).attr('x2', x(j)).style('opacity', 1);
        tip.hidden = false;
        tip.textContent = `${longDay(cur[j].date)} : ${f(cur[j].v)}${prev ? `   (avant : ${f(prev[j].v)})` : ''}${markerTip(markers, cur[j].date, !state.app)}`;
        tip.style.left = `${Math.min(ev.clientX + 12, innerWidth - tip.offsetWidth - 8)}px`; tip.style.top = `${ev.clientY - 36}px`;
      })
      .on('pointerleave', () => { tip.hidden = true; focus.style('opacity', 0); });
  }
  function dualBars(host, a, b, la, lb) {
    host.replaceChildren();
    const W = host.clientWidth || 600, H = 200, m = { t: 10, r: 10, b: 26, l: 36 };
    const max = Math.max(1, d3.max(a, (d) => d.v) || 0, d3.max(b, (d) => d.v) || 0);
    const x = d3.scaleBand(a.map((d) => d.date), [m.l, W - m.r]).padding(0.25);
    const y = d3.scaleLinear([0, max], [H - m.b, m.t]).nice();
    const svg = d3.select(host).append('svg').attr('width', '100%').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', `${la} et ${lb} par jour`);
    svg.append('g').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).tickValues(y.ticks(4).filter((v) => Number.isInteger(v))).tickSize(-(W - m.l - m.r)).tickFormat(nf.format)).call((g) => g.select('.domain').remove()).call((g) => g.selectAll('line').style('stroke', 'var(--color-grid)'));
    const bw = x.bandwidth() / 2;
    svg.append('g').selectAll('rect').data(a).join('rect').attr('x', (d) => x(d.date)).attr('width', bw).attr('y', (d) => y(d.v)).attr('height', (d) => H - m.b - y(d.v)).style('fill', 'var(--color-series)');
    svg.append('g').selectAll('rect').data(b).join('rect').attr('x', (d) => x(d.date) + bw).attr('width', bw).attr('y', (d) => y(d.v)).attr('height', (d) => H - m.b - y(d.v)).style('fill', 'var(--color-series-2)');
    const tickEvery = Math.max(1, Math.ceil(a.length / Math.floor(W / 90)));
    svg.append('g').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickValues(a.map((d) => d.date).filter((_, j) => j % tickEvery === 0)).tickFormat(dayFmt).tickSizeOuter(0)).call((g) => g.selectAll('line,path').style('stroke', 'var(--color-rule-2)'));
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
    return Opportunities.compute({ apps, analytics: analyticsLive(), depth: RK?.depth, bench: BENCH, fmt: { nf: (v) => nf.format(v), dec: (v) => nf1.format(v), pct, region: regionName } });
  }
  // What the keyword rules need for one app. Keyword rows written before the topic and brand checks (rules < 3) are
  // left out until the next daily run rewrites them: advice built on them was the kind the app teams had to throw away.
  function kwInputs(id) {
    const sid = String(id);
    return {
      kw: (KW?.rules >= 3 ? KW.rows || [] : []).filter((k) => String(k.appId) === sid),
      ranks: (RK?.rows || []).filter((x) => x.tracked && x.ranks?.length && String(x.appId) === sid).map(rkRow),
      only: (RK?.markets || KW?.markets || {})[sid] || null,
      listings: RK?.listings?.[sid] || null,
    };
  }
  // The same items in the shape the overview lists: level, app, stage and text, plus everything an opportunity carries (appId, gain, view).
  const insights = (r) => opportunities(r).items.map((x) => ({ ...x, stage: x.title, text: `${x.evidence}. ${x.action}` }));
  const PRIO = { high: 'Haute', medium: 'Moyenne', good: 'Opportunité', info: 'Info' };
  const ACTIONS_PER_PAGE = 5;
  // Pager under a plain list (same look as a table's pager, without the page-size choice). The page lives in state.page[id].
  function listPager(list, id, page, pages, total, per, redraw) {
    let foot = list.nextElementSibling;
    if (!foot?.matches?.(`.tbl-pager[data-for="${id}"]`)) foot = null;
    if (pages < 2) { if (foot) foot.hidden = true; return; }
    if (!foot) { foot = el('div', { class: 'tbl-pager', 'data-for': id }); list.after(foot); }
    foot.hidden = false;
    const prev = el('button', { type: 'button', class: 'pg', text: 'Précédent', disabled: page === 0 ? '' : null });
    const next = el('button', { type: 'button', class: 'pg', text: 'Suivant', disabled: page >= pages - 1 ? '' : null });
    prev.addEventListener('click', () => { state.page[id] = page - 1; redraw(); }); next.addEventListener('click', () => { state.page[id] = page + 1; redraw(); });
    foot.replaceChildren(
      el('span', { class: 'pg-info', text: `${nf.format(page * per + 1)}–${nf.format(Math.min(total, page * per + per))} sur ${nf.format(total)}` }),
      el('span', { class: 'pg-nav' }, prev, el('span', { class: 'pg-page', text: `Page ${page + 1} sur ${pages}` }), next));
  }

  // ---------- store state, to-do, calendar ----------
  // The newest App Store version of an app and what Apple says about it, in words.
  const VSTATE = {
    READY_FOR_DISTRIBUTION: ['en ligne', 'ok'], READY_FOR_SALE: ['en ligne', 'ok'], ACCEPTED: ['validée', 'ok'],
    PENDING_DEVELOPER_RELEASE: ['validée, à publier', 'info'], WAITING_FOR_REVIEW: ['en attente de revue', 'info'], IN_REVIEW: ['en revue', 'info'],
    PROCESSING_FOR_DISTRIBUTION: ['en cours de publication', 'info'], PREPARE_FOR_SUBMISSION: ['en préparation', 'muted'],
    REJECTED: ['refusée', 'bad'], METADATA_REJECTED: ['refusée', 'bad'], DEVELOPER_REJECTED: ['retirée de la revue', 'muted'], INVALID_BINARY: ['refusée', 'bad'],
  };
  function versionsOf(id) {
    return (F.store?.[id]?.versions || []).map((v) => ({ ...v, label: VSTATE[v.state]?.[0] || (v.state || '').toLowerCase().replace(/_/g, ' '), tone: VSTATE[v.state]?.[1] || 'muted' }));
  }
  function storeChip(id) {
    const vs = versionsOf(id);
    const live = vs.find((v) => v.tone === 'ok'), next = vs.find((v) => v !== live && v.tone !== 'ok' && !/préparation|retirée/.test(v.label));
    const out = el('span', { class: 'chips' });
    if (live) out.append(el('span', { class: 'chip-s ok', text: live.version }));
    if (next) out.append(el('span', { class: `chip-s ${next.tone}`, text: `${next.version} ${next.label}` }));
    if (!live && !next) out.append(el('span', { class: 'chip-s muted', text: vs[0] ? `${vs[0].version} ${vs[0].label}` : 'sans version' }));
    return out;
  }
  const onPlay = (id) => Object.values(F.play?.apps || {}).includes(String(id));
  // What waits on someone: the hand-kept list (seed/todo.json) and what the data says by itself.
  function todoItems() {
    const today = localDay(Date.now());
    const out = (F.todo || []).map((x) => ({ who: x.who === 'toi' ? 'toi' : 'moi', app: x.app, text: x.text }));
    const named = new Set(out.map((x) => x.app));
    for (const a of F.apps) {
      for (const e of F.store?.[a.id]?.events || []) if (e.state === 'DRAFT' && (e.start || '').slice(0, 10) <= today && (e.end || '').slice(0, 10) >= today)
        out.push({ who: 'toi', app: a.id, text: `Événement « ${e.name} » resté en brouillon alors qu’il devrait avoir commencé.` });
      if (named.has(a.id)) continue;
      for (const v of versionsOf(a.id)) if (['WAITING_FOR_REVIEW', 'IN_REVIEW', 'PENDING_DEVELOPER_RELEASE'].includes(v.state) || v.tone === 'bad')
        out.push({ who: v.tone === 'bad' || v.state === 'PENDING_DEVELOPER_RELEASE' ? 'toi' : 'apple', app: a.id, text: `Version ${v.version} ${v.label}.` });
    }
    const st = F.play?.status || {};
    if (F.play && String(st.stats || '').startsWith('error')) out.push({ who: 'google', app: null, text: 'Rapports d’installations et de ventes pas encore ouverts au compte de service.' });
    return out;
  }
  const WHO = { toi: 'À toi', moi: 'Claude', apple: 'Apple', google: 'Google' };
  // Apple's page types it leaves in English in the Analytics reports.
  const PAGE_FR = { 'Developer page': 'Page développeur', 'App version history': 'Historique des versions', 'App privacy': 'Confidentialité de l’app', 'Media view': 'Captures en grand', 'App Store browse': 'Navigation App Store', 'App Store search': 'Recherche App Store', 'Ratings and reviews': 'Notes et avis', 'In-app event': 'Événement in-app', 'Product page': 'Fiche produit' };
  function todoList(host, items, empty) {
    host.replaceChildren(...(items.length ? items.map((x) => el('li', {},
      el('span', { class: `who ${x.who}`, text: x.date ? shortDate(x.date) : WHO[x.who] || x.who }),
      el('span', { class: 't-text' }, x.app ? appLink(x.app) : el('strong', { text: 'Google Play' }), ' ', el('span', { text: x.text })),
      x.date ? el('span', { class: `who ${x.who}`, text: WHO[x.who] || x.who }) : null)) : [el('li', { class: 'empty-row' }, el('span', { class: 'hint', text: empty }))]));
  }

  function calendar() {
    const today = localDay(Date.now()), start = addDays(today, -1), days = 42, end = addDays(start, days - 1);
    const x = (d) => Math.max(0, Math.min(100, (Date.parse(`${d}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / (days * 864e5) * 100));
    const lanes = [];
    for (const a of F.apps) {
      const bars = (F.store?.[a.id]?.events || []).filter((e) => e.start && e.end && !['ARCHIVED', 'REJECTED'].includes(e.state) && (e.end || '').slice(0, 10) >= start && (e.start || '').slice(0, 10) <= end)
        .map((e) => ({ from: e.start.slice(0, 10), to: e.end.slice(0, 10), label: e.name, draft: e.state === 'DRAFT' }));
      const pins = (F.calendar || []).filter((c) => String(c.app) === String(a.id) && c.date >= start && c.date <= end);
      if (bars.length || pins.length) lanes.push({ a, bars, pins });
    }
    const ticks = el('div', { class: 'cal-axis' }, el('span'), el('div', { class: 'cal-ticks' }, ...[0, 7, 14, 21, 28, 35, 41].map((n) => el('span', { text: dayFmt(addDays(start, n)) }))));
    const rows = lanes.map(({ a, bars, pins }) => {
      const track = el('div', { class: 'cal-track' });
      const ends = []; // last day taken on each row
      for (const b of [...bars].sort((p, q) => (p.from < q.from ? -1 : 1))) {
        let row = ends.findIndex((e) => e < b.from);
        if (row < 0) { row = ends.length; ends.push(b.to); } else ends[row] = b.to;
        const n = el('div', { class: `cal-bar${b.draft ? ' draft' : ''}`, title: `${b.label}, ${dayFmt(b.from)} – ${dayFmt(b.to)}` }, el('span', { text: b.label }));
        n.style.left = `${x(b.from)}%`; n.style.width = `calc(${Math.max(1.5, x(addDays(b.to, 1)) - x(b.from))}% - 3px)`;
        n.style.top = `${row * 32}px`;
        track.append(n);
      }
      track.style.height = `${Math.max(1, ends.length) * 32 - 4}px`;
      for (const p of pins) { const n = el('span', { class: 'cal-pin', title: `${dayFmt(p.date)} : ${p.text}` }); n.style.left = `${x(p.date)}%`; track.append(n); }
      const t = el('span', { class: 'cal-today' }); t.style.left = `${x(today)}%`; track.append(t);
      return el('div', { class: 'cal-lane' }, appLink(a.id), track);
    });
    $('#cal-lanes').replaceChildren(ticks, ...(rows.length ? rows : [el('p', { class: 'hint', text: 'Rien de prévu sur ces six semaines.' })]));
    const due = (F.calendar || []).filter((c) => c.date >= today).sort((p, q) => (p.date < q.date ? -1 : 1)).map((c) => ({ ...c, who: c.who === 'toi' ? 'toi' : 'moi' }));
    todoList($('#cal-due'), [...todoItems().filter((t) => t.who === 'toi'), ...due], 'Aucune échéance.');
  }

  function retention(r) {
    const c = agg('daily', r.start, r.end), p = agg('daily', r.pStart, r.pEnd);
    const live = analyticsLive();
    kpiStrip($('#kpi-ret'), [
      { label: 'Premières installations', m: 'installs', cur: c.installs, prev: p.installs, format: fmt.int, na: !live },
      { label: 'Suppressions', m: 'deletions', cur: c.deletions, prev: p.deletions, format: fmt.int, na: !live, goodIsUp: false },
      { label: 'Suppressions pour 100 installations', m: 'deletions', cur: (div(c.deletions, c.installs) ?? 0) * 100, prev: (div(p.deletions, p.installs) ?? 0) * 100, format: fmt.dec, na: !live, goodIsUp: false },
      { label: 'Sessions par appareil actif', m: 'sessions', cur: div(c.sessions, c.activeDevices) ?? 0, prev: div(p.sessions, p.activeDevices) ?? 0, format: fmt.dec, na: !live },
    ]);
    const rows = [...agg('daily', r.start, r.end, (row, i) => row[i.app]).entries()].map(([id, v]) => ({ id, name: appName(id), installs: v.installs, deletions: v.deletions, ratio: div(v.deletions, v.installs), perDevice: div(v.sessions, v.activeDevices), devices: v.activeDevices }))
      .filter((x) => x.installs || x.deletions || x.devices);
    const pctOr = (v) => (v == null ? '—' : pct(v));
    table($('#t-ret-apps'), 'ret-apps', [
      { key: 'name', label: 'App', cell: (x) => appLink(x.id), text: (x) => x.name },
      { key: 'installs', label: 'Installations', num: true, fmt: fmt.int },
      { key: 'deletions', label: 'Suppressions', num: true, fmt: fmt.int },
      { key: 'ratio', label: 'Supprimées', num: true, fmt: pctOr, cls: (x) => (x.ratio == null ? '' : x.ratio > 0.5 ? 'rate bad' : x.ratio > 0.3 ? 'rate warn' : 'rate ok') },
      { key: 'devices', label: 'Appareils actifs', num: true, fmt: fmt.int },
      { key: 'perDevice', label: 'Sessions par appareil', num: true, fmt: (v) => (v == null ? '—' : nf1.format(v)) },
    ], rows, { defaultSort: { key: 'installs', dir: -1 }, empty: live ? ['Rien sur la période', 'Apple ne compte que les appareils qui partagent leurs données d’analyse.'] : NOT_YET });
    const win = (a, b, label) => { const x = agg('daily', a, b); return { label, trials: x.trials, conversions: x.conversions, cancels: x.cancels, refunds: x.refunds, rate: div(x.conversions, x.trials) }; };
    table($('#t-ret-subs'), 'ret-subs', [
      { key: 'label', label: 'Période', cls: () => 'nw' },
      { key: 'trials', label: 'Essais', num: true, fmt: fmt.int },
      { key: 'conversions', label: 'Convertis', num: true, fmt: fmt.int },
      { key: 'rate', label: 'Taux', num: true, fmt: pctOr },
      { key: 'cancels', label: 'Résiliations', num: true, fmt: fmt.int },
      { key: 'refunds', label: 'Remboursements', num: true, fmt: fmt.int },
    ], [win(r.start, r.end, `${dayFmt(r.start)} – ${dayFmt(r.end)}`), win(r.pStart, r.pEnd, `${dayFmt(r.pStart)} – ${dayFmt(r.pEnd)}`)], { sortable: false });
  }

  // ---------- views ----------
  function overview(r) {
    todoList($('#todo-list'), todoItems().filter((t) => !state.app || String(t.app) === String(state.app) || !t.app), 'Rien n’attend pour l’instant.');
    const c = agg('daily', r.start, r.end), p = agg('daily', r.pStart, r.pEnd);
    const live = analyticsLive();
    const s = (m) => series(m, r.start, r.end).map((d) => d.v);
    kpiStrip($('#kpi-overview'), [
      { label: 'Impressions', m: 'impressions', cur: shown(c, 'impressions'), prev: shown(p, 'impressions'), format: fmt.int, na: !live, spark: s(android() ? 'impressions' : 'impressionsTotal') },
      { label: 'Vues de fiche', m: 'pageViews', cur: shown(c, 'pageViews'), prev: shown(p, 'pageViews'), format: fmt.int, na: !live, spark: s(android() ? 'pageViews' : 'pageViewsTotal') },
      { label: 'Téléchargements', m: 'downloads', cur: c.downloads, prev: p.downloads, format: fmt.int, spark: s('downloads') },
      { label: 'Sessions', m: 'sessions', cur: c.sessions, prev: p.sessions, format: fmt.int, na: !live, spark: s('sessions') },
      { label: 'Essais', m: 'trials', cur: c.trials, prev: p.trials, format: fmt.int, spark: s('trials') },
      { label: 'Revenus', m: 'revenue', cur: c.revenue, prev: p.revenue, format: fmt.eur, spark: s('revenue') },
    ]);

    // Funnel
    const steps = [
      { k: 'impressions', l: 'Impressions', v: c.impressions, bench: null },
      { k: 'pageViews', l: 'Vues de fiche', v: c.pageViews, bench: 'tap' },
      { k: 'downloads', l: 'Téléchargements', v: c.downloads, bench: 'page' },
      { k: 'trials', l: 'Essais', v: c.trials, bench: 'trial' },
      { k: 'conversions', l: 'Payants', v: c.conversions, bench: 'paid' },
    ];
    const max = Math.max(1, ...steps.map((x) => x.v));
    const host = $('#funnel-chart');
    host.replaceChildren(...steps.map((st, j) => {
      const prevV = j ? steps[j - 1].v : null;
      const rate = j && prevV > 0 ? (st.k === 'pageViews' ? iosOnly(c, 'pageViews') : st.v) / prevV : null;
      const waiting = !live && j < 2;
      const h = waiting ? 0 : st.v / max;
      const col = el('div', { class: 'f-col', role: 'img', 'aria-label': `${st.l} : ${waiting ? 'en attente' : nf.format(st.v)}${rate != null ? `, ${pct(rate)} de l’étape précédente` : ''}` });
      const fill = el('div', { class: `f-fill${st.v === 0 ? ' muted' : ''}` });
      fill.style.height = '100%'; fill.style.transform = `scaleY(${Math.max(h, st.v ? 0.012 : 0)})`;
      col.append(fill);
      if (rate != null && !(waiting || (!live && j === 2))) col.append(el('span', { class: `f-rate ${st.bench ? rateCls(rate, st.bench).replace('rate ', '') : ''}`, text: pct(rate) }));
      return el('div', { class: 'f-step' }, el('span', { class: 'f-val', text: waiting ? '—' : nf.format(st.v) }), col, el('span', { class: 'f-lab', text: st.l }));
    }));
    $('#funnel-hint').textContent = live ? 'Le taux sur chaque colonne est la part de l’étape précédente.' : 'Impressions et vues de fiche arrivent avec les rapports Analytics d’Apple.';

    // Actions
    const ins = insights(r);
    const list = $('#actions-list');
    const aPages = Math.max(1, Math.ceil(ins.length / ACTIONS_PER_PAGE)), aPage = Math.min(state.page.actions || 0, aPages - 1);
    if (!ins.length) list.replaceChildren(el('li', {}, el('span', { class: 'prio info', text: 'Rien' }), el('span', { class: 'a-text', text: 'Aucun écart notable sur cette période.' })));
    else list.replaceChildren(...ins.slice(aPage * ACTIONS_PER_PAGE, (aPage + 1) * ACTIONS_PER_PAGE).map((x) => {
      const id = x.appId ?? F.apps.find((a) => a.name === x.app)?.id;
      return el('li', {}, el('span', { class: `prio ${x.level}`, text: PRIO[x.level] }), el('span', { class: 'a-head' }, id != null ? appTag(id, x.app) : x.app, `, ${x.stage.toLowerCase()}`), el('span', { class: 'a-text', text: x.text }));
    }));
    listPager(list, 'actions', aPage, aPages, ins.length, ACTIONS_PER_PAGE, () => overview(r));

    // Trend
    $$('#trend-metric button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.m === state.metric)));
    const cur = series(state.metric, r.start, r.end), prev = series(state.metric, r.pStart, r.pEnd);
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
      return { id: a.id, name: a.name, model: a.model, downloads: c.downloads, dPrev: p.downloads, change: p.downloads ? c.downloads / p.downloads - 1 : null, revenue: c.revenue, trials: c.trials, sessions: c.sessions, crashes: c.crashes, crashRate: div(iosOnly(c, 'crashes'), c.sessions), subscribers: a.subscribers, activeTrials: a.activeTrials, version: us?.version || fr?.version || '—', rUS: us?.count ? us.rating : null, rUSn: us?.count || 0, rFR: fr?.count ? fr.rating : null, rFRn: fr?.count || 0, rW: a.ratingWorld?.count ? a.ratingWorld.rating : null, rWn: a.ratingWorld?.count || 0, spark: sp };
    });
    const storeCol = { key: 'store', label: 'App Store', m: 'store', cell: (x) => storeChip(x.id), sortable: false };
    const playCol = { key: 'android', label: 'Google Play', cell: (x) => el('span', { class: `chip-s ${onPlay(x.id) ? 'ok' : 'muted'}`, text: onPlay(x.id) ? 'en ligne' : '—' }), sortable: false };
    const cols = [
      { key: 'name', label: 'App', cell: (x) => appLink(x.id, !mini && state.app === x.id ? 'Choisie dans l’en-tête' : undefined) },
      ...(mini ? [android() ? playCol : storeCol] : [{ key: 'model', label: 'Modèle' }, storeCol, playCol, { key: 'rW', label: 'Note monde', m: 'rating', num: true, fmt: (v, x) => `${nf1.format(v)} (${nf.format(x.rWn)})` }, { key: 'rUS', label: 'Note US', m: 'rating', num: true, fmt: (v, x) => `${nf1.format(v)} (${nf.format(x.rUSn)})` }, { key: 'rFR', label: 'Note FR', m: 'rating', num: true, fmt: (v, x) => `${nf1.format(v)} (${nf.format(x.rFRn)})` }]),
      { key: 'downloads', label: 'Téléchargements', num: true, fmt: fmt.int },
      { key: 'change', label: 'vs avant', num: true, cell: (x) => (x.change == null ? document.createTextNode(x.downloads ? 'nouveau' : '—') : delta(x.downloads, x.dPrev)) },
      { key: 'spark', label: 'Tendance', cell: (x) => spark(x.spark, { w: 96, h: 24 }) },
      { key: 'trials', label: 'Essais', num: true, fmt: fmt.int },
      { key: 'revenue', label: 'Revenus', num: true, fmt: fmt.eur },
      ...(mini ? [] : [{ key: 'sessions', label: 'Sessions', num: true, fmt: (v) => (analyticsLive() ? nf.format(v) : '—') }, { key: 'crashes', label: 'Plantages', num: true, cell: (x) => document.createTextNode(analyticsLive() || android() ? (x.crashes ? `${nf.format(x.crashes)}${x.crashRate != null ? ` (${nf1.format(x.crashRate * 1000)} ‰)` : ''}` : '0') : '—') }, { key: 'subscribers', label: 'Abonnés', m: 'subscribers', num: true, fmt: fmt.int }, { key: 'activeTrials', label: 'Essais en cours', m: 'subscribers', num: true, fmt: fmt.int }]),
    ];
    if (!mini) {
      // Worldwide total over every app, next to the table.
      const n = F.apps.reduce((t, a) => t + (a.ratingWorld?.count || 0), 0);
      const sum = F.apps.reduce((t, a) => t + (a.ratingWorld?.count || 0) * (a.ratingWorld?.rating || 0), 0);
      const partial = F.apps.some((a) => a.ratingWorld?.partial);
      $('#apps-ratings-total').textContent = n ? `Notes dans le monde, toutes apps : ${nf.format(n)}, moyenne ${nf1.format(sum / n)} ★${partial ? ' (certains pays n’ont pas répondu)' : ''}.` : '';
    }
    table(host, mini ? 'apps-mini' : 'apps', cols, rows, { defaultSort: { key: 'downloads', dir: -1 }, pageSize: mini ? 5 : 10, search: !mini });
  }

  function acquisition(r) {
    const c = agg('daily', r.start, r.end), p = agg('daily', r.pStart, r.pEnd);
    const live = analyticsLive();
    kpiStrip($('#kpi-acq'), [
      { label: 'Impressions', m: 'impressions', cur: shown(c, 'impressions'), prev: shown(p, 'impressions'), format: fmt.int, na: !live },
      { label: 'Vues de fiche', m: 'pageViews', cur: shown(c, 'pageViews'), prev: shown(p, 'pageViews'), format: fmt.int, na: !live },
      { label: 'Taux d’ouverture de la fiche', m: 'impressions', cur: div(iosOnly(c, 'pageViews'), c.impressions) ?? 0, prev: div(iosOnly(p, 'pageViews'), p.impressions) ?? 0, na: !live, format: fmt.pct },
      { label: 'Conversion de la fiche', m: 'pageViews', cur: div(c.downloads, c.pageViews) ?? 0, prev: div(p.downloads, p.pageViews) ?? 0, format: fmt.pct, na: !live },
      { label: 'Téléchargements', m: 'downloads', cur: c.downloads, prev: p.downloads, format: fmt.int },
      { label: 'Re-téléchargements', m: 'redownloads', cur: c.redownloads, prev: p.redownloads, format: fmt.int },
    ]);
    const src = [...agg('bySource', r.start, r.end, (row, i) => row[i.source]).entries()].map(([k, v]) => ({ name: k, ...withShown(v), tap: div(iosOnly(v, 'pageViews'), v.impressions), conv: div(v.downloads, v.pageViews) }));
    const shareKey = android() ? 'downloads' : 'impTot';
    const maxImp = Math.max(0, ...src.map((x) => x[shareKey]));
    table($('#t-sources'), 'sources', [
      { key: 'name', label: 'Source', cell: (x) => el('span', { class: 'name', text: x.name }) },
      { key: 'impTot', m: 'impressions', label: 'Impressions', num: true, fmt: fmt.int },
      { key: 'share', label: 'Part', cell: (x) => minibar(x[shareKey], maxImp) },
      { key: 'pageViews', label: 'Vues', num: true, fmt: fmt.int },
      { key: 'downloads', label: 'Téléch.', num: true, fmt: fmt.int },
      { key: 'conv', label: 'Fiche → téléch.', num: true, fmt: (v) => pct(v), cls: (x) => rateCls(x.conv, 'page') },
    ], src, { defaultSort: { key: shareKey, dir: -1 }, empty: live ? undefined : NOT_YET });
    const pages = [...agg('byPage', r.start, r.end, (row, i) => row[i.pageType]).entries()].map(([k, v]) => ({ name: k, ...withShown(v), conv: div(v.downloads, v.pageViews) }));
    table($('#t-pages'), 'pages', [
      { key: 'name', label: 'Type de page', cell: (x) => el('span', { class: 'name', text: PAGE_FR[x.name] || x.name }), text: (x) => PAGE_FR[x.name] || x.name },
      { key: 'impTot', m: 'impressions', label: 'Impressions', num: true, fmt: fmt.int },
      { key: 'pvTot', m: 'pageViews', label: 'Vues', num: true, fmt: fmt.int },
      { key: 'downloads', label: 'Téléch.', num: true, fmt: fmt.int },
      { key: 'conv', label: 'Conversion', num: true, fmt: (v) => pct(v), cls: (x) => rateCls(x.conv, 'page') },
    ], pages, { empty: live ? undefined : NOT_YET });
    const refs = [...agg('byReferrer', r.start, r.end, (row, i) => `${row[i.source]}\u0001${row[i.referrer]}`).entries()].map(([k, v]) => { const [s, n] = k.split('\u0001'); return { name: n, source: s, ...v }; });
    table($('#t-referrers'), 'refs', [
      { key: 'name', label: 'Référent', cell: (x) => { const own = F.apps.find((a) => a.name === x.name); return own ? appLink(own.id, x.source) : el('span', {}, el('span', { class: 'name', text: x.name }), el('br'), el('span', { class: 'sub', text: x.source })); }, text: (x) => `${x.name} ${x.source}` },
      { key: 'downloads', label: 'Téléchargements', num: true, fmt: fmt.int },
    ], refs, { empty: live ? ['Aucun référent sur la période', 'Apple ne nomme une app ou un site référent qu’au-delà d’un petit seuil de téléchargements.'] : NOT_YET });
    const dev = [...agg('byDevice', r.start, r.end, (row, i) => row[i.device]).entries()].map(([k, v]) => ({ name: k, ...v }));
    const maxD = Math.max(0, ...dev.map((x) => x.downloads));
    table($('#t-devices'), 'devices', [
      { key: 'name', label: 'Appareil', cell: (x) => el('span', { class: 'name', text: x.name }) },
      { key: 'downloads', label: 'Téléch.', num: true, fmt: fmt.int },
      { key: 'share', label: 'Part', cell: (x) => minibar(x.downloads, maxD) },
      { key: 'sessions', label: 'Sessions', num: true, fmt: (v) => (live ? nf.format(v) : '—') },
    ], dev);
  }

  function engagement(r) {
    const c = agg('daily', r.start, r.end), p = agg('daily', r.pStart, r.pEnd);
    const live = analyticsLive();
    const days = state.days;
    kpiStrip($('#kpi-eng'), [
      { label: 'Sessions', m: 'sessions', cur: c.sessions, prev: p.sessions, format: fmt.int, na: !live },
      { label: 'Appareils actifs par jour', m: 'activeDevices', cur: c.activeDevices / days, prev: p.activeDevices / days, format: fmt.dec, na: !live },
      { label: 'Durée moyenne d’une session', m: 'sessions', cur: div(c.sessionSeconds, c.sessions) ?? 0, prev: div(p.sessionSeconds, p.sessions) ?? 0, format: fmt.dur, na: !live },
      { label: 'Installations', m: 'installs', cur: c.installs, prev: p.installs, format: fmt.int, na: !live },
      { label: 'Suppressions', m: 'deletions', cur: c.deletions, prev: p.deletions, format: fmt.int, na: !live, goodIsUp: false },
      { label: 'Plantages', m: 'crashes', cur: c.crashes, prev: p.crashes, format: fmt.int, na: !live, goodIsUp: false },
    ]);
    if (android()) {
      chartGap($('#eng-chart'), 'sessions');
      if (!chartGap($('#inst-chart'), 'installs')) dualBars($('#inst-chart'), series('installs', r.start, r.end), series('deletions', r.start, r.end), 'Installations', 'Suppressions');
    } else if (!live) { emptyState($('#eng-chart'), ...NOT_YET); emptyState($('#inst-chart'), ...NOT_YET); }
    else {
      lineChart($('#eng-chart'), series('sessions', r.start, r.end), series('sessions', r.pStart, r.pEnd), { label: 'Sessions', markers: onChart(periodMarkers(r.start, r.end)) });
      dualBars($('#inst-chart'), series('installs', r.start, r.end), series('deletions', r.start, r.end), 'Installations', 'Suppressions');
    }
    const ver = [...agg('byVersion', r.start, r.end, (row, i) => `${row[i.app]}\u0001${row[i.version]}`).entries()].map(([k, v]) => { const [a, n] = k.split('\u0001'); return { name: state.app ? n : `${appName(a)} ${n}`, appId: a, version: n, ...v, rate: div(iosOnly(v, 'crashes'), v.sessions) }; });
    table($('#t-versions'), 'versions', [
      { key: 'name', label: 'Version', cell: (x) => (state.app ? el('span', { class: 'name', text: x.name }) : appLink(x.appId, `Version ${x.version}`)), text: (x) => x.name },
      { key: 'sessions', label: 'Sessions', num: true, fmt: fmt.int },
      { key: 'crashes', label: 'Plantages', num: true, fmt: fmt.int },
      { key: 'rate', label: 'Pour 1 000 sessions', num: true, fmt: (v) => (v == null ? '—' : nf1.format(v * 1000)), cls: (x) => (x.rate == null ? '' : x.rate > 0.01 ? 'rate bad' : x.rate > 0.002 ? 'rate warn' : 'rate ok') },
    ], ver, { pager: 'always', empty: live ? undefined : NOT_YET });
  }

  function crashes(r) {
    const live = analyticsLive();
    const c = agg('daily', r.start, r.end), p = agg('daily', r.pStart, r.pEnd);
    const rate = (x) => div(iosOnly(x, 'crashes'), x.sessions);
    const per1k = (v) => (v == null ? '—' : nf1.format(v * 1000));
    const rateCls = (x) => (x.rate == null ? '' : x.rate > 0.01 ? 'rate bad' : x.rate > 0.002 ? 'rate warn' : 'rate ok');
    const byKey = (name, a, b, key) => [...agg(name, a, b, key).entries()].map(([k, v]) => ({ k, ...v, rate: rate(v) }));
    const apps = byKey('daily', r.start, r.end, (row, i) => row[i.app]).map((x) => ({ ...x, id: x.k, name: appName(x.k) }));
    const hit = (rows) => rows.filter((x) => x.crashes > 0).length;
    kpiStrip($('#kpi-crash'), [
      { label: 'Plantages', m: 'crashes', cur: c.crashes, prev: p.crashes, format: fmt.int, na: !live, goodIsUp: false },
      { label: 'Pour 1 000 sessions', m: 'sessions', cur: (rate(c) ?? 0) * 1000, prev: (rate(p) ?? 0) * 1000, format: fmt.dec, na: !live, goodIsUp: false },
      { label: 'Apps touchées', m: 'crashes', cur: hit(apps), prev: hit(byKey('daily', r.pStart, r.pEnd, (row, i) => row[i.app])), format: fmt.int, na: !live, goodIsUp: false },
    ]);
    if (chartGap($('#crash-chart'), 'crashes')) { /* the reason is drawn */ }
    else if (!live && !android()) emptyState($('#crash-chart'), ...NOT_YET);
    else lineChart($('#crash-chart'), series('crashes', r.start, r.end), series('crashes', r.pStart, r.pEnd), { label: 'Plantages', markers: onChart(periodMarkers(r.start, r.end)) });
    $('#crash-src').textContent = F.crashesSeededUntil && !android() ? `Relevé depuis App Store Connect (web) jusqu’au ${longDay(F.crashesSeededUntil)} : le rapport « App Crashes » de l’API d’Apple ne livre rien pour ces apps.` : '';
    const none = android() ? ['Aucun plantage sur la période', 'Google Play ne compte que les plantages des appareils qui partagent leurs diagnostics.'] : live ? ['Aucun plantage sur la période', 'Apple ne compte que les appareils qui partagent leurs données d’analyse.'] : NOT_YET;
    const nums = [
      { key: 'sessions', label: 'Sessions', num: true, fmt: fmt.int },
      { key: 'crashes', label: 'Plantages', num: true, fmt: fmt.int },
      { key: 'rate', label: 'Pour 1 000 sessions', num: true, fmt: per1k, cls: rateCls },
    ];
    table($('#t-crash-apps'), 'crash-apps', [{ key: 'name', label: 'App', cell: (x) => appLink(x.id), text: (x) => x.name }, ...nums], apps, { defaultSort: { key: 'crashes', dir: -1 }, empty: none });
    const ver = byKey('byVersion', r.start, r.end, (row, i) => `${row[i.app]}\u0001${row[i.version]}`).map((x) => { const [a, n] = x.k.split('\u0001'); return { ...x, appId: a, version: n, name: state.app ? n : `${appName(a)} ${n}` }; });
    table($('#t-crash-versions'), 'crash-versions', [{ key: 'name', label: 'Version', cell: (x) => (state.app ? el('span', { class: 'name', text: x.name }) : appLink(x.appId, `Version ${x.version}`)), text: (x) => x.name }, ...nums], ver, { defaultSort: { key: 'crashes', dir: -1 }, pager: 'always', empty: none });
    const dev = byKey('byDevice', r.start, r.end, (row, i) => row[i.device]).map((x) => ({ ...x, name: x.k }));
    table($('#t-crash-devices'), 'crash-devices', [{ key: 'name', label: 'Appareil', cell: (x) => el('span', { class: 'name', text: x.name }) }, ...nums], dev, { defaultSort: { key: 'crashes', dir: -1 }, empty: none });
    const ISSUE = { fixed: ['Corrigé', 'ok'], watch: ['À vérifier', 'info'], open: ['En cours', 'bad'] };
    table($('#t-crash-issues'), 'crash-issues', [
      { key: 'cause', label: 'Cause' },
      { key: 'app', label: 'App', cell: (x) => appLink(x.app), text: (x) => appName(x.app) },
      { key: 'reports', label: 'Rapports', num: true, fmt: fmt.int },
      { key: 'versions', label: 'Versions' },
      { key: 'state', label: 'État', cell: (x) => el('span', { class: `chip-s ${ISSUE[x.state]?.[1] || 'muted'}`, text: x.note || ISSUE[x.state]?.[0] || x.state }) },
    ], (F.issues || []).filter((x) => !state.app || String(x.app) === String(state.app)), { defaultSort: { key: 'reports', dir: -1 }, empty: ['Aucune cause relevée', 'Les causes viennent des rapports de Xcode Organizer, une fois lus.'] });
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
      const pct = (v) => (v == null ? '—' : `${(v * 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} %`);
      const cls = (lim, v) => (v == null ? '' : v > lim ? 'rate bad' : v > lim / 2 ? 'rate warn' : 'rate ok');
      table($('#t-crash-vitals'), 'crash-vitals', [
        { key: 'name', label: 'App', cell: (x) => appLink(x.id), text: (x) => x.name },
        { key: 'crashes', label: 'Plantages', num: true, fmt: fmt.int },
        { key: 'anrs', label: 'ANR', num: true, fmt: fmt.int },
        { key: 'crashRate', label: 'Taux de plantage', num: true, fmt: pct, cls: (x) => cls(0.0109, x.crashRate) },
        { key: 'anrRate', label: 'Taux d’ANR', num: true, fmt: pct, cls: (x) => cls(0.0047, x.anrRate) },
      ], rows, { defaultSort: { key: 'crashes', dir: -1 }, playEmpty: false, empty: ['Rien de Google Play sur la période', String(F.play?.status?.stats || '').startsWith('error') ? 'Les rapports Play ne sont pas encore accessibles : il manque l’autorisation « rapports groupés » au compte de service.' : 'Google ne publie ces chiffres qu’au-dessus d’un nombre minimum d’utilisateurs.'] });
    }
  }

  function revenue(r) {
    const c = agg('daily', r.start, r.end), p = agg('daily', r.pStart, r.pEnd);
    const apps = scopedApps();
    const subs = apps.reduce((s, a) => s + (a.subscribers || 0), 0), act = apps.reduce((s, a) => s + (a.activeTrials || 0), 0);
    kpiStrip($('#kpi-rev'), [
      { label: 'Revenus', m: 'revenue', cur: c.revenue, prev: p.revenue, format: fmt.eur },
      { label: 'Achats', m: 'purchases', cur: c.purchases, prev: p.purchases, format: fmt.int },
      { label: 'Essais lancés', m: 'trials', cur: c.trials, prev: p.trials, format: fmt.int },
      { label: 'Passés au payant', m: 'conversions', cur: c.conversions, prev: p.conversions, format: fmt.int },
      { label: 'Résiliations', m: 'cancels', cur: c.cancels, prev: p.cancels, format: fmt.int, goodIsUp: false },
      { label: 'Revenu par téléchargement', m: 'revenue', cur: div(c.revenue, c.downloads) ?? 0, prev: div(p.revenue, p.downloads) ?? 0, format: fmt.eur },
    ]);
    if (!chartGap($('#rev-chart'), 'revenue')) lineChart($('#rev-chart'), series('revenue', r.start, r.end), series('revenue', r.pStart, r.pEnd), { money: true, label: 'Revenus', markers: onChart(periodMarkers(r.start, r.end)) });
    const prods = [...agg('byProduct', r.start, r.end, (row, i) => `${row[i.app]}\u0001${row[i.product]}`).entries()].map(([k, v]) => { const [a, n] = k.split('\u0001'); return { name: n, app: appName(a), appId: a, ...v }; });
    table($('#t-products'), 'products', [
      { key: 'name', label: 'Produit', cell: (x) => el('span', {}, el('span', { class: 'name', text: x.name }), el('br'), el('span', { class: 'sub' }, appTag(x.appId))), text: (x) => `${x.name} ${x.app}` },
      { key: 'purchases', label: 'Achats', num: true, fmt: fmt.int },
      { key: 'revenue', label: 'Revenus', num: true, fmt: fmt.eur },
    ], prods, { empty: ['Aucun achat sur la période', 'Les ventes et renouvellements apparaissent ici le lendemain.'] });
    table($('#t-subs'), 'subs', [
      { key: 'name', label: 'App', cell: (x) => appLink(x.id), text: (x) => x.name },
      { key: 'subscribers', label: 'Abonnés payants', num: true, fmt: fmt.int },
      { key: 'activeTrials', label: 'Essais en cours', num: true, fmt: fmt.int },
    ], apps.filter((a) => a.model === 'Abonnement').map((a) => ({ id: a.id, name: a.name, subscribers: a.subscribers, activeTrials: a.activeTrials })), { empty: ['Aucune app à abonnement', 'Choisissez « Toutes les apps ».'] });
  }

  function countries(r) {
    drawGlobe(r);
    const live = analyticsLive();
    const rows = [...agg('byCountry', r.start, r.end, (row, i) => row[i.country]).entries()].map(([cc, v]) => ({ cc, name: regionName(cc), ...withShown(v), conv: div(v.downloads, v.pageViews), paidRate: div(v.conversions, v.trials) }));
    const maxD = Math.max(0, ...rows.map((x) => x.downloads));
    table($('#t-countries'), 'countries', [
      { key: 'name', label: 'Pays', cell: (x) => countryCell(x.cc), text: (x) => `${x.name} ${x.cc}` },
      { key: 'downloads', label: 'Téléch.', num: true, fmt: fmt.int },
      { key: 'share', label: 'Part', cell: (x) => minibar(x.downloads, maxD) },
      ...(live ? [{ key: 'impTot', m: 'impressions', label: 'Impressions', num: true, fmt: fmt.int }, { key: 'pvTot', m: 'pageViews', label: 'Vues', num: true, fmt: fmt.int }, { key: 'conv', label: 'Fiche → téléch.', num: true, fmt: (v) => pct(v), cls: (x) => rateCls(x.conv, 'page') }, { key: 'sessions', label: 'Sessions', num: true, fmt: fmt.int }] : []),
      { key: 'trials', label: 'Essais', num: true, fmt: fmt.int },
      { key: 'conversions', label: 'Payants', num: true, fmt: fmt.int },
      { key: 'revenue', label: 'Revenus', num: true, fmt: fmt.eur, cls: (x) => (!android() && state.app && F.apps.find((a) => a.id === state.app)?.model !== 'Gratuite' && x.downloads >= 10 && !x.trials && !x.revenue ? 'rate bad' : '') },
    ], rows, { defaultSort: { key: 'downloads', dir: -1 } });
  }


  // ---------- globe (Pays) ----------
  const CCN = Object.fromEntries('533:AW,4:AF,24:AO,660:AI,248:AX,8:AL,20:AD,784:AE,32:AR,51:AM,16:AS,10:AQ,260:TF,28:AG,36:AU,40:AT,31:AZ,108:BI,56:BE,204:BJ,854:BF,50:BD,100:BG,48:BH,44:BS,70:BA,652:BL,654:SH,112:BY,84:BZ,60:BM,68:BO,535:BQ,76:BR,52:BB,96:BN,64:BT,74:BV,72:BW,140:CF,124:CA,166:CC,756:CH,152:CL,156:CN,384:CI,120:CM,180:CD,178:CG,184:CK,170:CO,174:KM,132:CV,188:CR,192:CU,531:CW,162:CX,136:KY,196:CY,203:CZ,276:DE,262:DJ,212:DM,208:DK,214:DO,12:DZ,218:EC,818:EG,232:ER,732:EH,724:ES,233:EE,231:ET,246:FI,242:FJ,238:FK,250:FR,234:FO,583:FM,266:GA,826:GB,268:GE,831:GG,288:GH,292:GI,324:GN,312:GP,270:GM,624:GW,226:GQ,300:GR,308:GD,304:GL,320:GT,254:GF,316:GU,328:GY,344:HK,334:HM,340:HN,191:HR,332:HT,348:HU,360:ID,833:IM,356:IN,86:IO,372:IE,364:IR,368:IQ,352:IS,376:IL,380:IT,388:JM,832:JE,400:JO,392:JP,398:KZ,404:KE,417:KG,116:KH,296:KI,659:KN,410:KR,414:KW,418:LA,422:LB,430:LR,434:LY,662:LC,438:LI,144:LK,426:LS,440:LT,442:LU,428:LV,446:MO,663:MF,504:MA,492:MC,498:MD,450:MG,462:MV,484:MX,584:MH,807:MK,466:ML,470:MT,104:MM,499:ME,496:MN,580:MP,508:MZ,478:MR,500:MS,474:MQ,480:MU,454:MW,458:MY,175:YT,516:NA,540:NC,562:NE,574:NF,566:NG,558:NI,570:NU,528:NL,578:NO,524:NP,520:NR,554:NZ,512:OM,586:PK,591:PA,612:PN,604:PE,608:PH,585:PW,598:PG,616:PL,630:PR,408:KP,620:PT,600:PY,275:PS,258:PF,634:QA,638:RE,642:RO,643:RU,646:RW,682:SA,729:SD,686:SN,702:SG,239:GS,744:SJ,90:SB,694:SL,222:SV,674:SM,706:SO,666:PM,688:RS,728:SS,678:ST,740:SR,703:SK,705:SI,752:SE,748:SZ,534:SX,690:SC,760:SY,796:TC,148:TD,768:TG,764:TH,762:TJ,772:TK,795:TM,626:TL,776:TO,780:TT,788:TN,792:TR,798:TV,158:TW,834:TZ,800:UG,804:UA,581:UM,858:UY,840:US,860:UZ,336:VA,670:VC,862:VE,92:VG,850:VI,704:VN,548:VU,876:WF,882:WS,887:YE,710:ZA,894:ZM,716:ZW'.split(',').map((x) => x.split(':')));
  const G = { features: null, rot: [-10, -25, 0], sel: null, metric: 'downloads' };
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  async function loadWorld() {
    if (G.features) return;
    const t = await (await fetch(`${UB.base}vendor/countries-110m.json`)).json();
    G.features = topojson.feature(t, t.objects.countries).features.map((f) => Object.assign(f, { cc: CCN[String(+f.id)] }));
  }
  const MAP_FMT = { revenue: (v) => eur.format(v) };
  async function drawGlobe(r) {
    const host = $('#globe');
    $$('#map-metric button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.m === G.metric)));
    const live = analyticsLive();
    const needsAnalytics = ['impressions', 'sessions'].includes(G.metric);
    const mapGap = osGap(G.metric);
    const vals = new Map([...agg('byCountry', r.start, r.end, (row, i) => row[i.country]).entries()].map(([cc, v]) => [cc, v[G.metric] || 0]));
    const f = MAP_FMT[G.metric] || ((v) => nf.format(Math.round(v)));
    const label = $(`#map-metric button[data-m="${G.metric}"]`)?.textContent || '';
    const total = [...vals.values()].reduce((a, b) => a + b, 0);
    const ranked = [...vals.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const max = ranked[0]?.[1] || 0;
    $('#globe-total').replaceChildren(el('strong', { text: mapGap || (needsAnalytics && !total) ? '—' : f(total) }), `${label.toLowerCase()} dans ${nf.format(ranked.length)} pays`);
    $('#globe-max').textContent = max ? f(max) : '';
    const list = $('#globe-list');
    if (mapGap) { const [t, s] = PLAY_METRICS.has(G.metric) ? PLAY_CLOSED : STORE_ONLY; list.replaceChildren(el('li', { class: 'empty' }, el('strong', { text: t }), el('span', { text: s }))); }
    else if (needsAnalytics && !total) list.replaceChildren(el('li', { class: 'empty' }, el('strong', { text: NOT_YET[0] }), el('span', { text: 'Choisissez Téléchargements ou Revenus en attendant.' })));
    else if (!ranked.length) list.replaceChildren(el('li', { class: 'empty', text: 'Rien sur cette période.' }));
    else list.replaceChildren(...ranked.slice(0, 10).map(([cc, v]) => {
      const b = el('button', { type: 'button', 'aria-pressed': String(G.sel === cc), 'data-cc': cc }, el('span', { class: 'gl-n', text: `${flag(cc)} ${regionName(cc)}`.trim() }), el('span', { class: 'gl-v', text: f(v) }), minibar(v, max));
      b.addEventListener('click', () => focusCountry(cc));
      return el('li', {}, b);
    }));

    try { await loadWorld(); } catch { emptyState(host, 'La carte n’a pas pu se charger', 'Le fond de carte n’a pas répondu. Le classement à côté reste juste.'); return; }
    const size = Math.max(260, Math.min(560, host.clientWidth || 480));
    const proj = d3.geoOrthographic().scale(size / 2 - 10).translate([size / 2, size / 2]).rotate(G.rot).clipAngle(90).precision(0.5);
    const path = d3.geoPath(proj);
    const color = (v) => (v > 0 && max > 0 ? `color-mix(in oklab, var(--color-series) ${Math.round(18 + 82 * Math.sqrt(v / max))}%, var(--color-paper-3))` : 'var(--color-paper-3)');
    host.replaceChildren();
    const svg = d3.select(host).append('svg').attr('viewBox', `0 0 ${size} ${size}`).attr('role', 'img').attr('aria-label', `Globe : ${label.toLowerCase()} par pays. Les pays en tête sont listés à côté.`);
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
      tip.textContent = `${d.cc ? `${flag(d.cc)} ${regionName(d.cc)}`.trim() : d.properties.name} : ${needsAnalytics && !total ? 'en attente' : f(v)}`;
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


  // ---------- Fiche App Store: custom product pages, in-app events, product page tests ----------
  const ST_PAGE = { PREPARE_FOR_SUBMISSION: ['Brouillon, jamais soumise', 'bad'], READY_FOR_REVIEW: ['Prête à soumettre', 'warn'], WAITING_FOR_REVIEW: ['En attente de revue', 'warn'], IN_REVIEW: ['En revue', 'warn'], ACCEPTED: ['En ligne', 'ok'], APPROVED: ['En ligne', 'ok'], READY_FOR_DISTRIBUTION: ['En ligne', 'ok'], REJECTED: ['Refusée', 'bad'] };
  const ST_EVENT = { DRAFT: ['Brouillon', 'warn'], READY_FOR_REVIEW: ['Prêt à soumettre', 'warn'], WAITING_FOR_REVIEW: ['En attente de revue', 'warn'], IN_REVIEW: ['En revue', 'warn'], ACCEPTED: ['Accepté', 'ok'], APPROVED: ['Approuvé', 'ok'], PUBLISHED: ['Publié', 'ok'], PAST: ['Terminé', ''], ARCHIVED: ['Archivé', ''], REJECTED: ['Refusé', 'bad'] };
  const ST_TEST = { PREPARE_FOR_SUBMISSION: ['Brouillon', 'warn'], READY_FOR_REVIEW: ['Prêt à soumettre', 'warn'], WAITING_FOR_REVIEW: ['En attente de revue', 'warn'], IN_REVIEW: ['En revue', 'warn'], ACCEPTED: ['Accepté', 'ok'], APPROVED: ['Approuvé', 'ok'], REJECTED: ['Refusé', 'bad'], COMPLETED: ['Terminé', ''], STOPPED: ['Arrêté', ''] };
  const BADGE = { LIVE_EVENT: 'Événement en direct', PREMIERE: 'Première', CHALLENGE: 'Défi', COMPETITION: 'Compétition', NEW_SEASON: 'Nouvelle saison', MAJOR_UPDATE: 'Mise à jour majeure', SPECIAL_EVENT: 'Événement spécial' };
  const stateCell = (map, s) => { const [l, c] = map[s] || [s || '—', '']; return el('span', { class: c ? `rate ${c}` : null, text: l }); };
  const shortDate = (iso) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: '2-digit' }) : '—');

  // Per page figures: the web export up to cov.seedUntil, Apple's reports after it (fetch side: pages.mjs). In the reports a
  // custom page row under 5 is left out, so after the export a custom page's 0 is « not published », shown as —.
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
      const pendingNote = 'pas encore publié par Apple';
      const d = pageM.get(`${a.id}\u0001Fiche par défaut`) || { impressions: 0, pageViews: 0, downloads: 0 };
      const dv = pending ? NONE : d;
      rows.push({ app: a.name, appId: a.id, name: 'Fiche par défaut', state: 'DEFAULT', ...dv, conv: pending ? null : div(d.downloads, d.pageViews), note: pending ? pendingNote : null });
      const known = new Set(S.pages.map((p) => p.name));
      const treat = new Map((S.tests || []).flatMap((t) => (t.treatments || []).map((n) => [n, t.name])));
      const custom = S.pages.map((p) => ({ name: p.name, live: p.live, url: p.url, state: p.live ? (p.state && !['ACCEPTED', 'APPROVED', 'READY_FOR_DISTRIBUTION'].includes(p.state) ? `LIVE+${p.state}` : 'APPROVED') : p.state }));
      // Titles Apple counted that match no current page: a page deleted or renamed since, or a test treatment.
      for (const k of pageM.keys()) {
        const [id, name] = k.split('\u0001');
        if (id === a.id && name !== 'Fiche par défaut' && !known.has(name)) custom.push({ name, live: true, state: 'OTHER', other: treat.has(name) ? `Traitement du test « ${treat.get(name)} »` : 'Page supprimée ou renommée depuis' });
      }
      for (const p of custom) {
        const m = pageM.get(`${a.id}\u0001${p.name}`) || { impressions: 0, pageViews: 0, downloads: 0 };
        // After the export, a live page's 0 means Apple published no row for it (under 5), not that nobody saw it.
        const v = (k) => (pending ? null : m[k] > 0 || !p.live || !api ? m[k] : null);
        const x = { impressions: v('impressions'), pageViews: v('pageViews'), downloads: v('downloads') };
        const hidden = !pending && p.live && api && [x.impressions, x.pageViews, x.downloads].some((y) => y == null);
        rows.push({ app: a.name, appId: a.id, name: p.name, state: p.state, url: p.url, ...x,
          conv: x.downloads != null && x.pageViews ? div(x.downloads, x.pageViews) : null,
          note: p.other || (pending ? pendingNote : hidden ? (seedPart ? 'en partie masqué par Apple (moins de 5 par ligne)' : 'masqué par Apple : moins de 5 par ligne') : null) });
      }
    }
    const custom = rows.filter((x) => x.state !== 'DEFAULT');
    const liveN = custom.filter((x) => x.state !== 'OTHER' && String(x.state).startsWith('LIVE') || ['APPROVED', 'ACCEPTED', 'READY_FOR_DISTRIBUTION'].includes(x.state)).length;
    const cImp = custom.reduce((s, x) => s + (x.impressions || 0), 0), allImp = rows.reduce((s, x) => s + (x.impressions || 0), 0);
    const events = apps.flatMap((a) => (F.store?.[a.id]?.events || []).map((e) => ({ app: a.name, appId: a.id, ...e })));
    const tests = apps.flatMap((a) => (F.store?.[a.id]?.tests || []).map((t) => ({ app: a.name, appId: a.id, ...t })));
    const now = new Date().toISOString();
    kpiStrip($('#kpi-store'), [
      { label: 'Pages personnalisées en ligne', cur: liveN, format: (v) => `${nf.format(v)} sur ${nf.format(custom.filter((x) => x.state !== 'OTHER').length)}`, note: 'les autres ne sont pas visibles' },
      { label: 'Impressions des pages personnalisées', cur: cImp, format: fmt.int, note: allImp ? `${pct(div(cImp, allImp))} des impressions de fiche` : 'sur la période' },
      { label: 'Événements in-app en cours', cur: events.filter((e) => e.state === 'PUBLISHED' && (!e.end || e.end > now) && (!e.start || e.start <= now)).length, format: fmt.int, note: `${nf.format(events.length)} au total` },
      { label: 'Tests de fiche', cur: tests.filter((t) => ['APPROVED', 'ACCEPTED'].includes(t.state)).length, format: fmt.int, note: `${nf.format(tests.length)} au total` },
    ]);
    const cppHint = $('#cpp-hint');
    if (cppHint) cppHint.textContent = [
      pendingN ? `Apple n’a pas encore publié les chiffres par page de cette période${pendingN < apps.length ? ' pour une partie des apps' : ''} : ils arrivent avec 1 à 2 jours de retard.` : '',
      partialUntil ? `Chiffres par page jusqu’au ${longDay(partialUntil)} ; Apple publie la suite avec 1 à 2 jours de retard.` : '',
      apiFrom != null ? `${apiFrom ? `Après le ${longDay(apiFrom)}, les` : 'Les'} pages personnalisées viennent des rapports détaillés d’Apple, qui masquent chaque ligne de moins de 5 (pays, appareil, version d’iOS) : ce sont des minimums, et « — » veut dire qu’Apple n’a rien publié. La fiche par défaut reçoit le reste du trafic de l’app.` : '',
      pendingN || partialUntil || apiFrom != null ? '' : 'Une page personnalisée ne reçoit du trafic qu’en ligne, avec des mots-clés ou une campagne Apple Ads.',
    ].filter(Boolean).join(' ');
    table($('#t-cpp'), 'cpp', [
      { key: 'name', label: 'Page', cell: (x) => el('span', {}, el('span', { class: 'name', text: x.name }), el('br'), el('span', { class: 'sub' }, appTag(x.appId), x.note ? `, ${x.note}` : null)), text: (x) => `${x.name} ${x.app} ${x.note || ''}` },
      { key: 'state', label: 'État', cell: (x) => (x.state === 'OTHER' ? el('span', { class: 'sub', text: 'Hors liste' }) : x.state === 'DEFAULT' ? el('span', { class: 'rate ok', text: 'En ligne' }) : String(x.state).startsWith('LIVE+') ? el('span', {}, el('span', { class: 'rate ok', text: 'En ligne' }), el('br'), el('span', { class: 'sub', text: `nouvelle version : ${(ST_PAGE[x.state.slice(5)] || [x.state.slice(5)])[0].toLowerCase()}` })) : stateCell(ST_PAGE, x.state)) },
      { key: 'impressions', label: 'Impressions', num: true, fmt: fmt.int },
      { key: 'pageViews', label: 'Vues', num: true, fmt: fmt.int },
      { key: 'downloads', label: 'Téléch.', num: true, fmt: fmt.int },
      { key: 'conv', label: 'Vue → téléch.', num: true, fmt: (v) => pct(v), cls: (x) => rateCls(x.conv, 'page') },
    ], rows, { defaultSort: { key: 'impressions', dir: -1 } });
    const evImp = (appId) => { let s = 0; for (const [k, v] of typeM) if (k.startsWith(appId + '\u0001') && k.endsWith('Événement in-app')) s += v.impressions; return s; };
    table($('#t-events'), 'events', [
      { key: 'name', label: 'Événement', cell: (x) => el('span', {}, el('span', { class: 'name', text: x.name }), el('br'), el('span', { class: 'sub' }, appTag(x.appId), BADGE[x.badge] || x.badge ? `, ${BADGE[x.badge] || x.badge}` : null)), text: (x) => `${x.name} ${x.app} ${BADGE[x.badge] || x.badge || ''}` },
      { key: 'state', label: 'État', cell: (x) => stateCell(ST_EVENT, x.end && x.end < now && x.state === 'PUBLISHED' ? 'PAST' : x.state) },
      { key: 'start', label: 'Du', fmt: shortDate, cls: () => 'nw' },
      { key: 'end', label: 'Au', fmt: shortDate, cls: () => 'nw' },
      { key: 'imp', label: 'Impressions événements de l’app', num: true, cell: (x) => document.createTextNode(nf.format(evImp(x.appId))) },
    ], events, { defaultSort: { key: 'start', dir: -1 }, empty: ['Aucun événement in-app', 'Créez-en un pour un vrai moment de l’app : nouvelle fonction, saison, défi.'] });
    table($('#t-tests'), 'tests', [
      { key: 'name', label: 'Test', cell: (x) => el('span', {}, el('span', { class: 'name', text: x.name }), el('br'), el('span', { class: 'sub' }, appTag(x.appId), x.treatments?.length ? `, ${x.treatments.length > 1 ? 'traitements' : 'traitement'} : ${x.treatments.join(', ')}` : null)), text: (x) => `${x.name} ${x.app} ${(x.treatments || []).join(' ')}` },
      { key: 'state', label: 'État', cell: (x) => stateCell(ST_TEST, x.state) },
      { key: 'traffic', label: 'Trafic testé', num: true, fmt: (v) => (v == null ? '—' : `${v} %`) },
      { key: 'start', label: 'Début', fmt: shortDate, cls: () => 'nw' },
      { key: 'end', label: 'Fin prévue', fmt: shortDate, cls: () => 'nw' },
    ], tests, { defaultSort: { key: 'start', dir: -1 }, empty: ['Aucun test de fiche', 'Testez la première capture quand l’app reçoit assez de visites.'] });
  }


  // ---------- live: RevenueCat events, pushed by the server the second they arrive ----------
  const LIVE_KIND = { refund: 'Remboursement', trial: 'Essai démarré', subscription: 'Nouvel abonnement', conversion: 'Essai devenu payant', renewal: 'Renouvellement', purchase: 'Achat', cancellation: 'Résiliation', uncancellation: 'Résiliation annulée', expiration: 'Abonnement expiré', billing: 'Problème de paiement' };
  const LIVE_TOTALS = [['trial', 'Essais'], ['subscription', 'Abonnements'], ['conversion', 'Essais convertis'], ['renewal', 'Renouvellements'], ['cancellation', 'Résiliations'], ['revenue', 'Revenus']];
  const MONEY_KINDS = ['subscription', 'conversion', 'renewal', 'purchase', 'refund'];
  const HOUR_KINDS = ['trial', 'subscription', 'conversion', 'renewal', 'purchase'];
  const bundleApp = (b) => F?.apps.find((a) => a.bundleId.split('.').pop() === b);
  // The app behind a live event. RevenueCat names a product; only some product ids carry the bundle id,
  // so: bundle suffix, then Apple's product list (facts.products), then a product id that starts with the app's name.
  const plain = (v) => String(v || '').normalize('NFD').replace(/[^a-z0-9]/gi, '').toLowerCase();
  const evAppMemo = new Map();
  function evApp(x) {
    if (!F) return undefined;
    const key = `${x.app || ''}|${x.product || ''}`;
    if (!evAppMemo.has(key)) {
      const p = plain(x.product);
      evAppMemo.set(key, bundleApp(x.app) || appById(F.products?.[x.product])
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
  // A request index.html started before this script ran (see window.__early), or a new one.
  const early = (k, make) => { const p = window.__early?.[k]; if (!p) return make(); delete window.__early[k]; return p.then((res) => res || make()); };
  const parisDay = (d) => new Date(d).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
  const parisHour = (d) => Number(new Date(d).toLocaleString('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hour12: false })) % 24;
  const timeFmt = (d) => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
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
  const FEED_EMPTY = 'Aucun événement reçu pour l’instant. Le premier achat ou essai apparaîtra ici dans la seconde.';

  async function loadLive() {
    try {
      if (OFF.has('live')) throw new Error('off');
      const res = await early('live', () => fetch('data/live.json', { cache: 'no-store' }));
      if (!res.ok) throw new Error(res.status);
      const j = await res.json();
      L = j.enabled && !j.error ? { events: j.events || j.latest || [], stored: j.stored !== false } : null;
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
        $('#live-totals').replaceChildren(...LIVE_TOTALS.map(([k, l]) => el('div', {}, el('dt', { text: l }), el('dd', { text: k === 'revenue' ? eur.format(t.revenue || 0) : nf.format(t[k] || 0) }))));
        const latest = liveEvents().slice(0, 6);
        $('#live-feed').replaceChildren(...(latest.length ? latest.map(feedItem) : [el('li', { class: 'empty' }, el('span', { text: FEED_EMPTY }))]));
        box.removeAttribute('aria-busy'); box.style.minHeight = '';
        if (box.offsetHeight) mem('stats.liveH', box.offsetHeight);
      }
    }
    if (stripOnly) return;
    if (F && state.view === 'live') liveView();
    appActivity();
  }
  function setStreamState() {
    const txt = streamOk ? 'Flux en direct connecté' : 'Flux en direct : reconnexion…';
    const a = $('#lv-state-text'); if (a) a.textContent = streamOk ? 'Connecté : chaque événement s’affiche à la seconde' : 'Reconnexion au flux en cours…';
    $('#lv-dot')?.classList.toggle('on', streamOk);
    const s = $('#st-stream'); if (s) { s.textContent = txt; s.classList.toggle('warn', !streamOk); }
    const p = $('#nav-pulse'); if (p) p.hidden = !streamOk;
  }

  function liveView() {
    setStreamState();
    const all = liveEvents();
    const now = Date.now(), today = parisDay(now), yday = parisDay(now - 864e5);
    const tNow = tally(all.filter((x) => parisDay(x.at) === today));
    // Yesterday up to the same time of day, so the comparison is fair at 10 in the morning too.
    const tPrev = tally(all.filter((x) => parisDay(x.at) === yday && Date.parse(x.at) <= now - 864e5));
    const k = (label, key, extra = {}) => ({ label, cur: tNow[key] || 0, prev: tPrev[key] || 0, format: key === 'revenue' ? fmt.eur : fmt.int, note: 'vs hier à la même heure', ...extra });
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
    const dlLabel = last ? `Téléch. ${dayFmt(last)}` : 'Téléch. dernier jour';
    kpiStrip($('#kpi-live'), [
      { label: last ? `Téléchargements, ${dayFmt(last)}` : 'Téléchargements', m: 'downloads', cur: dl.last, prev: dl.prev, format: fmt.int, note: 'vs la veille', na: !last },
      k('Essais démarrés', 'trial'), k('Nouveaux abonnements', 'subscription'), k('Essais devenus payants', 'conversion'),
      k('Renouvellements', 'renewal'), k('Résiliations', 'cancellation', { goodIsUp: false }), k('Revenus du jour', 'revenue'),
    ]);
    $('#lv-last').textContent = !L ? 'Le flux en direct n’est pas disponible pour le moment.' : all[0] ? `Dernier événement : ${timeFmt(all[0].at)}.` : 'En attente du premier événement.';
    $('#lv-feed').replaceChildren(...(all.length ? all.slice(0, 14).map(feedItem) : [el('li', { class: 'empty' }, el('span', { text: FEED_EMPTY }))]));

    // Hour by hour, Paris time: today against yesterday.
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
    const none = ['Aucun événement sur 30 jours', 'Les achats et essais apparaissent ici dès que RevenueCat les envoie.'];
    const zero = { n: 0, trial: 0, paid: 0, renewal: 0, cancellation: 0, refund: 0, revenue: 0 };
    const byApp = new Map(group((x) => evApp(x)?.id || '').map((g) => [g.key, { id: g.key || undefined, name: g.key ? appName(g.key) : 'App non reconnue', d30: 0, dLast: 0, ...flat(g) }]));
    for (const [id, a] of dl.apps) byApp.set(id, { id, name: appName(id), ...zero, ...byApp.get(id), ...a });
    const byCountry = new Map(group((x) => x.country || '').map((g) => [g.key, { country: g.key, d30: 0, ...flat(g) }]));
    for (const [cc, n] of dl.countries) byCountry.set(cc, { country: cc, ...zero, ...byCountry.get(cc), d30: n });
    table($('#t-lv-apps'), 'lv-apps', [
      { key: 'name', label: 'App', cell: (x) => (x.id ? appLink(x.id) : document.createTextNode(x.name)), text: (x) => x.name },
      num('dLast', dlLabel), num('d30', 'Téléch. 30 j'),
      num('trial', 'Essais'), num('paid', 'Nouveaux payants'), num('renewal', 'Renouvellements'), num('cancellation', 'Résiliations'), num('refund', 'Remboursements'),
      { key: 'revenue', label: 'Revenus', num: true, fmt: fmt.eur },
    ], [...byApp.values()], { defaultSort: { key: 'd30', dir: -1 }, pageSize: 10, empty: none });
    table($('#t-lv-countries'), 'lv-countries', [
      { key: 'country', label: 'Pays', cell: (x) => (x.country ? countryCell(x.country) : document.createTextNode('Inconnu')), text: (x) => (x.country ? `${regionName(x.country)} ${x.country}` : 'Inconnu') },
      num('d30', 'Téléch. 30 j'), num('n', 'Événements'), num('trial', 'Essais'), num('paid', 'Nouveaux payants'),
      { key: 'revenue', label: 'Revenus', num: true, fmt: fmt.eur },
    ], [...byCountry.values()], { defaultSort: { key: 'd30', dir: -1 }, pageSize: 10, empty: none });
    table($('#t-lv-log'), 'lv-log', [
      { key: 'at', label: 'Date', fmt: (v) => timeFmt(v) },
      { key: 'appName', label: 'App', cell: (x) => (x.appId ? appCell(x.appId) : document.createTextNode(x.appName)), text: (x) => x.appName },
      { key: 'what', label: 'Événement' },
      { key: 'country', label: 'Pays', cell: (x) => (x.country ? countryCell(x.country) : document.createTextNode('—')), text: (x) => (x.country ? `${regionName(x.country)} ${x.country}` : '') },
      { key: 'product', label: 'Produit', fmt: (v) => String(v).split('.').slice(-2).join('.') },
      { key: 'eur', label: 'Montant', num: true, fmt: (v) => (v ? eur.format(v) : '—') },
    ], all.map((x) => ({ at: x.at, appId: evApp(x)?.id, appName: evName(x) || 'App non reconnue', what: LIVE_KIND[x.kind] || x.kind, country: x.country || '', product: x.product || '', eur: x.eur })), { defaultSort: { key: 'at', dir: -1 }, pageSize: 25, empty: none });
  }
  function hoursChart(host, hours, nowHour) {
    host.replaceChildren();
    const W = host.clientWidth || 600, H = 200, m = { t: 10, r: 8, b: 24, l: 30 };
    const max = Math.max(3, d3.max(hours, (d) => Math.max(d.cur, d.prev)));
    const x = d3.scaleBand(hours.map((d) => d.h), [m.l, W - m.r]).padding(0.2);
    const y = d3.scaleLinear([0, max], [H - m.b, m.t]).nice();
    const total = d3.sum(hours, (d) => d.cur);
    const svg = d3.select(host).append('svg').attr('width', '100%').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', `Événements par heure aujourd’hui : ${total} au total, comparés à hier`);
    svg.append('g').attr('class', 'grid').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(3).tickSize(-(W - m.l - m.r)).tickFormat(d3.format('d'))).call((g) => g.select('.domain').remove());
    const bw = x.bandwidth() / 2;
    svg.append('g').selectAll('rect').data(hours).join('rect').attr('x', (d) => x(d.h)).attr('width', bw).attr('y', (d) => y(d.prev)).attr('height', (d) => H - m.b - y(d.prev)).style('fill', 'var(--color-series-2)');
    svg.append('g').selectAll('rect').data(hours.filter((d) => d.h <= nowHour)).join('rect').attr('x', (d) => x(d.h) + bw).attr('width', bw).attr('y', (d) => y(d.cur)).attr('height', (d) => H - m.b - y(d.cur)).style('fill', 'var(--color-series)');
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickValues(hours.map((d) => d.h).filter((h) => h % (W < 420 ? 6 : 3) === 0)).tickFormat((h) => `${h} h`).tickSizeOuter(0));
    // "Now" marker.
    svg.append('line').attr('x1', x(nowHour) + x.bandwidth()).attr('x2', x(nowHour) + x.bandwidth()).attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--color-rule-2)').style('stroke-dasharray', '2 3');
    svg.append('g').selectAll('rect').data(hours).join('rect').attr('x', (d) => x(d.h) - x.step() * 0.1).attr('width', x.step()).attr('y', m.t).attr('height', H - m.t - m.b).style('fill', 'transparent')
      .on('pointermove', (ev, d) => {
        tip.hidden = false;
        tip.textContent = `${d.h} h – ${d.h + 1} h\nAujourd’hui : ${d.h <= nowHour ? d.cur : 'à venir'}\nHier : ${d.prev}`;
        tip.style.left = `${Math.min(ev.clientX + 12, innerWidth - tip.offsetWidth - 8)}px`; tip.style.top = `${ev.clientY - 56}px`;
      })
      .on('pointerleave', () => { tip.hidden = true; });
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
  function startStream() {
    if (OFF.has('live') || !('EventSource' in window)) return;
    const es = new EventSource('events');
    es.addEventListener('open', () => { streamOk = true; setStreamState(); });
    es.addEventListener('error', () => { streamOk = false; setStreamState(); }); // the browser reconnects by itself
    es.addEventListener('purchase', (ev) => { try { onPurchase(JSON.parse(ev.data)); } catch { /* ignore a malformed message */ } });
    const srv = (ev) => { try { Object.assign(SRV, JSON.parse(ev.data)); } catch { /* ignore a malformed message */ } drawStatus(); };
    es.addEventListener('hello', srv);
    es.addEventListener('status', srv);
    es.addEventListener('refresh', (ev) => { srv(ev); load(); loadLive(); });
    es.addEventListener('job', (ev) => {
      let j = {}; try { j = JSON.parse(ev.data); } catch { return; }
      if (j.state !== 'done') return;
      if (j.name === 'alerts') loadAlerts().then(() => state.view === 'opportunities' && render());
      // Also when the first pass has just produced the file: the page had found nothing and must look again.
      if (j.name === 'keywords') loadKeywords().then(() => state.view === 'keywords' && render());
      if (j.name === 'ranks') loadRanks().then(() => state.view === 'keywords' && render());
    });
    addEventListener('visibilitychange', () => { if (!document.hidden && unseen) { unseen = 0; document.title = document.title.replace(/^\(\d+\) /, ''); } });
  }
  // ---------- keywords (Apple Ads popularity + iTunes competition) ----------
  // The view answers three questions in order: where do I stand (summary strip), what should I do (short list),
  // then three tabs: tracked positions, terms to aim for, live explorer. The tab lives in the URL (state.tab).
  let KW = null, kwTried = false, kwVerdict = 'top';
  async function loadKeywords() {
    kwTried = true;
    if (OFF.has('keywords')) { KW = null; return; }
    try { const res = await fetch('data/keywords.json', { cache: 'no-store' }); KW = res.ok ? await res.json() : null; } catch { KW = null; }
  }
  const KW_CLS = { Cible: 'rate ok', Possible: 'rate warn', Difficile: 'rate bad', Marque: 'kw-brand', 'À vérifier': 'kw-brand' };
  const KW_TABS = ['positions', 'viser', 'explorer'];
  const kwTab = () => (KW_TABS.includes(state.tab) ? state.tab : 'positions');
  const kwGo = (tab) => { state.tab = tab === 'positions' ? '' : tab; render(); };
  const kwRows = () => (KW?.rows || []).filter((r) => !state.app || String(r.appId) === String(state.app));
  const KW_VERDICTS = [['top', 'Cible + Possible', (r) => r.verdict === 'Cible' || r.verdict === 'Possible'], ['Cible', 'Cible'], ['Possible', 'Possible'], ['Difficile', 'Difficile'], ['Marque', 'Marque'], ['À vérifier', 'À vérifier'], ['', 'Tous', () => true]];
  const KW_LEGEND = [['Cible', 'nom peu pris, première app encore petite'], ['Possible', 'jouable, la place n’est pas vide'], ['Difficile', 'nom saturé ou première app très installée'], ['Marque', 'c’est le nom d’une app'], ['À vérifier', 'contient un mot hors de la niche de l’app : souvent une marque, un organisme ou un lieu']];
  const ccTag = (c) => el('span', { class: 'kw-cc' }, el('span', { class: 'cc-flag', 'aria-hidden': 'true', text: flag(c) }), el('span', { text: regionName(c) }));
  const verdictTag = (v, unknown) => el('span', { class: `chip ${KW_CLS[v] || ''}`, text: v, title: unknown ? `Mot hors de la niche de l’app : « ${unknown} »` : null });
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
  async function loadRanks() {
    rkTried = true;
    if (OFF.has('keywords')) { RK = null; return; }
    try { const res = await fetch('data/ranks.json', { cache: 'no-store' }); RK = res.ok ? await res.json() : null; } catch { RK = null; }
  }
  const RK_SRC = { name: 'Nom de l’app', nextName: 'Nom à venir', keyword: 'Mot-clé cible', manual: 'Ajouté à la main' };
  const rkKey = (r) => `${r.appId}|${r.country}|${r.term}`;
  const rkDepth = () => RK?.depth || 200;
  const rkText = (v) => (v == null ? '—' : v === 0 ? `hors top ${rkDepth()}` : `n° ${v}`);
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
  const RK_FILTERS = [['all', 'Tous', () => true], ['top10', 'Top 10', (x) => x.cur > 0 && x.cur <= 10], ['mid', '11 à 50', (x) => x.cur > 10 && x.cur <= 50], ['far', 'Au-delà', (x) => x.cur === 0 || x.cur > 50], ['moving', 'En mouvement', (x) => !!x.change]];
  // Movement over 7 days: ▲ +3, ▼ −5, entered, left, new, stable.
  function rkMove(x) {
    const tag = (cls, text, label) => el('span', { class: `delta ${cls}`, text, 'aria-label': label, title: label });
    if (x.isNew) return tag('flat', 'nouveau', 'Suivi depuis moins de 7 jours');
    if (x.change == null || (x.cur === 0 && x.weekAgo === 0)) return document.createTextNode('—');
    if (x.entered) return tag('up', '▲ entré', `Hors top ${rkDepth()} il y a 7 jours, ${rkText(x.cur)} aujourd’hui`);
    if (x.left) return tag('down', '▼ sorti', `${rkText(x.weekAgo)} il y a 7 jours, hors top ${rkDepth()} aujourd’hui`);
    if (x.change === 0) return tag('flat', 'stable', `${rkText(x.cur)}, comme il y a 7 jours`);
    const n = Math.abs(x.change), s = n > 1 ? 's' : '';
    return x.change > 0 ? tag('up', `▲ +${nf.format(n)}`, `${nf.format(n)} place${s} gagnée${s} en 7 jours (${rkText(x.weekAgo)} avant)`) : tag('down', `▼ −${nf.format(n)}`, `${nf.format(n)} place${s} perdue${s} en 7 jours (${rkText(x.weekAgo)} avant)`);
  }
  // Thirty days of positions in a cell: the best place is at the top, days outside the ranking sit on the bottom line.
  function rkSpark(x) {
    const pts = x.last30, w = 96, h = 24;
    if (!pts.length) return document.createTextNode('—');
    const ranked = pts.filter((p) => p[1] > 0).map((p) => p[1]);
    const label = ranked.length ? `30 jours : entre ${rkText(Math.min(...ranked))} et ${rkText(Math.max(...ranked))}${ranked.length < pts.length ? `, ${pts.length - ranked.length} jour${pts.length - ranked.length > 1 ? 's' : ''} hors classement` : ''}` : `30 jours : toujours ${rkText(0)}`;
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
    const close = el('button', { type: 'button', class: 'linkbtn', text: 'Fermer' });
    close.addEventListener('click', () => { rkSel = null; rkInline(); btn.focus(); });
    const chart = el('div', { class: 'chart small' }), marks = el('ul', { class: 'markers' });
    const facts = [['Aujourd’hui', rkText(x.cur)], ['Il y a 7 jours', rkText(x.weekAgo)], ['Meilleure', rkText(x.best)], ['Relevés', `${nf.format(x.ranks.length)} jour${x.ranks.length > 1 ? 's' : ''}`]];
    const box = el('div', { class: 'rk-inline' },
      el('div', { class: 'rk-detail-h' }, el('h3', {}, `« ${x.term} »`, el('span', { class: 'sub' }, appTag(String(x.appId), x.app), ccTag(x.country))), close),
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
      emptyState(td, 'Positions pas encore relevées', 'Le serveur les relève une fois par jour, après les mots-clés. Le premier relevé prend 20 à 30 minutes ; la courbe se construit ensuite jour après jour.');
      host.append(el('tbody', {}, el('tr', {}, td))); return;
    }
    const n = rows.length, days = new Set((RK.rows || []).flatMap((r) => (r.ranks || []).map((x) => x[0]))).size;
    $('#rk-hint').textContent = n
      ? `Dernier relevé le ${longDay(RK.lastDay || rows[0].lastDay)}, ${nf.format(days)} jour${days > 1 ? 's' : ''} d’historique.${days < 8 ? ' La comparaison sur 7 jours apparaît après une semaine de relevés.' : ''}`
      : 'Place de chaque app dans la recherche, pour le terme de son nom et pour ses mots-clés cibles, relevée chaque jour.';
    if (!RK_FILTERS.some(([k]) => k === rkFilter)) rkFilter = 'all';
    bar.hidden = !n;
    radioBar(bar, RK_FILTERS.map(([k, label, f]) => [k, label, rows.filter(f).length]), rkFilter, (k) => { rkFilter = k; state.page.ranks = 0; render(); });
    const keep = RK_FILTERS.find(([k]) => k === rkFilter)[2];
    table(host, 'ranks', [
      { key: 'term', label: 'Terme', cell: (x) => el('span', {}, el('button', { type: 'button', class: 'term', 'data-rk': x.key, 'aria-expanded': String(rkSel === x.key), title: 'Voir la courbe', text: x.term }), el('br'), el('span', { class: 'kw-src', text: RK_SRC[x.source] || x.source })), text: (x) => `${x.term} ${RK_SRC[x.source] || ''}` },
      { key: 'app', label: 'App', cell: (x) => (appById(x.appId) ? appLink(String(x.appId)) : document.createTextNode(x.app || '—')) },
      { key: 'countryName', label: 'Pays', cell: (x) => countryCell(x.country) },
      { key: 'pos', label: 'Position', num: true, cell: (x) => el('span', { class: x.cur > 0 ? 'rk-pos' : 'rk-pos out', text: rkText(x.cur) }), cls: (x) => (x.cur > 0 && x.cur <= 10 ? 'rate ok' : '') },
      { key: 'change', label: 'Sur 7 jours', num: true, cell: rkMove },
      { key: 'best', label: 'Meilleure', num: true, fmt: (v) => rkText(v) },
      { key: 'trend30', label: '30 jours', cell: rkSpark },
    ], rows.filter(keep).map((x) => ({ ...x, countryName: regionName(x.country) })), { defaultSort: { key: 'pos', dir: 1 }, limit: 400, pageSize: 10, search: true, empty: n ? ['Aucun terme dans ce groupe', 'Choisissez un autre filtre au-dessus du tableau.'] : ['Aucun terme suivi pour cette app', 'Les termes viennent du nom de l’app dans chaque langue et de ses mots-clés cibles.'] });
    rkInline();
  }
  // Position over time: n° 1 at the top, "not in the first 200" drawn as hollow dots on the bottom line.
  function rankChart(host, r, ms) {
    host.replaceChildren();
    const first = r.ranks[0][0], lastDay = r.ranks[r.ranks.length - 1][0];
    const byDay = new Map(r.ranks);
    const daysList = []; for (let d = first; d <= lastDay; d = addDays(d, 1)) daysList.push(d);
    const pts = daysList.map((d, j) => ({ d, j, v: byDay.has(d) ? byDay.get(d) : null })).filter((p) => p.v != null);
    const W = host.clientWidth || 800, H = 200, m = { t: 14, r: 16, b: 26, l: 62 };
    const worst = Math.max(10, d3.max(pts, (p) => p.v) || 10);
    const x = d3.scaleLinear([0, Math.max(1, daysList.length - 1)], [m.l, W - m.r]);
    const y = d3.scaleLinear([1, worst], [m.t, H - m.b - 14]);
    const out = H - m.b; // the "not in the first 200" line
    const svg = d3.select(host).append('svg').attr('width', '100%').attr('viewBox', `0 0 ${W} ${H}`).attr('role', 'img').attr('aria-label', `Position par jour pour « ${r.term} », ${r.app}, ${regionName(r.country)}. Dernière position : ${rkText(r.cur)}.`);
    // n° 1, the worst position seen, and a few round values that sit clear of both labels.
    const yt = [...new Set([1, ...y.ticks(3).filter((v) => Number.isInteger(v) && v > 1 + worst * 0.12 && v < worst * 0.85), worst])];
    svg.append('g').attr('class', 'grid').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).tickValues(yt).tickSize(-(W - m.l - m.r)).tickFormat((v) => `n° ${v}`)).call((g) => g.select('.domain').remove());
    svg.append('text').attr('x', m.l - 9).attr('y', out + 4).attr('text-anchor', 'end').text('hors top');
    svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', out).attr('y2', out).style('stroke', 'var(--color-rule-2)');
    const tickN = Math.max(2, Math.min(daysList.length, Math.floor(W / 90)));
    const step = Math.max(1, Math.round((daysList.length - 1) / (tickN - 1)));
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickValues(d3.range(0, daysList.length, step)).tickFormat((j) => dayFmt(daysList[j])).tickSizeOuter(0)).call((g) => g.select('.domain').remove());
    drawMarkers(svg, ms, (d) => { const j = daysList.indexOf(d); return j < 0 ? null : x(j); }, m.t, out);
    const py = (p) => (p.v === 0 ? out : y(p.v));
    svg.append('path').attr('d', d3.line().defined((p) => p.v > 0).x((p) => x(p.j)).y(py)(pts)).style('fill', 'none').style('stroke', 'var(--color-series)').style('stroke-width', 2);
    svg.append('g').selectAll('circle').data(pts).join('circle').attr('cx', (p) => x(p.j)).attr('cy', py).attr('r', 3.5)
      .style('fill', (p) => (p.v === 0 ? 'var(--color-panel)' : 'var(--color-series)')).style('stroke', 'var(--color-series)').style('stroke-width', 1.5);
    svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b + 6).style('fill', 'transparent')
      .on('pointermove', (ev) => {
        const [px] = d3.pointer(ev);
        const p = pts.reduce((a, b) => (Math.abs(x(b.j) - px) < Math.abs(x(a.j) - px) ? b : a));
        tip.hidden = false;
        tip.textContent = `${longDay(p.d)} : ${rkText(p.v)}${markerTip(ms, p.d, false)}`;
        tip.style.left = `${Math.min(ev.clientX + 12, innerWidth - tip.offsetWidth - 8)}px`; tip.style.top = `${ev.clientY - 36}px`;
      })
      .on('pointerleave', () => { tip.hidden = true; });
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
    const labels = ['Termes suivis', 'Dans le top 10', 'De 11 à 50', `Hors top ${rkDepth()}`, 'Sur 7 jours'];
    const tiles = [];
    if (!RK && !rkTried) tiles.push(...labels.map(wait));
    else if (!RK || !rows.length) tiles.push(...labels.map((l) => tile(l, '—', RK ? 'aucun terme suivi' : 'pas encore relevé', toFilter('all'), 'na')));
    else {
      const n = rows.length, c = (f) => rows.filter(f).length;
      const top = c((x) => x.cur > 0 && x.cur <= 10), mid = c((x) => x.cur > 10 && x.cur <= 50), out = c((x) => x.cur === 0), deep = c((x) => x.cur > 50);
      const up = c((x) => x.change > 0), down = c((x) => x.change < 0), compared = rows.some((x) => x.change != null);
      const apps = new Set(rows.map((x) => String(x.appId))).size, ccs = new Set(rows.map((x) => x.country)).size;
      tiles.push(
        tile(labels[0], nf.format(n), `${nf.format(apps)} app${apps > 1 ? 's' : ''}, ${nf.format(ccs)} pays`, toFilter('all')),
        tile(labels[1], nf.format(top), `${pct(top / n, 0)} des termes`, toFilter('top10'), top ? 'rate ok' : ''),
        tile(labels[2], nf.format(mid), 'à portée du top 10', toFilter('mid')),
        tile(labels[3], nf.format(out), deep ? `et ${nf.format(deep)} entre 51 et ${rkDepth()}` : 'non classés', toFilter('far')),
        tile(labels[4], compared ? [el('span', { class: 'rate ok', text: `▲ ${nf.format(up)}` }), ' ', el('span', { class: 'rate bad', text: `▼ ${nf.format(down)}` })] : '—', compared ? 'termes en hausse, en baisse' : 'après 7 jours de relevés', toFilter('moving'), compared ? 'kw-updown' : 'na'));
    }
    const toTargets = () => { kwVerdict = 'Cible'; state.page.keywords = 0; state.sort.keywords = { key: 'rankSort', dir: -1 }; kwGo('viser'); };
    if (!KW && !kwTried) tiles.push(wait('Cibles à prendre'));
    else if (!KW) tiles.push(tile('Cibles à prendre', '—', 'pas encore calculé', toTargets, 'na'));
    else { const free = kwRows().filter((r) => r.verdict === 'Cible' && r.ourRank == null).length; tiles.push(tile('Cibles à prendre', nf.format(free), 'verdict Cible, pas encore classé', toTargets)); }
    host.replaceChildren(...tiles);
  }
  // What should I do: at most three lines, each with the action that follows.
  function kwNext(rows) {
    const box = $('#kw-next-box'), items = [];
    const act = (label, fn) => { const b = el('button', { type: 'button', class: 'btn kw-act', text: label }); b.addEventListener('click', fn); return b; };
    const who = (x) => el('span', { class: 'kw-who' }, appTag(String(x.appId), x.app), ccTag(x.country));
    const first = (list, better) => list.reduce((a, b) => (a && !better(b, a) ? a : b), null);
    const drop = first(rows.filter((x) => x.change < 0), (b, a) => b.change < a.change);
    if (drop) items.push(['high', 'Baisse', `« ${drop.term} »`, who(drop), `${rkText(drop.weekAgo)} il y a 7 jours, ${rkText(drop.cur)} aujourd’hui.`, act('Voir la courbe', () => rkShow(drop.key, 'moving', { key: 'change', dir: 1 }))]);
    const near = first(rows.filter((x) => x.cur > 10 && x.cur <= 20), (b, a) => b.cur < a.cur);
    if (near) items.push(['medium', 'Près du top 10', `« ${near.term} »`, who(near), `${rkText(near.cur)} : à ${nf.format(near.cur - 10)} place${near.cur - 10 > 1 ? 's' : ''} de la première page de résultats.`, act('Voir la courbe', () => rkShow(near.key, 'mid', { key: 'pos', dir: 1 }))]);
    const free = first(kwRows().filter((r) => r.verdict === 'Cible' && r.ourRank == null), (b, a) => b.popularity > a.popularity);
    if (free) items.push(['good', 'Cible libre', `« ${free.term} »`, who(free), `Popularité ${nf.format(free.popularity)} sur 100, ${nf.format(free.startsWith)} nom${free.startsWith > 1 ? 's' : ''} sur ce terme, et vous n’y êtes pas classé.`, act('Explorer', () => kwsOpen(free.term, free.country, String(free.appId)))]);
    const rise = items.length < 3 ? first(rows.filter((x) => x.change > 0), (b, a) => b.change > a.change) : null;
    if (rise) items.splice(drop ? 1 : 0, 0, ['good', 'Hausse', `« ${rise.term} »`, who(rise), `${rkText(rise.weekAgo)} il y a 7 jours, ${rkText(rise.cur)} aujourd’hui.`, act('Voir la courbe', () => rkShow(rise.key, 'moving', { key: 'change', dir: -1 }))]);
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
      emptyState(td, 'Mots-clés pas encore calculés', 'Le serveur les calcule une fois par jour quand la clé Apple Ads est configurée. La première passe prend environ 30 minutes.');
      host.append(el('tbody', {}, el('tr', {}, td))); return;
    }
    tools.hidden = legend.hidden = false;
    const csel = $('#kw-country'), all = kwRows();
    const countries = [...new Set((KW.rows || []).map((r) => r.country))].sort((a, b) => regionName(a).localeCompare(regionName(b)));
    if (csel.options.length !== countries.length + 1) {
      const keep = csel.value;
      csel.replaceChildren(el('option', { value: '', text: 'Tous les pays' }), ...countries.map((c) => el('option', { value: c, text: `${flag(c)} ${regionName(c)}` })));
      csel.value = countries.includes(keep) ? keep : '';
    }
    if (KW.week) $('#kw-hint').textContent = `Recherches les plus fréquentes de l’App Store (Apple Ads), semaine du ${longDay(KW.week.start)} au ${longDay(KW.week.end)}, dans la niche de chaque app.`;
    const inCountry = all.filter((r) => !csel.value || r.country === csel.value);
    const test = (k) => KW_VERDICTS.find(([v]) => v === k)?.[2] || ((r) => r.verdict === k);
    radioBar($('#kw-verdict-bar'), KW_VERDICTS.map(([k, label]) => [k, label, inCountry.filter(test(k)).length]), kwVerdict, (k) => { kwVerdict = k; state.page.keywords = 0; render(); });
    if (!legend.childElementCount) legend.replaceChildren(...KW_LEGEND.map(([v, text]) => el('li', {}, verdictTag(v), el('span', { text }))));
    const genre = (x) => GENRE_FR[x.genre] || x.genre || '';
    table(host, 'keywords', [
      { key: 'term', label: 'Terme', cell: (x) => el('span', {}, el('span', { class: 'name', text: x.term }), el('br'), el('span', { class: 'sub', title: 'Catégorie Apple Ads et rang du terme dans cette catégorie', text: [genre(x), x.rankInGenre ? `n° ${nf.format(x.rankInGenre)}` : ''].filter(Boolean).join(' · ') })), text: (x) => `${x.term} ${genre(x)}` },
      { key: 'app', label: 'App et pays', cell: (x) => (appById(x.appId) ? appLink(String(x.appId), ccLabel(x.country)) : countryCell(x.country, x.app)), text: (x) => `${x.app} ${x.countryName}` },
      { key: 'popularity', label: 'Popularité /100', num: true, cell: (x) => popCell(x.popularity) },
      { key: 'startsWith', label: 'Noms pris', num: true, fmt: (v) => nf.format(v) },
      { key: 'top1Ratings', label: 'Notes de la n° 1', num: true, cell: (x) => el('span', {}, x.top1Ratings == null ? '—' : nf.format(x.top1Ratings), x.top1Name ? [el('br'), el('span', { class: 'sub kw-top1', title: x.top1Name, text: x.top1Name })] : null), text: (x) => x.top1Name || '' },
      { key: 'rankSort', label: 'Notre position', num: true, cell: (x) => el('span', { class: x.ourRank == null ? 'rk-pos out' : 'rk-pos', text: x.ourRank == null ? 'hors top 25' : `n° ${x.ourRank}` }), cls: (x) => (x.ourRank != null && x.ourRank <= 10 ? 'rate ok' : '') },
      { key: 'verdict', label: 'Verdict', cell: (x) => verdictTag(x.verdict, x.unknown) },
      { key: 'live', label: 'En direct', cell: (x) => { const b = el('button', { type: 'button', class: 'btn kw-act', text: 'Explorer', 'aria-label': `Explorer « ${x.term} », ${regionName(x.country)}` }); b.addEventListener('click', () => kwsOpen(x.term, x.country, String(x.appId))); return b; } },
    ], inCountry.filter(test(kwVerdict)).map((x) => ({ ...x, countryName: regionName(x.country), rankSort: x.ourRank ?? 999 })), { defaultSort: { key: 'popularity', dir: -1 }, limit: 300, pageSize: 10, search: true, empty: ['Aucun terme pour ce filtre', 'Essayez un autre verdict, un autre pays ou une autre app. Seules les 500 recherches les plus fréquentes de chaque catégorie sont connues.'] });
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
    $('#f-app-val').replaceChildren(...(state.app ? [appIcon(state.app, 20), el('span', { text: appName(state.app) })] : [el('span', { text: 'Toutes les apps' })]));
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
      ...([item('', [el('span', { class: 'app-ic app-ic-all', 'aria-hidden': 'true', text: '∑' }), el('span', { class: 'pop-name', text: 'Toutes les apps' })])]),
      ...apps.map((a) => item(a.id, [appIcon(a.id, 24), el('span', { class: 'pop-name' }, a.name, el('span', { class: 'sub', text: a.icon ? a.model : `${a.model}, pas encore en ligne` }))])),
      ...(apps.length ? [] : [el('p', { class: 'hint', text: 'Aucune app ne correspond.' })]));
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
    for (const id of ['#r-day', '#r-from', '#r-to']) { $(id).min = first; $(id).max = last; }
    // The fields show the period on screen, unless the person is typing in them.
    if (!$('#range-pop').contains(document.activeElement) || $('#range-pop').hidden) {
      $('#r-from').value = r.start; $('#r-to').value = r.end; $('#r-day').value = r.start === r.end ? r.start : '';
    }
    $('#r-hint').textContent = `Données du ${longDay(first)} au ${longDay(last)}. La période est comparée à la même durée juste avant.`;
  }
  function applyDates(from, to) {
    const { first, last } = bounds();
    if (!isDay(from) || !isDay(to)) { $('#r-hint').textContent = 'Choisissez deux dates.'; return; }
    if (from > to) [from, to] = [to, from];
    if (to < first || from > last) { $('#r-hint').textContent = `Aucune donnée sur ces dates : les données vont du ${longDay(first)} au ${longDay(last)}.`; return; }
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
  const GENRE_FR = { BUSINESS: 'Économie', EDUCATION: 'Éducation', ENTERTAINMENT: 'Divertissement', FINANCE: 'Finance', FOOD_DRINK: 'Cuisine', GAMES: 'Jeux', HEALTH_FITNESS: 'Forme et santé', LIFESTYLE: 'Style de vie', NEW_PUBLICATION: 'Presse', PHOTO_VIDEO: 'Photo et vidéo', PRODUCTIVITY_UTILITIES: 'Productivité', SHOPPING: 'Shopping', SOCIAL_NETWORKING: 'Réseaux sociaux', SPORTS: 'Sports', TRAVEL: 'Voyages' };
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
    $('#kws-ideas-h').replaceChildren(...(sel.value ? ['Idées d’Apple pour ', appTag(sel.value), `, ${ccLabel($('#kws-country').value)}`] : ['Idées d’Apple']));
    // The list on screen belongs to another app or country: drop it, so the heading never sits above someone else's rows.
    if (KWS.ideasFor && KWS.ideasFor !== key) { KWS.ideasFor = null; KWS.iseq = (KWS.iseq || 0) + 1; tableReset($('#t-kws-ideas'), 'kws-ideas'); $('#t-kws-ideas').replaceChildren(); }
  }
  async function kwsFetch(what, params) {
    const res = await fetch(`api/kw/${what}?${new URLSearchParams(params)}`, { cache: 'no-store' });
    if (res.status === 429) throw new Error('Trop de recherches en une minute. Réessayez dans un instant.');
    if (!res.ok) throw new Error('Apple n’a pas répondu pour cette partie. Réessayez.');
    const j = await res.json();
    if (j.unavailable) throw new Error('La clé Apple Ads n’est pas configurée sur le serveur.');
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
  const VERDICT_TXT = { Cible: 'Peu de concurrence sur le nom et une première app encore petite.', Possible: 'Jouable, mais la place n’est pas vide.', Difficile: 'Beaucoup d’apps portent déjà ce terme, ou la première est très installée.', Marque: 'C’est le nom d’une app : les gens cherchent celle-là.', Libre: 'Aucune app ne ressort sur ce terme.' };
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
      const clear = el('button', { type: 'button', class: 'linkbtn', text: 'Effacer' });
      clear.addEventListener('click', () => { try { localStorage.removeItem(KWS_RECENT); } catch { /* nothing stored */ } kwsRecent([]); $('#kws-q').focus(); });
      host.replaceChildren(el('span', { class: 'kws-recent-l', text: 'Recherches récentes' }), el('div', { class: 'chips' }, list.map(chip)), clear);
    } else {
      const seen = new Set(), start = kwRows().filter((r) => r.verdict === 'Cible').sort((a, b) => b.popularity - a.popularity).filter((r) => !seen.has(`${r.term}|${r.country}`) && seen.add(`${r.term}|${r.country}`)).slice(0, 6);
      host.replaceChildren(...(start.length ? [el('span', { class: 'kws-recent-l', text: 'Pour commencer, vos cibles' }), el('div', { class: 'chips' }, start.map((r) => chip({ term: r.term, country: r.country, app: String(r.appId) })))] : []));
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
      if (parts.popErr) stats.push(fail('Popularité', parts.popErr));
      else if (parts.pop === undefined) stats.push(wait('Popularité'));
      else stats.push(slot('Popularité', [el('span', { class: 'kws-pop-n', text: parts.pop == null ? '—' : nf.format(parts.pop) }), parts.pop == null ? null : el('span', { class: 'sub', text: 'sur 100' })], parts.pop == null ? 'Apple ne donne aucune popularité pour ce terme : trop rare, ou inconnu.' : parts.pop <= 5 ? 'Le plancher d’Apple : presque personne ne tape ce terme.' : 'Popularité Apple Ads, dernière semaine.'));
      const c = parts.comp;
      if (parts.compErr) stats.push(fail('Difficulté', parts.compErr), fail('Verdict sur le nom', parts.compErr), fail('Votre meilleure app', parts.compErr));
      else if (c === undefined) stats.push(wait('Difficulté'), wait('Verdict sur le nom'), wait('Votre meilleure app'));
      else {
        const d = c.difficulty, ours = [...(c.ours || [])].sort((a, b) => a.pos - b.pos);
        stats.push(d
          ? slot('Difficulté', [el('span', { class: `kws-pop-n ${DIFF_CLS[d.level] || ''}`, text: nf.format(d.score) }), el('span', { class: `chip ${DIFF_CLS[d.level] || ''}`, text: d.level })], 'Sur 100 : 0 = facile. Détail plus bas.')
          : slot('Difficulté', el('span', { class: 'kws-pop-n', text: '—' }), 'Aucune app classée : le terme est libre.'));
        stats.push(slot('Verdict sur le nom', el('span', { class: `chip kws-verdict ${KW_CLS[c.verdict] || ''}`, text: c.verdict }), `${VERDICT_TXT[c.verdict] || ''} ${nf.format(c.startsWith)} nom${c.startsWith > 1 ? 's' : ''} sur les 25 premiers commence${c.startsWith > 1 ? 'nt' : ''} par ce terme.`.trim()));
        stats.push(ours.length
          ? slot('Votre meilleure app', [appTag(String(ours[0].id)), el('span', { class: 'kws-pos', text: `n° ${ours[0].pos}` })], ours.length > 1 ? `Aussi : ${ours.slice(1, 4).map((o) => `${appName(o.id)} n° ${o.pos}`).join(', ')}.` : `Sur ${nf.format(c.total)} apps classées.`)
          : slot('Votre meilleure app', el('span', { class: 'kws-none', text: 'Non classée' }), `Aucune de vos apps dans les ${nf.format(c.total)} premiers résultats.`));
      }
      head.replaceChildren(
        el('div', { class: 'kws-head-t' }, el('p', { class: 'kws-term', text: `« ${term} »` }), el('p', { class: 'sub' }, ccTag(country), app ? [' · vu depuis ', appTag(app)] : null)),
        el('dl', { class: 'kws-stats' }, stats));
    };
    drawHead();
    const noneYet = (t, d) => ({ empty: [t, d], search: false });
    if (app) ask('related', { q: term, country, app }, (j) => {
      parts.pop = j.exact; drawHead();
      table($('#t-kws-related'), 'kws-related', [
        { key: 'term', label: 'Terme', cell: (x) => termBtn(x.term) },
        { key: 'popularity', label: 'Popularité /100', num: true, cell: (x) => popCell(x.popularity) },
      ], j.rows, { defaultSort: { key: 'popularity', dir: -1 }, ...noneYet('Aucune recherche liée', 'Apple Ads ne relie aucun autre terme à celui-ci dans ce pays.') });
    }, (e) => { parts.popErr = e; drawHead(); failTable($('#t-kws-related'), e, 'kws-related'); });
    else { parts.popErr = new Error('Aucune de vos apps n’est en ligne : Apple Ads ne peut pas donner la popularité.'); drawHead(); failTable($('#t-kws-related'), parts.popErr, 'kws-related'); }
    ask('popular', { q: term, country }, (j) => {
      table($('#t-kws-popular'), 'kws-popular', [
        { key: 'term', label: 'Terme', cell: (x) => termBtn(x.term) },
        { key: 'genreLabel', label: 'Catégorie' },
        { key: 'rankInGenre', label: 'Rang', num: true, fmt: (v) => `n° ${nf.format(v)}` },
        { key: 'popularity', label: 'Popularité /100', num: true, cell: (x) => popCell(x.popularity) },
      ], j.rows.map((x) => ({ ...x, genreLabel: GENRE_FR[x.genre] || x.genre })), { defaultSort: { key: 'popularity', dir: -1 }, ...noneYet('Aucune recherche très populaire ne contient ce terme', 'Seules les 500 recherches les plus fréquentes de chaque catégorie sont classées, sur la dernière semaine complète.') });
    }, (e) => failTable($('#t-kws-popular'), e, 'kws-popular'));
    ask('hints', { q: term, country }, (j) => {
      hintsBox.replaceChildren(j.supported === false
        ? el('p', { class: 'sub', text: 'Les suggestions ne sont pas disponibles pour ce pays.' })
        : j.rows.length ? el('div', { class: 'chips' }, j.rows.map((t) => { const b = termBtn(t); b.className = 'chip-btn'; return b; }))
          : el('p', { class: 'sub', text: 'Aucune suggestion : l’App Store ne complète pas ce terme.' }));
    }, (e) => failIn(hintsBox, e));
    ask('competition', { q: term, country }, (j) => {
      parts.comp = j; drawHead();
      const mine = (x) => !!x.ours && !!appById(x.id);
      table($('#t-kws-comp'), 'kws-comp', oursCols([
        { key: 'pos', label: 'Position', num: true, fmt: (v) => `n° ${v}` },
        { key: 'name', label: 'App', cell: (x) => (mine(x) ? appLink(String(x.id), 'Votre app') : el('span', { class: 'app-cell' }, x.icon ? el('img', { class: 'app-ic', src: x.icon, alt: '', width: 22, height: 22, loading: 'lazy', referrerpolicy: 'no-referrer' }) : null, el('span', {}, el('span', { class: 'name', text: x.name }), el('br'), el('span', { class: 'sub', text: x.ours ? 'Votre app' : x.seller || '' })))), text: (x) => `${x.name} ${x.ours ? 'Votre app' : x.seller || ''}` },
        { key: 'ratings', label: 'Notes', num: true, fmt: fmt.int },
        { key: 'rating', label: 'Moyenne', num: true, fmt: (v) => nf1.format(v) },
        { key: 'updated', label: 'Mise à jour', fmt: (v) => shortDate(v) },
        { key: 'title', label: 'Terme dans le nom', fmt: (v) => TITLE_FR[v] || '—', cls: (x) => (x.title ? 'rate warn' : '') },
      ], (x) => x.ours), j.list || j.top, { defaultSort: { key: 'pos', dir: 1 }, search: true, limit: 200, empty: ['Aucune app classée', 'L’App Store ne renvoie aucun résultat pour ce terme dans ce pays.'] });
      kwsDifficulty(j.difficulty);
      // Asked after the ranking: that lookup is what records today's first ten.
      ask('history', { q: term, country }, (h) => kwsHistory(h, j.ours), (e) => { $('#kws-hist-note').textContent = e.message; failTable($('#t-kws-hist'), e, 'kws-hist'); });
    }, (e) => { parts.compErr = e; drawHead(); failTable($('#t-kws-comp'), e, 'kws-comp'); failIn($('#kws-diff'), e); failTable($('#t-kws-hist'), e, 'kws-hist'); });
  }
  const TITLE_FR = { start: 'Au début', in: 'Dans le nom' };
  const DIFF_CLS = { Facile: 'rate ok', Moyenne: 'rate warn', Élevée: 'rate bad' };
  const levelOf = (v) => (v < 35 ? 'Faible' : v < 65 ? 'Moyen' : 'Élevé');
  // Why the term is hard: the overall score, its four parts, and the figures behind them.
  function kwsDifficulty(d) {
    const host = $('#kws-diff');
    if (!d) { host.replaceChildren(el('p', { class: 'empty', text: 'Aucune app classée : rien à analyser, le terme est libre.' })); return; }
    const rows = [
      ['ratings', 'Elles ont beaucoup de notes', `médiane : ${nf.format(d.medianRatings)} notes`],
      ['title', 'Elles mettent le terme dans leur nom', `${nf.format(d.titled)} sur ${nf.format(d.analyzed)}, dont ${nf.format(d.startsWith)} au début`],
      ['rating', 'Elles sont bien notées', d.avgRating == null ? 'pas assez de notes pour une moyenne' : `moyenne : ${nf1.format(d.avgRating)} sur 5`],
      ['freshness', 'Elles sont mises à jour souvent', `${nf.format(d.fresh)} sur ${nf.format(d.dated)} depuis 90 jours`],
    ];
    const weak = d.weak
      ? `n° ${d.weak.pos}, ${d.weak.name} : ${d.weak.why === 'ratings' ? `${nf.format(d.weak.ratings)} note${d.weak.ratings > 1 ? 's' : ''} seulement` : `pas de mise à jour depuis le ${shortDate(d.weak.updated)}`}`
      : 'aucun : les dix premières ont au moins 500 notes et une mise à jour de moins d’un an';
    host.replaceChildren(
      el('div', { class: 'kws-diff-score' },
        el('span', { class: `kws-pop-n ${DIFF_CLS[d.level] || ''}`, text: nf.format(d.score) }),
        el('span', {}, el('span', { class: `chip ${DIFF_CLS[d.level] || ''}`, text: `Difficulté ${d.level.toLowerCase()}` }), el('br'), el('span', { class: 'sub', text: 'sur 100, 0 = facile' }))),
      el('ul', { class: 'kws-diff-rows' }, rows.map(([k, label, detail]) => {
        const v = d.scores[k];
        return el('li', {},
          el('span', { class: 'kws-diff-l', text: label }),
          el('span', { class: 'sub', text: detail }),
          el('span', { class: 'kws-diff-bar', role: 'img', 'aria-label': `${levelOf(v)}, ${v} sur 100` }, Object.assign(el('i', { class: v < 35 ? 'lo' : v < 65 ? 'mid' : 'hi' }), { style: `width:${Math.max(3, v)}%` })),
          el('span', { class: 'kws-diff-v', text: `${levelOf(v)} · ${nf.format(v)}` }));
      })),
      el('p', { class: 'sub' }, el('strong', { text: 'Point faible du top 10 : ' }), weak));
  }
  // Who entered and who left the first ten over the measured days.
  function kwsHistory(h, ours) {
    const note = $('#kws-hist-note'), stats = $('#kws-hist-stats'), mine = new Set((ours || []).map((o) => String(o.id)));
    if (!h.days) { note.textContent = 'Pas encore de relevé pour ce terme.'; stats.replaceChildren(); tableReset($('#t-kws-hist'), 'kws-hist'); $('#t-kws-hist').replaceChildren(); return; }
    note.textContent = h.days === 1
      ? `Premier relevé aujourd’hui. ${h.tracked ? 'Ce terme est suivi : un relevé par jour.' : 'Ce terme n’est pas suivi : un relevé s’ajoute chaque jour où vous le cherchez.'} Entrées et sorties apparaissent à partir du deuxième relevé.`
      : `Relevés du ${dayFmt(h.first)} au ${dayFmt(h.last)} (${nf.format(h.days)} jours mesurés). ${h.tracked ? 'Terme suivi : un relevé par jour.' : 'Terme non suivi : un relevé par jour de recherche.'}`;
    stats.replaceChildren(...[['Jours mesurés', nf.format(h.days)], ['Entrées', nf.format(h.entries)], ['Sorties', nf.format(h.exits)], ['Changements de n° 1', nf.format(h.leaderChanges)], ['Stabilité du n° 1', h.leaderShare == null ? '—' : `${nf.format(h.leaderShare)} %`]]
      .map(([l, v]) => el('div', {}, el('dt', { text: l }), el('dd', {}, el('span', { text: v })))));
    const isMine = (x) => mine.has(String(x.id));
    table($('#t-kws-hist'), 'kws-hist', oursCols([
      { key: 'name', label: 'App', cell: (x) => (isMine(x) && appById(x.id) ? appLink(String(x.id), 'Votre app') : el('span', {}, el('span', { class: 'name', text: x.name }), isMine(x) ? [el('br'), el('span', { class: 'sub', text: 'Votre app' })] : null)) },
      { key: 'posN', label: 'Dernier relevé', num: true, fmt: (_, x) => (x.pos ? `n° ${x.pos}` : 'sortie'), cls: (x) => (x.pos ? '' : 'rate bad') },
      { key: 'best', label: 'Meilleure', num: true, fmt: (v) => `n° ${v}` },
      { key: 'daysIn', label: 'Jours dans le top 10', num: true, fmt: (v) => `${nf.format(v)} sur ${nf.format(h.days)}` },
      { key: 'move', label: 'Mouvement', fmt: (v) => v || '—', cls: (x) => (x.left ? 'rate bad' : x.entered ? 'rate ok' : '') },
    ], isMine), h.apps.map((x) => ({ ...x, posN: x.pos ?? 99, move: x.left ? 'sortie du top 10' : x.entered ? `entrée le ${dayFmt(x.entered)}` : '' })), { defaultSort: { key: 'posN', dir: 1 }, search: false, pageSize: 10 });
  }
  function kwsIdeas() {
    const app = $('#kws-app').value, country = $('#kws-country').value, host = $('#t-kws-ideas');
    if (!app) return;
    const seq = (KWS.iseq = (KWS.iseq || 0) + 1);
    KWS.ideasFor = `${app}|${country}`;
    skelTable(host, 'kws-ideas');
    kwsApi('ideas', { country, app })
      .then((j) => seq === KWS.iseq && table(host, 'kws-ideas', [
        { key: 'term', label: 'Terme', cell: (x) => termBtn(x.term) },
        { key: 'popularity', label: 'Popularité /100', num: true, cell: (x) => popCell(x.popularity) },
      ], j.rows, { defaultSort: { key: 'popularity', dir: -1 }, empty: ['Apple ne propose rien pour cette app ici', 'Essayez un autre pays, ou cherchez un terme à la main.'] }))
      .catch((e) => seq === KWS.iseq && failTable(host, e, 'kws-ideas'));
  }

  // ---------- alerts and the weekly summary ----------
  let AL = null, WK = null, alLevel = '', wkSel = 0;
  const AL_LABEL = { high: 'Urgente', medium: 'À surveiller', good: 'Bonne nouvelle', info: 'Info' };
  const getJson = async (path) => { try { const res = await fetch(path, { cache: 'no-store' }); return res.ok ? await res.json() : null; } catch { return null; } };
  async function loadAlerts() {
    const [a, w] = OFF.has('opportunities') ? [null, null] : await Promise.all([getJson('data/alerts.json'), getJson('data/weekly.json')]);
    AL = a?.alerts || []; WK = w?.weeks || [];
    drawBell();
    appActivity();
  }
  const seenAt = () => { try { return localStorage.getItem('stats.alertsSeen') || ''; } catch { return ''; } };
  function drawBell() {
    const n = (AL || []).filter((x) => x.level !== 'info' && x.at > seenAt()).length;
    const b = $('#nav-alerts-n');
    b.hidden = !n; b.textContent = n > 99 ? '99+' : String(n);
    b.setAttribute('aria-label', `${n} alerte${n > 1 ? 's' : ''} non lue${n > 1 ? 's' : ''}`);
  }
  // ---------- the Opportunités view: opportunities by app, then what changed and the weekly summary ----------
  const IMPACT = { high: 'Fort', medium: 'Moyen', watch: 'À surveiller' };
  const OP_VIEW = { acquisition: 'Acquisition', store: 'Fiche App Store', keywords: 'Mots-clés', countries: 'Pays', revenue: 'Monétisation', engagement: 'Engagement' };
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
    btn.textContent = ok ? 'Copié' : 'Copie impossible : sélectionnez le texte';
    btn.classList.toggle('done', ok);
    clearTimeout(btn._t); btn._t = setTimeout(() => { btn.textContent = label; btn.classList.remove('done'); }, 2000);
  }
  const opPrompt = (items) => Opportunities.prompt(items, { period: opPeriod, nf: (v) => nf.format(v) });
  const copyBtn = (label, items, cls = 'btn kw-act') => { const b = el('button', { type: 'button', class: cls, text: label }); b.addEventListener('click', () => copyText(b, opPrompt(items))); return b; };
  let opPeriod = '';
  function opRow(x) {
    const link = el('a', { class: 'linkbtn', href: `#${x.view}?app=${encodeURIComponent(x.appId)}`, text: `Voir ${OP_VIEW[x.view]}` });
    link.addEventListener('click', (ev) => { if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button) return; ev.preventDefault(); go(x.view, x.appId); });
    return el('li', { class: 'op' },
      el('span', { class: `prio ${x.level}`, text: IMPACT[x.impact] }),
      el('div', { class: 'op-main' },
        el('h3', { class: 'op-title', text: x.title }),
        el('p', { class: 'op-ev', text: `${x.evidence}.` }),
        el('p', { class: 'op-act' }, el('strong', { text: 'À faire : ' }), x.action),
        el('details', { class: 'op-prompt' },
          el('summary', { text: 'Prompt prêt à coller' }),
          el('pre', { class: 'op-prompt-text', tabindex: '0', text: opPrompt(x) }))),
      el('div', { class: 'op-side' },
        x.gain ? el('p', { class: 'op-gain', title: `Estimation. ${x.gain.how}` }, el('span', { class: 'op-gain-v', text: `≈ +${nf.format(x.gain.value)} ${x.gain.unit}` }), el('span', { class: 'sub', text: `estimation sur la période, ${x.gain.when}` })) : null,
        copyBtn('Copier le prompt', x),
        link));
  }
  // « Opportunités mots-clés »: per app, the terms it can still win, best expected gain first, each with its prompt.
  const KW_WHERE = { name: 'Début du nom', subtitle: 'Sous-titre', keywords: 'Champ mots-clés', launch: 'Nom, à la sortie' };
  const KW_PER_APP = 6;
  function kwOppRow(x) {
    const link = el('a', { class: 'linkbtn', href: `#keywords?app=${encodeURIComponent(x.appId)}`, text: 'Voir Mots-clés' });
    link.addEventListener('click', (ev) => { if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button) return; ev.preventDefault(); go('keywords', x.appId); });
    const fact = (k, v) => el('div', {}, el('dt', { text: k }), el('dd', { text: v }));
    return el('li', { class: 'op' },
      el('span', { class: `prio ${x.level}`, text: `Gain ${x.gainLabel}` }),
      el('div', { class: 'op-main' },
        el('h3', { class: 'op-title', text: `${x.term}` }),
        el('dl', { class: 'kwo-facts' },
          fact('Pays', regionName(x.country)),
          fact('Position', x.rank > 0 ? `n° ${nf.format(x.rank)}` : x.rank === 0 ? `hors top ${nf.format(RK?.depth || 200)}` : '—'),
          fact('Popularité', x.popularity != null ? `${nf.format(x.popularity)} / 100` : 'inconnue'),
          fact('Concurrence', x.startsWith == null ? 'pas mesurée' : `${x.startsWith ? `${nf.format(x.startsWith)} nom${x.startsWith > 1 ? 's' : ''} commen${x.startsWith > 1 ? 'cent' : 'ce'}` : 'aucun nom ne commence'} par le terme${x.top1Ratings != null ? ` ; n° 1 : ${nf.format(x.top1Ratings)} notes` : ''}`),
          fact('Où', KW_WHERE[x.where])),
        el('p', { class: 'op-act' }, el('strong', { text: 'À faire : ' }), x.action),
        el('details', { class: 'op-prompt' },
          el('summary', { text: 'Prompt prêt à coller' }),
          el('pre', { class: 'op-prompt-text', tabindex: '0', text: opPrompt(x) }))),
      el('div', { class: 'op-side' }, copyBtn('Copier le prompt', x), link));
  }
  function kwOppsPanel() {
    const host = $('#op-kw');
    if (!host) return;
    if (!KW && !RK) { host.replaceChildren(el('p', { class: 'hint', text: 'Mots-clés et positions pas encore calculés.' })); return; }
    const stale = KW && !(KW.rules >= 3);
    const per = scopedApps().map((a) => ({ a, ...Opportunities.keywordOpps({ id: a.id, name: a.name, live: !!a.icon, ...kwInputs(a.id) }, { depth: RK?.depth, fmt: { nf: (v) => nf.format(v), region: regionName } }) }))
      .filter((x) => x.items.length || x.dropped.length)
      .sort((u, v) => (v.items[0]?.score ?? -1) - (u.items[0]?.score ?? -1));
    const total = per.reduce((t, x) => t + x.items.length, 0);
    $('#op-kw-hint').textContent = `${total ? `${nf.format(total)} terme${total > 1 ? 's' : ''} à travailler` : 'Aucun terme à travailler pour l’instant'}, du plus grand gain attendu au plus petit. Écartés : termes déjà dans le nom ou le sous-titre du pays, marques d’autres apps, termes hors sujet, pays non servis, termes que 5 apps du top ou plus mettent en tête de nom, termes tenus par les apps d’Apple.${stale ? ' Le fichier de mots-clés date d’avant ces règles : seuls les termes suivis comptent jusqu’au prochain calcul quotidien.' : ''}`;
    host.replaceChildren(...per.map((x) => el('article', { class: 'panel op-app' },
      el('header', { class: 'panel-h' }, el('h2', {}, appLink(x.a.id)), el('span', { class: 'op-app-side' },
        el('span', { class: 'hint', text: `${nf.format(x.items.length)} terme${x.items.length > 1 ? 's' : ''}${x.items.length > KW_PER_APP ? `, les ${KW_PER_APP} premiers ici` : ''}` }),
        x.items.length > 1 ? copyBtn('Copier tout pour cette app', x.items.slice(0, KW_PER_APP)) : null)),
      x.items.length ? el('ol', { class: 'op-rows' }, x.items.slice(0, KW_PER_APP).map(kwOppRow)) : el('p', { class: 'op-note', text: 'Aucun terme ouvert : tous ceux relevés sont écartés.' }),
      x.dropped.length ? el('details', { class: 'kwo-dropped' },
        el('summary', { text: `${nf.format(x.dropped.length)} terme${x.dropped.length > 1 ? 's' : ''} écarté${x.dropped.length > 1 ? 's' : ''}` }),
        el('ul', {}, x.dropped.map((d) => el('li', { text: `${d.term} (${regionName(d.country)}) : ${d.reason}` })))) : null)));
  }
  function opportunitiesView(r) {
    const host = $('#op-list'), count = $('#op-count');
    if ((!KW && !kwTried) || (!RK && !rkTried)) {
      const done = () => { opLoad = null; if (state.view === 'opportunities') render(); };
      opLoad = Promise.all([KW || kwTried ? null : loadKeywords(), RK || rkTried ? null : loadRanks()]).then(done, done);
    }
    if (opLoad) {
      count.textContent = 'Calcul en cours…';
      if (!$('.skel', host)) host.replaceChildren(...[0, 1, 2].map(() => el('article', { class: 'panel op-app', 'aria-hidden': 'true' }, el('div', { class: 'skel', style: 'height:22px;width:220px' }), el('div', { class: 'skel', style: 'height:132px' }))));
    } else {
      const { apps, items } = opportunities(r);
      opPeriod = rangeLabel(r).toLowerCase();
      const full = apps.filter((x) => x.items.length), calm = apps.filter((x) => !x.items.length);
      const strong = items.filter((x) => x.impact === 'high').length;
      const missing = [analyticsLive() ? '' : 'Les rapports Analytics d’Apple ne sont pas encore arrivés : la recherche et la fiche ne sont pas jugées.', KW ? '' : 'Mots-clés pas encore calculés.', RK ? '' : 'Positions pas encore relevées.'].filter(Boolean).join(' ');
      count.textContent = `${items.length ? `${nf.format(items.length)} opportunité${items.length > 1 ? 's' : ''} sur ${nf.format(full.length)} app${full.length > 1 ? 's' : ''}${strong ? `, dont ${nf.format(strong)} à fort impact` : ''}, ${rangeLabel(r).toLowerCase()}.` : `Aucune opportunité relevée, ${rangeLabel(r).toLowerCase()}.`}${missing ? ` ${missing}` : ''}`;
      const sub = (x) => `${appById(x.appId)?.model || ''} · ${nf.format(x.downloads)} téléchargement${x.downloads > 1 ? 's' : ''} sur la période`;
      host.replaceChildren(
        ...full.map((x) => el('article', { class: 'panel op-app' },
          el('header', { class: 'panel-h' }, el('h2', {}, appLink(x.appId, sub(x))), el('span', { class: 'op-app-side' }, el('span', { class: 'hint', text: `${nf.format(x.items.length)} opportunité${x.items.length > 1 ? 's' : ''}` }), x.items.length > 1 ? copyBtn('Copier tout pour cette app', x.items) : null)),
          el('ol', { class: 'op-rows' }, x.items.map(opRow)))),
        calm.length ? el('article', { class: 'panel op-app op-calm' },
          el('header', { class: 'panel-h' }, el('h2', { text: full.length ? 'Sans opportunité sur la période' : 'Rien à signaler sur la période' })),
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
    $('#al-hint').textContent = AL.length ? `${nf.format(AL.length)} changement${AL.length > 1 ? 's' : ''} relevé${AL.length > 1 ? 's' : ''} par le serveur, les plus récents d’abord.` : 'Rien pour l’instant : la première passe a servi de point de départ, seules les nouveautés s’ajoutent ici.';
    table($('#t-alerts'), 'alerts', [
      { key: 'at', label: 'Date', fmt: (v) => timeFmt(v) },
      { key: 'level', label: 'Niveau', cell: (x) => el('span', { class: `prio ${x.level}`, text: AL_LABEL[x.level] || x.level }), text: (x) => AL_LABEL[x.level] || '' },
      { key: 'title', label: 'Changement', cell: (x) => el('span', { class: `al-what${x.at > unread && x.level !== 'info' ? ' al-new' : ''}` }, el('span', { class: 'name wrap-ok', text: x.title }), el('span', { class: 'sub wrap-ok' }, x.app && appById(x.app) ? [appTag(x.app), ' · '] : null, x.text)), text: (x) => `${x.title} ${x.text}` },
    ], rows.map((x) => ({ ...x, appName: x.app ? appName(x.app) : 'Toutes' })), { defaultSort: { key: 'at', dir: -1 }, pageSize: 10, search: false, empty: ['Aucun changement ici', 'Changez de niveau ou d’app, ou revenez après la prochaine mise à jour.'] });
    // Opening the view marks everything as read.
    if (AL[0]) { try { localStorage.setItem('stats.alertsSeen', AL.reduce((m, x) => (x.at > m ? x.at : m), '')); } catch { /* private mode */ } drawBell(); }

    const pick = $('#wk-pick'), body = $('#wk-body');
    pick.hidden = WK.length < 2;
    if (pick.options.length !== WK.length) pick.replaceChildren(...WK.map((w, i) => el('option', { value: i, text: `Semaine du ${dayFmt(w.start)} au ${dayFmt(w.end)}` })));
    if (wkSel >= WK.length) wkSel = 0;
    pick.value = String(wkSel);
    const w = WK[wkSel];
    if (!w) { body.replaceChildren(el('div', { class: 'empty' }, el('strong', { text: 'Pas encore de résumé' }), el('span', { text: 'Le premier arrive dès qu’une semaine complète, du lundi au dimanche, est couverte par les rapports d’Apple.' }))); return; }
    const T_ = [['downloads', 'Téléchargements', fmt.int], ['revenue', 'Revenus', fmt.eur], ['trials', 'Essais', fmt.int], ['conversions', 'Payants', fmt.int], ['impressions', 'Impressions', fmt.int], ['sessions', 'Sessions', fmt.int]];
    body.replaceChildren(
      el('p', { class: 'sub', text: `Du ${longDay(w.start)} au ${longDay(w.end)}, comparé à la semaine d’avant.` }),
      el('dl', { class: 'wk-totals' }, T_.filter(([k]) => w.totals?.[k]).map(([k, l, f]) => el('div', {}, el('dt', { text: l }), el('dd', {}, el('span', { text: f(w.totals[k].cur) }), delta(w.totals[k].cur, w.totals[k].prev))))),
      el('p', { class: 'wk-text', text: w.text || '' }));
  }

  // ---------- one app's own page: everything about it in one place ----------
  const RATE_ROWS = [
    ['tap', 'Impression → vue de la fiche', 'pageViews', 'impressions', true],
    ['page', 'Vue de la fiche → téléchargement', 'downloads', 'pageViews', true],
    ['trial', 'Téléchargement → essai', 'trials', 'downloads', false],
    ['paid', 'Essai → payant', 'conversions', 'trials', false],
  ];
  const AP_MORE = [['acquisition', 'Acquisition'], ['store', 'Fiche et événements'], ['engagement', 'Engagement'], ['retention', 'Rétention'], ['crashes', 'Qualité'], ['revenue', 'Monétisation'], ['countries', 'Pays'], ['keywords', 'Mots-clés'], ['opportunities', 'Opportunités']];
  let apOpen = '';
  // Google Play reviews of the app (kept by the server, since Google returns the last 7 days only).
  function playReviews(a, r) {
    const box = $('#ap-play'), list = (F.play?.reviews || []).filter((x) => String(x.app) === String(a.id));
    box.hidden = !F.play || state.os === 'ios' || !Object.values(F.play.apps || {}).includes(String(a.id));
    if (box.hidden) return;
    const inRange = list.filter((x) => x.date >= r.start && x.date <= r.end);
    $('#ap-play-hint').textContent = list.length ? `${nf.format(inRange.length)} sur la période, ${nf.format(list.length)} gardés en tout.` : 'Aucun avis reçu depuis que le tableau les relève (Google ne garde que 7 jours).';
    $('#ap-play-list').replaceChildren(...inRange.slice(0, 20).map((x) => el('li', {},
      el('p', { class: 'pr-head' }, el('span', { class: 'pr-stars', 'aria-label': `${x.stars} étoiles sur 5`, text: '★'.repeat(x.stars) + '☆'.repeat(Math.max(0, 5 - x.stars)) }), el('span', { class: 'hint', text: [shortDate(x.date), x.version && `version ${x.version}`, x.device, x.lang].filter(Boolean).join(' · ') })),
      el('p', { class: 'pr-text', text: x.text || '(sans texte)' }))));
  }
  function appPage(r) {
    const a = appById(state.app), info = a.info || {};
    playReviews(a, r);
    const us = a.ratings?.us, fr = a.ratings?.fr, any = us || fr;
    const live = analyticsLive();
    if (apOpen !== a.id) { apOpen = a.id; tableReset($('#t-ap-ranks'), 'ap-ranks'); tableReset($('#t-ap-countries'), 'ap-countries'); tableReset($('#t-ap-sources'), 'ap-sources'); tableReset($('#t-ap-ratings'), 'ap-ratings'); }

    // Header: who the app is on the store.
    const back = el('button', { type: 'button', class: 'linkbtn', text: '← Toutes les apps' });
    back.addEventListener('click', () => go('apps', ''));
    const pkg = Object.entries(F.play?.apps || {}).find(([, id]) => String(id) === String(a.id))?.[0];
    const droid = state.os === 'android';
    // The version people get now: the one App Store Connect marks ready for distribution, else the store lookup.
    const liveV = versionsOf(a.id).find((v) => v.state === 'READY_FOR_DISTRIBUTION');
    const iosVersion = liveV ? liveV.version : any?.version ? `${any.version}${any.released ? `, ${shortDate(any.released)}` : ''}` : null;
    const facts = droid ? [
      ['Modèle', a.model], ['Plateforme', 'Android'], ['Paquet', pkg || null],
      ['Sur Google Play', pkg ? 'oui' : 'non'],
    ].filter(([, v]) => v) : [
      ['Modèle', a.model], ['Catégorie', info.genre], ['Prix', info.price === 'Free' ? 'Gratuite' : info.price],
      ['Version', iosVersion],
      ['Première sortie', any?.firstReleased ? shortDate(any.firstReleased) : null],
      ['Compatibilité', info.minOs ? `iOS ${info.minOs}+` : null],
      ['Taille', info.size ? `${nf.format(Math.round(info.size / 1e6))} Mo` : null],
      // What the App Store calls "Langues": the languages of the app itself (its binary), not the store listings.
      ['Langues', info.languages ? nf.format(info.languages) : null],
      ['Fiches', null], ['Âge', info.age],
    ].filter(([l, v]) => v || l === 'Fiches');
    $('#ap-head').replaceChildren(
      back,
      el('div', { class: 'ap-id' },
        appIcon(a.id, 72),
        el('div', { class: 'ap-name' },
          el('h2', { text: a.storeName || a.name }),
          el('p', { class: 'sub', text: droid ? (pkg ? `Google Play · ${pkg}` : 'Pas sur Google Play') : [info.seller, a.bundleId].filter(Boolean).join(' · ') }),
          droid
            ? (pkg ? el('a', { class: 'btn ap-store', href: `https://play.google.com/store/apps/details?id=${encodeURIComponent(pkg)}`, target: '_blank', rel: 'noopener noreferrer', text: 'Voir sur Google Play' }) : el('span', { class: 'chip', text: 'Pas sur Google Play' }))
          : info.url
            ? el('a', { class: 'btn ap-store', href: info.url, target: '_blank', rel: 'noopener noreferrer', text: 'Voir sur l’App Store' })
            : el('span', { class: 'chip', text: 'Pas encore sur l’App Store' }))),
      el('dl', { class: 'ap-facts' }, facts.map(([l, v]) => el('div', l === 'Fiches' ? { id: 'ap-fiches', hidden: '' } : {}, el('dt', { text: l }), el('dd', { text: v || '' })))));

    // Figures of the period.
    const c = agg('daily', r.start, r.end), p = agg('daily', r.pStart, r.pEnd);
    const s = (m) => series(m, r.start, r.end).map((d) => d.v);
    const w = a.ratingWorld?.count ? a.ratingWorld : null;
    kpiStrip($('#kpi-app'), [
      { label: 'Téléchargements', m: 'downloads', cur: c.downloads, prev: p.downloads, format: fmt.int, spark: s('downloads') },
      { label: 'Revenus', m: 'revenue', cur: c.revenue, prev: p.revenue, format: fmt.eur, spark: s('revenue') },
      { label: 'Essais', m: 'trials', cur: c.trials, prev: p.trials, format: fmt.int, spark: s('trials') },
      { label: 'Payants', m: 'conversions', cur: c.conversions, prev: p.conversions, format: fmt.int, spark: s('conversions') },
      { label: 'Abonnés', m: 'subscribers', cur: a.subscribers || 0, format: fmt.int, note: `aujourd’hui, ${nf.format(a.activeTrials || 0)} essai${a.activeTrials > 1 ? 's' : ''} en cours` },
      { label: 'Note', m: 'rating', cur: w?.rating || 0, format: (v) => (w ? `${nf1.format(v)} ★` : '—'), note: w ? `${nf.format(w.count)} note${w.count > 1 ? 's' : ''} dans le monde, ${nf.format(w.countries.length)} pays` : 'pas encore de note' },
    ]);
    const ms = periodMarkers(r.start, r.end);
    if (!chartGap($('#ap-dl-chart'), 'downloads')) lineChart($('#ap-dl-chart'), series('downloads', r.start, r.end), series('downloads', r.pStart, r.pEnd), { label: 'Téléchargements', markers: ms });
    if (!chartGap($('#ap-rev-chart'), 'revenue')) lineChart($('#ap-rev-chart'), series('revenue', r.start, r.end), series('revenue', r.pStart, r.pEnd), { money: true, label: 'Revenus', markers: ms });

    // Conversion, step by step.
    $('#ap-rates').replaceChildren(...RATE_ROWS.map(([k, label, num, den, needsAnalytics]) => {
      const waiting = needsAnalytics && !live;
      const v = waiting ? null : div(num === 'pageViews' && den === 'impressions' ? iosOnly(c, 'pageViews') : c[num], c[den]);
      return el('div', {},
        el('dt', { text: label }),
        el('dd', {},
          el('span', { class: `ap-rate ${rateCls(v, k)}`, text: v == null ? '—' : pct(v) }),
          el('span', { class: 'sub', text: waiting ? 'en attente des rapports Analytics d’Apple' : `${nf.format(c[num] || 0)} sur ${nf.format(c[den] || 0)}, repère ${pct(BENCH[k][1], 0)}` })));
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
      $('#ap-ranks-hint').textContent = rows.length ? `${nf.format(rows.length)} terme${rows.length > 1 ? 's' : ''} suivi${rows.length > 1 ? 's' : ''}, dont ${nf.format(top)} dans les 10 premiers.` : '';
      table(rt, 'ap-ranks', [
        { key: 'term', label: 'Terme', cell: (x) => el('span', { class: 'name', text: x.term }) },
        { key: 'country', label: 'Pays', fmt: (v) => regionName(v) },
        { key: 'source', label: 'Type', fmt: (v) => RK_SRC[v] || v },
        { key: 'pos', label: 'Position', num: true, fmt: (_, x) => rkText(x.cur), cls: (x) => (x.cur > 0 && x.cur <= 10 ? 'rate ok' : x.cur === 0 ? 'rate bad' : '') },
        { key: 'change', label: 'Sur 7 jours', num: true, cell: (x) => (x.change == null ? document.createTextNode('—') : el('span', { class: `delta ${x.change > 0 ? 'up' : x.change < 0 ? 'down' : 'flat'}`, text: x.change === 0 ? 'stable' : `${x.change > 0 ? '+' : '−'}${nf.format(Math.abs(x.change))}` })) },
        { key: 'best', label: 'Meilleure', num: true, fmt: (v) => rkText(v) },
      ], rows, { defaultSort: { key: 'pos', dir: 1 }, limit: 400, pageSize: 8, empty: a.icon ? ['Aucun terme suivi pour l’instant', 'Le premier relevé arrive dans la journée qui suit la mise en ligne.'] : ['App pas encore sur l’App Store', 'Les positions sont relevées dès qu’elle est en ligne.'] });
    }

    // Where the downloads come from.
    const cty = [...agg('byCountry', r.start, r.end, (row, i) => row[i.country]).entries()].map(([cc, v]) => ({ cc, name: regionName(cc), ...v }));
    const maxD = Math.max(0, ...cty.map((x) => x.downloads));
    table($('#t-ap-countries'), 'ap-countries', [
      { key: 'name', label: 'Pays', cell: (x) => el('span', { class: 'name', text: x.name }) },
      { key: 'downloads', label: 'Téléch.', num: true, fmt: fmt.int },
      { key: 'share', label: 'Part', cell: (x) => minibar(x.downloads, maxD) },
      { key: 'trials', label: 'Essais', num: true, fmt: fmt.int },
      { key: 'revenue', label: 'Revenus', num: true, fmt: fmt.eur },
    ], cty, { defaultSort: { key: 'downloads', dir: -1 }, pageSize: 8 });
    // Ratings in every storefront, with the worldwide total first.
    const rw = a.ratingWorld || { count: 0, rating: null, countries: [] };
    const maxR = Math.max(0, ...rw.countries.map((x) => x.count));
    $('#ap-ratings-hint').textContent = rw.count ? `Total monde : ${nf1.format(rw.rating)} ★, ${nf.format(rw.count)} note${rw.count > 1 ? 's' : ''} dans ${nf.format(rw.countries.length)} pays${rw.partial ? ' (certains pays n’ont pas répondu)' : ''}.` : '';
    table($('#t-ap-ratings'), 'ap-ratings', [
      { key: 'name', label: 'Pays', cell: (x) => el('span', { class: 'name', text: x.name }) },
      { key: 'rating', label: 'Note', num: true, fmt: (v) => (v ? `${nf1.format(v)} ★` : '—') },
      { key: 'count', label: 'Notes', num: true, fmt: fmt.int },
      { key: 'share', label: 'Part', cell: (x) => minibar(x.count, maxR) },
    ], rw.countries.map((x) => ({ ...x, name: regionName(x.cc) })), { defaultSort: { key: 'count', dir: -1 }, pageSize: 8, empty: ['Pas encore de note', 'Aucune note sur l’App Store, dans aucun pays.'] });
    const src = [...agg('bySource', r.start, r.end, (row, i) => row[i.source]).entries()].map(([k, v]) => ({ name: k, ...withShown(v), conv: div(v.downloads, v.pageViews) }));
    table($('#t-ap-sources'), 'ap-sources', [
      { key: 'name', label: 'Source', cell: (x) => el('span', { class: 'name', text: x.name }) },
      { key: 'impTot', m: 'impressions', label: 'Impressions', num: true, fmt: fmt.int },
      { key: 'pvTot', m: 'pageViews', label: 'Vues', num: true, fmt: fmt.int },
      { key: 'downloads', label: 'Téléch.', num: true, fmt: fmt.int },
      { key: 'conv', label: 'Fiche → téléch.', num: true, fmt: (v) => pct(v), cls: (x) => rateCls(x.conv, 'page') },
    ], src, { defaultSort: { key: android() ? 'downloads' : 'impTot', dir: -1 }, pageSize: 8, empty: live ? undefined : NOT_YET });

    // The store page itself, in the language picked (loads after the first draw).
    storePanel(a);

    // Alerts and purchases of this app, newest first. Both lists load after the first draw: appActivity() runs again then.
    appActivity(a);

    $('#ap-more').replaceChildren(el('span', { class: 'sub', text: 'Cette app dans les autres vues :' }), ...AP_MORE.map(([v, l]) => {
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
    $('#ap-activity').replaceChildren(...(acts.length ? acts.map((x) => x.node()) : [el('li', { class: 'empty' }, el('span', { text: 'Ni alerte ni achat pour cette app sur les 30 derniers jours.' }))]));
  }
  // ---------- store listing preview, one language at a time ----------
  // /api/store?app=… gives the app's localisations (App Store Connect) and /api/store?app=…&locale=… the listing:
  // live from the App Store in that storefront and language, and the version being prepared from App Store Connect.
  const SP = { lists: {}, pages: {}, locale: {}, src: {} };
  const langName = (() => { try { const dn = new Intl.DisplayNames(['fr'], { type: 'language' }); return (l) => { try { const n = dn.of(l); return n ? n[0].toUpperCase() + n.slice(1) : l; } catch { return l; } }; } catch { return (l) => l; } })();
  const RTL = /^(ar|he|fa|ur)\b/;
  const NEXT_STATE = { PREPARE_FOR_SUBMISSION: 'en préparation', WAITING_FOR_REVIEW: 'en attente de vérification', IN_REVIEW: 'en cours de vérification', PENDING_DEVELOPER_RELEASE: 'acceptée, à publier', PENDING_APPLE_RELEASE: 'acceptée, publication en cours', PROCESSING_FOR_DISTRIBUTION: 'acceptée, publication en cours', REJECTED: 'refusée', METADATA_REJECTED: 'métadonnées refusées', DEVELOPER_REJECTED: 'retirée de la vérification', READY_FOR_REVIEW: 'prête à soumettre', ACCEPTED: 'acceptée', INVALID_BINARY: 'build invalide' };
  const spGet = (key, url) => (SP.pages[key] ??= fetch(url, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).catch((e) => { delete SP.pages[key]; throw e; }));
  function storePanel(a) {
    $('#ap-store').hidden = OFF.has('store-page');
    if (OFF.has('store-page')) return;
    const id = String(a.id), sel = $('#sp-locale'), body = $('#sp-body'), note = $('#sp-note');
    const list = SP.lists[id];
    if (!list) {
      sel.replaceChildren(); sel.disabled = true; $('#sp-src').hidden = true;
      note.textContent = 'Chargement des langues de la fiche…';
      body.replaceChildren(el('div', { class: 'skel', style: 'height:260px' }));
      spGet(id, `api/store?app=${encodeURIComponent(id)}`).then((r) => { SP.lists[id] = r; if (state.view === 'app' && String(state.app) === id) storePanel(a); })
        .catch(() => { if (String(state.app) === id) { note.textContent = ''; body.replaceChildren(el('p', { class: 'empty', text: 'La fiche n’a pas pu être lue. Réessayez dans un instant.' })); } });
      return;
    }
    // Facts strip: how many store listings the app has, next to the languages of the app itself.
    const fiches = $('#ap-fiches');
    if (fiches) {
      const live = list.locales.filter((l) => l.live).length, soon = list.locales.length - live;
      fiches.hidden = !list.locales.length;
      fiches.querySelector('dd').textContent = `${nf.format(live)}${soon ? ` + ${nf.format(soon)} à venir` : ''}`;
      fiches.title = `Fiches App Store : ${list.locales.map((l) => l.locale).join(', ')}`;
    }
    const factLang = [...$$('.ap-facts > div')].find((d) => d.querySelector('dt')?.textContent === 'Langues');
    if (factLang && list.appLanguages?.length) factLang.title = `Langues de l’app : ${list.appLanguages.join(', ')}`;
    if (!list.locales.length) {
      sel.replaceChildren(); sel.disabled = true; note.textContent = '';
      body.replaceChildren(el('p', { class: 'empty', text: list.asc ? 'Aucune fiche pour cette app.' : 'App Store Connect ne répond pas et l’app n’est pas en ligne : pas de fiche à montrer.' }));
      return;
    }
    const pick = SP.locale[id] && list.locales.some((l) => l.locale === SP.locale[id]) ? SP.locale[id]
      : (list.locales.find((l) => l.locale === 'en-US' && l.live) || list.locales.find((l) => l.live) || list.locales[0]).locale;
    SP.locale[id] = pick;
    sel.disabled = false;
    if (sel.dataset.app !== id || sel.options.length !== list.locales.length) {
      sel.dataset.app = id;
      sel.replaceChildren(...list.locales.map((l) => el('option', { value: l.locale, text: `${langName(l.locale.startsWith('zh') ? l.locale : l.locale.split('-')[0])} · ${flag(l.cc)} ${regionName(l.cc.toUpperCase())}${l.live ? '' : ' · pas encore en ligne'}` })));
      sel.onchange = () => { SP.locale[id] = sel.value; storePanel(a); };
    }
    sel.value = pick;
    const L = list.locales.find((l) => l.locale === pick);
    const key = `${id}|${pick}`;
    const page = SP.pages[`${key}|done`];
    if (!page) {
      body.replaceChildren(el('div', { class: 'skel', style: 'height:260px' }));
      spGet(key, `api/store?app=${encodeURIComponent(id)}&locale=${encodeURIComponent(pick)}`)
        .then((r) => { SP.pages[`${key}|done`] = r; if (state.view === 'app' && String(state.app) === id && SP.locale[id] === pick) storePanel(a); })
        .catch(() => { if (SP.locale[id] === pick) body.replaceChildren(el('p', { class: 'empty', text: 'La fiche n’a pas pu être lue. Réessayez dans un instant.' })); });
      return;
    }
    // Which version to show: the one on the store, or the one being prepared.
    const srcs = [page.live ? ['live', 'En ligne'] : null, page.next ? ['next', `Version ${page.next.version}`] : null].filter(Boolean);
    let src = SP.src[id];
    if (!srcs.some(([k]) => k === src)) src = srcs[0]?.[0];
    const g = $('#sp-src');
    g.hidden = srcs.length < 2;
    g.replaceChildren(...srcs.map(([k, label]) => {
      const b = el('button', { type: 'button', role: 'radio', 'aria-checked': String(k === src), text: label });
      b.addEventListener('click', () => { SP.src[id] = k; storePanel(a); });
      return b;
    }));
    const where = `Vitrine ${regionName(L.cc.toUpperCase())}, en ${langName(pick.startsWith('zh') ? pick : pick.split('-')[0]).toLowerCase()}`;
    const nextTxt = page.next ? `version ${page.next.version} ${NEXT_STATE[page.next.state] || page.next.state?.toLowerCase().replaceAll('_', ' ') || ''}`.trim() : '';
    if (!src) { note.textContent = where; body.replaceChildren(el('p', { class: 'empty', text: 'Rien à montrer pour cette langue.' })); return; }
    const x = src === 'live' ? page.live : page.next;
    note.textContent = src === 'live'
      ? `${where}, telle qu’elle est en ligne (version ${x.version}).${x.fallback ? ' Attention : Apple montre ici une autre langue que celle de la fiche, la vitrine ne propose pas cette langue.' : ''}`
      : L.live ? `${where} : ${nextTxt}, d’après App Store Connect. Pas encore en ligne.`
        : `Cette langue existe dans App Store Connect mais n’est pas encore en ligne : ${nextTxt}. Aperçu d’après App Store Connect.`;
    body.replaceChildren(storeListing(a, x, pick, src));
  }
  // The listing itself: an original layout with the store's content, in the order the store shows it.
  function storeListing(a, x, locale, src) {
    const rtl = RTL.test(locale);
    const inApp = a.model === 'Abonnement' || a.model === 'Achat intégré';
    const icon = x.icon ? el('img', { class: 'sp-icon', src: x.icon, alt: '', width: 96, height: 96, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : appIcon(a.id, 96);
    const price = [x.price || (src === 'next' ? null : '—'), inApp ? 'Achats intégrés' : null].filter(Boolean).join(' · ');
    const stars = x.count ? `${nf1.format(x.rating)} ★ · ${nf.format(x.count)} avis` : src === 'live' ? 'Pas encore de note sur cette vitrine' : null;
    const shots = x.shots || [];
    const block = (title, text, max, sub) => (text ? el('section', { class: 'sp-sec' }, el('h3', { class: 'ap-h3' }, title, sub ? el('span', { class: 'sp-sub', text: sub }) : null), longText(text, max)) : null);
    return el('div', { class: 'sp-card' },
      el('div', { class: 'sp-top', lang: locale, dir: rtl ? 'rtl' : 'ltr' },
        icon,
        el('div', { class: 'sp-id' },
          el('p', { class: 'sp-name', text: x.name || a.storeName || a.name }),
          x.subtitle ? el('p', { class: 'sp-subtitle', text: x.subtitle }) : null,
          el('p', { class: 'sp-seller', text: [x.seller, x.genre].filter(Boolean).join(' · ') }))),
      el('dl', { class: 'sp-meta' },
        stars ? el('div', {}, el('dt', { text: 'Note' }), el('dd', { text: stars })) : null,
        price ? el('div', {}, el('dt', { text: 'Prix' }), el('dd', { text: price })) : null,
        x.age ? el('div', {}, el('dt', { text: 'Âge' }), el('dd', { text: x.age })) : null),
      x.promo ? el('p', { class: 'sp-promo', lang: locale, dir: rtl ? 'rtl' : 'ltr', text: x.promo }) : null,
      shots.length
        ? el('div', { class: 'ap-shots sp-shots', tabindex: '0', role: 'group', 'aria-label': 'Captures iPhone de la fiche' }, shots.map((u, j) => el('img', { src: u, alt: `Capture ${j + 1} sur ${shots.length}`, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' })))
        : el('p', { class: 'empty', text: src === 'next' ? 'Pas de captures iPhone propres à cette langue : la fiche reprend celles de la langue principale.' : 'Pas de captures iPhone sur cette fiche.' }),
      el('div', { class: 'sp-texts', lang: locale, dir: rtl ? 'rtl' : 'ltr' },
        block('Description', x.description, 360),
        block('Nouveautés', x.whatsNew, 280, [`version ${x.version}`, x.released ? shortDate(x.released) : null].filter(Boolean).join(', '))));
  }
  // A long text cut after `max` characters, with a button to read the rest.
  function longText(text, max) {
    const p = el('p', { class: 'ap-text', text: text.length > max ? `${text.slice(0, max).trimEnd()}…` : text });
    if (text.length <= max) return p;
    const b = el('button', { type: 'button', class: 'linkbtn', 'aria-expanded': 'false', text: 'Tout lire' });
    b.addEventListener('click', () => { const open = b.getAttribute('aria-expanded') !== 'true'; b.setAttribute('aria-expanded', String(open)); p.textContent = open ? text : `${text.slice(0, max).trimEnd()}…`; b.textContent = open ? 'Réduire' : 'Tout lire'; });
    return el('div', {}, p, b);
  }
  // Open a view for one app (or for all of them), from inside the page.
  function go(view, app) { state.view = view; state.app = app; resetPages(); render(); window.scrollTo({ top: 0 }); }
  // The app's name as a link to its page.
  function appLink(id, sub) {
    const a = el('a', { class: 'app-link', href: `#app?app=${encodeURIComponent(id)}`, title: `Ouvrir la page de ${appName(id)}` }, appCell(id, sub));
    a.addEventListener('click', (ev) => { if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button) return; ev.preventDefault(); go('app', id); });
    return a;
  }

  // ---------- the Explorateur view (web/explore.js): any keyword, no app, several countries ----------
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
  const TITLES = { overview: 'Vue d’ensemble', live: 'En direct', opportunities: 'Opportunités', acquisition: 'Acquisition', store: 'Fiche et événements', engagement: 'Engagement', retention: 'Rétention', crashes: 'Qualité', calendar: 'Calendrier store', revenue: 'Monétisation', countries: 'Pays', keywords: 'Mots-clés', explore: 'Explorateur', apps: 'Apps', app: 'App' };
  // Views where the period picker does not apply get their own line under the title.
  const NO_PERIOD = { live: 'Achats et abonnements, à la seconde', keywords: 'Positions suivies, termes à viser et recherche en direct chez Apple', explore: 'N’importe quel mot-clé, sans app, comparé entre plusieurs pays' };
  const RENDER = { overview, live: liveView, acquisition, store, engagement, retention, crashes, calendar, revenue, countries, keywords: () => { kwsSync(); keywords(); }, explore: exploreView, opportunities: opportunitiesView, alerts: () => { state.view = 'opportunities'; histReplace = true; render(); }, apps: (r) => appsTable($('#t-apps'), r, false), app: appPage };
  // Views that only hold App Store data (store listing, keywords, calendar, opportunities): the platform switch is hidden there.
  const NO_OS = { store: 1, keywords: 1, explore: 1, calendar: 1, opportunities: 1, alerts: 1 };
  // Tous / iOS / Android: shown once Google Play figures exist.
  function drawOsBar() {
    const bar = $('#os-bar');
    bar.hidden = !F.play || state.view in NO_OS;
    $$('button', bar).forEach((b) => b.setAttribute('aria-checked', String(b.dataset.os === state.os)));
    // App Store-only panels disappear under the Android filter, everywhere.
    $$('.ios-only').forEach((x) => { x.hidden = android(); });
    const note = $('#os-note');
    const app = state.view === 'app' ? appById(state.app) : null;
    const text = state.os !== 'android' ? ''
      : state.view in NO_OS ? 'Cette vue ne porte que sur l’App Store : le filtre Android ne s’y applique pas.'
      : app && !onPlay(app.id) ? 'Cette app n’est pas sur Google Play : rien à montrer pour Android.'
      : !playOpen() ? 'Filtre Android : Google n’a pas encore ouvert les rapports groupés de la Play Console, donc les téléchargements, revenus et pays Android sont vides pour l’instant. Les mesures propres à l’App Store sont masquées.'
      : '';
    note.hidden = !text; note.textContent = text;
  }
  function render() {
    if (!F) return;
    // The app page needs an app: without one (or with one that is gone) it falls back to the list.
    if (state.view === 'app' && !appById(state.app)) { state.view = 'apps'; state.app = ''; histReplace = true; }
    const title = state.view === 'app' ? appName(state.app) : TITLES[state.view];
    const navView = state.view === 'app' ? 'apps' : state.view;
    writeHash();
    $$('.tabs a').forEach((a) => (a.dataset.view === navView ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
    $$('.view').forEach((v) => (v.hidden = v.dataset.view !== state.view));
    const r = range();
    drawAppPicker(); drawRangePicker(r); drawOsBar();
    $('#pick-range').classList.toggle('muted', state.view in NO_PERIOD);
    $('#view-title').textContent = title;
    $('#st-range').textContent = NO_PERIOD[state.view] || (r.days === 1 ? `${longDay(r.start)}, comparé à la veille` : `Du ${longDay(r.start)} au ${longDay(r.end)}, ${nf.format(r.days)} jours, comparés aux ${nf.format(r.days)} jours d’avant`);
    document.title = `${unseen ? `(${unseen}) ` : ''}${title} · Stats`;
    $(`#view-${state.view} > .view-error`)?.remove();
    // App Store-only views ignore the platform filter: they draw their App Store figures under a note.
    const keepOs = state.os;
    if (state.view in NO_OS) state.os = '';
    try { RENDER[state.view](r); } catch (e) { console.error(e); $(`#view-${state.view}`).prepend(el('p', { class: 'empty error view-error', text: 'Une partie de cette vue n’a pas pu se dessiner. Rechargez la page ; si ça persiste, les données de la dernière mise à jour sont peut-être incomplètes.' })); }
    finally { state.os = keepOs; }
    // The live strip follows the chosen app, and may have had its answer before the figures were there to draw it.
    if (state.view === 'overview') drawLive(true);
  }

  // ---------- boot ----------
  // ---------- freshness: what each source covers, when the server last asked Apple, when the next report is due ----------
  const SRV = { checkedAt: null, refreshMinutes: null, probeMinutes: null }; // sent by the server on the live stream
  const hourFmt = (d) => `${d.getHours()} h${d.getMinutes() ? ` ${String(d.getMinutes()).padStart(2, '0')}` : ''}`;
  const localDay = (d) => new Date(d).toLocaleDateString('sv-SE');
  const ago = (ms) => { const m = Math.max(0, Math.round(ms / 60_000)); return m < 1 ? 'à l’instant' : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}` : `il y a ${Math.floor(m / 1440)} j`; };
  // Apple writes the Sales report of a Pacific-time day the next morning, usually by 05:00 Pacific (about 14 h in Paris).
  function salesDue(day) {
    const t = Date.parse(`${addDays(day, 1)}T13:00:00Z`); // 05:00 at Pacific standard time
    const h = Number(new Date(t).toLocaleString('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', hour12: false })) % 24;
    return new Date(t - (h - 5) * 3600_000); // one hour earlier in summer time
  }
  // The footer lines. Only text: called every minute for the "il y a" part, it never redraws a view.
  function drawStatus() {
    if (!F) return;
    const now = Date.now();
    const line = (host, main, ...more) => host.replaceChildren(main, ...more.filter(Boolean).map((m) => el('span', { class: `st-more${m.warn ? ' warn' : ''}`, text: m.text || m })));
    const next = addDays(F.latestSalesDate, 1), due = salesDue(next);
    const nextName = next.endsWith('-01') ? longDay(next).replace(/^1 /, '1er ') : String(Number(next.slice(8)));
    const at = hourFmt(due), late = now - due.getTime();
    const when = localDay(due) === localDay(now) ? `vers ${at}` : localDay(due) === localDay(now + 864e5) ? `demain vers ${at}` : `le ${dayFmt(localDay(due))} vers ${at}`;
    const expect = late < 0 ? `Rapport du ${nextName} attendu ${when}`
      : late < 864e5 ? `Rapport du ${nextName} pas encore publié par Apple (d’habitude ${when})`
      : { text: `Rapport du ${nextName} en retard chez Apple`, warn: true };
    const checked = Math.max(Date.parse(SRV.checkedAt || '') || 0, Date.parse(F.generatedAt) || 0);
    const stale = now - checked > Math.max(2 * (SRV.refreshMinutes || 60), 120) * 60_000;
    line($('#st-sales'), `Ventes Apple jusqu’au ${longDay(F.latestSalesDate)}`, expect, { text: `${stale ? 'Dernière vérification' : 'Vérifié'} ${ago(now - checked)}`, warn: stale });
    const an = $('#st-analytics');
    line(an, F.latestAnalyticsDate ? `Analytics jusqu’au ${longDay(F.latestAnalyticsDate)}` : 'Analytics Apple : en attente du premier rapport', F.latestAnalyticsDate ? 'Apple le publie avec 1 à 2 jours de retard' : null);
    an.classList.toggle('warn', !F.latestAnalyticsDate);
    const pl = $('#st-play');
    pl.hidden = !F.play;
    if (F.play) {
      const s = F.play.status || {}, denied = String(s.stats || '').startsWith('error');
      line(pl, F.play.statsUntil ? `Google Play jusqu’au ${longDay(F.play.statsUntil)}` : 'Google Play : en attente des rapports', denied ? { text: 'Accès aux rapports Play à donner dans Play Console', warn: true } : 'Google les publie avec 1 à 2 jours de retard');
      pl.classList.toggle('warn', denied);
    }
    const sv = $('#st-server');
    sv.hidden = !SRV.refreshMinutes;
    if (SRV.refreshMinutes) {
      const full = SRV.refreshMinutes === 60 ? 'chaque heure' : `toutes les ${nf.format(SRV.refreshMinutes)} min`;
      sv.textContent = SRV.probeMinutes > 0 && SRV.probeMinutes < SRV.refreshMinutes ? `Le serveur demande à Apple toutes les ${nf.format(SRV.probeMinutes)} min si un rapport est sorti, et relève tout ${full}.` : `Le serveur relève les données d’Apple ${full}.`;
    }
  }
  let stamp = null, warmed = false;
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
      for (const k of Object.keys(T)) if (k.startsWith('p:')) delete T[k];
      // Google Play twins of the App Store tables (only for apps that are also on Android).
      if (F.play) for (const k of ['daily', 'byCountry', 'bySource', 'byDevice', 'byVersion', 'byProduct', 'ratings', 'vitals']) if (F.play[k]?.rows?.length) T[`p:${k}`] = unpack(F.play[k]);
      if (!F.play) state.os = '';
      if (state.app && !appById(state.app)) state.app = '';
      drawStatus();
      $('#main').classList.remove('booting', 'failed');
      $('#load-error')?.remove();
      $('#no-data')?.remove();
      render();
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
      if (F) return; // a failed background reload keeps what is on screen
      // The views stay untouched (only hidden), so the next successful load can draw into them.
      $('#main').classList.remove('booting');
      $('#main').classList.add('failed');
      $('#st-range').textContent = '';
      $('#load-error')?.remove();
      $('#main').prepend(el('div', { class: 'panel', id: 'load-error' }, el('div', { class: 'empty' }, el('strong', { class: 'error', text: 'Les données n’ont pas pu être chargées' }), el('span', { text: `${e.message} Nouvel essai automatique dans une minute.` }))));
      setTimeout(load, 60_000);
    }
  }
  // No connection has synced yet: say so, and point to the page that adds one (the server answers null, not an error).
  function showNoData() {
    $('#main').classList.remove('booting', 'failed');
    $('#st-range').textContent = '';
    if ($('#no-data')) return;
    $$('.view').forEach((v) => (v.hidden = true));
    $('#main').prepend(el('div', { class: 'panel', id: 'no-data' }, el('div', { class: 'empty' },
      el('strong', { text: 'Pas encore de chiffres' }),
      el('span', { text: 'Ajoutez une clé App Store Connect : le premier relevé prend une quinzaine de minutes, puis cette page se remplit.' }),
      el('a', { class: 'btn', href: '/connections', text: 'Ajouter une connexion' }))));
    // The page asks again every five minutes (boot's safety-net interval): it fills in once the first sync is done.
  }
  function boot() {
    $$('.tabs a').forEach((a) => { if (OFF.has(a.dataset.view)) a.hidden = true; });
    readHash();
    // The live strip keeps its place from the first paint, at the height it had last time; a browser that saw the feed
    // switched off does not reserve anything.
    if (mem('stats.live') === '0') { $('#live').hidden = true; $('#boot-live').hidden = true; }
    else if (Number(mem('stats.liveH')) > 0) { $('#live').style.minHeight = `${Number(mem('stats.liveH'))}px`; $('#boot-live').style.height = `${Number(mem('stats.liveH'))}px`; }
    if (state.view !== 'overview') $('#boot-live').hidden = true;
    $$('.tabs a').forEach((a) => a.addEventListener('click', (ev) => { ev.preventDefault(); state.view = a.dataset.view; setNav(false); render(); window.scrollTo({ top: 0 }); }));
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
    $('#f-range-btn').addEventListener('click', () => F && togglePop('#f-range-btn', '#range-pop', () => drawRangePicker(range())));
    $('#r-day').addEventListener('change', (ev) => ev.target.value && applyDates(ev.target.value, ev.target.value));
    $('#r-apply').addEventListener('click', () => applyDates($('#r-from').value, $('#r-to').value));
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
      if (!ok && 'Notification' in window && Notification.permission === 'denied') toast('Notifications bloquées', 'Autorisez-les pour ce site dans les réglages du navigateur.');
    });
    // Arrow keys move inside a radio groove.
    $$('.groove').forEach((g) => g.addEventListener('keydown', (ev) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
      const bs = $$('button', g), i = bs.indexOf(document.activeElement);
      const n = bs[(i + (ev.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length];
      n.focus(); n.click();
    }));
    // Back, Forward or an address typed by hand: draw what the address says, without adding a history entry.
    addEventListener('hashchange', () => { const was = state.view; histReplace = true; readHash(); closePops(); render(); if (state.view !== was) window.scrollTo({ top: 0 }); });
    // Charts are sized from their box: redraw when the content column changes width (window resize, sidebar).
    let w = $('#main').clientWidth, timer = 0;
    new ResizeObserver(() => {
      const now = $('#main').clientWidth;
      if (Math.abs(now - w) < 24) return;
      w = now; clearTimeout(timer); timer = setTimeout(render, 120);
    }).observe($('#main'));
    // Everything starts together: the live strip, the alerts and the stream do not wait for the big facts file.
    load(); loadLive(); loadAlerts(); startStream();
    setInterval(drawStatus, 60_000);
    addEventListener('visibilitychange', () => { if (!document.hidden) drawStatus(); });
    // Safety net when the live stream is down: ask again every few minutes.
    setInterval(() => { if (!streamOk) { load(); loadLive(); } }, 5 * 60_000);
    setInterval(() => { if (streamOk) return; if (KW) loadKeywords(); loadAlerts(); }, 15 * 60_000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
