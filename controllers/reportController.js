const PDFDocument = require('pdfkit');
const path = require('path');
const fs = require('fs');
const { Report, AssessmentSession, TestResult, VoiceAnswer, Recording, User } = require('../models/sequelize');
const { uploadToS3, storageService, getS3ReadStream, streamToBuffer } = require('../utils/storage');
const { transporter } = require('../utils/email');

exports.listReports = async (req, res, next) => {
  try {
    const reports = await Report.findAll({
      where: { userId: req.user.id },
      order: [['generatedAt', 'DESC']]
    });

    const sessionIds = reports.map(r => r.assessmentSessionId).filter(Boolean);
    const sessions = sessionIds.length
      ? await AssessmentSession.findAll({ where: { id: sessionIds } })
      : [];
    const sessionMap = Object.fromEntries(
      sessions.map(s => [s.id, s.get({ plain: true })])
    );

    const data = reports.map(r => {
      const plain = r.get({ plain: true });
      const s = plain.assessmentSessionId ? sessionMap[plain.assessmentSessionId] : null;
      plain.assessmentSession = s
        ? { candidateEmail: s.candidateEmail, jobTitle: s.jobTitle }
        : null;
      return plain;
    });

    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching reports:', error);
    res.status(500).json({ error: 'Failed to fetch reports' });
  }
};

exports.getReport = async (req, res, next) => {
  try {
    const { assessmentSessionId } = req.params;
    const report = await Report.findOne({ where: { assessmentSessionId } });
    if (!report) return res.status(404).json({ error: 'Report not found' });

    const url = await storageService.getSignedViewUrl(report.s3Key, report.filename);
    res.json({ success: true, url, filename: report.filename });
  } catch (error) {
    console.error('Error fetching report:', error);
    res.status(500).json({ error: 'Failed to fetch report' });
  }
};

let createCanvas;
try {
  ({ createCanvas } = require('canvas'));
} catch (error) {
  createCanvas = null;
}

async function createScoreChart(scores) {
  if (!createCanvas) return null;
  const canvas = createCanvas(700, 400);
  const ctx = canvas.getContext('2d');
  const keys = Object.keys(scores);
  const values = Object.values(scores).map(v => Number(v.toFixed(2)));

  const barWidth = 60, gap = 30, startX = 50, baseY = 350;

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = 'bold 13px "DejaVu Sans"';

  keys.forEach((key, i) => {
    const x = startX + i * (barWidth + gap);
    const height = (values[i] / 100) * 250;
    ctx.fillStyle = '#3b82f6';
    ctx.fillRect(x, baseY - height, barWidth, height);
    ctx.fillStyle = '#1e293b';
    ctx.fillText(`${values[i]}`, x + 5, baseY - height - 10);
    ctx.fillText(key, x + 5, baseY + 20);
  });

  return canvas.toBuffer();
}

