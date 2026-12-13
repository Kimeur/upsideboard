// Tests for src/connectors/play.ts (Google Play bulk reports, ported from the stats dashboard): parsing only, no network.
// node --experimental-strip-types --no-warnings --test scripts/play.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { generateKeyPairSync } from 'node:crypto';
import { decodeText, playFacts, csv, statsFile, packageMap, addStats, addSale, unzip, tables, PLAY_FEE, MAX_UNZIPPED, readCapped, bucketOf, parseServiceAccount, playFailure } from '../src/connectors/play.ts';

const utf16 = (s) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, 'utf16le')]);

// A one-file zip, the way Play ships its sales reports (deflated).
function zip(name, text) {
  const data = deflateRawSync(Buffer.from(text)), nm = Buffer.from(name);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt16LE(nm.length, 26);
  const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(data.length, 20); dir.writeUInt16LE(nm.length, 28); dir.writeUInt32LE(0, 42);
  const start = 30 + nm.length + data.length;
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + nm.length, 12); end.writeUInt32LE(start, 16);
  return Buffer.concat([local, nm, data, dir, nm, end]);
}

test('UTF-16 stats files decode and parse, quoted cells included', () => {
  const rows = csv(decodeText(utf16('Date,Package Name,Country,Daily User Installs\r\n2026-11-03,com.x.notes,"FR",4\r\n')));
  assert.deepEqual(rows, [{ Date: '2026-11-03', 'Package Name': 'com.x.notes', Country: 'FR', 'Daily User Installs': '4' }]);
  assert.equal(csv('a,b\n"x, ""y""",2\n')[0].a, 'x, "y"');
});

test('object names are read into kind, package, month and dimension', () => {
  assert.deepEqual(statsFile('stats/installs/installs_com.example.notes_202611_overview.csv'), { kind: 'installs', pkg: 'com.example.notes', month: '202611', dim: 'overview' });
  assert.deepEqual(statsFile('stats/store_performance/store_performance_com.a.app_202611_traffic_source.csv'), { kind: 'store_performance', pkg: 'com.a.app', month: '202611', dim: 'traffic_source' });
  assert.equal(statsFile('sales/salesreport_202611.zip'), null);
});

test('Play packages map to App Store apps by identifier, then by last part', () => {
  const apps = [{ id: '1', bundleId: 'com.example.app' }, { id: '2', bundleId: 'com.example.notes' }];
  assert.deepEqual(packageMap(apps, ['com.example.app', 'com.other.notes', 'com.x.unknown']), { 'com.example.app': '1', 'com.other.notes': '2' });
});

test('installs, store listing, crashes and ratings land in the right tables', () => {
  const { add, pack } = tables();
  const f = (name) => statsFile(name);
  addStats(f('stats/installs/installs_p_202611_overview.csv'), [{ Date: '2026-11-03', 'Daily User Installs': '5', 'Daily User Uninstalls': '1', 'Active Device Installs': '40' }], 'A', add);
  addStats(f('stats/installs/installs_p_202611_country.csv'), [{ Date: '2026-11-03', Country: 'fr', 'Daily User Installs': '5' }], 'A', add);
  addStats(f('stats/store_performance/store_performance_p_202611_country.csv'), [{ Date: '2026-11-03', 'Country/region': 'FR', 'Store listing visitors': '20', 'Store listing acquisitions': '4' }], 'A', add);
  addStats(f('stats/crashes/crashes_p_202611_overview.csv'), [{ Date: '2026-11-03', 'Daily Crashes': '2', 'Daily ANRs': '1' }, { Date: 'bad', 'Daily Crashes': '9' }], 'A', add);
  addStats(f('stats/crashes/crashes_p_202611_app_version.csv'), [{ Date: '2026-11-03', 'App Version Code': '17', 'Daily Crashes': '2', 'Daily ANRs': '1' }], 'A', add);
  addStats(f('stats/ratings/ratings_p_202611_overview.csv'), [{ Date: '2026-11-03', 'Daily Average Rating': '4.5' }, { Date: '2026-11-04', 'Daily Average Rating': 'NA' }], 'A', add);
  const out = pack('2026-01-01');
  const daily = Object.fromEntries(out.daily.cols.map((c, i) => [c, out.daily.rows[0][i]]));
  assert.deepEqual(daily, { date: '2026-11-03', app: 'A', pageViews: 20, acquisitions: 4, downloads: 5, installs: 5, deletions: 1, installedBase: 40, crashes: 2, anrs: 1, revenue: 0, purchases: 0, refunds: 0 });
  assert.deepEqual(out.byCountry.rows, [['2026-11-03', 'A', 'FR', 20, 5, 0]]);
  assert.deepEqual(out.byVersion.rows, [['2026-11-03', 'A', '17', 0, 2, 1]]);
  assert.deepEqual(out.ratings.rows, [['2026-11-03', 'A', 4.5]]);
  assert.equal(pack('2026-12-01').daily.rows.length, 0, 'days before the window are left out');
});

