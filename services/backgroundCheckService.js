const SqlModels = require('../models/sequelize');
const { transporter } = require('../utils/email');
const { validateTransition, validateCompletion } = require('../utils/bgvRules');

// Background verification case handling (client items 14 and 18).
//
// Completion is the important moment: it must intimate BOTH the candidate and
// the recruiter, exactly once. intimationSentAt is the guard — vendors re-post
// status updates, and nobody should be emailed their BGV result twice.

const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const OUTCOME_TEXT = {
  clear: 'completed with no adverse findings',
  discrepancy: 'completed, and a discrepancy was recorded',
  'insufficient-data': 'completed, but there was insufficient data to reach a conclusion',
};

function candidateEmailBody({ candidateName, jobTitle, outcome, companyName }) {
  return {
    subject: `Background verification complete — ${jobTitle}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width:600px; margin:0 auto; padding:20px; color:#111827;">
        <h2 style="color:#2563eb; margin-top:0;">Background verification complete</h2>
        <p>Dear ${esc(candidateName || 'Candidate')},</p>
        <p>Your background verification for the <strong>${esc(jobTitle)}</strong> role has ${esc(OUTCOME_TEXT[outcome] || 'been completed')}.</p>
        ${outcome === 'clear'
          ? '<p>No further action is needed from you at this stage. Our HR team will be in touch with your onboarding details.</p>'
          : '<p>Our HR team will contact you shortly to discuss the next steps.</p>'}
        <p style="margin-top:24px;">Best regards,<br/>HR Team${companyName ? `<br/>${esc(companyName)}` : ''}</p>
      </div>
    `,
  };
}

function recruiterEmailBody({ candidateName, jobTitle, outcome, notes, vendorName }) {
  return {
    subject: `BGV ${outcome} — ${candidateName} (${jobTitle})`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width:600px; margin:0 auto; padding:20px; color:#111827;">
        <h2 style="color:#2563eb; margin-top:0;">Background verification result</h2>
        <p><strong>${esc(candidateName)}</strong> — ${esc(jobTitle)}</p>
        <table style="border-collapse:collapse; margin:16px 0;">
          <tr><td style="padding:4px 12px 4px 0; color:#6b7280;">Outcome</td><td style="padding:4px 0;"><strong>${esc(outcome)}</strong></td></tr>
          ${vendorName ? `<tr><td style="padding:4px 12px 4px 0; color:#6b7280;">Vendor</td><td style="padding:4px 0;">${esc(vendorName)}</td></tr>` : ''}
          ${notes ? `<tr><td style="padding:4px 12px 4px 0; color:#6b7280;">Notes</td><td style="padding:4px 0;">${esc(notes)}</td></tr>` : ''}
        </table>
        <p style="color:#6b7280; font-size:12px;">The candidate has also been informed that their verification is complete.</p>
      </div>
    `,
  };
}

async function send(to, message) {
  await transporter.sendMail({
    from: `"SkillMatrix HR" <${process.env.SMTP_USER || process.env.EMAIL_USER}>`,
    to,
    subject: message.subject,
    html: message.html,
  });
}

// Moves a case to a new status, enforcing the state machine, and fires the
// completion intimation when (and only once) it reaches 'completed'.
async function updateStatus(check, { status, outcome, notes, vendorName, vendorReference }, { now = new Date() } = {}) {
  const transition = validateTransition(check.status, status);
  if (!transition.ok) return { ok: false, error: transition.error };

  if (status === 'completed') {
    const completion = validateCompletion({ outcome, notes });
    if (!completion.ok) return { ok: false, error: completion.error };
  }

  const patch = {};
  if (vendorName !== undefined) patch.vendorName = vendorName;
  if (vendorReference !== undefined) patch.vendorReference = vendorReference;
  if (notes !== undefined) patch.notes = notes;

  if (!transition.noop) {
    patch.status = status;
    if (status === 'in-progress') patch.startedAt = now;
    if (status === 'completed' || status === 'failed') patch.completedAt = now;
    if (status === 'completed') patch.outcome = outcome;
  }

  await check.update(patch);

  // Intimate both parties exactly once (client item 18).
  let intimated = false;
  if (check.status === 'completed' && !check.intimationSentAt) {
    intimated = await sendCompletionIntimation(check, { now });
  }

  return { ok: true, intimated };
}

async function sendCompletionIntimation(check, { now = new Date() } = {}) {
  try {
    const recruiter = await SqlModels.User.findByPk(check.requestedById);

    await send(check.candidateEmail, candidateEmailBody({
      candidateName: check.candidateName,
      jobTitle: check.jobTitle,
      outcome: check.outcome,
      companyName: recruiter?.companyName || null,
    }));

    if (recruiter?.email) {
      await send(recruiter.email, recruiterEmailBody({
        candidateName: check.candidateName,
        jobTitle: check.jobTitle,
        outcome: check.outcome,
        notes: check.notes,
        vendorName: check.vendorName,
      }));
    }

    await check.update({ intimationSentAt: now });
    console.log(`[BGV] completion intimation sent for ${check.candidateEmail} (${check.outcome})`);
    return true;
  } catch (err) {
    // Leave intimationSentAt null so a retry can still deliver it — the case is
    // complete either way, and the recruiter can re-trigger.
    console.error('[BGV] completion intimation failed:', err?.message || err);
    return false;
  }
}

module.exports = { updateStatus, sendCompletionIntimation };
