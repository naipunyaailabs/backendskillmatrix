const SqlModels = require('../models/sequelize');
const { transporter } = require('../utils/email');
const { createAcceptanceGrant } = require('../utils/offerAcceptance');

// Requests a hiring/line-manager scorecard for one candidate and emails the
// manager a token-gated link. The manager has no SkillMatrix account.
//
// Client items 8-10: share the assessment pack with the line manager, auto-notify
// when the score clears a threshold, and collect a scorecard with comments back.

const REVIEW_TTL_DAYS = Number(process.env.MANAGER_REVIEW_TTL_DAYS) || 21;

function reviewUrl(token) {
  const base = process.env.PUBLIC_WEB_BASE_URL || 'https://app.skillmatrix.local';
  return `${base.replace(/\/$/, '')}/manager/review/${token}`;
}

const esc = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function buildManagerEmail({ managerName, candidateName, jobTitle, url, score, attachmentNote, companyName }) {
  return {
    subject: `Candidate for your review — ${candidateName} (${jobTitle})`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111827;">
        <h2 style="color: #2563eb; margin-top: 0;">A candidate is ready for your review</h2>
        <p>Dear ${esc(managerName || 'Hiring Manager')},</p>
        <p><strong>${esc(candidateName)}</strong> has completed the screening process for the
        <strong>${esc(jobTitle)}</strong> role${score ? ` and scored <strong>${esc(score)}/10</strong> in the AI interview` : ''}.</p>
        ${attachmentNote ? `<p>${attachmentNote}</p>` : ''}
        <p>Please review and submit your scorecard using the link below.</p>
        <div style="text-align:center; margin: 24px 0;">
          <a href="${esc(url)}" style="background-color:#2563eb; color:#ffffff; padding:12px 24px;
             text-decoration:none; border-radius:6px; display:inline-block; font-weight:bold;">Review this candidate</a>
        </div>
        <p style="color:#6b7280; font-size:12px;">This link is personal to you and expires in ${REVIEW_TTL_DAYS} days.</p>
        <p style="margin-top:24px;">Best regards,<br/>Talent Acquisition${companyName ? `<br/>${esc(companyName)}` : ''}</p>
      </div>
    `,
  };
}

// Builds the CV + JD + assessment-report pack as a single mail attachment.
// Returns [] on any failure: the review request must still go out, because a
// manager who can score the candidate from the link is more valuable than a
// blocked request. Reasons are logged so a silently attachment-less email is
// explainable.
async function buildCandidatePack(assessmentSessionId, userId) {
  try {
    const { generateMergedPDF, downloadPDFFromS3 } = require('./mergedPDFService');
    const merged = await generateMergedPDF(assessmentSessionId, userId);
    if (!merged?.success || !merged.s3Key) {
      console.warn('[MANAGER REVIEW] no candidate pack available for', assessmentSessionId);
      return [];
    }
    const content = await downloadPDFFromS3(merged.s3Key);
    return [{ filename: merged.filename || 'candidate-pack.pdf', content, contentType: 'application/pdf' }];
  } catch (err) {
    console.warn('[MANAGER REVIEW] could not build candidate pack:', err?.message || err);
    return [];
  }
}

// Creates the review record and emails the manager. `attachments` overrides the
// auto-built CV + JD + assessment pack (client item 8).
async function requestManagerReview({
  assessmentSessionId = null,
  interviewId = null,
  jobDescriptionId = null,
  candidateName,
  candidateEmail = null,
  jobTitle,
  managerName = null,
  managerEmail,
  requestedById,
  trigger = 'manual',
  triggeringScore = null,
  attachments = [],
  companyName = null,
} = {}) {
  if (!managerEmail) throw new Error('requestManagerReview requires a managerEmail');
  if (!requestedById) throw new Error('requestManagerReview requires requestedById');

  const grant = createAcceptanceGrant({ ttlDays: REVIEW_TTL_DAYS });

  const review = await SqlModels.ManagerReview.create({
    assessmentSessionId,
    interviewId,
    jobDescriptionId,
    candidateName: candidateName || candidateEmail || 'Candidate',
    candidateEmail,
    jobTitle: jobTitle || 'Position',
    managerName,
    managerEmail,
    requestedById,
    reviewToken: grant.token,
    reviewTokenExpiresAt: grant.expiresAt,
    status: 'pending',
    trigger,
    triggeringScore,
  });

  // Client item 8: the manager should receive the AI assessment together with
  // the CV and the JD. generateMergedPDF already produces exactly that pack, so
  // attach it when the candidate has one. Best-effort — a manager with a link
  // but no attachment is far better than no review request at all.
  let pack = attachments;
  if (!pack.length && assessmentSessionId) {
    pack = await buildCandidatePack(assessmentSessionId, requestedById);
  }

  const message = buildManagerEmail({
    managerName,
    candidateName: review.candidateName,
    jobTitle: review.jobTitle,
    url: reviewUrl(grant.token),
    score: triggeringScore,
    companyName,
    attachmentNote: pack.length
      ? 'The candidate CV, job description and AI assessment report are attached.'
      : '',
  });

  await transporter.sendMail({
    from: `"SkillMatrix Talent" <${process.env.SMTP_USER || process.env.EMAIL_USER}>`,
    to: managerEmail,
    subject: message.subject,
    html: message.html,
    attachments: pack,
  });

  console.log(`[MANAGER REVIEW] requested from ${managerEmail} for ${review.candidateName} (${trigger})`);
  return review;
}

module.exports = { requestManagerReview, reviewUrl, REVIEW_TTL_DAYS };
