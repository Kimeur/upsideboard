// Tests for src/keywords/ads.ts and popularity.ts: the Apple Ads client, an app's niche read from its own listing,
// and the daily terms to aim for. Apple is faked: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createPublicKey, verify } from 'node:crypto';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[cm]?[jt]s$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const A = await import('../src/keywords/ads.ts');
const P = await import('../src/keywords/popularity.ts');
const L = await import('../src/keywords/lookup.ts');

const IDS = { clientId: 'SEARCHADS.00000000-0000-0000-0000-000000000001', teamId: 'SEARCHADS.00000000-0000-0000-0000-000000000001', keyId: '00000000-0000-0000-0000-000000000002' };

test('key pair: the private half reads back, the public half verifies its signatures; junk is refused', () => {
  const pair = A.newKeyPair();
  assert.match(pair.publicKey, /BEGIN PUBLIC KEY/);
  assert.ok(A.readPrivateKey(pair.privateKey));
  assert.ok(A.readPrivateKey(pair.privateKey.replace(/\n/g, '\\n')), 'a key pasted with literal \\n');
  assert.equal(A.readPrivateKey('hello'), null);
  assert.equal(A.readPrivateKey('-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----'), null);
});

test('client: ES256 client secret, token reused, account header only when asked', async () => {
  const pair = A.newKeyPair();
  const seen = [];
  const fake = async (url, init) => {
    seen.push({ url, headers: init?.headers ?? {} });
    if (url.startsWith('https://appleid.apple.com/')) {
      const secret = new URL(url).searchParams.get('client_secret');
      const [h, b, s] = secret.split('.');
      const head = JSON.parse(Buffer.from(h, 'base64url')), body = JSON.parse(Buffer.from(b, 'base64url'));
      assert.equal(head.alg, 'ES256'); assert.equal(head.kid, IDS.keyId);
      assert.equal(body.iss, IDS.teamId); assert.equal(body.sub, IDS.clientId); assert.equal(body.aud, 'https://appleid.apple.com');
      assert.ok(verify('sha256', Buffer.from(`${h}.${b}`), { key: createPublicKey(pair.publicKey), dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
      return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), { status: 200 });
    }
    if (url.endsWith('/acls')) return new Response(JSON.stringify({ result: { acls: [{ roles: ['API Read Only'], adAccount: { id: 42, name: 'Shop', orgId: 42 } }] } }), { status: 200 });
    return new Response('{"result":[]}', { status: 200 });
  };
  const c = new A.AdsClient({ ...IDS, privateKey: pair.privateKey }, fake);
  assert.deepEqual(await c.accounts(), [{ id: '42', name: 'Shop' }]);
  const withAccount = new A.AdsClient({ ...IDS, privateKey: pair.privateKey, accountId: '42' }, fake);
  await withAccount.call('POST', 'suggestions/keywords/query', {});
  await withAccount.call('POST', 'suggestions/keywords/query', {});
  assert.equal(seen.filter((x) => x.url.startsWith('https://appleid')).length, 1, 'later calls of the same key reuse the token accounts() fetched');
  // Same ids, another private key: never served the first key's token.
  const other = new A.AdsClient({ ...IDS, privateKey: A.newKeyPair().privateKey, accountId: '42' }, async (url) => {
    if (url.startsWith('https://appleid.apple.com/')) return new Response('{"error":"invalid_client"}', { status: 401 });
    return new Response('{"result":[]}', { status: 200 });
  });
  await assert.rejects(other.call('POST', 'suggestions/keywords/query', {}), (e) => e.status === 401);
  assert.equal(seen.find((x) => x.url.endsWith('/acls')).headers['X-AP-Context'], undefined);
  assert.equal(seen.at(-1).headers['X-AP-Context'], 'adAccountId=42');

  const refused = new A.AdsClient({ ...IDS, keyId: '00000000-0000-0000-0000-000000000009', privateKey: pair.privateKey }, async () => new Response('{"error":"invalid_client"}', { status: 401 }));
  await assert.rejects(refused.accounts(), (e) => e instanceof A.AdsError && e.status === 401 && !/client_secret|eyJ/.test(e.message));
});

const tide = {
  id: '100', name: 'Tide Times: Jotly', brand: 'Jotly', categories: ['WEATHER', 'SPORTS'],
  listing: [
    { cc: 'US', live: true, primary: true, name: 'Tide Times: Jotly', subtitle: 'Tide charts for fishing', keywords: 'tides,surf,marine,moon' },
    { cc: 'FR', live: true, name: 'Horaires des marées', subtitle: 'Marées pour la pêche', keywords: 'marée,surf,lune' },
    { cc: 'DE', live: false, name: 'Gezeiten', subtitle: '', keywords: '' },
  ],
};

test('niche: genres from the categories, markets where the listing is live, words without brand or filler', () => {
  const n = P.nicheOf(tide);
  assert.deepEqual(n.genres, ['PRODUCTIVITY_UTILITIES', 'SPORTS']);
  assert.deepEqual(n.markets, ['US', 'FR']);
  for (const w of ['tide', 'times', 'charts', 'fishing', 'surf', 'marees', 'peche', 'lune']) assert.ok(n.vocab.has(w), w);
  for (const w of ['jotly', 'for', 'pour', 'des', 'la']) assert.ok(!n.vocab.has(w), w);
  assert.ok(P.matches('tide chart', n.vocab));
  assert.ok(P.matches('surfing tides', n.vocab), 'plural of a listing word');
  assert.ok(!P.matches('times', n.vocab), 'a vague word alone says nothing');
  assert.ok(P.matches('tide times', n.vocab));
  assert.equal(P.unknownWord('tide times', n.vocab), null);
  assert.ok(!P.matches('weather radar', n.vocab));
  assert.ok(!P.matches('meta ai', new Set(['ais', 'tide'])), 'a filler word never matches through a stem');
  assert.equal(P.unknownWord('tide chart boston', n.vocab), 'boston');
  assert.equal(P.unknownWord('tide charts for fishing', n.vocab), null);
  assert.deepEqual(P.nicheOf({ categories: [], listing: [] }), { genres: [], markets: [], vocab: new Set() });
});

test('niche: a word only counts in the storefront its language serves', () => {
  const app = { brand: 'Fold', listing: [
    { locale: 'en-US', cc: 'US', live: true, primary: true, name: 'Days Left Widget: Fold', subtitle: '', keywords: 'calendar' },
    { locale: 'es-ES', cc: 'ES', live: true, name: 'Cuenta atrás', subtitle: '', keywords: 'metas' },
    { locale: 'uk', cc: 'UA', live: true, name: 'Скільки днів до', subtitle: 'Віджет', keywords: 'до,час,година' },
  ] };
  const ua = P.vocabFor(app, 'UA');
  assert.ok(!P.matches('meta ai', ua) && P.matches('meta ai', P.vocabFor(app, 'ES')));
  assert.ok(P.matches('widget', ua), 'English counts next to the local language');
  assert.ok(!P.matches('сканер документов', ua), 'a short word inside another one is not a match');
  assert.ok(!P.matches('часы', ua));
  assert.ok(P.matches('віджети', ua), 'another ending of a listing word');
});

test('niche: unknown words are judged in every script', () => {
  const v = (keywords) => P.nicheOf({ listing: [{ name: '', subtitle: '', keywords }] }).vocab;
  assert.equal(P.unknownWord('виджет любви', v('виджет')), 'любви');
  assert.equal(P.unknownWord('виджеты бесплатно для айфона', v('виджет')), null);
  assert.ok(!P.matches('планшет', v('план')), 'plan is not tablet');
  assert.ok(!P.matches('حساب المعدل', v('مع,كلمة')));
  assert.equal(P.unknownWord('تحضيري المعلم', v('تحضير')), 'المعلم');
  assert.equal(P.unknownWord('구글캘린더', v('캘린더')), '구글캘린더');
  assert.equal(P.unknownWord('사진 편집', v('사진,정리')), '편집');
  assert.equal(P.unknownWord('사진정리 앱', v('사진,정리')), null);
  assert.equal(P.unknownWord('無料パズルゲーム', v('パズルゲーム')), null);
  assert.equal(P.unknownWord('オフラインゲーム', v('オフライン,パズルゲーム')), null, 'a word known inside a longer one');
  assert.equal(P.unknownWord('スマホ診断', v('スマホ,写真')), 'スマホ診断');
});

test('niche: Japanese voicing marks and Indic vowel signs make other words; short katakana words are compared whole', () => {
  const v = (keywords) => P.nicheOf({ listing: [{ name: '', subtitle: '', keywords }] }).vocab;
  const fish = v('釣り,バス,ゲーム');
  for (const t of ['パスワード', 'ワンタイムパスワード', 'ウイルスバスター', 'バスケットライブ', '詐欺バスター lite', 'ハス']) assert.ok(!P.matches(t, fish), t);
  assert.ok(P.matches('バス釣り', v('バス')) && P.matches('バス', fish) && P.matches('ﾊﾞｽ 釣果', fish), 'half-width letters too');
  assert.ok(P.matches('オフラインゲーム', fish), 'a longer katakana word still counts inside a compound');
  assert.equal(P.unknownWord('パスワード', fish), 'パスワード', 'written as it was typed');
  assert.ok(!P.matches('काल', v('कल')) && P.matches('मछली पकड़ना', v('मछली')));
  assert.ok(!P.matches('❤️ game', v('☀️ weather')), 'the invisible mark of an emoji is not a word');
  assert.equal(P.unknownWord('לוח שנה', v('לוח־שנה')), null, 'the Hebrew hyphen separates words');
  assert.ok(P.matches('peche', v('pêche')) && P.matches('ёлка', v('елка')), 'accents are still ignored');
});

test('verdicts follow the stats rules', () => {
  const c = (startsWith, name, ratings) => ({ startsWith, list: [{ name, ratings }] });
  assert.equal(P.verdict(null, 50, 'x'), 'Unknown');
  assert.equal(P.verdict(c(1, 'Tide Pro', 10), 50, 'tide pro'), 'Brand');
  assert.equal(P.verdict(c(1, 'Other', 10), 50, 'tide chart', 'boston'), 'To check');
  assert.equal(P.verdict(c(6, 'Other', 10), 50, 'tide chart'), 'Hard');
  assert.equal(P.verdict(c(0, 'Other', 200_000), 50, 'tide chart'), 'Hard');
  assert.equal(P.verdict(c(1, 'Other', 1_000), 40, 'tide chart'), 'Target');
  assert.equal(P.verdict(c(1, 'Other', 1_000), 10, 'tide chart'), 'Possible');
});

test('keyword targets: one popularity table per country and genre, terms of the niche only, best Target terms join the ranks', async () => {
  const calls = [];
  const ads = {
    call: async (method, path, body) => {
      const genre = body.filters.find((f) => f.field === 'genre').value, cc = body.filters[0].value;
      calls.push(`${cc}|${genre}|${body.pagination.offset}`);
      const rows = genre === 'SPORTS' && cc === 'US'
        ? [{ searchTerm: 'Tide Chart', rankInGenre: 3, searchPopularity1to100: 60 }, { searchTerm: 'football scores', rankInGenre: 1, searchPopularity1to100: 90 }, { searchTerm: 'tide chart boston', rankInGenre: 9, searchPopularity1to100: 30 }]
        : genre === 'PRODUCTIVITY_UTILITIES' && cc === 'US' ? [{ searchTerm: 'tide chart', rankInGenre: 20, searchPopularity1to100: 55 }] : [];
      return { result: { rows } };
    },
  };
  L._setFetch(async (url) => {
    const term = new URL(url).searchParams.get('term');
    const results = term === 'tide chart' ? [{ trackId: 7, trackName: 'Other', sellerName: 'S', userRatingCount: 900 }, { trackId: 100, trackName: 'Tide Times: Jotly', sellerName: 'S', userRatingCount: 50 }]
      : [{ trackId: 8, trackName: 'Boston Tides', sellerName: 'S', userRatingCount: 10 }];
    return new Response(JSON.stringify({ results }), { status: 200 });
  });
  const kw = await P.keywordTargets({ ads, account: '42', apps: [tide], gap: 1 });
  assert.equal(new Set(calls).size, calls.length, 'each table read once');
  assert.deepEqual(kw.rows.map((r) => [r.term, r.verdict, r.popularity, r.ourRank, r.genre]), [
    ['tide chart', 'Target', 60, 2, 'SPORTS'],
    ['tide chart boston', 'To check', 30, null, 'SPORTS'],
  ]);
  assert.equal(kw.rows[1].unknown, 'boston');
  assert.equal(kw.errors, 0);
  assert.deepEqual(P.targetTerms(kw), [{ appId: '100', app: 'Jotly', country: 'US', term: 'tide chart', source: 'keyword' }]);
  assert.deepEqual(P.targetTerms(null), []);
});

test('keyword targets: a pass past its deadline returns its progress; the next slice skips the markets already done', async () => {
  const ads = { call: async () => ({ result: { rows: [{ searchTerm: 'tide chart', rankInGenre: 3, searchPopularity1to100: 60 }] } }) };
  L._setFetch(async () => new Response(JSON.stringify({ results: [{ trackId: 7, trackName: 'Other', sellerName: 'S', userRatingCount: 900 }] }), { status: 200 }));
  const cut = await P.keywordTargets({ ads, account: '42', apps: [tide], gap: 1, deadline: Date.now() - 1 });
  assert.equal(cut.partial, true);
  assert.deepEqual(cut.progress.done, []);
  const whole = await P.keywordTargets({ ads, account: '42', apps: [tide], gap: 1, progress: cut.progress });
  assert.ok(!whole.partial);
  assert.ok(whole.rows.length > 0);
  const markets = [...new Set(whole.rows.map((r) => `${r.appId}|${r.country}`))];
  // Every market already done: nothing is fetched again, the carried rows come back as they were.
  const carried = await P.keywordTargets({ ads, account: '42', apps: [tide], gap: 1, progress: { rules: P.RULES, week: whole.week, done: markets, rows: [{ term: 'kept' }], errors: 0 } });
  assert.deepEqual(carried.rows, [{ term: 'kept' }]);
  // Another week: the progress is dropped and the pass starts over.
  const stale = await P.keywordTargets({ ads, account: '42', apps: [tide], gap: 1, progress: { week: { start: '2000-01-02' }, done: markets, rows: [{ term: 'old' }], errors: 0 } });
  assert.ok(!stale.rows.some((r) => r.term === 'old'));
});

test('popularity answers are cached per Apple Ads account, never shared between accounts', async () => {
  P._clearCache();
  let n = 0;
  const ads = { call: async () => { n++; return { result: { rows: [{ searchTerm: 'tide', genre: 'SPORTS', rankInGenre: 1, searchPopularity1to100: 70 }] } }; } };
  await P.popular(ads, '1', 'tide', 'US');
  await P.popular(ads, '1', 'tide', 'US');
  await P.popular(ads, '2', 'tide', 'US');
  assert.equal(n, 2);
  const e = await P.explorePopularity(ads, '1', 'tide', 'US', null);
  assert.equal(e.value, 70); assert.equal(e.source, 'popularity');
});

test('last full Sunday to Saturday week', () => {
  assert.deepEqual(P.lastWeek(new Date('2026-12-12T10:00:00Z')), { start: '2026-11-29', end: '2026-12-05' });
  assert.deepEqual(P.lastWeek(new Date('2026-12-13T10:00:00Z')), { start: '2026-12-06', end: '2026-12-12' });
});

test('the targets file carries the rules version the dashboard reads (>= 3), and an iTunes failure counts as an error', async () => {
  assert.ok(P.RULES >= 3);
  const ads = { call: async () => ({ result: { rows: [{ searchTerm: 'tide chart', rankInGenre: 1, searchPopularity1to100: 50 }] } }) };
  L._setFetch(async () => new Response('', { status: 503 }));
  const kw = await P.keywordTargets({ ads, account: '9', apps: [tide], gap: 1 });
  assert.ok(kw.errors > 0, 'the job keeps the last list when errors > 0');
  assert.equal(kw.rules, P.RULES);
});
