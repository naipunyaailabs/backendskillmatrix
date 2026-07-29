const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createAcceptanceGrant, checkAcceptanceGrant } = require('../../utils/offerAcceptance');

const NOW = new Date('2026-01-01T09:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

test('a new grant issues an opaque token that expires in the future', () => {
  const grant = createAcceptanceGrant({ now: NOW, ttlDays: 30 });

  assert.equal(typeof grant.token, 'string');
  assert.ok(grant.token.length >= 32, 'token should be long enough not to be guessable');
  assert.equal(grant.expiresAt.getTime(), NOW.getTime() + 30 * DAY);
});

test('two grants never collide', () => {
  const a = createAcceptanceGrant({ now: NOW });
  const b = createAcceptanceGrant({ now: NOW });
  assert.notEqual(a.token, b.token);
});

test('the matching token on a sent offer is accepted', () => {
  const offer = {
    status: 'sent',
    acceptanceToken: 'tok-abc',
    acceptanceTokenExpiresAt: new Date(NOW.getTime() + DAY),
  };

  assert.deepEqual(checkAcceptanceGrant(offer, { token: 'tok-abc', now: NOW }), { ok: true, reason: null });
});

test('a token that does not match is rejected', () => {
  const offer = {
    status: 'sent',
    acceptanceToken: 'tok-abc',
    acceptanceTokenExpiresAt: new Date(NOW.getTime() + DAY),
  };

  assert.deepEqual(checkAcceptanceGrant(offer, { token: 'tok-wrong', now: NOW }), {
    ok: false,
    reason: 'invalid-token',
  });
});

test('an expired link is rejected even when the token matches', () => {
  const offer = {
    status: 'sent',
    acceptanceToken: 'tok-abc',
    acceptanceTokenExpiresAt: new Date(NOW.getTime() - 1),
  };

  assert.deepEqual(checkAcceptanceGrant(offer, { token: 'tok-abc', now: NOW }), {
    ok: false,
    reason: 'expired',
  });
});

test('re-opening the link after accepting reports already-accepted, not an error', () => {
  const offer = {
    status: 'accepted',
    acceptedAt: NOW,
    acceptanceToken: 'tok-abc',
    acceptanceTokenExpiresAt: new Date(NOW.getTime() + DAY),
  };

  assert.deepEqual(checkAcceptanceGrant(offer, { token: 'tok-abc', now: NOW }), {
    ok: false,
    reason: 'already-accepted',
  });
});

test('a declined offer cannot be accepted through the same link', () => {
  const offer = {
    status: 'declined',
    declinedAt: NOW,
    acceptanceToken: 'tok-abc',
    acceptanceTokenExpiresAt: new Date(NOW.getTime() + DAY),
  };

  assert.deepEqual(checkAcceptanceGrant(offer, { token: 'tok-abc', now: NOW }), {
    ok: false,
    reason: 'already-declined',
  });
});

test('an offer that was generated but never sent has no live acceptance link', () => {
  const offer = {
    status: 'generated',
    acceptanceToken: 'tok-abc',
    acceptanceTokenExpiresAt: new Date(NOW.getTime() + DAY),
  };

  assert.deepEqual(checkAcceptanceGrant(offer, { token: 'tok-abc', now: NOW }), {
    ok: false,
    reason: 'not-sent',
  });
});

test('an offer carrying no token at all rejects every candidate token', () => {
  const offer = { status: 'sent', acceptanceToken: null, acceptanceTokenExpiresAt: null };

  assert.deepEqual(checkAcceptanceGrant(offer, { token: 'anything', now: NOW }), {
    ok: false,
    reason: 'invalid-token',
  });
});

test('an empty candidate token never matches a null stored token', () => {
  const offer = { status: 'sent', acceptanceToken: null, acceptanceTokenExpiresAt: null };

  assert.equal(checkAcceptanceGrant(offer, { token: '', now: NOW }).ok, false);
  assert.equal(checkAcceptanceGrant(offer, { token: null, now: NOW }).ok, false);
});
