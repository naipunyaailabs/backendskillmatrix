// Token-gated offer acceptance. The candidate accepts from a link in the offer
// email, with no SkillMatrix login — so the token is the only credential and is
// checked here. Pure functions, no database, so every branch is unit tested.
//
// Mirrors the Interview roomToken/roomExpiresAt pattern already used for the
// candidate-facing interview room.

const crypto = require('crypto');

const DAY = 24 * 60 * 60 * 1000;
const DEFAULT_TTL_DAYS = 30;

function createAcceptanceGrant({ now = new Date(), ttlDays = DEFAULT_TTL_DAYS } = {}) {
  return {
    token: crypto.randomBytes(24).toString('hex'), // 48 hex chars
    expiresAt: new Date(new Date(now).getTime() + ttlDays * DAY),
  };
}

const deny = (reason) => ({ ok: false, reason });

// Decides whether `token` may act on `offer` right now. Terminal states report a
// specific reason rather than a generic failure so the candidate-facing page can
// say "you already accepted this" instead of "invalid link".
function checkAcceptanceGrant(offer, { token, now = new Date() } = {}) {
  if (!offer) return deny('invalid-token');

  // Compare before anything else: a missing stored token must never match a
  // missing supplied token.
  const stored = offer.acceptanceToken;
  if (!stored || !token || stored !== token) return deny('invalid-token');

  if (offer.status === 'accepted') return deny('already-accepted');
  if (offer.status === 'declined' || offer.status === 'rejected') return deny('already-declined');
  if (offer.status !== 'sent') return deny('not-sent');

  const expiresAt = offer.acceptanceTokenExpiresAt ? new Date(offer.acceptanceTokenExpiresAt) : null;
  if (!expiresAt || new Date(now) > expiresAt) return deny('expired');

  return { ok: true, reason: null };
}

module.exports = { createAcceptanceGrant, checkAcceptanceGrant, DEFAULT_TTL_DAYS };
