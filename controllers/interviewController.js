const { v4: uuidv4 } = require('uuid');
const { Interview, ScheduledTest, InterviewBotSession, InterviewTurn } = require('../models/sequelize');
const { transporter } = require('../utils/email');
const { sendAiInterviewInvite } = require('../services/interviewEmailService');

// Builds the token-gated in-app interview room URL the candidate opens. Mirrors
// the ScheduledTest testLink convention (`${FRONTEND_URL}/assessment/:token`).
function buildRoomLink(roomToken) {
  return `${process.env.FRONTEND_URL}/interview/${roomToken}`;
}

function roomExpiryFrom(when) {
  const expiryHours = Number(process.env.INTERVIEW_ROOM_EXPIRY_HOURS) || 48;
  return new Date(when.getTime() + expiryHours * 60 * 60 * 1000);
}

// Idempotently provision the in-app interview room for a scheduled test. Called
// both by the standalone scheduler and by scheduleTest when aiBot is enabled, so
// the candidate can join /interview using a token derived from their assessment.
async function ensureInterviewForScheduledTest(scheduledTest, userId) {
  const existing = await Interview.findOne({ where: { scheduledTestId: scheduledTest.id } });
  if (existing) return existing;
  const when = scheduledTest.scheduledDateTime ? new Date(scheduledTest.scheduledDateTime) : new Date();
  const roomToken = uuidv4();
  return Interview.create({
    scheduledTestId: scheduledTest.id,
    candidateName: scheduledTest.candidateName,
    candidateEmail: scheduledTest.candidateEmail,
    jobTitle: scheduledTest.jobTitle || `Assessment for ${scheduledTest.candidateName}`,
    interviewDateTime: when,
    interviewPlatform: 'SkillMatrix AI',
    meetingLink: buildRoomLink(roomToken),
    roomToken,
    roomExpiresAt: roomExpiryFrom(when),
    status: 'scheduled',
    scheduledById: userId,
  });
}
exports.ensureInterviewForScheduledTest = ensureInterviewForScheduledTest;

exports.schedule = async (req, res, next) => {
  try {
    const { scheduledTestId, candidateName, candidateEmail, jobTitle, interviewDateTime } = req.body;

    if (!scheduledTestId || !candidateName || !candidateEmail || !jobTitle || !interviewDateTime) {
      return res.status(400).json({ success: false, error: 'Missing required fields' });
    }

    const when = new Date(interviewDateTime);
    const roomToken = uuidv4();
    const roomExpiresAt = roomExpiryFrom(when);
    const roomLink = buildRoomLink(roomToken);

    // The interview always runs in-app now — platform is 'SkillMatrix AI' and the
    // link points at our own room, never an external meeting.
    const interview = await Interview.create({
      scheduledTestId, candidateName, candidateEmail, jobTitle,
      interviewDateTime: when,
      interviewPlatform: 'SkillMatrix AI',
      meetingLink: roomLink,
      roomToken,
      roomExpiresAt,
      status: 'scheduled',
      scheduledById: req.user.id,
    });

    let emailSent = false;
    try {
      await sendAiInterviewInvite({
        candidateName, candidateEmail, jobTitle,
        roomLink, interviewDateTime: when, expiresAt: roomExpiresAt,
        companyName: req.user?.companyName || 'SkillMatrix',
      });
      emailSent = true;
    } catch (mailErr) {
      console.error('[Interview] Room-link email failed:', mailErr?.message || mailErr);
    }

    res.status(201).json({ success: true, data: interview, emailSent });
  } catch (error) {
    console.error('Error scheduling interview:', error);
    res.status(500).json({ error: 'Failed to schedule interview' });
  }
};

// Public (no auth): candidate opens `${FRONTEND_URL}/interview/:roomToken`; the
// room page calls this to validate the link. Mirrors
// scheduledTestController.validateScheduledAssessment.
exports.validateRoom = async (req, res, next) => {
  try {
    const { roomToken } = req.params;
    const interview = await Interview.findOne({ where: { roomToken } });

    if (!interview) {
      return res.status(404).json({ valid: false, error: 'Interview link not found', code: 'INVALID_TOKEN' });
    }

    const now = new Date();

    if (interview.status === 'completed') {
      return res.status(410).json({ valid: false, error: 'This interview has already been completed', code: 'ALREADY_COMPLETED' });
    }
    if (interview.status === 'cancelled') {
      return res.status(410).json({ valid: false, error: 'This interview was cancelled', code: 'CANCELLED' });
    }
    if (interview.roomExpiresAt && now > interview.roomExpiresAt) {
      if (interview.status !== 'expired') { interview.status = 'expired'; await interview.save(); }
      return res.status(410).json({ valid: false, error: 'This interview link has expired', code: 'EXPIRED' });
    }
    if (interview.interviewDateTime && now < interview.interviewDateTime) {
      return res.status(403).json({
        valid: false, code: 'NOT_YET_ACTIVE',
        error: `Your interview is available from ${new Date(interview.interviewDateTime).toLocaleString()}`,
        availableAt: interview.interviewDateTime,
      });
    }

    // First valid access activates the room (scheduled → active).
    if (interview.status === 'scheduled') {
      interview.status = 'active';
      interview.activatedAt = now;
      await interview.save();
    }

    res.status(200).json({
      valid: true,
      data: {
        interviewId: interview.id,
        candidateName: interview.candidateName,
        candidateEmail: interview.candidateEmail,
        jobTitle: interview.jobTitle,
        scheduledTestId: interview.scheduledTestId,
        roomExpiresAt: interview.roomExpiresAt,
      },
    });
  } catch (error) {
    console.error('Error validating interview room:', error);
    res.status(500).json({ valid: false, error: 'Server error' });
  }
};

