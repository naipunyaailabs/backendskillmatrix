const SqlModels = require('../models/sequelize');
const { checkAcceptanceGrant } = require('../utils/offerAcceptance');
const { markOfferAccepted, markOfferDeclined } = require('../services/offerRecordService');

// Candidate-facing offer response. These endpoints are deliberately unauthenticated:
// the candidate has no SkillMatrix account, so the opaque acceptanceToken from the
// offer email is the only credential. All authorisation lives in
// checkAcceptanceGrant() (utils/offerAcceptance.js), which is fully unit tested.
//
// Accepting is what sets acceptedAt, which starts the +7d / +14d resignation
// document cadence — see utils/followUpRules.js.

// Terminal states are not errors from the candidate's point of view: someone
// re-opening their own link after accepting should be told what happened.
const REASON_STATUS = {
  'invalid-token': 404,
  expired: 410,
  'not-sent': 404,
  'already-accepted': 200,
  'already-declined': 200,
};

const REASON_MESSAGE = {
  'invalid-token': 'This offer link is not valid. Please check the link in your email or contact HR.',
  expired: 'This offer link has expired. Please contact HR for a new one.',
  'not-sent': 'This offer is not available to respond to yet. Please contact HR.',
  'already-accepted': 'You have already accepted this offer.',
  'already-declined': 'You have already declined this offer.',
};

async function findByToken(token) {
  if (!token) return null;
  return SqlModels.OfferLetter.findOne({ where: { acceptanceToken: token } });
}

function publicView(offer) {
  return {
    candidateName: offer.candidateName,
    position: offer.position,
    startDate: offer.startDate,
    status: offer.status,
    acceptedAt: offer.acceptedAt,
    declinedAt: offer.declinedAt,
  };
}

// GET /api/offers/respond/:token — what the candidate sees before deciding.
exports.getOffer = async (req, res) => {
  try {
    const offer = await findByToken(req.params.token);
    const check = checkAcceptanceGrant(offer, { token: req.params.token });

    if (!check.ok) {
      return res.status(REASON_STATUS[check.reason] || 400).json({
        success: false,
        reason: check.reason,
        message: REASON_MESSAGE[check.reason] || 'This offer link cannot be used.',
        // Terminal states still show the offer so the page can confirm which one.
        offer: offer && check.reason.startsWith('already-') ? publicView(offer) : undefined,
      });
    }

    return res.json({ success: true, offer: publicView(offer) });
  } catch (error) {
    console.error('[OFFER RESPONSE] getOffer failed:', error?.message || error);
    return res.status(500).json({ success: false, error: 'Could not load this offer.' });
  }
};

function respond(action) {
  return async (req, res) => {
    try {
      const offer = await findByToken(req.params.token);
      const check = checkAcceptanceGrant(offer, { token: req.params.token });

      if (!check.ok) {
        return res.status(REASON_STATUS[check.reason] || 400).json({
          success: false,
          reason: check.reason,
          message: REASON_MESSAGE[check.reason] || 'This offer link cannot be used.',
        });
      }

      if (action === 'accept') {
        await markOfferAccepted(offer);
        console.log(`[OFFER RESPONSE] ${offer.candidateEmail} accepted offer ${offer.id}`);
      } else {
        await markOfferDeclined(offer, { reason: req.body?.reason || null });
        console.log(`[OFFER RESPONSE] ${offer.candidateEmail} declined offer ${offer.id}`);
      }

      return res.json({ success: true, offer: publicView(offer) });
    } catch (error) {
      console.error(`[OFFER RESPONSE] ${action} failed:`, error?.message || error);
      return res.status(500).json({ success: false, error: 'Could not record your response.' });
    }
  };
}

exports.acceptOffer = respond('accept');
exports.declineOffer = respond('decline');
