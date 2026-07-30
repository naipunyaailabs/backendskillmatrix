const { v4: uuidv4 } = require('uuid');
const { Op } = require('sequelize');
const { ScheduledTest, AssessmentSession, Resume, JobDescription, TestResult, VoiceAnswer, Recording, User } = require('../models/sequelize');
const { calculateHash } = require('../utils/hash');
const { uploadToS3, storageService } = require('../utils/storage');
const { transporter } = require('../utils/email');
const { ensureInterviewForScheduledTest } = require('./interviewController');

const VALID_MCQ_DIFFICULTIES = ['easy', 'medium', 'hard'];
function normalizeMcqDifficulty(val) {
  const s = String(val || '').toLowerCase();
  return VALID_MCQ_DIFFICULTIES.includes(s) ? s : 'medium';
}

exports.scheduleTest = async (req, res, next) => {
  const startTime = Date.now();
  try {
    const { candidateName, candidateEmail, scheduledDateTime, resumeId, jobDescriptionId } = req.body;
    const { files } = req;

    // Parse interview mode. MCQ and AI Bot are independent toggles — the
    // recruiter may enable either or both, but at least one is required.
    let interviewMode = { mcq: true, aiBot: false };
    try {
      if (req.body.interviewMode) {
        interviewMode = typeof req.body.interviewMode === 'string'
          ? JSON.parse(req.body.interviewMode)
          : req.body.interviewMode;
      }
    } catch (_) { /* keep default */ }
    interviewMode.mcq = !!interviewMode.mcq;
    interviewMode.aiBot = !!interviewMode.aiBot;
    if (!interviewMode.mcq && !interviewMode.aiBot) {
      return res.status(400).json({ success: false, error: 'Select at least one interview mode (MCQ or AI Bot)' });
    }

    // Parse expiry hours (default 48, min 1, max 720)
    let expiryHours = 48;
    if (req.body.expiryHours) {
      const parsed = parseInt(req.body.expiryHours, 10);
      if (!isNaN(parsed) && parsed >= 1 && parsed <= 720) expiryHours = parsed;
    }

    // Number of MCQs to generate (default 10, min 1)
    let mcqCount = 10;
    if (req.body.mcqCount) {
      const parsed = parseInt(req.body.mcqCount, 10);
      if (!isNaN(parsed) && parsed >= 1) mcqCount = parsed;
    }
    const mcqDifficulty = normalizeMcqDifficulty(req.body.difficulty);

    // If the caller already generated/edited a question set (from /generate-mcq-preview),
    // use it as-is instead of calling the LLM again — otherwise scheduling would silently
    // discard whatever the user previewed/edited and produce a different set.
    let preGeneratedQuestions = null;
    if (req.body.questions) {
      try {
        const parsed = typeof req.body.questions === 'string' ? JSON.parse(req.body.questions) : req.body.questions;
        if (Array.isArray(parsed) && parsed.length > 0) preGeneratedQuestions = parsed;
      } catch (_) { /* fall back to generating fresh */ }
    }

    if (!candidateName || !candidateEmail || !scheduledDateTime || !(files?.resume || resumeId) || !(files?.job_description || jobDescriptionId)) {
      return res.status(400).json({ error: 'Required: candidateName, candidateEmail, scheduledDateTime, and resume + job description' });
    }

    const scheduledTime = new Date(scheduledDateTime);
    if (scheduledTime <= new Date()) return res.status(400).json({ error: 'Scheduled time must be in the future' });

    const expiresAt = new Date(scheduledTime.getTime() + expiryHours * 60 * 60 * 1000);

    // Resume and JD resolution are independent (different tables, different
    // files), so they run concurrently instead of one after another. Measured
    // live: this pair alone was costing ~2s of the ~4.3s total request time.
    const resolveResume = async () => {
      if (resumeId) {
        const doc = await Resume.findByPk(resumeId);
        if (!doc) throw Object.assign(new Error('Resume not found'), { status: 404 });
        return doc;
      }
      const resumeFile = files.resume[0];
      const resumeHash = calculateHash(resumeFile.buffer);
      let doc = await Resume.findOne({ where: { hash: resumeHash } });
      if (!doc) {
        const resumeS3Key = `resumes/${Date.now()}_${resumeFile.originalname}`;
        await uploadToS3(resumeFile.buffer, resumeS3Key, 'application/pdf');
        doc = await Resume.create({ title: resumeFile.originalname, s3Key: resumeS3Key, filename: resumeFile.originalname, hash: resumeHash, userId: req.user.id });
      }
      return doc;
    };

    const resolveJd = async () => {
      if (jobDescriptionId) {
        const doc = await JobDescription.findByPk(jobDescriptionId);
        if (!doc) throw Object.assign(new Error('Job description not found'), { status: 404 });
        return doc;
      }
      const jdFile = files.job_description[0];
      const jdHash = calculateHash(jdFile.buffer);
      let doc = await JobDescription.findOne({ where: { hash: jdHash } });
      if (!doc) {
        const jdS3Key = `job_descriptions/${Date.now()}_${jdFile.originalname}`;
        await uploadToS3(jdFile.buffer, jdS3Key, 'application/pdf');
        doc = await JobDescription.create({ title: req.body.job_description_title || jdFile.originalname, s3Key: jdS3Key, filename: jdFile.originalname, hash: jdHash, userId: req.user.id });
      }
      return doc;
    };

    let resumeDoc, jdDoc;
    try {
      [resumeDoc, jdDoc] = await Promise.all([resolveResume(), resolveJd()]);
    } catch (e) {
      return res.status(e.status || 500).json({ error: e.message });
    }

    const token = uuidv4();
    const testLink = `${process.env.FRONTEND_URL}/assessment/${token}`;

    const scheduledTest = await ScheduledTest.create({
      candidateName, candidateEmail, scheduledDateTime: scheduledTime, expiresAt,
      resumeId: resumeDoc.id, jobDescriptionId: jdDoc.id, testLink, token, userId: req.user.id,
      interviewMode, expiryHours,
    });

    // Conversational AI interview: provision the in-app room up front so the
    // candidate can join it straight from their assessment link.
    if (interviewMode.aiBot) {
      try {
        await ensureInterviewForScheduledTest(scheduledTest, req.user.id);
        console.log(`[ScheduleTest] Provisioned AI interview room for test ${scheduledTest.id}`);
      } catch (e) {
        console.error('[ScheduleTest] Failed to provision AI interview room:', e.message);
      }
    }

    let questionsGenerated = false;
    try {
      if (preGeneratedQuestions) {
        await storePreGeneratedQuestions(scheduledTest, preGeneratedQuestions);
        questionsGenerated = true;
        console.log(`[ScheduleTest] Used ${preGeneratedQuestions.length} pre-generated/edited questions for test ${scheduledTest.id}`);
      } else {
        await generateQuestionsForScheduledTest(scheduledTest.id, interviewMode, mcqCount, mcqDifficulty);
        questionsGenerated = true;
        console.log(`[ScheduleTest] MCQs generated successfully for test ${scheduledTest.id}`);
      }
    } catch (error) {
      console.error('[ScheduleTest] Question generation failed:', error.message);
    }

    // Fire-and-forget, same pattern (and same reason) as the consent email in
    // services/matchService.js: an SMTP round-trip inside the request path
    // measured ~2.3s on its own — over half of the ~4.3s total request time —
    // and the frontend does not gate on `emailSent`, so there is nothing for the
    // recruiter to wait on here.
    setImmediate(() => {
      sendScheduledTestConfirmationEmail(scheduledTest)
        .catch((error) => console.error('Email sending failed:', error.message));
    });
    const emailSent = true; // dispatched, not a guarantee of delivery

    if (questionsGenerated) {
      scheduledTest.questionsGenerated = true;
      await scheduledTest.save();
    }

    const processingTime = `${((Date.now() - startTime) / 1000).toFixed(1)}s`;
    res.status(201).json({
      success: true, message: 'Test scheduled successfully',
      data: {
        scheduledTestId: scheduledTest.id, candidateName, candidateEmail,
        scheduledDateTime: scheduledTime, expiresAt, testLink, status: 'scheduled',
        interviewMode, expiryHours,
        processing: { questionsGenerated, emailSent, processingTime },
      }
    });
  } catch (error) {
    console.error('Schedule test failed:', error);
    res.status(500).json({ error: 'Failed to schedule test', details: error.message });
  }
};

