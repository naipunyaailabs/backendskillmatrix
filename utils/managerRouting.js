// Works out WHICH hiring manager a candidate review should go to, and validates
// the auto-notify threshold stored on a job description.
//
// Two sources for the manager, in priority order:
//   1. an explicit address on the request (recruiter overrides for one candidate)
//   2. the hiringManagerEmail stored on the job description (the default)
// Neither present is an error — sending a review request to nobody should fail
// loudly rather than create an orphaned ManagerReview row.

// Deliberately permissive: this is a typo guard, not RFC 5322 validation.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SCORE_MIN = 1;
const SCORE_MAX = 10;

function resolveManagerRecipient({ explicitEmail, explicitName, jobDescription } = {}) {
  const raw = (explicitEmail && String(explicitEmail).trim())
    || (jobDescription && jobDescription.hiringManagerEmail && String(jobDescription.hiringManagerEmail).trim())
    || '';

  if (!raw) {
    return {
      ok: false,
      error: 'No hiring manager is set for this role. Add one to the job description, or supply managerEmail on the request.',
    };
  }

  if (!EMAIL.test(raw)) {
    return { ok: false, error: `"${raw}" is not a valid email address.` };
  }

  const name = explicitEmail
    ? (explicitName || null)
    : ((jobDescription && jobDescription.hiringManagerName) || null);

  return { ok: true, email: raw.toLowerCase(), name: name || null };
}

// Null/blank means "never auto-notify for this role". Otherwise the threshold
// must sit on the same 1-10 scale the AI interview rating uses.
function validateNotifyThreshold(value) {
  if (value === null || value === undefined || value === '') return { ok: true, value: null };

  const n = Number(value);
  if (!Number.isInteger(n) || n < SCORE_MIN || n > SCORE_MAX) {
    return { ok: false, error: `Threshold must be a whole number from ${SCORE_MIN} to ${SCORE_MAX}, or empty for never.` };
  }
  return { ok: true, value: n };
}

module.exports = { resolveManagerRecipient, validateNotifyThreshold };