test('sales: developer share in EUR, refunds subtract, other statuses are ignored', () => {
  const { add, pack } = tables();
  const toEUR = (a, cur) => (cur === 'USD' ? a / 2 : a);
  const sale = (status, price) => ({ 'Order Charged Date': '2026-11-05', 'Financial Status': status, 'Product ID': 'com.p', 'SKU ID': 'pro_yearly', 'Item Price': price, 'Currency of Sale': 'USD', 'Country of Buyer': 'us' });
  for (const r of [sale('Charged', '20.00'), sale('Refund', '20.00'), sale('Charged', '10.00'), sale('Pending', '99'), { ...sale('Charged', '5'), 'Product ID': 'com.other' }]) addSale(r, { 'com.p': 'A' }, toEUR, add);
  const out = pack('2026-01-01');
  const i = out.daily.cols;
  const row = out.daily.rows[0];
  assert.equal(row[i.indexOf('revenue')], Math.round(10 / 2 * PLAY_FEE * 10000) / 10000);
  assert.equal(row[i.indexOf('purchases')], 2);
  assert.equal(row[i.indexOf('refunds')], 1);
  assert.deepEqual(out.byCountry.rows.map((r) => r[2]), ['US']);
});

test('a deflated zip unpacks to its CSV', () => {
  const files = unzip(zip('salesreport_202611.csv', 'Order Number,Financial Status\nGPA.1,Charged\n'));
  assert.deepEqual(Object.keys(files), ['salesreport_202611.csv']);
  assert.equal(csv(decodeText(files['salesreport_202611.csv']))[0]['Financial Status'], 'Charged');
});

test('bucket ids: the Play Console URI or the bare id, nothing else', () => {
  assert.equal(bucketOf('gs://pubsite_prod_1234567890123456789/stats/'), 'pubsite_prod_1234567890123456789');
  assert.equal(bucketOf(' pubsite_prod_rev_01234567890123456789 '), 'pubsite_prod_rev_01234567890123456789');
  for (const bad of ['', 'my-bucket', 'pubsite_prod_123/../x', 'pubsite_prod_12345678901234567890123456789', 'evil.com/pubsite_prod_1234567890123456789']) assert.equal(bucketOf(bad), null, bad);
});

test('service account: only a Google service account key is accepted, and only its email and key are kept', () => {
  const ok = { type: 'service_account', client_email: 'reports@my-project.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n', token_uri: 'https://evil.example/token', project_id: 'p' };
  const kept = parseServiceAccount(JSON.stringify(ok));
  assert.deepEqual(kept, { type: 'service_account', client_email: ok.client_email, private_key: ok.private_key });
  // What is stored is read back by the sync with the same check.
  assert.deepEqual(parseServiceAccount(JSON.stringify(kept)), kept);
  assert.equal(parseServiceAccount('not json'), null);
  assert.equal(parseServiceAccount(JSON.stringify({ ...ok, type: 'authorized_user' })), null);
  assert.equal(parseServiceAccount(JSON.stringify({ ...ok, client_email: 'me@gmail.com' })), null);
  assert.equal(parseServiceAccount(JSON.stringify({ ...ok, private_key: 'x' })), null);
});

