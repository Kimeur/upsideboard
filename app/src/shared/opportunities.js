// Opportunities: for each app, what would bring the most downloads or revenue, with the figure that shows it and the next step.
// Pure logic, no DOM, one file for the browser and the server: the dashboard imports it before app.js (DashboardMount.tsx;
// it sets `globalThis.Opportunities`), and the MCP server (src/mcp/tools.ts) and the Node tests import it as is, so an
// assistant gets the same items, figures and wording as the Opportunities view.
// Every rule asks for a minimum volume, so a rate computed on a handful of events is never shown as a problem.
(() => {
  const BENCH = { tap: [0.04, 0.08], page: [0.25, 0.35], trial: [0.08, 0.15], paid: [0.35, 0.5] };
  // Minimum volumes. A rate is only judged when its denominator reaches the figure given here.
  const MIN = {
    impressions: 500, // impression → page view
    pageViews: 50, // page view → download
    downloads: 30, // download → trial, ratings, momentum
    trials: 30, // trial → paid
    trialsForCancels: 10, // cancellations against trials started
    installs: 30, // deletions against installs
    sessions: 100, crashes: 3, // crashes per session
    countryDownloads: 30, // a market with downloads and no trial or revenue
    countryPageViews: 30, // a market that converts well
    freeDownloads: 50, // a free app with an audience
    prevDownloads: 10, // momentum: the period before must hold something
    ratings: 20, // fewer ratings than this is "few"
    ratingsToJudge: 5, // an average is judged from this many ratings
    topTerms: 3, topShare: 3.5, topDays: 7, // first places nobody searches: at least 3 countries, under 3.5 impressions a day each, held 7 days
    heavyCountry: 0.3, // one country holds this share of the impressions: the tap rate is also read without it
    popularity: 50, // Apple search popularity (1 to 100) from which a target term counts as "medium"
    top1Ratings: 5000, // a term to take: the #1 app on it has fewer ratings than this (the Explorer's "winnable")
  };
  const WEIGHT = { high: 3, medium: 2, watch: 1 };
  const UNIT_WEIGHT = { downloads: 1, trials: 4, 'paid subscriptions': 12 };
  const LEVEL = { high: 'high', medium: 'medium', watch: 'info' };
  const DEF_FMT = {
    nf: (v) => new Intl.NumberFormat('en-US').format(v),
    dec: (v) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(v),
    pct: (v, d = 1) => new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: d }).format(v),
    region: (cc) => cc,
  };
  const div = (a, b) => (b > 0 ? a / b : null);
  const pl = (n, one, many) => (n === 1 ? one : many);

  // ----- keyword opportunities: which search terms each app can still win, and where to put them -----
  // Every candidate goes through the same checks (kwCheck), learned from advice the app teams had to throw away:
  // a term already in that country's name or subtitle, another app's brand, a term off the app's topic, a country the
  // app does not serve, a term five or more top apps already start their name with, or one Apple's own apps hold.
  // Accents go, but not the marks that make another letter (Japanese voicing, Indic and Thai vowel signs): as unaccent() in keywords/lookup.ts.
  const fold = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u20d0-\u20f0\ufe00-\ufe0f]/g, '').normalize('NFC').replace(/[’‘`´]/g, "'");
  const squash = (s) => fold(s).replace(/[^\p{L}\p{N}\p{M}]/gu, '');
  const wordsOf = (s) => fold(s).replace(/&/g, ' ').split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);
  // Words that never make a term on their own: storefront fillers and the small words of the main store languages.
  const FILLER = new Set(`a an and the for of to in on my with by at is your app apps free iphone ipad ios mobile online offline best new
    et de du des la le les l d pour en un une au aux avec sans mon ma mes gratuit gratuite appli application
    und fur der die das mit ohne mein kostenlos y el los las para con sin mi gratis e o do da dos em com sem a i il di per`.split(/\s+/).map(fold));
  const content = (term) => wordsOf(term).filter((w) => !FILLER.has(w));
  // Plurals and French feminine endings: "enchère" ~ "Enchères", "immobilier" ~ "immobilières".
  const stem = (w) => (w.length > 3 ? w.replace(/(es|s|x)$/, '').replace(/e$/, '') : w);
  // True when every meaningful word of the term is already in one of the texts (accents, case and plurals ignored).
  function covered(term, texts) {
    const need = content(term);
    if (!need.length) return false;
    const have = new Set(texts.flatMap((t) => wordsOf(t)).map(stem));
    const joined = squash(texts.join(' '));
    return need.every((w) => have.has(stem(w))) || ((need.length > 1 || /\d/.test(need[0])) && joined.includes(need.join('')));
  }
  // The listing entries that count for a storefront: its own localisations, or the primary one when it has none.
  function listingFor(listings, cc) {
    const list = listings || [];
    const own = list.filter((l) => l.cc === cc);
    return own.length ? own : list.filter((l) => l.primary);
  }
  // Single words Apple's own apps answer first in every storefront: winnable by no one else.
  const APPLE_TERMS = new Set(`fitness health sante salud gesundheit photos photo camera weather meteo wetter calendar calendrier kalender
    notes reminders rappels clock horloge maps plans music musique podcasts books livres wallet files fichiers journal translate traduire
    measure mesures mail contacts home maison news stocks bourse tips astuces shortcuts raccourcis passwords invitations freeform games jeux`.split(/\s+/));
  // Name of the top app the term is the brand of, or null. "beauty plus for iphone" → "BeautyPlus-Selfie Photo Editor".
  function brandOf(term, names, startsWith) {
    const core = content(term), sq = core.join('');
    if (sq.length < (/\p{Script=Hangul}/u.test(sq) ? 2 : 3)) return null;
    for (const [i, name] of (names || []).filter(Boolean).entries()) {
      const head = squash(String(name).split(/\s*[:：|·•(]\s*|\s+[-–—]\s+/u)[0]);
      const firstRaw = String(name).split(/[\s\-–—:：|·•]+/u)[0], first = squash(firstRaw);
      // Several words written as one name ("beauty plus" = "BeautyPlus"): a coined brand, whatever the crowd.
      if (core.length > 1 && (first === sq || (first.length > sq.length && first.startsWith(sq) && head.startsWith(sq)))) return name;
      // The whole term is the name of one of the first three apps, and few others start with it: people want that app.
      // Same for a coined one-word name written in camel case or alone ("BeautyPlus-写真加工…").
      if (i < 3 && (head === sq || (first === sq && /\p{Lu}.*\p{Lu}/u.test(firstRaw))) && (startsWith == null || startsWith <= 2)) return name;
    }
    return null;
  }
  // A term whose position swings back and forth in its last 8 readings may be noise from the search API rather than a real
  // move: two reversals of 15 places or more (31 → 62 → 40 → 68), or a single one of 40 or more each way (147 → 36 → not
  // ranked). It is marked, never hidden: a real drop can swing too. ranks: [[day, place]], 0 = not in the depth.
  function jumpy(ranks, depth = 200) {
    const v = (ranks || []).slice(-8).map((x) => (x[1] > 0 ? x[1] : depth + 1));
    if (!v.length) return false;
    // The turning points: a move counts once it reaches 15 places, however many days it takes.
    let lo = v[0], hi = v[0], end = v[0], dir = 0;
    const turns = [];
    for (const x of v) {
      if (!dir) {
        if (x - lo >= 15) { turns.push(lo); dir = 1; end = x; }
        else if (hi - x >= 15) { turns.push(hi); dir = -1; end = x; }
        else { lo = Math.min(lo, x); hi = Math.max(hi, x); }
      } else if ((x - end) * dir > 0) end = x;
      else if (Math.abs(x - end) >= 15) { turns.push(end); dir = -dir; end = x; }
    }
    turns.push(end);
    const legs = turns.slice(1).map((x, i) => Math.abs(x - turns[i]));
    return legs.length >= 3 || (legs.length === 2 && Math.min(...legs) >= 40);
  }
  // Why a term must not be advised to this app in this country, or null when it may be.
  // a: { only, listings, live }, row: { term, country, source, verdict, unknown, offTopic, startsWith, top1Name, topNames, top1Ratings, apple }
  function kwCheck(a, row) {
    const cc = row.country;
    if (a.only?.length && !a.only.includes(cc)) return 'country not served';
    if (row.source === 'name' || row.source === 'nextName') return 'already in the name';
    const texts = listingFor(a.listings, cc).flatMap((l) => [l.name, l.subtitle]);
    if (texts.length && covered(row.term, texts)) return 'already in the name or subtitle';
    if (row.offTopic || row.unknown || row.verdict === 'To check') return 'off topic';
    if (row.source === 'keyword' && row.offTopic === undefined) return 'off topic'; // not checked yet: never advised blind
    if (row.verdict === 'Brand' || brandOf(row.term, row.topNames || [row.top1Name], row.startsWith)) return 'brand of another app';
    const c = content(row.term);
    if ((row.apple || 0) > 0 || (c.length === 1 && APPLE_TERMS.has(c[0]))) return 'held by Apple apps';
    if ((row.startsWith ?? 0) >= 5) return 'too contested';
    if ((row.top1Ratings ?? 0) > 100_000 || row.verdict === 'Hard') return 'too contested';
    return null;
  }

  // Expected gain, 0 to 100: popularity × the chance to win the term × the room left above the current place.
  function kwScore(pop, startsWith, top1Ratings, rank) {
    const win = (startsWith == null ? 0.7 : startsWith === 0 ? 1 : startsWith <= 2 ? 0.85 : 0.45)
      * (top1Ratings == null ? 0.7 : top1Ratings < 1000 ? 1 : top1Ratings < 5000 ? 0.85 : top1Ratings < 20000 ? 0.6 : 0.35);
    const room = rank > 0 && rank <= 3 ? 0 : rank > 0 && rank <= 10 ? 0.35 : rank > 0 && rank <= 30 ? 1 : 0.8;
    return Math.round((pop ?? 20) * win * room);
  }
  const GAIN = [[45, 'high'], [25, 'medium'], [0, 'low']];
  const GAIN_IMPACT = { high: 'high', medium: 'medium', low: 'watch' };

  // a: { id, name, live, only, listings, kw, ranks } (ranks as the page builds them: cur = today's place, 0 = not in the depth).
  // Returns { items (best expected gain first), dropped: [{ term, country, reason }] }.
  function keywordOpps(a, o = {}) {
    const F = { ...DEF_FMT, ...(o.fmt || {}) };
    const depth = o.depth || 200;
    const rows = new Map();
    const key = (r) => `${r.country}|${fold(r.term)}`;
    for (const k of a.kw || []) if (k.verdict === 'Target' || k.verdict === 'Possible' || k.verdict === 'Brand' || k.verdict === 'To check' || k.verdict === 'Hard') {
      const prev = rows.get(key(k));
      if (!prev || (k.popularity || 0) > (prev.popularity || 0)) rows.set(key(k), { ...k, rank: k.ourRank ?? null });
    }
    const items = [], dropped = [];
    // Tracked positions give today's place; a tracked term outside the keyword file joins with an unknown popularity.
    for (const r of a.ranks || []) {
      const hit = rows.get(key(r));
      if (hit) { hit.rank = r.cur; hit.source = r.source; if (hit.offTopic == null) hit.offTopic = r.offTopic; continue; }
      // Tracked because an earlier target list held it, and the current one (a.kwListed) no longer does: not advised any
      // more, unless the app ranks for it, which shows it is on topic.
      if (r.source === 'keyword' && a.kwListed && !(r.cur > 0)) { dropped.push({ term: r.term, country: r.country, reason: 'no longer in the target list' }); continue; }
      if (r.source === 'keyword' || r.source === 'manual') rows.set(key(r), { term: r.term, country: r.country, source: r.source, rank: r.cur, popularity: null, offTopic: r.offTopic, unknown: r.unknown, startsWith: null, top1Ratings: null });
    }
    for (const r of rows.values()) {
      const why = kwCheck(a, r);
      if (why) { dropped.push({ term: r.term, country: r.country, reason: why }); continue; }
      if (r.rank > 0 && r.rank <= 3) { dropped.push({ term: r.term, country: r.country, reason: `already #${r.rank}` }); continue; }
      const score = kwScore(r.popularity, r.startsWith, r.top1Ratings, r.rank);
      const gain = GAIN.find(([min]) => score >= min)[1];
      const list = listingFor(a.listings, r.country);
      const brand = a.name || '';
      // The name holds only the brand: the term goes first ("<term>: <Brand>"). Otherwise subtitle for a popular,
      // open term, else the keyword field, unless that field already holds it.
      const nameOnlyBrand = list.length > 0 && list.every((l) => !content(l.name).filter((w) => !content(brand).includes(w)).length);
      // Every word already indexed somewhere (name, subtitle, keyword field): the next step is the phrase in the subtitle.
      const inKeywords = list.some((l) => l.keywords && covered(r.term, [l.name, l.subtitle, l.keywords.replace(/,/g, ' ')]));
      const where = !a.live ? 'launch' : nameOnlyBrand ? 'name' : ((r.popularity ?? 0) >= MIN.popularity && (r.startsWith ?? 9) <= 2) || inKeywords ? 'subtitle' : 'keywords';
      const country = F.region(r.country), t = `"${r.term}"`;
      const nameIdea = `${r.term.charAt(0).toUpperCase()}${r.term.slice(1)}: ${brand}`;
      const action = {
        launch: `Plan ${t} at the start of the name for launch (${country}).`,
        name: `Put ${t} at the start of the name (${country}): "${nameIdea}"${nameIdea.length > 30 ? ', shortened to 30 characters or fewer' : ''}.`,
        subtitle: `Add ${t} to the subtitle (${country}), without repeating words already in the name${inKeywords ? '; it is already in the keyword field, which is not enough' : ''}.`,
        keywords: `Add the words of ${t} to the keyword field (${country}), separated by commas, without repeating those in the name.`,
      }[where];
      const place = !a.live ? 'app not on sale yet' : r.rank > 0 ? `you are #${F.nf(r.rank)}` : r.rank === 0 ? `you are outside the top ${F.nf(depth)}` : 'rank not checked yet';
      const crowd = r.startsWith == null ? 'competition not measured yet' : r.startsWith ? `${F.nf(r.startsWith)} top app${r.startsWith !== 1 ? 's' : ''} ${r.startsWith !== 1 ? 'start their' : 'starts its'} name with this term` : 'no top app starts its name with this term';
      items.push({
        appId: a.id, app: a.name, lever: 'kw-opp', view: 'keywords', impact: GAIN_IMPACT[gain], level: LEVEL[GAIN_IMPACT[gain]],
        term: r.term, country: r.country, rank: r.rank ?? null, popularity: r.popularity ?? null, startsWith: r.startsWith ?? null,
        top1Name: r.top1Name ?? null, top1Ratings: r.top1Ratings ?? null, verdict: r.verdict ?? null, where, score, gainLabel: gain, gain: null,
        title: `Keyword to work on: ${r.term} (${country})`,
        evidence: `${country}: popularity ${r.popularity != null ? `${F.nf(r.popularity)} out of 100` : 'unknown'}, ${crowd}${r.top1Ratings != null ? `, the #1 app has ${F.nf(r.top1Ratings)} ${pl(r.top1Ratings, 'rating', 'ratings')}` : ''}, ${place}`,
        action,
      });
    }
    items.sort((x, y) => y.score - x.score || (y.popularity || 0) - (x.popularity || 0));
    return { items, dropped };
  }

  // data: { apps: [{ id, name, model, live, ratings, cur, prev, prevCovered, viewDays (days of the period with impressions published), countries, downloads7, sources, pages, pageImpressions, kw, ranks, only, listings }],
  //         analytics (Apple's Analytics reports have arrived), depth (how deep positions are looked up), bench, fmt }
  // Returns { items (all opportunities, biggest first), apps: [{ appId, app, items, note }] (biggest best opportunity first) }.
  function compute(data) {
    const F = { ...DEF_FMT, ...(data.fmt || {}) };
    const B = data.bench || BENCH;
    const depth = data.depth || 200;
    const range = (k) => `benchmark ${F.pct(B[k][0], 0)} to ${F.pct(B[k][1], 0)}`;
    const out = [];

    for (const a of data.apps || []) {
      const c = a.cur || {}, p = a.prev || {};
      const n = (k, o = c) => o[k] || 0;
      // Downloads of the days that have sales figures (trials come from the sales report, which Apple publishes later).
      const dlS = 'salesDownloads' in c ? n('salesDownloads') : n('downloads');
      // Downloads of the days that have page views, for the page view → download rate (Apple publishes the views later).
      const viewDl = (o) => ('viewDownloads' in o ? o.viewDownloads : o.downloads) || 0;
      const dlV = viewDl(c);
      const subs = a.model === 'Subscription', paid = a.model === 'Subscription' || a.model === 'In-app purchase';
      const items = [];
      const add = (lever, impact, title, evidence, action, view, gain = null, tone = null) => {
        const g = gain && gain.value >= 1 ? gain : null;
        items.push({ appId: a.id, app: a.name, lever, impact, level: tone === 'good' ? 'good' : LEVEL[impact], title, evidence, action, gain: g, view,
          score: WEIGHT[impact] * 1e6 + (g ? Math.min(g.value * (UNIT_WEIGHT[g.unit] || 1), 9e5) : 0) - (tone === 'good' ? 1 : 0) });
      };

      // ----- funnel, against the benchmarks -----
      const tap = div(n('pageViews'), n('impressions')), page = div(dlV, n('pageViews')), trial = div(n('trials'), dlS), paidRate = div(n('conversions'), n('trials'));
      const countries = (a.countries || []).filter((x) => x.cc && x.cc !== 'ZZ' && (!a.only?.length || a.only.includes(x.cc)));
      // One country with many impressions and few taps can pull the whole rate under the benchmark: the listing is then
      // fine everywhere else, and the advice is about that country.
      const without = (x) => { const imp = n('impressions') - x.impressions; return imp >= MIN.impressions ? div(n('pageViews') - (x.pageViews || 0), imp) : 0; };
      const heavy = countries.filter((x) => x.impressions >= n('impressions') * MIN.heavyCountry && without(x) >= B.tap[0]).sort((u, v) => v.impressions - u.impressions)[0];
      if (data.analytics && n('impressions') >= MIN.impressions && tap < B.tap[0] && heavy) {
        add('tap-country', 'watch', `Taps from search pulled down by one country: ${F.region(heavy.cc)}`,
          `${F.region(heavy.cc)}: ${F.nf(heavy.impressions)} of ${F.nf(n('impressions'))} impressions (${F.pct(heavy.impressions / n('impressions'), 0)}), ${F.pct((heavy.pageViews || 0) / heavy.impressions)} open the product page. Without it: ${F.pct(without(heavy))}, ${range('tap')} (${F.pct(tap)} with it)`,
          'Keep the icon and the name elsewhere. In this country, check which term brings these impressions and that the name, subtitle and first screenshot are in its language.', 'countries');
      } else if (data.analytics && n('impressions') >= MIN.impressions && tap < B.tap[0]) {
        const target = n('impressions') * B.tap[0], extra = target - n('pageViews');
        const known = n('pageViews') >= 30 && page != null && page <= 1;
        add('funnel-tap', tap < B.tap[0] * 0.6 ? 'high' : 'medium', 'Few taps from search',
          `${F.nf(n('impressions'))} impressions, ${F.nf(n('pageViews'))} product page ${pl(n('pageViews'), 'view', 'views')}: ${F.pct(tap)}, ${range('tap')}`,
          'Test a new icon, a name that starts with the searched word, and a clearer first screenshot.', 'acquisition',
          known ? { value: Math.round(extra * page), unit: 'downloads', when: `if ${F.pct(B.tap[0], 0)} of impressions open the product page`,
            how: `${F.nf(n('impressions'))} impressions × ${F.pct(B.tap[0], 0)} = ${F.nf(Math.round(target))} product page views, so ${F.nf(Math.round(extra))} more; × ${F.pct(page)} current download rate on the product page.` } : null);
      }
      if (data.analytics && n('pageViews') >= MIN.pageViews && page < B.page[0]) {
        const target = n('pageViews') * B.page[0];
        add('funnel-page', page < B.page[0] * 0.6 ? 'high' : 'medium', 'Product page converts poorly',
          `${F.nf(n('pageViews'))} product page views, ${F.nf(dlV)} ${pl(dlV, 'download', 'downloads')}: ${F.pct(page)}, ${range('page')}`,
          'Redo the first three screenshots and the subtitle: the benefit must be clear from the first image.', 'store',
          { value: Math.round(target - dlV), unit: 'downloads', when: `if the product page reaches ${F.pct(B.page[0], 0)}`,
            how: `${F.nf(n('pageViews'))} product page views × ${F.pct(B.page[0], 0)} = ${F.nf(Math.round(target))} downloads, minus the current ${F.nf(dlV)}.` });
      }
      if (subs && dlS >= MIN.downloads && trial < B.trial[0]) {
        const target = dlS * B.trial[0];
        add('funnel-trial', trial < B.trial[0] * 0.5 ? 'high' : 'medium', n('trials') ? 'Few trials started' : 'No trials started',
          `${F.nf(dlS)} downloads, ${n('trials') ? F.nf(n('trials')) : 'no'} ${pl(n('trials'), 'trial', 'trials')}: ${F.pct(trial)}, ${range('trial')}`,
          'Show the offer right after the first useful moment in the app, with the free trial as the main button.', 'revenue',
          { value: Math.round(target - n('trials')), unit: 'trials', when: `if ${F.pct(B.trial[0], 0)} of downloads start a trial`,
            how: `${F.nf(dlS)} downloads × ${F.pct(B.trial[0], 0)} = ${F.nf(Math.round(target))} trials, minus ${n('trials') ? `the current ${F.nf(n('trials'))}` : 'zero today'}.` });
      }
      if (subs && n('trials') >= MIN.trials && paidRate < B.paid[0]) {
        const target = n('trials') * B.paid[0];
        add('funnel-paid', paidRate < B.paid[0] * 0.5 ? 'high' : 'medium', 'Trials not converting to paid',
          `${F.nf(n('trials'))} trials, ${n('conversions') ? F.nf(n('conversions')) : 'none'} converted to paid: ${F.pct(paidRate)}, ${range('paid')}`,
          'Send a reminder the day before the trial ends, with what the person already did in the app, and check the displayed price.', 'revenue',
          { value: Math.round(target - n('conversions')), unit: 'paid subscriptions', when: `if ${F.pct(B.paid[0], 0)} of trials convert to paid`,
            how: `${F.nf(n('trials'))} trials × ${F.pct(B.paid[0], 0)} = ${F.nf(Math.round(target))} paid subscriptions, minus the current ${F.nf(n('conversions'))}.` });
      } else if (subs && n('trials') >= MIN.trialsForCancels && n('cancels') >= n('trials') * 0.5) {
        add('cancels', 'watch', 'Many cancellations',
          `${F.nf(n('cancels'))} cancellations for ${F.nf(n('trials'))} trials started`,
          'Look at what people on a trial used before leaving, and strengthen their first day.', 'revenue');
      }

      // ----- countries -----
      if (paid && n('trials') + n('conversions') + n('revenue') > 0) {
        for (const x of countries.filter((x) => x.downloads >= MIN.countryDownloads && !x.trials && !x.revenue && !x.conversions).sort((u, v) => v.downloads - u.downloads).slice(0, 2)) {
          const target = x.downloads * B.trial[0];
          add('country-silent', 'medium', `Market with no ${subs ? 'trials or ' : ''}revenue: ${F.region(x.cc)}`,
            `${F.region(x.cc)}: ${F.nf(x.downloads)} downloads, ${subs ? 'no trials, ' : ''}no revenue`,
            'Check that the offer and the product page are in the language of this country and that the price suits it.', 'countries',
            subs ? { value: Math.round(target), unit: 'trials', when: `if this country reaches a ${F.pct(B.trial[0], 0)} trial rate`, how: `${F.nf(x.downloads)} downloads × ${F.pct(B.trial[0], 0)} = ${F.nf(Math.round(target))} trials.` } : null);
        }
      }
      if (data.analytics && n('impressions') >= MIN.impressions && page != null) {
        const topImp = Math.max(0, ...countries.map((x) => x.impressions || 0));
        const best = countries.filter((x) => x.pageViews >= MIN.countryPageViews && viewDl(x) / x.pageViews >= B.page[1] && viewDl(x) / x.pageViews >= page * 1.3
          && x.impressions < n('impressions') * 0.15 && x.impressions < topImp).sort((u, v) => viewDl(v) - viewDl(u))[0];
        if (best) {
          const dl = viewDl(best), rate = dl / best.pageViews;
          add('country-promising', dl >= MIN.countryDownloads ? 'medium' : 'watch', `Country that converts well but gets little exposure: ${F.region(best.cc)}`,
            `${F.region(best.cc)}: ${F.nf(best.pageViews)} product page views, ${F.nf(dl)} downloads${rate <= 1 ? ` (${F.pct(rate, 0)}, against ${F.pct(page, 0)} on average)` : ''}, but only ${F.pct(best.impressions / n('impressions'), 0)} of your impressions`,
            'Translate the product page for this country, or target it with a custom product page and local keywords.', 'countries');
        }
      }

      // ----- ratings (US and France) -----
      const stores = Object.entries(a.ratings || {}).map(([cc, r]) => ({ cc: cc.toUpperCase(), rating: r?.rating || 0, count: r?.count || 0 })).filter((x) => !a.only?.length || a.only.includes(x.cc));
      if (a.live && stores.length) {
        const low = stores.filter((s) => s.count >= MIN.ratingsToJudge && s.rating < 4.5).sort((u, v) => u.rating - v.rating)[0];
        const most = Math.max(...stores.map((s) => s.count));
        if (low) add('rating-low', low.rating < 4 ? 'high' : 'medium', 'Rating to raise',
          `${F.dec(low.rating)} out of 5 from ${F.nf(low.count)} ratings (${F.region(low.cc)})`,
          'Reply to negative reviews, fix what they mention, then ask for a rating after a successful moment in the app.', 'store');
        else if (most < MIN.ratings && n('downloads') >= MIN.downloads) add('rating-few', 'medium', 'Too few ratings to reassure people',
          `${stores.map((s) => `${s.count ? F.nf(s.count) : 'no'} ${pl(s.count, 'rating', 'ratings')} (${F.region(s.cc)})`).join(', ')}; ${F.nf(n('downloads'))} downloads in the period`,
          'Ask for a rating with the Apple prompt after a successful moment in the app, never on first launch.', 'store');
      }

      // ----- custom product pages -----
      if (a.live && a.pages?.length) {
        const drafts = a.pages.filter((x) => !x.live && x.state === 'PREPARE_FOR_SUBMISSION').length;
        if (drafts) add('pages-draft', 'medium', `Custom product page${pl(drafts, '', 's')} never submitted`,
          `${F.nf(drafts)} page${pl(drafts, '', 's')} in draft: ${pl(drafts, 'it does not show', 'they do not show')} anywhere`,
          `Submit ${pl(drafts, 'it', 'them')} to Apple with the next version.`, 'store');
        // A live page with no impression at all in the days Apple has published (pageImpressions is null when fewer than
        // 14 days are covered). Apple drops every report row under 5 and shows a page's results only from 5 first-time
        // downloads, so "no figure" means the page gets almost no traffic, not that it converts badly.
        const idleNames = a.pageImpressions ? a.pages.filter((x) => x.live && !a.pageImpressions[x.name]).map((x) => x.name) : [];
        const idle = idleNames.length;
        if (idle) {
          const w = a.pageWindow;
          const q = idleNames.slice(0, 3).map((n) => `"${n}"`);
          const shown = idle > 3 ? `${q.join(', ')} and ${F.nf(idle - 3)} other${pl(idle - 3, '', 's')}` : q.length > 1 ? `${q.slice(0, -1).join(', ')} and ${q.at(-1)}` : q[0];
          // How many search keywords each page is linked to (keywords), when Apple said.
          const idlePages = a.pages.filter((x) => x.live && !a.pageImpressions[x.name]);
          const linked = idlePages.filter((x) => x.keywords > 0).length, bare = idlePages.filter((x) => x.keywords === 0).map((x) => `"${x.name}"`);
          const merge = `${pl(idle, 'remove it if it repeats', 'merge or remove the ones that repeat')} the default product page.`;
          const advice = linked === idle
            ? `${pl(idle, 'This page is', 'These pages are')} already linked to search keywords. A page shows only when people search its keywords and your app ranks for them: link keywords with more searches, or bring traffic with an Apple Ads campaign or ${pl(idle, 'its', 'their')} link; otherwise, ${merge}`
            : linked
              ? `${F.nf(linked)} of these pages ${pl(linked, 'is', 'are')} already linked to search keywords. ${bare.length ? `Link ${bare.slice(0, 3).join(', ')}${bare.length > 3 ? ` and ${F.nf(bare.length - 3)} more` : ''}` : 'Check the others, and link them'} in App Store Connect (the page tab, "Keywords"), or bring traffic with an Apple Ads campaign or the link of each page; otherwise, ${merge}`
              : `Link ${pl(idle, 'this page', 'these pages')} to specific keywords in App Store Connect (the page tab, "Keywords")${bare.length ? '' : ' if that is not done yet'}, or to an Apple Ads campaign, or share ${pl(idle, 'its', 'their')} link; otherwise, ${merge}`;
          add('pages-idle', idle >= 3 ? 'medium' : 'watch', `Custom product page${pl(idle, '', 's')} with no traffic`,
            `${F.nf(idle)} live page${pl(idle, '', 's')} out of ${F.nf(a.pages.filter((x) => x.live).length)} with no impressions published by Apple${w ? ` over ${F.nf(w.days)} days` : ''}: ${shown}. Apple publishes nothing under 5 per country per day, and no results before 5 first-time downloads`,
            advice, 'store');
        }
      }

      // ----- retention and stability -----
      if (n('installs') >= MIN.installs && n('deletions') / n('installs') > 0.4) add('retention', 'medium', 'Many deletions',
        `${F.nf(n('installs'))} installs, ${F.nf(n('deletions'))} deletions: ${F.pct(n('deletions') / n('installs'), 0)}`,
        'Rework the first launch: the first minute must show what the app is for.', 'engagement');
      if (n('sessions') >= MIN.sessions && n('crashes') >= MIN.crashes && n('crashes') / n('sessions') > 0.01) add('stability', 'high', 'Crashes to fix',
        `${F.nf(n('crashes'))} crashes for ${F.nf(n('sessions'))} sessions: ${F.pct(n('crashes') / n('sessions'))}`,
        'Fix them before any campaign: a crash on first launch loses the person.', 'engagement');

      // ----- a free app with an audience -----
      if (!paid && n('downloads') >= MIN.freeDownloads) add('free-audience', 'watch', 'Free audience to put to use',
        `Free app, ${F.nf(n('downloads'))} downloads in the period`,
        'Promote your paid apps in the app and on its product page.', 'revenue');

      // ----- momentum against the period before (only when that period is fully covered by the app's history) -----
      const cd = n('downloads'), pd = n('downloads', p);
      if (a.prevCovered && pd >= MIN.prevDownloads && Math.max(cd, pd) >= MIN.downloads) {
        const moved = (a.sources || []).map((s) => ({ name: s.name, d: (s.cur || 0) - (s.prev || 0) })).filter((s) => s.name);
        const prevTotal = (a.sources || []).reduce((t, s) => t + (s.prev || 0), 0);
        if (cd > pd * 1.3) {
          const top = prevTotal > 0 ? moved.sort((u, v) => v.d - u.d)[0] : null;
          add('momentum-up', 'medium', 'Downloads up',
            `${F.nf(cd)} downloads against ${F.nf(pd)} in the previous period: +${F.pct(cd / pd - 1, 0)}${top && top.d >= 5 ? `. The rise comes mostly from "${top.name}" (+${F.nf(top.d)})` : ''}`,
            'Find what changed (source, country, keyword) and build on it while it keeps rising.', 'acquisition', null, 'good');
        } else if (pd >= MIN.downloads && cd < pd * 0.7) {
          const top = prevTotal > 0 ? moved.sort((u, v) => u.d - v.d)[0] : null;
          add('momentum-down', 'medium', 'Downloads down',
            `${F.nf(cd)} downloads against ${F.nf(pd)} in the previous period: −${F.pct(1 - cd / pd, 0)}${top && top.d <= -5 ? `. The drop comes mostly from "${top.name}" (−${F.nf(-top.d)})` : ''}`,
            'Check the rank of your keywords and the source that is dropping.', 'acquisition');
        }
      }

      // ----- keywords: the best open terms, from the same checks as the keyword list (keywordOpps) -----
      // One item per term (its best country), the other countries named after it; only winnable terms (0 to 2 names start with it, #1 under 5,000 ratings).
      const open = keywordOpps(a, { fmt: F, depth }).items.filter((x) => x.popularity != null && !(x.rank > 0 && x.rank <= 10) && (x.verdict === 'Target' || (x.startsWith != null && x.startsWith <= 2))
        && x.top1Ratings != null && x.top1Ratings < MIN.top1Ratings); // winnable: the #1 app is not a giant
      const terms = [...new Set(open.map((x) => fold(x.term)))].slice(0, 2);
      for (const t of terms) {
        const [k, ...more] = open.filter((x) => fold(x.term) === t);
        add('kw-target', (k.popularity || 0) >= MIN.popularity ? 'medium' : 'watch', `Keyword to take: ${k.term}`,
          `${k.evidence}${more.length ? `. Also: ${more.slice(0, 3).map((m) => `${F.region(m.country)} (${F.nf(m.popularity)})`).join(', ')}` : ''}`, k.action, 'keywords');
      }
      // ----- tracked positions: just outside the first ten, and places lost in seven days -----
      const pos = (v) => (v > 0 ? `#${F.nf(v)}` : `outside the top ${F.nf(depth)}`);
      const ranks = a.ranks || [];
      // A term already in that country's name or subtitle, off topic, or in a country the app does not serve is not advice.
      const near = ranks.filter((x) => x.cur >= 11 && x.cur <= 30 && !kwCheck(a, { ...x, verdict: null, startsWith: null, top1Ratings: null })).sort((u, v) => u.cur - v.cur);
      if (near.length) add('rank-near', 'medium', near.length > 1 ? `${F.nf(near.length)} terms just outside the top 10` : 'One term just outside the top 10',
        `${near.slice(0, 3).map((x) => `"${x.term}" ${pos(x.cur)} (${F.region(x.country)})`).join('; ')}${near.length > 3 ? `; and ${F.nf(near.length - 3)} ${pl(near.length - 3, 'other', 'others')}` : ''}`,
        `Use ${pl(near.length, 'this term', 'these terms')} in the subtitle or keyword field for that country: a few places are enough to be seen.`, 'keywords');
      // First places that bring almost no one: the app is in the top 3, yet its country gives a handful of impressions.
      const top3 = ranks.filter((x) => x.cur >= 1 && x.cur <= 3 && (!a.only?.length || a.only.includes(x.country)) && (x.ranks || []).slice(-MIN.topDays).filter((v) => v[1] >= 1 && v[1] <= 3).length >= MIN.topDays);
      if (data.analytics && a.live && a.viewDays >= 14 && top3.length) {
        const imp = new Map(countries.map((x) => [x.cc, x.impressions || 0])), of = (cc) => imp.get(cc) || 0;
        const all = [...new Set(top3.map((x) => x.country))], quiet = all.filter((cc) => of(cc) < MIN.topShare * a.viewDays).sort((u, v) => of(u) - of(v));
        if (quiet.length >= MIN.topTerms && quiet.length * 2 >= all.length) {
          const show = quiet.slice(0, 3).map((cc) => { const x = top3.find((t) => t.country === cc); return `"${x.term}" ${pos(x.cur)} (${F.region(cc)}): ${F.nf(of(cc))} ${pl(of(cc), 'impression', 'impressions')}`; });
          add('rank-quiet', 'medium', 'Ranks well on terms few people search',
            `Top 3 on ${F.nf(top3.length)} ${pl(top3.length, 'term', 'terms')} in ${F.nf(all.length)} ${pl(all.length, 'country', 'countries')}, but ${F.nf(quiet.length)} of these countries gave under ${F.nf(Math.round(MIN.topShare * a.viewDays))} impressions each in ${F.nf(a.viewDays)} days, all sources together: ${show.join('; ')}${quiet.length > 3 ? `; and ${F.nf(quiet.length - 3)} ${pl(quiet.length - 3, 'other', 'others')}` : ''}`,
            'A better place on these terms will not bring more people. In these countries, look for a term with a measured popularity (Explorer), put it at the start of the name and move the current one to the subtitle, one country at a time.', 'keywords');
        }
      }
      // Smoothed positions when the page gives them (median of 3 days), so a one-day swing is not a lost position. The drop
      // must also show in the readings themselves, which are the ones written here and in the rankings table.
      const sm = (x) => (x.curMed != null && x.weekAgoMed != null ? { ...x, cur: x.curMed, weekAgo: x.weekAgoMed, change: (x.weekAgoMed || 201) - (x.curMed || 201) } : x);
      const down = (x) => x.weekAgo > 0 && x.change != null && x.change <= -5;
      const fell = ranks.filter((x) => (!a.only?.length || a.only.includes(x.country)) && down(x) && down(sm(x)) && sm(x).weekAgo <= 50);
      // Terms that swing back and forth are marked "unstable" and listed after the steady ones.
      const shaky = (x) => jumpy(x.ranks, depth);
      const lost = fell.sort((u, v) => shaky(u) - shaky(v) || u.weekAgo - v.weekAgo);
      const noisy = lost.filter(shaky);
      // Places follow downloads: a country with no download in 7 days loses them without any fault in the listing.
      const dl7 = a.downloads7 || null;
      const none = (x) => !!dl7 && !(dl7[x.country] > 0);
      if (lost.length) {
        const shown = lost.slice(0, 3);
        const allNone = lost.every(none);
        add('rank-lost', lost.some((x) => x.weekAgo <= 10 && !shaky(x)) ? 'medium' : 'watch', lost.length > 1 ? `${F.nf(lost.length)} rankings down over 7 days` : 'One ranking down over 7 days',
          `${shown.map((x) => `"${x.term}" (${F.region(x.country)}): ${pos(x.weekAgo)} → ${pos(x.cur)}${none(x) ? ', 0 downloads in this country in 7 days' : ''}${shaky(x) ? ' (unstable)' : ''}`).join('; ')}${lost.length > 3 ? `; and ${F.nf(lost.length - 3)} ${pl(lost.length - 3, 'other', 'others')}` : ''}${noisy.length ? `. Including ${F.nf(noisy.length)} ${pl(noisy.length, 'unstable term', 'unstable terms')} (rank that swings up and down from one day to the next: confirm on the chart)` : ''}`,
          allNone
            ? 'No downloads in these countries over 7 days: rank follows downloads. Do not change the name; it needs volume (Apple Ads exact match, links, custom product page).'
            : 'Check that the term is still in the name or keywords, and look at who moved ahead.', 'keywords');
      }

      items.sort((x, y) => y.score - x.score);
      // Nothing to say: one calm line, or what is missing to judge.
      let note = null;
      if (!items.length) {
        if (!a.live) note = 'Not on sale yet: nothing to measure for now.';
        else if (!n('impressions') && !n('downloads')) note = 'No activity in the period.';
        else if (n('impressions') < MIN.impressions && n('pageViews') < MIN.pageViews && n('downloads') < MIN.downloads)
          note = `Not enough volume to judge: ${F.nf(n('impressions'))} ${pl(n('impressions'), 'impression', 'impressions')}, ${F.nf(n('pageViews'))} product page ${pl(n('pageViews'), 'view', 'views')}, ${F.nf(n('downloads'))} ${pl(n('downloads'), 'download', 'downloads')} (at least ${F.nf(MIN.impressions)}, ${F.nf(MIN.pageViews)} and ${F.nf(MIN.downloads)} are needed). Try a longer period.`;
        else note = 'Nothing urgent in the period.';
      }
      out.push({ appId: a.id, app: a.name, items, note, downloads: n('downloads') });
    }
    out.sort((x, y) => (y.items[0]?.score || 0) - (x.items[0]?.score || 0) || y.downloads - x.downloads);
    return { items: out.flatMap((x) => x.items).sort((x, y) => y.score - x.score), apps: out };
  }

  // Generic on purpose (no site name, no house rules): it must read right for any publisher.
  // A brief ready to paste into the app's work session: what the dashboard saw, the advice, and how to handle it.
  // `items` are opportunities of one app (one or several); `o.period` is the period label, `o.nf` a number formatter.
  const RULES = [
    'First check the finding at the source (App Store Connect, the live product page, the app code): these figures can be one or two days old.',
    'Propose the precise change (exact text, screenshots, keywords, screen or setting involved), then make it.',
    'Ask before changing any price or what customers pay, and before submitting anything to Apple.',
    'End with what you changed, what is left for the app owner to decide, and the figure to watch to measure the effect, with the time frame.',
  ];
  function prompt(items, o = {}) {
    const list = [].concat(items || []).filter(Boolean);
    if (!list.length) return '';
    const nf = o.nf || DEF_FMT.nf, x0 = list[0], many = list.length > 1;
    const dot = (t) => { const s = String(t || '').trim(); return !s || /[.!?…]$/.test(s) ? s : `${s}.`; };
    const block = (x, i) => [
      `${many ? `${i + 1}. ` : 'Opportunity: '}${x.title}`,
      `Finding: ${dot(x.evidence)}`,
      `Advice: ${dot(x.action)}`,
      x.gain ? `Estimated gain: about +${nf(x.gain.value)} ${x.gain.unit} in the period${x.gain.how ? ` (${String(x.gain.how).trim().replace(/[.]$/, '')})` : ''}.` : '',
    ].filter(Boolean).join('\n');
    return [
      `App: ${x0.app} (App Store ID ${x0.appId}).`,
      o.period ? `Period analyzed: ${o.period}.` : '',
      '',
      many ? `${list.length} opportunities found, most important first:\n` : '',
      list.map(block).join('\n\n'),
      '',
      many ? 'Your task: handle these opportunities in this order.' : 'Your task: handle this opportunity.',
      ...RULES.map((r) => `- ${r}`),
    ].filter((l, i, a) => l !== '' || (a[i - 1] !== '' && i > 0)).join('\n');
  }

  globalThis.Opportunities = { compute, prompt, keywordOpps, kwCheck, brandOf, covered, jumpy, BENCH, MIN };
})();
