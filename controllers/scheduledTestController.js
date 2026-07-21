const { v4: uuidv4 } = require('uuid');
const { Op } = require('sequelize');
const { ScheduledTest, AssessmentSession, Resume, JobDescription, TestResult, VoiceAnswer, Recording } = require('../models/sequelize');
const { calculateHash } = require('../utils/hash');
const { uploadToS3, storageService } = require('../utils/storage');
const { transporter } = require('../utils/email');

exports.scheduleTest = async (req, res, next) => {
  const startTime = Date.now();
  try {
    const { candidateName, candidateEmail, scheduledDateTime, resumeId, jobDescriptionId } = req.body;
    const { files } = req;

    if (!candidateName || !candidateEmail || !scheduledDateTime || !(files?.resume || resumeId) || !(files?.job_description || jobDescriptionId)) {
      return res.status(400).json({ error: 'Required: candidateName, candidateEmail, scheduledDateTime, and resume + job description' });
    }

    const scheduledTime = new Date(scheduledDateTime);
    if (scheduledTime <= new Date()) return res.status(400).json({ error: 'Scheduled time must be in the future' });

    const expiresAt = new Date(scheduledTime.getTime() + 2 * 24 * 60 * 60 * 1000);

    let resumeDoc;
    if (resumeId) {
      resumeDoc = await Resume.findByPk(resumeId);
      if (!resumeDoc) return res.status(404).json({ error: 'Resume not found' });
    } else {
      const resumeFile = files.resume[0];
      const resumeHash = calculateHash(resumeFile.buffer);
      resumeDoc = await Resume.findOne({ where: { hash: resumeHash } });
      if (!resumeDoc) {
        const resumeS3Key = `resumes/${Date.now()}_${resumeFile.originalname}`;
        await uploadToS3(resumeFile.buffer, resumeS3Key, 'application/pdf');
        resumeDoc = await Resume.create({ title: resumeFile.originalname, s3Key: resumeS3Key, filename: resumeFile.originalname, hash: resumeHash, userId: req.user.id });
      }
    }

    let jdDoc;
    if (jobDescriptionId) {
      jdDoc = await JobDescription.findByPk(jobDescriptionId);
      if (!jdDoc) return res.status(404).json({ error: 'Job description not found' });
    } else {
      const jdFile = files.job_description[0];
      const jdHash = calculateHash(jdFile.buffer);
      jdDoc = await JobDescription.findOne({ where: { hash: jdHash } });
      if (!jdDoc) {
        const jdS3Key = `job_descriptions/${Date.now()}_${jdFile.originalname}`;
        await uploadToS3(jdFile.buffer, jdS3Key, 'application/pdf');
        jdDoc = await JobDescription.create({ title: req.body.job_description_title || jdFile.originalname, s3Key: jdS3Key, filename: jdFile.originalname, hash: jdHash, userId: req.user.id });
      }
    }

    const token = uuidv4();
    const testLink = `${process.env.FRONTEND_URL}/assessment/${token}`;

    const scheduledTest = await ScheduledTest.create({
      candidateName, candidateEmail, scheduledDateTime: scheduledTime, expiresAt,
      resumeId: resumeDoc.id, jobDescriptionId: jdDoc.id, testLink, token, userId: req.user.id
    });

    let questionsGenerated = false;
    try {
      await generateQuestionsForScheduledTest(scheduledTest.id);
      questionsGenerated = true;
    } catch (error) {
      console.error('Question generation failed:', error.message);
    }

    let emailSent = false;
    try {
      await sendScheduledTestConfirmationEmail(scheduledTest);
      emailSent = true;
    } catch (error) {
      console.error('Email sending failed:', error.message);
    }

    if (questionsGenerated) {
      scheduledTest.questionsGenerated = true;
      await scheduledTest.save();
    }

    res.status(201).json({
      success: true, message: 'Test scheduled successfully',
      data: { scheduledTestId: scheduledTest.id, candidateName, candidateEmail, scheduledDateTime: scheduledTime, expiresAt, testLink, status: 'scheduled' }
    });
  } catch (error) {
    console.error('Schedule test failed:', error);
    res.status(500).json({ error: 'Failed to schedule test', details: error.message });
  }
};

