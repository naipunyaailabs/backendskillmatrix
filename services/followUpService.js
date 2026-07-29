const { Op } = require('sequelize');
const SqlModels = require('../models/sequelize');
const { transporter } = require('../utils/email');
const { planFollowUps } = require('../utils/followUpRules');
const { buildFollowUpMessage } = require('../utils/followUpMessages');
const { acceptanceUrl } = require('./offerRecordService');

// Sweeper for the post-offer email cadence (client items 15-17):
//   +48h from send     → chase offer acceptance (skipped once accepted)
//   +07d from accept   → request resignation proof
//   +14d from accept   → request resignation acceptance copy
//
// Deliberately stateless about the future: what is due is recomputed from each
// offer's own timestamps on every pass (utils/followUpRules.js), and OfferFollowUp
// records only what has already been sent. So a sweep that is missed, or a
// process that is down for a week, catches up on the next pass instead of
// silently skipping a candidate.

const SWEEP_INTERVAL_MS = Number(process.env.FOLLOW_UP_SWEEP_INTERVAL_MS) || 15 * 60 * 1000;

async function sendFollowUp(offer, task, now) {
  const company = offer.companyId ? await SqlModels.User.findByPk(offer.companyId) : null;

  const message = buildFollowUpMessage(task.type, {
    candidateName: offer.candidateName,
    position: offer.position,
    companyName: company?.companyName || '',
    hrEmail: company?.email || '',
    acceptanceUrl: offer.acceptanceToken ? acceptanceUrl(offer.acceptanceToken) : '',
  });

  await transporter.sendMail({
    from: `"SkillMatrix HR" <${process.env.SMTP_USER || process.env.EMAIL_USER}>`,
    to: offer.candidateEmail,
    subject: message.subject,
    html: message.html,
  });

  await SqlModels.OfferFollowUp.create({
    offerLetterId: offer.id,
    type: task.type,
    dueAt: task.dueAt,
    sentAt: now,
    status: 'sent',
    recipientEmail: offer.candidateEmail,
  });
}

// Records the failure so it is visible, but does NOT mark the type complete —
// 'failed' rows are excluded from the completed set, so the next sweep retries.
async function recordFailure(offer, task, now, error) {
  try {
    await SqlModels.OfferFollowUp.create({
      offerLetterId: offer.id,
      type: task.type,
      dueAt: task.dueAt,
      sentAt: now,
      status: 'failed',
      lastError: String(error?.message || error).slice(0, 1000),
      recipientEmail: offer.candidateEmail,
    });
  } catch (e) {
    console.error('[FOLLOW-UP] could not record failure:', e?.message || e);
  }
}

async function sweepFollowUps({ now = new Date() } = {}) {
  const summary = { scanned: 0, sent: 0, failed: 0 };

  // Only offers still in flight can have follow-ups. Declined/rejected/deleted
  // offers drop out of the cadence entirely.
  const offers = await SqlModels.OfferLetter.findAll({
    where: { status: { [Op.in]: ['sent', 'accepted'] } },
    include: [{ model: SqlModels.OfferFollowUp, as: 'followUps', required: false }],
  });

  for (const offer of offers) {
    summary.scanned += 1;
    try {
      const completed = (offer.followUps || [])
        .filter((f) => f.status === 'sent')
        .map((f) => f.type);

      const due = planFollowUps({
        sentAt: offer.sentAt,
        acceptedAt: offer.acceptedAt,
        now,
        completed,
      });

      for (const task of due) {
        try {
          await sendFollowUp(offer, task, now);
          summary.sent += 1;
          console.log(`[FOLLOW-UP] sent ${task.type} to ${offer.candidateEmail} (offer ${offer.id})`);
        } catch (err) {
          summary.failed += 1;
          console.error(`[FOLLOW-UP] ${task.type} failed for offer ${offer.id}:`, err?.message || err);
          await recordFailure(offer, task, now, err);
        }
      }
    } catch (err) {
      console.error(`[FOLLOW-UP] could not process offer ${offer.id}:`, err?.message || err);
    }
  }

  return summary;
}

function startFollowUpSweeper() {
  const run = async () => {
    try {
      const summary = await sweepFollowUps();
      if (summary.sent || summary.failed) {
        console.log('[FOLLOW-UP] sweep complete:', summary);
      }
    } catch (err) {
      console.error('[FOLLOW-UP] sweep failed:', err?.message || err);
    }
  };

  setInterval(run, SWEEP_INTERVAL_MS);
  run();
  console.log(`✅ Post-offer follow-up sweeper started (every ${SWEEP_INTERVAL_MS / 60000} min)`);
}

module.exports = { sweepFollowUps, startFollowUpSweeper };
