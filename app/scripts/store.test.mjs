// Tests for src/store/preview.ts (ported from the stats dashboard's storepreview.mjs). Apple is faked: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
const S = await import('../src/store/preview.ts');

const ver = (id, versionString, state, createdDate, locIds = []) => ({ id, attributes: { versionString, appStoreState: state, createdDate }, relationships: { appStoreVersionLocalizations: { data: locIds.map((x) => ({ id: x })) } } });
const info = (id, state, locIds = []) => ({ id, attributes: { state }, relationships: { appInfoLocalizations: { data: locIds.map((x) => ({ id: x })) } } });

test('storefronts: region of the locale, a table otherwise, never China', () => {
  assert.deepEqual(S.storefrontFor('fr-FR'), { cc: 'fr', lang: 'fr_fr' });
  assert.deepEqual(S.storefrontFor('ja'), { cc: 'jp', lang: 'ja_jp' });
  assert.deepEqual(S.storefrontFor('zh-Hans'), { cc: 'sg', lang: 'zh_cn' });
  assert.equal(S.storefrontFor('xx').cc, 'us');
});

test('versions: the live one the store reports, and the next one prepared after it', () => {
  const vs = [ver('1', '1.0', 'READY_FOR_SALE', '2026-01-01'), ver('2', '1.1', 'READY_FOR_SALE', '2026-02-01'), ver('3', '1.2', 'WAITING_FOR_REVIEW', '2026-03-01')];
  const { live, next } = S.pickVersions(vs, '1.1');
  assert.equal(live.id, '2'); assert.equal(next.id, '3');
  assert.equal(S.pickVersions([vs[0]], '1.0').next, null);
});

test('screenshots: the largest iPhone set, only Apple image hosts', () => {
  const answer = {
    data: [{ attributes: { screenshotDisplayType: 'APP_IPHONE_61' }, relationships: { appScreenshots: { data: [{ id: 'a' }] } } }, { attributes: { screenshotDisplayType: 'APP_IPHONE_67' }, relationships: { appScreenshots: { data: [{ id: 'b' }, { id: 'c' }] } } }],
    included: [
      { id: 'a', attributes: { imageAsset: { templateUrl: 'https://is1-ssl.mzstatic.com/x/{w}x{h}bb.{f}', width: 1170, height: 2532 } } },
      { id: 'b', attributes: { imageAsset: { templateUrl: 'https://is2-ssl.mzstatic.com/y/{w}x{h}bb.{f}', width: 1290, height: 2796 } } },
      { id: 'c', attributes: { imageAsset: { templateUrl: 'https://evil.example.com/{w}x{h}.{f}', width: 1290, height: 2796 } } },
    ],
  };
  assert.deepEqual(S.iphoneShots(answer), ['https://is2-ssl.mzstatic.com/y/460x997bb.jpg']);
});

test('preview: languages from App Store Connect, the live listing per storefront, the next version; App Store Connect answers cached per connection', async () => {
  const asc = { '/v1/apps/100/appInfos': { data: [info('i1', 'READY_FOR_DISTRIBUTION', ['il1', 'il2'])], included: [
    { id: 'il1', attributes: { locale: 'en-US', name: 'Jotly', subtitle: 'Notes that stay' } }, { id: 'il2', attributes: { locale: 'fr-FR', name: 'Jotly', subtitle: 'Des notes' } }] },
    '/v1/apps/100/appStoreVersions': { data: [ver('v1', '2.0', 'READY_FOR_SALE', '2026-01-01', ['vl1']), ver('v2', '2.1', 'PREPARE_FOR_SUBMISSION', '2026-03-01', ['vl2', 'vl3'])], included: [
      { id: 'vl1', attributes: { locale: 'en-US', promotionalText: 'Now faster' } }, { id: 'vl2', attributes: { locale: 'en-US', whatsNew: 'Folders', description: 'Jotly 2.1' } }, { id: 'vl3', attributes: { locale: 'fr-FR', whatsNew: 'Dossiers' } }] },
  };
  const calls = [];
  const io = (key) => ({ key, asc: async (p) => { calls.push(`${key} ${p.split('?')[0]}`); const k = Object.keys(asc).find((x) => p.startsWith(x)); return k ? asc[k] : { data: [], included: [] }; } });
  const fetchImpl = async (url) => {
    const u = new URL(url);
    return new Response(JSON.stringify({ results: [{ trackName: 'Jotly', version: '2.0', languageCodesISO2A: ['EN', 'FR'], artworkUrl512: 'https://is1-ssl.mzstatic.com/icon.png', screenshotUrls: ['https://is1-ssl.mzstatic.com/s/392x696bb.jpg'], trackViewUrl: `https://apps.apple.com/${u.searchParams.get('country')}/app/id100` }] }), { status: 200 });
  };
  const store = S.createStorePreview({ fetchImpl });
  const list = await store.preview(io('c1'), '100', '');
  assert.deepEqual(list.locales.map((l) => [l.locale, l.cc, l.live, l.next]), [['en-US', 'us', true, true], ['fr-FR', 'fr', false, true]]);
  assert.equal(list.liveVersion, '2.0'); assert.equal(list.nextVersion.version, '2.1');
  const en = await store.preview(io('c1'), '100', 'en-US');
  assert.equal(en.live.subtitle, 'Notes that stay'); assert.equal(en.live.promo, 'Now faster');
  assert.equal(en.live.shots[0], 'https://is1-ssl.mzstatic.com/s/460x0w.jpg');
  assert.equal(en.next.whatsNew, 'Folders');
  const fr = await store.preview(io('c1'), '100', 'fr-FR');
  assert.equal(fr.live, undefined, 'not live in French yet'); assert.equal(fr.next.whatsNew, 'Dossiers');
  assert.equal((await store.preview(io('c1'), '100', 'de-DE')).error, 'locale');
  const n = calls.length;
  await store.preview(io('c1'), '100', 'en-US');
  assert.equal(calls.length, n, 'same connection: cached');
  await store.preview(io('c2'), '100', 'en-US');
  assert.ok(calls.length > n, 'another connection asks with its own key');
});