async function generateQuestionsForScheduledTest(scheduledTestId) {
  const scheduledTest = await ScheduledTest.findByPk(scheduledTestId);
  if (!scheduledTest) return;

  let session = scheduledTest.assessmentSessionId
    ? await AssessmentSession.findByPk(scheduledTest.assessmentSessionId)
    : null;

  if (!session) {
    session = await AssessmentSession.create({
      userId: scheduledTest.userId, candidateEmail: scheduledTest.candidateEmail,
      jobTitle: `Assessment for ${scheduledTest.candidateName}`,
      testLink: scheduledTest.testLink, status: 'pending',
      resumeId: scheduledTest.resumeId, jobDescriptionId: scheduledTest.jobDescriptionId
    });
    scheduledTest.assessmentSessionId = session.id;
    await scheduledTest.save();
  }

  try {
    const axios = require('axios');
    const FormData = require('form-data');
    const { storageService } = require('../utils/storage');

    const [resume, jd] = await Promise.all([
      Resume.findByPk(scheduledTest.resumeId),
      JobDescription.findByPk(scheduledTest.jobDescriptionId)
    ]);

    if (!resume || !jd) {
      console.warn('Resume or JD not found for question generation');
      return;
    }

    const resumeUrl = await storageService.getSignedViewUrl(resume.s3Key);
    const jdUrl = await storageService.getSignedViewUrl(jd.s3Key);

    const [resumeResp, jdResp] = await Promise.all([
      axios.get(resumeUrl, { responseType: 'arraybuffer' }),
      axios.get(jdUrl, { responseType: 'arraybuffer' })
    ]);

    const formData = new FormData();
    formData.append('resume', Buffer.from(resumeResp.data), resume.filename);
    formData.append('job_description', Buffer.from(jdResp.data), jd.filename);

    const [mcqResponse, voiceResponse] = await Promise.allSettled([
      axios.post(process.env.MCQ_GENERATION_API, formData, { headers: formData.getHeaders(), timeout: 120000 }),
      axios.post(process.env.VOICE_GENERATION_API, formData, { headers: formData.getHeaders(), timeout: 120000 })
    ]);

    if (mcqResponse.status === 'fulfilled' && mcqResponse.value.data?.questions) {
      session.questions = mcqResponse.value.data.questions;
    }
    if (voiceResponse.status === 'fulfilled' && voiceResponse.value.data?.voiceQuestions) {
      session.voiceQuestions = voiceResponse.value.data.voiceQuestions;
    }

    await session.save();
  } catch (error) {
    console.error('Error generating questions:', error.message);
  }
}

