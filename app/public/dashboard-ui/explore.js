// The Explorer view (#explore?q=…&c=US,GB): any keyword, no app chosen, compared across several storefronts.
// For each country the server (exploreKeyword) answers popularity, App Store suggestions, the first apps and a verdict.
// Loaded before app.js; app.js hands over its helpers and the URL state through globalThis.ExploreView(ctx).
(() => {
  'use strict';
  // Same list as explore.mjs (the server refuses any other code). China stays out.
  const COUNTRIES = ['US', 'JP', 'GB', 'DE', 'FR', 'CA', 'AU', 'KR', 'IT', 'ES', 'BR', 'MX', 'IN', 'NL', 'CH', 'SE', 'BE', 'AT', 'IE', 'NZ', 'SG', 'TW', 'HK', 'SA', 'AE', 'TR', 'ID', 'PL', 'NO', 'DK', 'FI', 'PT'];
  const DEFAULT = ['US', 'JP', 'GB', 'DE', 'FR', 'CA'];
  const PRESETS = [
    ['Big markets', DEFAULT],
    ['English-speaking', ['US', 'GB', 'CA', 'AU', 'IE', 'NZ']],
    ['Europe', ['GB', 'DE', 'FR', 'IT', 'ES', 'NL', 'SE', 'CH']],
    ['Asia', ['JP', 'KR', 'IN', 'TW', 'HK', 'SG', 'ID']],
    ['Americas', ['US', 'CA', 'BR', 'MX']],
  ];
  const MAX = 10;
  const VERDICT_CLS = { gagnable: 'rate ok', difficile: 'rate warn', eviter: 'rate bad' };
  // Apple Ads keyword suggestions answer the same popularity whatever the country asked (checked 18 Nov 2026), and on another
  // scale than Search Term Popularity: shown as an approximation only, for terms outside the country's most frequent searches.
  const POP_SRC = { popularity: 'Search Term Popularity, last full week, for this country', suggestions: 'Approximation: term outside the most frequent searches in this country. Value from Apple Ads suggestions, the same for every country and on another scale.' };

  // Countries from the address: known codes only, in order, without duplicates, at most MAX.
  const parseCountries = (s) => {
    const list = [...new Set(String(s || '').toUpperCase().split(/[\s,]+/).filter((c) => COUNTRIES.includes(c)))].slice(0, MAX);
    return list.length ? list : DEFAULT.slice();
  };
  const cleanTerm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 60);

  globalThis.ExploreView = (ctx) => {
    const { $, el, nf, flag, regionName, appTag, appById, table } = ctx;
    const S = { ready: false, key: '', seq: 0, cache: new Map(), rows: new Map(), detail: null, picked: DEFAULT.slice() };

    // At most 3 countries asked at once: the server takes 4 searches per account at a time (and the iTunes queue is
    // shared), so a 6- or 10-country search sent all at once had its last countries refused.
    let running = 0;
    const waiting = [];
    async function slot(fn) {
      if (running >= 3) await new Promise((r) => waiting.push(r));
      running++;
      try { return await fn(); } finally { running--; waiting.shift()?.(); }
    }
    async function fetchOne(term, country) {
      try { return await slot(() => window.__ub.explore({ q: term, country })); }
      catch (e) { throw new Error(e?.statusCode === 429 ? 'Too many searches at once. Try again in a moment.' : e?.statusCode === 503 ? 'Many searches are waiting for Apple right now. Try again in a moment.' : 'Apple did not respond for this country. Try again.'); }
    }
    // One request per term and country for the life of the page; a failed one is forgotten so the next try asks again.
    function ask(term, country) {
      const k = `${country}|${term}`;
      let p = S.cache.get(k);
      if (!p) { p = fetchOne(term, country); S.cache.set(k, p); p.catch(() => S.cache.delete(k)); }
      return p;
    }

    const ccTag = (c) => el('span', { class: 'kw-cc' }, el('span', { class: 'cc-flag', 'aria-hidden': 'true', text: flag(c) }), el('span', { text: regionName(c) }));
    const verdictChip = (v) => el('span', { class: `chip ${VERDICT_CLS[v.key] || ''}`, text: v.label, title: v.why });
    const wait = () => el('span', { class: 'skel ex-wait', 'aria-hidden': 'true' });
    const termBtn = (t, cls = 'chip-btn') => { const b = el('button', { type: 'button', class: cls, text: t }); b.addEventListener('click', () => go(t, S.picked)); return b; };

    // Positions of our apps for this term and country: live from this search, then the daily tracking when it exists.
    function oursCell(r) {
      const c = r.data?.competition;
      const live = (c?.ours || []).filter((o) => appById(o.id)).sort((a, b) => a.pos - b.pos);
      const tracked = (ctx.ranks()?.rows || []).filter((x) => x.term === r.term && x.country === r.country);
      if (!live.length && !tracked.length) return el('span', { class: 'sub', text: c ? 'None' : '—' });
      const box = el('span', { class: 'ex-ours' });
      for (const o of live.slice(0, 3)) box.append(el('span', { class: 'ex-our' }, appTag(String(o.id)), el('span', { class: 'kws-pos', text: `#${o.pos}` })));
      for (const t of tracked.filter((x) => !live.some((o) => String(o.id) === String(x.appId))).slice(0, 2)) {
        const last = t.ranks?.[t.ranks.length - 1];
        box.append(el('span', { class: 'ex-our' }, appTag(String(t.appId)), el('span', { class: 'sub', text: last && last[1] > 0 ? `tracked: #${last[1]}` : 'tracked: not ranked' })));
      }
      return box;
    }

    function drawCompare() {
      const term = S.term;
      const rows = S.countries.map((c) => S.rows.get(`${c}|${term}`) || { country: c, term, state: 'wait' }).map((r) => {
        const d = r.data, comp = d?.competition;
        return {
          ...r,
          countryName: regionName(r.country),
          popularity: d?.popularity?.value ?? null,
          verdictKey: comp ? { gagnable: 0, difficile: 1, eviter: 2 }[comp.verdict.key] : null,
          startsWith: comp ? comp.startsWith : null,
          firstRatings: comp?.first ? comp.firstRatings : null,
          difficulty: comp?.difficulty?.score ?? null,
          oursBest: comp?.ours?.length ? Math.min(...comp.ours.map((o) => o.pos)) : null,
        };
      });
      // A failed country says why once (in its first figure column) and shows a dash elsewhere.
      const pending = (r, f, first) => (r.state === 'wait' ? wait() : r.state === 'error' ? (first ? el('span', { class: 'sub error ex-err', text: r.error }) : el('span', { class: 'sub', text: '—' })) : f());
      table($('#t-ex-compare'), 'ex-compare', [
        { key: 'countryName', label: 'Country', cell: (r) => { const b = el('button', { type: 'button', class: 'term ex-pick', 'aria-pressed': String(S.detail === r.country) }, ccTag(r.country)); b.addEventListener('click', () => { S.detail = r.country; drawCompare(); drawDetail(); }); return b; } },
        { key: 'popularity', label: 'Popularity /100', num: true, cell: (r) => pending(r, () => {
          const p = r.data.popularity;
          if (p.unavailable) return el('span', { class: 'sub', text: 'No Apple Ads key' });
          if (p.value == null) return el('span', { class: 'sub', title: 'Apple gives no popularity for this term in this country: too rare, or unknown.', text: '—' });
          const approx = p.source === 'suggestions';
          return el('span', { class: `pop-cell${approx ? ' ex-approx' : ''}`, title: POP_SRC[p.source] || '' }, el('span', { text: `${approx ? '≈ ' : ''}${nf.format(p.value)}` }), ctx.minibar(p.value, 100));
        }, true) },
        { key: 'verdictKey', label: 'Verdict', cell: (r) => pending(r, () => (r.data.competition ? verdictChip(r.data.competition.verdict) : el('span', { class: 'sub error', text: 'Ranking unavailable' }))) },
        { key: 'startsWith', label: 'Names starting with it in the top 25', num: true, cell: (r) => pending(r, () => (r.startsWith == null ? el('span', { text: '—' }) : el('span', { class: r.startsWith >= 5 ? 'rate bad' : r.startsWith > 2 ? 'rate warn' : 'rate ok', text: `${nf.format(r.startsWith)} of 25` }))) },
        { key: 'firstRatings', label: '#1 and its ratings', num: true, cls: () => 'ex-first-td', cell: (r) => pending(r, () => {
          const f = r.data.competition?.first;
          return f ? el('span', { class: 'ex-first' }, el('span', { class: 'ex-first-n', text: f.name }), el('span', { class: 'sub', text: `${nf.format(f.ratings)} ratings` })) : el('span', { class: 'sub', text: 'No app' });
        }) },
        { key: 'difficulty', label: 'Difficulty /100', num: true, cell: (r) => pending(r, () => el('span', { text: r.difficulty == null ? '—' : nf.format(r.difficulty) })) },
        { key: 'oursBest', label: 'Your apps', cell: (r) => pending(r, () => oursCell(r)) },
      ], rows, { defaultSort: { key: '__order', dir: 1 }, search: false, pager: false, empty: ['No country selected', 'Select at least one country.'] });
    }

    // The country picked in the table: its first ten apps and the terms Apple relates to the search.
    function drawDetail() {
      const r = S.rows.get(`${S.detail}|${S.term}`);
      const head = $('#ex-detail-h');
      head.replaceChildren('Details for ', ccTag(S.detail));
      const hintsBox = $('#ex-hints'), relBox = $('#ex-related');
      if (!r || r.state === 'wait') { hintsBox.replaceChildren(wait()); relBox.replaceChildren(wait()); ctx.skelTable($('#t-ex-top'), 'ex-top'); $('#ex-detail-note').textContent = ''; return; }
      if (r.state === 'error') { for (const h of [hintsBox, relBox]) h.replaceChildren(el('p', { class: 'sub error', text: r.error })); ctx.failTable($('#t-ex-top'), new Error(r.error), 'ex-top'); $('#ex-detail-note').textContent = ''; return; }
      const d = r.data;
      hintsBox.replaceChildren(d.hints.error ? el('p', { class: 'sub error', text: 'Suggestions unavailable.' })
        : !d.hints.supported ? el('p', { class: 'sub', text: 'The App Store does not give suggestions for this country.' })
          : d.hints.rows.length ? el('div', { class: 'chips' }, d.hints.rows.map((t) => termBtn(t)))
            : el('p', { class: 'sub', text: 'No suggestions: the App Store does not autocomplete this term.' }));
      relBox.replaceChildren(d.popularity.unavailable ? el('p', { class: 'sub', text: 'Add an Apple Ads key on the Connections page to see related searches.' })
        : d.related.length ? el('div', { class: 'chips' }, d.related.map((x) => { const b = termBtn(x.term); if (x.popularity != null) b.append(el('span', { class: 'ex-pop', text: ` ${x.popularity}` })); return b; }))
          : el('p', { class: 'sub', text: 'No frequent search contains this term.' }));
      const comp = d.competition;
      const mine = (x) => !!x.ours && !!appById(x.id);
      table($('#t-ex-top'), 'ex-top', [
        { key: 'pos', label: 'Rank', num: true, fmt: (v) => `#${v}`, cls: (x) => (mine(x) ? 'is-ours' : '') },
        { key: 'name', label: 'App', cls: (x) => (mine(x) ? 'is-ours' : ''), cell: (x) => (mine(x) ? appTag(String(x.id)) : el('span', { class: 'app-cell' }, x.icon ? el('img', { class: 'app-ic', src: x.icon, alt: '', width: 22, height: 22, loading: 'lazy', referrerpolicy: 'no-referrer' }) : null, el('span', {}, el('span', { class: 'name', text: x.name }), el('br'), el('span', { class: 'sub', text: x.seller || '' })))) },
        { key: 'ratings', label: 'Ratings', num: true, fmt: (v) => nf.format(v), cls: (x) => (mine(x) ? 'is-ours' : '') },
        { key: 'starts', label: 'Name starts with the term', fmt: (v) => (v ? 'Yes' : '—'), cls: (x) => [mine(x) ? 'is-ours' : '', x.starts ? 'rate warn' : ''].join(' ') },
      ], comp ? comp.top : [], { defaultSort: { key: 'pos', dir: 1 }, search: false, pager: false, empty: comp ? ['No ranked apps', 'The App Store returns no results for this term in this country.'] : ['Ranking unavailable', 'The iTunes Search API did not respond. Try again.'] });
      $('#ex-detail-note').textContent = comp ? comp.verdict.why : '';
    }

    function run(term, countries) {
      const seq = ++S.seq;
      S.term = term; S.countries = countries;
      if (!countries.includes(S.detail)) S.detail = countries[0];
      $('#ex-out').hidden = false;
      $('#ex-term').textContent = `"${term}"`;
      $('#ex-sub').textContent = `${countries.length} ${countries.length !== 1 ? 'countries' : 'country'} · countries load one by one: the iTunes API is queried a few seconds apart.`;
      // The table keeps the order the countries were picked in until a column is sorted.
      countries.forEach((c, i) => { const k = `${c}|${term}`; if (!S.rows.has(k) || S.rows.get(k).state === 'error') S.rows.set(k, { country: c, term, state: 'wait' }); S.rows.get(k).__order = i; });
      drawCompare(); drawDetail();
      for (const c of countries) {
        ask(term, c).then((data) => { S.rows.set(`${c}|${term}`, { country: c, term, state: 'ok', data, __order: countries.indexOf(c) }); },
          (e) => { S.rows.set(`${c}|${term}`, { country: c, term, state: 'error', error: e.message, __order: countries.indexOf(c) }); })
          .finally(() => { if (seq !== S.seq) return; drawCompare(); if (c === S.detail) drawDetail(); });
      }
    }

    // A new search: through the address, so it can be shared and Back works.
    function go(term, countries) {
      const t = cleanTerm(term);
      if (t.length < 2) { $('#ex-q').focus(); return; }
      ctx.setQuery(t, countries.join(','));
    }

    function drawPicker() {
      const host = $('#ex-cc');
      host.replaceChildren(...COUNTRIES.map((c) => {
        const on = S.picked.includes(c);
        const b = el('button', { type: 'button', class: 'chip-btn ex-cc', 'aria-pressed': String(on), title: regionName(c), disabled: !on && S.picked.length >= MAX ? '' : null }, el('span', { class: 'cc-flag', 'aria-hidden': 'true', text: flag(c) }), ` ${c}`);
        b.addEventListener('click', () => { S.picked = on ? S.picked.filter((x) => x !== c) : [...S.picked, c]; drawPicker(); });
        return b;
      }));
      $('#ex-cc-n').textContent = `${S.picked.length} of ${MAX} countries at most`;
    }

    function setup() {
      if (S.ready) return;
      S.ready = true;
      $('#ex-presets').replaceChildren(...PRESETS.map(([label, list]) => { const b = el('button', { type: 'button', class: 'linkbtn', text: label }); b.addEventListener('click', () => { S.picked = list.slice(0, MAX); drawPicker(); }); return b; }));
      $('#ex-form').addEventListener('submit', (ev) => {
        ev.preventDefault();
        if (!S.picked.length) { $('#ex-cc-n').textContent = 'Select at least one country.'; return; }
        // The same search again retries the countries that failed (answers already received come from the cache).
        if (cleanTerm($('#ex-q').value) === S.term && S.picked.join(',') === (S.countries || []).join(',')) S.key = '';
        go($('#ex-q').value, S.picked);
      });
    }

    // Called on every draw of the page (refresh, resize, live events): searches only when the term or the countries change.
    function render({ q, c }) {
      setup();
      const term = cleanTerm(q), countries = parseCountries(c);
      const key = `${term}|${countries.join(',')}`;
      if (key === S.key) return;
      S.key = key;
      S.picked = countries.slice();
      drawPicker();
      if (document.activeElement !== $('#ex-q')) $('#ex-q').value = term;
      if (term.length >= 2) run(term, countries); else $('#ex-out').hidden = true;
    }
    // Rank data arrived after the table was drawn: redraw the "Your apps" column.
    function ranksLoaded() { if (S.term) drawCompare(); }
    return { render, ranksLoaded };
  };
})();
