const { test } = require('node:test');
const assert = require('node:assert/strict');
const { shouldAutoNotify } = require('../../utils/autoNotifyRules');

const base = { interviewStatus: 'completed', rating: 8, threshold: 7, alreadyRequested: false };

test('a rating above the threshold notifies the hiring manager', () => {
  assert.equal(shouldAutoNotify(base).notify, true);
});

test('a rating exactly at the threshold notifies — the bar is "at or above"', () => {
  assert.equal(shouldAutoNotify({ ...base, rating: 7, threshold: 7 }).notify, true);
});

test('a rating below the threshold does not notify', () => {
  const out = shouldAutoNotify({ ...base, rating: 6, threshold: 7 });
  assert.equal(out.notify, false);
  assert.equal(out.reason, 'below-threshold');
});

test('no threshold on the role means never auto-notify', () => {
  const out = shouldAutoNotify({ ...base, threshold: null });
  assert.equal(out.notify, false);
  assert.equal(out.reason, 'no-threshold');
});

test('an unrated interview never notifies — absent is not zero', () => {
  assert.equal(shouldAutoNotify({ ...base, rating: null }).notify, false);
  assert.equal(shouldAutoNotify({ ...base, rating: undefined }).notify, false);
  assert.equal(shouldAutoNotify({ ...base, rating: null }).reason, 'no-rating');
});

test('an interview still in progress does not notify, however good the rating', () => {
  const out = shouldAutoNotify({ ...base, interviewStatus: 'active', rating: 10 });
  assert.equal(out.notify, false);
  assert.equal(out.reason, 'not-completed');
});

test('a cancelled interview does not notify', () => {
  assert.equal(shouldAutoNotify({ ...base, interviewStatus: 'cancelled' }).notify, false);
});

test('an already-requested review is never requested twice', () => {
  const out = shouldAutoNotify({ ...base, alreadyRequested: true });
  assert.equal(out.notify, false);
  assert.equal(out.reason, 'already-requested');
});

test('a rating of 0 is treated as a real rating, not as missing', () => {
  // 0 is outside the 1-10 scale, so it can never clear a valid threshold —
  // but it must not be mistaken for "no rating yet".
  const out = shouldAutoNotify({ ...base, rating: 0, threshold: 1 });
  assert.equal(out.notify, false);
  assert.equal(out.reason, 'below-threshold');
});

test('a threshold of 1 notifies for any rating on the scale', () => {
  assert.equal(shouldAutoNotify({ ...base, rating: 1, threshold: 1 }).notify, true);
});

test('the reason is always populated so a skip can be explained in logs', () => {
  for (const patch of [{}, { rating: 2 }, { threshold: null }, { alreadyRequested: true }]) {
    const out = shouldAutoNotify({ ...base, ...patch });
    assert.equal(typeof out.reason, 'string');
    assert.ok(out.reason.length > 0);
  }
});