async function waitForScores(sessionId) {
  const maxAttempts = 10, intervalMs = 3000;
  const TERMINAL = ['completed', 'failed', 'skipped'];
  let attempts = 0;

  while (attempts < maxAttempts) {
    const [testResult, recording, voiceAnswers] = await Promise.all([
      TestResult.findOne({ where: { assessmentSessionId: sessionId } }),
      Recording.findOne({ where: { assessmentSessionId: sessionId } }),
      VoiceAnswer.findAll({ where: { assessmentSessionId: sessionId } })
    ]);

    const scoresReady = testResult && testResult.combinedScore !== undefined && testResult.combinedScore !== null;
    const processingComplete = (!recording || TERMINAL.includes(recording.videoAnalysis?.status)) &&
      voiceAnswers.every(a => TERMINAL.includes(a.processingStatus));

    if (scoresReady && processingComplete) return;
    attempts++;
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
}

const logoPath = path.join(__dirname, '..', 'assets', 'SMlogo.png');

async function generateAssessmentReport(sessionId, userId) {
  await waitForScores(sessionId);

  const [session, testResult, voiceAnswers] = await Promise.all([
    AssessmentSession.findByPk(sessionId),
    TestResult.findOne({ where: { assessmentSessionId: sessionId } }),
    VoiceAnswer.findAll({ where: { assessmentSessionId: sessionId } })
  ]);

  if (!session || !testResult) throw new Error('Assessment data not found');

  const user = session.userId ? await User.findByPk(session.userId) : null;

  const doc = new PDFDocument({ size: 'A4', margin: 0 });
  const buffers = [];
  doc.on('data', buffers.push.bind(buffers));

  const drawPageBackground = () => {
    const width = doc.page.width, height = doc.page.height;
    const gradient = doc.linearGradient(0, 0, width, 0);
    gradient.stop(0, '#10b981').stop(1, '#3b82f6');
    doc.rect(0, 0, width, height).fill(gradient);
    doc.fillColor('white').roundedRect(40, 40, width - 80, height - 80, 10).fill();
    if (fs.existsSync(logoPath)) doc.image(logoPath, width - 90, 50, { width: 40 });
  };

  drawPageBackground();
  doc.on('pageAdded', drawPageBackground);

  doc.fontSize(24).fillColor('#0f172a').font('Helvetica-Bold')
    .text('SkillMatrix AI Assessment Report', 0, 100, { align: 'center' });

  doc.moveDown(2);
  doc.fillColor('#1e293b').fontSize(14).text('Candidate Information', 60, doc.y, { underline: true });
  doc.moveDown(0.5);
  doc.font('Helvetica').fontSize(12).fillColor('#334155')
    .text(`Email: ${session.candidateEmail}`, 60)
    .text(`Position: ${session.jobTitle}`, 60)
    .text(`Assessment Date: ${session.completedAt ? session.completedAt.toLocaleDateString() : 'N/A'}`, 60);

  doc.addPage();
  const scoreSummary = {
    mcq: testResult.score || 0, audio: testResult.audioScore || 0,
    text: testResult.textScore || 0, video: testResult.videoScore || 0,
    combined: testResult.combinedScore || 0,
  };
  const chartBuffer = await createScoreChart(scoreSummary);
  if (chartBuffer) {
    doc.image(chartBuffer, 110, 120, { fit: [400, 250] });
  }
  doc.fontSize(12).fillColor('#475569')
    .text(`MCQ Score: ${testResult.score.toFixed(2)}/100`, 60, 380)
    .text(`Audio Score (simulated): ${(testResult.audioScore || 0).toFixed(2)}/100`, 60)
    .text(`Text Score: ${(testResult.textScore || 0).toFixed(2)}/100`, 60)
    .text(`Video Score: ${(testResult.videoScore || 0).toFixed(2)}/100`, 60)
    .text(`Combined Score: ${(testResult.combinedScore || 0).toFixed(2)}/100`, 60);

  // Hygiene questions (notice period, CTC, reporting structure, etc.) have no
  // "correct" answer — they're screening facts, not knowledge questions — so
  // they get their own section instead of being graded like the rest.
  const scoredQuestions = session.questions.filter(q => q.category !== 'hygiene');
  const hygieneQuestions = session.questions.filter(q => q.category === 'hygiene');

  doc.addPage();
  doc.fillColor('#1e293b').fontSize(14).text('MCQ Assessment Details', 70, 70, { underline: true });
  doc.moveDown(1);

  scoredQuestions.forEach((q, i) => {
    if (doc.y > 680) doc.addPage();
    doc.fontSize(12).fillColor('#334155').font('Helvetica-Bold')
      .text(`Q${i + 1}: ${q.question}`, 80, doc.y + 10);
    doc.font('Helvetica').fontSize(10).fillColor('#64748b')
      .text(`Your Answer: ${q.userAnswer || 'Not answered'}`, 100)
      .text(`Correct Answer: ${q.correctAnswer}`, 100);
    doc.moveDown(2);
  });

  if (hygieneQuestions.length) {
    if (doc.y > 620) doc.addPage();
    doc.moveDown(1);
    doc.fillColor('#1e293b').fontSize(14).text('Candidate Screening Information', 70, doc.y, { underline: true });
    doc.moveDown(1);

    hygieneQuestions.forEach((q, i) => {
      if (doc.y > 680) doc.addPage();
      doc.fontSize(12).fillColor('#334155').font('Helvetica-Bold')
        .text(`${i + 1}. ${q.question}`, 80, doc.y + 10);
      doc.font('Helvetica').fontSize(10).fillColor('#64748b')
        .text(`Response: ${q.userAnswer || 'Not answered'}`, 100);
      doc.moveDown(2);
    });
  }

  doc.addPage();
  doc.fillColor('#1e293b').fontSize(14).text('Voice Assessment', 70, 70, { underline: true });
  doc.moveDown(1);

  voiceAnswers.forEach((answer, i) => {
    if (doc.y > 600) doc.addPage();
    const audioScore = answer.audioAnalysis?.grading?.['Total Score'] || 0;
    const textScore = answer.textEvaluation?.metrics?.total_average || 0;

    doc.fontSize(12).fillColor('#334155').font('Helvetica-Bold')
      .text(`Q${i + 1}: ${answer.question}`, 80, doc.y + 10, { width: doc.page.width - 160 });
    doc.fontSize(10).font('Helvetica').fillColor('#64748b')
      .text(`Answer: ${answer.answer || 'No answer provided'}`, 100, doc.y, { width: doc.page.width - 160 })
      .text(`Audio Score (simulated): ${Number(audioScore).toFixed(2)}/100`, 100)
      .text(`Text Score: ${Number(textScore).toFixed(2)}/100`, 100);
    doc.moveDown(2);
  });

  const pdfBuffer = await new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(buffers)));
    doc.on('error', reject);
    doc.end();
  });

  const filename = `report_${sessionId}_${Date.now()}.pdf`;
  const s3Key = `reports/${filename}`;
  await uploadToS3(pdfBuffer, s3Key, 'application/pdf');

  const report = await Report.create({ assessmentSessionId: sessionId, s3Key, filename, userId });

  await sendReportEmail(user?.email || userId, s3Key, session.candidateEmail, session.jobTitle);
  return { s3Key, filename, reportId: report.id };
}