test('playFacts: one run against a fake Google, then a second run reads the cache and keeps the reviews', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sa = { client_email: 'r@p.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
  const B = 'pubsite_prod_1234567890123456789';
  const month = new Date().toISOString().slice(0, 7).replace('-', '');
  const day = `${month.slice(0, 4)}-${month.slice(4)}-01`;
  const obj = `stats/installs/installs_com.b.notes_${month}_overview.csv`;
  const calls = [];
  let reviewId = 'r1';
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url); calls.push(u);
    const json = (j) => ({ ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) });
    if (u.startsWith('https://oauth2.googleapis.com/token')) return json({ access_token: 't' });
    if (u.includes('apps:search')) return json({ apps: [{ packageName: 'com.b.notes' }, { packageName: 'com.z.other' }] });
    if (u.includes('MetricSet:query')) return json({ rows: [] });
    if (u.startsWith(`https://storage.googleapis.com/storage/v1/b/${B}/o?prefix=stats%2Finstalls%2F`)) return json({ items: [{ name: obj, generation: '7' }] });
    if (u.startsWith(`https://storage.googleapis.com/storage/v1/b/${B}/o?`)) return json({ items: [] });
    if (u.startsWith(`https://storage.googleapis.com/storage/v1/b/${B}/o/`)) {
      const buf = utf16(`Date,Package Name,Daily User Installs,Daily User Uninstalls,Active Device Installs\r\n${day},com.b.notes,6,1,30\r\n`);
      return { ok: true, status: 200, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) };
    }
    if (u.includes('/reviews?')) return json({ reviews: [{ reviewId, comments: [{ userComment: { text: ' Nice ', starRating: 5, lastModified: { seconds: String(Math.floor(Date.now() / 1000)) } } }] }] });
    throw new Error(`unexpected ${u}`);
  };
  try {
    const rows = new Map();
    const cache = { get: async (k, key) => rows.get(`${k}|${key}`) ?? null, put: async (k, key, text) => { rows.set(`${k}|${key}`, text); } };
    const args = { apps: [{ id: '42', bundleId: 'com.a.notes' }], from: '2020-01-01', toEUR: (a) => a, sa, bucket: B, cache, log: () => {} };
    const one = await playFacts(args);
    assert.deepEqual(one.apps, { 'com.b.notes': '42' });
    assert.equal(one.status.stats, 'ok (1 files)');
    const d = Object.fromEntries(one.daily.cols.map((c, i) => [c, one.daily.rows[0][i]]));
    assert.equal(d.downloads, 6);
    assert.equal(d.installedBase, 30);
    assert.equal(one.reviews.length, 1);
    assert.equal(one.reviews[0].text, 'Nice');
    assert.ok(calls.every((u) => /^https:\/\/(oauth2|playdeveloperreporting|storage|androidpublisher)\.googleapis\.com\//.test(u)), 'Google hosts only');
    const downloads = () => calls.filter((u) => u.includes(`/o/`)).length;
    assert.equal(downloads(), 1);
    reviewId = 'r2';
    const two = await playFacts(args);
    assert.equal(downloads(), 1, 'same generation: read from the cache');
    assert.equal(two.daily.rows[0][two.daily.cols.indexOf('downloads')], 6);
    assert.equal(two.reviews.length, 2, 'reviews add up across runs');
  } finally {
    globalThis.fetch = real;
  }
});

test('a zip that unpacks past the cap is refused', () => {
  const big = zip('salesreport_202611.csv', 'a'.repeat(1024));
  assert.equal(unzip(big)['salesreport_202611.csv'].length, 1024);
  const bomb = zip('x.csv', '\0'.repeat(MAX_UNZIPPED + 1));
  assert.throws(() => unzip(bomb));
});

test('a streamed download stops as soon as it passes the cap', async () => {
  let pulled = 0;
  const body = new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(1000)); if (pulled > 100) c.close(); } });
  await assert.rejects(readCapped({ body }, 2500, 'x'), /too large/);
  assert.ok(pulled < 10, `read ${pulled} chunks`);
  const ok = await readCapped(new Response('hello'), 10);
  assert.equal(ok.toString(), 'hello');
});

test('playFailure: names the failed parts and the HTTP status only, null when all is well', () => {
  assert.equal(playFailure({ status: { apps: 'ok', stats: 'ok (3 files)', sales: 'ok (0 orders)', vitals: 'ok', reviews: 'ok' } }), null);
  const m = playFailure({ status: { apps: 'ok', stats: 'error 403', sales: 'error some text from Google with a token abc', vitals: 'ok' } });
  assert.match(m, /stats \(HTTP 403\), sales failed/);
  assert.doesNotMatch(m, /token|abc/);
  assert.match(playFailure(null), /Google Play could not be read/);
});
