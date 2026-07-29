const SqlModels = require('../models/sequelize');
const { updateStatus, sendCompletionIntimation } = require('../services/backgroundCheckService');
const { BGV_STATUSES, BGV_OUTCOMES } = require('../utils/bgvRules');

// Background verification cases (client items 14 and 18). Recruiter-facing and
// authenticated throughout — unlike the candidate/manager token pages, BGV is
// internal. Vendor updates are relayed by the recruiter or an integration using
// the recruiter's credentials.

const view = (c) => ({
  id: c.id,
  candidateName: c.candidateName,
  candidateEmail: c.candidateEmail,
  jobTitle: c.jobTitle,
  vendorName: c.vendorName,
  vendorReference: c.vendorReference,
  status: c.status,
  outcome: c.outcome,
  notes: c.notes,
  initiatedAt: c.initiatedAt,
  startedAt: c.startedAt,
  completedAt: c.completedAt,
  intimationSentAt: c.intimationSentAt,
  assessmentSessionId: c.assessmentSessionId,
  offerLetterId: c.offerLetterId,
});

// POST /api/background-checks — open a case for a candidate.
exports.create = async (req, res) => {
  try {
    const { assessmentSessionId, offerLetterId, vendorName, vendorEmail, vendorReference } = req.body || {};
    if (!assessmentSessionId && !offerLetterId) {
      return res.status(400).json({ success: false, error: 'assessmentSessionId or offerLetterId is required' });
    }

    let candidateName = null;
    let candidateEmail = null;
    let jobTitle = null;

    if (assessmentSessionId) {
      const session = await SqlModels.AssessmentSession.findByPk(assessmentSessionId);
      if (!session) return res.status(404).json({ success: false, error: 'Assessment session not found' });
      if (session.userId && session.userId !== req.user.id) {
        return res.status(403).json({ success: false, error: 'You do not have access to this candidate' });
      }
      candidateEmail = session.candidateEmail;
      jobTitle = session.jobTitle;
      if (session.resumeId) {
        const resume = await SqlModels.Resume.findByPk(session.resumeId);
        if (resume?.name) candidateName = resume.name;
      }
    }

    if (offerLetterId) {
      const offer = await SqlModels.OfferLetter.findByPk(offerLetterId);
      if (!offer) return res.status(404).json({ success: false, error: 'Offer letter not found' });
      candidateName = candidateName || offer.candidateName;
      candidateEmail = candidateEmail || offer.candidateEmail;
      jobTitle = jobTitle || offer.position;
    }

    if (!candidateEmail) {
      return res.status(400).json({ success: false, error: 'Could not determine the candidate email for this check' });
    }

    // One open case per candidate — re-requesting should surface the existing one.
    const open = await SqlModels.BackgroundCheck.findOne({
      where: {
        requestedById: req.user.id,
        candidateEmail,
        status: ['pending', 'in-progress'],
      },
    });
    if (open) {
      return res.status(200).json({ success: true, alreadyOpen: true, check: view(open) });
    }

    const check = await SqlModels.BackgroundCheck.create({
      assessmentSessionId: assessmentSessionId || null,
      offerLetterId: offerLetterId || null,
      candidateName: candidateName || candidateEmail,
      candidateEmail,
      jobTitle: jobTitle || 'Position',
      vendorName: vendorName || null,
      vendorEmail: vendorEmail || null,
      vendorReference: vendorReference || null,
      requestedById: req.user.id,
      status: 'pending',
    });

    console.log(`[BGV] case opened for ${candidateEmail} by ${req.user.id}`);
    return res.status(201).json({ success: true, check: view(check) });
  } catch (error) {
    console.error('[BGV] create failed:', error?.message || error);
    return res.status(500).json({ success: false, error: 'Could not open the background check.' });
  }
};

// PUT /api/background-checks/:id — advance the case. Completion intimates the
// candidate and the recruiter.
exports.update = async (req, res) => {
  try {
    const check = await SqlModels.BackgroundCheck.findByPk(req.params.id);
    if (!check) return res.status(404).json({ success: false, error: 'Background check not found' });
    if (check.requestedById !== req.user.id) {
      return res.status(403).json({ success: false, error: 'You do not have access to this background check' });
    }

    const { status, outcome, notes, vendorName, vendorReference } = req.body || {};
    if (!status) return res.status(400).json({ success: false, error: 'status is required' });

    const result = await updateStatus(check, { status, outcome, notes, vendorName, vendorReference });
    if (!result.ok) return res.status(400).json({ success: false, error: result.error });

    return res.json({ success: true, check: view(check), intimationSent: result.intimated });
  } catch (error) {
    console.error('[BGV] update failed:', error?.message || error);
    return res.status(500).json({ success: false, error: 'Could not update the background check.' });
  }
};

// POST /api/background-checks/:id/resend-intimation — retry a failed intimation.
exports.resendIntimation = async (req, res) => {
  try {
    const check = await SqlModels.BackgroundCheck.findByPk(req.params.id);
    if (!check) return res.status(404).json({ success: false, error: 'Background check not found' });
    if (check.requestedById !== req.user.id) {
      return res.status(403).json({ success: false, error: 'You do not have access to this background check' });
    }
    if (check.status !== 'completed') {
      return res.status(400).json({ success: false, error: 'Only a completed check can be intimated.' });
    }

    const sent = await sendCompletionIntimation(check);
    return res.json({ success: sent, intimationSent: sent, check: view(check) });
  } catch (error) {
    console.error('[BGV] resend failed:', error?.message || error);
    return res.status(500).json({ success: false, error: 'Could not resend the intimation.' });
  }
};

// GET /api/background-checks — recruiter's cases.
exports.list = async (req, res) => {
  try {
    const where = { requestedById: req.user.id };
    if (req.query.status) where.status = req.query.status;
    if (req.query.assessmentSessionId) where.assessmentSessionId = req.query.assessmentSessionId;

    const checks = await SqlModels.BackgroundCheck.findAll({ where, order: [['initiatedAt', 'DESC']] });
    return res.json({
      success: true,
      checks: checks.map(view),
      statuses: BGV_STATUSES,
      outcomes: BGV_OUTCOMES,
    });
  } catch (error) {
    console.error('[BGV] list failed:', error?.message || error);
    return res.status(500).json({ success: false, error: 'Could not load background checks.' });
  }
};
