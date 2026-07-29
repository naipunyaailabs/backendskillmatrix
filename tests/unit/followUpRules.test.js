const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  planFollowUps,
  OFFER_ACCEPTANCE_REMINDER,
  RESIGNATION_PROOF_REQUEST,
  RESIGNATION_ACCEPTANCE_REQUEST,
} = require('../../utils/followUpRules');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// Fixed clock so the cadence maths is readable in every assertion below.
const SENT = new Date('2026-01-01T09:00:00Z');

test('offer acceptance reminder falls due 48 hours after the offer was sent', () => {
  const due = planFollowUps({ sentAt: SENT, now: new Date(SENT.getTime() + 48 * HOUR) });

  assert.equal(due.length, 1);
  assert.equal(due[0].type, OFFER_ACCEPTANCE_REMINDER);
  assert.equal(due[0].dueAt.getTime(), SENT.getTime() + 48 * HOUR);
});

test('nothing is due before the 48-hour mark', () => {
  const due = planFollowUps({ sentAt: SENT, now: new Date(SENT.getTime() + 47 * HOUR) });
  assert.deepEqual(due, []);
});

test('accepting the offer suppresses the acceptance reminder even once 48h has passed', () => {
  const due = planFollowUps({
    sentAt: SENT,
    acceptedAt: new Date(SENT.getTime() + HOUR),
    now: new Date(SENT.getTime() + 48 * HOUR),
  });

  assert.equal(due.some((t) => t.type === OFFER_ACCEPTANCE_REMINDER), false);
});

test('resignation proof is requested 7 days after acceptance, not 7 days after sending', () => {
  const acceptedAt = new Date(SENT.getTime() + 3 * DAY);
  const due = planFollowUps({ sentAt: SENT, acceptedAt, now: new Date(acceptedAt.getTime() + 7 * DAY) });

  const proof = due.find((t) => t.type === RESIGNATION_PROOF_REQUEST);
  assert.ok(proof, 'expected a resignation proof request');
  assert.equal(proof.dueAt.getTime(), acceptedAt.getTime() + 7 * DAY);
});

test('resignation acceptance copy is requested 14 days after acceptance', () => {
  const acceptedAt = new Date(SENT.getTime() + 3 * DAY);
  const due = planFollowUps({ sentAt: SENT, acceptedAt, now: new Date(acceptedAt.getTime() + 14 * DAY) });

  const copy = due.find((t) => t.type === RESIGNATION_ACCEPTANCE_REQUEST);
  assert.ok(copy, 'expected a resignation acceptance request');
  assert.equal(copy.dueAt.getTime(), acceptedAt.getTime() + 14 * DAY);
});

test('a sweeper that has been down catches up on every overdue task at once', () => {
  const acceptedAt = new Date(SENT.getTime() + DAY);
  const due = planFollowUps({ sentAt: SENT, acceptedAt, now: new Date(acceptedAt.getTime() + 20 * DAY) });

  assert.deepEqual(
    due.map((t) => t.type).sort(),
    [RESIGNATION_ACCEPTANCE_REQUEST, RESIGNATION_PROOF_REQUEST].sort()
  );
});

test('already-completed follow-ups are never re-issued', () => {
  const acceptedAt = new Date(SENT.getTime() + DAY);
  const due = planFollowUps({
    sentAt: SENT,
    acceptedAt,
    now: new Date(acceptedAt.getTime() + 20 * DAY),
    completed: [RESIGNATION_PROOF_REQUEST],
  });

  assert.deepEqual(due.map((t) => t.type), [RESIGNATION_ACCEPTANCE_REQUEST]);
});

test('an offer that was never sent has no cadence at all', () => {
  const due = planFollowUps({ sentAt: null, now: new Date(SENT.getTime() + 30 * DAY) });
  assert.deepEqual(due, []);
});

test('resignation follow-ups stay dormant while the offer is unaccepted', () => {
  const due = planFollowUps({ sentAt: SENT, acceptedAt: null, now: new Date(SENT.getTime() + 30 * DAY) });
  assert.deepEqual(due.map((t) => t.type), [OFFER_ACCEPTANCE_REMINDER]);
});