// Stores a question set the caller already generated/edited (e.g. via
// /generate-mcq-preview + in-modal edits) directly onto the assessment session,
// without calling the LLM again.
async function storePreGeneratedQuestions(scheduledTest, questions) {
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

  session.questions = questions;
  await session.save();
}

async function generateQuestionsForScheduledTest(scheduledTestId, interviewMode = { mcq: true, aiBot: false }, mcqCount = 10, mcqDifficulty = 'medium') {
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
      console.warn('[MCQGen] Resume or JD not found for question generation');
      return;
    }

    console.log(`[MCQGen] Fetching files from storage — resume: ${resume.s3Key}, jd: ${jd.s3Key}`);
    const resumeUrl = await storageService.getSignedViewUrl(resume.s3Key);
    const jdUrl = await storageService.getSignedViewUrl(jd.s3Key);

    const [resumeResp, jdResp] = await Promise.all([
      axios.get(resumeUrl, { responseType: 'arraybuffer' }),
      axios.get(jdUrl, { responseType: 'arraybuffer' })
    ]);

    const formData = new FormData();
    formData.append('resume', Buffer.from(resumeResp.data), resume.filename);
    formData.append('job_description', Buffer.from(jdResp.data), jd.filename);
    formData.append('count', String(mcqCount));
    formData.append('difficulty', mcqDifficulty);

    console.log(`[MCQGen] Calling MCQ API (${process.env.MCQ_GENERATION_API}) with count=${mcqCount}, difficulty=${mcqDifficulty}`);

    const [mcqResponse, voiceResponse] = await Promise.allSettled([
      interviewMode.mcq
        ? axios.post(process.env.MCQ_GENERATION_API, formData, { headers: formData.getHeaders(), timeout: 120000 })
        : Promise.resolve(null),
      // Legacy voice-question generation retired: the AI bot interview is now a
      // live conversation driven by interviewOrchestrator, not pre-baked questions.
      Promise.resolve(null),
    ]);

    if (mcqResponse.status === 'fulfilled' && mcqResponse.value?.data) {
      const d = mcqResponse.value.data;
      const qs = d?.['POST Response']?.[0]?.['MCQ with answers']?.questions
               || d?.questions
               || null;
      if (qs) {
        session.questions = qs;
        console.log(`[MCQGen] Stored ${qs.length} MCQ questions`);
      } else {
        console.warn('[MCQGen] MCQ API returned no questions. Response shape:', JSON.stringify(d).slice(0, 300));
      }
    } else if (mcqResponse.status === 'rejected') {
      console.error('[MCQGen] MCQ API call failed:', mcqResponse.reason?.message || mcqResponse.reason);
    }

    if (voiceResponse.status === 'fulfilled' && voiceResponse.value?.data) {
      const vd = voiceResponse.value.data;
      // AI service returns { "POST Response": [ { Questions: { questions: [...] } } ] }.
      const vq = vd?.['POST Response']?.[0]?.Questions?.questions
              || vd?.voiceQuestions
              || null;
      if (vq && vq.length) {
        session.voiceQuestions = vq;
        console.log(`[MCQGen] Stored ${vq.length} voice questions`);
      } else {
        console.warn('[MCQGen] Voice API returned no questions. Response shape:', JSON.stringify(vd).slice(0, 300));
      }
    } else if (voiceResponse.status === 'rejected') {
      console.error('[MCQGen] Voice API call failed:', voiceResponse.reason?.message || voiceResponse.reason);
    }

    await session.save();
  } catch (error) {
    console.error('[MCQGen] Error generating questions:', error.message);
    throw error; // re-throw so caller knows it failed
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

  // Candidate and HR notifications are independent — one failing must not
  // block the other (client item 5: HR must be able to see who is being
  // interviewed, for what role, and when, without relying on the recruiter
  // to remember to forward anything).
  const results = await Promise.allSettled([
    transporter.sendMail(mailOptions),
    sendHrScheduleNotification(scheduledTest),
  ]);
  if (results[0].status === 'rejected') throw results[0].reason;
}

