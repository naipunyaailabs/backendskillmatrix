// Post-offer follow-up cadence. Pure date maths so the schedule can be unit
// tested without a database or a live clock.
//
// Client-specified cadence:
//   +48h from offer SENT     → chase acceptance/acknowledgement (drop once accepted)
//   +07d from offer ACCEPTED → request resignation proof
//   +14d from offer ACCEPTED → request resignation acceptance copy
//
// Both resignation chasers count from acceptance, not from sending, so an offer
// that sits unaccepted never starts that half of the cadence.

const OFFER_ACCEPTANCE_REMINDER = 'offer-acceptance-reminder';
const RESIGNATION_PROOF_REQUEST = 'resignation-proof-request';
const RESIGNATION_ACCEPTANCE_REQUEST = 'resignation-acceptance-request';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const toDate = (value) => (value ? new Date(value) : null);

// Each rule reads the offer's timestamps and returns the moment it comes due,
// or null when the rule does not apply to this offer yet.
const RULES = [
  {
    type: OFFER_ACCEPTANCE_REMINDER,
    dueAt: ({ sentAt, acceptedAt }) => (sentAt && !acceptedAt ? new Date(sentAt.getTime() + 48 * HOUR) : null),
  },
  {
    type: RESIGNATION_PROOF_REQUEST,
    dueAt: ({ acceptedAt }) => (acceptedAt ? new Date(acceptedAt.getTime() + 7 * DAY) : null),
  },
  {
    type: RESIGNATION_ACCEPTANCE_REQUEST,
    dueAt: ({ acceptedAt }) => (acceptedAt ? new Date(acceptedAt.getTime() + 14 * DAY) : null),
  },
];

// Returns every follow-up that is due at `now` and has not already been sent.
// Overdue tasks all come back together, so a sweeper that missed a window (or
// was down for a week) catches up on its next pass rather than skipping.
function planFollowUps({ sentAt, acceptedAt, now = new Date(), completed = [] } = {}) {
  const state = { sentAt: toDate(sentAt), acceptedAt: toDate(acceptedAt) };
  const at = toDate(now);
  const done = new Set(completed);

  return RULES.filter((rule) => !done.has(rule.type))
    .map((rule) => ({ type: rule.type, dueAt: rule.dueAt(state) }))
    .filter((task) => task.dueAt && at >= task.dueAt);
}

module.exports = {
  planFollowUps,
  OFFER_ACCEPTANCE_REMINDER,
  RESIGNATION_PROOF_REQUEST,
  RESIGNATION_ACCEPTANCE_REQUEST,
};
