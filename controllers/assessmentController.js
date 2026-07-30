const axios = require('axios');
const FormData = require('form-data');
const { v4: uuidv4 } = require('uuid');
const { Readable } = require('stream');
const { Op } = require('sequelize');
const { AssessmentSession, TestResult, VoiceAnswer, Recording, Resume, JobDescription, User, ScheduledTest, Interview } = require('../models/sequelize');
const { buildValidationData } = require('./assessmentValidationPayload');
const { storageService, getS3ReadStream, streamToBuffer, uploadToS3 } = require('../utils/storage');
const { transporter } = require('../utils/email');
const { generateOtp, hashOtp, otpExpiryFrom, verifyOtp: checkOtp } = require('../utils/otp');

exports.generateQuestions = async (req, res, next) => {
  try {
    const { resumeId, jobDescriptionId } = req.body;
    if (!resumeId || !jobDescriptionId) {
      return res.status(400).json({ success: false, error: 'Both resumeId and jobDescriptionId are required' });
    }

    const [resume, jd] = await Promise.all([
      Resume.findByPk(resumeId),
      JobDescription.findByPk(jobDescriptionId)
    ]);

    if (!resume || !jd) {
      return res.status(404).json({ success: false, error: 'Resume or Job Description not found' });
    }

    const resumeUrl = await storageService.getSignedViewUrl(resume.s3Key, resume.filename);
    const jdUrl = await storageService.getSignedViewUrl(jd.s3Key, jd.filename);

    const [resumeResp, jdResp] = await Promise.all([
      axios.get(resumeUrl, { responseType: 'arraybuffer' }),
      axios.get(jdUrl, { responseType: 'arraybuffer' })
    ]);

    const formData = new FormData();
    const resumeBuffer = Buffer.from(resumeResp.data);
    const jdBuffer = Buffer.from(jdResp.data);
    formData.append('resume', resumeBuffer, resume.filename);
    formData.append('job_description', jdBuffer, jd.filename);

    const response = await axios.post(process.env.MCQ_GENERATION_API, formData, {
      headers: { ...formData.getHeaders(), 'Content-Type': 'multipart/form-data' },
      timeout: 120000
    });

    res.json({ success: true, questions: response.data });
  } catch (error) {
    console.error('Error generating questions:', error);
    res.status(500).json({ success: false, error: 'Failed to generate questions' });
  }
};

exports.generateVoiceQuestions = async (req, res, next) => {
  try {
    const { jobDescriptionId } = req.body;
    if (!jobDescriptionId) {
      return res.status(400).json({ success: false, error: 'jobDescriptionId is required' });
    }

    const jd = await JobDescription.findByPk(jobDescriptionId);
    if (!jd) return res.status(404).json({ success: false, error: 'Job Description not found' });

    const jdUrl = await storageService.getSignedViewUrl(jd.s3Key, jd.filename);
    const jdResp = await axios.get(jdUrl, { responseType: 'arraybuffer' });
    const jdBuffer = Buffer.from(jdResp.data);

    const formData = new FormData();
    formData.append('job_description', jdBuffer, jd.filename);

    const response = await axios.post(process.env.VOICE_GENERATION_API, formData, {
      headers: formData.getHeaders(), timeout: 120000
    });

    res.json({ success: true, voiceQuestions: response.data });
  } catch (error) {
    console.error('Error generating voice questions:', error);
    res.status(500).json({ success: false, error: 'Failed to generate voice questions' });
  }
};

exports.createCustomAssessment = async (req, res, next) => {
  try {
    const { candidateEmail, jobTitle, questions, voiceQuestions, resumeId, jobDescriptionId } = req.body;
    if (!candidateEmail || !jobTitle) {
      return res.status(400).json({ success: false, error: 'candidateEmail and jobTitle are required' });
    }

    const token = uuidv4();
    const testLink = `${process.env.FRONTEND_URL}/assessment/${token}`;

    const session = await AssessmentSession.create({
      candidateEmail, jobTitle, testLink, token,
      questions: questions || [], voiceQuestions: voiceQuestions || [],
      resumeId: resumeId || null, jobDescriptionId: jobDescriptionId || null,
      userId: req.user.id, status: 'pending'
    });

    res.status(201).json({ success: true, session, testLink });
  } catch (error) {
    console.error('Error creating assessment:', error);
    res.status(500).json({ success: false, error: 'Failed to create assessment' });
  }
};

