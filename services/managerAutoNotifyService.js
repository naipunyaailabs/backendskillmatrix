const { Op } = require('sequelize');
const SqlModels = require('../models/sequelize');
const { shouldAutoNotify } = require('../utils/autoNotifyRules');
const { resolveManagerRecipient } = require('../utils/managerRouting');
const { requestManagerReview } = require('./managerReviewService');

// Auto-notifies the hiring manager when a completed AI interview scores at or
// above the threshold set on the role (client item 9).
//
// WHY A SWEEPER, NOT A HOOK IN THE INTERVIEW ORCHESTRATOR
// The interview pipeline is owned by another workstream. Polling completed
// interviews here means:
//   - zero edits to their files, so no merge conflicts
//   - if they change how/when Interview.rating is written, this degrades to
//     "no auto-notify" rather than breaking interview completion
//   - a missed pass self-heals, exactly like the post-offer cadence sweeper
//
// The dedupe is the existence of a ManagerReview for the same assessment
// session, so this can never double-email even if it runs concurrently with a
// recruiter pressing "send to hiring manager" manually.

const SWEEP_INTERVAL_MS = Number(process.env.MANAGER_NOTIFY_SWEEP_INTERVAL_MS) || 15 * 60 * 1000;

async function sweepAutoNotify({ now = new Date() } = {}) {
  const summary = { scanned: 0, notified: 0, skipped: 0, failed: 0 };

  const interviews = await SqlModels.Interview.findAll({
    where: { status: 'completed', rating: { [Op.ne]: null } },
    order: [['updatedAt', 'DESC']],
    limit: 200,
  });

  for (const interview of interviews) {
    summary.scanned += 1;
    try {
      const scheduledTest = interview.scheduledTestId
        ? await SqlModels.ScheduledTest.findByPk(interview.scheduledTestId)
        : null;
      if (!scheduledTest?.jobDescriptionId) { summary.skipped += 1; continue; }

      const jd = await SqlModels.JobDescription.findByPk(scheduledTest.jobDescriptionId);
      const assessmentSessionId = scheduledTest.assessmentSessionId || null;

      // Any existing review for this candidate counts, whoever asked for it.
      const alreadyRequested = assessmentSessionId
        ? (await SqlModels.ManagerReview.count({ where: { assessmentSessionId } })) > 0
        : (await SqlModels.ManagerReview.count({ where: { interviewId: interview.id } })) > 0;

      const decision = shouldAutoNotify({
        interviewStatus: interview.status,
        rating: interview.rating,
        threshold: jd?.managerNotifyThreshold ?? null,
        alreadyRequested,
      });

      if (!decision.notify) { summary.skipped += 1; continue; }

      const recipient = resolveManagerRecipient({ jobDescription: jd });
      if (!recipient.ok) {
        // A threshold is set but the role has no usable manager — worth saying
        // out loud, otherwise it looks like the feature silently does nothing.
        console.warn(`[AUTO-NOTIFY] interview ${interview.id} cleared the bar but ${recipient.error}`);
        summary.skipped += 1;
        continue;
      }

      const requester = await SqlModels.User.findByPk(scheduledTest.userId);

      await requestManagerReview({
        assessmentSessionId,
        interviewId: interview.id,
        jobDescriptionId: jd.id,
        candidateName: interview.candidateName,
        candidateEmail: interview.candidateEmail,
        jobTitle: interview.jobTitle,
        managerName: recipient.name,
        managerEmail: recipient.email,
        requestedById: scheduledTest.userId,
        trigger: 'auto',
        triggeringScore: interview.rating,
        companyName: requester?.companyName || null,
      });

      summary.notified += 1;
      console.log(`[AUTO-NOTIFY] ${interview.candidateName} scored ${interview.rating} (>= ${jd.managerNotifyThreshold}) -> ${recipient.email}`);
    } catch (err) {
      summary.failed += 1;
      console.error(`[AUTO-NOTIFY] interview ${interview.id} failed:`, err?.message || err);
    }
  }

  return summary;
}

function startAutoNotifySweeper() {
  const run = async () => {
    try {
      const summary = await sweepAutoNotify();
      if (summary.notified || summary.failed) console.log('[AUTO-NOTIFY] sweep complete:', summary);
    } catch (err) {
      console.error('[AUTO-NOTIFY] sweep failed:', err?.message || err);
    }
  };

  setInterval(run, SWEEP_INTERVAL_MS);
  run();
  console.log(`✅ Hiring-manager auto-notify sweeper started (every ${SWEEP_INTERVAL_MS / 60000} min)`);
}

module.exports = { sweepAutoNotify, startAutoNotifySweeper };