async function sendScheduledTestConfirmationEmail(scheduledTest) {
  const mailOptions = {
    from: `"SkillMatrix AI" <${process.env.EMAIL_USER}>`,
    to: scheduledTest.candidateEmail,
    subject: 'Assessment Scheduled - SkillMatrix AI',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #2563eb;">Assessment Scheduled</h2>
        <p>Dear ${scheduledTest.candidateName},</p>
        <p>An assessment has been scheduled for you.</p>
        <p><strong>Scheduled Time:</strong> ${new Date(scheduledTest.scheduledDateTime).toLocaleString()}</p>
        <p><strong>Expires:</strong> ${new Date(scheduledTest.expiresAt).toLocaleString()}</p>
        <div style="text-align: center; margin: 20px 0;">
          <a href="${scheduledTest.testLink}" 
             style="background-color: #2563eb; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px;">
            Start Assessment
          </a>
        </div>
      </div>
    `
  };
  await transporter.sendMail(mailOptions);
}

exports.list = async (req, res, next) => {
  try {
    const { status, page = 1, limit = 10, search } = req.query;
    const limitNum = parseInt(limit);
    const pageNum = parseInt(page);
    const skip = (pageNum - 1) * limitNum;
    let query = { userId: req.user.id };
    if (status) query.status = status;

    // This list is paginated server-side, so search has to happen here - the
    // client only ever holds one page and cannot filter to rows it never got.
    const term = (search || '').trim();
    if (term) {
      query[Op.or] = [
        { candidateName: { [Op.like]: `%${term}%` } },
        { candidateEmail: { [Op.like]: `%${term}%` } },
      ];
    }

    const scheduledTests = await ScheduledTest.findAll({
      where: query,
      order: [['scheduledDateTime', 'DESC']],
      offset: skip,
      limit: limitNum
    });

    const data = await Promise.all(scheduledTests.map(async (t) => {
      const plain = t.get({ plain: true });
      const [resume, jobDescription, assessmentSession] = await Promise.all([
        plain.resumeId ? Resume.findByPk(plain.resumeId, { attributes: ['id', 'title', 'filename'] }) : null,
        plain.jobDescriptionId ? JobDescription.findByPk(plain.jobDescriptionId, { attributes: ['id', 'title', 'filename'] }) : null,
        plain.assessmentSessionId ? AssessmentSession.findByPk(plain.assessmentSessionId, { attributes: ['id', 'status', 'completedAt'] }) : null
      ]);
      return { ...plain, resumeId: resume, jobDescriptionId: jobDescription, assessmentSession };
    }));

    const total = await ScheduledTest.count({ where: query });

    res.status(200).json({
      success: true, data,
      pagination: { page: pageNum, limit: limitNum, total, pages: Math.ceil(total / limitNum) }
    });
  } catch (error) {
    console.error('Error fetching scheduled tests:', error);
    res.status(500).json({ error: 'Failed to fetch scheduled tests' });
  }
};

exports.getById = async (req, res, next) => {
  try {
    const test = await ScheduledTest.findOne({ where: { id: req.params.id, userId: req.user.id } });
    if (!test) return res.status(404).json({ error: 'Scheduled test not found' });
    const plain = test.get({ plain: true });
    const [resume, jobDescription, assessmentSession] = await Promise.all([
      plain.resumeId ? Resume.findByPk(plain.resumeId) : null,
      plain.jobDescriptionId ? JobDescription.findByPk(plain.jobDescriptionId) : null,
      plain.assessmentSessionId ? AssessmentSession.findByPk(plain.assessmentSessionId) : null
    ]);
    res.status(200).json({ success: true, data: { ...plain, resumeId: resume, jobDescriptionId: jobDescription, assessmentSession } });
  } catch (error) {
    console.error('Error fetching scheduled test:', error);
    res.status(500).json({ error: 'Failed to fetch scheduled test' });
  }
};

exports.update = async (req, res, next) => {
  try {
    const { candidateName, candidateEmail, scheduledDateTime } = req.body;
    const test = await ScheduledTest.findOne({ where: { id: req.params.id, userId: req.user.id } });
    if (!test) return res.status(404).json({ error: 'Scheduled test not found' });
    if (test.status !== 'scheduled') return res.status(400).json({ error: 'Cannot update test that has already started' });

    const scheduledTime = new Date(scheduledDateTime);
    if (scheduledTime <= new Date()) return res.status(400).json({ error: 'Scheduled time must be in the future' });

    test.candidateName = candidateName || test.candidateName;
    test.candidateEmail = candidateEmail || test.candidateEmail;
    test.scheduledDateTime = scheduledTime;
    test.expiresAt = new Date(scheduledTime.getTime() + 2 * 24 * 60 * 60 * 1000);
    await test.save();

    res.status(200).json({ success: true, message: 'Updated successfully', data: test });
  } catch (error) {
    console.error('Error updating scheduled test:', error);
    res.status(500).json({ error: 'Failed to update scheduled test' });
  }
};

exports.cancel = async (req, res, next) => {
  try {
    const test = await ScheduledTest.findOne({ where: { id: req.params.id, userId: req.user.id } });
    if (!test) return res.status(404).json({ error: 'Scheduled test not found' });
    if (test.status === 'completed') return res.status(400).json({ error: 'Cannot cancel completed test' });

    test.status = 'cancelled';
    await test.save();
    res.status(200).json({ success: true, message: 'Cancelled successfully' });
  } catch (error) {
    console.error('Error cancelling scheduled test:', error);
    res.status(500).json({ error: 'Failed to cancel scheduled test' });
  }
};

exports.validateScheduledAssessment = async (req, res, next) => {
  try {
    const { token } = req.params;
    const scheduledTest = await ScheduledTest.findOne({ where: { token } });

    if (!scheduledTest) {
      return res.status(404).json({ valid: false, error: 'Assessment link not found', code: 'INVALID_TOKEN' });
    }

    const now = new Date();

    if (scheduledTest.status === 'completed') {
      return res.status(410).json({ valid: false, error: 'Assessment already completed', code: 'ALREADY_COMPLETED' });
    }
    if (now > scheduledTest.expiresAt) {
      scheduledTest.status = 'expired';
      await scheduledTest.save();
      return res.status(410).json({ valid: false, error: 'Assessment link has expired', code: 'EXPIRED' });
    }
    if (now < scheduledTest.scheduledDateTime) {
      return res.status(403).json({ valid: false, error: `Available from ${scheduledTest.scheduledDateTime.toLocaleString()}`, code: 'NOT_YET_ACTIVE' });
    }
    if (scheduledTest.status === 'cancelled') {
      return res.status(410).json({ valid: false, error: 'Assessment cancelled', code: 'CANCELLED' });
    }

    if (scheduledTest.status === 'scheduled') {
      scheduledTest.status = 'active';
      scheduledTest.activatedAt = now;
      await scheduledTest.save();
    }

    res.status(200).json({
      valid: true, data: {
        candidateName: scheduledTest.candidateName, candidateEmail: scheduledTest.candidateEmail,
        expiresAt: scheduledTest.expiresAt, type: 'scheduled'
      }
    });
  } catch (error) {
    console.error('Error validating scheduled assessment:', error);
    res.status(500).json({ valid: false, error: 'Server error' });
  }
};

exports.getByAssessmentSession = async (req, res, next) => {
  try {
    const { assessmentSessionId } = req.params;
    const test = await ScheduledTest.findOne({ where: { assessmentSessionId, userId: req.user.id } });
    if (!test) return res.status(404).json({ success: false, error: 'Not found' });
    const plain = test.get({ plain: true });
    const [resume, jobDescription, assessmentSession] = await Promise.all([
      plain.resumeId ? Resume.findByPk(plain.resumeId) : null,
      plain.jobDescriptionId ? JobDescription.findByPk(plain.jobDescriptionId) : null,
      plain.assessmentSessionId ? AssessmentSession.findByPk(plain.assessmentSessionId) : null
    ]);
    res.status(200).json({ success: true, data: { ...plain, resumeId: resume, jobDescriptionId: jobDescription, assessmentSession } });
  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({ success: false, error: 'Failed' });
  }
};

exports.getDetails = async (req, res, next) => {
  try {
    const test = await ScheduledTest.findByPk(req.params.id);
    if (!test) return res.status(404).json({ error: 'Test not found' });
    if (test.userId !== req.user.id && !req.user.isAdmin) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const plain = test.get({ plain: true });
    const [resume, jobDescription] = await Promise.all([
      plain.resumeId ? Resume.findByPk(plain.resumeId) : null,
      plain.jobDescriptionId ? JobDescription.findByPk(plain.jobDescriptionId) : null
    ]);
    const testData = { ...plain, resumeId: resume, jobDescriptionId: jobDescription };

    if (test.assessmentSessionId) {
      const sessionDoc = await AssessmentSession.findByPk(test.assessmentSessionId);
      let session = null;
      if (sessionDoc) {
        const sessionPlain = sessionDoc.get({ plain: true });
        const [testResult, voiceAnswers, recording] = await Promise.all([
          sessionPlain.testResultId ? TestResult.findByPk(sessionPlain.testResultId) : null,
          VoiceAnswer.findAll({
            where: { assessmentSessionId: sessionPlain.id },
            attributes: ['questionId', 'question', 'answer', 'audioPath', 'durationSec', 'valid', 'audioAnalysis', 'textEvaluation']
          }),
          sessionPlain.recordingId ? Recording.findByPk(sessionPlain.recordingId, { attributes: ['videoPath', 'screenPath', 'videoAnalysis'] }) : null
        ]);
        session = { ...sessionPlain, testResult, voiceAnswers, recording };
      }

      return res.json({ success: true, data: { ...testData, assessmentSession: session } });
    }

    res.json({ success: true, data: testData });
  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({ error: 'Failed' });
  }
};
