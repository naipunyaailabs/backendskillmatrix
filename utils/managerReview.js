// Hiring/line-manager candidate review. The manager is not a SkillMatrix user —
// they receive a link by email and submit a scorecard — so the review token is
// the only credential, and it is checked here.
//
// The 1-10 scale is contractual: the client specified "01 to 10, 01 being Lowest
// and 10 being Highest". validateScorecard() is the single enforcement point.

const RECOMMENDATIONS = ['proceed', 'hold', 'reject'];

const SCORE_MIN = 1;
const SCORE_MAX = 10;

const deny = (reason) => ({ ok: false, reason });

function checkReviewGrant(review, { token, now = new Date() } = {}) {
  if (!review) return deny('invalid-token');

  const stored = review.reviewToken;
  if (!stored || !token || stored !== token) return deny('invalid-token');

  if (review.status === 'submitted') return deny('already-submitted');
  if (review.status === 'cancelled') return deny('cancelled');

  const expiresAt = review.reviewTokenExpiresAt ? new Date(review.reviewTokenExpiresAt) : null;
  if (!expiresAt || new Date(now) > expiresAt) return deny('expired');

  return { ok: true, reason: null };
}

// Validates and normalises a submitted scorecard. Collects every problem rather
// than failing on the first, so the manager fixes one form, not three.
function validateScorecard({ score, recommendation, comments } = {}) {
  const errors = [];

  // Accept the numeric string a form field produces, but nothing looser —
  // '' and null must not become 0.
  const raw = typeof score === 'string' ? score.trim() : score;
  const parsed = raw === '' || raw === null || raw === undefined ? NaN : Number(raw);

  if (!Number.isInteger(parsed) || parsed < SCORE_MIN || parsed > SCORE_MAX) {
    errors.push(`score must be a whole number from ${SCORE_MIN} to ${SCORE_MAX}`);
  }

  if (!RECOMMENDATIONS.includes(recommendation)) {
    errors.push(`recommendation must be one of: ${RECOMMENDATIONS.join(', ')}`);
  }

  if (errors.length) return { valid: false, errors };

  return {
    valid: true,
    errors: [],
    value: {
      score: parsed,
      recommendation,
      comments: typeof comments === 'string' && comments.trim() ? comments.trim() : null,
    },
  };
}

module.exports = { checkReviewGrant, validateScorecard, RECOMMENDATIONS, SCORE_MIN, SCORE_MAX };