exports.getByScheduledTest = async (req, res, next) => {
  try {
    const { scheduledTestId } = req.params;
    const interview = await Interview.findOne({ where: { scheduledTestId } });
    if (!interview) return res.json({ success: true, data: null });

    // Attach the bot session + its turns so HR can review the AI interview
    // (transcript, per-turn evaluation) alongside the summary/rating.
    let botSession = null;
    let turns = [];
    if (interview.botSessionId) {
      botSession = await InterviewBotSession.findByPk(interview.botSessionId);
      if (botSession) {
        turns = await InterviewTurn.findAll({
          where: { interviewBotSessionId: botSession.id },
          order: [['turnIndex', 'ASC']],
        });
      }
    }

    res.json({ success: true, data: { ...interview.get({ plain: true }), botSession, turns } });
  } catch (error) {
    console.error('Error fetching interview:', error);
    res.status(500).json({ error: 'Failed' });
  }
};

exports.update = async (req, res, next) => {
  try {
    const { id } = req.params;
    const updates = req.body;
    const [affected] = await Interview.update(updates, { where: { id } });
    if (!affected) return res.status(404).json({ error: 'Interview not found' });
    const interview = await Interview.findByPk(id);
    res.json({ success: true, data: interview });
  } catch (error) {
    console.error('Error updating interview:', error);
    res.status(500).json({ error: 'Failed to update interview' });
  }
};

exports.feedback = async (req, res, next) => {
  try {
    const { interviewId, feedback, rating, strengths, areasForImprovement, recommendation } = req.body;
    const interview = await Interview.findByPk(interviewId);
    if (!interview) return res.status(404).json({ error: 'Interview not found' });

    interview.feedback = feedback || interview.feedback;
    interview.rating = rating || interview.rating;
    interview.feedbackSummary = strengths ? `Strengths: ${strengths}. Areas: ${areasForImprovement}.` : interview.feedbackSummary;
    interview.status = 'completed';
    await interview.save();

    res.json({ success: true, data: interview });
  } catch (error) {
    console.error('Error submitting feedback:', error);
    res.status(500).json({ error: 'Failed to submit feedback' });
  }
};

exports.sendInvitation = async (req, res, next) => {
  try {
    const { interviewDetails } = req.body;
    const { sendInterviewInvitation } = require('../services/interviewEmailService');
    const result = await sendInterviewInvitation(req.body.candidateId, req.body.assessmentSessionId, interviewDetails, req.user.id);
    res.status(200).json(result);
  } catch (error) {
    console.error('Error sending invitation:', error);
    res.status(500).json({ error: 'Failed to send invitation' });
  }
};

exports.ensureBySession = async (req, res, next) => {
  try {
    const { scheduledTestId, candidateName, candidateEmail, jobTitle, interviewDateTime } = req.body;
    let interview = await Interview.findOne({ where: { scheduledTestId } });

    if (!interview) {
      const when = interviewDateTime ? new Date(interviewDateTime) : new Date();
      const roomToken = uuidv4();
      interview = await Interview.create({
        scheduledTestId, candidateName, candidateEmail, jobTitle,
        interviewDateTime: when,
        interviewPlatform: 'SkillMatrix AI',
        meetingLink: buildRoomLink(roomToken),
        roomToken,
        roomExpiresAt: roomExpiryFrom(when),
        status: 'scheduled', scheduledById: req.user.id
      });
    }

    res.json({ success: true, data: interview });
  } catch (error) {
    console.error('Error ensuring interview:', error);
    res.status(500).json({ error: 'Failed' });
  }
};

exports.updateStatus = async (req, res, next) => {
  try {
    const { interviewId, status } = req.body;
    await Interview.update({ status }, { where: { id: interviewId } });
    const interview = await Interview.findByPk(interviewId);
    res.json({ success: true, data: interview });
  } catch (error) {
    console.error('Error updating status:', error);
    res.status(500).json({ error: 'Failed' });
  }
};
