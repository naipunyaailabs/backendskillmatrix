const { Interview, ScheduledTest } = require('../models/sequelize');
const { transporter } = require('../utils/email');

exports.schedule = async (req, res, next) => {
  try {
    const { scheduledTestId, candidateName, candidateEmail, jobTitle, interviewDateTime, interviewPlatform, meetingLink } = req.body;

    if (!scheduledTestId || !candidateName || !candidateEmail || !jobTitle || !interviewDateTime || !interviewPlatform) {
      return res.status(400).json({ success: false, error: 'Missing required fields' });
    }

    const interview = await Interview.create({
      scheduledTestId, candidateName, candidateEmail, jobTitle,
      interviewDateTime: new Date(interviewDateTime), interviewPlatform,
      meetingLink: meetingLink || null, status: 'scheduled', scheduledById: req.user.id
    });

    res.status(201).json({ success: true, data: interview });
  } catch (error) {
    console.error('Error scheduling interview:', error);
    res.status(500).json({ error: 'Failed to schedule interview' });
  }
};

exports.getByScheduledTest = async (req, res, next) => {
  try {
    const { scheduledTestId } = req.params;
    const interview = await Interview.findOne({ where: { scheduledTestId } });
    res.json({ success: true, data: interview || null });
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
    const { assessmentSessionId, scheduledTestId, candidateName, candidateEmail, jobTitle, interviewDateTime, platform } = req.body;
    let interview = await Interview.findOne({ where: { scheduledTestId } });

    if (!interview) {
      interview = await Interview.create({
        scheduledTestId, candidateName, candidateEmail, jobTitle,
        interviewDateTime: new Date(interviewDateTime), interviewPlatform: platform || 'Google Meet',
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
