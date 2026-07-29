// Decides whether a completed AI interview should automatically pull the hiring
// manager in (client item 9: "Auto email facility to intimate Line Manager if
// candidate is suitable based on Score. 01 to 10").
//
// Pure, so every skip path is testable and explainable. Always returns a reason
// alongside the decision — a silent "no" in a notification pipeline is very hard
// to debug months later when someone asks why a manager was never emailed.
//
// Reads Interview.rating, which the AI interview summarizer writes as a 1-10
// integer. A null rating is deliberately NOT treated as 0: an interview that has
// not been scored yet must never be judged as a bad candidate.

const no = (reason) => ({ notify: false, reason });

function shouldAutoNotify({ interviewStatus, rating, threshold, alreadyRequested } = {}) {
  if (alreadyRequested) return no('already-requested');
  if (interviewStatus !== 'completed') return no('not-completed');
  if (rating === null || rating === undefined) return no('no-rating');
  if (threshold === null || threshold === undefined) return no('no-threshold');

  if (Number(rating) < Number(threshold)) return no('below-threshold');

  return { notify: true, reason: 'at-or-above-threshold' };
}

module.exports = { shouldAutoNotify };
