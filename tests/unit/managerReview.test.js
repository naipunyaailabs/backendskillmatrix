const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkReviewGrant, validateScorecard, RECOMMENDATIONS } = require('../../utils/managerReview');

const NOW = new Date('2026-01-01T09:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

const liveReview = {
  status: 'pending',
  reviewToken: 'tok-abc',
  reviewTokenExpiresAt: new Date(NOW.getTime() + DAY),
};

test('the matching token on a pending review is accepted', () => {
  assert.deepEqual(checkReviewGrant(liveReview, { token: 'tok-abc', now: NOW }), { ok: true, reason: null });
});

test('a mismatched token is rejected', () => {
  assert.deepEqual(checkReviewGrant(liveReview, { token: 'nope', now: NOW }), {
    ok: false,
    reason: 'invalid-token',
  });
});

test('an expired review link is rejected', () => {
  const review = { ...liveReview, reviewTokenExpiresAt: new Date(NOW.getTime() - 1) };
  assert.deepEqual(checkReviewGrant(review, { token: 'tok-abc', now: NOW }), { ok: false, reason: 'expired' });
});

test('a review that was already submitted cannot be overwritten', () => {
  const review = { ...liveReview, status: 'submitted' };
  assert.deepEqual(checkReviewGrant(review, { token: 'tok-abc', now: NOW }), {
    ok: false,
    reason: 'already-submitted',
  });
});

test('a review with no stored token rejects everything', () => {
  const review = { status: 'pending', reviewToken: null, reviewTokenExpiresAt: null };
  assert.equal(checkReviewGrant(review, { token: 'anything', now: NOW }).ok, false);
  assert.equal(checkReviewGrant(review, { token: null, now: NOW }).ok, false);
});

// The client specified the scale explicitly: 01 to 10, 01 lowest, 10 highest.
test('a score of 1 and a score of 10 are both accepted as the scale boundaries', () => {
  assert.equal(validateScorecard({ score: 1, recommendation: 'proceed' }).valid, true);
  assert.equal(validateScorecard({ score: 10, recommendation: 'proceed' }).valid, true);
});

test('a score of 0 or 11 is out of the client-specified 1-10 scale', () => {
  assert.equal(validateScorecard({ score: 0, recommendation: 'proceed' }).valid, false);
  assert.equal(validateScorecard({ score: 11, recommendation: 'proceed' }).valid, false);
});

test('a fractional score is rejected — the scale is whole numbers', () => {
  const result = validateScorecard({ score: 7.5, recommendation: 'proceed' });
  assert.equal(result.valid, false);
  assert.match(result.errors.join(' '), /score/i);
});

test('a missing score is rejected rather than defaulting to zero', () => {
  assert.equal(validateScorecard({ recommendation: 'proceed' }).valid, false);
  assert.equal(validateScorecard({ score: null, recommendation: 'proceed' }).valid, false);
});

test('a numeric string from a form field is accepted and normalised to a number', () => {
  const result = validateScorecard({ score: '8', recommendation: 'proceed' });
  assert.equal(result.valid, true);
  assert.equal(result.value.score, 8);
});

test('the recommendation must be one of the known values', () => {
  assert.equal(validateScorecard({ score: 5, recommendation: 'maybe-later' }).valid, false);
  for (const rec of RECOMMENDATIONS) {
    assert.equal(validateScorecard({ score: 5, recommendation: rec }).valid, true, `${rec} should be valid`);
  }
});

test('comments are optional but carried through when supplied', () => {
  const withComment = validateScorecard({ score: 6, recommendation: 'hold', comments: '  Strong on SQL.  ' });
  assert.equal(withComment.valid, true);
  assert.equal(withComment.value.comments, 'Strong on SQL.');

  assert.equal(validateScorecard({ score: 6, recommendation: 'hold' }).valid, true);
});

test('every validation failure is reported at once, not one at a time', () => {
  const result = validateScorecard({ score: 99, recommendation: 'nonsense' });
  assert.equal(result.valid, false);
  assert.equal(result.errors.length, 2);
});