async function sendHrScheduleNotification(scheduledTest) {
  const [hrUser, jobDescription] = await Promise.all([
    User.findByPk(scheduledTest.userId),
    JobDescription.findByPk(scheduledTest.jobDescriptionId),
  ]);
  if (!hrUser?.email) return;

  const jobTitle = jobDescription?.title || 'the scheduled role';
  const mailOptions = {
    from: `"SkillMatrix AI" <${process.env.EMAIL_USER}>`,
    to: hrUser.email,
    subject: `Interview Scheduled — ${scheduledTest.candidateName} for ${jobTitle}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #2563eb;">AI Interview Scheduled</h2>
        <p>Dear ${hrUser.fullName || 'Recruiter'},</p>
        <p>This is a system-generated confirmation so you have a record of who is being interviewed, for which role, and when.</p>
        <table style="border-collapse: collapse; margin: 16px 0;">
          <tr><td style="padding:4px 12px 4px 0; color:#6b7280;">Candidate</td><td style="padding:4px 0;"><strong>${scheduledTest.candidateName}</strong> (${scheduledTest.candidateEmail})</td></tr>
          <tr><td style="padding:4px 12px 4px 0; color:#6b7280;">Role</td><td style="padding:4px 0;"><strong>${jobTitle}</strong></td></tr>
          <tr><td style="padding:4px 12px 4px 0; color:#6b7280;">Scheduled for</td><td style="padding:4px 0;">${new Date(scheduledTest.scheduledDateTime).toLocaleString()}</td></tr>
          <tr><td style="padding:4px 12px 4px 0; color:#6b7280;">Link expires</td><td style="padding:4px 0;">${new Date(scheduledTest.expiresAt).toLocaleString()}</td></tr>
        </table>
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

// ---------------------------------------------------------------------------
// GET /api/scheduled-tests/:id/preview-mcq
// Returns the stored MCQ questions for a scheduled test so the HR user can
// preview them before the candidate takes the assessment.
// ---------------------------------------------------------------------------
exports.previewMCQ = async (req, res, next) => {
  try {
    const test = await ScheduledTest.findOne({ where: { id: req.params.id, userId: req.user.id } });
    if (!test) return res.status(404).json({ success: false, error: 'Scheduled test not found' });

    if (!test.assessmentSessionId) {
      return res.status(404).json({ success: false, error: 'Questions not generated yet for this test' });
    }

    const session = await AssessmentSession.findByPk(test.assessmentSessionId);
    if (!session) return res.status(404).json({ success: false, error: 'Assessment session not found' });

    const questions = session.questions || [];
    if (!questions.length) {
      return res.status(404).json({ success: false, error: 'No MCQ questions found. They may still be generating.' });
    }

    res.json({ success: true, data: { questions, totalCount: questions.length, candidateName: test.candidateName } });
  } catch (error) {
    console.error('previewMCQ error:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch MCQ preview' });
  }
};

// ---------------------------------------------------------------------------
// POST /api/scheduled-tests/:id/regenerate-mcq
// Re-generates MCQ questions (e.g. if the user changes the count).
// Accepts { mcqCount } in JSON body.
// ---------------------------------------------------------------------------
exports.regenerateMCQ = async (req, res, next) => {
  try {
    const test = await ScheduledTest.findOne({ where: { id: req.params.id, userId: req.user.id } });
    if (!test) return res.status(404).json({ success: false, error: 'Scheduled test not found' });

    let mcqCount = 10;
    if (req.body.mcqCount) {
      const parsed = parseInt(req.body.mcqCount, 10);
      if (!isNaN(parsed) && parsed >= 1) mcqCount = parsed;
    }
    const mcqDifficulty = normalizeMcqDifficulty(req.body.difficulty);

    const interviewMode = test.interviewMode || { mcq: true, aiBot: false };
    interviewMode.mcq = true;

    await generateQuestionsForScheduledTest(test.id, interviewMode, mcqCount, mcqDifficulty);

    // Return the freshly stored questions
    const session = test.assessmentSessionId
      ? await AssessmentSession.findByPk(test.assessmentSessionId)
      : null;

    const questions = session?.questions || [];
    res.json({ success: true, data: { questions, totalCount: questions.length } });
  } catch (error) {
    console.error('regenerateMCQ error:', error);
    res.status(500).json({ success: false, error: 'Failed to regenerate MCQs' });
  }
};

// ---------------------------------------------------------------------------
// PUT /api/scheduled-tests/:id/questions
// Overwrites the stored MCQ set with a manually-edited version from the
// preview modal (question text / options / correct answer / explanation).
// Accepts { questions: [...] } — the full, edited question array.
// ---------------------------------------------------------------------------
exports.updateMCQQuestions = async (req, res, next) => {
  try {
    const test = await ScheduledTest.findOne({ where: { id: req.params.id, userId: req.user.id } });
    if (!test) return res.status(404).json({ success: false, error: 'Scheduled test not found' });

    const questions = req.body.questions;
    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ success: false, error: 'questions must be a non-empty array' });
    }
    for (const q of questions) {
      if (!q || typeof q.question !== 'string' || !q.question.trim()
        || !Array.isArray(q.options) || q.options.length !== 4
        || q.options.some((o) => typeof o !== 'string' || !o.trim())
        || typeof (q.correctAnswer ?? q.answer) !== 'string'
        || !q.options.includes(q.correctAnswer ?? q.answer)) {
        return res.status(400).json({ success: false, error: 'Each question needs text, exactly 4 non-empty options, and a correctAnswer matching one of the options' });
      }
    }

    if (!test.assessmentSessionId) {
      return res.status(404).json({ success: false, error: 'Questions not generated yet for this test' });
    }
    const session = await AssessmentSession.findByPk(test.assessmentSessionId);
    if (!session) return res.status(404).json({ success: false, error: 'Assessment session not found' });

    session.questions = questions;
    await session.save();

    res.json({ success: true, data: { questions, totalCount: questions.length } });
  } catch (error) {
    console.error('updateMCQQuestions error:', error);
    res.status(500).json({ success: false, error: 'Failed to update MCQ questions' });
  }
};

// ---------------------------------------------------------------------------
// POST /api/generate-mcq-preview
// Generates MCQ questions from resume + JD on the fly (no scheduling).
// Accepts multipart: resume file OR resumeId, job_description file OR jobDescriptionId, count.
// Returns questions array immediately for preview.
// ---------------------------------------------------------------------------
exports.generateMCQPreview = async (req, res, next) => {
  try {
    const axios = require('axios');
    const FormData = require('form-data');
    const { storageService } = require('../utils/storage');
    const { files } = req;

    let mcqCount = 10;
    if (req.body.mcqCount) {
      const parsed = parseInt(req.body.mcqCount, 10);
      if (!isNaN(parsed) && parsed >= 1) mcqCount = parsed;
    }
    const mcqDifficulty = normalizeMcqDifficulty(req.body.difficulty);

    let resumeBuffer, jdBuffer, resumeFilename, jdFilename;

    // --- Resume source ---
    if (req.body.resumeId) {
      const resumeDoc = await Resume.findByPk(req.body.resumeId);
      if (!resumeDoc) return res.status(404).json({ success: false, error: 'Resume not found' });
      const url = await storageService.getSignedViewUrl(resumeDoc.s3Key);
      try {
        const resp = await axios.get(url, { responseType: 'arraybuffer' });
        resumeBuffer = Buffer.from(resp.data);
      } catch (dlErr) {
        if (dlErr.response?.status === 404) {
          return res.status(404).json({ success: false, error: `Resume file "${resumeDoc.filename}" is missing from storage — please re-upload it for this candidate.` });
        }
        throw dlErr;
      }
      resumeFilename = resumeDoc.filename;
    } else if (files?.resume?.[0]) {
      resumeBuffer = files.resume[0].buffer;
      resumeFilename = files.resume[0].originalname;
    } else {
      return res.status(400).json({ success: false, error: 'Provide resume file or resumeId' });
    }

    // --- JD source ---
    if (req.body.jobDescriptionId) {
      const jdDoc = await JobDescription.findByPk(req.body.jobDescriptionId);
      if (!jdDoc) return res.status(404).json({ success: false, error: 'Job description not found' });
      const url = await storageService.getSignedViewUrl(jdDoc.s3Key);
      try {
        const resp = await axios.get(url, { responseType: 'arraybuffer' });
        jdBuffer = Buffer.from(resp.data);
      } catch (dlErr) {
        if (dlErr.response?.status === 404) {
          return res.status(404).json({ success: false, error: `Job description file "${jdDoc.filename}" is missing from storage — please re-upload it for this candidate.` });
        }
        throw dlErr;
      }
      jdFilename = jdDoc.filename;
    } else if (files?.job_description?.[0]) {
      jdBuffer = files.job_description[0].buffer;
      jdFilename = files.job_description[0].originalname;
    } else {
      return res.status(400).json({ success: false, error: 'Provide job_description file or jobDescriptionId' });
    }

    // --- Call AI service ---
    const formData = new FormData();
    formData.append('resume', resumeBuffer, resumeFilename);
    formData.append('job_description', jdBuffer, jdFilename);
    formData.append('count', String(mcqCount));
    formData.append('difficulty', mcqDifficulty);

    console.log(`[MCQPreview] Calling MCQ API with count=${mcqCount}, difficulty=${mcqDifficulty}`);
    const mcqResp = await axios.post(
      process.env.MCQ_GENERATION_API,
      formData,
      { headers: formData.getHeaders(), timeout: 120000 }
    );

    const d = mcqResp.data;
    const questions = d?.['POST Response']?.[0]?.['MCQ with answers']?.questions
                   || d?.questions
                   || [];

    console.log(`[MCQPreview] Generated ${questions.length} questions`);
    res.json({ success: true, data: { questions, totalCount: questions.length } });
  } catch (error) {
    console.error('[MCQPreview] Error:', error.message);
    res.status(500).json({ success: false, error: 'Failed to generate MCQ preview', details: error.message });
  }
};

// ---------------------------------------------------------------------------
// POST /api/extract-resume-info
// Proxies an uploaded resume to the AI service's /extract-resume and returns
// just the candidate identity fields, so the schedule form can auto-fill
// name & email on manual upload.
// ---------------------------------------------------------------------------
exports.extractResumeInfo = async (req, res, next) => {
  try {
    const axios = require('axios');
    const FormData = require('form-data');
    const file = req.files?.resume?.[0];
    if (!file) return res.status(400).json({ success: false, error: 'Resume file is required' });

    const base = process.env.RESUME_JD_MATCHING
      ? new URL(process.env.RESUME_JD_MATCHING).origin
      : 'http://localhost:3001';

    const form = new FormData();
    form.append('resume', file.buffer, file.originalname);

    const resp = await axios.post(`${base}/extract-resume`, form, {
      headers: form.getHeaders(),
      timeout: 60000,
    });

    const d = resp.data?.data || resp.data || {};
    res.json({ success: true, data: { name: d.name || '', email: d.email || '', phone: d.phone || '' } });
  } catch (error) {
    console.error('[ExtractResumeInfo] Error:', error.message);
    res.status(500).json({ success: false, error: 'Failed to extract resume info', details: error.message });
  }
};