exports.sendTestLink = async (req, res, next) => {
  try {
    const { sessionId } = req.body;
    const session = await AssessmentSession.findByPk(sessionId);
    if (!session) return res.status(404).json({ success: false, error: 'Assessment session not found' });

    const mailOptions = {
      from: `"SkillMatrix AI" <${process.env.EMAIL_USER}>`,
      to: session.candidateEmail,
      subject: `Assessment Invitation - ${session.jobTitle}`,
      html: `
        <h2>Assessment Invitation</h2>
        <p>You have been invited to complete an assessment for <strong>${session.jobTitle}</strong>.</p>
        <p>Click the link below to start:</p>
        <a href="${session.testLink}" style="padding:10px 20px;background:#2563eb;color:#fff;text-decoration:none;border-radius:5px;">Start Assessment</a>
      `
    };

    await transporter.sendMail(mailOptions);
    res.json({ success: true, message: 'Test link sent successfully' });
  } catch (error) {
    console.error('Error sending test link:', error);
    res.status(500).json({ success: false, error: 'Failed to send test link' });
  }
};

exports.startAssessmentRecording = async (req, res, next) => {
  try {
    const { sessionId } = req.body;
    const session = await AssessmentSession.findByPk(sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found' });

    const recording = await Recording.create({ assessmentSessionId: sessionId });
    session.recordingId = recording.id;
    session.status = 'in-progress';
    await session.save();

    res.json({ success: true, recordingId: recording.id, session });
  } catch (error) {
    console.error('Error starting recording:', error);
    res.status(500).json({ error: 'Failed to start recording' });
  }
};

exports.completeAssessment = async (req, res, next) => {
  try {
    const { sessionId, answers, candidateEmail, jobTitle } = req.body;

    const session = await AssessmentSession.findByPk(sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found' });

    if (answers) {
      session.questions = session.questions.map(q => {
        const userAnswer = answers[q.id];
        return { ...q, userAnswer: userAnswer || q.userAnswer };
      });
      await session.save();
    }

    // Hygiene questions (notice period, CTC, reporting structure, etc. —
    // client item 7) are screening facts, not knowledge questions: there is
    // no "correct" notice period, so they're captured in the report but left
    // out of the score entirely rather than silently marked wrong.
    const scorableQuestions = session.questions.filter(q => q.category !== 'hygiene');
    const mcqScore = scorableQuestions.reduce((correct, q) =>
      q.userAnswer === q.correctAnswer ? correct + 1 : correct, 0
    );
    const totalQuestions = scorableQuestions.length;
    const score = totalQuestions > 0 ? (mcqScore / totalQuestions) * 100 : 0;

    let testResult = await TestResult.findOne({ where: { assessmentSessionId: sessionId } });
    if (!testResult) {
      testResult = await TestResult.create({
        candidateEmail: candidateEmail || session.candidateEmail,
        jobTitle: jobTitle || session.jobTitle,
        score, assessmentSessionId: sessionId, userId: req.user?.id || session.userId,
        status: 'completed'
      });
    } else {
      testResult.score = score;
      testResult.status = 'completed';
      await testResult.save();
    }

    session.testResultId = testResult.id;
    await session.save();

    res.json({ success: true, score, totalQuestions, mcqScore, testResultId: testResult.id });
  } catch (error) {
    console.error('Error completing assessment:', error);
    res.status(500).json({ error: 'Failed to complete assessment' });
  }
};

exports.updateAnswer = async (req, res, next) => {
  try {
    const { token } = req.params;
    const { questionId, answer } = req.body;

    const session = await AssessmentSession.findOne({ where: { testLink: { [Op.like]: `%${token}%` } } });
    if (!session) return res.status(404).json({ error: 'Session not found' });

    const question = session.questions.find(q => q.id === questionId);
    if (!question) return res.status(404).json({ error: 'Question not found' });

    question.userAnswer = answer;
    await session.save();

    res.json({ success: true, message: 'Answer updated' });
  } catch (error) {
    console.error('Error updating answer:', error);
    res.status(500).json({ error: 'Failed to update answer' });
  }
};

exports.validateAssessment = async (req, res, next) => {
  try {
    const { token } = req.params;
    const session = await AssessmentSession.findOne({ where: { testLink: { [Op.like]: `%${token}%` } } });

    if (!session) return res.status(404).json({ valid: false, error: 'Invalid assessment link' });

    if (session.status === 'completed') {
      return res.status(410).json({ valid: false, error: 'Assessment already completed', code: 'ALREADY_COMPLETED' });
    }

    const scheduledTest = await ScheduledTest.findOne({ where: { assessmentSessionId: session.id } });
    const interview = scheduledTest
      ? await Interview.findOne({ where: { scheduledTestId: scheduledTest.id } })
      : null;

    res.json({ valid: true, data: buildValidationData(session, scheduledTest, interview, !!session.otpVerifiedAt) });
  } catch (error) {
    console.error('Error validating assessment:', error);
    res.status(500).json({ valid: false, error: 'Server error' });
  }
};

// Emails a fresh 6-digit code to the candidate's registered address. Safe to
// call repeatedly (resend) — each call simply overwrites the previous code.
exports.requestOtp = async (req, res, next) => {
  try {
    const { token } = req.params;
    const session = await AssessmentSession.findOne({ where: { testLink: { [Op.like]: `%${token}%` } } });
    if (!session) return res.status(404).json({ success: false, error: 'Invalid assessment link' });
    if (session.status === 'completed') {
      return res.status(410).json({ success: false, error: 'Assessment already completed' });
    }

    const code = generateOtp();
    session.otpCode = hashOtp(code);
    session.otpExpiresAt = otpExpiryFrom();
    await session.save();

    await transporter.sendMail({
      from: `"SkillMatrix AI" <${process.env.SMTP_USER || process.env.EMAIL_USER}>`,
      to: session.candidateEmail,
      subject: 'Your verification code — SkillMatrix AI Interview',
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto;">
          <h2 style="color: #2563eb;">Verify it's you</h2>
          <p>Enter this code to start your assessment for <strong>${session.jobTitle}</strong>:</p>
          <p style="font-size: 32px; font-weight: bold; letter-spacing: 6px; text-align: center; margin: 24px 0;">${code}</p>
          <p style="color: #6b7280; font-size: 13px;">This code expires in 10 minutes. If you didn't request this, you can ignore this email.</p>
        </div>
      `,
    });

    res.json({ success: true, message: 'Verification code sent' });
  } catch (error) {
    console.error('Error sending OTP:', error);
    res.status(500).json({ success: false, error: 'Failed to send verification code' });
  }
};

// Single-use: a correct verification clears the code so it can't be replayed,
// and stamps otpVerifiedAt, which is what actually unlocks exam content.
exports.verifyOtp = async (req, res, next) => {
  try {
    const { token } = req.params;
    const { code } = req.body;
    const session = await AssessmentSession.findOne({ where: { testLink: { [Op.like]: `%${token}%` } } });
    if (!session) return res.status(404).json({ success: false, error: 'Invalid assessment link' });

    const result = checkOtp({
      submittedCode: code,
      storedHash: session.otpCode,
      expiresAt: session.otpExpiresAt,
    });
    if (!result.ok) return res.status(400).json({ success: false, error: result.error });

    session.otpVerifiedAt = new Date();
    session.otpCode = null;
    session.otpExpiresAt = null;
    await session.save();

    res.json({ success: true, message: 'Identity verified' });
  } catch (error) {
    console.error('Error verifying OTP:', error);
    res.status(500).json({ success: false, error: 'Failed to verify code' });
  }
};

exports.getAssessmentQuestions = async (req, res, next) => {
  try {
    const { token } = req.params;
    const session = await AssessmentSession.findOne({ where: { testLink: { [Op.like]: `%${token}%` } } });
    if (!session) return res.status(404).json({ error: 'Session not found' });
    if (!session.otpVerifiedAt) {
      return res.status(403).json({ error: 'Identity verification required before starting the assessment' });
    }

    res.json({ success: true, questions: session.questions, voiceQuestions: session.voiceQuestions });
  } catch (error) {
    console.error('Error fetching questions:', error);
    res.status(500).json({ error: 'Failed to fetch questions' });
  }
};

exports.startVoiceAssessment = async (req, res, next) => {
  try {
    const { sessionId } = req.body;
    const session = await AssessmentSession.findByPk(sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found' });

    session.currentPhase = 'voice';
    await session.save();

    res.json({ success: true, message: 'Voice assessment started' });
  } catch (error) {
    console.error('Error starting voice assessment:', error);
    res.status(500).json({ error: 'Failed to start voice assessment' });
  }
};

exports.submitVoiceAnswer = async (req, res, next) => {
  try {
    const { sessionId, questionId, question, audioDuration } = req.body;
    const audioFile = req.file;

    if (!audioFile) return res.status(400).json({ error: 'Audio file required' });
    if (!sessionId || !questionId) return res.status(400).json({ error: 'sessionId and questionId are required' });

    let audioKey = null;
    if (audioFile) {
      audioKey = `voice_answers/${sessionId}/${questionId}_${Date.now()}.wav`;
      await storageService.upload(audioKey, audioFile.buffer, 'audio/wav');
    }

    const answer = await VoiceAnswer.create({
      questionId, question: question || '', audioPath: audioKey,
      durationSec: audioDuration || 0, answered: true, valid: true,
      assessmentSessionId: sessionId, processingStatus: 'pending'
    });

    // NOTE: AssessmentSession has no voiceAnswers array column; VoiceAnswers are stored
    // separately keyed by assessmentSessionId FK, so no session.push is needed.

    res.json({ success: true, answerId: answer.id, message: 'Voice answer submitted for processing' });
  } catch (error) {
    console.error('Error submitting voice answer:', error);
    res.status(500).json({ error: 'Failed to submit voice answer' });
  }
};

exports.completeVoiceAssessment = async (req, res, next) => {
  try {
    const { sessionId } = req.body;
    const session = await AssessmentSession.findByPk(sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found' });

    session.currentPhase = 'completed';
    session.status = 'completed';
    session.completedAt = new Date();
    await session.save();

    res.json({ success: true, message: 'Voice assessment completed' });
  } catch (error) {
    console.error('Error completing voice assessment:', error);
    res.status(500).json({ error: 'Failed to complete voice assessment' });
  }
};

exports.evaluateAnswers = async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    const answers = await VoiceAnswer.findAll({ where: { assessmentSessionId: sessionId, valid: true } });

    const results = [];
    for (const answer of answers) {
      if (answer.answer) {
        try {
          const evalResponse = await axios.post(process.env.TEXT_EVALUATION_API_URL, {
            question: answer.question, answer: answer.answer
          });
          answer.textEvaluation = { metrics: evalResponse.data, status: 'completed', processedAt: new Date() };
          await answer.save();
          results.push({ questionId: answer.questionId, evaluation: evalResponse.data });
        } catch (err) {
          console.error(`Text evaluation failed for answer ${answer.id}:`, err.message);
        }
      }
    }

    res.json({ success: true, results });
  } catch (error) {
    console.error('Error evaluating answers:', error);
    res.status(500).json({ error: 'Failed to evaluate answers' });
  }
};

exports.submitScore = async (req, res, next) => {
  try {
    const { sessionId, score, audioScore, textScore, videoScore, combinedScore } = req.body;

    let testResult = await TestResult.findOne({ where: { assessmentSessionId: sessionId } });
    if (testResult) {
      await testResult.update({ score, audioScore, textScore, videoScore, combinedScore, status: 'completed' });
    } else {
      // upsert not natively supported in Sequelize findOneAndUpdate; emulate it.
      const session = await AssessmentSession.findByPk(sessionId);
      testResult = await TestResult.create({
        assessmentSessionId: sessionId,
        score, audioScore, textScore, videoScore, combinedScore,
        status: 'completed',
        candidateEmail: session ? session.candidateEmail : '',
        jobTitle: session ? session.jobTitle : '',
        userId: session ? session.userId : (req.user && req.user.id)
      });
    }

    res.json({ success: true, testResult });
  } catch (error) {
    console.error('Error submitting score:', error);
    res.status(500).json({ error: 'Failed to submit score' });
  }
};

exports.getSessionVoiceAnswers = async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    const answers = await VoiceAnswer.findAll({ where: { assessmentSessionId: sessionId } });
    res.json({ success: true, data: answers });
  } catch (error) {
    console.error('Error fetching voice answers:', error);
    res.status(500).json({ error: 'Failed to fetch voice answers' });
  }
};

exports.getSession = async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    const session = await AssessmentSession.findByPk(sessionId, {
      include: [
        { model: TestResult, as: 'testResult' },
        { model: Recording, as: 'recording' },
        { model: VoiceAnswer }
      ]
    });
    if (!session) return res.status(404).json({ error: 'Session not found' });
    res.json({ success: true, data: session });
  } catch (error) {
    console.error('Error fetching session:', error);
    res.status(500).json({ error: 'Failed to fetch session' });
  }
};

exports.getFullResults = async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    const [session, testResult, voiceAnswers, recording] = await Promise.all([
      AssessmentSession.findByPk(sessionId),
      TestResult.findOne({ where: { assessmentSessionId: sessionId } }),
      VoiceAnswer.findAll({ where: { assessmentSessionId: sessionId } }),
      Recording.findOne({ where: { assessmentSessionId: sessionId } })
    ]);

    if (!session) return res.status(404).json({ error: 'Session not found' });

    res.json({
      success: true, data: {
        session, testResult: testResult || null, voiceAnswers: voiceAnswers || [],
        recording: recording || null
      }
    });
  } catch (error) {
    console.error('Error fetching full results:', error);
    res.status(500).json({ error: 'Failed to fetch results' });
  }
};
