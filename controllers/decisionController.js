const { CandidateDecision, AssessmentSession, ScheduledTest, Interview } = require('../models/sequelize');

exports.list = async (req, res, next) => {
  try {
    const decisions = await CandidateDecision.findAll({
      where: { decidedById: req.user.id },
      order: [['decidedAt', 'DESC']]
    });

    const scheduledTestIds = [...new Set(decisions.map(d => d.scheduledTestId).filter(Boolean))];
    const interviewIds = [...new Set(decisions.map(d => d.interviewId).filter(Boolean))];
    const [scheduledTests, interviews] = await Promise.all([
      scheduledTestIds.length ? ScheduledTest.findAll({ where: { id: scheduledTestIds } }) : [],
      interviewIds.length ? Interview.findAll({ where: { id: interviewIds } }) : []
    ]);
    const stMap = Object.fromEntries(scheduledTests.map(s => [s.id, s.get({ plain: true })]));
    const ivMap = Object.fromEntries(interviews.map(i => [i.id, i.get({ plain: true })]));

    const data = decisions.map(d => {
      const plain = d.get({ plain: true });
      plain.scheduledTest = plain.scheduledTestId ? (stMap[plain.scheduledTestId] || null) : null;
      plain.interview = plain.interviewId ? (ivMap[plain.interviewId] || null) : null;
      return plain;
    });

    res.status(200).json(data);
  } catch (error) {
    console.error('Error fetching decisions:', error);
    res.status(500).json({ error: 'Failed to fetch decisions' });
  }
};

exports.getByScheduledTest = async (req, res, next) => {
  try {
    const { scheduledTestId } = req.params;
    const decision = await CandidateDecision.findOne({ where: { scheduledTestId } });
    res.json({ success: true, data: decision || null });
  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({ error: 'Failed' });
  }
};

exports.getById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const decision = await CandidateDecision.findByPk(id);
    if (!decision) return res.status(404).json({ error: 'Decision not found' });

    const plain = decision.get({ plain: true });
    if (plain.scheduledTestId) {
      plain.scheduledTest = (await ScheduledTest.findByPk(plain.scheduledTestId))?.get({ plain: true }) || null;
    }
    if (plain.interviewId) {
      plain.interview = (await Interview.findByPk(plain.interviewId))?.get({ plain: true }) || null;
    }

    res.json({ success: true, data: plain });
  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({ error: 'Failed' });
  }
};

exports.makeDecision = async (req, res, next) => {
  try {
    const { assessmentSessionId, scheduledTestId, interviewId, decision, offerDetails, rejectionReason, rejectionFeedback } = req.body;
    if (!assessmentSessionId || !decision) return res.status(400).json({ error: 'assessmentSessionId and decision are required' });

    const candidateDecision = await CandidateDecision.create({
      assessmentSessionId, scheduledTestId: scheduledTestId || null, interviewId: interviewId || null,
      decision, offerDetails: offerDetails || null, rejectionReason: rejectionReason || null,
      rejectionFeedback: rejectionFeedback || null, decidedById: req.user.id
    });

    res.status(201).json({ success: true, data: candidateDecision });
  } catch (error) {
    console.error('Error making decision:', error);
    res.status(500).json({ error: 'Failed to save decision' });
  }
};

exports.selectCandidate = async (req, res, next) => {
  try {
    const { assessmentSessionId, scheduledTestId, candidateName, candidateEmail, position, salary, startDate, benefits, notes } = req.body;

    const decisionData = {
      assessmentSessionId: assessmentSessionId || null,
      scheduledTestId: scheduledTestId || null,
      decision: 'selected',
      offerDetails: { position, salary, startDate: startDate ? new Date(startDate) : null, benefits, notes },
      decidedById: req.user.id
    };

    let candidateDecision = await CandidateDecision.findOne({ where: { assessmentSessionId } });
    if (candidateDecision) {
      await CandidateDecision.update(decisionData, { where: { assessmentSessionId } });
      candidateDecision = await CandidateDecision.findOne({ where: { assessmentSessionId } });
    } else {
      candidateDecision = await CandidateDecision.create(decisionData);
    }

    res.json({ success: true, data: candidateDecision });
  } catch (error) {
    console.error('Error selecting candidate:', error);
    res.status(500).json({ error: 'Failed' });
  }
};

exports.rejectCandidate = async (req, res, next) => {
  try {
    const { assessmentSessionId, scheduledTestId, reason, customReason, feedback } = req.body;

    const decisionData = {
      assessmentSessionId: assessmentSessionId || null,
      scheduledTestId: scheduledTestId || null,
      decision: 'rejected',
      rejectionReason: reason || 'requirements-not-matching',
      customRejectionReason: customReason || '',
      rejectionFeedback: feedback || '',
      emailSent: true,
      emailSentAt: new Date(),
      decidedById: req.user.id
    };

    let candidateDecision = await CandidateDecision.findOne({ where: { assessmentSessionId } });
    if (candidateDecision) {
      await CandidateDecision.update(decisionData, { where: { assessmentSessionId } });
      candidateDecision = await CandidateDecision.findOne({ where: { assessmentSessionId } });
    } else {
      candidateDecision = await CandidateDecision.create(decisionData);
    }

    res.json({ success: true, message: 'Candidate rejected' });
  } catch (error) {
    console.error('Error rejecting candidate:', error);
    res.status(500).json({ error: 'Failed to reject candidate' });
  }
};
