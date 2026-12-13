// Tests for src/auth/gate.ts (who may create an account):
// node --experimental-strip-types --no-warnings --test scripts/auth.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedEmails, isInvited, socialSignupRefusal, INVITE_ONLY } from '../src/auth/gate.ts';

test('allowedEmails joins both lists, trims, ignores case and blanks', () => {
  const s = allowedEmails({ SIGNUP_ALLOWLIST: ' A@x.com, ,b@x.com', ADMIN_EMAILS: 'Admin@X.com' });
  assert.deepEqual([...s].sort(), ['a@x.com', 'admin@x.com', 'b@x.com']);
  assert.equal(allowedEmails({}).size, 0);
  assert.equal(allowedEmails({ SIGNUP_ALLOWLIST: '', ADMIN_EMAILS: '' }).size, 0);
});

test('socialSignupRefusal: only a verified, invited, unused email goes through', () => {
  const allowed = allowedEmails({ ADMIN_EMAILS: 'owner@x.com' });
  const ok = { email: 'Owner@X.com', verified: true, allowed, taken: false };
  assert.equal(socialSignupRefusal(ok), null);
  assert.equal(socialSignupRefusal({ ...ok, email: 'other@x.com' }), INVITE_ONLY);
  assert.match(socialSignupRefusal({ ...ok, verified: false }), /Verify/);
  assert.match(socialSignupRefusal({ ...ok, email: null }), /no email/);
  assert.match(socialSignupRefusal({ ...ok, email: '  ' }), /no email/);
  assert.match(socialSignupRefusal({ ...ok, taken: true }), /already uses this email/);
  assert.equal(socialSignupRefusal({ ...ok, allowed: new Set() }), INVITE_ONLY);
});

test('"*" in SIGNUP_ALLOWLIST lets anyone sign up, but still needs a verified, unused email', () => {
  const open = allowedEmails({ SIGNUP_ALLOWLIST: '*', ADMIN_EMAILS: 'owner@x.com' });
  assert.equal(isInvited(open, 'Anyone@Else.com'), true);
  assert.equal(isInvited(allowedEmails({ SIGNUP_ALLOWLIST: 'a@x.com' }), 'b@x.com'), false);
  assert.equal(isInvited(allowedEmails({}), 'a@x.com'), false);
  const ok = { email: 'new@else.com', verified: true, allowed: open, taken: false };
  assert.equal(socialSignupRefusal(ok), null);
  assert.match(socialSignupRefusal({ ...ok, verified: false }), /Verify/);
  assert.match(socialSignupRefusal({ ...ok, taken: true }), /already uses this email/);
});
