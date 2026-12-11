// Tests for src/live/events.ts (RevenueCat webhook events, ported from the stats dashboard's live.mjs).
// node --experimental-strip-types --no-warnings --test scripts/live.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { trimEvent, kindOf, present, isProduction, hashSecret, secretMatches } from '../src/live/events.ts';

const NOW = Date.parse('2026-12-12T10:00:00Z');
const body = (e) => ({ api_version: '1.0', event: { id: 'ev1', type: 'INITIAL_PURCHASE', event_timestamp_ms: NOW - 60_000, product_id: 'com.example.notes.pro_yearly', store: 'APP_STORE', environment: 'PRODUCTION', country_code: 'FR', currency: 'EUR', price_in_purchased_currency: 9.99, price: 10.5, tax_percentage: 0.2, commission_percentage: 0.15, period_type: 'NORMAL', app_user_id: 'user-123', original_app_user_id: 'x', subscriber_attributes: { $email: { value: 'a@b.c' } }, ...e } });

test('only the fields the dashboard needs are kept: no user ids, no subscriber attributes', () => {
  const row = trimEvent(body({}), NOW);
  assert.deepEqual(Object.keys(row).sort(), ['commissionPct', 'country', 'currency', 'environment', 'eventAt', 'eventId', 'isTrialConversion', 'periodType', 'priceLocal', 'priceUsd', 'productId', 'store', 'taxPct', 'type']);
  assert.ok(!JSON.stringify(row).includes('a@b.c') && !JSON.stringify(row).includes('user-123'));
  assert.equal(row.eventAt.getTime(), NOW - 60_000);
});

test('not an event: null; a missing or far-future time becomes the arrival time', () => {
  assert.equal(trimEvent(null, NOW), null);
  assert.equal(trimEvent({ event: { type: 'TEST' } }, NOW), null);
  assert.equal(trimEvent(body({ event_timestamp_ms: undefined, purchased_at_ms: undefined }), NOW).eventAt.getTime(), NOW);
  assert.equal(trimEvent(body({ event_timestamp_ms: NOW + 10 * 864e5 }), NOW).eventAt.getTime(), NOW);
  assert.equal(trimEvent(body({ price: 'abc', is_trial_conversion: 'yes' }), NOW).priceUsd, null);
});

test('kinds: trials, conversions, renewals, refunds and the rest', () => {
  const k = (e) => kindOf(trimEvent(body(e), NOW));
  assert.equal(k({ period_type: 'TRIAL' }), 'trial');
  assert.equal(k({}), 'subscription');
  assert.equal(k({ type: 'RENEWAL', is_trial_conversion: true }), 'conversion');
  assert.equal(k({ type: 'RENEWAL', is_trial_conversion: false }), 'renewal');
  assert.equal(k({ type: 'NON_RENEWING_PURCHASE' }), 'purchase');
  assert.equal(k({ type: 'CANCELLATION', price: -10.5 }), 'refund');
  assert.equal(k({ type: 'CANCELLATION', price: 0, price_in_purchased_currency: 0 }), 'cancellation');
  assert.equal(k({ type: 'BILLING_ISSUE' }), 'billing');
  assert.equal(k({ type: 'PRODUCT_CHANGE' }), 'product_change');
});

test('amounts: developer share in euros, local price first, else USD; sandbox and test events are not production', () => {
  const fx = { EUR: 1, USD: 1.05 };
  const x = present(trimEvent(body({}), NOW), fx);
  assert.equal(x.eur, Math.round(9.99 * 0.8 * 0.85 * 100) / 100);
  assert.equal(x.kind, 'subscription');
  assert.equal(x.at, new Date(NOW - 60_000).toISOString());
  assert.equal(present(trimEvent(body({ currency: 'XXX' }), NOW), fx).eur, Math.round(10.5 / 1.05 * 0.8 * 0.85 * 100) / 100);
  assert.equal(present(trimEvent(body({ tax_percentage: null, commission_percentage: null }), NOW), fx).eur, Math.round(9.99 * 0.85 * 100) / 100);
  assert.equal(present(trimEvent(body({}), NOW), null).eur, 0);
  assert.equal(isProduction(trimEvent(body({ environment: 'SANDBOX' }), NOW)), false);
  assert.equal(isProduction(trimEvent(body({ type: 'TEST' }), NOW)), false);
  assert.equal(isProduction(trimEvent(body({ environment: null }), NOW)), true);
});

test('webhook secret: only the hash is kept, and only the exact value matches', () => {
  const h = hashSecret('ub_rc_secret');
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(secretMatches('ub_rc_secret', h), true);
  assert.equal(secretMatches('ub_rc_secreT', h), false);
  assert.equal(secretMatches(undefined, h), false);
  assert.equal(secretMatches('ub_rc_secret', 'not-hex'), false);
});
