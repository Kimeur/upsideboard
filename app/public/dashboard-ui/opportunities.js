// Opportunities: for each app, what would bring the most downloads or revenue, with the figure that shows it and the next step.
// Pure logic, no DOM: loaded by the page before app.js (it sets `globalThis.Opportunities`) and imported as is by the Node tests.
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
    popularity: 50, // Apple search popularity (1 to 100) from which a target term counts as "medium"
    top1Ratings: 5000, // a term to take: the #1 app on it has fewer ratings than this (the Explorer's « gagnable »)
  };
  const WEIGHT = { high: 3, medium: 2, watch: 1 };
  const UNIT_WEIGHT = { 'téléchargements': 1, essais: 4, 'abonnements payants': 12 };
  const LEVEL = { high: 'high', medium: 'medium', watch: 'info' };
  const DEF_FMT = {
    nf: (v) => new Intl.NumberFormat('fr-FR').format(v),
    dec: (v) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(v),
    pct: (v, d = 1) => new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: d }).format(v),
    region: (cc) => cc,
  };
  const div = (a, b) => (b > 0 ? a / b : null);
  const pl = (n, one, many) => (n > 1 ? many : one);

  // ----- keyword opportunities: which search terms each app can still win, and where to put them -----
  // Every candidate goes through the same checks (kwCheck), learned from advice the app teams had to throw away:
  // a term already in that country's name or subtitle, another app's brand, a term off the app's topic, a country the
  // app does not serve, a term five or more top apps already start their name with, or one Apple's own apps hold.
  const fold = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[’‘`´]/g, "'");
  const squash = (s) => fold(s).replace(/[^\p{L}\p{N}]/gu, '');
  const wordsOf = (s) => fold(s).replace(/&/g, ' ').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  // Words that never make a term on their own: storefront fillers and the small words of the main store languages.
  const FILLER = new Set(`a an and the for of to in on my with by at is your app apps free iphone ipad ios mobile online offline best new
    et de du des la le les l d pour en un une au aux avec sans mon ma mes gratuit gratuite appli application
    und fur der die das mit ohne mein kostenlos y el los las para con sin mi gratis e o do da dos em com sem a i il di per`.split(/\s+/).map(fold));
  const content = (term) => wordsOf(term).filter((w) => !FILLER.has(w));
  // Plurals and French feminine endings: « enchère » ~ « Enchères », « immobilier » ~ « immobilières ».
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
    if (sq.length < 3) return null;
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
  // A term whose position swings back and forth (two reversals of 15 places or more in its last 8 readings) may be noise
  // from the search API rather than a real move: e.g. 31 → 62 → 40 → 68. It is marked, never hidden: a real drop can swing too. ranks: [[day, place]], 0 = not in the depth.
  function jumpy(ranks, depth = 200) {
    const v = (ranks || []).slice(-8).map((x) => (x[1] > 0 ? x[1] : depth + 1));
    let flips = 0, dir = 0;
    for (let i = 1; i < v.length; i++) {
      const d = v[i] - v[i - 1];
      if (Math.abs(d) < 15) continue;
      const s = Math.sign(d);
      if (dir && s !== dir) flips++;
      dir = s;
    }
    return flips >= 2;
  }
  // Why a term must not be advised to this app in this country, or null when it may be.
  // a: { only, listings, live }, row: { term, country, source, verdict, unknown, offTopic, startsWith, top1Name, topNames, top1Ratings, apple }
  function kwCheck(a, row) {
    const cc = row.country;
    if (a.only?.length && !a.only.includes(cc)) return 'pays non servi';
    if (row.source === 'name' || row.source === 'nextName') return 'déjà dans le nom';
    const texts = listingFor(a.listings, cc).flatMap((l) => [l.name, l.subtitle]);
    if (texts.length && covered(row.term, texts)) return 'déjà dans le nom ou le sous-titre';
    if (row.offTopic || row.unknown || row.verdict === 'À vérifier') return 'hors sujet';
    if (row.source === 'keyword' && row.offTopic === undefined) return 'hors sujet'; // not checked yet: never advised blind
    if (row.verdict === 'Marque' || brandOf(row.term, row.topNames || [row.top1Name], row.startsWith)) return 'marque d’une autre app';
    const c = content(row.term);
    if ((row.apple || 0) > 0 || (c.length === 1 && APPLE_TERMS.has(c[0]))) return 'tenu par les apps d’Apple';
    if ((row.startsWith ?? 0) >= 5) return 'trop disputé';
    if ((row.top1Ratings ?? 0) > 100_000 || row.verdict === 'Difficile') return 'trop disputé';
    return null;
  }

  // Expected gain, 0 to 100: popularity × the chance to win the term × the room left above the current place.
  function kwScore(pop, startsWith, top1Ratings, rank) {
    const win = (startsWith == null ? 0.7 : startsWith === 0 ? 1 : startsWith <= 2 ? 0.85 : 0.45)
      * (top1Ratings == null ? 0.7 : top1Ratings < 1000 ? 1 : top1Ratings < 5000 ? 0.85 : top1Ratings < 20000 ? 0.6 : 0.35);
    const room = rank > 0 && rank <= 3 ? 0 : rank > 0 && rank <= 10 ? 0.35 : rank > 0 && rank <= 30 ? 1 : 0.8;
    return Math.round((pop ?? 20) * win * room);
  }
  const GAIN = [[45, 'fort'], [25, 'moyen'], [0, 'faible']];
  const GAIN_IMPACT = { fort: 'high', moyen: 'medium', faible: 'watch' };

  // a: { id, name, live, only, listings, kw, ranks } (ranks as the page builds them: cur = today's place, 0 = not in the depth).
  // Returns { items (best expected gain first), dropped: [{ term, country, reason }] }.
  function keywordOpps(a, o = {}) {
    const F = { ...DEF_FMT, ...(o.fmt || {}) };
    const depth = o.depth || 200;
    const rows = new Map();
    const key = (r) => `${r.country}|${fold(r.term)}`;
    for (const k of a.kw || []) if (k.verdict === 'Cible' || k.verdict === 'Possible' || k.verdict === 'Marque' || k.verdict === 'À vérifier' || k.verdict === 'Difficile') {
      const prev = rows.get(key(k));
      if (!prev || (k.popularity || 0) > (prev.popularity || 0)) rows.set(key(k), { ...k, rank: k.ourRank ?? null });
    }
    // Tracked positions give today's place; a tracked term outside the keyword file joins with an unknown popularity.
    for (const r of a.ranks || []) {
      const hit = rows.get(key(r));
      if (hit) { hit.rank = r.cur; hit.source = r.source; if (hit.offTopic == null) hit.offTopic = r.offTopic; continue; }
      if (r.source === 'keyword' || r.source === 'manual') rows.set(key(r), { term: r.term, country: r.country, source: r.source, rank: r.cur, popularity: null, offTopic: r.offTopic, unknown: r.unknown, startsWith: null, top1Ratings: null });
    }
    const items = [], dropped = [];
    for (const r of rows.values()) {
      const why = kwCheck(a, r);
      if (why) { dropped.push({ term: r.term, country: r.country, reason: why }); continue; }
      if (r.rank > 0 && r.rank <= 3) { dropped.push({ term: r.term, country: r.country, reason: `déjà n° ${r.rank}` }); continue; }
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
      const country = F.region(r.country), t = `« ${r.term} »`;
      const nameIdea = `${r.term.charAt(0).toUpperCase()}${r.term.slice(1)}: ${brand}`;
      const action = {
        launch: `Prévoyez ${t} au début du nom pour la sortie (${country}).`,
        name: `Mettez ${t} au début du nom (${country}) : « ${nameIdea} »${nameIdea.length > 30 ? ', à raccourcir sous 30 caractères' : ''}.`,
        subtitle: `Ajoutez ${t} au sous-titre (${country}), sans répéter les mots déjà dans le nom${inKeywords ? ' ; il est déjà dans le champ mots-clés, ce qui ne suffit pas' : ''}.`,
        keywords: `Ajoutez les mots de ${t} au champ mots-clés (${country}), séparés par des virgules, sans répéter ceux du nom.`,
      }[where];
      const place = !a.live ? 'app pas encore en vente' : r.rank > 0 ? `vous êtes n° ${F.nf(r.rank)}` : r.rank === 0 ? `vous êtes hors top ${F.nf(depth)}` : 'position pas encore relevée';
      const crowd = r.startsWith == null ? 'concurrence pas encore mesurée' : r.startsWith ? `${F.nf(r.startsWith)} app${r.startsWith > 1 ? 's' : ''} du top ${r.startsWith > 1 ? 'commencent leur' : 'commence son'} nom par ce terme` : 'aucune app du top ne commence son nom par ce terme';
      items.push({
        appId: a.id, app: a.name, lever: 'kw-opp', view: 'keywords', impact: GAIN_IMPACT[gain], level: LEVEL[GAIN_IMPACT[gain]],
        term: r.term, country: r.country, rank: r.rank ?? null, popularity: r.popularity ?? null, startsWith: r.startsWith ?? null,
        top1Name: r.top1Name ?? null, top1Ratings: r.top1Ratings ?? null, verdict: r.verdict ?? null, where, score, gainLabel: gain, gain: null,
        title: `Mot-clé à travailler : ${r.term} (${country})`,
        evidence: `${country} : popularité ${r.popularity != null ? `${F.nf(r.popularity)} sur 100` : 'inconnue'}, ${crowd}${r.top1Ratings != null ? `, la première a ${F.nf(r.top1Ratings)} ${pl(r.top1Ratings, 'note', 'notes')}` : ''}, ${place}`,
        action,
      });
    }
    items.sort((x, y) => y.score - x.score || (y.popularity || 0) - (x.popularity || 0));
    return { items, dropped };
  }

  // data: { apps: [{ id, name, model, live, ratings, cur, prev, prevCovered, countries, downloads7, sources, pages, pageImpressions, kw, ranks, only, listings }],
  //         analytics (Apple's Analytics reports have arrived), depth (how deep positions are looked up), bench, fmt }
  // Returns { items (all opportunities, biggest first), apps: [{ appId, app, items, note }] (biggest best opportunity first) }.
  function compute(data) {
    const F = { ...DEF_FMT, ...(data.fmt || {}) };
    const B = data.bench || BENCH;
    const depth = data.depth || 200;
    const range = (k) => `repère ${F.pct(B[k][0], 0)} à ${F.pct(B[k][1], 0)}`;
    const out = [];

    for (const a of data.apps || []) {
      const c = a.cur || {}, p = a.prev || {};
      const n = (k, o = c) => o[k] || 0;
      const subs = a.model === 'Abonnement', paid = a.model !== 'Gratuite';
      const items = [];
      const add = (lever, impact, title, evidence, action, view, gain = null, tone = null) => {
        const g = gain && gain.value >= 1 ? gain : null;
        items.push({ appId: a.id, app: a.name, lever, impact, level: tone === 'good' ? 'good' : LEVEL[impact], title, evidence, action, gain: g, view,
          score: WEIGHT[impact] * 1e6 + (g ? Math.min(g.value * (UNIT_WEIGHT[g.unit] || 1), 9e5) : 0) - (tone === 'good' ? 1 : 0) });
      };

      // ----- funnel, against the benchmarks -----
      const tap = div(n('pageViews'), n('impressions')), page = div(n('downloads'), n('pageViews')), trial = div(n('trials'), n('downloads')), paidRate = div(n('conversions'), n('trials'));
      if (data.analytics && n('impressions') >= MIN.impressions && tap < B.tap[0]) {
        const target = n('impressions') * B.tap[0], extra = target - n('pageViews');
        const known = n('pageViews') >= 30 && page != null && page <= 1;
        add('funnel-tap', tap < B.tap[0] * 0.6 ? 'high' : 'medium', 'Peu de clics depuis la recherche',
          `${F.nf(n('impressions'))} impressions, ${F.nf(n('pageViews'))} ${pl(n('pageViews'), 'vue', 'vues')} de fiche : ${F.pct(tap)}, ${range('tap')}`,
          'Testez une nouvelle icône, un nom qui commence par le mot recherché et une première capture plus parlante.', 'acquisition',
          known ? { value: Math.round(extra * page), unit: 'téléchargements', when: `si ${F.pct(B.tap[0], 0)} des impressions ouvrent la fiche`,
            how: `${F.nf(n('impressions'))} impressions × ${F.pct(B.tap[0], 0)} = ${F.nf(Math.round(target))} vues de fiche, soit ${F.nf(Math.round(extra))} de plus ; × ${F.pct(page)} de téléchargement actuel sur la fiche.` } : null);
      }
      if (data.analytics && n('pageViews') >= MIN.pageViews && page < B.page[0]) {
        const target = n('pageViews') * B.page[0];
        add('funnel-page', page < B.page[0] * 0.6 ? 'high' : 'medium', 'Fiche qui convertit peu',
          `${F.nf(n('pageViews'))} vues de fiche, ${F.nf(n('downloads'))} ${pl(n('downloads'), 'téléchargement', 'téléchargements')} : ${F.pct(page)}, ${range('page')}`,
          'Refaites les trois premières captures et le sous-titre : le bénéfice doit se lire dès la première image.', 'store',
          { value: Math.round(target - n('downloads')), unit: 'téléchargements', when: `si la fiche atteint ${F.pct(B.page[0], 0)}`,
            how: `${F.nf(n('pageViews'))} vues de fiche × ${F.pct(B.page[0], 0)} = ${F.nf(Math.round(target))} téléchargements, moins les ${F.nf(n('downloads'))} actuels.` });
      }
      if (subs && n('downloads') >= MIN.downloads && trial < B.trial[0]) {
        const target = n('downloads') * B.trial[0];
        add('funnel-trial', trial < B.trial[0] * 0.5 ? 'high' : 'medium', n('trials') ? 'Peu d’essais lancés' : 'Aucun essai lancé',
          `${F.nf(n('downloads'))} téléchargements, ${n('trials') ? F.nf(n('trials')) : 'aucun'} ${pl(n('trials'), 'essai', 'essais')} : ${F.pct(trial)}, ${range('trial')}`,
          'Montrez l’offre juste après le premier moment utile dans l’app, avec l’essai gratuit en bouton principal.', 'revenue',
          { value: Math.round(target - n('trials')), unit: 'essais', when: `si ${F.pct(B.trial[0], 0)} des téléchargements lancent un essai`,
            how: `${F.nf(n('downloads'))} téléchargements × ${F.pct(B.trial[0], 0)} = ${F.nf(Math.round(target))} essais, moins ${n('trials') ? `les ${F.nf(n('trials'))} actuels` : 'zéro aujourd’hui'}.` });
      }
      if (subs && n('trials') >= MIN.trials && paidRate < B.paid[0]) {
        const target = n('trials') * B.paid[0];
        add('funnel-paid', paidRate < B.paid[0] * 0.5 ? 'high' : 'medium', 'Essais qui ne deviennent pas payants',
          `${F.nf(n('trials'))} essais, ${n('conversions') ? F.nf(n('conversions')) : 'aucun'} devenu${n('conversions') > 1 ? 's' : ''} payant${n('conversions') > 1 ? 's' : ''} : ${F.pct(paidRate)}, ${range('paid')}`,
          'Rappelez la fin de l’essai la veille, avec ce que la personne a déjà fait dans l’app, et vérifiez le prix affiché.', 'revenue',
          { value: Math.round(target - n('conversions')), unit: 'abonnements payants', when: `si ${F.pct(B.paid[0], 0)} des essais deviennent payants`,
            how: `${F.nf(n('trials'))} essais × ${F.pct(B.paid[0], 0)} = ${F.nf(Math.round(target))} abonnements payants, moins les ${F.nf(n('conversions'))} actuels.` });
      } else if (subs && n('trials') >= MIN.trialsForCancels && n('cancels') >= n('trials') * 0.5) {
        add('cancels', 'watch', 'Beaucoup de résiliations',
          `${F.nf(n('cancels'))} résiliations pour ${F.nf(n('trials'))} essais lancés`,
          'Regardez ce que les personnes en essai ont utilisé avant de partir et renforcez leur premier jour.', 'revenue');
      }

      // ----- countries -----
      const countries = (a.countries || []).filter((x) => x.cc && x.cc !== 'ZZ' && (!a.only?.length || a.only.includes(x.cc)));
      if (paid && n('trials') + n('conversions') + n('revenue') > 0) {
        for (const x of countries.filter((x) => x.downloads >= MIN.countryDownloads && !x.trials && !x.revenue && !x.conversions).sort((u, v) => v.downloads - u.downloads).slice(0, 2)) {
          const target = x.downloads * B.trial[0];
          add('country-silent', 'medium', `Marché sans ${subs ? 'essai ni ' : ''}revenu : ${F.region(x.cc)}`,
            `${F.region(x.cc)} : ${F.nf(x.downloads)} téléchargements, ${subs ? 'aucun essai, ' : ''}aucun revenu`,
            'Vérifiez que l’offre et la fiche sont dans la langue de ce pays et que le prix y est adapté.', 'countries',
            subs ? { value: Math.round(target), unit: 'essais', when: `si ce pays atteint ${F.pct(B.trial[0], 0)} d’essais`, how: `${F.nf(x.downloads)} téléchargements × ${F.pct(B.trial[0], 0)} = ${F.nf(Math.round(target))} essais.` } : null);
        }
      }
      if (data.analytics && n('impressions') >= MIN.impressions && page != null) {
        const topImp = Math.max(0, ...countries.map((x) => x.impressions || 0));
        const best = countries.filter((x) => x.pageViews >= MIN.countryPageViews && x.downloads / x.pageViews >= B.page[1] && x.downloads / x.pageViews >= page * 1.3
          && x.impressions < n('impressions') * 0.15 && x.impressions < topImp).sort((u, v) => v.downloads - u.downloads)[0];
        if (best) {
          const rate = best.downloads / best.pageViews;
          add('country-promising', best.downloads >= MIN.countryDownloads ? 'medium' : 'watch', `Pays qui convertit bien, peu exposé : ${F.region(best.cc)}`,
            `${F.region(best.cc)} : ${F.nf(best.pageViews)} vues de fiche, ${F.nf(best.downloads)} téléchargements${rate <= 1 ? ` (${F.pct(rate, 0)}, contre ${F.pct(page, 0)} en moyenne)` : ''}, mais ${F.pct(best.impressions / n('impressions'), 0)} de vos impressions`,
            'Traduisez la fiche pour ce pays, ou visez-le avec une page personnalisée et des mots-clés locaux.', 'countries');
        }
      }

      // ----- ratings (US and France) -----
      const stores = Object.entries(a.ratings || {}).map(([cc, r]) => ({ cc: cc.toUpperCase(), rating: r?.rating || 0, count: r?.count || 0 })).filter((x) => !a.only?.length || a.only.includes(x.cc));
      if (a.live && stores.length) {
        const low = stores.filter((s) => s.count >= MIN.ratingsToJudge && s.rating < 4.5).sort((u, v) => u.rating - v.rating)[0];
        const most = Math.max(...stores.map((s) => s.count));
        if (low) add('rating-low', low.rating < 4 ? 'high' : 'medium', 'Note à remonter',
          `${F.dec(low.rating)} sur 5 avec ${F.nf(low.count)} notes (${F.region(low.cc)})`,
          'Répondez aux avis négatifs, corrigez ce qu’ils citent, puis demandez la note après un moment réussi dans l’app.', 'store');
        else if (most < MIN.ratings && n('downloads') >= MIN.downloads) add('rating-few', 'medium', 'Trop peu de notes pour rassurer',
          `${stores.map((s) => `${s.count ? F.nf(s.count) : 'aucune'} ${pl(s.count, 'note', 'notes')} (${F.region(s.cc)})`).join(', ')} ; ${F.nf(n('downloads'))} téléchargements sur la période`,
          'Demandez la note avec la fenêtre d’Apple après un moment réussi dans l’app, jamais au premier lancement.', 'store');
      }

      // ----- custom product pages -----
      if (a.live && a.pages?.length) {
        const drafts = a.pages.filter((x) => !x.live && x.state === 'PREPARE_FOR_SUBMISSION').length;
        if (drafts) add('pages-draft', 'medium', `Page${pl(drafts, '', 's')} personnalisée${pl(drafts, '', 's')} jamais soumise${pl(drafts, '', 's')}`,
          `${F.nf(drafts)} page${pl(drafts, '', 's')} en brouillon : ${pl(drafts, 'elle ne s’affiche', 'elles ne s’affichent')} nulle part`,
          `Soumettez-${pl(drafts, 'la', 'les')} à Apple avec la prochaine version.`, 'store');
        // A live page with no impression at all in the days Apple has published (pageImpressions is null when fewer than
        // 14 days are covered). Apple drops every report row under 5 and shows a page's results only from 5 first-time
        // downloads, so "no figure" means the page gets almost no traffic, not that it converts badly.
        const idleNames = a.pageImpressions ? a.pages.filter((x) => x.live && !a.pageImpressions[x.name]).map((x) => x.name) : [];
        const idle = idleNames.length;
        if (idle) {
          const w = a.pageWindow;
          const q = idleNames.slice(0, 3).map((n) => `« ${n} »`);
          const shown = idle > 3 ? `${q.join(', ')} et ${F.nf(idle - 3)} autre${pl(idle - 3, '', 's')}` : q.length > 1 ? `${q.slice(0, -1).join(', ')} et ${q.at(-1)}` : q[0];
          add('pages-idle', idle >= 3 ? 'medium' : 'watch', `Page${pl(idle, '', 's')} personnalisée${pl(idle, '', 's')} sans trafic`,
            `${F.nf(idle)} page${pl(idle, '', 's')} en ligne sur ${F.nf(a.pages.filter((x) => x.live).length)} sans aucune impression publiée par Apple${w ? ` sur ${F.nf(w.days)} jours` : ''} : ${shown}. Apple ne publie rien sous 5 par pays et par jour, ni de résultat avant 5 premiers téléchargements`,
            `Associez ${pl(idle, 'cette page', 'ces pages')} à des mots-clés précis dans App Store Connect (onglet de la page, « Keywords ») ou à une campagne Apple Ads, ou partagez ${pl(idle, 'son', 'leur')} lien ; sinon, ${pl(idle, 'retirez-la si elle répète', 'regroupez ou retirez celles qui répètent')} la fiche par défaut.`, 'store');
        }
      }

      // ----- retention and stability -----
      if (n('installs') >= MIN.installs && n('deletions') / n('installs') > 0.4) add('retention', 'medium', 'Beaucoup de suppressions',
        `${F.nf(n('installs'))} installations, ${F.nf(n('deletions'))} suppressions : ${F.pct(n('deletions') / n('installs'), 0)}`,
        'Revoyez le premier lancement : la première minute doit montrer à quoi sert l’app.', 'engagement');
      if (n('sessions') >= MIN.sessions && n('crashes') >= MIN.crashes && n('crashes') / n('sessions') > 0.01) add('stability', 'high', 'Plantages à corriger',
        `${F.nf(n('crashes'))} plantages pour ${F.nf(n('sessions'))} sessions : ${F.pct(n('crashes') / n('sessions'))}`,
        'Corrigez-les avant toute campagne : un plantage au premier lancement fait perdre la personne.', 'engagement');

      // ----- a free app with an audience -----
      if (!paid && n('downloads') >= MIN.freeDownloads) add('free-audience', 'watch', 'Audience gratuite à orienter',
        `App gratuite, ${F.nf(n('downloads'))} téléchargements sur la période`,
        'Présentez vos apps payantes dans l’app et sur sa fiche.', 'revenue');

      // ----- momentum against the period before (only when that period is fully covered by the app's history) -----
      const cd = n('downloads'), pd = n('downloads', p);
      if (a.prevCovered && pd >= MIN.prevDownloads && Math.max(cd, pd) >= MIN.downloads) {
        const moved = (a.sources || []).map((s) => ({ name: s.name, d: (s.cur || 0) - (s.prev || 0) })).filter((s) => s.name);
        const prevTotal = (a.sources || []).reduce((t, s) => t + (s.prev || 0), 0);
        if (cd > pd * 1.3) {
          const top = prevTotal > 0 ? moved.sort((u, v) => v.d - u.d)[0] : null;
          add('momentum-up', 'medium', 'Téléchargements en hausse',
            `${F.nf(cd)} téléchargements contre ${F.nf(pd)} sur la période d’avant : +${F.pct(cd / pd - 1, 0)}${top && top.d >= 5 ? `. La hausse vient surtout de « ${top.name} » (+${F.nf(top.d)})` : ''}`,
            'Trouvez ce qui a changé (source, pays, mot-clé) et renforcez-le tant que ça monte.', 'acquisition', null, 'good');
        } else if (pd >= MIN.downloads && cd < pd * 0.7) {
          const top = prevTotal > 0 ? moved.sort((u, v) => u.d - v.d)[0] : null;
          add('momentum-down', 'medium', 'Téléchargements en baisse',
            `${F.nf(cd)} téléchargements contre ${F.nf(pd)} sur la période d’avant : −${F.pct(1 - cd / pd, 0)}${top && top.d <= -5 ? `. Le recul vient surtout de « ${top.name} » (−${F.nf(-top.d)})` : ''}`,
            'Vérifiez la position de vos mots-clés et la source qui recule.', 'acquisition');
        }
      }

      // ----- keywords: the best open terms, from the same checks as the keyword list (keywordOpps) -----
      // One item per term (its best country), the other countries named after it; only winnable terms (0 to 2 names start with it, #1 under 5,000 ratings).
      const open = keywordOpps(a, { fmt: F, depth }).items.filter((x) => x.popularity != null && !(x.rank > 0 && x.rank <= 10) && (x.verdict === 'Cible' || (x.startsWith != null && x.startsWith <= 2))
        && x.top1Ratings != null && x.top1Ratings < MIN.top1Ratings); // winnable: the #1 app is not a giant
      const terms = [...new Set(open.map((x) => fold(x.term)))].slice(0, 2);
      for (const t of terms) {
        const [k, ...more] = open.filter((x) => fold(x.term) === t);
        add('kw-target', (k.popularity || 0) >= MIN.popularity ? 'medium' : 'watch', `Mot-clé à prendre : ${k.term}`,
          `${k.evidence}${more.length ? `. Aussi : ${more.slice(0, 3).map((m) => `${F.region(m.country)} (${F.nf(m.popularity)})`).join(', ')}` : ''}`, k.action, 'keywords');
      }
      // ----- tracked positions: just outside the first ten, and places lost in seven days -----
      const pos = (v) => (v > 0 ? `n° ${F.nf(v)}` : `hors top ${F.nf(depth)}`);
      const ranks = a.ranks || [];
      // A term already in that country's name or subtitle, off topic, or in a country the app does not serve is not advice.
      const near = ranks.filter((x) => x.cur >= 11 && x.cur <= 30 && !kwCheck(a, { ...x, verdict: null, startsWith: null, top1Ratings: null })).sort((u, v) => u.cur - v.cur);
      if (near.length) add('rank-near', 'medium', near.length > 1 ? `${F.nf(near.length)} termes aux portes du top 10` : 'Un terme aux portes du top 10',
        `${near.slice(0, 3).map((x) => `« ${x.term} » ${pos(x.cur)} (${F.region(x.country)})`).join(' ; ')}${near.length > 3 ? ` ; et ${F.nf(near.length - 3)} ${pl(near.length - 3, 'autre', 'autres')}` : ''}`,
        `Reprenez ${pl(near.length, 'ce terme', 'ces termes')} dans le sous-titre ou le champ mots-clés du pays : quelques places suffisent pour être vu.`, 'keywords');
      // Smoothed positions when the page gives them (median of 3 days), so a one-day swing is not a lost position.
      const sm = (x) => (x.curMed != null && x.weekAgoMed != null ? { ...x, cur: x.curMed, weekAgo: x.weekAgoMed, change: (x.weekAgoMed || 201) - (x.curMed || 201) } : x);
      const fell = ranks.map(sm).filter((x) => (!a.only?.length || a.only.includes(x.country)) && x.weekAgo > 0 && x.weekAgo <= 50 && x.change != null && x.change <= -5);
      // Terms that swing back and forth are marked « instable » and listed after the steady ones.
      const shaky = (x) => jumpy(x.ranks, depth);
      const lost = fell.sort((u, v) => shaky(u) - shaky(v) || u.weekAgo - v.weekAgo);
      const noisy = lost.filter(shaky);
      // Places follow downloads: a country with no download in 7 days loses them without any fault in the listing.
      const dl7 = a.downloads7 || null;
      const none = (x) => !!dl7 && !(dl7[x.country] > 0);
      if (lost.length) {
        const shown = lost.slice(0, 3);
        const allNone = lost.every(none);
        add('rank-lost', lost.some((x) => x.weekAgo <= 10 && !shaky(x)) ? 'medium' : 'watch', lost.length > 1 ? `${F.nf(lost.length)} positions en recul sur 7 jours` : 'Une position en recul sur 7 jours',
          `${shown.map((x) => `« ${x.term} » (${F.region(x.country)}) : ${pos(x.weekAgo)} → ${pos(x.cur)}${none(x) ? ', 0 téléchargement dans ce pays en 7 jours' : ''}${shaky(x) ? ' (instable)' : ''}`).join(' ; ')}${lost.length > 3 ? ` ; et ${F.nf(lost.length - 3)} ${pl(lost.length - 3, 'autre', 'autres')}` : ''}${noisy.length ? `. Dont ${F.nf(noisy.length)} ${pl(noisy.length, 'terme instable', 'termes instables')} (position qui fait le yo-yo d’un jour à l’autre : à confirmer sur la courbe)` : ''}`,
          allNone
            ? 'Aucun téléchargement dans ces pays sur 7 jours : la position suit les téléchargements. Ne changez pas le nom ; il faut du volume (Apple Ads en correspondance exacte, liens, page personnalisée).'
            : 'Vérifiez que le terme est toujours dans le nom ou les mots-clés, et regardez qui est passé devant.', 'keywords');
      }

      items.sort((x, y) => y.score - x.score);
      // Nothing to say: one calm line, or what is missing to judge.
      let note = null;
      if (!items.length) {
        if (!a.live) note = 'Pas encore en vente : rien à mesurer pour l’instant.';
        else if (!n('impressions') && !n('downloads')) note = 'Aucune activité sur la période.';
        else if (n('impressions') < MIN.impressions && n('pageViews') < MIN.pageViews && n('downloads') < MIN.downloads)
          note = `Pas assez de volume pour juger : ${F.nf(n('impressions'))} ${pl(n('impressions'), 'impression', 'impressions')}, ${F.nf(n('pageViews'))} ${pl(n('pageViews'), 'vue', 'vues')} de fiche, ${F.nf(n('downloads'))} ${pl(n('downloads'), 'téléchargement', 'téléchargements')} (il en faut au moins ${F.nf(MIN.impressions)}, ${F.nf(MIN.pageViews)} et ${F.nf(MIN.downloads)}). Essayez une période plus longue.`;
        else note = 'Rien d’urgent sur la période.';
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
    'Vérifie d’abord le constat à la source (App Store Connect, fiche en ligne, code de l’app) : ces chiffres peuvent dater d’un ou deux jours.',
    'Propose le changement précis (texte exact, captures, mots-clés, écran ou réglage concerné), puis fais-le.',
    'Demande-moi avant tout changement de prix ou de ce que les clients paient, et avant toute soumission à Apple.',
    'Termine par ce que tu as changé, ce qui reste à décider de mon côté, et le chiffre à suivre pour mesurer l’effet, avec le délai.',
  ];
  function prompt(items, o = {}) {
    const list = [].concat(items || []).filter(Boolean);
    if (!list.length) return '';
    const nf = o.nf || DEF_FMT.nf, x0 = list[0], many = list.length > 1;
    const dot = (t) => { const s = String(t || '').trim(); return !s || /[.!?…]$/.test(s) ? s : `${s}.`; };
    const block = (x, i) => [
      `${many ? `${i + 1}. ` : 'Opportunité : '}${x.title}`,
      `Constat : ${dot(x.evidence)}`,
      `Conseil : ${dot(x.action)}`,
      x.gain ? `Gain estimé : environ +${nf(x.gain.value)} ${x.gain.unit} sur la période${x.gain.how ? ` (${String(x.gain.how).trim().replace(/[.]$/, '')})` : ''}.` : '',
    ].filter(Boolean).join('\n');
    return [
      `App : ${x0.app} (identifiant App Store ${x0.appId}).`,
      o.period ? `Période analysée : ${o.period}.` : '',
      '',
      many ? `${list.length} opportunités relevées, la plus importante d’abord :\n` : '',
      list.map(block).join('\n\n'),
      '',
      many ? 'Ta mission : traite ces opportunités dans cet ordre.' : 'Ta mission : traite cette opportunité.',
      ...RULES.map((r) => `- ${r}`),
    ].filter((l, i, a) => l !== '' || (a[i - 1] !== '' && i > 0)).join('\n');
  }

  globalThis.Opportunities = { compute, prompt, keywordOpps, kwCheck, brandOf, covered, jumpy, BENCH, MIN };
})();
