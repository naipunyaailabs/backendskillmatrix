// Background verification state machine (client items 14 and 18).
//
// BGV is usually run by an external vendor, so SkillMatrix tracks the case
// rather than performing the check. The rules here keep that tracking honest:
//   - no skipping straight from pending to completed (a check nobody ran)
//   - completed/failed/cancelled are terminal, so an outcome cannot be quietly
//     rewritten after the candidate and recruiter have been told
//   - completing requires a verdict, because completion is what fires the
//     intimation email — "done" with no outcome informs nobody

const BGV_STATUSES = ['pending', 'in-progress', 'completed', 'failed', 'cancelled'];
const BGV_OUTCOMES = ['clear', 'discrepancy', 'insufficient-data'];

const ALLOWED = {
  pending: ['in-progress', 'cancelled'],
  'in-progress': ['completed', 'failed', 'cancelled'],
  completed: [],
  failed: [],
  cancelled: [],
};

function validateTransition(current, next) {
  if (!BGV_STATUSES.includes(current)) return { ok: false, error: `Unknown current status "${current}"` };
  if (!BGV_STATUSES.includes(next)) return { ok: false, error: `Unknown target status "${next}"` };

  // Re-asserting the current status is harmless — vendors re-post webhooks.
  if (current === next) return { ok: true, noop: true };

  if (!ALLOWED[current].includes(next)) {
    const allowed = ALLOWED[current];
    return {
      ok: false,
      error: allowed.length
        ? `A "${current}" check can only move to: ${allowed.join(', ')}.`
        : `A "${current}" check is final and cannot be changed.`,
    };
  }

  return { ok: true, noop: false };
}

// A finding that is not "clear" must say what was found, otherwise the recruiter
// receives an alarming result with nothing to act on.
function validateCompletion({ outcome, notes } = {}) {
  if (!outcome) return { ok: false, error: 'An outcome is required to complete a background check.' };
  if (!BGV_OUTCOMES.includes(outcome)) {
    return { ok: false, error: `Outcome must be one of: ${BGV_OUTCOMES.join(', ')}.` };
  }
  if (outcome !== 'clear' && !(notes && String(notes).trim())) {
    return { ok: false, error: `A "${outcome}" outcome requires notes explaining the finding.` };
  }
  return { ok: true };
}

module.exports = { validateTransition, validateCompletion, BGV_STATUSES, BGV_OUTCOMES };