async function sendReportEmail(userEmail, reportUrl, candidateEmail, jobTitle) {
  try {
    const signedUrl = await storageService.getSignedViewUrl(reportUrl);
    const mailOptions = {
      from: `"SkillMatrix Reports" <${process.env.EMAIL_USER}>`,
      to: userEmail,
      subject: `Assessment Report for ${candidateEmail} - ${jobTitle}`,
      html: `<div><h2 style="color:#2563eb;">Assessment Report Ready</h2>
        <p>Report for <strong>${candidateEmail}</strong> for <strong>${jobTitle}</strong> is ready.</p>
        <a href="${signedUrl}" style="background:#2563eb;color:white;padding:10px 20px;text-decoration:none;border-radius:5px;">Download Report</a></div>`
    };
    await transporter.sendMail(mailOptions);
  } catch (err) {
    console.error('Failed to send report email:', err.message);
  }
}

exports.generateReport = async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    const result = await generateAssessmentReport(sessionId, req.user.id);
    res.json({ success: true, message: 'Report generated', data: result });
  } catch (error) {
    console.error('Report generation failed:', error);
    res.status(500).json({ error: 'Failed to generate report' });
  }
};

exports.reprocessAssessment = async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    const result = await generateAssessmentReport(sessionId, req.user.id);
    res.json({ success: true, message: 'Assessment reprocessed', data: result });
  } catch (error) {
    console.error('Reprocess failed:', error);
    res.status(500).json({ error: 'Failed to reprocess' });
  }
};

exports.debugCompleteSession = async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    const session = await AssessmentSession.findByPk(sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found' });

    await AssessmentSession.update(
      { status: 'completed', completedAt: new Date() },
      { where: { id: sessionId } }
    );

    res.json({ success: true, message: 'Session force-completed' });
  } catch (error) {
    console.error('Debug complete error:', error);
    res.status(500).json({ error: 'Failed' });
  }
};
