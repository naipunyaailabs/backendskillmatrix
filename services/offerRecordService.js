const { Op } = require('sequelize');
const SqlModels = require('../models/sequelize');
const { createAcceptanceGrant } = require('../utils/offerAcceptance');

// Single place where "an offer went out to a candidate" becomes a durable record.
//
// Before this existed, only the industrial-offer generator persisted an
// OfferLetter row; /api/candidates/select and /api/offers/finalize generated a
// PDF, emailed it and returned nothing. Nothing downstream could act on those
// offers — you cannot chase an acceptance you never recorded — which blocked the
// whole post-offer follow-up cadence (utils/followUpRules.js).
//
// Every offer-sending path must call recordOfferSent() so that:
//   - sentAt starts the +48h acceptance-chaser clock
//   - the candidate gets a token-gated acceptance link
//   - the sweeper has a row to find

function acceptanceUrl(token) {
  const base = process.env.PUBLIC_WEB_BASE_URL || 'https://app.skillmatrix.local';
  return `${base.replace(/\/$/, '')}/offer/respond/${token}`;
}

// Records a dispatched offer and returns { offerLetter, acceptanceUrl }.
//
// `offerLetterId` targets an existing row (the industrial generator already
// created one); omit it and a row is created for the ad-hoc offer paths. Safe to
// call more than once for the same offer — an already-sent offer keeps its
// original sentAt and token so the cadence clock is never silently restarted.
async function recordOfferSent({
  offerLetterId = null,
  candidateId = null,
  assessmentSessionId = null,
  companyId,
  s3Key,
  filename,
  candidateName,
  candidateEmail,
  position,
  salary = null,
  startDate = null,
  offerDetails = null,
  now = new Date(),
} = {}) {
  if (!candidateEmail) throw new Error('recordOfferSent requires a candidateEmail');
  if (!s3Key) throw new Error('recordOfferSent requires the stored offer PDF key');

  let offerLetter = offerLetterId ? await SqlModels.OfferLetter.findByPk(offerLetterId) : null;

  // No explicit id: fall back to the live offer for this assessment session.
  //
  // Without this, a recruiter pressing Select twice — or retrying after a failed
  // send — created a SECOND offer row with its own token and its own follow-up
  // cadence, so the candidate got two valid acceptance links and duplicate
  // chaser emails. One live offer per session is the invariant.
  if (!offerLetter && assessmentSessionId) {
    offerLetter = await SqlModels.OfferLetter.findOne({
      where: {
        assessmentSessionId,
        status: { [Op.in]: ['sent', 'accepted'] },
      },
      order: [['generatedAt', 'DESC']],
    });
  }

  // Re-sending an offer must not reset the clock or invalidate a live link.
  if (offerLetter && offerLetter.status === 'sent' && offerLetter.sentAt && offerLetter.acceptanceToken) {
    // Keep the token and sentAt, but let a regenerated PDF replace the old one.
    if (s3Key && s3Key !== offerLetter.s3Key) await offerLetter.update({ s3Key, filename: filename || offerLetter.filename });
    return { offerLetter, acceptanceUrl: acceptanceUrl(offerLetter.acceptanceToken) };
  }

  // An already-accepted offer must never be silently reopened by a re-send.
  if (offerLetter && offerLetter.status === 'accepted') {
    return { offerLetter, acceptanceUrl: acceptanceUrl(offerLetter.acceptanceToken) };
  }

  const grant = createAcceptanceGrant({ now });
  const fields = {
    status: 'sent',
    sentAt: now,
    acceptanceToken: grant.token,
    acceptanceTokenExpiresAt: grant.expiresAt,
  };

  if (offerLetter) {
    await offerLetter.update(fields);
  } else {
    offerLetter = await SqlModels.OfferLetter.create({
      candidateId,
      assessmentSessionId,
      companyId,
      s3Key,
      filename: filename || s3Key.split('/').pop(),
      candidateName: candidateName || candidateEmail,
      candidateEmail,
      position: position || 'Position',
      salary: salary === null || salary === undefined ? null : String(salary),
      startDate: startDate || null,
      offerDetails,
      generatedAt: now,
      ...fields,
    });
  }

  return { offerLetter, acceptanceUrl: acceptanceUrl(offerLetter.acceptanceToken) };
}

// Marks the offer accepted. This is what starts the +7d / +14d resignation
// document clocks, so it is the single write that the whole back half of the
// cadence depends on.
async function markOfferAccepted(offerLetter, { now = new Date() } = {}) {
  await offerLetter.update({ status: 'accepted', acceptedAt: now });
  return offerLetter;
}

async function markOfferDeclined(offerLetter, { reason = null, now = new Date() } = {}) {
  await offerLetter.update({ status: 'declined', declinedAt: now, declineReason: reason });
  return offerLetter;
}

module.exports = { recordOfferSent, markOfferAccepted, markOfferDeclined, acceptanceUrl };
