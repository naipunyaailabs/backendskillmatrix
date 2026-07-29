const SqlModels = require('../models/sequelize');
const { checkReviewGrant, validateScorecard, RECOMMENDATIONS, SCORE_MIN, SCORE_MAX } = require('../utils/managerReview');
const { resolveManagerRecipient } = require('../utils/managerRouting');
const { requestManagerReview } = require('../services/managerReviewService');

// Hiring/line-manager review endpoints.
//
// The GET/POST pair is deliberately unauthenticated — the manager is not a
// SkillMatrix user and the emailed reviewToken is the credential. Authorisation
// lives entirely in checkReviewGrant() (utils/managerReview.js, unit tested).
// The list endpoint IS authenticated: it is the recruiter's view.

const REASON_STATUS = {
  'invalid-token': 404,
  expired: 410,
  cancelled: 410,
  'already-submitted': 200,
};

const REASON_MESSAGE = {
  'invalid-token': 'This review link is not valid. Please check the link in your email.',
  expired: 'This review link has expired. Please ask the recruiter to send a new one.',
  cancelled: 'This review request was withdrawn.',
  'already-submitted': 'You have already submitted your review for this candidate.',
};

const publicView = (review) => ({
  candidateName: review.candidateName,
  jobTitle: review.jobTitle,
  managerName: review.managerName,
  status: review.status,
  score: review.score,
  recommendation: review.recommendation,
  comments: review.comments,
  submittedAt: review.submittedAt,
  triggeringScore: review.triggeringScore,
  scale: { min: SCORE_MIN, max: SCORE_MAX },
  recommendations: RECOMMENDATIONS,
});

const findByToken = (token) =>
  token ? SqlModels.ManagerReview.findOne({ where: { reviewToken: token } }) : null;

// GET /api/manager/review/:token
exports.getReview = async (req, res) => {
  try {
    const review = await findByToken(req.params.token);
    const check = checkReviewGrant(review, { token: req.params.token });

    if (!check.ok) {
      return res.status(REASON_STATUS[check.reason] || 400).json({
        success: false,
        reason: check.reason,
        message: REASON_MESSAGE[check.reason] || 'This review link cannot be used.',
        review: review && check.reason === 'already-submitted' ? publicView(review) : undefined,
      });
    }

    return res.json({ success: true, review: publicView(review) });
  } catch (error) {
    console.error('[MANAGER REVIEW] getReview failed:', error?.message || error);
    return res.status(500).json({ success: false, error: 'Could not load this review.' });
  }
};

// POST /api/manager/review/:token
exports.submitReview = async (req, res) => {
  try {
    const review = await findByToken(req.params.token);
    const check = checkReviewGrant(review, { token: req.params.token });

    if (!check.ok) {
      return res.status(REASON_STATUS[check.reason] || 400).json({
        success: false,
        reason: check.reason,
        message: REASON_MESSAGE[check.reason] || 'This review link cannot be used.',
      });
    }

    const scorecard = validateScorecard(req.body || {});
    if (!scorecard.valid) {
      return res.status(400).json({ success: false, errors: scorecard.errors });
    }

    await review.update({
      score: scorecard.value.score,
      recommendation: scorecard.value.recommendation,
      comments: scorecard.value.comments,
      status: 'submitted',
      submittedAt: new Date(),
    });

    console.log(
      `[MANAGER REVIEW] ${review.managerEmail} scored ${review.candidateName} ` +
      `${scorecard.value.score}/10 (${scorecard.value.recommendation})`
    );

    return res.json({ success: true, review: publicView(review) });
  } catch (error) {
    console.error('[MANAGER REVIEW] submitReview failed:', error?.message || error);
    return res.status(500).json({ success: false, error: 'Could not save your review.' });
  }
};

// POST /api/manager-reviews — recruiter sends a candidate to the hiring manager.
//
// This is the manual trigger. The score-threshold auto-trigger (client item 9)
// calls the same requestManagerReview() service, so both routes produce identical
// ManagerReview rows and emails.
exports.create = async (req, res) => {
  try {
    const { assessmentSessionId, managerEmail, managerName } = req.body || {};
    if (!assessmentSessionId) {
      return res.status(400).json({ success: false, error: 'assessmentSessionId is required' });
    }

    const assessment = await SqlModels.AssessmentSession.findByPk(assessmentSessionId);
    if (!assessment) {
      return res.status(404).json({ success: false, error: 'Assessment session not found' });
    }
    // Ownership: a recruiter may only send their own candidates out for review.
    if (assessment.userId && assessment.userId !== req.user.id) {
      return res.status(403).json({ success: false, error: 'You do not have access to this candidate' });
    }

    const jd = assessment.jobDescriptionId
      ? await SqlModels.JobDescription.findByPk(assessment.jobDescriptionId)
      : null;

    const recipient = resolveManagerRecipient({
      explicitEmail: managerEmail,
      explicitName: managerName,
      jobDescription: jd,
    });
    if (!recipient.ok) {
      return res.status(400).json({ success: false, error: recipient.error });
    }

    // One outstanding request per candidate/manager pair — re-sending should not
    // hand the manager a second live link for the same candidate.
    const existing = await SqlModels.ManagerReview.findOne({
      where: { assessmentSessionId, managerEmail: recipient.email, status: 'pending' },
    });
    if (existing) {
      return res.status(200).json({
        success: true,
        alreadyPending: true,
        message: 'A review request is already outstanding with this manager.',
        review: publicView(existing),
      });
    }

    let candidateName = assessment.candidateEmail;
    if (assessment.resumeId) {
      const resume = await SqlModels.Resume.findByPk(assessment.resumeId);
      if (resume?.name) candidateName = resume.name;
    }

    const requester = await SqlModels.User.findByPk(req.user.id);

    const review = await requestManagerReview({
      assessmentSessionId,
      jobDescriptionId: assessment.jobDescriptionId || null,
      candidateName,
      candidateEmail: assessment.candidateEmail,
      jobTitle: assessment.jobTitle,
      managerName: recipient.name,
      managerEmail: recipient.email,
      requestedById: req.user.id,
      trigger: 'manual',
      companyName: requester?.companyName || null,
    });

    return res.status(201).json({ success: true, review: publicView(review) });
  } catch (error) {
    console.error('[MANAGER REVIEW] create failed:', error?.message || error);
    return res.status(500).json({ success: false, error: 'Could not send the review request.' });
  }
};

// GET /api/manager-reviews — recruiter-facing list, scoped to the requester.
exports.list = async (req, res) => {
  try {
    const where = { requestedById: req.user.id };
    if (req.query.assessmentSessionId) where.assessmentSessionId = req.query.assessmentSessionId;

    const reviews = await SqlModels.ManagerReview.findAll({
      where,
      order: [['requestedAt', 'DESC']],
      attributes: {
        // Never hand the live review token back through a list endpoint.
        exclude: ['reviewToken'],
      },
    });

    return res.json({ success: true, reviews });
  } catch (error) {
    console.error('[MANAGER REVIEW] list failed:', error?.message || error);
    return res.status(500).json({ success: false, error: 'Could not load manager reviews.' });
  }
};
