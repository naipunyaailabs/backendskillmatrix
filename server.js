
const express = require('express');

const multer = require('multer');
const cors = require('cors');
const axios = require('axios');
const FormData = require('form-data');
const bodyParser = require('body-parser');
const crypto = require('crypto'); // For hash calculation
const os = require("os"); // Added for cross-platform temp dir
const http = require('http');
const { v4: uuidv4 } = require('uuid');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const dotenv = require("dotenv");
dotenv.config();

const SqlModels = require('./models/sequelize');
const { Op } = require('sequelize');
const { User: SqlUser, PasswordResetToken: SqlPasswordResetToken } = SqlModels;
const nodemailer = require('nodemailer');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const storageService = require('./services/storageService');
const { GetObjectCommand } = storageService;
const { computeCombinedScore } = require('./utils/scoring');
const { relaxMissingCompanyValidation } = require('./utils/jdValidationRelax');

const { exec } = require("child_process");
const { Readable } = require('stream');
const { Blob } = require('buffer');
const JSZip = require('jszip');

// Add new dependencies at the top
const PDFDocument = require('pdfkit');
let createCanvas;
try {
  ({ createCanvas } = require('canvas'));
} catch (error) {
  console.warn('Canvas module not available, chart generation will be disabled');
  createCanvas = null;
}
const htmlToPdf = require('html-pdf');
const sendConsentEmail = require('./services/sendConsentMail'); // Or wherever you place it
const { handleAutomaticJobPosting, postExternalChannels } = require('./services/externalJobPostingService');
const { MergedDocument, generateMergedPDF, getMergedDocuments } = require('./services/mergedPDFService');
const letterheadService = require('./services/letterheadService');
const industrialOfferLetterService = require('./services/industrialOfferLetterService');


// Initialize Express app
const app = express();
const PORT = Number(process.env.PORT || 5000);

// Create an HTTP server to support WebSockets
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

// Middleware
app.use(
  cors({
    origin: process.env.FRONTEND_URL,
    credentials: true, // needed for cookies, auth headers, etc.
  })
);




app.use(express.json());
app.use(cookieParser());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// In server.js - Replace the rate limiter setu
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));



// MongoDB is being retired in favour of Azure SQL (see config/database.js).
// Mongoose is still imported because not-yet-converted inline handlers reference it.
const { connectDB } = require('./config/database');
connectDB();
// ==============================
// ROUTES — Phase 1: exact extractions only (zero behavior change)
// Phase 2: mount remaining routes after verifying behavioral equivalence
// ==============================
const authRoutes = require('./routes/authRoutes');
const adminRoutes = require('./routes/adminRoutes');
const resumeRoutes = require('./routes/resumeRoutes');
const jdRoutes = require('./routes/jdRoutes');
const assessmentRoutes = require('./routes/assessmentRoutes');
const scheduledTestRoutes = require('./routes/scheduledTestRoutes');
const matchingRoutes = require('./routes/matchingRoutes');
const reportRoutes = require('./routes/reportRoutes');
const interviewRoutes = require('./routes/interviewRoutes');
const decisionRoutes = require('./routes/decisionRoutes');
const analyticsRoutes = require('./routes/analyticsRoutes');

// Mount authRoutes at both / and /api to cover mixed prefixes (login vs /api/forgot-password)
app.use('/', authRoutes);
app.use('/api', authRoutes);

app.use('/admin', adminRoutes);
app.use('/api', resumeRoutes);
app.use('/api', jdRoutes);
app.use('/api', assessmentRoutes);
app.use('/api', scheduledTestRoutes);
app.use('/api', matchingRoutes);
app.use('/api', reportRoutes);
app.use('/api', interviewRoutes);
app.use('/api', decisionRoutes);
app.use('/api', require('./routes/identityRoutes'));
// Public candidate offer response (token-gated, no JWT) — mounted here, ahead of
// the inline /api/offers/* handlers defined later in this file.
app.use('/api', require('./routes/offerResponseRoutes'));
// Hiring/line-manager scorecard (token-gated public pages + recruiter list).
app.use('/api', require('./routes/managerReviewRoutes'));
// Background verification case tracking + completion intimation.
app.use('/api', require('./routes/backgroundCheckRoutes'));
app.use('/api', analyticsRoutes);
app.use('/api/extension', require('./routes/extensionRoutes'));

// Schemas
// SendGrid configuration
// Replace current multer config with memory storage:
const memoryStorage = multer.memoryStorage();

const audioUpload = multer({
  storage: memoryStorage,
  fileFilter: (req, file, cb) => {
    if (
      file.mimetype === 'audio/wav' ||
      file.mimetype === 'audio/x-wav' ||
      file.mimetype === 'audio/wave' ||
      file.originalname.match(/\.wav$/i)
    ) {
      cb(null, true);
    } else {
      cb(new Error('Only WAV audio files are allowed'), false);
    }
  },

}).single('audio');

const upload = multer({ storage: memoryStorage });

// ==============================






// Document Collection Routes

// ==============================


// Add near the top with other helper functions

const outputDir = path.join(os.tmpdir(), `whisper_${Date.now()}`);

// Create NodeMailer transporter using custom SMTP
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: process.env.SMTP_PORT,
  secure: true, // Use STARTTLS instead of direct TLS
  tls: {
    rejectUnauthorized: false // Allow self-signed certificates
  },
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});
// JWT Secret
const JWT_SECRET = process.env.JWT_SECRET;

// Middleware to verify JWT
const authenticateJWT = (req, res, next) => {
  const token = req.cookies.token;
  if (!token) return res.status(401).json({ message: 'Access denied. No token provided.' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ message: 'Invalid token.' });
    req.user = user;
    next();
  });
};

// Middleware to check if user is admin
const isAdmin = (req, res, next) => {
  if (!req.user.isAdmin) return res.status(403).json({ message: 'Admin access required.' });
  next();
};
// Modify authenticateJobPoster middleware in server.js
function authenticateJobPoster(req, res, next) {
  const token = req.cookies?.jobToken || req.headers.authorization?.split(' ')[1];
  const adminToken = req.cookies?.token || req.headers.authorization?.split(' ')[1];

  // First try normal HR auth
  if (token) {
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      req.user = decoded;
      return next();
    } catch (err) {
      // Continue to admin check
    }
  }

  // Then try admin auth
  if (adminToken) {
    try {
      const decoded = jwt.verify(adminToken, JWT_SECRET);
      if (decoded.isAdmin) {
        req.user = { isAdmin: true };
        return next();
      }
    } catch (err) {
      return res.status(403).json({ message: 'Invalid token' });
    }
  }

  return res.status(401).json({ message: 'Login required' });
}



const verifyOwnership = (model) => async (req, res, next) => {
  try {
    const id = req.params.resumeId || req.params.jobDescriptionId || req.params.sessionId || req.params.id;

    const doc = await (model.findByPk ? model.findByPk(id) : model.findById(id));

    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }

    if (req.user.isAdmin) return next();

    const ownerId = doc.userId || (doc.user ? doc.user.toString() : null);
    if (ownerId !== req.user.id) {
      return res.status(403).json({ error: 'Access denied' });
    }

    next();
  } catch (error) {
    console.error('Ownership verification error:', error);
    res.status(500).json({ error: 'Server error' });
  }
};
/* report generation */



const logoPath = path.join(__dirname, 'assets', 'SMlogo.png');

async function generateAssessmentReport(sessionId, userId) {
  try {
    await waitForScores(sessionId);

    const [session, testResult, voiceAnswers] = await Promise.all([
      SqlModels.AssessmentSession.findByPk(sessionId),
      SqlModels.TestResult.findOne({ where: { assessmentSessionId: sessionId } }),
      SqlModels.VoiceAnswer.findAll({ where: { assessmentSessionId: sessionId } }),
    ]);

    if (!session || !testResult) throw new Error('Assessment data not found');

    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    const buffers = [];
    doc.on('data', buffers.push.bind(buffers));

    const drawPageBackground = () => {
      const width = doc.page.width;
      const height = doc.page.height;

      const gradient = doc.linearGradient(0, 0, width, 0);
      gradient.stop(0, '#10b981').stop(1, '#3b82f6');
      doc.rect(0, 0, width, height).fill(gradient);

      doc.fillColor('white').roundedRect(40, 40, width - 80, height - 80, 10).fill();

      if (fs.existsSync(logoPath)) {
        doc.image(logoPath, width - 90, 50, { width: 40 });
      }
    };

    const drawSectionBox = (height = 300) => {
      const width = doc.page.width;
      const y = doc.y + 10;
      doc.fillColor('white').roundedRect(60, y, width - 120, height, 8).fill();
      doc.moveDown(1);
      return y;
    };

    drawPageBackground();
    doc.on('pageAdded', drawPageBackground);

    // Title
    doc.fontSize(24).fillColor('#0f172a').font('Helvetica-Bold')
      .text('SkillMatrix AI Assessment Report', 0, 100, { align: 'center' });

    // Candidate Info
    doc.moveDown(2);
    doc.fillColor('#1e293b').fontSize(14).text('Candidate Information', 60, doc.y, { underline: true });
    doc.moveDown(0.5);
    doc.font('Helvetica').fontSize(12).fillColor('#334155')
      .text(`Email: ${session.candidateEmail}`, 60)
      .text(`Position: ${session.jobTitle}`, 60)
      .text(`Assessment Date: ${session.completedAt.toLocaleDateString()}`, 60);

    // Performance Summary
    doc.addPage();
    const chartY = drawSectionBox(400); // increased height
    doc.fillColor('#1e293b').fontSize(14)
      .text('Performance Summary', 70, chartY + 10, { underline: true });

    const scoreSummary = {
      mcq: testResult.score,
      audio: testResult.audioScore,
      text: testResult.textScore,
      video: testResult.videoScore,
      combined: testResult.combinedScore,
    };
    const chartBuffer = await createScoreChart(scoreSummary);

    if (chartBuffer) {
      doc.image(chartBuffer, 110, chartY + 40, { fit: [400, 250] }); // moved down to avoid overlap
    } else {
      // Canvas unavailable — render scores as a simple text list instead.
      let ty = chartY + 50;
      doc.font('Helvetica').fontSize(12).fillColor('#334155');
      Object.entries(scoreSummary).forEach(([k, v]) => {
        doc.text(`${k.toUpperCase()}: ${Number(v || 0).toFixed(2)} / 100`, 80, ty);
        ty += 22;
      });
    }

    doc.fontSize(12).fillColor('#475569')
      .text(`MCQ Score: ${testResult.score.toFixed(2)}/100`, 60, chartY + 280)
      .text(`Audio Score (simulated): ${testResult.audioScore.toFixed(2)}/100`, 60)
      .text(`Text Score: ${testResult.textScore?.toFixed(2) || 'N/A'}/100`, 60)
      .text(`Video Score: ${testResult.videoScore.toFixed(2)}/100`, 60)
      .text(`Combined Score: ${testResult.combinedScore.toFixed(2)}/100`, 60);

    // MCQ Section
    doc.addPage();
    const headingY = drawSectionBox(60);
    doc.fillColor('#1e293b').fontSize(14)
      .text('MCQ Assessment Details', 70, headingY + 15, { underline: true });
    doc.moveDown(1);


    session.questions.forEach((q, i) => {
      if (doc.y > 680) doc.addPage();
      const y = drawSectionBox(100);
      doc.fontSize(12).fillColor('#334155').font('Helvetica-Bold')
        .text(`Q${i + 1}: ${q.question}`, 80, y + 15);
      doc.font('Helvetica').fontSize(10).fillColor('#64748b')
        .text(`Candidate Answer: ${q.userAnswer || 'Not answered'}`, 100)
        .text(`Correct Answer: ${q.correctAnswer}`, 100);
      doc.moveDown(2);
    });

    // Voice Section
    doc.addPage();
    const voiceY = drawSectionBox(); // Use default height or specify
    doc.fillColor('#1e293b').fontSize(14)
      .text('Voice Assessment', 70, voiceY + 15, { underline: true });
    doc.moveDown(1);



    voiceAnswers.forEach((answer, i) => {
      if (doc.y > 600) doc.addPage();
      const audioScore = answer.audioAnalysis?.grading?.['Total Score'] ?? 0;
      const textScore = answer.textEvaluation?.metrics?.total_average ?? 0;
      const metrics = answer.textEvaluation?.metrics || {};

      const boxHeight = 160 + (Object.keys(metrics).length * 12);
      const y = drawSectionBox(boxHeight);
      const boxStartX = 80;

      doc.fontSize(12).fillColor('#334155').font('Helvetica-Bold')
        .text(`Q${i + 1}: ${answer.question}`, boxStartX, y + 15, {
          width: doc.page.width - 160,
          lineBreak: true,
        });

      doc.fontSize(10).font('Helvetica').fillColor('#64748b')
        .text(`Answer: ${answer.answer || 'No answer provided'}`, boxStartX + 20, doc.y, {
          width: doc.page.width - 160,
          lineBreak: true,
        })
        .text(`Audio Score (simulated): ${Number(audioScore).toFixed(2)}/100`, boxStartX + 20)
        .text(`Text Evaluation Score: ${Number(textScore).toFixed(2)}/100`, boxStartX + 20);

      if (metrics) {
        doc.moveDown(0.2);
        doc.font('Helvetica-Bold').text('Detailed Text Metrics:', boxStartX + 20, doc.y);
        doc.font('Helvetica');
        Object.entries(metrics).forEach(([key, value]) => {
          if (!['total_average', 'total_overall_score'].includes(key)) {
            const val = typeof value === 'number' ? value.toFixed(2) : value;
            doc.text(`• ${key}: ${val}`, boxStartX + 40, doc.y);
          }
        });
      }


      doc.moveDown(2);
    });

    return new Promise((resolve, reject) => {
      doc.on('end', async () => {
        try {
          const pdfBuffer = Buffer.concat(buffers);
          const filename = `report_${sessionId}_${Date.now()}.pdf`;
          const s3Key = `reports/${filename}`;
          await uploadToS3(pdfBuffer, s3Key, 'application/pdf');
          const report = await SqlModels.Report.create({ assessmentSessionId: sessionId, s3Key, filename, userId });
          await sendReportToHR(sessionId, userId, s3Key);
          resolve({ s3Key, filename, reportId: report.id });
        } catch (err) {
          reject(err);
        }
      });
      doc.end();
    });

  } catch (error) {
    console.error('Report generation failed:', error);
    throw error;
  }
}




async function createScoreChart(scores) {
  // Canvas (native module) is optional. If unavailable, skip the chart image —
  // the report still generates with the scores listed as text.
  if (!createCanvas) {
    return null;
  }
  const canvas = createCanvas(700, 400);
  const ctx = canvas.getContext('2d');
  const keys = Object.keys(scores);
  const values = Object.values(scores).map(val => Number(val.toFixed(2)));

  const barWidth = 60;
  const gap = 30;
  const startX = 50;
  const baseY = 350;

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
  // Poll briefly for async evaluations to settle, but never block report
  // generation: audio/text/video evaluation may legitimately fail or be
  // unavailable, in which case scores default to 0 and we proceed.
  const maxAttempts = 10;        // up to ~30s total
  const intervalMs = 3 * 1000;   // 3s between checks
  const TERMINAL = ['completed', 'failed', 'skipped'];
  let attempts = 0;

  while (attempts < maxAttempts) {
    const [testResult, recording, voiceAnswers] = await Promise.all([
      SqlModels.TestResult.findOne({ where: { assessmentSessionId: sessionId } }),
      SqlModels.Recording.findOne({ where: { assessmentSessionId: sessionId } }),
      SqlModels.VoiceAnswer.findAll({ where: { assessmentSessionId: sessionId } })
    ]);

    // Scores are stored by calculateAndStoreScores (which runs before this),
    // so combinedScore being present means we have a result to report on.
    const scoresReady = testResult && testResult.combinedScore !== undefined && testResult.combinedScore !== null;

    // "Complete" = every async job has reached a terminal state. A FAILED
    // video/audio/text evaluation counts as terminal (we don't wait forever).
    const processingComplete =
      (!recording || TERMINAL.includes(recording.videoAnalysis?.status) || !recording.videoAnalysis?.status) &&
      voiceAnswers.every(a =>
        TERMINAL.includes(a.processingStatus) &&
        (TERMINAL.includes(a.textEvaluation?.status) || !a.textEvaluation?.status)
      );

    if (scoresReady && processingComplete) {
      return;
    }

    attempts++;
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }

  // Timed out waiting for async evals — proceed with whatever scores exist
  // rather than failing the whole report (results still update).
  console.warn(`[waitForScores] Proceeding after timeout for session ${sessionId} (some evaluations may be incomplete)`);
}

async function sendReportEmail(userEmail, reportUrl, candidateEmail, jobTitle) {
  const mailOptions = {
    from: `"SkillMatrix Reports" <${process.env.EMAIL_USER}>`,
    to: userEmail,
    subject: `Assessment Report for ${candidateEmail} - ${jobTitle}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #2563eb;">Assessment Report Ready</h2>
        <p>The assessment report for candidate <strong>${candidateEmail}</strong> is now available.</p>
        <p>Position: <strong>${jobTitle}</strong></p>
        
        <div style="text-align: center; margin: 20px 0;">
          <a href="${reportUrl}" 
             style="background-color: #2563eb; color: white; padding: 10px 20px; 
                    text-decoration: none; border-radius: 5px; display: inline-block;">
            Download Full Report
          </a>
        </div>
        
        <p style="color: #6b7280; font-size: 12px;">
          This report contains confidential assessment data. Please handle appropriately.
        </p>
      </div>
    `
  };

  await transporter.sendMail(mailOptions);
}
/*end points */


app.get('/api/resumes/:resumeId', authenticateJWT, verifyOwnership(SqlModels.Resume), async (req, res) => {
  try {
    const { resumeId } = req.params;

    // More thorough validation
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resumeId)) {
      return res.status(400).json({ error: 'Invalid resume ID format' });
    }

    const resume = await SqlModels.Resume.findByPk(resumeId);
    if (!resume) {
      return res.status(404).json({ error: 'Resume not found' });
    }

    if (!resume.s3Key) {
      return res.status(404).json({ error: 'Resume file not found in storage' });
    }

    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: resume.s3Key,
      ResponseContentDisposition: req.query.download
        ? `attachment; filename="${encodeURIComponent(resume.filename)}"`
        : 'inline'
    });

    const url = await presign(command); // 1 hour expiration

    res.json({
      success: true,
      url,
      filename: resume.filename,

    });

  } catch (error) {
    console.error('Error retrieving resume:', error);

    let errorMessage = 'Failed to retrieve resume';
    if (error.name === 'NoSuchKey') {
      errorMessage = 'Resume file not found in storage';
    } else if (error.name === 'AccessDenied') {
      errorMessage = 'Access to resume denied';
    }

    res.status(500).json({
      success: false,
      error: errorMessage,
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// 🔥 NEW: Bulk Resume Download Endpoint
app.post('/api/resumes/bulk-download', authenticateJWT, async (req, res) => {
  try {
    const { resumeIds, candidates } = req.body;

    console.log('🔥 [BULK DOWNLOAD API] Starting bulk resume download:', {
      userId: req.user.id,
      resumeCount: resumeIds?.length || 0,
      candidateCount: candidates?.length || 0,
      timestamp: new Date().toISOString()
    });

    // Validate input
    if (!resumeIds || !Array.isArray(resumeIds) || resumeIds.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Invalid or empty resume IDs provided'
      });
    }

    if (resumeIds.length > 50) {
      return res.status(400).json({
        success: false,
        error: 'Maximum 50 resumes can be downloaded at once'
      });
    }

    // Fetch resumes with ownership verification
    const resumes = await SqlModels.Resume.findAll({
      where: {
        _id: { $in: resumeIds },
        user: req.user.id // Ensure user owns these resumes
      }
    });

    console.log('📊 [BULK DOWNLOAD API] Found resumes:', {
      requested: resumeIds.length,
      found: resumes.length,
      missing: resumeIds.length - resumes.length
    });

    if (resumes.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'No accessible resumes found'
      });
    }

    // Create ZIP file
    const zip = new JSZip();
    let successCount = 0;
    let failureCount = 0;
    const downloadResults = [];

    // Process each resume
    for (let i = 0; i < resumes.length; i++) {
      const resume = resumes[i];
      try {
        console.log(`📄 [BULK DOWNLOAD API] Processing resume ${i + 1}/${resumes.length}:`, {
          resumeId: resume._id,
          filename: resume.filename,
          s3Key: resume.s3Key
        });

        // Get file from Blob storage
        const { stream } = await getS3ReadStream(resume.s3Key);
        const buffer = await streamToBuffer(stream);

        // Find candidate info for better filename
        const candidateInfo = candidates?.find(c =>
          c.resumeId === resume._id.toString() ||
          c.resumeId === resume._id
        );

        // Create safe filename
        const safeName = candidateInfo?.name ?
          candidateInfo.name.replace(/[^a-zA-Z0-9]/g, '_') :
          `Candidate_${i + 1}`;

        const fileExt = resume.filename ?
          resume.filename.split('.').pop() || 'pdf' : 'pdf';

        const zipFilename = candidateInfo?.matchingPercentage ?
          `${safeName}_${candidateInfo.matchingPercentage}%.${fileExt}` :
          `${safeName}.${fileExt}`;

        // Add to ZIP
        zip.file(zipFilename, buffer);

        successCount++;
        downloadResults.push({
          resumeId: resume._id,
          filename: resume.filename,
          zipFilename,
          success: true,
          candidateName: candidateInfo?.name || 'Unknown',
          matchingPercentage: candidateInfo?.matchingPercentage || 0
        });

        console.log(`✅ [BULK DOWNLOAD API] Resume added to ZIP: ${zipFilename}`);

      } catch (error) {
        console.error(`❌ [BULK DOWNLOAD API] Failed to process resume ${resume._id}:`, error);
        failureCount++;
        downloadResults.push({
          resumeId: resume._id,
          filename: resume.filename,
          success: false,
          error: error.message,
          candidateName: candidates?.find(c => c.resumeId === resume._id.toString())?.name || 'Unknown'
        });
      }
    }

    if (successCount === 0) {
      return res.status(500).json({
        success: false,
        error: 'Failed to process any resumes',
        details: downloadResults
      });
    }

    // Generate ZIP buffer
    console.log('📦 [BULK DOWNLOAD API] Generating ZIP file...');
    const zipBuffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 }
    });

    console.log('✅ [BULK DOWNLOAD API] ZIP file generated:', {
      sizeBytes: zipBuffer.length,
      sizeMB: (zipBuffer.length / 1024 / 1024).toFixed(2)
    });

    // Upload ZIP to Blob storage for download
    const zipKey = `bulk-downloads/${req.user.id}/${Date.now()}_resumes.zip`;
    await storageService.upload(zipKey, zipBuffer, 'application/zip');

    // Generate signed download URL
    const downloadCommand = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: zipKey,
      ResponseContentDisposition: `attachment; filename="bulk_resumes_${new Date().toISOString().split('T')[0]}.zip"`
    });

    const downloadUrl = await presign(downloadCommand, { expiresIn: 3600 }); // 1 hour

    console.log('🎉 [BULK DOWNLOAD API] Bulk download completed successfully:', {
      successCount,
      failureCount,
      totalRequested: resumeIds.length,
      zipSizeMB: (zipBuffer.length / 1024 / 1024).toFixed(2),
      downloadUrl: downloadUrl.substring(0, 100) + '...'
    });

    res.json({
      success: true,
      downloadUrl,
      summary: {
        total: resumeIds.length,
        successful: successCount,
        failed: failureCount,
        zipSizeMB: (zipBuffer.length / 1024 / 1024).toFixed(2)
      },
      results: downloadResults
    });

  } catch (error) {
    console.error('❌ [BULK DOWNLOAD API] Bulk download failed:', error);

    let errorMessage = 'Failed to create bulk download';
    if (error.message.includes('timeout')) {
      errorMessage = 'Download timeout - too many files or network issues';
    } else if (error.message.includes('NoSuchKey')) {
      errorMessage = 'Some resume files are missing from storage';
    } else if (error.message.includes('AccessDenied')) {
      errorMessage = 'Access denied to some resume files';
    }

    res.status(500).json({
      success: false,
      error: errorMessage,
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// ===========================
// MERGED PDF ENDPOINTS
// ===========================

// Generate merged PDF (resume + report) for a specific assessment session
app.post('/api/merged-pdf/generate/:sessionId', authenticateJWT, verifyOwnership(SqlModels.AssessmentSession), async (req, res) => {
  try {
    const { sessionId } = req.params;

    console.log(`🔄 [MERGED PDF API] Generating merged PDF for session: ${sessionId}`);

    // Generate merged PDF using the service
    const result = await generateMergedPDF(sessionId, req.user.id);

    if (result.success) {
      // Generate signed URL for download
      const command = new GetObjectCommand({
        Bucket: process.env.MINIO_BUCKET_NAME,
        Key: result.s3Key,
        ResponseContentDisposition: req.query.download ? `attachment; filename="${result.filename}"` : `inline`
      });

      const downloadUrl = await presign(command, { expiresIn: 3600 }); // 1 hour

      console.log(`✅ [MERGED PDF API] Generated merged PDF: ${result.mergedDocumentId}`);

      res.json({
        success: true,
        message: result.existed ? 'Merged PDF already exists' : 'Merged PDF generated successfully',
        data: {
          ...result,
          downloadUrl
        }
      });
    } else {
      throw new Error('Failed to generate merged PDF');
    }

  } catch (error) {
    console.error(`❌ [MERGED PDF API] Error generating merged PDF for session ${req.params.sessionId}:`, error);

    let errorMessage = 'Failed to generate merged PDF';
    if (error.message.includes('Assessment session not found')) {
      errorMessage = 'Assessment session not found';
    } else if (error.message.includes('Resume not found')) {
      errorMessage = 'Resume not available for this session';
    } else if (error.message.includes('Assessment report not found')) {
      errorMessage = 'Assessment report not available for this session';
    }

    res.status(500).json({
      success: false,
      error: errorMessage,
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Get merged documents for a user
app.get('/api/merged-pdf/list', authenticateJWT, async (req, res) => {
  try {
    const { page = 1, limit = 20, status = 'completed' } = req.query;

    console.log(`📋 [MERGED PDF API] Fetching merged documents for user: ${req.user.id}`);

    const result = await getMergedDocuments(req.user.id, {
      page: parseInt(page),
      limit: parseInt(limit),
      status
    });

    res.json({
      success: true,
      data: result.documents,
      pagination: result.pagination
    });

  } catch (error) {
    console.error(`❌ [MERGED PDF API] Error fetching merged documents:`, error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch merged documents',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Download individual merged PDF
app.get('/api/merged-pdf/:mergedDocId', authenticateJWT, async (req, res) => {
  try {
    const { mergedDocId } = req.params;

    console.log(`📥 [MERGED PDF API] Downloading merged PDF: ${mergedDocId}`);

    // Find merged document with ownership verification
    const mergedDoc = await MergedDocument.findOne({
      _id: mergedDocId,
      user: req.user.id
    });

    if (!mergedDoc) {
      return res.status(404).json({
        success: false,
        error: 'Merged document not found or access denied'
      });
    }

    if (mergedDoc.status !== 'completed') {
      return res.status(400).json({
        success: false,
        error: `Merged document is not ready (status: ${mergedDoc.status})`
      });
    }

    // Generate signed URL for download
    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: mergedDoc.s3Key,
      ResponseContentDisposition: req.query.download
        ? `attachment; filename="${encodeURIComponent(mergedDoc.filename)}"`
        : 'inline'
    });

    const url = await presign(command, { expiresIn: 3600 }); // 1 hour

    res.json({
      success: true,
      url,
      filename: mergedDoc.filename,
      candidateEmail: mergedDoc.candidateEmail,
      jobTitle: mergedDoc.jobTitle,
      generatedAt: mergedDoc.generatedAt
    });

  } catch (error) {
    console.error(`❌ [MERGED PDF API] Error downloading merged PDF:`, error);
    res.status(500).json({
      success: false,
      error: 'Failed to download merged PDF',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Bulk download merged PDFs
app.post('/api/merged-pdf/bulk-download', authenticateJWT, async (req, res) => {
  try {
    const { assessmentSessionIds, candidates } = req.body;

    console.log('🔥 [MERGED PDF BULK] Starting bulk merged PDF download:', {
      userId: req.user.id,
      sessionCount: assessmentSessionIds?.length || 0,
      candidateCount: candidates?.length || 0,
      timestamp: new Date().toISOString()
    });

    // Validate input
    if (!assessmentSessionIds || !Array.isArray(assessmentSessionIds) || assessmentSessionIds.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Invalid or empty assessment session IDs provided'
      });
    }

    if (assessmentSessionIds.length > 25) {
      return res.status(400).json({
        success: false,
        error: 'Maximum 25 merged documents can be downloaded at once'
      });
    }

    // Fetch merged documents with ownership verification using assessment session IDs
    const mergedDocs = await MergedDocument.find({
      assessmentSession: { $in: assessmentSessionIds },
      user: req.user.id,
      status: 'completed'
    }).populate('assessmentSession', 'candidateEmail jobTitle completedAt');

    console.log('📊 [MERGED PDF BULK] Found merged documents:', {
      requested: assessmentSessionIds.length,
      found: mergedDocs.length,
      missing: assessmentSessionIds.length - mergedDocs.length
    });

    if (mergedDocs.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'No accessible merged documents found'
      });
    }

    // Create ZIP file
    const zip = new JSZip();
    let successCount = 0;
    let failureCount = 0;
    const downloadResults = [];

    // Process each merged document
    for (let i = 0; i < mergedDocs.length; i++) {
      const mergedDoc = mergedDocs[i];
      try {
        console.log(`📄 [MERGED PDF BULK] Processing document ${i + 1}/${mergedDocs.length}:`, {
          documentId: mergedDoc._id,
          filename: mergedDoc.filename,
          s3Key: mergedDoc.s3Key
        });

        // Get file from Blob storage
        const { stream } = await getS3ReadStream(mergedDoc.s3Key);
        const buffer = await streamToBuffer(stream);

        // Create safe filename for ZIP
        const safeName = mergedDoc.candidateEmail ?
          mergedDoc.candidateEmail.replace(/[^a-zA-Z0-9@.]/g, '_') :
          `Candidate_${i + 1}`;

        const zipFilename = `${safeName}_merged_${mergedDoc.generatedAt.toISOString().split('T')[0]}.pdf`;

        // Add to ZIP
        zip.file(zipFilename, buffer);

        successCount++;
        downloadResults.push({
          documentId: mergedDoc._id,
          filename: mergedDoc.filename,
          zipFilename,
          success: true,
          candidateEmail: mergedDoc.candidateEmail,
          jobTitle: mergedDoc.jobTitle
        });

        console.log(`✅ [MERGED PDF BULK] Document added to ZIP: ${zipFilename}`);

      } catch (error) {
        console.error(`❌ [MERGED PDF BULK] Failed to process document ${mergedDoc._id}:`, error);
        failureCount++;
        downloadResults.push({
          documentId: mergedDoc._id,
          filename: mergedDoc.filename,
          success: false,
          error: error.message,
          candidateEmail: mergedDoc.candidateEmail
        });
      }
    }

    if (successCount === 0) {
      return res.status(500).json({
        success: false,
        error: 'Failed to process any merged documents',
        details: downloadResults
      });
    }

    // Generate ZIP buffer
    console.log('📦 [MERGED PDF BULK] Generating ZIP file...');
    const zipBuffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 }
    });

    console.log('✅ [MERGED PDF BULK] ZIP file generated:', {
      sizeBytes: zipBuffer.length,
      sizeMB: (zipBuffer.length / 1024 / 1024).toFixed(2)
    });

    // Upload ZIP to Blob storage for download
    const zipKey = `bulk-downloads/${req.user.id}/${Date.now()}_merged_pdfs.zip`;
    await storageService.upload(zipKey, zipBuffer, 'application/zip');

    // Generate signed download URL
    const downloadCommand = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: zipKey,
      ResponseContentDisposition: `attachment; filename="bulk_merged_pdfs_${new Date().toISOString().split('T')[0]}.zip"`
    });

    const downloadUrl = await presign(downloadCommand, { expiresIn: 3600 }); // 1 hour

    console.log('🎉 [MERGED PDF BULK] Bulk download completed successfully:', {
      successCount,
      failureCount,
      totalRequested: assessmentSessionIds.length,
      zipSizeMB: (zipBuffer.length / 1024 / 1024).toFixed(2)
    });

    res.json({
      success: true,
      downloadUrl,
      summary: {
        total: assessmentSessionIds.length,
        successful: successCount,
        failed: failureCount,
        zipSizeMB: (zipBuffer.length / 1024 / 1024).toFixed(2)
      },
      results: downloadResults
    });

  } catch (error) {
    console.error('❌ [MERGED PDF BULK] Bulk download failed:', error);

    let errorMessage = 'Failed to create bulk merged PDF download';
    if (error.message.includes('timeout')) {
      errorMessage = 'Download timeout - too many files or network issues';
    } else if (error.message.includes('NoSuchKey')) {
      errorMessage = 'Some merged PDF files are missing from storage';
    } else if (error.message.includes('AccessDenied')) {
      errorMessage = 'Access denied to some merged PDF files';
    }

    res.status(500).json({
      success: false,
      error: errorMessage,
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Add this endpoint right after your JobDescription endpoint
app.get('/api/job-descriptions/:jobDescriptionId', authenticateJWT, verifyOwnership(SqlModels.JobDescription), async (req, res) => {

  try {
    const { jobDescriptionId } = req.params;
    const jobDescription = await SqlModels.JobDescription.findByPk(jobDescriptionId);

    if (!jobDescription) {
      return res.status(404).json({ error: 'Job description not found.' });
    }
    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: jobDescription.s3Key,
      ResponseContentDisposition: req.query.download
        ? `attachment; filename="${jobDescription.filename}"`
        : undefined
    });

    const url = await presign(command); // 5 minutes
    res.status(200).json({ url });
  } catch (error) {
    console.error('Error retrieving job description:', error.message);
    res.status(500).json({ error: 'Failed to retrieve job description.' });
  }
});

// Add these endpoints after your existing JD routes

// Get all JDs for current user
app.get('/api/job-descriptions', authenticateJWT, async (req, res) => {
  try {
    const jds = await SqlModels.JobDescription.findAll({
      where: { user: req.user.id },
      order: [['uploadedAt', 'DESC']],
      attributes: ['id', 'title', 'filename', 'uploadedAt']
    });

    res.status(200).json(jds);
  } catch (error) {
    console.error('Error fetching job descriptions:', error);
    res.status(500).json({ error: 'Failed to fetch job descriptions' });
  }
});

// Get JD content by ID
app.get('/api/job-descriptions/:id/content', authenticateJWT, verifyOwnership(SqlModels.JobDescription), async (req, res) => {
  try {
    const jd = await SqlModels.JobDescription.findByPk(req.params.id);
    if (!jd) {
      return res.status(404).json({ error: 'Job description not found' });
    }

    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: jd.s3Key
    });

    const url = await presign(command);
    const response = await axios.get(url, { responseType: 'arraybuffer' });

    res.status(200).send(response.data);
  } catch (error) {
    console.error('Error fetching JD content:', error);
    res.status(500).json({ error: 'Failed to fetch JD content' });
  }
});

// Parsed JD details (company/location/experience/skills) for reuse in posting.
app.get('/api/job-descriptions/:id/details', authenticateJWT, verifyOwnership(SqlModels.JobDescription), async (req, res) => {
  try {
    const jd = await SqlModels.JobDescription.findByPk(req.params.id);
    if (!jd) return res.status(404).json({ success: false, error: 'Job description not found' });
    res.json({
      success: true,
      details: {
        _id: jd._id,
        title: jd.title,
        companyName: jd.companyName || '',
        location: jd.location || '',
        experience: jd.experience || '',
        employmentType: jd.employmentType || '',
        department: jd.department || '',
        skillsRequired: jd.skillsRequired || [],
        hasParsedFields: !!(jd.companyName || jd.location || jd.experience || jd.employmentType || jd.department),
      },
    });
  } catch (error) {
    console.error('Error fetching JD details:', error.message);
    res.status(500).json({ success: false, error: 'Failed to fetch JD details' });
  }
});

// Update JD title
app.put('/api/job-descriptions/:id/title', authenticateJWT, verifyOwnership(SqlModels.JobDescription), async (req, res) => {
  try {
    const { title } = req.body;
    if (!title || typeof title !== 'string') {
      return res.status(400).json({ error: 'Valid title is required' });
    }

    await SqlModels.JobDescription.update({ title }, { where: { id: req.params.id } });
    const updatedJd = await SqlModels.JobDescription.findByPk(req.params.id);

    res.status(200).json(updatedJd);
  } catch (error) {
    console.error('Error updating JD title:', error);
    res.status(500).json({ error: 'Failed to update JD title' });
  }
});

// Delete JD
app.delete('/api/job-descriptions/:id', authenticateJWT, verifyOwnership(SqlModels.JobDescription), async (req, res) => {
  try {
    await SqlModels.JobDescription.destroy({ where: { id: req.params.id } });
    // Note: You may want to also delete from S3 in production
    res.status(200).json({ success: true });
  } catch (error) {
    console.error('Error deleting JD:', error);
    res.status(500).json({ error: 'Failed to delete JD' });
  }
});

// ==============================
// ✅ SCHEDULED TEST PLATFORM APIs
// ==============================

// 🔥 ENHANCED: Create a new scheduled test with REAL-TIME processing
app.post('/api/schedule-test', authenticateJWT, upload.fields([{ name: 'resume' }, { name: 'job_description' }]), async (req, res) => {
  const startTime = Date.now();
  console.log('\n🚀 ===== SCHEDULED TEST CREATION STARTED =====');
  console.log('📊 Request Details:', {
    user: req.user.email,
    timestamp: new Date().toISOString(),
    body: { ...req.body, files: Object.keys(req.files || {}) }
  });

  try {
    const { candidateName, candidateEmail, scheduledDateTime } = req.body;
    const { files } = req;

    // ✅ STEP 1: Validate required fields. Resume/JD can be provided EITHER as
    // uploaded files OR as ids of already-stored docs (seamless flow from an
    // existing matched candidate — no re-typing or re-uploading).
    console.log('\n📝 Step 1: Validating input fields...');
    const { resumeId, jobDescriptionId } = req.body;
    const hasResume = !!(files?.resume || resumeId);
    const hasJd = !!(files?.job_description || jobDescriptionId);
    if (!candidateName || !candidateEmail || !scheduledDateTime || !hasResume || !hasJd) {
      console.error('❌ Validation failed: Missing required fields');
      return res.status(400).json({ error: 'Required: candidateName, candidateEmail, scheduledDateTime, and a resume (file or resumeId) + job description (file or jobDescriptionId)' });
    }

    const scheduledTime = new Date(scheduledDateTime);
    const now = new Date();

    if (scheduledTime <= now) {
      console.error('❌ Validation failed: Scheduled time is in the past');
      return res.status(400).json({ error: 'Scheduled time must be in the future' });
    }

    // Duplicate-candidate guard: warn if this email already matches an existing
    // candidate identity for this recruiter, unless they confirmed to proceed.
    if (String(req.body.confirmedDuplicate) !== 'true') {
      try {
        const { resolveForUser } = require('./services/identityService');
        const { normalizeEmail } = require('./utils/candidateIdentity');
        const idMap = await resolveForUser(req.user.id);
        const norm = normalizeEmail(candidateEmail);
        const hit = [...idMap.entries()].find(([raw]) => normalizeEmail(raw) === norm);
        if (hit) {
          return res.status(200).json({ duplicateWarning: { displayName: hit[1].displayName, matchedEmail: hit[0] } });
        }
      } catch (e) { /* non-fatal: skip the guard if the resolver errors */ }
    }

    console.log('✅ Input validation passed:', {
      candidateName,
      candidateEmail,
      scheduledTime: scheduledTime.toISOString(),
      source: resumeId ? 'existing-candidate' : 'file-upload'
    });

    // Calculate expiration time (2 days after scheduled time)
    const expiresAt = new Date(scheduledTime.getTime() + (2 * 24 * 60 * 60 * 1000));

    // ✅ STEP 2: Resolve resume — reuse existing by id, else upload the new file
    console.log('\n📄 Step 2: Resolving resume...');
    let resumeDoc;
    if (resumeId) {
      resumeDoc = await SqlModels.Resume.findByPk(resumeId);
      if (!resumeDoc) return res.status(404).json({ error: 'Selected resume not found' });
      console.log('♻️ Reusing stored resume:', resumeDoc._id);
    } else {
      const resumeFile = files.resume[0];
      const resumeHash = calculateHash(resumeFile.buffer);
      resumeDoc = await SqlModels.Resume.findOne({ where: { hash: resumeHash } });
      if (!resumeDoc) {
        const resumeS3Key = `resumes/${Date.now()}_${resumeFile.originalname}`;
        await uploadToS3(resumeFile.buffer, resumeS3Key, 'application/pdf');
        resumeDoc = await SqlModels.Resume.create({
          title: resumeFile.originalname,
          s3Key: resumeS3Key,
          filename: resumeFile.originalname,
          hash: resumeHash,
          user: req.user.id
        });
        console.log('✅ Resume uploaded and saved:', resumeDoc._id);
      } else {
        console.log('♻️ Using existing resume (by hash):', resumeDoc._id);
      }
    }

    // ✅ STEP 3: Resolve job description — reuse existing by id, else upload the new file
    console.log('\n📋 Step 3: Resolving job description...');
    let jdDoc;
    if (jobDescriptionId) {
      jdDoc = await SqlModels.JobDescription.findByPk(jobDescriptionId);
      if (!jdDoc) return res.status(404).json({ error: 'Selected job description not found' });
      console.log('♻️ Reusing stored job description:', jdDoc._id);
    } else {
      const jdFile = files.job_description[0];
      const jdHash = calculateHash(jdFile.buffer);
      jdDoc = await SqlModels.JobDescription.findOne({ where: { hash: jdHash } });
      if (!jdDoc) {
        const jdS3Key = `job_descriptions/${Date.now()}_${jdFile.originalname}`;
        await uploadToS3(jdFile.buffer, jdS3Key, 'application/pdf');
        jdDoc = await SqlModels.JobDescription.create({
          title: req.body.job_description_title || jdFile.originalname,
          s3Key: jdS3Key,
          filename: jdFile.originalname,
          hash: jdHash,
          user: req.user.id
        });
        console.log('✅ Job description uploaded and saved:', jdDoc._id);
      } else {
        console.log('♻️ Using existing job description (by hash):', jdDoc._id);
      }
    }

    // ✅ STEP 4: Create scheduled test entry
    console.log('\n🗓️ Step 4: Creating scheduled test entry...');
    const token = uuidv4();
    const testLink = `${process.env.FRONTEND_URL}/assessment/${token}`;

    const scheduledTest = await SqlModels.ScheduledTest.create({
      candidateName,
      candidateEmail,
      scheduledDateTime: scheduledTime,
      expiresAt,
      resumeId: resumeDoc._id,
      jobDescriptionId: jdDoc._id,
      testLink,
      token,
      user: req.user.id
    });
    console.log('✅ Scheduled test created:', scheduledTest._id);

    // ✅ STEP 5: Generate questions IMMEDIATELY
    console.log('\n🧠 Step 5: Generating questions immediately...');
    let questionsGenerated = false;
    let questionsError = null;

    try {
      await generateQuestionsForScheduledTest(scheduledTest._id);
      questionsGenerated = true;
      console.log('✅ Questions generated successfully!');
    } catch (error) {
      questionsError = error.message;
      console.error('❌ Question generation failed:', error);
      // Don't fail the entire process, log and continue
    }

    // ✅ STEP 6: Send confirmation email IMMEDIATELY
    console.log('\n📧 Step 6: Sending confirmation email...');
    let emailSent = false;
    let emailError = null;

    try {
      await sendScheduledTestConfirmationEmail(scheduledTest);
      emailSent = true;
      console.log('✅ Confirmation email sent successfully!');
    } catch (error) {
      emailError = error.message;
      console.error('❌ Email sending failed:', error);
      // Don't fail the entire process, log and continue
    }

    // ✅ STEP 7: Update test status based on operations
    if (questionsGenerated) {
      await scheduledTest.update({ questionsGenerated: true });
    }

    const totalTime = Date.now() - startTime;
    console.log('\n🎉 ===== SCHEDULED TEST CREATION COMPLETED =====');
    console.log('📊 Final Summary:', {
      testId: scheduledTest._id,
      questionsGenerated,
      emailSent,
      totalProcessingTime: `${totalTime}ms`,
      errors: { questionsError, emailError }
    });

    // Send comprehensive response with real-time feedback
    res.status(201).json({
      success: true,
      message: 'Test scheduled successfully with real-time processing',
      data: {
        scheduledTestId: scheduledTest._id,
        candidateName,
        candidateEmail,
        scheduledDateTime: scheduledTime,
        expiresAt,
        testLink,
        status: 'scheduled',
        // 🔥 REAL-TIME FEEDBACK:
        processing: {
          questionsGenerated,
          emailSent,
          processingTime: `${totalTime}ms`,
          timestamp: new Date().toISOString()
        },
        errors: questionsError || emailError ? { questionsError, emailError } : null
      }
    });

  } catch (error) {
    const totalTime = Date.now() - startTime;
    console.error('\n💥 ===== SCHEDULED TEST CREATION FAILED =====');
    console.error('❌ Error details:', {
      message: error.message,
      stack: error.stack,
      processingTime: `${totalTime}ms`
    });

    res.status(500).json({
      error: 'Failed to schedule test',
      details: error.message,
      processingTime: `${totalTime}ms`
    });
  }
});

// Get all scheduled tests for current user
app.get('/api/scheduled-tests', authenticateJWT, async (req, res) => {
  try {
    const { status, page = 1, limit = 10 } = req.query;
    const skip = (page - 1) * limit;

    let query = { user: req.user.id };
    if (status) {
      query.status = status;
    }

    const scheduledTests = await SqlModels.ScheduledTest.findAll({
      where: query,
      include: [
        { model: SqlModels.Resume, attributes: ['title', 'filename'] },
        { model: SqlModels.JobDescription, attributes: ['title', 'filename'] },
        { model: SqlModels.AssessmentSession, attributes: ['status', 'completedAt'] }
      ],
      order: [['scheduledDateTime', 'DESC']],
      offset: skip,
      limit: parseInt(limit)
    });

    const total = await SqlModels.ScheduledTest.count({ where: query });

    res.status(200).json({
      success: true,
      data: scheduledTests,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / limit)
      }
    });

  } catch (error) {
    console.error('Error fetching scheduled tests:', error);
    res.status(500).json({ error: 'Failed to fetch scheduled tests' });
  }
});

// Get single scheduled test
app.get('/api/scheduled-tests/:id', authenticateJWT, async (req, res) => {
  try {
    const scheduledTest = await SqlModels.ScheduledTest.findOne({
      where: { id: req.params.id, userId: req.user.id },
      include: [
        { model: SqlModels.Resume },
        { model: SqlModels.JobDescription },
        { model: SqlModels.AssessmentSession }
      ]
    });

    if (!scheduledTest) {
      return res.status(404).json({ error: 'Scheduled test not found' });
    }

    res.status(200).json({
      success: true,
      data: scheduledTest
    });

  } catch (error) {
    console.error('Error fetching scheduled test:', error);
    res.status(500).json({ error: 'Failed to fetch scheduled test' });
  }
});

// Get scheduled test by assessment session ID
app.get('/api/scheduled-tests/by-assessment-session/:assessmentSessionId', authenticateJWT, async (req, res) => {
  try {
    const { assessmentSessionId } = req.params;

    const scheduledTest = await SqlModels.ScheduledTest.findOne({
      where: { assessmentSessionId: assessmentSessionId, userId: req.user.id },
      include: [
        { model: SqlModels.Resume },
        { model: SqlModels.JobDescription },
        { model: SqlModels.AssessmentSession }
      ]
    });

    if (!scheduledTest) {
      return res.status(404).json({
        success: false,
        error: 'Scheduled test not found for this assessment session'
      });
    }

    res.status(200).json({
      success: true,
      data: scheduledTest
    });

  } catch (error) {
    console.error('Error fetching scheduled test by assessment session:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch scheduled test'
    });
  }
});

// Update scheduled test (only if not started yet)
app.put('/api/scheduled-tests/:id', authenticateJWT, async (req, res) => {
  try {
    const { candidateName, candidateEmail, scheduledDateTime } = req.body;
    const scheduledTest = await SqlModels.ScheduledTest.findOne({
      where: { id: req.params.id, userId: req.user.id }
    });

    if (!scheduledTest) {
      return res.status(404).json({ error: 'Scheduled test not found' });
    }

    if (scheduledTest.status !== 'scheduled') {
      return res.status(400).json({ error: 'Cannot update test that has already started or completed' });
    }

    const scheduledTime = new Date(scheduledDateTime);
    const now = new Date();

    if (scheduledTime <= now) {
      return res.status(400).json({ error: 'Scheduled time must be in the future' });
    }

    const expiresAt = new Date(scheduledTime.getTime() + (2 * 24 * 60 * 60 * 1000));

    await scheduledTest.update({
      candidateName: candidateName || scheduledTest.candidateName,
      candidateEmail: candidateEmail || scheduledTest.candidateEmail,
      scheduledDateTime: scheduledTime,
      expiresAt: expiresAt
    });

    res.status(200).json({
      success: true,
      message: 'Scheduled test updated successfully',
      data: scheduledTest
    });

  } catch (error) {
    console.error('Error updating scheduled test:', error);
    res.status(500).json({ error: 'Failed to update scheduled test' });
  }
});

// Cancel scheduled test
app.delete('/api/scheduled-tests/:id', authenticateJWT, async (req, res) => {
  try {
    const scheduledTest = await SqlModels.ScheduledTest.findOne({
      where: { id: req.params.id, userId: req.user.id }
    });

    if (!scheduledTest) {
      return res.status(404).json({ error: 'Scheduled test not found' });
    }

    if (scheduledTest.status === 'completed') {
      return res.status(400).json({ error: 'Cannot cancel completed test' });
    }

    await scheduledTest.update({ status: 'cancelled' });

    res.status(200).json({
      success: true,
      message: 'Scheduled test cancelled successfully'
    });

  } catch (error) {
    console.error('Error cancelling scheduled test:', error);
    res.status(500).json({ error: 'Failed to cancel scheduled test' });
  }
});

// Validate scheduled assessment token
app.get('/api/validate-scheduled-assessment/:token', async (req, res) => {
  try {
    const { token } = req.params;
    const scheduledTest = await SqlModels.ScheduledTest.findOne({ where: { token } });

    if (!scheduledTest) {
      return res.status(404).json({
        valid: false,
        error: 'Assessment link not found',
        code: 'INVALID_TOKEN'
      });
    }

    const now = new Date();

    // Check if test has already been completed
    if (scheduledTest.status === 'completed') {
      return res.status(410).json({
        valid: false,
        error: 'This assessment has already been completed successfully.',
        code: 'ALREADY_COMPLETED'
      });
    }

    // Check if test has expired
    if (now > scheduledTest.expiresAt) {
      await scheduledTest.update({ status: 'expired' });

      return res.status(410).json({
        valid: false,
        error: 'Assessment link has expired',
        code: 'EXPIRED'
      });
    }

    // Check if it's time to start the test
    if (now < scheduledTest.scheduledDateTime) {
      return res.status(403).json({
        valid: false,
        error: `Assessment will be available from ${scheduledTest.scheduledDateTime.toLocaleString()}`,
        code: 'NOT_YET_ACTIVE',
        scheduledTime: scheduledTest.scheduledDateTime
      });
    }

    // Check if cancelled
    if (scheduledTest.status === 'cancelled') {
      return res.status(410).json({
        valid: false,
        error: 'Assessment has been cancelled',
        code: 'CANCELLED'
      });
    }

    // Activate the test if it's scheduled
    if (scheduledTest.status === 'scheduled') {
      await scheduledTest.update({ status: 'active', activatedAt: now });
    }

    res.status(200).json({
      valid: true,
      message: 'Assessment link is valid',
      data: {
        candidateName: scheduledTest.candidateName,
        candidateEmail: scheduledTest.candidateEmail,
        expiresAt: scheduledTest.expiresAt,
        type: 'scheduled'
      }
    });

  } catch (error) {
    console.error('Error validating scheduled assessment:', error);
    res.status(500).json({
      valid: false,
      error: 'Server error during validation'
    });
  }
});

// ==============================
// ✅ END SCHEDULED TEST PLATFORM APIs
// ==============================

app.get('/api/recommendations/candidates', authenticateJWT, async (req, res) => {
  try {
    // ✅ Final logic — fetch all candidates who gave consent
    const query = {
      'candidateConsent.allowedToShare': true
    };

    const sharedResponses = await SqlModels.ApiResponse.findAll({
      where: query,
      include: [
        { model: SqlModels.Resume, attributes: ['title', 'filename'] },
        { model: SqlModels.JobDescription, attributes: ['title', 'filename'] }
      ],
      order: [['createdAt', 'DESC']]
    });

    const testScores = await SqlModels.TestResult.findAll();
    const sessions = await SqlModels.AssessmentSession.findAll({
      include: [
        { model: SqlModels.Recording, as: 'recording' },
        { model: SqlModels.TestResult, as: 'testResult' },
        { model: SqlModels.VoiceAnswer, as: 'voiceAnswers', attributes: ['question', 'audioPath', 'answer'] }
      ]
    });

    const enrichedResponses = sharedResponses.map(candidate => {
      const email = candidate.matchingResult?.[0]?.["Resume Data"]?.email;
      const testScore = testScores.find(ts => ts.candidateEmail === email);
      const session = sessions.find(s => s.candidateEmail === email);

      return {
        ...candidate.toObject(),
        testScore: testScore || null,
        assessmentSession: session || null
      };
    });

    res.status(200).json(enrichedResponses);
  } catch (error) {
    console.error('Error fetching recommended candidates:', error.message);
    res.status(500).json({ error: 'Failed to fetch recommended candidates.' });
  }
});

app.get('/api/candidate-filtering', authenticateJWT, async (req, res) => {
  try {
    // Step 1: Fetch base candidate responses
    const responses = await SqlModels.ApiResponse.findAll({
      where: { userId: req.user.id },
      include: [
        { model: SqlModels.Resume, attributes: ['title', 'filename'] },
        { model: SqlModels.JobDescription, attributes: ['title', 'filename'] }
      ],
      order: [['createdAt', 'DESC']]
    });

    // Step 2: Fetch related test scores and assessment sessions with proper population
    const testScores = await SqlModels.TestResult.findAll();
    const sessions = await SqlModels.AssessmentSession.findAll({
      include: [
        { model: SqlModels.Recording, as: 'recording', attributes: ['videoPath', 'screenPath', 'videoAnalysis'] },
        { model: SqlModels.TestResult, as: 'testResult' },
        { model: SqlModels.VoiceAnswer, as: 'voiceAnswers', attributes: ['question', 'audioPath', 'answer'] }
      ]
    });

    // Step 3: Enrich responses by matching candidate email
    const enrichedResponses = responses.map(candidate => {
      const email = candidate.matchingResult?.[0]?.["Resume Data"]?.email;

      const testScore = testScores.find(ts => ts.candidateEmail === email);
      const session = sessions.find(s => s.candidateEmail === email);

      return {
        ...candidate.toObject(),
        source: 'match',
        testScore: testScore || null,
        assessmentSession: session || null
      };
    });

    // Track emails already represented (dedupe across sources)
    const seenEmails = new Set(
      enrichedResponses
        .map(c => (c.matchingResult?.[0]?.["Resume Data"]?.email || '').toLowerCase())
        .filter(Boolean)
    );

    // Helper to shape a non-match candidate into the table's expected structure
    const makeCandidate = (idPrefix, doc, { name, email, phone, jobTitle, resumeId, jobDescriptionId, createdAt, source }) => ({
      _id: `${idPrefix}_${doc._id}`,
      source,
      createdAt: createdAt || doc.createdAt || new Date(),
      resumeId: resumeId || null,
      jobDescriptionId: jobDescriptionId || (jobTitle ? { title: jobTitle } : null),
      matchingResult: [{
        "Resume Data": {
          name: name || email,
          email,
          mobile_number: phone || '',
          "Job Title": jobTitle || 'N/A',
          "Matching Percentage": 0,
          skills: [],
        },
        Analysis: {}
      }],
      testScore: testScores.find(ts => ts.candidateEmail === email) || null,
      assessmentSession: sessions.find(s => s.candidateEmail === email) || null,
    });

    // Step 4: Scheduled-test candidates owned by this user
    const scheduledTests = await SqlModels.ScheduledTest.findAll({
      where: { userId: req.user.id },
      include: [
        { model: SqlModels.Resume, attributes: ['title', 'filename'] },
        { model: SqlModels.JobDescription, attributes: ['title', 'filename'] }
      ],
      order: [['createdAt', 'DESC']]
    });

    const scheduledCandidates = [];
    for (const st of scheduledTests) {
      const email = (st.candidateEmail || '').toLowerCase();
      if (!email || seenEmails.has(email)) continue;
      seenEmails.add(email);
      scheduledCandidates.push(makeCandidate('st', st, {
        name: st.candidateName,
        email: st.candidateEmail,
        jobTitle: st.jobDescriptionId?.title,
        resumeId: st.resumeId || null,
        jobDescriptionId: st.jobDescriptionId || null,
        createdAt: st.createdAt,
        source: 'scheduled-test',
      }));
    }

    // Step 5: Job-portal applicants (jobs posted by a JobPoster sharing this user's email)
    const applicationCandidates = [];
    const poster = await SqlModels.JobPoster.findOne({ where: { email: req.user.email } });
    if (poster) {
      const jobs = await SqlModels.JobPost.findAll({ where: { postedById: poster.id } });
      const jobMap = jobs.reduce((m, j) => { m[String(j.id)] = j; return m; }, {});
      const applications = await SqlModels.Application.findAll({ where: { jobId: jobs.map(j => j.id) }, order: [['appliedAt', 'DESC']] });
      for (const app of applications) {
        const email = (app.candidateEmail || '').toLowerCase();
        if (!email || seenEmails.has(email)) continue;
        seenEmails.add(email);
        const job = jobMap[String(app.jobId)];
        applicationCandidates.push(makeCandidate('app', app, {
          name: app.candidateName,
          email: app.candidateEmail,
          phone: app.candidatePhone,
          jobTitle: job?.title,
          resumeId: app.resumeFile ? { title: 'Application Resume', filename: app.resumeFile, s3Key: app.resumeFile } : null,
          jobDescriptionId: job ? { title: job.title } : null,
          createdAt: app.appliedAt,
          source: 'job-application',
        }));
      }
    }

    const merged = [...enrichedResponses, ...scheduledCandidates, ...applicationCandidates];
    res.status(200).json(merged);
  } catch (error) {
    console.error('Error fetching candidate filtering data:', error.message);
    res.status(500).json({ error: 'Failed to fetch candidate filtering data.' });
  }
});

// ===== Recruiter / Leadership analytics dashboard =====
// Aggregates the user's hiring pipeline into KPIs + funnel + timeseries + a
// drill-down candidate list. Supports time-range (range=7d|30d|90d|365d|all or
// explicit from/to) and free-text search (q). Everything is scoped to the user.
function weekKey(d) {
  const x = new Date(d);
  const day = (x.getDay() + 6) % 7; // Monday-start
  x.setDate(x.getDate() - day);
  return x.toISOString().slice(0, 10);
}

app.get('/api/analytics/recruiter', authenticateJWT, async (req, res) => {
  try {
    const { range = '30d', from, to, q } = req.query;
    const now = new Date();
    let since = null;
    let until = now;
    if (from || to) {
      since = from ? new Date(from) : null;
      until = to ? new Date(to) : now;
    } else if (range !== 'all') {
      const days = range === '7d' ? 7 : range === '90d' ? 90 : range === '365d' ? 365 : 30;
      since = new Date(now.getTime() - days * 86400000);
    }
    const inRange = (d) => {
      if (!d) return false;
      const t = new Date(d).getTime();
      if (since && t < since.getTime()) return false;
      if (until && t > until.getTime()) return false;
      return true;
    };

    const userId = req.user.id;

    const [scheduledTests, decisions, testResults] = await Promise.all([
      SqlModels.ScheduledTest.findAll({
        where: { userId },
        include: [{ model: SqlModels.JobDescription, attributes: ['title'] }]
      }),
      SqlModels.CandidateDecision.findAll({ where: { decidedBy: userId } }),
      SqlModels.TestResult.findAll(),
    ]);

    const decBySession = {};
    decisions.forEach((d) => { decBySession[String(d.assessmentSessionId)] = d; });
    const trBySession = {};
    const trByEmail = {};
    testResults.forEach((tr) => {
      if (tr.assessmentSessionId) trBySession[String(tr.assessmentSessionId)] = tr;
      if (tr.candidateEmail) trByEmail[(tr.candidateEmail || '').toLowerCase()] = tr;
    });

    // Jobs posted (multi-channel postings + portal job posts).
    let jobsPosted = 0;
    try { jobsPosted += await SqlModels.JobPosting.count({ where: { userId } }); } catch (e) { /* model optional */ }
    const poster = await SqlModels.JobPoster.findOne({ where: { email: req.user.email } });
    let applications = [];
    if (poster) {
      const jobs = await SqlModels.JobPost.findAll({ where: { postedById: poster.id } });
      jobsPosted += jobs.length;
      const jobMap = {};
      jobs.forEach((j) => { jobMap[String(j.id)] = j; });
      const apps = await SqlModels.Application.findAll({ where: { jobId: jobs.map((j) => j.id) } });
      applications = apps.map((a) => ({
        id: 'app_' + a.id,
        name: a.candidateName || a.candidateEmail,
        email: (a.candidateEmail || '').toLowerCase(),
        jobTitle: jobMap[String(a.jobId)]?.title || 'N/A',
        stage: 'applied', status: 'applied', score: null,
        scheduledAt: a.appliedAt, interviewedAt: null, decidedAt: null, tatDays: null,
        source: 'job-application',
      }));
    }

    // Spine: AI interviews (scheduled tests) enriched with results + decisions.
    const rows = [];
    for (const st of scheduledTests) {
      const sid = String(st.assessmentSessionId || '');
      const email = (st.candidateEmail || '').toLowerCase();
      const dec = decBySession[sid];
      const tr = trBySession[sid] || trByEmail[email];
      const completed = st.status === 'completed' || !!st.completedAt || !!tr;
      const scheduledAt = st.createdAt || st.scheduledDateTime;
      const decidedAt = dec ? (dec.decidedAt || dec.createdAt) : null;
      let stage = 'scheduled';
      if (dec && dec.decision && dec.decision !== 'pending') stage = 'decided';
      else if (completed) stage = 'interviewed';
      const status = dec ? dec.decision : (completed ? 'interviewed' : (st.status || 'scheduled'));
      const tatDays = (decidedAt && scheduledAt)
        ? Math.max(0, Math.round((new Date(decidedAt) - new Date(scheduledAt)) / 86400000)) : null;
      rows.push({
        id: 'st_' + st._id,
        name: st.candidateName || st.candidateEmail,
        email,
        jobTitle: st.jobDescriptionId?.title || 'N/A',
        stage, status,
        score: (typeof tr?.combinedScore === 'number') ? tr.combinedScore : null,
        scheduledAt, interviewedAt: st.completedAt || (tr ? tr.submittedAt : null), decidedAt, tatDays,
        source: 'ai-interview',
      });
    }

    // Merge portal applicants (dedupe by email against interview rows).
    const seen = new Set(rows.map((r) => r.email).filter(Boolean));
    for (const a of applications) {
      if (a.email && seen.has(a.email)) continue;
      if (a.email) seen.add(a.email);
      rows.push(a);
    }

    // Time filter by primary activity date.
    const timeFiltered = (since || from || to) ? rows.filter((r) => inRange(r.scheduledAt || r.decidedAt)) : rows;

    // Search filter (name / email / job title).
    const ql = (q || '').trim().toLowerCase();
    const finalRows = ql
      ? timeFiltered.filter((r) =>
        (r.name || '').toLowerCase().includes(ql) ||
        (r.email || '').includes(ql) ||
        (r.jobTitle || '').toLowerCase().includes(ql))
      : timeFiltered;

    const selected = finalRows.filter((r) => r.status === 'selected').length;
    const rejected = finalRows.filter((r) => r.status === 'rejected').length;
    const pending = finalRows.filter((r) => r.status === 'pending').length;
    const interviewsCompleted = finalRows.filter((r) => r.stage === 'interviewed' || r.stage === 'decided').length;
    const interviewsScheduled = finalRows.filter((r) => r.source === 'ai-interview').length;
    const totalCandidates = new Set(finalRows.map((r) => r.email).filter(Boolean)).size || finalRows.length;
    const decided = selected + rejected;
    const scored = finalRows.filter((r) => typeof r.score === 'number');
    const avgScore = scored.length ? Math.round(scored.reduce((a, b) => a + b.score, 0) / scored.length) : 0;
    const tats = finalRows.filter((r) => typeof r.tatDays === 'number');
    const avgTatDays = tats.length ? Math.round(tats.reduce((a, b) => a + b.tatDays, 0) / tats.length) : 0;

    const kpis = {
      jobsPosted,
      totalCandidates,
      interviewsScheduled,
      interviewsCompleted,
      selected, rejected, pending,
      selectionRate: decided ? Math.round((selected / decided) * 100) : 0,
      offerRate: interviewsCompleted ? Math.round((selected / interviewsCompleted) * 100) : 0,
      avgScore, avgTatDays,
    };

    const funnel = [
      { key: 'candidates', label: 'Candidates', value: totalCandidates },
      { key: 'interviewed', label: 'Interviewed', value: interviewsCompleted },
      { key: 'decided', label: 'Evaluated', value: decided },
      { key: 'selected', label: 'Selected', value: selected },
    ];

    // Timeseries — bucket by day, or by week when the window is long.
    const spanDays = since ? Math.ceil((until - since) / 86400000) : 60;
    const useWeek = spanDays > 45;
    const bucketOf = (d) => (useWeek ? weekKey(d) : new Date(d).toISOString().slice(0, 10));
    const tsMap = {};
    finalRows.forEach((r) => {
      const d = r.interviewedAt || r.scheduledAt;
      if (!d) return;
      const k = bucketOf(d);
      tsMap[k] = tsMap[k] || { date: k, candidates: 0, interviews: 0, selected: 0 };
      tsMap[k].candidates += 1;
      if (r.stage === 'interviewed' || r.stage === 'decided') tsMap[k].interviews += 1;
      if (r.status === 'selected') tsMap[k].selected += 1;
    });
    const timeseries = Object.values(tsMap).sort((a, b) => (a.date < b.date ? -1 : 1));

    const jobAgg = {};
    finalRows.forEach((r) => { const t = r.jobTitle || 'N/A'; jobAgg[t] = (jobAgg[t] || 0) + 1; });
    const byJob = Object.entries(jobAgg)
      .map(([title, count]) => ({ title, count }))
      .sort((a, b) => b.count - a.count).slice(0, 8);

    res.json({ range, since, until, granularity: useWeek ? 'week' : 'day', kpis, funnel, timeseries, byJob, candidates: finalRows });
  } catch (e) {
    console.error('recruiter analytics error:', e);
    res.status(500).json({ error: 'Failed to build analytics' });
  }
});

// Add this new endpoint while keeping all existing endpoints
app.get('/api/candidates/segmented', authenticateJWT, async (req, res) => {
  try {
    const now = new Date();
    const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    // Fetch responses with proper population
    const responses = await SqlModels.ApiResponse.findAll({
      where: { userId: req.user.id },
      include: [
        { model: SqlModels.Resume, attributes: ['title', 'filename'] },
        { model: SqlModels.JobDescription, attributes: ['title', 'filename'] }
      ],
      order: [['createdAt', 'DESC']]
    });

    const testScores = await SqlModels.TestResult.findAll();
    const sessions = await SqlModels.AssessmentSession.findAll({
      include: [
        { model: SqlModels.Recording, as: 'recording', attributes: ['videoPath', 'screenPath', 'videoAnalysis'] },
        { model: SqlModels.TestResult, as: 'testResult' },
        { model: SqlModels.VoiceAnswer, as: 'voiceAnswers', attributes: ['question', 'audioPath', 'answer'] }
      ]
    });

    // Enrich all responses first
    const enrichedResponses = responses.map(candidate => {
      const email = candidate.matchingResult?.[0]?.["Resume Data"]?.email;
      const testScore = testScores.find(ts => ts.candidateEmail === email);
      const session = sessions.find(s => s.candidateEmail === email);

      return {
        ...candidate.toObject(),
        testScore: testScore || null,
        assessmentSession: session || null
      };
    });

    // Segment the enriched responses
    const recent = enrichedResponses.filter(candidate =>
      new Date(candidate.createdAt) >= oneWeekAgo
    );

    const history = enrichedResponses.filter(candidate =>
      new Date(candidate.createdAt) < oneWeekAgo
    );

    res.status(200).json({
      recent,
      history
    });

  } catch (error) {
    console.error('Error fetching segmented candidates:', error.message);
    res.status(500).json({ error: 'Failed to fetch segmented candidates.' });
  }
});

app.get('/api/consent/:apiResponseId', async (req, res) => {
  const { apiResponseId } = req.params;
  const { allow } = req.query;

  try {
    if (allow !== 'true') {
      return res.status(400).send('❌ Invalid or missing consent flag.');
    }

    const updated = await SqlModels.ApiResponse.findByPk(apiResponseId);
    if (!updated) return res.status(404).send('❌ Consent not found');

    await updated.update(
      { candidateConsent: { allowedToShare: true, respondedAt: new Date() } }
    );

    // Emit the updated ApiResponse so connected dashboards refresh recommended lists
    try {
      const populated = await SqlModels.ApiResponse.findByPk(apiResponseId, {
        include: [
          { model: SqlModels.Resume, attributes: ['title', 'filename'] },
          { model: SqlModels.JobDescription, attributes: ['title', 'filename'] }
        ]
      });
      if (typeof io !== 'undefined' && io && io.emit) {
        io.emit('apiResponseUpdated', populated);
      }
    } catch (emitErr) {
      console.error('Error emitting apiResponseUpdated after consent:', emitErr);
    }

    res.send(`
      <html>
        <head>
          <title>Consent Submitted</title>
          <style>
            body {
              font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
              background: linear-gradient(135deg, #4f46e5, #6ee7b7);
              color: white;
              height: 100vh;
              margin: 0;
              display: flex;
              align-items: center;
              justify-content: center;
              flex-direction: column;
              animation: fadeIn 1s ease-in;
            }

            .card {
              background: rgba(255, 255, 255, 0.1);
              border-radius: 16px;
              padding: 30px 40px;
              box-shadow: 0 8px 20px rgba(0,0,0,0.25);
              text-align: center;
              backdrop-filter: blur(10px);
              max-width: 500px;
            }

            h1 {
              margin-top: 0;
              font-size: 2.5rem;
              margin-bottom: 20px;
            }

            p {
              font-size: 1.1rem;
              line-height: 1.6;
              margin-bottom: 30px;
            }

            .checkmark {
              font-size: 4rem;
              margin-bottom: 20px;
              color: #10b981;
              animation: popIn 0.5s ease-out;
            }

            @keyframes fadeIn {
              from { opacity: 0; }
              to { opacity: 1; }
            }

            @keyframes popIn {
              0% { transform: scale(0); }
              70% { transform: scale(1.2); }
              100% { transform: scale(1); }
            }
          </style>
        </head>
        <body>
          <div class="card">
            <div class="checkmark">✓</div>
            <h1>Thank You!</h1>
            <p>Your consent has been recorded successfully. The HR team will now be able to view your profile details.</p>
            <p>You can now close this window.</p>
          </div>
        </body>
      </html>
    `);
  } catch (error) {
    console.error('Consent update error:', error);
    res.status(500).send('❌ Server error while updating consent.');
  }
});

// ✅ FILE: server.js (or routes file)
app.get('/api/recommendations/candidates', authenticateJWT, async (req, res) => {
  try {
    // ✅ Final logic — fetch all candidates who gave consent
    const query = {
      'candidateConsent.allowedToShare': true
    };

    const sharedResponses = await SqlModels.ApiResponse.findAll({
      where: query,
      include: [
        { model: SqlModels.Resume, attributes: ['title', 'filename'] },
        { model: SqlModels.JobDescription, attributes: ['title', 'filename'] }
      ],
      order: [['createdAt', 'DESC']]
    });

    const testScores = await SqlModels.TestResult.findAll();
    const sessions = await SqlModels.AssessmentSession.findAll({
      include: [
        { model: SqlModels.Recording, as: 'recording' },
        { model: SqlModels.TestResult, as: 'testResult' }
      ]
    });

    const enriched = sharedResponses.map(candidate => {
      const email = candidate.matchingResult?.[0]?.["Resume Data"]?.email;
      const testScore = testScores.find(ts => ts.candidateEmail === email);
      const session = sessions.find(s => s.candidateEmail === email);

      return {
        ...candidate.toObject(),
        testScore: testScore || null,
        assessmentSession: session || null
      };
    });

    res.status(200).json(enriched);
  } catch (error) {
    console.error('Error fetching recommended candidates:', error);
    res.status(500).json({ error: 'Failed to fetch recommended candidates.' });
  }
});




// WebSocket connection handler
io.on('connection', (socket) => {
  console.log('WebSocket client connected.');
  socket.on('disconnect', () => {
    console.log('WebSocket client disconnected.');
  });
});

// AI interview realtime transport (in-app voice bot) on the /interview namespace.
const { registerInterviewSocket } = require('./sockets/interviewSocket');
registerInterviewSocket(io);

// Emit event on new ApiResponse creation
const emitApiResponseUpdate = (newResponse) => {
  io.emit('apiResponseUpdated', newResponse);
};
// Add this near the top with other utility functions
const calculateHash = (buffer) => {
  return crypto.createHash('sha256').update(buffer).digest('hex');
};


/* relared to the subscription */
// Subscription check middleware
// Updated checkSubscription middleware
// Enhanced checkSubscription middleware
const checkSubscription = async (req, res, next) => {
  try {
    const user = await SqlUser.findByPk(req.user.id);

    // Admins bypass all checks
    if (user.isAdmin) return next();

    // Check if subscription exists and is active
    if (!user.subscriptionIsActive) {
      return res.status(403).json({
        message: 'Subscription inactive. Please contact admin.'
      });
    }

    // Check if subscription expired
    if (user.subscriptionExpiresAt && new Date() > user.subscriptionExpiresAt) {
      // Automatically downgrade to trial if paid subscription expires
      if (user.subscriptionPlan === 'paid') {
        await downgradeToTrial(user.id);
      }
      return res.status(403).json({
        message: 'Subscription expired. Please renew your plan.'
      });
    }

    next();
  } catch (error) {
    console.error('Subscription check error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// Helper function to downgrade to trial
async function downgradeToTrial(userId) {
  const now = new Date();
  await SqlUser.update(
    {
      subscriptionPlan: 'trial',
      subscriptionStartedAt: now,
      subscriptionExpiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000), // 1 day
      subscriptionIsActive: true,
      subscriptionLimitsJdUploads: 1,
      subscriptionLimitsResumeUploads: 5,
      subscriptionLimitsAssessments: 1,
      usageJdUploads: 0,
      usageResumeUploads: 0,
      usageAssessments: 0
    },
    { where: { id: userId } }
  );
}
// Updated usage limit middleware

// Enhanced checkUsageLimits middleware
// Enhanced checkUsageLimits middleware
const USAGE_LIMIT_COLUMN = {
  jdUploads: 'subscriptionLimitsJdUploads',
  resumeUploads: 'subscriptionLimitsResumeUploads',
  assessments: 'subscriptionLimitsAssessments'
};
const USAGE_COUNT_COLUMN = {
  jdUploads: 'usageJdUploads',
  resumeUploads: 'usageResumeUploads',
  assessments: 'usageAssessments'
};

const checkUsageLimits = (type) => async (req, res, next) => {
  try {
    const user = await SqlUser.findByPk(req.user.id);

    // Skip all checks for admin
    if (user.isAdmin) return next();

    // Skip checks for paid users without limits
    if (user.subscriptionPlan === 'paid' && user[USAGE_LIMIT_COLUMN[type]] == null) {
      return next();
    }

    // Check if subscription exists and is active
    if (!user.subscriptionIsActive) {
      return res.status(403).json({
        message: 'Subscription inactive. Please contact admin.'
      });
    }

    // Check if expired
    if (user.subscriptionExpiresAt && new Date() > user.subscriptionExpiresAt) {
      return res.status(403).json({
        message: 'Subscription expired. Please renew your plan.'
      });
    }

    // Check usage against limits
    if (user[USAGE_LIMIT_COLUMN[type]] != null && user[USAGE_COUNT_COLUMN[type]] >= user[USAGE_LIMIT_COLUMN[type]]) {
      return res.status(403).json({
        message: `You've reached your ${type} limit for your current plan.`
      });
    }

    next();
  } catch (error) {
    console.error('Usage limit check error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// Helper function for trial limits
const getTrialLimit = (type) => {
  const trialLimits = {
    jdUploads: 1,
    resumeUploads: 10,
    assessments: 1
  };
  return trialLimits[type] || 0;
};

// 🔥 NEW: JD Validation Endpoint
app.post('/api/validate-jd', authenticateJWT, upload.single('job_description'), async (req, res) => {
  try {
    console.log('📥 JD Validation Request Received:', {
      userId: req.user?.id,
      timestamp: new Date().toISOString(),
      hasFile: !!req.file,
      fileName: req.file?.originalname,
      fileSize: req.file?.size,
      mimeType: req.file?.mimetype
    });

    // Check if file is provided
    if (!req.file) {
      console.log('❌ JD Validation Failed: No file provided');
      return res.status(400).json({
        success: false,
        error: 'Job description file is required.'
      });
    }

    // Check file type (should be PDF)
    if (req.file.mimetype !== 'application/pdf') {
      console.log('❌ JD Validation Failed: Invalid file type', {
        receivedType: req.file.mimetype,
        expectedType: 'application/pdf'
      });
      return res.status(400).json({
        success: false,
        error: 'Only PDF files are allowed for job descriptions.'
      });
    }

    // Check file size (25MB limit)
    if (req.file.size > 25 * 1024 * 1024) {
      console.log('❌ JD Validation Failed: File too large', {
        fileSize: req.file.size,
        maxSize: 25 * 1024 * 1024
      });
      return res.status(400).json({
        success: false,
        error: 'File size should be less than 25MB.'
      });
    }

    // Log environment variable
    console.log('🔧 Environment Variables Check:', {
      jdValidatorUrl: process.env.JD_VALIDATOR,
      hasJdValidator: !!process.env.JD_VALIDATOR
    });

    if (!process.env.JD_VALIDATOR) {
      console.log('❌ JD_VALIDATOR environment variable not set');
      return res.status(500).json({
        success: false,
        error: 'JD validation service not configured'
      });
    }

    console.log('🔄 Calling JD Validator API:', {
      apiUrl: process.env.JD_VALIDATOR,
      fileName: req.file.originalname,
      fileSize: req.file.size,
      mimeType: req.file.mimetype
    });

    // Call JD Validator API
    const formData = new FormData();
    formData.append('job_description', req.file.buffer, {
      filename: req.file.originalname,
      contentType: req.file.mimetype
    });

    console.log('📦 FormData prepared with job description file');

    console.log('📤 Sending request to JD_VALIDATOR API...');

    const validatorResponse = await axios.post(
      process.env.JD_VALIDATOR,
      formData,
      { headers: formData.getHeaders() }
    );

    console.log('📥 Received response from JD_VALIDATOR API:', {
      status: validatorResponse.status,
      statusText: validatorResponse.statusText,
      hasData: !!validatorResponse.data,
      dataKeys: validatorResponse.data ? Object.keys(validatorResponse.data) : [],
      // Fixed: Access the correct nested structure with proper null checks
      isValid: validatorResponse.data?.data?.validation?.isValid,
      suitabilityScore: validatorResponse.data?.data?.validation?.suitabilityScore,
      fullDataStructure: process.env.NODE_ENV === 'development' ? validatorResponse.data : 'hidden in production'
    });

    // Check if the response has the expected structure
    console.log('🔍 Checking response structure:', {
      hasData: !!validatorResponse.data,
      hasSuccess: validatorResponse.data?.success,
      hasNestedData: !!(validatorResponse.data && validatorResponse.data.data),
      nestedDataKeys: (validatorResponse.data && validatorResponse.data.data) ? Object.keys(validatorResponse.data.data) : [],
      fullResponse: process.env.NODE_ENV === 'development' ? validatorResponse.data : 'hidden in production'
    });

    if (!validatorResponse.data) {
      console.log('❌ JD_VALIDATOR API returned no data');
      return res.status(500).json({
        success: false,
        error: 'No data received from JD validation service'
      });
    }

    if (!validatorResponse.data.success) {
      console.log('❌ JD_VALIDATOR API returned error:', validatorResponse.data);
      return res.status(500).json({
        success: false,
        error: 'Invalid response from JD validation service',
        details: validatorResponse.data
      });
    }

    if (!validatorResponse.data.data) {
      console.log('❌ JD_VALIDATOR API returned no validation data:', validatorResponse.data);
      return res.status(500).json({
        success: false,
        error: 'No validation data received from JD validation service',
        details: validatorResponse.data
      });
    }

    // Relax validation: a missing COMPANY name must not block a JD. In many
    // real JDs the company appears only in a logo image (not extractable text),
    // so the validator reports it missing. Treat it as a recommendation, not a
    // hard failure — other critical gaps (title/skills/requirements) still block.
    const validation = validatorResponse.data.data?.validation;
    if (validation) {
      const { detailedReport, relaxed } = relaxMissingCompanyValidation(
        validation, validatorResponse.data.data.detailedReport
      );
      if (relaxed) {
        validatorResponse.data.data.detailedReport = detailedReport;
        console.log('ℹ️ JD validation relaxed: missing company treated as warning (isValid=' + validation.isValid + ')');
      }
    }

    // Return validation result with the correct structure
    const responsePayload = {
      success: true,
      data: validatorResponse.data.data // Extract the actual data object
    };

    console.log('✅ JD Validation Successful, sending response:', {
      isValid: responsePayload.data?.validation?.isValid,
      suitabilityScore: responsePayload.data?.validation?.suitabilityScore,
      hasValidation: !!(responsePayload.data && responsePayload.data.validation),
      validationKeys: (responsePayload.data && responsePayload.data.validation) ? Object.keys(responsePayload.data.validation) : []
    });

    res.status(200).json(responsePayload);
  } catch (error) {
    console.error('❌ JD Validation Error:', {
      message: error.message,
      stack: error.stack,
      code: error.code,
      responseStatus: error.response?.status,
      responseStatusText: error.response?.statusText,
      responseData: error.response?.data
    });

    // Handle specific error cases
    if (error.response) {
      // The request was made and the server responded with a status code
      console.log('📡 Error response from JD_VALIDATOR API:', {
        status: error.response.status,
        statusText: error.response.statusText,
        data: error.response.data
      });

      return res.status(error.response.status).json({
        success: false,
        error: error.response.data?.error || 'JD validation failed',
        details: process.env.NODE_ENV === 'development' ? error.response.data : undefined
      });
    } else if (error.request) {
      // The request was made but no response was received
      console.log('⏰ No response received from JD_VALIDATOR API');

      return res.status(500).json({
        success: false,
        error: 'No response from JD validation service'
      });
    } else {
      // Something happened in setting up the request
      console.log('🔧 Error setting up request to JD_VALIDATOR API');

      return res.status(500).json({
        success: false,
        error: 'Failed to validate job description',
        details: process.env.NODE_ENV === 'development' ? error.message : undefined
      });
    }
  }
});

// ===== AI JD Creation: generate from role + function, save to JD Library =====
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';

async function groqChat(system, user, { temperature = 0.5, max_tokens = 1800 } = {}) {
  const resp = await axios.post(
    'https://api.groq.com/openai/v1/chat/completions',
    {
      model: GROQ_MODEL,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      temperature,
      max_tokens,
    },
    {
      headers: { Authorization: `Bearer ${GROQ_API_KEY}`, 'Content-Type': 'application/json' },
      timeout: 60000,
    }
  );
  return resp.data?.choices?.[0]?.message?.content || '';
}

// Pull structured fields out of a JD's text so downstream features can reuse
// them (company, location, experience, employment type, department, skills).
function parseJdMeta(jdText) {
  const lines = String(jdText).split('\n').map((l) => l.replace(/\*\*/g, '').replace(/^#+\s*/, '').trim());
  const meta = { jobTitle: '', companyName: '', location: '', employmentType: '', department: '', experience: '', skillsRequired: [] };
  const keyMap = {
    'job title': 'jobTitle', company: 'companyName', location: 'location',
    'employment type': 'employmentType', department: 'department',
    'experience required': 'experience', experience: 'experience',
  };
  // A real skill is a short tag/keyword ("Python", "Machine Learning"), NOT a
  // prose requirement sentence ("Strong communication and teamwork abilities.").
  // Prose words below signal a sentence, so multi-word entries containing them
  // are rejected — this is what stopped garbage chips on the public job view.
  const PROSE = /\b(and|or|with|for|the|to|in|of|is|are|will|should|must|ability|abilities|experience|strong|excellent|good|understanding|knowledge|proficiency|familiarity|solving|related|various|such|able)\b/i;
  const skillHeading = /^(required skills|key skills|technical skills|skills)$/;
  const pushSkill = (raw) => {
    // Trim a trailing "– description" / "- description" / ": description" ONLY when
    // the separator is space-bounded, so intra-word hyphens survive
    // ("problem-solving", "test-driven" stay intact).
    let s = String(raw)
      .replace(/^[-•*]\s+/, '')
      .replace(/\s+[–—]\s+.*$/, '')
      .replace(/\s+-\s+.*$/, '')
      .replace(/:\s+.*$/, '')
      .replace(/[.;,]+$/, '')
      .trim();
    if (!s) return;
    const words = s.split(/\s+/);
    const isProse = words.length > 4 || (words.length > 2 && PROSE.test(s));
    if (s.length >= 2 && s.length <= 40 && /[a-zA-Z]/.test(s) && !/^\d+\+?$/.test(s) && !isProse) {
      meta.skillsRequired.push(s);
    }
  };

  let inSkills = false;
  for (const line of lines) {
    if (!line) continue;
    const kv = line.match(/^([A-Za-z /&]+):\s*(.+)$/);
    if (kv) {
      const key = kv[1].trim().toLowerCase();
      if (keyMap[key]) { meta[keyMap[key]] = kv[2].trim(); inSkills = false; continue; }
      // Inline "Skills: Python, TensorFlow, AWS" — split the comma list into tags.
      if (skillHeading.test(key)) { kv[2].split(/[,;|]/).forEach(pushSkill); inSkills = true; continue; }
    }
    const low = line.toLowerCase().replace(/:$/, '');
    if (skillHeading.test(low)) { inSkills = true; continue; }
    if (inSkills) {
      if (/^[-•*]\s+/.test(line)) {
        pushSkill(line);
      } else if (/^[A-Z]/.test(line) && line.length < 50 && !/[.,]$/.test(line)) {
        inSkills = false; // next heading ends the skills block
      }
    }
  }
  meta.skillsRequired = [...new Set(meta.skillsRequired)].slice(0, 12);
  return meta;
}

// Render a JD text into a clean, branded PDF (header band, meta chips, styled
// section headings, bullets) instead of a flat text dump.
function buildJdPdf(title, jdText) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const PAGE_W = doc.page.width;
    const PAGE_H = doc.page.height;
    const M = 50;
    const CW = PAGE_W - M * 2;
    const BRAND = '#2563eb';
    const DARK = '#0f172a';
    const GRAY = '#475569';

    // ---- Parse ----
    const lines = String(jdText)
      .split('\n')
      .map((l) => l.replace(/\*\*/g, '').replace(/^#+\s*/, '').replace(/\s+$/, ''));
    const metaKeys = ['Job Title', 'Company', 'Location', 'Employment Type', 'Department', 'Experience Required', 'Experience'];
    const headingWords = ['about the role', 'about the company', 'key responsibilities', 'responsibilities', 'required skills', 'skills & knowledge', 'required skills & knowledge', 'skills', 'good to have', 'nice to have', 'preferred', 'qualifications', 'education', 'requirements', 'what you', 'what we', 'benefits', 'perks', 'who we are', 'role overview'];
    const meta = {};
    const body = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) { body.push({ type: 'space' }); continue; }
      const kv = line.match(/^([A-Za-z /&]+):\s*(.+)$/);
      if (kv && metaKeys.some((k) => k.toLowerCase() === kv[1].trim().toLowerCase())) {
        meta[kv[1].trim()] = kv[2].trim();
        continue;
      }
      if (/^[-•*]\s+/.test(line)) { body.push({ type: 'bullet', text: line.replace(/^[-•*]\s+/, '') }); continue; }
      const low = line.toLowerCase().replace(/:$/, '');
      const isHeading = headingWords.some((h) => low.startsWith(h)) ||
        (line.length < 46 && !/[.,]$/.test(line) && /^[A-Z]/.test(line) && line.split(' ').length <= 6 && body.length > 0);
      if (isHeading) { body.push({ type: 'heading', text: line.replace(/:$/, '') }); continue; }
      body.push({ type: 'para', text: line });
    }

    // ---- Header band ----
    const headTitle = meta['Job Title'] || title;
    const company = meta['Company'] || '';
    doc.rect(0, 0, PAGE_W, 104).fill(BRAND);
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(22).text(headTitle, M, 30, { width: CW });
    if (company) doc.font('Helvetica').fontSize(12).fillColor('#dbeafe').text(company, M, doc.y + 2, { width: CW });

    // ---- Meta chips ----
    let y = 122;
    let x = M;
    const chips = [];
    if (meta['Location']) chips.push(`Location: ${meta['Location']}`);
    if (meta['Employment Type']) chips.push(meta['Employment Type']);
    if (meta['Department']) chips.push(`Dept: ${meta['Department']}`);
    if (meta['Experience Required'] || meta['Experience']) chips.push(`Exp: ${meta['Experience Required'] || meta['Experience']}`);
    doc.font('Helvetica').fontSize(9.5);
    chips.forEach((c) => {
      const w = doc.widthOfString(c) + 18;
      if (x + w > PAGE_W - M) { x = M; y += 24; }
      doc.roundedRect(x, y, w, 18, 9).fill('#eff6ff');
      doc.fillColor('#1e40af').text(c, x + 9, y + 5);
      x += w + 8;
    });
    y += 34;

    // ---- Body ----
    doc.y = y;
    doc.x = M;
    for (const item of body) {
      if (doc.y > PAGE_H - 60) { doc.addPage({ margin: 0 }); doc.y = 50; doc.x = M; }
      if (item.type === 'space') { doc.moveDown(0.35); continue; }
      if (item.type === 'heading') {
        doc.moveDown(0.5);
        doc.font('Helvetica-Bold').fontSize(13).fillColor(DARK).text(item.text, M, doc.y, { width: CW });
        const ly = doc.y + 2;
        doc.moveTo(M, ly).lineTo(M + 42, ly).lineWidth(2.5).strokeColor(BRAND).stroke();
        doc.moveDown(0.5);
      } else if (item.type === 'bullet') {
        const by = doc.y;
        doc.circle(M + 3, by + 6, 1.8).fill(BRAND);
        doc.font('Helvetica').fontSize(10.5).fillColor(GRAY).text(item.text, M + 14, by, { width: CW - 14 });
        doc.moveDown(0.18);
      } else {
        doc.font('Helvetica').fontSize(10.5).fillColor(GRAY).text(item.text, M, doc.y, { width: CW, align: 'left' });
        doc.moveDown(0.25);
      }
    }

    // ---- Footer ----
    doc.font('Helvetica').fontSize(8).fillColor('#94a3b8')
      .text('Generated with SkillMatrix AI', M, PAGE_H - 38, { width: CW, align: 'center' });

    doc.end();
  });
}

// Generate a complete, ATS-friendly JD from structured inputs.
app.post('/api/jd/generate', authenticateJWT, async (req, res) => {
  try {
    if (!GROQ_API_KEY) return res.status(500).json({ success: false, error: 'AI not configured (GROQ_API_KEY missing)' });
    const { roleType, jobFunction, company, location, experience, employmentType, skills, extra } = req.body;
    if (!roleType || !roleType.trim()) return res.status(400).json({ success: false, error: 'Role / title is required' });

    const hrUser = await SqlUser.findByPk(req.user.id);
    const companyName = company || hrUser?.companyName || 'Our Company';

    const system = 'You are an expert HR copywriter. Write clear, professional, ATS-friendly job descriptions. ALWAYS include a Company name, Location, Employment Type, Department, and an Experience requirement as plain text. Use clean section headings. Be realistic and concise.';
    const userPrompt = `Write a complete job description.
Role / Title: ${roleType}
Function / Department: ${jobFunction || 'General'}
Company: ${companyName}
Location: ${location || 'India (Hybrid)'}
Employment Type: ${employmentType || 'Full-Time'}
Experience: ${experience || '2-4 years'}
${skills ? `Key skills to emphasize: ${skills}` : ''}
${extra ? `Extra context: ${extra}` : ''}

Format as PLAIN TEXT (no markdown asterisks) with these sections in order:
Job Title:
Company:
Location:
Employment Type:
Department:
Experience Required:
Skills: (a single line, comma-separated list of 6-12 CONCISE skill keywords or technologies ONLY — e.g. "Python, TensorFlow, PyTorch, AWS, NLP, Pandas" — no sentences, no descriptions)

About the Role
Key Responsibilities (use "- " bullets)
Required Skills (use "- " bullets)
Good to Have (use "- " bullets)
Education`;

    let jdText = await groqChat(system, userPrompt, { temperature: 0.5, max_tokens: 1800 });
    if (!jdText.trim()) return res.status(502).json({ success: false, error: 'AI returned an empty response' });

    // Strip a leading conversational preamble line ("Here is the JD:", "Sure, ...").
    jdText = jdText.replace(/^\s*(here is|here's|sure|certainly|below is)[^\n]*\n+/i, '').trim();

    res.json({ success: true, jdText, title: roleType.trim() });
  } catch (error) {
    console.error('JD generate error:', error.response?.data || error.message);
    res.status(500).json({ success: false, error: 'Failed to generate JD' });
  }
});

// Save a (possibly edited) generated JD: render PDF -> MinIO -> JobDescription doc
// so it appears in the JD Library and flows into matching/scheduling.
app.post('/api/jd/save', authenticateJWT, async (req, res) => {
  try {
    const { title, jdText } = req.body;
    if (!title || !jdText) return res.status(400).json({ success: false, error: 'title and jdText are required' });

    const pdfBuffer = await buildJdPdf(title, jdText);

    const safeName = String(title).replace(/[^a-z0-9]+/gi, '_').slice(0, 60) || 'jd';
    const s3Key = `job_descriptions/generated_${Date.now()}_${safeName}.pdf`;
    await uploadToS3(pdfBuffer, s3Key, 'application/pdf');

    const hash = crypto.createHash('sha256').update(pdfBuffer.toString('base64') + Date.now() + uuidv4()).digest('hex');
    const parsed = parseJdMeta(jdText);
    const jdDoc = await SqlModels.JobDescription.create({
      title: String(title).trim(),
      s3Key,
      filename: `${safeName}.pdf`,
      hash,
      userId: req.user.id,
      companyName: parsed.companyName,
      location: parsed.location,
      experience: parsed.experience,
      employmentType: parsed.employmentType,
      department: parsed.department,
      skillsRequired: parsed.skillsRequired,
      descriptionText: jdText,
    });

    res.json({ success: true, jobDescription: { id: jdDoc.id, title: jdDoc.title, filename: jdDoc.filename } });
  } catch (error) {
    console.error('JD save error:', error.message);
    res.status(500).json({ success: false, error: 'Failed to save JD' });
  }
});

// Upload an existing JD file straight into the library (for posting/scheduling).
app.post('/api/job-descriptions/upload', authenticateJWT, upload.single('job_description'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'A PDF file is required' });
    if (req.file.mimetype !== 'application/pdf') return res.status(400).json({ success: false, error: 'Only PDF files are allowed' });

    const baseName = (req.body.title || req.file.originalname.replace(/\.pdf$/i, '')).trim();
    const safeName = baseName.replace(/[^a-z0-9]+/gi, '_').slice(0, 60) || 'jd';
    const hash = calculateHash(req.file.buffer);

    let jdDoc = await SqlModels.JobDescription.findOne({ where: { hash } });
    if (!jdDoc) {
      const s3Key = `job_descriptions/uploaded_${Date.now()}_${safeName}.pdf`;
      await uploadToS3(req.file.buffer, s3Key, 'application/pdf');
      jdDoc = await SqlModels.JobDescription.create({
        title: baseName || req.file.originalname,
        s3Key,
        filename: req.file.originalname,
        hash,
        userId: req.user.id,
      });
    }

    res.json({ success: true, jobDescription: { id: jdDoc.id, title: jdDoc.title, filename: jdDoc.filename } });
  } catch (error) {
    console.error('JD upload error:', error.message);
    res.status(500).json({ success: false, error: 'Failed to upload JD' });
  }
});

// ===== Multi-channel job posting =====
// Find or create a JobPoster for this HR user (powers the real careers listing).
async function getOrCreateJobPoster(user) {
  let poster = await SqlModels.JobPoster.findOne({ where: { email: user.email } });
  if (!poster) {
    poster = await SqlModels.JobPoster.create({
      name: user.fullName || 'HR',
      email: user.email,
      password: await bcrypt.hash(uuidv4(), 10),
      isVerified: true,
    });
  }
  return poster;
}

// Post a job to one or more channels in a single call.
app.post('/api/job-postings', authenticateJWT, async (req, res) => {
  try {
    const hrUser = await SqlUser.findByPk(req.user.id);
    const {
      jobDescriptionId, channels = ['careers'], title, location, experience,
      jobType, department, skillsRequired, salaryRange, descriptionText, companyName,
    } = req.body;

    let resolvedTitle = title;
    let jdDoc = null;
    if (jobDescriptionId) {
      jdDoc = await SqlModels.JobDescription.findByPk(jobDescriptionId);
      if (jdDoc && !resolvedTitle) resolvedTitle = jdDoc.title;
    }
    if (!resolvedTitle) return res.status(400).json({ success: false, error: 'Job title (or jobDescriptionId) is required' });
    if (!Array.isArray(channels) || channels.length === 0) return res.status(400).json({ success: false, error: 'Select at least one channel' });

    // Fields default from the selected JD's parsed data — caller can override.
    const skills = (Array.isArray(skillsRequired)
      ? skillsRequired
      : (skillsRequired ? String(skillsRequired).split(',').map((s) => s.trim()).filter(Boolean) : null))
      || (jdDoc?.skillsRequired?.length ? jdDoc.skillsRequired : []);
    const company = companyName || jdDoc?.companyName || hrUser?.companyName || 'Our Company';
    const loc = location || jdDoc?.location || '';
    const exp = experience || jdDoc?.experience || '';
    const dept = department || jdDoc?.department || '';
    const empType = jobType || jdDoc?.employmentType || 'Full-Time';
    const desc = descriptionText || jdDoc?.descriptionText || resolvedTitle;

    const channelResults = [];

    // A board channel can only share a link that points somewhere, so the real
    // SkillMatrix listing is always created (whenever any channel is selected).
    // `careers` just controls whether it's also surfaced on the public careers page.
    const poster = await getOrCreateJobPoster(hrUser);
    const publicId = uuidv4();
    const jobPost = await SqlModels.JobPost.create({
      title: resolvedTitle, companyName: company, location: loc, experience: exp,
      jobType: empType, department: dept, skillsRequired: skills,
      salaryRange, descriptionText: desc,
      publicId, postedById: poster.id,
    });
    const jobPostId = jobPost.id;
    const hostedUrl = `${process.env.FRONTEND_URL}/jobs/${publicId}`;

    const externalChannels = channels.filter((ch) => ch !== 'careers');
    const externalResults = await postExternalChannels(externalChannels, {
      title: resolvedTitle,
      companyName: company,
      location: loc,
      experience: exp,
      jobType: empType,
      department: dept,
      skillsRequired: skills,
      salaryRange,
      descriptionText: desc,
    }, hostedUrl);

    for (const ch of channels) {
      if (ch === 'careers') {
        // The hosted listing, featured on the app's public careers page.
        channelResults.push({
          name: 'careers', status: 'posted', reference: publicId,
          hostedUrl, url: hostedUrl, live: true, postedAt: new Date(),
        });
      } else {
        const match = externalResults.find((entry) => entry.name === ch);
        channelResults.push({
          name: ch,
          status: match?.status || 'failed',
          reference: match?.reference || '',
          hostedUrl: match?.hostedUrl || hostedUrl,
          shareUrl: match?.shareUrl || '',
          url: match?.url || match?.shareUrl || '',
          live: match?.live ?? false,
          postedAt: match?.postedAt || new Date(),
          error: match?.error || '',
        });
      }
    }

    const posting = await SqlModels.JobPosting.create({
      userId: req.user.id, jobDescriptionId: jdDoc?.id, title: resolvedTitle, companyName: company,
      location: loc, experience: exp, jobType: empType, department: dept, skillsRequired: skills,
      salaryRange, descriptionText: desc,
      channels: channelResults, publicId, jobPostId,
    });

    res.json({ success: true, posting });
  } catch (error) {
    console.error('Job posting error:', error.message);
    res.status(500).json({ success: false, error: 'Failed to post job' });
  }
});

app.get('/api/job-postings', authenticateJWT, async (req, res) => {
  try {
    const postings = await SqlModels.JobPosting.findAll({ where: { userId: req.user.id }, order: [['createdAt', 'DESC']] });
    res.json({ success: true, postings });
  } catch (error) {
    console.error('Fetch job postings error:', error.message);
    res.status(500).json({ success: false, error: 'Failed to fetch job postings' });
  }
});

// OCR fallback for scanned/image resumes the matcher can't read as text.
const { isTextExtractionError, ocrPdfToText, buildTextPdf } = require('./services/ocrService');

/*
  This is related to the test platfrom
*/

// Add this to your startup checks:
function ensureCleanTempDir() {
  const tempDir = os.tmpdir();
  fs.readdirSync(tempDir).forEach(file => {
    if (file.startsWith('whisper_')) {
      try {
        fs.rmSync(path.join(tempDir, file), { recursive: true, force: true });
      } catch (e) {
        console.error('Failed to clean temp file:', file, e);
      }
    }
  });
}

const evaluateTextResponse = async (question, answer) => {
  try {
    const response = await axios.post(process.env.TEXT_EVALUATION_API_URL, {
      question,
      answer
    });

    return response.data;
  } catch (error) {
    console.error('Text evaluation failed:', error);
    throw error;
  }
};


async function calculateAndStoreScores(sessionId) {
  try {
    const [answers, recording, testResult] = await Promise.all([
      SqlModels.VoiceAnswer.findAll({ where: { assessmentSessionId: sessionId } }),
      SqlModels.Recording.findOne({ where: { assessmentSessionId: sessionId } }),
      SqlModels.TestResult.findOne({ where: { assessmentSessionId: sessionId } })
    ]);

    const session = await SqlModels.AssessmentSession.findByPk(sessionId);
    const voiceQuestions = session.voiceQuestions || [];
    const totalQuestions = voiceQuestions.length;

    const validAnswers = answers.filter(a => a.valid &&
      a.processingStatus === 'completed' &&
      a.audioAnalysis?.status === 'completed');

    const videoScoreRaw = recording?.videoAnalysis?.video_score || 0;
    const mcqScore = testResult?.score || 0;

    const { audioAverage, textAverage, videoScore, combinedScore } = computeCombinedScore({
      voiceQuestions, answers, videoScore: videoScoreRaw, mcqScore
    });

    const existing = await SqlModels.TestResult.findOne({ where: { assessmentSessionId: sessionId } });
    if (existing) {
      await existing.update({
        audioScore: audioAverage,
        textScore: textAverage,
        videoScore,
        combinedScore,
        questionsAttempted: validAnswers.length,
        totalQuestions
      });
    }

    return combinedScore;
  } catch (error) {
    console.error('Error calculating scores:', error);
    return null;
  }
}




// Update the analyzeAudio function to handle WAV files
const analyzeAudio = async (s3Keys) => {
  try {
    const form = new FormData();

    for (const key of s3Keys) {
      const { stream } = await getS3ReadStream(key);
      form.append('audios', stream, {
        filename: path.basename(key),
        contentType: 'audio/wav'
      });
    }

    const response = await axios.post(process.env.AUDIO_EVALUATION_API_URL, form, {
      headers: form.getHeaders(),
      maxContentLength: Infinity,
      maxBodyLength: Infinity
    });

    return response.data;
  } catch (error) {
    console.error('Audio analysis failed:', error);
    throw error;
  }
};



async function calculateAndStoreAudioScore(sessionId) {
  try {
    const answers = await SqlModels.VoiceAnswer.findAll({
      where: {
        assessmentSessionId: sessionId,
        processingStatus: 'completed'
      }
    });

    const gradedAnswers = answers.filter(a =>
      a.audioAnalysis?.status === 'completed' &&
      a.audioAnalysis?.grading?.['Total Score'] != null
    );

    if (gradedAnswers.length === 0) return null;

    const audioScores = gradedAnswers.map(a => a.audioAnalysis.grading['Total Score'] || 0);
    const average = audioScores.reduce((sum, score) => sum + score, 0) / gradedAnswers.length;

    const existing = await SqlModels.TestResult.findOne({ where: { assessmentSessionId: sessionId } });
    if (existing) {
      await existing.update({ audioScore: average });
    }

    return average;
  } catch (error) {
    console.error('Error calculating audio score:', error);
    return null;
  }
}
// Add this to server.js initialization
async function checkPendingScores() {
  try {
    const sessions = await SqlModels.AssessmentSession.findAll({
      where: { status: 'completed' }
    });

    for (const session of sessions) {
      const testResult = await SqlModels.TestResult.findOne({ where: { assessmentSessionId: session.id } });
      if (!testResult || testResult.audioScore == null || testResult.videoScore == null || testResult.combinedScore == null) {
        const answers = await SqlModels.VoiceAnswer.findAll({ where: { assessmentSessionId: session.id } });
        if (answers.some(a => a.audioAnalysis?.status === 'completed')) {
          await calculateAndStoreAudioScore(session.id);
        }
        await calculateAndStoreVideoScore(session.id);
        await calculateAndStoreScores(session.id);
      }
    }
  } catch (error) {
    console.error('Background score check failed:', error);
  }
}
// Blob stream handling
async function getS3ReadStream(s3Key) {
  try {
    const { stream, contentLength, contentType } = await storageService.getReadStream(s3Key);

    if (!stream) {
      throw new Error('No body in Blob response');
    }

    return {
      stream,
      contentLength,
      contentType: contentType || 'application/octet-stream'
    };
  } catch (error) {
    console.error('Error getting Blob read stream:', {
      error: error.message,
      s3Key
    });
    throw error;
  }
}
async function getSignedUrlForS3(key) {
  return storageService.getSignedViewUrl(key); // 1 hour
}
// Enhanced processTranscription with proper temp file handling
// Enhanced audio validation with better silence detection
async function validateAudio(audioBuffer) {
  try {
    const MIN_AUDIO_LENGTH = 2000; // 2 seconds minimum
    const SILENCE_THRESHOLD = 0.01; // More sensitive threshold

    // Check buffer size first
    if (!audioBuffer || audioBuffer.length < MIN_AUDIO_LENGTH) {
      return { valid: false, reason: 'Audio too short' };
    }

    // Advanced silence detection using Web Audio API (if available)
    try {
      const audioContext = new (window.AudioContext || window.webkitAudioContext)();
      const buffer = await audioContext.decodeAudioData(audioBuffer.buffer.slice(0));

      // Calculate RMS (Root Mean Square) for better silence detection
      let sum = 0;
      const channelData = buffer.getChannelData(0);
      const sampleSize = Math.min(channelData.length, 44100); // Check first second

      for (let i = 0; i < sampleSize; i++) {
        sum += channelData[i] * channelData[i];
      }

      const rms = Math.sqrt(sum / sampleSize);

      return {
        valid: rms > SILENCE_THRESHOLD,
        reason: rms > SILENCE_THRESHOLD ? '' : 'No speech detected (silent audio)'
      };
    } catch (webAudioError) {
      // Fallback to simpler validation if Web Audio API fails
      const view = new DataView(audioBuffer.buffer);
      let sum = 0;
      const sampleSize = Math.min(audioBuffer.length, 44100 * 2); // Check first second (16-bit samples)

      for (let i = 0; i < sampleSize; i += 2) {
        const sample = view.getInt16(i, true);
        sum += sample * sample;
      }

      const rms = Math.sqrt(sum / (sampleSize / 2)) / 32768;
      return {
        valid: rms > SILENCE_THRESHOLD,
        reason: rms > SILENCE_THRESHOLD ? '' : 'No speech detected (silent audio)'
      };
    }
  } catch (error) {
    return { valid: false, reason: 'Audio validation error' };
  }
}

// Enhanced processTranscription with silent audio handling
async function processTranscription(answerId) {
  try {
    const answer = await SqlModels.VoiceAnswer.findByPk(answerId);
    if (!answer) {
      throw new Error('Voice answer not found');
    }

    // Skip if answer was marked as skipped or invalid
    if (answer.processingStatus === 'skipped' || !answer.valid) {
      console.log(`Skipping transcription for answer ${answerId}`);
      return;
    }

    // Validate audio path exists
    if (!answer.audioPath) {
      await SqlModels.VoiceAnswer.update({
        processingStatus: 'failed',
        skipReason: 'Missing audio file',
        audioAnalysis: { ...answer.audioAnalysis, status: 'failed' },
        textEvaluation: { ...answer.textEvaluation, status: 'failed' }
      }, { where: { id: answerId } });
      return;
    }

    // Get audio stream from S3
    let audioBuffer;
    try {
      const { stream: audioStream } = await getS3ReadStream(answer.audioPath);
      audioBuffer = await streamToBuffer(audioStream);

      // Check if audio buffer is empty or too small
      if (!audioBuffer || audioBuffer.length < 1024) {
        throw new Error('Audio file is too small or empty');
      }
    } catch (streamError) {
      const ans = await SqlModels.VoiceAnswer.findByPk(answerId);
      if (ans) {
        ans.processingStatus = 'failed';
        ans.skipReason = 'Failed to load audio file';
        ans.audioAnalysis = { ...ans.audioAnalysis, status: 'failed' };
        ans.textEvaluation = { ...ans.textEvaluation, status: 'failed' };
        await ans.save();
      }
      return;
    }

    // Enhanced audio validation
    const validation = await validateAudio(audioBuffer);
    if (!validation.valid) {
      const isSilentAudio = validation.reason.includes('silent');

      const ansVa = await SqlModels.VoiceAnswer.findByPk(answerId);
      if (ansVa) {
        ansVa.processingStatus = isSilentAudio ? 'completed' : 'failed';
        ansVa.answer = isSilentAudio ? '[SILENT_AUDIO]' : undefined;
        ansVa.skipReason = validation.reason;
        ansVa.audioAnalysis = { ...ansVa.audioAnalysis, status: isSilentAudio ? 'completed' : 'failed' };
        ansVa.textEvaluation = {
          ...ansVa.textEvaluation,
          status: isSilentAudio ? 'skipped' : 'failed',
          skipReason: isSilentAudio ? 'Silent audio - no speech detected' : undefined
        };
        await ansVa.save();
      }

      console.log(`Audio validation ${isSilentAudio ? 'completed (silent)' : 'failed'} for answer ${answerId}`);
      return;
    }

    // Create form data for Flask service
    const form = new FormData();
    form.append('audio', audioBuffer, {
      filename: `answer_${answerId}.wav`,
      contentType: 'audio/wav'
    });

    // Call Whisper service with timeout
    let response;
    try {
      response = await axios.post(
        `${(process.env.WHISPER_API_URL || '').replace(/\/+$/, '')}/transcribe`,
        form,
        {
          headers: form.getHeaders(),
          // Whisper host serves an untrusted cert chain; the service itself is
          // healthy. Skip cert verification for this call so transcription works
          // (without this every transcription fails -> blank transcripts).
          httpsAgent: new (require('https').Agent)({ rejectUnauthorized: false }),
          maxContentLength: Infinity,
          maxBodyLength: Infinity
        }
      );
    } catch (apiError) {
      throw new Error(`Transcription API failed: ${apiError.message}`);
    }

    // Handle empty or invalid response
    if (!response.data || typeof response.data.text !== 'string') {
      throw new Error('Invalid transcription response format');
    }

    const rawText = response.data.text;
    const cleanedText = cleanTranscriptionText(rawText);

    // Handle silent/empty results
    if (!cleanedText || cleanedText.trim().length === 0) {
      const ansSe = await SqlModels.VoiceAnswer.findByPk(answerId);
      if (ansSe) {
        ansSe.processingStatus = 'completed';
        ansSe.answer = '[SILENT_AUDIO]';
        ansSe.transcriptionPath = null;
        ansSe.textEvaluation = { ...ansSe.textEvaluation, status: 'skipped', skipReason: 'Empty transcription result - no speech detected' };
        await ansSe.save();
      }
      console.log(`Silent audio processed for answer ${answerId}`);
      return;
    }

    // Upload transcription to S3 if we have valid text
    const transcriptionKey = `transcripts/${answerId}.txt`;
    await uploadToS3(Buffer.from(cleanedText), transcriptionKey, 'text/plain');

    // Update database with successful transcription
    const ansUpd = await SqlModels.VoiceAnswer.findByPk(answerId);
    if (!ansUpd) throw new Error('Voice answer not found');
    ansUpd.transcriptionPath = transcriptionKey;
    ansUpd.answer = cleanedText;
    ansUpd.processingStatus = 'completed';
    ansUpd.audioAnalysis = { ...ansUpd.audioAnalysis, status: 'completed' };
    const updatedAnswer = await ansUpd.save();

    console.log(`✅ Transcription completed for answer ${answerId}`);

    // Evaluate text response if we have a question and valid text
    if (updatedAnswer.question && cleanedText && cleanedText !== '[SILENT_AUDIO]') {
      try {
        const ansProc = await SqlModels.VoiceAnswer.findByPk(answerId);
        if (ansProc) {
          ansProc.textEvaluation = { ...ansProc.textEvaluation, status: 'processing' };
          await ansProc.save();
        }

        const evaluation = await evaluateTextResponse(
          updatedAnswer.question,
          cleanedText
        );

        const ansEval = await SqlModels.VoiceAnswer.findByPk(answerId);
        if (ansEval) {
          ansEval.textEvaluation = {
            metrics: evaluation,
            processedAt: new Date(),
            status: 'completed'
          };
          await ansEval.save();
        }

        await calculateAndStoreScores(updatedAnswer.assessmentSessionId || answerId);
      } catch (evalError) {
        console.error('Text evaluation failed:', evalError);
        const ansFail = await SqlModels.VoiceAnswer.findByPk(answerId);
        if (ansFail) {
          ansFail.textEvaluation = { ...ansFail.textEvaluation, status: 'failed', skipReason: evalError.message.substring(0, 200) };
          await ansFail.save();
        }
      }
    }

  } catch (error) {
    console.error(`Transcription failed for answer ${answerId}:`, error);
    const ansFail2 = await SqlModels.VoiceAnswer.findByPk(answerId);
    if (ansFail2) {
      ansFail2.processingStatus = 'failed';
      ansFail2.skipReason = error.message.substring(0, 200);
      ansFail2.audioAnalysis = { ...ansFail2.audioAnalysis, status: 'failed' };
      ansFail2.textEvaluation = { ...ansFail2.textEvaluation, status: 'failed' };
      await ansFail2.save();
    }
  }
}

// Enhanced text cleaning function
function cleanTranscriptionText(rawText) {
  if (!rawText) return '';

  // Handle Whisper's silent/empty indicators
  const silentIndicators = ['[silence]', '[empty]', '[no speech]', '...'];
  if (silentIndicators.some(indicator => rawText.toLowerCase().includes(indicator))) {
    return '';
  }

  // Split into lines and filter out metadata
  const lines = rawText.split('\n').filter(line => {
    return !line.includes('Detecting language') &&
      !line.includes('Detected language') &&
      line.trim() !== '';
  });

  // Remove timestamps and special characters
  const cleanedLines = lines.map(line => {
    return line
      .replace(/\[\d{2}:\d{2}\.\d{3} --> \d{2}:\d{2}\.\d{3}\]/g, '')
      .replace(/\[.*?\]/g, '')
      .replace(/^\s+|\s+$/g, '')
      .replace(/\s+/g, ' ');
  });

  // Join and final clean
  let result = cleanedLines.join(' ').trim();

  // Final check for empty content
  if (result === '' || result.length < 2) {
    return '';
  }

  return result;
}



// New helper function for background tasks
async function processBackgroundTasks(recording) {
  try {
    await SqlModels.Recording.update({
      videoAnalysis: { ...recording.videoAnalysis, status: 'processing' }
    }, { where: { id: recording.id } });

    // Get video stream from S3
    const { stream: videoStream } = await getS3ReadStream(recording.videoPath);

    // Create form with stream
    const form = new FormData();
    form.append('video', videoStream, {
      filename: `interview_${recording.id}.webm`,
      contentType: 'video/webm'
    });

    // Process with API
    const response = await axios.post(process.env.VIDEO_EVALUATION_API_URL, form, {
      headers: form.getHeaders(),
      maxContentLength: Infinity,
      maxBodyLength: Infinity
    });

    // Upload results to S3
    const analysisKey = `analysis/${recording.id}_emotions.json`;
    await uploadToS3(
      Buffer.from(JSON.stringify(response.data)),
      analysisKey,
      'application/json'
    );

    // Update recording
    await SqlModels.Recording.update({
      videoAnalysis: {
        emotions: response.data,
        processedAt: new Date(),
        status: 'completed',
        s3Key: analysisKey
      }
    }, { where: { id: recording.id } });

    // Calculate scores
    await calculateAndStoreVideoScore(recording.assessmentSessionId);
    await calculateAndStoreScores(recording.assessmentSessionId);

  } catch (error) {
    console.error('Background processing error:', error);
    await SqlModels.Recording.update({
      videoAnalysis: { ...recording.videoAnalysis, status: 'failed' }
    }, { where: { id: recording.id } });
  }
}
// ==============================
// ✅ SCHEDULED TEST PROCESSING & AUTOMATION
// ==============================

// Function to activate scheduled tests when their time arrives
async function activateScheduledTests() {
  try {
    const now = new Date();

    const testsToActivate = await SqlModels.ScheduledTest.findAll({
      where: {
        status: 'scheduled',
        scheduledDateTime: { [Op.lte]: now },
        expiresAt: { [Op.gte]: now }
      }
    });

    console.log(`Found ${testsToActivate.length} tests to activate`);

    for (const scheduledTest of testsToActivate) {
      try {
        if (!scheduledTest.questionsGenerated) {
          await generateQuestionsForScheduledTest(scheduledTest.id);
        }

        let session;
        if (scheduledTest.assessmentSessionId) {
          console.log(`📝 Using existing AssessmentSession: ${scheduledTest.assessmentSessionId}`);
          session = await SqlModels.AssessmentSession.findByPk(scheduledTest.assessmentSessionId);
          if (!session) {
            console.log('⚠️ AssessmentSession not found, creating new one...');
            session = await SqlModels.AssessmentSession.create({
              userId: scheduledTest.userId,
              candidateEmail: scheduledTest.candidateEmail,
              jobTitle: `Assessment for ${scheduledTest.candidateName}`,
              testLink: scheduledTest.testLink,
              status: 'pending',
              resumeId: scheduledTest.resumeId,
              jobDescriptionId: scheduledTest.jobDescriptionId
            });
          }
        } else {
          console.log('🆕 Creating new AssessmentSession for activation...');
          session = await SqlModels.AssessmentSession.create({
            userId: scheduledTest.userId,
            candidateEmail: scheduledTest.candidateEmail,
            jobTitle: `Assessment for ${scheduledTest.candidateName}`,
            testLink: scheduledTest.testLink,
            status: 'pending',
            resumeId: scheduledTest.resumeId,
            jobDescriptionId: scheduledTest.jobDescriptionId
          });
        }

        await scheduledTest.update({
          status: 'active',
          activatedAt: now,
          assessmentSessionId: session.id
        });

        await sendScheduledAssessmentEmail(scheduledTest);

        console.log(`✅ Activated scheduled test: ${scheduledTest.id}`);

      } catch (error) {
        console.error(`Failed to activate scheduled test ${scheduledTest.id}:`, error);
        await scheduledTest.update({ status: 'failed' });
      }
    }

  } catch (error) {
    console.error('Error in activateScheduledTests:', error);
  }
}

// Function to expire old scheduled tests
async function expireScheduledTests() {
  try {
    const now = new Date();

    const [affected] = await SqlModels.ScheduledTest.update(
      { status: 'expired' },
      {
        where: {
          status: { [Op.in]: ['scheduled', 'active'] },
          expiresAt: { [Op.lt]: now }
        }
      }
    );

    if (affected > 0) {
      console.log(`Expired ${affected} scheduled tests`);
    }

  } catch (error) {
    console.error('Error in expireScheduledTests:', error);
  }
}

async function generateQuestionsForScheduledTest(scheduledTestId) {
  try {
    console.log(`\n🧠 Generating questions for scheduled test: ${scheduledTestId}`);

    const scheduledTest = await SqlModels.ScheduledTest.findByPk(scheduledTestId);

    if (!scheduledTest) {
      throw new Error('Scheduled test not found');
    }

    console.log('📋 Found scheduled test:', {
      candidate: scheduledTest.candidateName,
      email: scheduledTest.candidateEmail,
      hasAssessmentSession: !!scheduledTest.assessmentSessionId
    });

    console.log('🔄 Calling MCQ generation API...');
    const mcqResponse = await axios.post(`${process.env.BACKEND_URL}/api/generate-questions`, {
      resumeId: scheduledTest.resumeId,
      jobDescriptionId: scheduledTest.jobDescriptionId,
      skipMatching: true
    });

    if (!mcqResponse.data.success) {
      throw new Error('MCQ generation failed');
    }
    console.log(`✅ Generated ${mcqResponse.data.questions.length} MCQ questions`);

    console.log('🔄 Calling Voice questions generation API...');
    const voiceResponse = await axios.post(`${process.env.BACKEND_URL}/api/generate-voice-questions`, {
      jobDescriptionId: scheduledTest.jobDescriptionId
    });

    if (!voiceResponse.data.success) {
      throw new Error('Voice question generation failed');
    }
    console.log(`✅ Generated ${voiceResponse.data.questions.length} Voice questions`);

    let assessmentSession;
    if (scheduledTest.assessmentSessionId) {
      console.log('📝 Updating existing AssessmentSession...');
      assessmentSession = await SqlModels.AssessmentSession.findByPk(scheduledTest.assessmentSessionId);
      if (assessmentSession) {
        await assessmentSession.update({
          questions: mcqResponse.data.questions,
          voiceQuestions: voiceResponse.data.questions
        });
      }
    }

    if (!assessmentSession) {
      console.log('🆕 Creating new AssessmentSession immediately...');
      assessmentSession = await SqlModels.AssessmentSession.create({
        userId: scheduledTest.userId,
        candidateEmail: scheduledTest.candidateEmail,
        jobTitle: `Assessment for ${scheduledTest.candidateName}`,
        testLink: scheduledTest.testLink,
        status: 'pending',
        resumeId: scheduledTest.resumeId,
        jobDescriptionId: scheduledTest.jobDescriptionId,
        questions: mcqResponse.data.questions,
        voiceQuestions: voiceResponse.data.questions
      });
      console.log('✅ AssessmentSession created:', assessmentSession.id);

      await scheduledTest.update({ assessmentSessionId: assessmentSession.id });
    }

    await scheduledTest.update({ questionsGenerated: true });

    console.log(`✅ Generated questions for scheduled test: ${scheduledTestId}`);
    console.log('📊 Summary:', {
      mcqQuestions: mcqResponse.data.questions.length,
      voiceQuestions: voiceResponse.data.questions.length,
      assessmentSessionId: assessmentSession.id,
      questionsStored: true
    });

    return {
      success: true,
      mcqQuestions: mcqResponse.data.questions.length,
      voiceQuestions: voiceResponse.data.questions.length,
      assessmentSessionId: assessmentSession.id
    };

  } catch (error) {
    console.error(`❌ Failed to generate questions for scheduled test ${scheduledTestId}:`, error);
    throw error;
  }
}

// Function to send scheduled assessment email
async function sendScheduledAssessmentEmail(scheduledTest) {
  try {
    const mailOptions = {
      from: `"SkillMatrix Assessment" <${process.env.EMAIL_USER}>`,
      to: scheduledTest.candidateEmail,
      subject: `Your Scheduled Assessment is Now Available`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #2563eb;">Assessment Ready - ${scheduledTest.candidateName}</h2>
          <p>Your scheduled assessment is now available and ready to be taken.</p>
          
          <div style="background-color: #f8fafc; padding: 20px; border-radius: 8px; margin: 20px 0;">
            <h3 style="margin-top: 0;">Assessment Details:</h3>
            <p><strong>Candidate:</strong> ${scheduledTest.candidateName}</p>
            <p><strong>Scheduled Time:</strong> ${scheduledTest.scheduledDateTime.toLocaleString()}</p>
            <p><strong>Expires:</strong> ${scheduledTest.expiresAt.toLocaleString()}</p>
          </div>
          
          <div style="text-align: center; margin: 30px 0;">
            <a href="${scheduledTest.testLink}" 
               style="background-color: #2563eb; color: white; padding: 15px 30px; 
                      text-decoration: none; border-radius: 5px; display: inline-block; font-weight: bold;">
              Start Assessment
            </a>
          </div>
          
          <div style="background-color: #fef2f2; border-left: 4px solid #ef4444; padding: 15px; margin: 20px 0;">
            <p style="margin: 0; color: #dc2626;"><strong>Important:</strong></p>
            <ul style="margin: 5px 0; color: #dc2626;">
              <li>This link expires on ${scheduledTest.expiresAt.toLocaleString()}</li>
              <li>Complete the assessment in one session</li>
              <li>Ensure stable internet connection</li>
              <li>Use a quiet environment with good lighting</li>
            </ul>
          </div>
          
          <p style="color: #6b7280; font-size: 12px; margin-top: 30px;">
            This is an automated message. Please do not reply to this email.
          </p>
        </div>
      `
    };

    await transporter.sendMail(mailOptions);
    console.log(`✅ Sent assessment email to: ${scheduledTest.candidateEmail}`);

  } catch (error) {
    console.error('❌ Failed to send scheduled assessment email:', error);
    throw error;
  }
}

// 🔥 ENHANCED: Function to send IMMEDIATE confirmation email with detailed logging
async function sendScheduledTestConfirmationEmail(scheduledTest) {
  const emailStartTime = Date.now();
  console.log('\n📧 ===== EMAIL SENDING STARTED =====');
  console.log('📧 Email Details:', {
    to: scheduledTest.candidateEmail,
    candidate: scheduledTest.candidateName,
    testId: scheduledTest._id
  });

  try {
    console.log('📧 Preparing email content...');

    const mailOptions = {
      from: `"SkillMatrix Assessment" <${process.env.EMAIL_USER}>`,
      to: scheduledTest.candidateEmail,
      subject: `✅ Assessment Scheduled Successfully - ${scheduledTest.candidateName}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <div style="text-align: center; margin-bottom: 30px;">
            <h1 style="color: #10b981; margin: 0;">✅ Assessment Scheduled Successfully!</h1>
          </div>
          
          <p style="font-size: 16px; color: #374151;">Dear <strong>${scheduledTest.candidateName}</strong>,</p>
          <p style="color: #374151;">Great news! Your assessment has been successfully scheduled and all systems are ready. Here are your details:</p>
          
          <div style="background: linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%); padding: 25px; border-radius: 12px; margin: 25px 0; border-left: 5px solid #10b981; box-shadow: 0 2px 10px rgba(16, 185, 129, 0.1);">
            <h3 style="margin-top: 0; color: #0c4a6e; display: flex; align-items: center;">
              <span style="margin-right: 10px;">📋</span> Assessment Details
            </h3>
            <table style="width: 100%; border-collapse: collapse;">
              <tr style="border-bottom: 1px solid #e5e7eb;">
                <td style="padding: 8px 0; font-weight: bold; color: #374151;">Candidate:</td>
                <td style="padding: 8px 0; color: #1f2937;">${scheduledTest.candidateName}</td>
              </tr>
              <tr style="border-bottom: 1px solid #e5e7eb;">
                <td style="padding: 8px 0; font-weight: bold; color: #374151;">Email:</td>
                <td style="padding: 8px 0; color: #1f2937;">${scheduledTest.candidateEmail}</td>
              </tr>
              <tr style="border-bottom: 1px solid #e5e7eb;">
                <td style="padding: 8px 0; font-weight: bold; color: #374151;">Scheduled Time:</td>
                <td style="padding: 8px 0; color: #1f2937; font-weight: bold;">${scheduledTest.scheduledDateTime.toLocaleString()}</td>
              </tr>
              <tr style="border-bottom: 1px solid #e5e7eb;">
                <td style="padding: 8px 0; font-weight: bold; color: #374151;">Expires:</td>
                <td style="padding: 8px 0; color: #dc2626; font-weight: bold;">${scheduledTest.expiresAt.toLocaleString()}</td>
              </tr>
              <tr>
                <td style="padding: 8px 0; font-weight: bold; color: #374151;">Test ID:</td>
                <td style="padding: 8px 0; color: #6b7280; font-family: monospace; font-size: 14px;">${scheduledTest._id}</td>
              </tr>
            </table>
          </div>
          
          <div style="background-color: #fef3c7; padding: 20px; border-radius: 10px; margin: 25px 0; border-left: 4px solid #f59e0b;">
            <h4 style="margin-top: 0; color: #92400e; display: flex; align-items: center;">
              <span style="margin-right: 8px;">⏰</span> Important Timing Information
            </h4>
            <ul style="margin: 10px 0; color: #92400e; line-height: 1.6;">
              <li>Your assessment will be <strong>available from ${scheduledTest.scheduledDateTime.toLocaleString()}</strong></li>
              <li>You have <strong>48 hours</strong> from the scheduled time to complete it</li>
              <li>The link will <strong>expire on ${scheduledTest.expiresAt.toLocaleString()}</strong></li>
              <li>You will receive another email when the assessment becomes active</li>
            </ul>
          </div>
          
          <div style="background-color: #f8fafc; padding: 20px; border-radius: 10px; margin: 25px 0; border-left: 4px solid #3b82f6;">
            <h4 style="margin-top: 0; color: #1e40af; display: flex; align-items: center;">
              <span style="margin-right: 8px;">🔍</span> What to Expect
            </h4>
            <ul style="margin: 10px 0; color: #374151; line-height: 1.6;">
              <li><strong>Multiple choice questions</strong> - Technical and behavioral</li>
              <li><strong>Voice interview questions</strong> - Speak your answers clearly</li>
              <li><strong>Video and audio recording</strong> - Camera and microphone required</li>
              <li><strong>Estimated duration:</strong> 30-45 minutes</li>
              <li><strong>System requirements:</strong> Modern browser, stable internet</li>
            </ul>
          </div>

          <div style="background-color: #dcfce7; padding: 20px; border-radius: 10px; margin: 25px 0; border-left: 4px solid #22c55e;">
            <h4 style="margin-top: 0; color: #166534; display: flex; align-items: center;">
              <span style="margin-right: 8px;">✅</span> System Status
            </h4>
            <p style="margin: 5px 0; color: #166534;">✓ Questions have been generated and are ready</p>
            <p style="margin: 5px 0; color: #166534;">✓ Assessment link has been created and verified</p>
            <p style="margin: 5px 0; color: #166534;">✓ Email confirmation sent successfully</p>
            <p style="margin: 5px 0; color: #166534;">✓ All systems are go for your scheduled time!</p>
          </div>
          
          <div style="text-align: center; margin: 30px 0;">
            <a href="${scheduledTest.testLink}"
               style="background-color: #2563eb; color: #ffffff; padding: 14px 34px; text-decoration: none; border-radius: 8px; display: inline-block; font-size: 16px; font-weight: bold;">
              Start Your Assessment
            </a>
            <p style="color: #6b7280; font-size: 13px; margin-top: 16px;">
              The assessment is available from <strong>${scheduledTest.scheduledDateTime.toLocaleString()}</strong>
              and closes on <strong>${scheduledTest.expiresAt.toLocaleString()}</strong>.
              If you open it earlier, it will let you in once the scheduled time arrives.
            </p>
            <p style="margin: 12px 0 0; color: #374151; font-size: 12px; word-break: break-all;">
              Or copy this link into your browser:<br/>
              <a href="${scheduledTest.testLink}" style="color: #2563eb;">${scheduledTest.testLink}</a>
            </p>
          </div>
          
          <div style="border-top: 2px solid #e5e7eb; padding-top: 20px; margin-top: 30px;">
            <p style="color: #6b7280; font-size: 12px; text-align: center; margin: 0;">
              This is an automated confirmation message from SkillMatrix AI.<br/>
              Please do not reply to this email. For support, contact your HR representative.
            </p>
          </div>
        </div>
      `
    };

    console.log('📧 Attempting to send email via SMTP...');
    console.log('📧 SMTP Config:', {
      host: process.env.SMTP_HOST,
      port: process.env.SMTP_PORT,
      user: process.env.SMTP_USER ? '***configured***' : 'NOT_SET'
    });

    const emailResult = await transporter.sendMail(mailOptions);

    const emailTime = Date.now() - emailStartTime;
    console.log('\n✅ ===== EMAIL SENT SUCCESSFULLY =====');
    console.log('📧 Email Result:', {
      messageId: emailResult.messageId,
      to: scheduledTest.candidateEmail,
      processingTime: `${emailTime}ms`,
      timestamp: new Date().toISOString()
    });

    return {
      success: true,
      messageId: emailResult.messageId,
      processingTime: emailTime
    };

  } catch (error) {
    const emailTime = Date.now() - emailStartTime;
    console.error('\n❌ ===== EMAIL SENDING FAILED =====');
    console.error('📧 Email Error:', {
      message: error.message,
      code: error.code,
      to: scheduledTest.candidateEmail,
      processingTime: `${emailTime}ms`,
      timestamp: new Date().toISOString()
    });

    throw new Error(`Email sending failed: ${error.message}`);
  }
}

// Function to send reminder emails (optional feature)
async function sendReminderEmails() {
  try {
    const reminderTime = new Date(Date.now() + 60 * 60 * 1000);

    const testsNeedingReminder = await SqlModels.ScheduledTest.findAll({
      where: {
        status: 'scheduled',
        reminderSent: false,
        scheduledDateTime: {
          [Op.gte]: new Date(),
          [Op.lte]: reminderTime
        }
      }
    });

    for (const test of testsNeedingReminder) {
      try {
        const mailOptions = {
          from: `"SkillMatrix Assessment" <${process.env.EMAIL_USER}>`,
          to: test.candidateEmail,
          subject: 'Reminder: Your Assessment Starts Soon',
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
              <h2 style="color: #f59e0b;">Assessment Reminder</h2>
              <p>This is a friendly reminder that your assessment is scheduled to start in approximately 1 hour.</p>
              
              <p><strong>Assessment Time:</strong> ${test.scheduledDateTime.toLocaleString()}</p>
              <p><strong>Candidate:</strong> ${test.candidateName}</p>
              
              <p>Please ensure you're ready and have:</p>
              <ul>
                <li>Stable internet connection</li>
                <li>Quiet environment</li>
                <li>Good lighting for video recording</li>
                <li>Camera and microphone access enabled</li>
              </ul>
              
              <p>You'll receive another email with the assessment link when it becomes available.</p>
            </div>
          `
        };

        await transporter.sendMail(mailOptions);

        await test.update({ reminderSent: true });

        console.log(`Sent reminder email to: ${test.candidateEmail}`);

      } catch (error) {
        console.error(`Failed to send reminder to ${test.candidateEmail}:`, error);
      }
    }

  } catch (error) {
    console.error('Error in sendReminderEmails:', error);
  }
}

// Combined scheduled test processor
async function processScheduledTests() {
  console.log('🔄 Processing scheduled tests...');

  try {
    await Promise.all([
      activateScheduledTests(),
      expireScheduledTests(),
      sendReminderEmails()
    ]);
  } catch (error) {
    console.error('Error in processScheduledTests:', error);
  }
}

// Set up scheduled processing (runs every 5 minutes)
setInterval(processScheduledTests, 5 * 60 * 1000);
processScheduledTests();

console.log('✅ Scheduled test automation system initialized');

// Post-offer follow-up cadence (+48h acceptance chaser, +7d/+14d resignation
// documents). Self-healing: see services/followUpService.js.
require('./services/followUpService').startFollowUpSweeper();

// Auto-notify the hiring manager when an AI interview clears the role's score
// threshold. Polls rather than hooking the interview pipeline — see
// services/managerAutoNotifyService.js for why.
require('./services/managerAutoNotifyService').startAutoNotifySweeper();

// ==============================
// ✅ END SCHEDULED TEST PROCESSING
// ==============================

setInterval(checkPendingScores, 3600000);
checkPendingScores();

// Helper function to analyze video files
async function analyzeVideoFile(file) {
  try {
    const form = new FormData();
    const fileStream = Readable.from(file.buffer);

    form.append('video', fileStream, {
      filename: file.originalname,
      contentType: file.mimetype,
      knownLength: file.size
    });

    const response = await axios.post(process.env.VIDEO_EVALUATION_API_URL, form, {
      headers: {
        ...form.getHeaders(),
        'Content-Length': form.getLengthSync()
      },
      maxBodyLength: Infinity,
    });

    if (!response.data?.emotion_results) {
      throw new Error('Invalid API response format - missing emotion_results');
    }

    // Return the parsed data structure
    return {
      emotion_results: response.data.emotion_results,
      video_score: response.data.video_score || 75.0
    };
  } catch (error) {
    console.error('Video analysis failed:', error);
    throw error;
  }
}
async function calculateAndStoreVideoScore(sessionId) {
  try {
    const recording = await SqlModels.Recording.findOne({
      where: { assessmentSessionId: sessionId }
    });

    if (!recording || !recording.videoAnalysis?.video_score) {
      console.error('No completed recording or video score found');
      return null;
    }

    const videoScore = recording.videoAnalysis.video_score;

    await SqlModels.TestResult.update(
      { videoScore },
      { where: { assessmentSessionId: sessionId } }
    );

    console.log(`✅ Saved video score: ${videoScore} for session: ${sessionId}`);
    return videoScore;
  } catch (error) {
    console.error('Error calculating video score:', error);
    return null;
  }
}

// Build a presigned (SAS) URL. Azure Blob has one globally-resolvable public
// hostname, so - unlike MinIO - no separate internal-vs-public endpoint is
// needed here; storageService handles that.
function presign(command, opts = {}) {
  return storageService.presignCommand(command, opts);
}

// Test Azure Blob Storage connection on startup
const testStorageConnection = async () => {
  try {
    console.log('🔧 Testing Azure Blob Storage connection...');
    console.log(`🪣 Container: ${storageService.containerName}`);
    await storageService.checkConnection();
    console.log('✅ Azure Blob Storage connection successful');
    return true;
  } catch (error) {
    console.error('❌ Azure Blob Storage connection failed:', {
      message: error.message,
      container: storageService.containerName
    });
    console.error('⚠️  Please check your Azure Storage configuration');
    return false;
  }
};

// Enhanced stream to buffer with timeout
async function streamToBuffer(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const timer = setTimeout(() => {
      stream.destroy();
      reject(new Error(`Stream timeout after ${process.env.WHISPER_TIMEOUT || 60000}ms`));
    }, process.env.WISPER_TIMEOUT || 60000);

    stream.on('data', chunk => chunks.push(chunk));
    stream.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
    stream.on('end', () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks));
    });
  });
}


async function uploadToS3(fileData, key, contentType) {
  try {
    const result = await storageService.upload(key, fileData, contentType);
    console.log(`✅ Blob Upload Success: ${key} to container ${storageService.containerName}`);
    return result;
  } catch (error) {
    console.error('Blob Upload Error:', {
      message: error.message,
      stack: error.stack,
      key,
      contentType,
      timestamp: new Date().toISOString()
    });
    throw error;
  }
}





// Add this new endpoint after the existing question generation endpoints
app.get('/api/recording/:id/play', async (req, res) => {
  try {
    const recording = await SqlModels.Recording.findByPk(req.params.id);
    if (!recording) {
      return res.status(404).json({ error: 'Recording not found' });
    }

    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: recording.videoPath
    });

    const url = await presign(command);
    res.json({ url });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get recording' });
  }
});

// Similar endpoint for screen recording and audio answers

// Endpoint to serve video recordings by key
app.get('/api/video/:videoKey', authenticateJWT, async (req, res) => {
  try {
    const { videoKey } = req.params;

    // Validate video key format - more flexible pattern
    if (!videoKey || !videoKey.match(/^session_[a-f0-9]+_(camera|screen)_[0-9]+\.webm$/)) {
      console.log('Invalid video key format:', videoKey);
      return res.status(400).json({ error: 'Invalid video key format' });
    }

    // Construct the full S3 key
    const s3Key = `video/${videoKey}`;

    // Generate signed URL
    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: s3Key
    });

    const url = await presign(command, { expiresIn: 3600 }); // 1 hour expiry

    res.json({ url });
  } catch (error) {
    console.error('Error serving video:', error);
    res.status(500).json({ error: 'Failed to serve video' });
  }
});

// Endpoint to serve screen recordings by key
app.get('/api/screen/:screenKey', authenticateJWT, async (req, res) => {
  try {
    const { screenKey } = req.params;

    // Validate screen key format - more flexible pattern
    if (!screenKey || !screenKey.match(/^session_[a-f0-9]+_(camera|screen)_[0-9]+\.webm$/)) {
      console.log('Invalid screen key format:', screenKey);
      return res.status(400).json({ error: 'Invalid screen key format' });
    }

    // Construct the full S3 key
    const s3Key = `video/${screenKey}`;

    // Generate signed URL
    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: s3Key
    });

    const url = await presign(command, { expiresIn: 3600 }); // 1 hour expiry

    res.json({ url });
  } catch (error) {
    console.error('Error serving screen recording:', error);
  }
});

// Endpoint to get video by video key


// Endpoint to download video by video key
app.get('/api/video/:videoKey/download', authenticateJWT, async (req, res) => {
  try {
    const { videoKey } = req.params;

    // Security check - ensure the video belongs to a recording associated with the user
    const userSessionIds = (await SqlModels.AssessmentSession.findAll({
      where: { userId: req.user.id },
      attributes: ['id']
    })).map(s => s.id);
    const recording = await SqlModels.Recording.findOne({
      where: {
        videoPath: { [Op.like]: `%${videoKey}` },
        assessmentSessionId: { [Op.in]: userSessionIds }
      }
    });

    if (!recording) {
      return res.status(404).json({ error: 'Video not found' });
    }

    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: recording.videoPath,
      ResponseContentDisposition: `attachment; filename="${videoKey}"`
    });

    const url = await presign(command, { expiresIn: 3600 }); // 1 hour expiration
    res.json({ url });
  } catch (error) {
    console.error('Error downloading video:', error);
    res.status(500).json({ error: 'Failed to download video' });
  }
});

// Endpoint to get screen recording by screen key
// Endpoint to download screen recording by screen key
app.get('/api/screen/:screenKey/download', authenticateJWT, async (req, res) => {
  try {
    const { screenKey } = req.params;

    // Security check - ensure the screen recording belongs to a recording associated with the user
    const userSessionIds2 = (await SqlModels.AssessmentSession.findAll({
      where: { userId: req.user.id },
      attributes: ['id']
    })).map(s => s.id);
    const recording = await SqlModels.Recording.findOne({
      where: {
        screenPath: { [Op.like]: `%${screenKey}` },
        assessmentSessionId: { [Op.in]: userSessionIds2 }
      }
    });

    if (!recording) {
      return res.status(404).json({ error: 'Screen recording not found' });
    }

    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: recording.screenPath,
      ResponseContentDisposition: `attachment; filename="${screenKey}"`
    });

    const url = await presign(command, { expiresIn: 3600 }); // 1 hour expiration
    res.json({ url });
  } catch (error) {
    console.error('Error downloading screen recording:', error);
    res.status(500).json({ error: 'Failed to download screen recording' });
  }
});

// Endpoint to get audio by audio key
app.get('/api/audio/:audioKey', authenticateJWT, async (req, res) => {
  try {
    const { audioKey } = req.params;

    // Security check - ensure the audio belongs to a voice answer associated with the user
    const userSessionIds3 = (await SqlModels.AssessmentSession.findAll({
      where: { userId: req.user.id },
      attributes: ['id']
    })).map(s => s.id);
    const voiceAnswer = await SqlModels.VoiceAnswer.findOne({
      where: {
        audioPath: { [Op.like]: `%${audioKey}` },
        assessmentSessionId: { [Op.in]: userSessionIds3 }
      }
    });

    if (!voiceAnswer) {
      return res.status(404).json({ error: 'Audio not found' });
    }

    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: voiceAnswer.audioPath
    });

    const url = await presign(command, { expiresIn: 3600 }); // 1 hour expiration
    res.json({ url });
  } catch (error) {
    console.error('Error retrieving audio:', error);
    res.status(500).json({ error: 'Failed to retrieve audio' });
  }
});

// Endpoint to download audio by audio key
app.get('/api/audio/:audioKey/download', authenticateJWT, async (req, res) => {
  try {
    const { audioKey } = req.params;

    // Security check - ensure the audio belongs to a voice answer associated with the user
    const userSessionIds4 = (await SqlModels.AssessmentSession.findAll({
      where: { userId: req.user.id },
      attributes: ['id']
    })).map(s => s.id);
    const voiceAnswer = await SqlModels.VoiceAnswer.findOne({
      where: {
        audioPath: { [Op.like]: `%${audioKey}` },
        assessmentSessionId: { [Op.in]: userSessionIds4 }
      }
    });

    if (!voiceAnswer) {
      return res.status(404).json({ error: 'Audio not found' });
    }

    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: voiceAnswer.audioPath,
      ResponseContentDisposition: `attachment; filename="${audioKey}"`
    });

    const url = await presign(command, { expiresIn: 3600 }); // 1 hour expiration
    res.json({ url });
  } catch (error) {
    console.error('Error downloading audio:', error);
    res.status(500).json({ error: 'Failed to download audio' });
  }
});

// Fetch Test Results
// Updated test-results endpoint
app.get('/api/test-results', authenticateJWT, async (req, res) => {
  try {
    const where = {};
    if (!req.user.isAdmin) {
      where.userId = req.user.id;
    }

    const testScores = await SqlModels.TestResult.findAll({
      where,
      include: [{ model: SqlModels.AssessmentSession }],
      order: [['createdAt', 'DESC']]
    });
    res.status(200).json(testScores);
  } catch (error) {
    console.error('Error fetching test results:', error);
    res.status(500).json({ error: 'Failed to fetch test results.' });
  }
});


// Start voice assessment phase


app.get('/api/recording/:id/analysis', async (req, res) => {
  try {
    const recording = await SqlModels.Recording.findByPk(req.params.id);
    if (!recording) {
      return res.status(404).json({ error: 'Recording not found' });
    }
    res.json(recording.videoAnalysis);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get analysis' });
  }
});

app.get('/api/voice-answer/:id/analysis', async (req, res) => {
  try {
    const answer = await SqlModels.VoiceAnswer.findByPk(req.params.id);
    if (!answer) {
      return res.status(404).json({ error: 'Answer not found' });
    }
    res.json(answer.audioAnalysis);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get analysis' });
  }
});




async function processAssessmentCompletion(sessionId, userId) {
  try {
    // 1. Atomic status check and update
    const session = await SqlModels.AssessmentSession.findOne({
      where: {
        id: sessionId,
        reportStatus: { [Op.in]: ['pending', 'failed'] }
      }
    });

    if (!session) {
      console.log('Report already being processed or completed for session:', sessionId);
      return;
    }

    session.reportStatus = 'processing';
    await session.save();

    // 2. Generate report (existing logic)
    await calculateAndStoreScores(sessionId);
    const report = await generateAssessmentReport(sessionId, userId);

    // 3. Mark as completed
    await SqlModels.AssessmentSession.update({
      reportStatus: 'completed',
      reportGeneratedAt: new Date()
    }, { where: { id: sessionId } });

    console.log('Successfully processed assessment:', sessionId);

    // 4. AUTO-GENERATE MERGED PDF
    // Trigger merged PDF generation automatically after report completion
    try {
      console.log(`🔄 [AUTO MERGED PDF] Automatically generating merged PDF for session: ${sessionId}`);

      // Generate merged PDF in background (don't block the response)
      generateMergedPDF(sessionId, userId).then((mergedResult) => {
        if (mergedResult.success) {
          console.log(`✅ [AUTO MERGED PDF] Successfully generated merged PDF: ${mergedResult.mergedDocumentId}`);
        } else {
          console.log(`ℹ️ [AUTO MERGED PDF] Merged PDF already existed: ${mergedResult.mergedDocumentId}`);
        }
      }).catch((mergedError) => {
        console.error(`❌ [AUTO MERGED PDF] Failed to auto-generate merged PDF for session ${sessionId}:`, mergedError.message);
        // Don't throw - this shouldn't fail the main report process
      });

    } catch (autoMergeError) {
      console.error(`❌ [AUTO MERGED PDF] Error in auto-merge trigger for session ${sessionId}:`, autoMergeError.message);
      // Don't throw - this shouldn't fail the main report process
    }

    return report;
  } catch (error) {
    // 4. Handle failures
    await SqlModels.AssessmentSession.update({
      reportStatus: 'failed'
    }, { where: { id: sessionId } });
    console.error('Failed to process assessment:', error);
    throw error;
  }
}
async function sendReportToHR(sessionId, userId, s3Key) {
  try {
    // Get session and user details
    const [session, user] = await Promise.all([
      SqlModels.AssessmentSession.findByPk(sessionId),
      SqlUser.findByPk(userId)
    ]);

    if (!session || !user) {
      throw new Error('Session or user not found');
    }

    // Generate signed URL for report
    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: s3Key
    });
    const downloadUrl = await presign(command, { expiresIn: 604800 }); // 7 days

    // Send email
    const mailOptions = {
      from: `"SkillMatrix Reports" <${process.env.EMAIL_USER}>`,
      to: user.email,
      subject: `Assessment Report for ${session.candidateEmail} - ${session.jobTitle}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #2563eb;">Assessment Report Ready</h2>
          <p>The assessment report for candidate <strong>${session.candidateEmail}</strong> is now available.</p>
          <p>Position: <strong>${session.jobTitle}</strong></p>
          
          <div style="text-align: center; margin: 20px 0;">
            <a href="${downloadUrl}" 
               style="background-color: #2563eb; color: white; padding: 10px 20px; 
                      text-decoration: none; border-radius: 5px; display: inline-block;">
              Download Full Report
            </a>
          </div>
          
          <p style="color: #6b7280; font-size: 12px;">
            This report contains confidential assessment data. Please handle appropriately.
          </p>
        </div>
      `
    };

    await transporter.sendMail(mailOptions);
  } catch (error) {
    console.error('Error sending report to HR:', error);
    throw error;
  }
}

// File upload endpoint (supports both camera and screen recordings)
// File upload endpoint (supports both camera and screen recordings)
// Stream-based upload endpoint for recordings
app.post("/upload", upload.fields([{ name: "cameraFile" }, { name: "screenFile" }]), async (req, res) => {
  console.log("📥 File upload request received");

  try {
    if (!req.files || !req.files.cameraFile || !req.files.screenFile) {
      return res.status(400).json({ error: "Both camera and screen files are required" });
    }

    const { assessmentToken } = req.body;
    const session = await SqlModels.AssessmentSession.findOne({
      where: { testLink: `${process.env.FRONTEND_URL}/assessment/${assessmentToken}` }
    });

    if (!session) {
      return res.status(404).json({ error: 'Assessment session not found' });
    }

    // 1. Create recording with "processing" status
    const recording = await SqlModels.Recording.create({
      filename: req.files.cameraFile[0].originalname,
      assessmentSessionId: session.id,
      videoAnalysis: {
        status: 'processing',
        startedAt: new Date()
      }
    });
    session.recordingId = recording.id;
    await session.save();

    // 2. Process videos
    try {
      // Generate S3 keys first
      const timestamp = Date.now();
      const cameraKey = `video/session_${recording.id}_camera_${timestamp}.webm`;
      const screenKey = `video/session_${recording.id}_screen_${timestamp}.webm`;

      // Process camera video and upload to S3 in parallel
      const [videoAnalysis] = await Promise.all([
        analyzeVideoFile(req.files.cameraFile[0]),
        uploadToS3(Readable.from(req.files.cameraFile[0].buffer), cameraKey, 'video/webm'),
        uploadToS3(Readable.from(req.files.screenFile[0].buffer), screenKey, 'video/webm')
      ]);

      console.log("Video Analysis Results:", videoAnalysis);

      // Update recording with all results
      await SqlModels.Recording.update({
        videoPath: cameraKey,
        screenPath: screenKey,
        videoAnalysis: {
          emotions: videoAnalysis.emotion_results,
          video_score: videoAnalysis.video_score,
          status: 'completed',
          completedAt: new Date()
        }
      }, { where: { id: recording.id } });

      // Verify the data was saved
      const dbRecording = await SqlModels.Recording.findByPk(recording.id);
      console.log("Database Verification:", {
        emotions: dbRecording.videoAnalysis?.emotions,
        video_score: dbRecording.videoAnalysis?.video_score,
        status: dbRecording.videoAnalysis?.status
      });

      // Calculate scores
      await calculateAndStoreVideoScore(session.id);
      await calculateAndStoreScores(session.id);

      res.status(200).json({
        success: true,
        recordingId: recording.id,
        message: "Processing completed successfully",
        videoScore: videoAnalysis.video_score
      });

    } catch (processingError) {
      console.error('Video processing failed:', processingError);
      await SqlModels.Recording.update({
        videoAnalysis: {
          status: 'failed',
          error: processingError.message,
          completedAt: new Date()
        }
      }, { where: { id: recording.id } });
      res.status(500).json({
        success: false,
        error: "Video processing failed",
        details: processingError.message
      });
    }

  } catch (err) {
    console.error("Upload error:", err);
    res.status(500).json({
      success: false,
      error: "File processing failed",
      details: process.env.NODE_ENV === 'development' ? err.message : undefined
    });
  }
});

// Get all voice answers for a specific assessment session



/*----------------------------------------------------------------------------------------------------------------------------------------------------    */



/*login functionalities*/

// Routes

// Register a new user

const blockedDomains = process.env.BLOCKED_DOMAINS ? process.env.BLOCKED_DOMAINS.split(',') : [];



// Admin dashboard (protected route)
app.get('/admin', authenticateJWT, isAdmin, async (req, res) => {
  try {
    const users = await SqlUser.findAll({ attributes: { exclude: ['password'] } });
    res.status(200).json({ users });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Server error.' });
  }
});
app.put('/admin/update-subscription/:userId', authenticateJWT, isAdmin, async (req, res) => {
  try {
    const { plan, months } = req.body;
    const userId = req.params.userId;
    const now = new Date();

    const updateData = {
      subscriptionPlan: plan,
      subscriptionStartedAt: now,
      subscriptionIsActive: true,
      usageJdUploads: 0,
      usageResumeUploads: 0,
      usageAssessments: 0
    };

    switch (plan) {
      case 'trial':
        updateData.subscriptionExpiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
        updateData.subscriptionLimitsJdUploads = 1;
        updateData.subscriptionLimitsResumeUploads = 5;
        updateData.subscriptionLimitsAssessments = 1;
        break;

      case 'free':
        updateData.subscriptionExpiresAt = null; // Never expires
        updateData.subscriptionLimitsJdUploads = 10;
        updateData.subscriptionLimitsResumeUploads = 50;
        updateData.subscriptionLimitsAssessments = 5;
        break;

      case 'paid':
        if (!months) return res.status(400).json({ error: 'Months required' });
        updateData.subscriptionExpiresAt = new Date(now.getTime() + months * 30 * 24 * 60 * 60 * 1000);
        updateData.subscriptionLimitsJdUploads = null;
        updateData.subscriptionLimitsResumeUploads = null;
        updateData.subscriptionLimitsAssessments = null;
        break;
    }

    await SqlUser.update(updateData, { where: { id: userId } });
    const user = await SqlUser.findByPk(userId);

    res.status(200).json({ success: true, user });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to update subscription',
      error: error.message
    });
  }
});
// Admin approve user endpoint
app.post('/admin/approve-user/:userId', authenticateJWT, isAdmin, async (req, res) => {
  try {
    const user = await SqlUser.findByPk(req.params.userId);
    if (!user) return res.status(404).json({ message: 'User not found.' });
    await user.update({
      isApproved: true,
      subscriptionPlan: 'trial',
      subscriptionStartedAt: new Date(),
      subscriptionExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      subscriptionIsActive: true
    });

    try {
      await transporter.sendMail({
        from: process.env.EMAIL_USER,
        to: user.email,
        subject: 'Your Account Has Been Approved - SkillMatrix AI',
        html: `
          <p>Dear ${user.fullName},</p>
          <p>Your account has been approved by the admin team. You can now login and start using SkillMatrix AI.</p>
          <p>You have a 1-day trial period. After that, please contact the admin to extend your access.</p>
          <a href="${process.env.FRONTEND_URL}/login">Login Now</a>
          <p>Thank you for choosing SkillMatrix AI!</p>
        `
      });
    } catch (emailError) {
      console.error('Approval email send failed:', emailError);
    }

    res.status(200).json({
      message: 'User approved successfully.',
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName
      }
    });
  } catch (error) {
    console.error('Approval error:', error);
    res.status(500).json({ message: 'Failed to approve user.' });
  }
});

// Get pending users for admin
app.get('/admin/pending-users', authenticateJWT, isAdmin, async (req, res) => {
  try {
    const users = await SqlUser.findAll({
      where: { isEmailVerified: true, isApproved: false, isAdmin: false },
      attributes: { exclude: ['password'] }
    });

    res.status(200).json(users);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Failed to fetch pending users.' });
  }
});

// Admin Dashboard Routes
app.get('/admin/dashboard', authenticateJWT, isAdmin, async (req, res) => {
  try {
    const users = await SqlUser.findAll({ attributes: { exclude: ['password'] } });
    const pendingUsers = await SqlUser.findAll({
      where: { isEmailVerified: true, isApproved: false, isAdmin: false },
      attributes: { exclude: ['password'] }
    });

    const stats = {
      totalUsers: users.length,
      pendingApproval: pendingUsers.length,
      activeUsers: users.filter(u => u.isApproved).length,
      adminUsers: users.filter(u => u.isAdmin).length
    };

    res.status(200).json({
      success: true,
      users,
      pendingUsers,
      stats
    });
  } catch (error) {
    console.error('Admin dashboard error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to load admin dashboard data'
    });
  }
});

// Get user by ID
app.get('/admin/users/:id', authenticateJWT, isAdmin, async (req, res) => {
  try {
    const user = await SqlUser.findByPk(req.params.id, { attributes: { exclude: ['password'] } });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }
    res.status(200).json({
      success: true,
      user
    });
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get user'
    });
  }
});

// Update user details
app.put('/admin/update-user/:userId', authenticateJWT, isAdmin, async (req, res) => {
  const { userId } = req.params;
    const { fullName, email, mobileNumber, companyName, designation, trialEnd, isUnlimited } = req.body;

    try {
      const user = await SqlUser.findByPk(userId);
      if (!user) return res.status(404).json({ message: 'User not found.' });

      if (fullName) user.fullName = fullName;
      if (email) user.email = email;
      if (mobileNumber) user.mobileNumber = mobileNumber;
      if (companyName) user.companyName = companyName;
      if (designation) user.designation = designation;
      if (trialEnd) user.subscriptionExpiresAt = trialEnd;
      if (isUnlimited !== undefined) user.subscriptionIsActive = isUnlimited;

      await user.save();
      const out = user.toJSON();
      delete out.password;
      res.status(200).json({ message: 'User updated successfully.', user: out });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Server error.' });
  }
});

// Delete user
app.delete('/admin/delete-user/:userId', authenticateJWT, isAdmin, async (req, res) => {
  const { userId } = req.params;

  try {
    const user = await SqlUser.findByPk(userId);
    if (!user) return res.status(404).json({ message: 'User not found.' });
    await user.destroy();

    res.status(200).json({ message: 'User deleted successfully.' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Server error.' });
  }
});

// Extend trial period
app.put('/admin/extend-trial/:userId', authenticateJWT, isAdmin, async (req, res) => {
  const { userId } = req.params;
  const { days } = req.body;

  try {
    const user = await SqlUser.findByPk(userId);
    if (!user) return res.status(404).json({ message: 'User not found.' });

    const newExpiry = new Date(user.subscriptionExpiresAt || new Date());
    newExpiry.setDate(newExpiry.getDate() + days); // Extend trial by 'days'
    user.subscriptionExpiresAt = newExpiry;

    await user.save();
    res.status(200).json({ message: 'Trial extended successfully.', user });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Server error.' });
  }
});
// Register
app.post('/jobportal/register', async (req, res) => {
  const { name, email, password } = req.body;
  const blocked = ['gmail.com', 'yahoo.com', 'hotmail.com'];
  const domain = email.split('@')[1];
  if (blocked.includes(domain)) {
    return res.status(400).json({ message: 'Only company emails allowed.' });
  }
  const existing = await SqlModels.JobPoster.findOne({ where: { email } });
  if (existing) return res.status(400).json({ message: 'Email already registered.' });

  const hashedPassword = await bcrypt.hash(password, 10);
  const newUser = await SqlModels.JobPoster.create({ name, email, password: hashedPassword });

  const token = jwt.sign({ id: newUser.id }, JWT_SECRET, { expiresIn: '1h' });
  const verifyLink = `${process.env.BACKEND_URL}/jobportal/verify?token=${token}`;

  await transporter.sendMail({
    to: email,
    from: `"SkillMatrix Jobs" <${process.env.EMAIL_USER}>`,
    subject: 'Verify your email for Job Posting',
    html: `<p>Please verify your email: <a href="${verifyLink}">Verify Now</a></p>`
  });
  res.status(200).json({ message: 'Verification email sent.' });
});

// Verify
app.get('/jobportal/verify', async (req, res) => {
  try {
    const { token } = req.query;
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await SqlModels.JobPoster.findByPk(decoded.id);
    if (!user) return res.render('verifyError', { errorMessage: 'Invalid user.' });
    user.isVerified = true;
    await user.save();
    res.render('verifySuccess');
  } catch (e) {
    res.render('verifyError', { errorMessage: 'Invalid or expired token.' });
  }
});

// Login
app.post('/jobportal/login', async (req, res) => {
  const { email, password } = req.body;
  const user = await SqlModels.JobPoster.findOne({ where: { email } });
  if (!user) return res.status(400).json({ message: 'Invalid credentials.' });
  if (!user.isVerified) return res.status(400).json({ message: 'Please verify your email.' });

  const valid = await bcrypt.compare(password, user.password);
  if (!valid) return res.status(400).json({ message: 'Invalid credentials.' });
  const token = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET);

  res.cookie('jobToken', token, {
    httpOnly: true,
    sameSite: 'Strict',
    secure: process.env.NODE_ENV === 'production'
  });
  res.status(200).json({ message: 'Login successful' });
});
// Get job by publicId
app.get('/public/job/:publicId', async (req, res) => {
  try {
    const job = await SqlModels.JobPost.findOne({
      where: { publicId: req.params.publicId },
      include: [{ model: SqlModels.JobPoster, attributes: ['name', 'email'] }]
    });

    if (!job) {
      return res.status(404).json({ error: 'Job not found' });
    }

    res.json(job);
  } catch (error) {
    console.error('Error fetching public job:', error);
    res.status(500).json({ error: 'Failed to fetch job details' });
  }
});
// ✅ Job Posting Route
app.post('/jobportal/post', authenticateJobPoster, upload.single('jobDescription'), async (req, res) => {
  try {
    console.log('Received data:', req.body); // Add this for debugging
    const {
      title,
      companyName, // NEW FIELD
      location,
      experience,
      jobType,
      department,
      skillsRequired,
      salaryRange,
      descriptionText
    } = req.body;

    let s3Key = '';
    const file = req.file;

    if (file) {
      const safeTitle = title.replace(/\s+/g, '_');
      const fileName = `JD_${safeTitle}_${Date.now()}_${uuidv4()}${path.extname(file.originalname)}`;
      const folderPrefix = process.env.JD_FOLDER || 'jobposting-jd-files';
      const key = `${folderPrefix}/${fileName}`;
      const result = await uploadToS3(file.buffer, key, file.mimetype);
      s3Key = result?.Key || key;
    }

    const job = await SqlModels.JobPost.create({
      title,
      companyName,
      location,
      experience,
      jobType,
      department,
      skillsRequired: skillsRequired?.split(',').map(skill => skill.trim()) || [],
      salaryRange,
      descriptionText,
      jobDescriptionFile: s3Key,
      postedById: req.user.id
    });

    return res.status(201).json({ message: 'Job posted successfully!', jobId: job.id });
  } catch (err) {
    console.error('Error in Job Posting:', err);
    return res.status(500).json({ message: 'Failed to post job' });
  }
});

// ✅ View JD File via Signed URL
// Updated view-jd endpoint to handle resume downloads

app.get('/jobportal/myjobs', authenticateJobPoster, async (req, res) => {
  try {
    const jobs = await SqlModels.JobPost.findAll({
      where: { postedById: req.user.id },
      order: [['createdAt', 'DESC']],
      include: [{ model: SqlModels.Application }],
    });
    const jobsJson = jobs.map((j) => {
      const o = j.toJSON();
      o.applications = o.Applications || [];
      delete o.Applications;
      return o;
    });
    res.status(200).json({ jobs: jobsJson });
  } catch (err) {
    res.status(500).json({ message: 'Failed to fetch jobs' });
  }
});

// ✅ NEW ENDPOINT: JobPoster Profile Fetch
app.get('/jobportal/profile', authenticateJobPoster, async (req, res) => {
  try {
    const jobPoster = await SqlModels.JobPoster.findByPk(req.user.id, { attributes: { exclude: ['password'] } });
    if (!jobPoster) return res.status(404).json({ message: 'Job poster not found' });
    res.status(200).json({ user: jobPoster });
  } catch (err) {
    console.error('Error fetching job poster profile:', err);
    res.status(500).json({ message: 'Failed to fetch profile' });
  }
});

// Generate public URL (add after job posting)
app.post('/jobportal/generate-public-url/:jobId', authenticateJobPoster, async (req, res) => {
  try {
    const job = await SqlModels.JobPost.findByPk(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Job not found' });

    job.publicId = `job-${uuidv4().split('-')[0]}`;
    await job.save();

    res.json({
      publicUrl: `${process.env.FRONTEND_URL}/jobs/${job.publicId}`
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to generate URL' });
  }
});
// Public JD View Endpoint
// Public JD View Endpoint
app.get('/public/view-jd/:jobId', async (req, res) => {
  try {
    const job = await SqlModels.JobPost.findByPk(req.params.jobId);
    if (!job || !job.jobDescriptionFile) {
      return res.status(404).json({ error: 'Job description file not found' });
    }

    const filename = `JobDescription_${job.title.replace(/\s+/g, '_')}${path.extname(job.jobDescriptionFile)}`;
    const signedUrl = await getSignedUrlForS3(job.jobDescriptionFile);

    res.status(200).json({
      success: true,
      url: signedUrl,
      filename
    });
  } catch (error) {
    console.error('Error viewing JD file:', error);
    res.status(500).json({ error: 'Failed to generate file URL' });
  }
});

// HR JD View Endpoint (authenticated)
app.get('/jobportal/view-jd/:jobId', authenticateJobPoster, async (req, res) => {
  try {
    const job = await SqlModels.JobPost.findByPk(req.params.jobId);
    if (!job || !job.jobDescriptionFile) {
      return res.status(404).json({ error: 'Job description file not found' });
    }

    const filename = `JobDescription_${job.title.replace(/\s+/g, '_')}${path.extname(job.jobDescriptionFile)}`;
    const signedUrl = await getSignedUrlForS3(job.jobDescriptionFile);

    res.status(200).json({
      success: true,
      url: signedUrl,
      filename
    });
  } catch (error) {
    console.error('Error viewing JD file:', error);
    res.status(500).json({ error: 'Failed to generate file URL' });
  }
});

// Resume View Endpoint
app.get('/jobportal/view-resume/:applicationId', authenticateJobPoster, async (req, res) => {
  try {
    const application = await SqlModels.Application.findByPk(req.params.applicationId);
    if (!application || !application.resumeFile) {
      return res.status(404).json({ error: 'Resume not found' });
    }

    const filename = `Resume_${application.candidateName.replace(/\s+/g, '_')}${path.extname(application.resumeFile)}`;
    const signedUrl = await getSignedUrlForS3(application.resumeFile);

    res.status(200).json({
      success: true,
      url: signedUrl,
      filename
    });
  } catch (error) {
    console.error('Error viewing resume:', error);
    res.status(500).json({ error: 'Failed to generate resume URL' });
  }
});
const downloadResume = async (applicationId, candidateName) => {
  try {
    const res = await axiosInstance.get(`/jobportal/view-resume/${applicationId}`, {
      headers: { Authorization: `Bearer ${sessionStorage.getItem('jobToken')}` }
    });

    if (res.data?.url) {
      const link = document.createElement('a');
      link.href = res.data.url;
      link.download = `${candidateName.replace(/\s+/g, '_')}_Resume${path.extname(res.data.filename)}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
  } catch (err) {
    toast.error('Failed to download resume');
    console.error(err);
  }
};



// Runs a public job applicant's resume through the same resume<->JD matching
// pipeline the dashboard upload flow uses, so the applicant also surfaces in
// "All Candidates" (with a match score + role) instead of living only in the
// Job Portal. Fire-and-forget: matching can take many seconds and must never
// block the applicant's submit response.
async function syncApplicationToDashboard({ job, resumeBuffer, resumeName, resumeMime }) {
  try {
    if (!resumeBuffer || !resumeBuffer.length) return;

    // 1. Resolve which dashboard owns this. A JobPoster is keyed to a User by
    //    email (see getOrCreateJobPoster), so the candidate lands in the right
    //    recruiter's list.
    const poster = await SqlModels.JobPoster.findByPk(job.postedById);
    if (!poster) return;
    const owner = await SqlModels.User.findOne({ where: { email: poster.email } });
    if (!owner) {
      console.warn(`[apply-match] No dashboard user for poster ${poster.email}; skipping.`);
      return;
    }

    // 2. The matcher needs a JD file. Prefer the uploaded JD; otherwise build a
    //    PDF from the stored description text.
    let jdKey = job.jobDescriptionFile || null;
    let jdBuffer;
    let jdName;
    if (job.jobDescriptionFile) {
      const { stream } = await getS3ReadStream(job.jobDescriptionFile);
      jdBuffer = await streamToBuffer(stream);
      jdName = `JD_${(job.title || 'job').replace(/\s+/g, '_')}${path.extname(job.jobDescriptionFile) || '.pdf'}`;
    } else if (job.descriptionText && job.descriptionText.trim()) {
      jdBuffer = await buildTextPdf(job.descriptionText, `${job.title || 'job'}.pdf`);
      jdName = `${(job.title || 'job').replace(/\s+/g, '_')}.pdf`;
    } else {
      console.warn(`[apply-match] Job ${job.id} has no JD file or text; cannot match.`);
      return;
    }

    // 3. Dedup: this resume<->JD pair may already be scored.
    const resumeHash = calculateHash(resumeBuffer);
    const jdHash = calculateHash(jdBuffer);
    const combinedHash = `${resumeHash}-${jdHash}`;
    if (await SqlModels.ApiResponse.findOne({ where: { hash: combinedHash } })) return;

    // 4. Resolve/store Resume + JobDescription rows (ApiResponse FKs are NOT NULL).
    let resumeDoc = await SqlModels.Resume.findOne({ where: { hash: resumeHash } });
    if (!resumeDoc) {
      const key = `resumes/${Date.now()}_${resumeName}`;
      await uploadToS3(resumeBuffer, key, resumeMime || 'application/pdf');
      resumeDoc = await SqlModels.Resume.create({
        title: resumeName, s3Key: key, filename: resumeName, hash: resumeHash, userId: owner.id,
      });
    }
    let jdDoc = await SqlModels.JobDescription.findOne({ where: { hash: jdHash } });
    if (!jdDoc) {
      if (!jdKey) {
        jdKey = `job_descriptions/${Date.now()}_${jdName}`;
        await uploadToS3(jdBuffer, jdKey, 'application/pdf');
      }
      jdDoc = await SqlModels.JobDescription.create({
        title: job.title || jdName, s3Key: jdKey, filename: jdName, hash: jdHash,
        userId: owner.id, descriptionText: job.descriptionText || null,
      });
    }

    // 5. Run the matcher (same service /api submit uses).
    const fd = new FormData();
    fd.append('resumes', resumeBuffer, resumeName);
    fd.append('job_description', jdBuffer, jdName);
    const r = await axios.post(process.env.RESUME_JD_MATCHING, fd, { headers: fd.getHeaders(), timeout: 300000 });
    const entry = r.data?.['POST Response']?.[0];
    if (!entry) {
      console.warn(`[apply-match] Matcher returned no result for application to job ${job.id}.`);
      return;
    }

    // 6. Persist as an ApiResponse -> now visible in /dashboard/candidates.
    const saved = await SqlModels.ApiResponse.create({
      resumeId: resumeDoc.id, jobDescriptionId: jdDoc.id, userId: owner.id,
      matchingResult: [entry], hash: combinedHash,
    });
    if (typeof io !== 'undefined' && io && io.emit) io.emit('apiResponseUpdated', saved);
    console.log(`[apply-match] Application to "${job.title}" added to dashboard for ${owner.email}.`);
  } catch (err) {
    console.error('[apply-match] Failed to sync application to dashboard:', err.message);
  }
}

// Candidate application
app.post('/public/apply/:jobId', upload.single('resume'), async (req, res) => {
  try {
    const job = await SqlModels.JobPost.findByPk(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Job not found' });

    let resumeKey = '';
    if (req.file) {
      const fileName = `resume_${Date.now()}_${req.file.originalname}`;
      resumeKey = `applications/${fileName}`;
      await uploadToS3(req.file.buffer, resumeKey, req.file.mimetype);
    }

    const application = await SqlModels.Application.create({
      jobId: job.id,
      candidateName: req.body.name,
      candidateEmail: req.body.email,
      candidatePhone: req.body.phone,
      resumeFile: resumeKey
    });

    // Also surface this applicant in the dashboard "All Candidates" view by
    // scoring their resume against the job. Fire-and-forget so the applicant's
    // response isn't blocked on a multi-second match.
    if (req.file && req.file.buffer) {
      const resumeBuffer = req.file.buffer;
      const resumeName = req.file.originalname;
      const resumeMime = req.file.mimetype;
      setImmediate(() => {
        syncApplicationToDashboard({ job, resumeBuffer, resumeName, resumeMime })
          .catch((err) => console.error('[apply-match] background error:', err.message));
      });
    }

    // TODO: Send email notification to HR
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Application failed' });
  }
});

// Get applications for HR
app.get('/jobportal/applications/:jobId', authenticateJobPoster, async (req, res) => {
  try {
    const applications = await SqlModels.Application.findAll({ where: { jobId: req.params.jobId } });
    res.json(applications);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch applications' });
  }
});


// Admin related JobPost detail access 
// Get all job posters (HR users)
app.get('/admin/jobposters', authenticateJWT, isAdmin, async (req, res) => {
  try {
    const posters = await SqlModels.JobPoster.findAll();
    const postersWithCount = await Promise.all(posters.map(async poster => {
      const count = await SqlModels.JobPost.count({ where: { postedById: poster.id } });
      return { ...poster.toJSON(), jobCount: count };
    }));
    res.json(postersWithCount);
  } catch (err) {
    res.status(500).json({ message: 'Failed to fetch job posters' });
  }
});

// Get jobs by HR user (admin version)
app.get('/jobportal/admin/jobs/:hrId', authenticateJWT, isAdmin, async (req, res) => {
  try {
    const jobs = await SqlModels.JobPost.findAll({ where: { postedById: req.params.hrId } });
    res.json(jobs);
  } catch (err) {
    res.status(500).json({ message: 'Failed to fetch jobs' });
  }
});

// Get applications for job (admin version)
app.get('/jobportal/admin/applications/:jobId', authenticateJWT, isAdmin, async (req, res) => {
  try {
    const applications = await SqlModels.Application.findAll({ where: { jobId: req.params.jobId } });
    res.json(applications);
  } catch (err) {
    res.status(500).json({ message: 'Failed to fetch applications' });
  }
});

// ==============================
// ✅ JOB POST SUBMISSION
// ==============================



// ==========================
// Save admin details on startup

// Save admin details on startup (Azure SQL / Sequelize)
const { sequelize: sqlSequelize } = require('./models/sequelize');

const saveAdmin = async () => {
  try {
    await sqlSequelize.authenticate();
    const adminEmail = process.env.ADMIN_EMAIL || 'skillmatrixai@gmail.com';
    const adminPassword = process.env.ADMIN_PASSWORD || 'admin@123';

    const adminData = {
      fullName: process.env.ADMIN_FULLNAME || 'Admin User',
      email: adminEmail,
      password: await bcrypt.hash(adminPassword, 10),
      mobileNumber: process.env.ADMIN_MOBILE || '0000000000',
      companyName: process.env.ADMIN_COMPANY || 'SkillMatrix AI',
      designation: process.env.ADMIN_DESIGNATION || 'Admin',
      isEmailVerified: true,
      isAdmin: true,
      isApproved: true,
      subscriptionPlan: 'admin',
      subscriptionIsActive: true,
      subscriptionStartedAt: new Date(),
    };

    const [admin, created] = await SqlUser.findOrCreate({
      where: { email: adminEmail },
      defaults: adminData,
    });
    if (!created) {
      await admin.update(adminData);
      console.log('Admin user updated');
    } else {
      console.log('Admin user created');
    }
  } catch (error) {
    console.error('Failed to setup admin user:', error);
  }
};

// ==============================
// 🔧 DEBUG ENDPOINTS FOR SCHEDULED TESTS
// ==============================

// Manual trigger for scheduled test processing
app.post('/api/debug/trigger-scheduled-processing', async (req, res) => {
  try {
    console.log('🔧 Manual trigger: Processing scheduled tests...');

    // Run the processing function manually
    await processScheduledTests();

    res.json({ success: true, message: 'Scheduled test processing triggered' });
  } catch (error) {
    console.error('Manual processing error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Get scheduled test details with recordings and voice answers
app.get('/api/scheduled-tests/:id/details', authenticateJWT, async (req, res) => {
  try {
    const test = await SqlModels.ScheduledTest.findByPk(req.params.id, {
      include: [
        { model: SqlModels.Resume },
        { model: SqlModels.JobDescription }
      ]
    });

    if (!test) {
      return res.status(404).json({ error: 'Test not found' });
    }

    // Security check - ensure the test belongs to the authenticated user
    if (test.userId !== req.user.id && !req.user.isAdmin) {
      return res.status(403).json({ error: 'Access denied' });
    }

    // Populate assessment session with recording and voice answers
    let session = null;
    if (test.assessmentSessionId) {
      session = await SqlModels.AssessmentSession.findByPk(test.assessmentSessionId, {
        include: [
          { model: SqlModels.Recording, as: 'recording', attributes: ['videoPath', 'screenPath', 'videoAnalysis'] },
          { model: SqlModels.VoiceAnswer, as: 'voiceAnswers' }
        ]
      });

      // Debug logging
      console.log('Assessment Session Details:', {
        id: session.id,
        voiceAnswersCount: session.voiceAnswers ? session.voiceAnswers.length : 0,
        voiceAnswers: session.voiceAnswers
      });
    }

    // Get test results
    const testResult = session ? await SqlModels.TestResult.findOne({
      where: { assessmentSessionId: session.id }
    }) : null;

    // Prepare response data
    const responseData = {
      success: true,
      data: {
        _id: test._id,
        candidateName: test.candidateName,
        candidateEmail: test.candidateEmail,
        scheduledDateTime: test.scheduledDateTime,
        activatedAt: test.activatedAt,
        completedAt: test.completedAt,
        expiresAt: test.expiresAt,
        testStatus: test.status,
        questionsGenerated: test.questionsGenerated,
        assessmentSessionId: test.assessmentSession,
        resume: test.resumeId ? {
          id: test.resumeId._id,
          title: test.resumeId.title,
          filename: test.resumeId.filename
        } : null,
        jobDescription: test.jobDescriptionId ? {
          id: test.jobDescriptionId._id,
          title: test.jobDescriptionId.title,
          filename: test.jobDescriptionId.filename
        } : null,
        recordings: session && session.recording ? {
          videoPath: session.recording.videoPath,
          screenPath: session.recording.screenPath,
          videoAnalysis: session.recording.videoAnalysis
        } : null,
        voiceAnswers: session ? session.voiceAnswers : [],
        testResults: testResult ? {
          mcqScore: testResult.score,
          audioScore: testResult.audioScore,
          textScore: testResult.textScore,
          videoScore: testResult.videoScore,
          combinedScore: testResult.combinedScore,
          status: testResult.status,
          submittedAt: testResult.submittedAt
        } : null
      }
    };

    // Debug logging
    console.log('Scheduled Test Details Response:', {
      id: test.id,
      status: test.status,
      hasAssessmentSession: !!test.assessmentSessionId,
      voiceAnswersCount: responseData.data.voiceAnswers.length,
      hasVoiceAnswers: responseData.data.voiceAnswers.length > 0
    });

    res.json(responseData);
  } catch (error) {
    console.error('Error fetching scheduled test details:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch test details',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Check specific test status
app.get('/api/debug/scheduled-test/:id', async (req, res) => {
  try {
    const test = await SqlModels.ScheduledTest.findByPk(req.params.id, {
      include: [
        { model: SqlModels.Resume },
        { model: SqlModels.JobDescription }
      ]
    });

    if (!test) {
      return res.status(404).json({ error: 'Test not found' });
    }

    const now = new Date();
    const shouldBeActive = now >= test.scheduledDateTime && now <= test.expiresAt;

    res.json({
      test: test,
      currentTime: now.toISOString(),
      shouldBeActive: shouldBeActive,
      timeDiff: now - test.scheduledDateTime,
      scheduledTime: test.scheduledDateTime.toISOString(),
      expiresTime: test.expiresAt.toISOString()
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Update interview status (for external scheduling workflow)
app.put('/api/interviews/update-status', authenticateJWT, async (req, res) => {
  try {
    const { assessmentSessionId, candidateId, status, platform } = req.body;

    console.log('🔄 Updating interview status:', {
      assessmentSessionId,
      candidateId,
      status,
      platform,
      timestamp: new Date().toISOString()
    });

    // 🔥 FIX: Find interview by ScheduledTest reference since Interview schema doesn't have assessmentSessionId
    const sessionId = assessmentSessionId || candidateId;

    // First find the ScheduledTest for this session
    const scheduledTest = await SqlModels.ScheduledTest.findOne({ where: { assessmentSessionId: sessionId } });
    if (!scheduledTest) {
      console.log('❌ ScheduledTest not found for session:', sessionId);
      return res.status(404).json({
        success: false,
        error: 'No scheduled test found for this assessment session'
      });
    }

    // Find interview by ScheduledTest reference
    const interview = await SqlModels.Interview.findOne({ where: { scheduledTestId: scheduledTest.id } });

    if (!interview) {
      console.log('❌ Interview not found for ScheduledTest:', scheduledTest._id);
      return res.status(404).json({
        success: false,
        error: 'Interview not found for this assessment session'
      });
    }

    // Update interview status and platform
    interview.status = status;
    if (platform) {
      interview.interviewPlatform = platform;
    }
    interview.updatedAt = new Date();

    await interview.save();

    console.log('✅ Interview status updated successfully:', {
      interviewId: interview._id,
      newStatus: status,
      platform: interview.interviewPlatform
    });

    res.status(200).json({
      success: true,
      message: 'Interview status updated successfully',
      data: interview
    });

  } catch (error) {
    console.error('❌ Error updating interview status:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update interview status'
    });
  }
});

// Ensure an interview exists for a given assessment session (auto-create minimal records)
app.post('/api/interviews/ensure-by-session', authenticateJWT, async (req, res) => {
  try {
    const { assessmentSessionId, candidateId } = req.body;
    if (!assessmentSessionId && !candidateId) {
      return res.status(400).json({ success: false, error: 'assessmentSessionId or candidateId is required' });
    }

    const sessionId = assessmentSessionId || candidateId;
    console.log('🔍 Ensuring interview for session:', sessionId);

    const session = await SqlModels.AssessmentSession.findByPk(sessionId);
    if (!session) {
      return res.status(404).json({ success: false, error: 'Assessment session not found' });
    }

    const resume = session.resumeId ? await SqlModels.Resume.findByPk(session.resumeId) : null;

    // 🔥 ENHANCED FIX: First check for existing interview by ScheduledTest reference
    // Since Interview schema doesn't have candidateId/assessmentSessionId, we need to find via ScheduledTest
    let scheduledTest = await SqlModels.ScheduledTest.findOne({ where: { assessmentSessionId: sessionId } });

    if (scheduledTest) {
      // Check if interview already exists for this scheduled test
      const existingInterview = await SqlModels.Interview.findOne({ where: { scheduledTestId: scheduledTest.id } });
      if (existingInterview) {
        console.log('✅ Found existing interview via ScheduledTest:', existingInterview._id, 'Status:', existingInterview.status);
        return res.json({ success: true, data: existingInterview, existed: true });
      }
    }

    console.log('🔄 No existing interview found, creating new one with schema-compliant approach...');

    const candidateName = resume?.name || session.candidateEmail || 'Candidate';
    const candidateEmail = session.candidateEmail;
    const jobTitle = session.jobTitle || 'Position';
    const interviewDateTime = new Date();
    const interviewPlatform = 'Google Calendar';
    const meetingLink = `https://calendar.google.com/calendar/render?action=TEMPLATE&add=${encodeURIComponent(candidateEmail)}&text=${encodeURIComponent(`Interview - ${jobTitle}`)}`;

    // Create or find ScheduledTest first (required by Interview schema)
    if (!scheduledTest) {
      // Use atomic operation to prevent duplicate scheduled tests
      try {
        const existingScheduledTest = await SqlModels.ScheduledTest.findOne({ where: { assessmentSessionId: sessionId } });
        if (existingScheduledTest) {
          scheduledTest = existingScheduledTest;
        } else {
          scheduledTest = await SqlModels.ScheduledTest.create({
            candidateName,
            candidateEmail,
            jobTitle,
            status: 'completed',
            assessmentSessionId: sessionId,
            scheduledDateTime: new Date(),
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
            userId: req.user.id,
            token: `auto-${sessionId}-${Date.now()}`,
            testLink: `auto-generated-${sessionId}`,
            resumeId: session.resumeId,
            jobDescriptionId: session.jobDescriptionId
          });
        }
        console.log('📅 Created/found scheduled test with atomic operation:', scheduledTest.id);
      } catch (scheduledTestError) {
        console.error('❌ Error creating scheduled test:', scheduledTestError);
        // If scheduled test creation fails, try to find existing one
        scheduledTest = await SqlModels.ScheduledTest.findOne({ where: { assessmentSessionId: sessionId } });
        if (!scheduledTest) {
          return res.status(500).json({ success: false, error: 'Failed to create required scheduled test' });
        }
      }
    }

    // 🔥 ENHANCED FIX: Use atomic findOneAndUpdate with proper schema fields only
    try {
      // Double-check for existing interview after ScheduledTest creation
      let interview = await SqlModels.Interview.findOne({ where: { scheduledTestId: scheduledTest.id } });
      if (interview) {
        console.log('✅ Found existing interview after ScheduledTest creation:', interview.id);
        return res.json({ success: true, data: interview, existed: true });
      }

      // Create interview with schema-compliant fields only
      interview = await SqlModels.Interview.create({
        scheduledTestId: scheduledTest.id,
        candidateName,
        candidateEmail,
        jobTitle,
        interviewDateTime,
        interviewPlatform,
        meetingLink,
        scheduledById: req.user.id,
        status: 'not-scheduled'
      });

      console.log('✅ Created new interview with atomic operation:', interview.id, 'Status:', interview.status);

      return res.status(201).json({
        success: true,
        data: interview,
        created: true,
        existed: false
      });

    } catch (interviewError) {
      console.error('❌ Error in atomic interview creation:', interviewError);

      // Final fallback: try to find any existing interview by ScheduledTest
      const existingInterview = await SqlModels.Interview.findOne({ where: { scheduledTestId: scheduledTest.id } });

      if (existingInterview) {
        console.log('🔄 Fallback: Found existing interview after error:', existingInterview._id);
        return res.json({ success: true, data: existingInterview, existed: true });
      }

      throw interviewError; // Re-throw if no existing interview found
    }

  } catch (error) {
    console.error('❌ Error ensuring interview:', error);
    return res.status(500).json({ success: false, error: 'Failed to ensure interview' });
  }
});

// Force activation of a specific test
app.post('/api/debug/activate-test/:id', async (req, res) => {
  try {
    const testId = req.params.id;
    console.log(`🔧 Manual activation for test: ${testId}`);

    const test = await SqlModels.ScheduledTest.findByPk(testId);

    if (!test) {
      return res.status(404).json({ error: 'Test not found' });
    }

    const assessmentSession = test.assessmentSessionId ? await SqlModels.AssessmentSession.findByPk(test.assessmentSessionId) : null;

    console.log('📊 Test Status:', {
      status: test.status,
      questionsGenerated: test.questionsGenerated,
      hasAssessmentSession: !!assessmentSession,
      candidateName: test.candidateName,
      assessmentSessionId: assessmentSession?.id
    });

    // 🔥 ENHANCED FIX: Always force question generation if no assessment session exists
    if (!assessmentSession) {
      console.log('⚠️ No AssessmentSession found - forcing creation...');

      try {
        console.log('🔄 Forcing question generation and session creation...');
        const result = await generateQuestionsForScheduledTest(testId);
        console.log('✅ Question generation result:', result);

        // Reload test to get updated data
        const updatedTest = await SqlModels.ScheduledTest.findByPk(testId);

        // Ensure test is marked as active
        if (updatedTest.status !== 'active') {
          updatedTest.status = 'active';
          updatedTest.activatedAt = new Date();
          await updatedTest.save();
          console.log('✅ Test status updated to active');
        }

        res.json({
          success: true,
          message: 'Test manually fixed - AssessmentSession created with questions',
          test: updatedTest,
          questionGeneration: result,
          fixed: 'AssessmentSession was missing and has been created'
        });

      } catch (genError) {
        console.error('❌ Question generation failed:', genError);
        res.status(500).json({
          error: 'Failed to generate questions',
          details: genError.message
        });
      }
    } else {
      // Assessment session exists, just return current state
      console.log('✅ AssessmentSession already exists');
      res.json({
        success: true,
        message: 'Test is already properly configured',
        test: test,
        status: 'already_fixed'
      });
    }

  } catch (error) {
    console.error('Manual activation error:', error);
    res.status(500).json({ error: error.message });
  }
});



// Schedule Interview for a candidate
app.post('/api/interviews/schedule', authenticateJWT, async (req, res) => {
  try {
    const { scheduledTestId, candidateName, candidateEmail, jobTitle, interviewDateTime, interviewPlatform } = req.body;

    // Validate required fields
    if (!scheduledTestId || !candidateName || !candidateEmail || !jobTitle || !interviewDateTime || !interviewPlatform) {
      return res.status(400).json({
        success: false,
        error: 'All fields are required'
      });
    }

    // Validate interview platform
    const validPlatforms = ['Google Meet', 'Microsoft Teams', 'Zoom', 'Google Calendar'];
    if (!validPlatforms.includes(interviewPlatform)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid interview platform'
      });
    }

    // Check if scheduled test exists
    const scheduledTest = await SqlModels.ScheduledTest.findByPk(scheduledTestId);
    if (!scheduledTest) {
      return res.status(404).json({
        success: false,
        error: 'Scheduled test not found'
      });
    }

    // Check if interview already exists for this scheduled test
    const existingInterview = await SqlModels.Interview.findOne({ where: { scheduledTestId: scheduledTestId } });
    if (existingInterview) {
      return res.status(400).json({
        success: false,
        error: 'Interview already scheduled for this candidate'
      });
    }

    // Create meeting link based on platform
    let meetingLink = '';
    switch (interviewPlatform) {
      case 'Google Meet':
        meetingLink = `https://meet.google.com/new?add=${encodeURIComponent(candidateEmail)}&text=${encodeURIComponent(`Interview - ${jobTitle}`)}`;
        break;
      case 'Microsoft Teams':
        meetingLink = `https://outlook.office.com/calendar/0/deeplink/compose?to=${encodeURIComponent(candidateEmail)}&subject=${encodeURIComponent(`Interview - ${jobTitle}`)}`;
        break;
      case 'Zoom':
        meetingLink = `https://zoom.us/schedule?email=${encodeURIComponent(candidateEmail)}&topic=${encodeURIComponent(`Interview - ${jobTitle}`)}`;
        break;
      case 'Google Calendar':
        meetingLink = `https://calendar.google.com/calendar/render?action=TEMPLATE&add=${encodeURIComponent(candidateEmail)}&text=${encodeURIComponent(`Interview - ${jobTitle}`)}`;
        break;
    }

    // Create interview
    const interview = await SqlModels.Interview.create({
      scheduledTestId: scheduledTestId,
      candidateName,
      candidateEmail,
      jobTitle,
      interviewDateTime: new Date(interviewDateTime),
      interviewPlatform,
      meetingLink,
      scheduledById: req.user.id
    });

    res.status(201).json({
      success: true,
      message: 'Interview scheduled successfully',
      data: interview
    });

  } catch (error) {
    console.error('Error scheduling interview:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to schedule interview'
    });
  }
});

// Get interview details for a scheduled test
app.get('/api/interviews/scheduled-test/:scheduledTestId', authenticateJWT, async (req, res) => {
  try {
    const { scheduledTestId } = req.params;

    // Check if scheduled test exists
    const scheduledTest = await SqlModels.ScheduledTest.findByPk(scheduledTestId);
    if (!scheduledTest) {
      return res.status(404).json({
        success: false,
        error: 'Scheduled test not found'
      });
    }

    // Get interview for this scheduled test
    let interview = await SqlModels.Interview.findOne({ where: { scheduledTestId: scheduledTestId } });
    if (interview) {
      const plain = interview.get({ plain: true });
      if (plain.scheduledById) {
        const scheduledByUser = await SqlUser.findByPk(plain.scheduledById, { attributes: { exclude: ['password'] } });
        plain.scheduledBy = scheduledByUser ? scheduledByUser.get({ plain: true }) : plain.scheduledById;
      }
      interview = plain;
    }

    res.status(200).json({
      success: true,
      data: interview
    });

  } catch (error) {
    console.error('Error fetching interview:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch interview'
    });
  }
});

// Submit interview feedback
app.post('/api/interviews/feedback', authenticateJWT, async (req, res) => {
  try {
    const { candidateId, assessmentSessionId, rating, feedback, strengths, areasForImprovement, recommendation } = req.body;

    // Validate required fields
    if (!candidateId || !assessmentSessionId || !rating || !feedback) {
      return res.status(400).json({
        success: false,
        error: 'Candidate ID, assessment session ID, rating, and feedback are required'
      });
    }

    // 🔥 FIX: Find interview by ScheduledTest reference since Interview schema doesn't have assessmentSessionId
    const sessionId = assessmentSessionId || candidateId;

    // First find the ScheduledTest for this session
    const scheduledTest = await SqlModels.ScheduledTest.findOne({ where: { assessmentSessionId: sessionId } });
    if (!scheduledTest) {
      return res.status(400).json({
        success: false,
        error: 'No scheduled test found for this assessment session. Please schedule an interview before submitting feedback.'
      });
    }

    // Find interview by ScheduledTest reference
    let interview = await SqlModels.Interview.findOne({ where: { scheduledTestId: scheduledTest.id } });
    if (!interview) {
      return res.status(400).json({
        success: false,
        error: 'No interview found for this assessment session. Please schedule an interview before submitting feedback.'
      });
    }

    // Update interview with feedback
    interview.feedback = feedback;
    interview.rating = rating;
    interview.status = 'completed';
    // TODO: SEQUELIZE Interview model lacks feedbackSubmittedAt/feedbackDetails columns; dropping on save
    interview.feedbackSubmittedAt = new Date();
    interview.updatedAt = new Date();

    // Add additional feedback fields
    interview.feedbackDetails = {
      strengths,
      areasForImprovement,
      recommendation
    };

    await interview.save();

    res.status(200).json({
      success: true,
      message: 'Interview feedback submitted successfully',
      data: interview
    });

  } catch (error) {
    console.error('Error submitting interview feedback:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to submit interview feedback'
    });
  }
});

// ==============================
// ✅ OFFER LETTER FUNCTIONALITY
// ==============================

const { sendSelectionEmail, generateOfferLetter, sendOfferLetter, getRequiredDocuments } = require('./services/offerLetterService');

// Update interview feedback and status
app.put('/api/interviews/:id', authenticateJWT, async (req, res) => {
  try {
    const { id } = req.params;
    const { feedback, feedbackSummary, rating, status } = req.body;

    // Find interview
    const interview = await SqlModels.Interview.findByPk(id);
    if (!interview) {
      return res.status(404).json({
        success: false,
        error: 'Interview not found'
      });
    }

    // Update interview
    if (feedback !== undefined) interview.feedback = feedback;
    if (feedbackSummary !== undefined) interview.feedbackSummary = feedbackSummary;
    if (rating !== undefined) interview.rating = rating;
    if (status !== undefined) interview.status = status;

    interview.updatedAt = new Date();

    await interview.save();

    res.status(200).json({
      success: true,
      message: 'Interview updated successfully',
      data: interview
    });

  } catch (error) {
    console.error('Error updating interview:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update interview'
    });
  }
});

// Make candidate decision (select/reject)
app.post('/api/candidate-decisions', authenticateJWT, async (req, res) => {
  try {
    const { scheduledTestId, interviewId, decision, rejectionReason, customRejectionReason } = req.body;

    // Validate required fields
    if (!scheduledTestId || !decision) {
      return res.status(400).json({
        success: false,
        error: 'Scheduled test ID and decision are required'
      });
    }

    // Validate decision
    const validDecisions = ['selected', 'rejected'];
    if (!validDecisions.includes(decision)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid decision'
      });
    }

    // Validate rejection reason if decision is rejected
    if (decision === 'rejected') {
      const validRejectionReasons = ['Requirements not matching', 'Location requirement not matching', 'Resume referred for other roles', 'Other'];
      if (rejectionReason && !validRejectionReasons.includes(rejectionReason)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid rejection reason'
        });
      }
    }

    // Check if scheduled test exists
    const scheduledTest = await SqlModels.ScheduledTest.findByPk(scheduledTestId);
    if (!scheduledTest) {
      return res.status(404).json({
        success: false,
        error: 'Scheduled test not found'
      });
    }

    // Check if interview exists (if provided)
    if (interviewId) {
      const interview = await SqlModels.Interview.findByPk(interviewId);
      if (!interview) {
        return res.status(404).json({
          success: false,
          error: 'Interview not found'
        });
      }
    }

    // Check if decision already exists for this scheduled test
    const existingDecision = await SqlModels.CandidateDecision.findOne({ where: { scheduledTestId: scheduledTestId } });
    if (existingDecision) {
      return res.status(400).json({
        success: false,
        error: 'Decision already made for this candidate'
      });
    }

    // Create candidate decision
    const candidateDecision = await SqlModels.CandidateDecision.create({
      scheduledTestId: scheduledTestId,
      interviewId: interviewId || null,
      decision,
      rejectionReason: decision === 'rejected' ? rejectionReason : undefined,
      customRejectionReason: decision === 'rejected' ? customRejectionReason : undefined,
      decidedById: req.user.id
    });

    // If candidate is selected, generate offer letter
    if (decision === 'selected') {
      // In a real implementation, you would generate the offer letter here
      // For now, we'll just set a flag
      candidateDecision.offerLetterGenerated = true;
      await candidateDecision.save();

      // Send notification email to candidate (implementation would go here)
    }

    // If candidate is rejected, generate rejection letter
    if (decision === 'rejected') {
      // In a real implementation, you would generate the rejection letter here
      // For now, we'll just set a flag
      candidateDecision.rejectionLetterGenerated = true;
      await candidateDecision.save();

      // Send notification email to candidate (implementation would go here)
    }

    res.status(201).json({
      success: true,
      message: `Candidate ${decision} successfully`,
      data: candidateDecision
    });

  } catch (error) {
    console.error('Error making candidate decision:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to make candidate decision'
    });
  }
});

// Get candidate decision for a scheduled test
app.get('/api/candidate-decisions/scheduled-test/:scheduledTestId', authenticateJWT, async (req, res) => {
  try {
    const { scheduledTestId } = req.params;

    // Check if scheduled test exists
    const scheduledTest = await SqlModels.ScheduledTest.findByPk(scheduledTestId);
    if (!scheduledTest) {
      return res.status(404).json({
        success: false,
        error: 'Scheduled test not found'
      });
    }

    // Get decision for this scheduled test
    const decisionDoc = await SqlModels.CandidateDecision.findOne({ where: { scheduledTestId: scheduledTestId } });
    let decision = decisionDoc ? decisionDoc.get({ plain: true }) : decisionDoc;
    if (decision) {
      if (decision.decidedById) {
        const decidedByUser = await SqlUser.findByPk(decision.decidedById, { attributes: { exclude: ['password'] } });
        decision.decidedBy = decidedByUser ? decidedByUser.get({ plain: true }) : decision.decidedById;
      }
      if (decision.interviewId) {
        const interviewDoc = await SqlModels.Interview.findByPk(decision.interviewId);
        decision.interview = interviewDoc ? interviewDoc.get({ plain: true }) : decision.interviewId;
      }
    }

    res.status(200).json({
      success: true,
      data: decision
    });

  } catch (error) {
    console.error('Error fetching candidate decision:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch candidate decision'
    });
  }
});

// Get candidate decision by ID
app.get('/api/candidate-decisions/:id', authenticateJWT, async (req, res) => {
  try {
    const { id } = req.params;

    // Get decision by ID
    const decisionDoc = await SqlModels.CandidateDecision.findByPk(id);
    let decision = decisionDoc ? decisionDoc.get({ plain: true }) : decisionDoc;
    if (decision) {
      if (decision.scheduledTestId) {
        const st = await SqlModels.ScheduledTest.findByPk(decision.scheduledTestId);
        decision.scheduledTest = st ? st.get({ plain: true }) : decision.scheduledTestId;
      }
      if (decision.interviewId) {
        const interviewDoc = await SqlModels.Interview.findByPk(decision.interviewId);
        decision.interview = interviewDoc ? interviewDoc.get({ plain: true }) : decision.interviewId;
      }
      if (decision.decidedById) {
        const decidedByUser = await SqlUser.findByPk(decision.decidedById, { attributes: { exclude: ['password'] } });
        decision.decidedBy = decidedByUser ? decidedByUser.get({ plain: true }) : decision.decidedById;
      }
    }

    if (!decision) {
      return res.status(404).json({
        success: false,
        error: 'Candidate decision not found'
      });
    }

    res.status(200).json({
      success: true,
      data: decision
    });

  } catch (error) {
    console.error('Error fetching candidate decision:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch candidate decision'
    });
  }
});

// Generate offer letter
app.post('/api/offer-letter/generate', authenticateJWT, async (req, res) => {
  try {
    const { candidateDecisionId, offerDetails } = req.body;

    // Get candidate decision
    const candidateDecision = await SqlModels.CandidateDecision.findByPk(candidateDecisionId);
    if (!candidateDecision) {
      return res.status(404).json({
        success: false,
        error: 'Candidate decision not found'
      });
    }
    if (candidateDecision.scheduledTestId) {
      const st = await SqlModels.ScheduledTest.findByPk(candidateDecision.scheduledTestId);
      candidateDecision.scheduledTest = st ? st.get({ plain: true }) : candidateDecision.scheduledTestId;
    }

    // Check if candidate was selected
    if (candidateDecision.decision !== 'selected') {
      return res.status(400).json({
        success: false,
        error: 'Offer letter can only be generated for selected candidates'
      });
    }

    // Create offer letter content
    const offerLetterContent = `
      <html>
        <head>
          <title>Job Offer Letter</title>
          <style>
            body { font-family: Arial, sans-serif; margin: 40px; }
            .header { text-align: center; margin-bottom: 30px; }
            .content { line-height: 1.6; }
            .signature { margin-top: 50px; }
            .footer { margin-top: 30px; font-size: 12px; color: #666; }
          </style>
        </head>
        <body>
          <div class="header">
            <h1>Job Offer Letter</h1>
          </div>
          
          <div class="content">
            <p>Date: ${new Date().toLocaleDateString()}</p>
            
            <p>Dear ${candidateDecision.scheduledTest.candidateName},</p>
            
            <p>We are pleased to extend an offer for the position of <strong>${offerDetails.jobRole || candidateDecision.scheduledTest.jobTitle}</strong> at our organization.</p>
            
            <h2>Offer Details:</h2>
            <ul>
              <li><strong>Position:</strong> ${offerDetails.jobRole || candidateDecision.scheduledTest.jobTitle}</li>
              <li><strong>Start Date:</strong> ${offerDetails.startDate || 'To be determined'}</li>
              <li><strong>Salary:</strong> ${offerDetails.salary || 'As per company policy'}</li>
              <li><strong>Benefits:</strong> ${offerDetails.benefits || 'As per company policy'}</li>
            </ul>
            
            <p>This offer is based on your successful completion of our interview process and is contingent upon the successful completion of any remaining requirements.</p>
            
            <p>We believe your skills and experience will be a valuable addition to our team, and we look forward to working with you.</p>
            
            <p>Please confirm your acceptance of this offer by signing and returning this letter by ${offerDetails.responseDeadline || 'the date specified in our communication'}.</p>
            
            <div class="signature">
              <p>Sincerely,</p>
              <p>___________________________<br>
              ${req.user.fullName}<br>
              HR Department</p>
            </div>
          </div>
          
          <div class="footer">
            <p>This offer letter is confidential and intended solely for the recipient.</p>
          </div>
        </body>
      </html>
    `;

    // Convert HTML to PDF
    const pdfBuffer = await new Promise((resolve, reject) => {
      htmlToPdf.create(offerLetterContent, { format: 'Letter' }).toBuffer((err, buffer) => {
        if (err) reject(err);
        else resolve(buffer);
      });
    });

    // Upload to S3
    const filename = `offer_letter_${candidateDecisionId}_${Date.now()}.pdf`;
    const s3Key = `offer-letters/${filename}`;
    await uploadToS3(pdfBuffer, s3Key, 'application/pdf');

    // Generate signed URL
    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: s3Key
    });
    const offerLetterUrl = await presign(command, { expiresIn: 604800 }); // 7 days

    // Update candidate decision with offer letter details
    candidateDecision.offerLetterGenerated = true;
    candidateDecision.offerLetterUrl = s3Key;
    await candidateDecision.save();

    res.status(200).json({
      success: true,
      message: 'Offer letter generated successfully',
      data: {
        offerLetterUrl: s3Key,
        downloadUrl: offerLetterUrl,
        filename
      }
    });

  } catch (error) {
    console.error('Error generating offer letter:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to generate offer letter'
    });
  }
});

// Generate rejection report
app.post('/api/rejection-report/generate', authenticateJWT, async (req, res) => {
  try {
    const { candidateDecisionId } = req.body;

    // Get candidate decision
    const candidateDecision = await SqlModels.CandidateDecision.findByPk(candidateDecisionId);
    if (!candidateDecision) {
      return res.status(404).json({
        success: false,
        error: 'Candidate decision not found'
      });
    }
    if (candidateDecision.scheduledTestId) {
      const st = await SqlModels.ScheduledTest.findByPk(candidateDecision.scheduledTestId);
      candidateDecision.scheduledTest = st ? st.get({ plain: true }) : candidateDecision.scheduledTestId;
    }

    // Check if candidate was rejected
    if (candidateDecision.decision !== 'rejected') {
      return res.status(400).json({
        success: false,
        error: 'Rejection report can only be generated for rejected candidates'
      });
    }

    // Create rejection report content
    const rejectionReason = candidateDecision.rejectionReason === 'Other'
      ? candidateDecision.customRejectionReason
      : candidateDecision.rejectionReason;

    const rejectionReportContent = `
      <html>
        <head>
          <title>Rejection Report</title>
          <style>
            body { font-family: Arial, sans-serif; margin: 40px; }
            .header { text-align: center; margin-bottom: 30px; }
            .content { line-height: 1.6; }
            .footer { margin-top: 30px; font-size: 12px; color: #666; }
          </style>
        </head>
        <body>
          <div class="header">
            <h1>Rejection Report</h1>
          </div>
          
          <div class="content">
            <p>Date: ${new Date().toLocaleDateString()}</p>
            
            <p>Dear ${candidateDecision.scheduledTest.candidateName},</p>
            
            <p>Thank you for your interest in the position of <strong>${candidateDecision.scheduledTest.jobTitle}</strong> at our organization. We appreciate the time and effort you invested in our recruitment process.</p>
            
            <p>After careful consideration, we have decided not to proceed with your application at this time.</p>
            
            <h2>Feedback:</h2>
            <p>${rejectionReason || 'We appreciate your interest in our organization, but we have decided to move forward with other candidates whose qualifications more closely align with our current requirements.'}</p>
            
            <p>We encourage you to apply for future positions that may be a better match for your skills and experience.</p>
            
            <p>We wish you the best in your job search and future professional endeavors.</p>
            
            <div style="margin-top: 30px;">
              <p>Sincerely,</p>
              <p>${req.user.fullName}<br>
              HR Department</p>
            </div>
          </div>
          
          <div class="footer">
            <p>This rejection report is confidential and intended solely for the recipient.</p>
          </div>
        </body>
      </html>
    `;

    // Convert HTML to PDF
    const pdfBuffer = await new Promise((resolve, reject) => {
      htmlToPdf.create(rejectionReportContent, { format: 'Letter' }).toBuffer((err, buffer) => {
        if (err) reject(err);
        else resolve(buffer);
      });
    });

    // Upload to S3
    const filename = `rejection_report_${candidateDecisionId}_${Date.now()}.pdf`;
    const s3Key = `rejection-reports/${filename}`;
    await uploadToS3(pdfBuffer, s3Key, 'application/pdf');

    // Generate signed URL
    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: s3Key
    });
    const rejectionReportUrl = await presign(command, { expiresIn: 604800 }); // 7 days

    // Update candidate decision with rejection report details
    candidateDecision.rejectionLetterGenerated = true;
    candidateDecision.rejectionLetterUrl = s3Key;
    await candidateDecision.save();

    res.status(200).json({
      success: true,
      message: 'Rejection report generated successfully',
      data: {
        rejectionReportUrl: s3Key,
        downloadUrl: rejectionReportUrl,
        filename
      }
    });

  } catch (error) {
    console.error('Error generating rejection report:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to generate rejection report'
    });
  }
});

// Send offer letter
app.post('/api/offer-letter/send', authenticateJWT, async (req, res) => {
  try {
    const { candidateDecisionId, offerDetails } = req.body;

    // Get candidate decision
    const candidateDecision = await SqlModels.CandidateDecision.findByPk(candidateDecisionId);
    if (!candidateDecision) {
      return res.status(404).json({
        success: false,
        error: 'Candidate decision not found'
      });
    }
    if (candidateDecision.scheduledTestId) {
      const st = await SqlModels.ScheduledTest.findByPk(candidateDecision.scheduledTestId);
      candidateDecision.scheduledTest = st ? st.get({ plain: true }) : candidateDecision.scheduledTestId;
    }

    // Check if candidate was selected
    if (candidateDecision.decision !== 'selected') {
      return res.status(400).json({
        success: false,
        error: 'Offer letter can only be sent for selected candidates'
      });
    }

    // Check if offer letter was generated
    if (!candidateDecision.offerLetterGenerated || !candidateDecision.offerLetterUrl) {
      return res.status(400).json({
        success: false,
        error: 'Offer letter must be generated before sending'
      });
    }

    // Use the improved email service
    const { sendOfferLetterToBoth } = require('./services/fixedOfferEmailService');
    
    // Prepare offer data for the improved service
    const offerDataForEmail = {
      candidateName: candidateDecision.scheduledTest.candidateName,
      candidateEmail: candidateDecision.scheduledTest.candidateEmail,
      position: offerDetails.jobRole || candidateDecision.scheduledTest.jobTitle,
      salary: offerDetails.salary || 'As discussed',
      startDate: offerDetails.startDate || 'To be decided',
      companyName: req.user.companyName || 'Company',
      hrEmail: req.user.email,
      department: offerDetails.department || '',
      benefits: offerDetails.benefits || '',
      hrName: req.user.fullName || 'HR Team'
    };

    const emailResult = await sendOfferLetterToBoth(offerDataForEmail, candidateDecision.offerLetterUrl);

    res.status(200).json({
      success: true,
      message: 'Offer letter sent successfully to candidate and HR',
      emailResult
    });

  } catch (error) {
    console.error('Error sending offer letter:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to send offer letter'
    });
  }
});


// Send rejection report
app.post('/api/rejection-report/send', authenticateJWT, async (req, res) => {
  try {
    const { candidateDecisionId } = req.body;

    // Get candidate decision
    const candidateDecision = await SqlModels.CandidateDecision.findByPk(candidateDecisionId);
    if (!candidateDecision) {
      return res.status(404).json({
        success: false,
        error: 'Candidate decision not found'
      });
    }
    if (candidateDecision.scheduledTestId) {
      const st = await SqlModels.ScheduledTest.findByPk(candidateDecision.scheduledTestId);
      candidateDecision.scheduledTest = st ? st.get({ plain: true }) : candidateDecision.scheduledTestId;
    }

    // Check if candidate was rejected
    if (candidateDecision.decision !== 'rejected') {
      return res.status(400).json({
        success: false,
        error: 'Rejection report can only be sent for rejected candidates'
      });
    }

    // Check if rejection report was generated
    if (!candidateDecision.rejectionLetterGenerated || !candidateDecision.rejectionLetterUrl) {
      return res.status(400).json({
        success: false,
        error: 'Rejection report must be generated before sending'
      });
    }

    // Get signed URL for rejection report
    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: candidateDecision.rejectionLetterUrl
    });
    const rejectionReportUrl = await presign(command, { expiresIn: 604800 }); // 7 days

    // Get rejection reason
    const rejectionReason = candidateDecision.rejectionReason === 'Other'
      ? candidateDecision.customRejectionReason
      : candidateDecision.rejectionReason;

    // Send email to candidate
    const mailOptions = {
      from: `"HR Department" <${process.env.EMAIL_USER}>`,
      to: candidateDecision.scheduledTest.candidateEmail,
      subject: `Application Update - ${candidateDecision.scheduledTest.jobTitle}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #2563eb;">Application Update</h2>
          <p>Dear ${candidateDecision.scheduledTest.candidateName},</p>
          <p>Thank you for your interest in the position of <strong>${candidateDecision.scheduledTest.jobTitle}</strong>.</p>
          <p>After careful consideration, we have decided not to proceed with your application at this time.</p>
          <p><strong>Feedback:</strong> ${rejectionReason || 'We appreciate your interest in our organization, but we have decided to move forward with other candidates whose qualifications more closely align with our current requirements.'}</p>
          <p>We encourage you to apply for future positions that may be a better match for your skills and experience.</p>
          <p>We wish you the best in your job search and future professional endeavors.</p>
          <p>Best regards,<br/>${req.user.fullName}<br/>HR Department</p>
          <p style="color: #6b7280; font-size: 12px; margin-top: 30px;">
            This is an automated message. Please do not reply to this email.
          </p>
        </div>
      `
    };

    await transporter.sendMail(mailOptions);

    res.status(200).json({
      success: true,
      message: 'Rejection report sent successfully to candidate'
    });

  } catch (error) {
    console.error('Error sending rejection report:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to send rejection report'
    });
  }
});

// Submit or update interview feedback
app.post('/api/interviews/feedback', authenticateJWT, async (req, res) => {
  try {
    const { candidateId, assessmentSessionId, rating, feedback, strengths, areasForImprovement, recommendation } = req.body;

    const sessionId = assessmentSessionId || candidateId;
    const assessment = await SqlModels.AssessmentSession.findByPk(sessionId);
    if (!assessment) {
      return res.status(404).json({ success: false, error: 'Assessment session not found' });
    }

    // Upsert interview by assessmentSessionId
    // TODO: SEQUELIZE Interview model lacks assessmentSessionId/candidateId/createdBy/structuredFeedback columns
    let interview = await SqlModels.Interview.findOne({ where: { assessmentSessionId: sessionId } });
    if (!interview) {
      interview = await SqlModels.Interview.create({
        candidateId: candidateId || sessionId,
        assessmentSessionId: sessionId,
        status: 'completed',
        scheduledById: req.user.id,
      });
    }

    interview.status = 'completed';
    interview.feedback = feedback || interview.feedback;
    interview.feedbackSummary = feedback || interview.feedbackSummary;
    interview.rating = typeof rating === 'number' ? rating : interview.rating;
    interview.updatedAt = new Date();

    // Store structured fields if present
    interview.structuredFeedback = {
      strengths: strengths || interview?.structuredFeedback?.strengths,
      areasForImprovement: areasForImprovement || interview?.structuredFeedback?.areasForImprovement,
      recommendation: recommendation || interview?.structuredFeedback?.recommendation,
    };

    await interview.save();

    return res.status(200).json({ success: true, interviewId: interview.id });
  } catch (error) {
    console.error('Error saving interview feedback:', error);
    return res.status(500).json({ success: false, error: 'Failed to save interview feedback' });
  }
});

// ==============================
// ✅ END DEBUG ENDPOINTS
// ==============================

// ==============================
// INTERVIEW WORKFLOW ENDPOINTS
// ==============================

// Get candidate details for interview workflow
app.get('/api/candidates/:candidateId/details', authenticateJWT, async (req, res) => {
  try {
    const { candidateId } = req.params;
    const { assessmentSessionId } = req.query;

    console.log('Fetching candidate details for:', { candidateId, assessmentSessionId });

    // Get assessment session data (since candidateId is actually the assessment session ID)
    const assessment = await SqlModels.AssessmentSession.findByPk(assessmentSessionId || candidateId);

    if (!assessment) {
      return res.status(404).json({
        success: false,
        error: 'Assessment session not found'
      });
    }

    const resume = assessment.resumeId ? await SqlModels.Resume.findByPk(assessment.resumeId) : null;

    // Create candidate data from assessment with enhanced name parsing
    const candidate = {
      id: assessment.id,
      name: (() => {
        // Enhanced name parsing logic - consistent with frontend
        let displayName = 'Unknown Candidate';

        // Priority: 1. Check if resume.name exists and is not an email
        if (resume?.name && typeof resume.name === 'string' && resume.name.trim()) {
          const nameValue = resume.name.trim();
          // If name is not in email format, use it directly
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(nameValue)) {
            displayName = nameValue;
          } else {
            // If name field contains email, parse it for display
            const emailParts = nameValue.split('@')[0].replace(/[._-]/g, ' ');
            const prettyName = emailParts
              .split(' ')
              .filter(Boolean)
              .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
              .join(' ')
              .trim();
            displayName = prettyName || 'Candidate';
          }
        }
        // Priority: 2. If no proper name, use candidateEmail for parsing
        else if (assessment.candidateEmail && typeof assessment.candidateEmail === 'string' && assessment.candidateEmail.includes('@')) {
          const emailParts = assessment.candidateEmail.split('@')[0].replace(/[._-]/g, ' ');
          const prettyName = emailParts
            .split(' ')
            .filter(Boolean)
            .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
            .join(' ')
            .trim();
          displayName = prettyName || 'Candidate';
        }

        return displayName;
      })(),
      email: assessment.candidateEmail,
      mobile_number: resume?.mobile_number,
      experience: resume?.experience || resume?.total_experience,
      skills: resume?.skills || [],
      resume: resume ? resume.get({ plain: true }) : null
    };

    res.status(200).json({
      success: true,
      candidate,
      assessment
    });

  } catch (error) {
    console.error('Error fetching candidate details:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch candidate details'
    });
  }
});

// Schedule interview
app.post('/api/interviews/schedule', authenticateJWT, async (req, res) => {
  try {
    const { candidateId, assessmentSessionId, platform, date, time, duration, notes } = req.body;

    // Create interview record
    // TODO: SEQUELIZE Interview model lacks candidateId/assessmentSessionId/platform/scheduledDate/duration/notes/createdBy columns
    const interview = await SqlModels.Interview.create({
      candidateId,
      assessmentSessionId,
      platform,
      scheduledDate: new Date(`${date}T${time}:00`),
      duration,
      notes,
      status: 'scheduled',
      scheduledById: req.user.id
    });

    // Get assessment session data
    const assessment = await SqlModels.AssessmentSession.findByPk(assessmentSessionId || candidateId);

    if (!assessment) {
      return res.status(404).json({
        success: false,
        error: 'Assessment session not found'
      });
    }

    const resume = assessment.resumeId ? await SqlModels.Resume.findByPk(assessment.resumeId) : null;

    // Create candidate data from assessment with consistent name parsing
    const candidate = {
      id: assessment.id,
      name: (() => {
        // Enhanced name parsing logic - consistent with other endpoints
        let displayName = 'Unknown Candidate';

        // Priority: 1. Check if resume.name exists and is not an email
        if (resume?.name && typeof resume.name === 'string' && resume.name.trim()) {
          const nameValue = resume.name.trim();
          // If name is not in email format, use it directly
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(nameValue)) {
            displayName = nameValue;
          } else {
            // If name field contains email, parse it for display
            const emailParts = nameValue.split('@')[0].replace(/[._-]/g, ' ');
            const prettyName = emailParts
              .split(' ')
              .filter(Boolean)
              .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
              .join(' ')
              .trim();
            displayName = prettyName || 'Candidate';
          }
        }
        // Priority: 2. If no proper name, use candidateEmail for parsing
        else if (assessment.candidateEmail && typeof assessment.candidateEmail === 'string' && assessment.candidateEmail.includes('@')) {
          const emailParts = assessment.candidateEmail.split('@')[0].replace(/[._-]/g, ' ');
          const prettyName = emailParts
            .split(' ')
            .filter(Boolean)
            .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
            .join(' ')
            .trim();
          displayName = prettyName || 'Candidate';
        }

        return displayName;
      })(),
      email: assessment.candidateEmail
    };

    // Send interview invite
    const { sendInterviewInvite } = require('./services/interviewService');
    await sendInterviewInvite({
      candidateEmail: candidate.email,
      candidateName: candidate.name,
      platform,
      date,
      time,
      duration,
      notes,
      jobTitle: assessment?.jobTitle || 'Position'
    });

    res.status(200).json({
      success: true,
      interviewId: interview.id,
      message: 'Interview scheduled successfully'
    });

  } catch (error) {
    console.error('Error scheduling interview:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to schedule interview'
    });
  }
});

app.post('/api/candidates/select', authenticateJWT, async (req, res) => {
  try {
    const { candidateId, assessmentSessionId, offerData, offerHtml, interviewFeedback } = req.body;
    // Validate required fields to prevent sending without details
    if (!offerData || !offerData.position || !offerData.salary || !offerData.startDate) {
      return res.status(400).json({
        success: false,
        error: 'Position, salary, and start date are required to generate an offer letter.'
      });
    }

    // Get assessment session data
    const assessment = await SqlModels.AssessmentSession.findByPk(assessmentSessionId || candidateId);

    if (!assessment) {
      return res.status(404).json({
        success: false,
        error: 'Assessment session not found'
      });
    }

    const resume = assessment.resumeId ? await SqlModels.Resume.findByPk(assessment.resumeId) : null;
    const testResult = assessment.testResultId ? await SqlModels.TestResult.findOne({ where: { assessmentSessionId: assessment.id } }) : null;

    // Get user data for company info
    const user = await SqlUser.findByPk(req.user.id);

    // Create candidate data from assessment
    const candidate = {
      id: assessment.id, // Use assessment session ID as candidate ID
      name: resume?.name || assessment.candidateEmail?.split('@')[0]?.replace(/[._-]/g, ' ') || 'Candidate',
      email: assessment.candidateEmail
    };

    // Generate PDF either from provided HTML (preferred) or from professional template
    // Use the new PDF generation with letterhead merging
    const { generatePDFFromHTMLWithLetterhead } = require('./services/offerLetterService');
    let pdfBuffer;
    if (offerHtml && offerHtml.trim()) {
      pdfBuffer = await generatePDFFromHTMLWithLetterhead(offerHtml, req.user.id);
    } else {
      // Generate from template and then merge with letterhead
      const { generateProfessionalTemplate } = require('./services/offerLetterService');
      const templateHtml = generateProfessionalTemplate({
        candidateName: candidate.name,
        candidateEmail: candidate.email,
        position: offerData.position || assessment.jobTitle,
        salary: offerData.salary,
        startDate: offerData.startDate,
        benefits: offerData.benefits,
        notes: offerData.notes,
        companyName: user.companyName,
        hrName: user.fullName,
        hrEmail: user.email,
        assessmentScore: testResult?.combinedScore || 'N/A',
        interviewRating: interviewFeedback?.rating || 'N/A'
      });
      pdfBuffer = await generatePDFFromHTMLWithLetterhead(templateHtml, req.user.id);
    }

    // Upload the resulting PDF to S3
    const fileName = `offer_letter_${(candidate.name || candidate.email).replace(/\s+/g, '_')}_${Date.now()}.pdf`;
    const s3Key = `offer-letters/${fileName}`;
    await uploadToS3(pdfBuffer, s3Key, 'application/pdf');
    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: s3Key
    });
    const offerLetterUrl = await presign(command, { expiresIn: 604800 });
    
    // Send offer letter email to both candidate and HR using the improved service
    const candidateEmail = candidate.email || assessment.candidateEmail || offerData?.candidateEmail;
    if (!candidateEmail) {
      console.warn('No candidate email available to send offer letter');
      return res.status(400).json({ success: false, error: 'Candidate email is missing. Please add email and try again.' });
    }
    
    let candidateEmailSent = false;
    let hrEmailSent = false;
    let emailErrors = [];
    
    try {
      // Use the improved email service with better error handling
      const { sendOfferLetterToBoth } = require('./services/fixedOfferEmailService');
      console.log(`[MAIL] Preparing candidate offer send to ${candidateEmail}`);
      console.log(`[MAIL] Offer data:`, {
        candidateName: candidate.name,
        position: offerData.position || assessment.jobTitle,
        salary: offerData.salary,
        startDate: offerData.startDate,
        companyName: offerData?.companyName || user.companyName,
        hrEmail: user.email
      });
      
      // Prepare offer data for the improved service
      const offerDataForEmail = {
        candidateName: candidate.name,
        candidateEmail: candidateEmail,
        position: offerData.position || assessment.jobTitle,
        salary: offerData.salary,
        startDate: offerData.startDate,
        companyName: offerData?.companyName || user.companyName,
        hrEmail: user.email,
        department: offerData.department || '',
        benefits: offerData.benefits || '',
        hrName: user.fullName || 'HR Team'
      };
      
      const emailResult = await sendOfferLetterToBoth(offerDataForEmail, s3Key);
      
      candidateEmailSent = emailResult.candidateEmailSent;
      hrEmailSent = emailResult.hrEmailSent;
      
      console.log(`[MAIL] Candidate offer sent successfully to ${candidateEmail}`, emailResult.candidateMessageId || 'OK');
      console.log(`[MAIL] HR offer copy sent successfully to ${user.email}`, emailResult.hrMessageId || 'OK');
    } catch (e) {
      const errorMsg = `Failed to send offer letters: ${e?.message || e}`;
      console.error(`[MAIL] ERROR: ${errorMsg}`);
      console.error(`[MAIL] ERROR DETAILS:`, e);
      emailErrors.push(errorMsg);
    }

    // If neither email was sent, return an error
    if (!candidateEmailSent && !hrEmailSent) {
      return res.status(500).json({
        success: false,
        error: 'Failed to send offer letters to both candidate and HR. Please check email configuration.',
        emailErrors
      });
    }

    // If only one email was sent, log a warning but continue
    if (!candidateEmailSent) {
      console.warn('Warning: Candidate email failed but HR email sent successfully');
    }
    
    if (!hrEmailSent) {
      console.warn('Warning: HR email failed but candidate email sent successfully');
    }

    // Persist the offer so the post-offer follow-up cadence has something to act
    // on. Without this row the +48h acceptance chaser has no clock to start from.
    try {
      const { recordOfferSent } = require('./services/offerRecordService');
      await recordOfferSent({
        candidateId,
        assessmentSessionId: assessment.id,
        companyId: req.user.id,
        s3Key,
        filename: fileName,
        candidateName: candidate.name,
        candidateEmail,
        position: offerData.position || assessment.jobTitle,
        salary: offerData.salary,
        startDate: offerData.startDate,
        offerDetails: offerData,
      });
    } catch (e) {
      // The candidate already has the offer in hand; failing the request here
      // would be misleading. Surface it loudly instead — the follow-up cadence
      // will not run for this offer until it is recorded.
      console.error('[OFFER] Failed to persist offer record (follow-ups will not run):', e?.message || e);
    }

    // Resolve or create ScheduledTest to satisfy schema
    let scheduledTestDoc = await SqlModels.ScheduledTest.findOne({ where: { assessmentSessionId: assessment.id } });
    if (!scheduledTestDoc) {
      scheduledTestDoc = await SqlModels.ScheduledTest.create({
        candidateName: candidate.name || resume?.name || 'Candidate',
        candidateEmail: candidate.email || assessment.candidateEmail,
        jobTitle: offerData.position || assessment.jobTitle || 'Position',
        status: 'completed',
        assessmentSessionId: assessment.id,
        scheduledDateTime: new Date(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        userId: req.user.id,
        // Required fields for ScheduledTest schema
        token: `${assessment.id}-${Date.now()}`,
        testLink: `${process.env.PUBLIC_WEB_BASE_URL || 'https://app.skillmatrix.local'}/assessment/test/${assessment.id}-${Date.now()}`,
        jobDescriptionId: assessment.jobDescriptionId ? assessment.jobDescriptionId : undefined,
        resumeId: assessment.resumeId ? assessment.resumeId : undefined
      });
    }

    // Create candidate decision record
    // Upsert so each session keeps exactly one current decision.
    let candidateDecision = await SqlModels.CandidateDecision.findOne({ where: { assessmentSessionId: assessment.id } });
    if (candidateDecision) {
      await SqlModels.CandidateDecision.update(
        {
          scheduledTestId: scheduledTestDoc.id,
          candidateId,
          decision: 'selected',
          offerLetterUrl: s3Key,
          offerDetails: offerData,
          interviewFeedback: interviewFeedback,
          decidedById: req.user.id,
          decidedAt: new Date()
        },
        { where: { id: candidateDecision.id } }
      );
      candidateDecision = await SqlModels.CandidateDecision.findByPk(candidateDecision.id);
    } else {
      candidateDecision = await SqlModels.CandidateDecision.create({
        scheduledTestId: scheduledTestDoc.id,
        candidateId,
        assessmentSessionId: assessment.id,
        decision: 'selected',
        offerLetterUrl: s3Key,
        offerDetails: offerData,
        interviewFeedback: interviewFeedback,
        decidedById: req.user.id,
        decidedAt: new Date()
      });
    }

    res.status(200).json({
      success: true,
      message: 'Candidate selected successfully. Offer letter generated and sent.',
      data: candidateDecision
    });

  } catch (error) {
    console.error('Error selecting candidate:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to select candidate'
    });
  }
});

// Generate Offer Draft (auto-filled HTML from template)
app.post('/api/offers/draft', authenticateJWT, async (req, res) => {
  try {
    const { candidateId, assessmentSessionId, template, offerData } = req.body;
    const assessment = await SqlModels.AssessmentSession.findByPk(assessmentSessionId || candidateId);
    if (!assessment) {
      return res.status(404).json({ success: false, error: 'Assessment session not found' });
    }

    // Load offer letter templates
    const { getOfferLetterTemplate, generateProfessionalTemplate, generateExecutiveTemplate, generateStartupTemplate, generateFormalTemplate } = require('./services/offerLetterService');

    // Define templates object
    const templates = {
      professional: generateProfessionalTemplate,
      executive: generateExecutiveTemplate,
      startup: generateStartupTemplate,
      formal: generateFormalTemplate
    };

    const user = await SqlUser.findByPk(req.user.id);
    const candidateName = offerData?.candidateName || assessment.candidateEmail || 'Candidate';
    const jobTitle = offerData?.position || assessment.jobTitle || 'Position';
    const companyName = offerData?.companyName || user?.companyName || 'Your Company';
    const today = new Date().toLocaleDateString();

    const offerTemplate = templates[template];
    if (!offerTemplate) {
      return res.status(400).json({ success: false, error: 'Invalid template' });
    }

    // Pass all offerData fields to the template
    const offerHtml = offerTemplate({
      // Basic template fields
      candidateName,
      jobTitle,
      companyName,
      today,

      // Candidate Details
      candidateEmail: offerData?.candidateEmail || assessment.candidateEmail || '',
      candidateAddress: offerData?.candidateAddress || '',
      candidatePhone: offerData?.candidatePhone || '',

      // Position Details
      position: offerData?.position || jobTitle,
      department: offerData?.department || '',
      employmentType: offerData?.employmentType || 'Full-time',
      reportingManager: offerData?.reportingManager || '',
      workLocation: offerData?.workLocation || 'Office',

      // Salary & Benefits
      salary: offerData?.salary || '',
      currency: offerData?.currency || 'INR',
      salaryFrequency: offerData?.salaryFrequency || 'per annum',
      benefits: offerData?.benefits || '',

      // Dates & Terms
      startDate: offerData?.startDate || '',
      endDate: offerData?.endDate || '',
      probationPeriod: offerData?.probationPeriod || '3 months',
      noticePeriod: offerData?.noticePeriod || '30 days',
      workingHours: offerData?.workingHours || '9 AM to 6 PM',
      workingDays: offerData?.workingDays || 'Monday to Friday',

      // Company Details
      companyAddress: offerData?.companyAddress || '',
      companyPhone: offerData?.companyPhone || '',
      companyEmail: offerData?.companyEmail || user?.email || '',
      companyWebsite: offerData?.companyWebsite || '',

      // HR Details
      hrName: offerData?.hrName || user?.fullName || '',
      hrTitle: offerData?.hrTitle || 'HR Manager',
      hrEmail: offerData?.hrEmail || user?.email || '',
      hrPhone: offerData?.hrPhone || '',

      // Additional Terms
      additionalTerms: offerData?.additionalTerms || '',
      specialConditions: offerData?.specialConditions || '',
      notes: offerData?.notes || '',

      // Interview Details
      interviewDate: offerData?.interviewDate || '',
      interviewFeedback: offerData?.interviewFeedback || ''
    });

    // Compensation-parameter check + the KPI/KRA the offer-approval stage needs
    // (client items 13 and 3). Advisory only: an out-of-band offer is a business
    // decision that needs visibility and sign-off, not a refusal from the tool.
    let compliance = { salaryBand: { status: 'no-band', message: null }, kpiKra: [] };
    try {
      if (assessment.jobDescriptionId) {
        const jd = await SqlModels.JobDescription.findByPk(assessment.jobDescriptionId);
        if (jd) {
          const { checkSalaryAgainstBand } = require('./utils/compBand');
          compliance = {
            salaryBand: checkSalaryAgainstBand(offerData?.salary, {
              min: jd.salaryBandMin === null || jd.salaryBandMin === undefined ? null : Number(jd.salaryBandMin),
              max: jd.salaryBandMax === null || jd.salaryBandMax === undefined ? null : Number(jd.salaryBandMax),
            }),
            kpiKra: jd.kpiKra || [],
          };
        }
      }
    } catch (e) {
      // Never fail drafting an offer over an advisory check.
      console.error('[OFFER] compliance check failed:', e?.message || e);
    }

    res.status(200).json({
      success: true,
      offerHtml,
      compliance
    });

  } catch (error) {
    console.error('Error generating offer draft:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to generate offer draft'
    });
  }
});

// Document Collection Endpoints
app.post('/api/candidates/:candidateId/request-documents', authenticateJWT, async (req, res) => {
  try {
    const { candidateId } = req.params;
    const { assessmentSessionId, documentTypes, customMessage, template } = req.body;

    // Get assessment session data
    const assessment = await SqlModels.AssessmentSession.findByPk(assessmentSessionId || candidateId);

    if (!assessment) {
      return res.status(404).json({
        success: false,
        error: 'Assessment session not found'
      });
    }

    // Get user data for company info
    const user = await SqlUser.findByPk(req.user.id);

    // Create candidate data from assessment
    const candidate = {
      name: assessment.candidateEmail,
      email: assessment.candidateEmail
    };

    // Send document collection email to candidate
    const { sendDocumentCollectionEmail } = require('./services/interviewService');

    await sendDocumentCollectionEmail({
      candidateName: candidate.name,
      candidateEmail: candidate.email,
      companyName: user.companyName,
      documentTypes,
      customMessage,
      template,
      templateId: template, // If template is a string ID, use it
      userId: req.user.id
    });

    // If template is a user-defined template ID, validate it
    let templateToUse = template;
    if (template && !['standard', 'formal', 'friendly'].includes(template)) {
      // This is likely a user-defined template ID
      try {
        const { getTemplateById } = require('./services/documentTemplateService');
        const userTemplate = await getTemplateById(template, req.user.id);
        if (!userTemplate) {
          templateToUse = 'standard'; // Fallback to standard if template not found
        }
      } catch (error) {
        console.error('Error validating user template:', error);
        templateToUse = 'standard'; // Fallback to standard if validation fails
      }
    }

    // Create document collection record
    const documentCollection = await SqlModels.DocumentCollection.create({
      candidateId,
      assessmentSessionId,
      requestedById: req.user.id,
      documentTypes,
      customMessage,
      template: templateToUse,
      status: 'requested',
      requestedAt: new Date()
    });

    res.status(200).json({
      success: true,
      message: 'Document collection request sent successfully',
      data: documentCollection
    });

  } catch (error) {
    console.error('Error requesting documents:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to request documents'
    });
  }
});

// Get user templates for document collection
app.get('/api/document-collection/templates', authenticateJWT, async (req, res) => {
  try {
    const { getUserTemplates } = require('./services/documentTemplateService');
    const templates = await getUserTemplates(req.user.id);

    res.status(200).json({
      success: true,
      data: templates
    });
  } catch (error) {
    console.error('Error fetching templates:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch templates'
    });
  }
});

// Create a new document collection template
app.post('/api/document-collection/templates', authenticateJWT, async (req, res) => {
  try {
    const { createTemplate } = require('./services/documentTemplateService');
    const templateData = req.body;

    const template = await createTemplate(templateData, req.user.id);

    res.status(201).json({
      success: true,
      message: 'Template created successfully',
      data: template
    });
  } catch (error) {
    console.error('Error creating template:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create template'
    });
  }
});

// Update a document collection template
app.put('/api/document-collection/templates/:templateId', authenticateJWT, async (req, res) => {
  try {
    const { updateTemplate } = require('./services/documentTemplateService');
    const { templateId } = req.params;
    const templateData = req.body;

    const template = await updateTemplate(templateId, templateData, req.user.id);

    if (!template) {
      return res.status(404).json({
        success: false,
        error: 'Template not found'
      });
    }

    res.status(200).json({
      success: true,
      message: 'Template updated successfully',
      data: template
    });
  } catch (error) {
    console.error('Error updating template:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update template'
    });
  }
});

// Delete a document collection template
app.delete('/api/document-collection/templates/:templateId', authenticateJWT, async (req, res) => {
  try {
    const { deleteTemplate } = require('./services/documentTemplateService');
    const { templateId } = req.params;

    const result = await deleteTemplate(templateId, req.user.id);

    if (!result) {
      return res.status(404).json({
        success: false,
        error: 'Template not found'
      });
    }

    res.status(200).json({
      success: true,
      message: 'Template deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting template:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to delete template'
    });
  }
});

// Schedule periodic cleanup of old letterheads (once per day)
setInterval(async () => {
  try {
    console.log('🕒 [SCHEDULED TASK] Running periodic letterhead cleanup');

    // Get all companies with letterheads
    const companies = await SqlUser.findAll({ attributes: ['id'] });

    let totalDeleted = 0;
    for (const company of companies) {
      try {
        const { cleanupOldLetterheads } = require('./services/letterheadService');
        const result = await cleanupOldLetterheads(company.id, 30); // Cleanup letterheads older than 30 days
        totalDeleted += result.deleted;
      } catch (companyError) {
        console.error(`❌ [SCHEDULED TASK] Error cleaning up letterheads for company ${company.id}:`, companyError);
      }
    }

    console.log('✅ [SCHEDULED TASK] Letterhead cleanup completed:', { totalDeleted });
  } catch (error) {
    console.error('❌ [SCHEDULED TASK] Error in periodic letterhead cleanup:', error);
  }
}, 24 * 60 * 60 * 1000); // Run once per day

// Cleanup old letterheads endpoint
app.post('/api/letterhead/cleanup', authenticateJWT, async (req, res) => {
  try {
    const { daysOld } = req.body || {};
    const days = daysOld && Number.isInteger(daysOld) ? daysOld : 30;

    const { cleanupOldLetterheads } = require('./services/letterheadService');
    const result = await cleanupOldLetterheads(req.user.id, days);

    res.status(200).json({
      success: true,
      message: `Cleanup completed. ${result.deleted} old letterheads removed.`,
      data: result
    });
  } catch (error) {
    console.error('Error cleaning up letterheads:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to cleanup letterheads'
    });
  }
});

// Endpoint to upload documents
app.post('/api/candidates/:candidateId/upload-documents', authenticateJWT, upload.array('documents'), async (req, res) => {
  try {
    const { candidateId } = req.params;
    const { documentCollectionId } = req.body;
    const files = req.files;

    if (!files || files.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No documents uploaded'
      });
    }

    // Upload documents to S3
    const uploadedDocuments = [];
    for (const file of files) {
      const s3Key = `candidate-documents/${candidateId}/${Date.now()}_${file.originalname}`;
      await uploadToS3(file.buffer, s3Key, file.mimetype);

      uploadedDocuments.push({
        name: file.originalname,
        s3Key,
        type: file.mimetype,
        size: file.size,
        uploadedAt: new Date()
      });
    }

    // Update document collection record
    const documentCollection = await SqlModels.DocumentCollection.findByPk(documentCollectionId);
    if (documentCollection) {
      await documentCollection.update({
        documents: uploadedDocuments,
        status: 'uploaded',
        uploadedAt: new Date()
      });
    }

    res.status(200).json({
      success: true,
      message: 'Documents uploaded successfully',
      data: {
        documentCollectionId,
        documents: uploadedDocuments
      }
    });

  } catch (error) {
    console.error('Error uploading documents:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to upload documents'
    });
  }
});

// Endpoint to get document collection status
app.get('/api/candidates/:candidateId/document-collection/:documentCollectionId', authenticateJWT, async (req, res) => {
  try {
    const { candidateId, documentCollectionId } = req.params;

    const documentCollection = await SqlModels.DocumentCollection.findByPk(documentCollectionId);
    if (!documentCollection) {
      return res.status(404).json({
        success: false,
        error: 'Document collection not found'
      });
    }

    res.status(200).json({
      success: true,
      data: documentCollection
    });

  } catch (error) {
    console.error('Error fetching document collection:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch document collection'
    });
  }
});

// Letterhead upload endpoint
app.post('/api/letterhead/upload', authenticateJWT, letterheadService.getUploadMiddleware(), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        error: 'No letterhead file uploaded'
      });
    }

    const letterhead = await letterheadService.uploadLetterhead(req.file, req.user.id);

    res.status(200).json({
      success: true,
      message: 'Letterhead uploaded successfully',
      data: {
        ...letterhead,
        id: letterhead.id
      }
    });
  } catch (error) {
    console.error('Error uploading letterhead:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to upload letterhead'
    });
  }
});

// Get active letterhead for company
app.get('/api/letterhead/active', authenticateJWT, async (req, res) => {
  try {
    const letterhead = await letterheadService.getActiveLetterhead(req.user.id);

    if (!letterhead) {
      return res.status(404).json({
        success: false,
        error: 'No active letterhead found'
      });
    }

    res.status(200).json({
      success: true,
      data: letterhead
    });
  } catch (error) {
    console.error('Error getting active letterhead:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get active letterhead'
    });
  }
});

// Generate letterhead preview URL
app.get('/api/letterhead/preview/:letterheadId', authenticateJWT, async (req, res) => {
  try {
    const { letterheadId } = req.params;

    // First try to find by id
    let letterhead = await SqlModels.Letterhead.findOne({
      where: {
        id: letterheadId,
        companyId: req.user.id
      }
    });

    // If not found by id, try to find by s3Key (for preview functionality)
    if (!letterhead) {
      letterhead = await SqlModels.Letterhead.findOne({
        where: {
          s3Key: letterheadId,
          companyId: req.user.id
        }
      });
    }

    if (!letterhead) {
      return res.status(404).json({
        success: false,
        error: 'Letterhead not found'
      });
    }

    const previewUrl = await letterheadService.generatePreviewUrl(letterhead.s3Key);

    res.status(200).json({
      success: true,
      url: previewUrl,
      data: {
        id: letterhead.id,
        s3Key: letterhead.s3Key,
        originalName: letterhead.originalName,
        uploadedAt: letterhead.uploadedAt
      }
    });
  } catch (error) {
    console.error('Error generating letterhead preview:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to generate letterhead preview'
    });
  }
});

// ==============================
// INDUSTRIAL-GRADE OFFER LETTER ENDPOINTS
// ==============================

// Generate industrial-grade offer letter with letterhead merging
// ===== Offer letter templates (save & reuse previously-used offer forms) =====
const { DataTypes } = require('sequelize');
const { sequelize } = require('./config/database');
const OfferTemplate = sequelize.define('OfferTemplate', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  userId: { type: DataTypes.UUID, allowNull: false },
  name: { type: DataTypes.STRING, allowNull: false },
  data: { type: DataTypes.JSON, defaultValue: {} }
}, { tableName: 'OfferTemplates', timestamps: true });

// Ensure table exists (sequelize.sync broken for MSSQL)
sequelize.query(`IF OBJECT_ID('OfferTemplates', 'U') IS NULL
  CREATE TABLE OfferTemplates (
    id CHAR(36) PRIMARY KEY DEFAULT NEWID(),
    userId CHAR(36) NOT NULL,
    name NVARCHAR(255) NOT NULL,
    data NVARCHAR(MAX) DEFAULT '{}',
    createdAt DATETIME2 DEFAULT GETDATE(),
    updatedAt DATETIME2 DEFAULT GETDATE()
  )`).catch(e => console.error('OfferTemplates table ensure error:', e.message));

app.get('/api/offer-templates', authenticateJWT, async (req, res) => {
  try {
    const templates = await OfferTemplate.findAll({
      where: { userId: req.user.id },
      order: [['updatedAt', 'DESC']],
      raw: true
    });
    res.json({ success: true, templates });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post('/api/offer-templates', authenticateJWT, async (req, res) => {
  try {
    const { name, data } = req.body;
    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, error: 'Template name is required' });
    }
    // Strip candidate-specific fields so the template is reusable across candidates.
    const clean = { ...(data || {}) };
    ['candidateName', 'candidateEmail', 'candidateAddress'].forEach((k) => delete clean[k]);
    const [template, created] = await OfferTemplate.findOrCreate({
      where: { userId: req.user.id, name: String(name).trim() },
      defaults: { userId: req.user.id, name: String(name).trim(), data: clean }
    });
    if (!created) {
      await template.update({ data: clean });
    }
    res.json({ success: true, template });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.delete('/api/offer-templates/:id', authenticateJWT, async (req, res) => {
  try {
    await OfferTemplate.destroy({ where: { id: req.params.id, userId: req.user.id } });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post('/api/industrial-offers/generate', authenticateJWT, async (req, res) => {
  try {
    const { offerData } = req.body;

    if (!offerData) {
      return res.status(400).json({
        success: false,
        error: 'offerData is required'
      });
    }

    // Validate required fields
    if (!offerData.candidateName || !offerData.candidateEmail || !offerData.position) {
      return res.status(400).json({
        success: false,
        error: 'candidateName, candidateEmail, and position are required'
      });
    }

    const result = await industrialOfferLetterService.generateOfferLetter(offerData, req.user.id);

    res.status(200).json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Error generating industrial offer letter:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to generate offer letter'
    });
  }
});

// Get offer letter details
app.get('/api/industrial-offers/:offerLetterId', authenticateJWT, async (req, res) => {
  try {
    const { offerLetterId } = req.params;

    const offerLetter = await industrialOfferLetterService.getOfferLetter(offerLetterId, req.user.id);

    res.status(200).json({
      success: true,
      data: offerLetter
    });

  } catch (error) {
    console.error('Error retrieving offer letter:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to retrieve offer letter'
    });
  }
});

// Get all offer letters for company with pagination
app.get('/api/industrial-offers', authenticateJWT, async (req, res) => {
  try {
    const { page, limit, status } = req.query;

    const result = await industrialOfferLetterService.getOfferLetters(req.user.id, {
      page: parseInt(page) || 1,
      limit: parseInt(limit) || 20,
      status
    });

    res.status(200).json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error('Error retrieving offer letters:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to retrieve offer letters'
    });
  }
});

// Generate download URL for offer letter
app.get('/api/industrial-offers/:offerLetterId/download-url', authenticateJWT, async (req, res) => {
  try {
    const { offerLetterId } = req.params;

    // Verify the offer letter belongs to the user's company
    const offerLetter = await industrialOfferLetterService.getOfferLetter(offerLetterId, req.user.id);

    const downloadUrl = await industrialOfferLetterService.generateDownloadUrl(offerLetter.s3Key);

    res.status(200).json({
      success: true,
      url: downloadUrl
    });

  } catch (error) {
    console.error('Error generating download URL:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to generate download URL'
    });
  }
});

// Update offer letter status
app.patch('/api/industrial-offers/:offerLetterId', authenticateJWT, async (req, res) => {
  try {
    const { offerLetterId } = req.params;
    const { updateData } = req.body;

    const updatedOfferLetter = await industrialOfferLetterService.updateOfferLetter(
      offerLetterId,
      req.user.id,
      updateData
    );

    res.status(200).json({
      success: true,
      data: updatedOfferLetter
    });

  } catch (error) {
    console.error('Error updating offer letter:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to update offer letter'
    });
  }
});

// Delete offer letter (soft delete)
app.delete('/api/industrial-offers/:offerLetterId', authenticateJWT, async (req, res) => {
  try {
    const { offerLetterId } = req.params;

    await industrialOfferLetterService.deleteOfferLetter(offerLetterId, req.user.id);

    res.status(200).json({
      success: true,
      message: 'Offer letter deleted successfully'
    });

  } catch (error) {
    console.error('Error deleting offer letter:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to delete offer letter'
    });
  }
});

// Send offer letter email to candidate and HR
app.post('/api/industrial-offers/:offerLetterId/send-email', authenticateJWT, async (req, res) => {
  try {
    const { offerLetterId } = req.params;

    console.log('📧 [API] Sending offer letter email for:', offerLetterId);

    const emailResult = await industrialOfferLetterService.sendOfferLetterEmail(offerLetterId, req.user.id);

    res.status(200).json({
      success: true,
      message: 'Offer letter sent successfully to candidate and HR',
      data: emailResult
    });

  } catch (error) {
    console.error('❌ [API] Error sending offer letter email:', error);
    res.status(500).json({
      success: false,
      error: error.message || 'Failed to send offer letter email'
    });
  }
});

// ==============================

// Finalize edited HTML -> PDF + email (optional alternative to /api/candidates/select)
app.post('/api/offers/finalize', authenticateJWT, async (req, res) => {
  try {
    const { candidateId, assessmentSessionId, editedHtml, offerData } = req.body;
    if (!editedHtml) {
      return res.status(400).json({ success: false, error: 'editedHtml is required' });
    }

    const assessment = await SqlModels.AssessmentSession.findByPk(assessmentSessionId || candidateId);
    if (!assessment) {
      return res.status(404).json({ success: false, error: 'Assessment session not found' });
    }
    const user = await SqlUser.findByPk(req.user.id);
    const candidateName = assessment.candidateEmail || 'Candidate';

    // naive sanitization (replace with sanitize-html in production)
    const safeHtml = String(editedHtml).replace(/<script[\s\S]*?<\/script>/gi, '');

    // Helpers to format values and fill placeholders
    const formatDate = (dateStr) => {
      if (!dateStr) return '';
      try {
        return new Date(dateStr).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
      } catch {
        return String(dateStr);
      }
    };

    const formatSalary = (amount, currency = (offerData?.currency || 'INR')) => {
      if (amount === undefined || amount === null || amount === '') return '';
      const n = Number(amount);
      const formatted = isNaN(n) ? String(amount) : n.toLocaleString('en-IN');
      const symbol = currency === 'INR' ? '₹' : (currency === 'USD' ? '$' : currency);
      return `${symbol}${formatted}`;
    };

    const buildCandidateFullBlock = () => {
      const parts = [
        candidateName,
        offerData?.candidateEmail,
        offerData?.candidateAddress
      ].filter(Boolean);
      return parts.join('<br/>');
    };

    const buildSalarySection = () => {
      const salaryFmt = formatSalary(offerData?.salary);
      return {
        earningsRows: '',        // optional: generate rows if you have breakdown
        deductionsRows: '',      // optional: generate rows if you have breakdown
        totalEarnings: salaryFmt,
        totalDeductions: '0',
        netSalary: salaryFmt,
        annualTakeHome: salaryFmt,
        salaryInWords: ''        // optional: add number-to-words later
      };
    };

    const fillTemplate = (html, map) =>
      Object.entries(map).reduce((acc, [k, v]) => acc.replace(new RegExp(`\\{{2}${k}\\}{2}`, 'g'), v ?? ''), html);

    // Reuse the same helpers here (formatDate, formatSalary, buildCandidateFullBlock, buildSalarySection, fillTemplate)
    const filledHtml = fillTemplate(safeHtml, {
      candidateFullBlock: (() => {
        const parts = [
          (offerData?.candidateName || candidateName),
          offerData?.candidateEmail,
          offerData?.candidateAddress
        ].filter(Boolean);
        return parts.join('<br/>');
      })(),
      startDate: formatDate(offerData?.startDate),
      interviewDate: formatDate(offerData?.interviewDate),
      salary: formatSalary(offerData?.salary),
      termsBlock: '',
      salaryMatrix: '',
      ...buildSalarySection()
    });

    // Use filledHtml for PDF
    const pdfBuffer = await new Promise((resolve, reject) => {
      htmlToPdf.create(filledHtml, { format: 'A4', border: '10mm' }).toBuffer((err, buffer) => {
        if (err) return reject(err);
        resolve(buffer);
      });
    });

    const fileName = `offer_letter_${(candidateName || 'candidate').replace(/\s+/g, '_')}_${Date.now()}.pdf`;
    const s3Key = `offer-letters/${fileName}`;

    // After:
    await uploadToS3(pdfBuffer, s3Key, 'application/pdf');

    // Add this pre-sign block (same style as sendReportToHR):
    const command = new GetObjectCommand({
      Bucket: process.env.MINIO_BUCKET_NAME,
      Key: s3Key
    });
    const offerLetterUrl = await presign(command, { expiresIn: 604800 }); // 7 days

    // Persist before sending — see services/offerRecordService.js. Without this
    // the +48h acceptance chaser has no offer row and no sentAt to count from.
    try {
      const { recordOfferSent } = require('./services/offerRecordService');
      await recordOfferSent({
        candidateId,
        assessmentSessionId: assessment.id,
        companyId: req.user.id,
        s3Key,
        filename: fileName,
        candidateName,
        candidateEmail: assessment.candidateEmail || offerData?.candidateEmail,
        position: offerData?.position || assessment.jobTitle,
        salary: offerData?.salary,
        startDate: offerData?.startDate,
        offerDetails: offerData,
      });
    } catch (e) {
      console.error('[OFFER] Failed to persist offer record (follow-ups will not run):', e?.message || e);
    }

    // Import both senders for clarity
    const { sendOfferLetter, sendOfferLetterToHR } = require('./services/interviewService');

    // Send to Candidate
    await sendOfferLetter({
      candidateName,
      candidateEmail: assessment.candidateEmail || offerData?.candidateEmail, // fallback added
      position: offerData?.position || assessment.jobTitle,
      salary: offerData?.salary,
      startDate: offerData?.startDate,
      companyName: offerData?.companyName || user?.companyName
    }, offerLetterUrl);

    // Send to HR
    await sendOfferLetterToHR({
      hrEmail: user.email,
      companyName: offerData?.companyName || user?.companyName,
      candidateName,
      position: offerData?.position || assessment.jobTitle,
      salary: offerData?.salary,
      startDate: offerData?.startDate,
      assessmentScore: assessment.testResult?.combinedScore || 'N/A',
      interviewRating: 'N/A'
    }, offerLetterUrl);

    return res.json({ success: true, s3Key });
  } catch (error) {
    console.error('Error finalizing offer:', error);
    return res.status(500).json({ success: false, error: 'Failed to finalize offer' });
  }
});

// Generate offer letter preview (PDF with letterhead)
app.post('/api/offers/preview', authenticateJWT, async (req, res) => {
  try {
    const { offerHtml, hasLetterhead, letterheadUrl } = req.body;

    if (!offerHtml) {
      return res.status(400).json({ success: false, error: 'offerHtml is required' });
    }

    // Use the offerLetterService to generate PDF with letterhead
    const { generatePDFFromHTMLWithLetterhead } = require('./services/offerLetterService');

    let pdfBuffer;

    if (hasLetterhead && letterheadUrl) {
      // Generate PDF with letterhead merging
      pdfBuffer = await generatePDFFromHTMLWithLetterhead(offerHtml, req.user.id);
    } else {
      // Generate PDF without letterhead
      const { generatePDFFromHTML } = require('./services/offerLetterService');
      pdfBuffer = await generatePDFFromHTML(offerHtml);
    }

    // Send PDF as response
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="offer_preview.pdf"');
    res.send(pdfBuffer);

  } catch (error) {
    console.error('Error generating offer preview:', error);
    res.status(500).json({ success: false, error: 'Failed to generate offer preview' });
  }
});


// Send professional rejection email
async function sendProfessionalRejectionEmail(data) {
  try {
    const { candidateName, candidateEmail, reason, customReason, feedback, jobTitle, interviewFeedback } = data;

    // Get rejection reason text
    let rejectionReasonText = '';
    switch (reason) {
      case 'requirements-not-matching':
        rejectionReasonText = 'The position requirements did not align with your current qualifications';
        break;
      case 'location-not-suitable':
        rejectionReasonText = 'The location requirements do not match your preferences';
        break;
      case 'resume-referred-other-roles':
        rejectionReasonText = 'We will keep your resume on file for future opportunities that may be a better fit';
        break;
      case 'custom':
        rejectionReasonText = customReason || 'We have decided to move forward with other candidates';
        break;
      default:
        rejectionReasonText = 'We have decided to move forward with other candidates';
    }

    // Create professional rejection email content
    const emailContent = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background-color: #f8f9fa; padding: 20px; border-radius: 8px; margin-bottom: 20px;">
          <h2 style="color: #333; margin: 0;">Thank You for Your Interest</h2>
        </div>
        
        <p>Dear ${candidateName},</p>
        
        <p>Thank you for your interest in the ${jobTitle} position and for taking the time to participate in our interview process. We appreciate the effort you put into your application and assessment.</p>
        
        <p>After careful consideration, we have decided not to move forward with your application at this time. ${rejectionReasonText}.</p>
        
        ${interviewFeedback ? `
        <div style="background-color: #fff3cd; padding: 15px; border-radius: 5px; margin: 20px 0;">
          <h3 style="color: #856404; margin-top: 0;">Interview Feedback</h3>
          <p style="margin: 5px 0;"><strong>Overall Rating:</strong> ${interviewFeedback.rating}/5</p>
          ${interviewFeedback.feedback ? `<p style="margin: 5px 0;"><strong>Feedback:</strong> ${interviewFeedback.feedback}</p>` : ''}
          ${interviewFeedback.strengths ? `<p style="margin: 5px 0;"><strong>Strengths:</strong> ${interviewFeedback.strengths}</p>` : ''}
          ${interviewFeedback.areasForImprovement ? `<p style="margin: 5px 0;"><strong>Areas for Improvement:</strong> ${interviewFeedback.areasForImprovement}</p>` : ''}
        </div>
        ` : ''}
        
        ${feedback ? `
        <p><strong>Additional Feedback:</strong> ${feedback}</p>
        ` : ''}
        
        <p>We encourage you to continue pursuing opportunities that align with your career goals. We will keep your information on file and may reach out if future positions become available that might be a better fit.</p>
        
        <p>Thank you again for your interest in joining our team.</p>
        
        <div style="margin-top: 30px;">
          <p>Best regards,<br>
          The HR Team</p>
        </div>
      </div>
    `;

    // Send email using nodemailer
    const mailOptions = {
      from: `"SkillMatrix HR Team" <${process.env.SMTP_USER}>`,
      to: candidateEmail,
      subject: `Update on Your Application for ${jobTitle}`,
      html: emailContent
    };

    console.log(`📧 Sending rejection email to: ${candidateEmail}`);
    await transporter.sendMail(mailOptions);
    console.log(`✅ Professional rejection email sent successfully to ${candidateEmail}`);

  } catch (error) {
    console.error('Error sending rejection email:', error);
    throw error;
  }
}

// Reject candidate
app.post('/api/candidates/reject', authenticateJWT, async (req, res) => {
  try {
    const { candidateId, assessmentSessionId, rejectionData, interviewFeedback } = req.body;

    // Get assessment session data
    const assessment = await SqlModels.AssessmentSession.findByPk(assessmentSessionId || candidateId);

    if (!assessment) {
      return res.status(404).json({
        success: false,
        error: 'Assessment session not found'
      });
    }

    // Create candidate data from assessment
    const candidate = {
      _id: assessment.id,
      name: assessment.candidateEmail,
      email: assessment.candidateEmail
    };

    // Generate professional rejection email
    await sendProfessionalRejectionEmail({
      candidateName: candidate.name,
      candidateEmail: candidate.email,
      reason: rejectionData.reason,
      customReason: rejectionData.customReason,
      feedback: rejectionData.feedback,
      jobTitle: assessment.jobTitle,
      interviewFeedback: interviewFeedback
    });

    // Upsert so each session keeps exactly one current decision (re-deciding
    // overwrites the previous record instead of stacking duplicates).
    const { CandidateDecision: SqlCandidateDecision } = require('./models/sequelize');
    let decision = await SqlCandidateDecision.findOne({
      where: { assessmentSessionId: assessment.id }
    });
    if (decision) {
      await decision.update({
        candidateId,
        assessmentSessionId: assessment.id,
        decision: 'rejected',
        rejectionReason: rejectionData.reason,
        customRejectionReason: rejectionData.customReason,
        rejectionFeedback: rejectionData.feedback,
        interviewFeedback: interviewFeedback,
        emailSent: true,
        emailSentAt: new Date(),
        rejectionLetterGenerated: true,
        decidedById: req.user.id,
        decidedAt: new Date()
      });
    } else {
      await SqlCandidateDecision.create({
        candidateId,
        assessmentSessionId: assessment.id,
        decision: 'rejected',
        rejectionReason: rejectionData.reason,
        customRejectionReason: rejectionData.customReason,
        rejectionFeedback: rejectionData.feedback,
        interviewFeedback: interviewFeedback,
        emailSent: true,
        emailSentAt: new Date(),
        rejectionLetterGenerated: true,
        decidedById: req.user.id,
        decidedAt: new Date()
      });
    }

    res.status(200).json({
      success: true,
      message: 'Candidate rejected and notification sent'
    });

  } catch (error) {
    console.error('Error rejecting candidate:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to reject candidate'
    });
  }
});

// Send interview invitation email to candidate and HR
app.post('/api/interviews/send-invitation', authenticateJWT, async (req, res) => {
  try {
    const { sendInterviewInvitation } = require('./services/interviewEmailService');
    const result = await sendInterviewInvitation(
      req.body.candidateId,
      req.body.assessmentSessionId,
      req.body.interviewDetails,
      req.user.id
    );
    res.status(200).json(result);
  } catch (error) {
    console.error('Error sending interview invitation:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to send interview invitation'
    });
  }
});

// Get all candidate decisions for the current user
app.get('/api/candidate-decisions', authenticateJWT, async (req, res) => {
  try {
    const decisions = await SqlModels.CandidateDecision.findAll({
      where: { decidedById: req.user.id },
      include: [
        { model: SqlModels.ScheduledTest, as: 'scheduledTest', required: false },
        { model: SqlModels.Interview, as: 'interview', required: false }
      ],
      order: [['decidedAt', 'DESC']]
    });

    res.status(200).json(decisions);
  } catch (error) {
    console.error('Error fetching candidate decisions:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch candidate decisions'
    });
  }
});

// ==============================

// Document Collection Routes
// Not gated behind authenticateJWT here: candidates reach GET /:id and
// POST /upload from an emailed link with no login session. The HR-only
// endpoints (list, request, verify, templates, etc.) apply authenticateJWT
// themselves inside documentCollectionRoutes.js.
const documentCollectionRoutes = require('./routes/documentCollectionRoutes');
app.use('/api/document-collection', documentCollectionRoutes);

// Lead Capture Routes (No authentication required)
const leadRoutes = require('./routes/leadRoutes');
app.use('/api', leadRoutes.router); // Use the router property

// Health check endpoint
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    memory: process.memoryUsage(),
    version: process.env.npm_package_version || '1.0.0'
  });
});

app.set('trust proxy', true); // or a specific number if you're behind multiple proxies
function startServer(port) {
  if (server.listening) {
    return;
  }

  server.listen(port, async () => {
    console.log(`Server running on http://localhost:${port}`);

    // Test MinIO connection on startup
    await testStorageConnection();

    // Initialize Excel file for leads if it doesn't exist
    try {
      await leadRoutes.initializeExcelFile();
      console.log('✅ Lead Excel file initialization completed');
    } catch (error) {
      console.error('❌ Failed to initialize lead Excel file:', error);
    }

    // Save admin details on server start
    saveAdmin();
    ensureCleanTempDir();
  });

  server.removeAllListeners('error');
  server.once('error', async (error) => {
    if (error.code === 'EADDRINUSE') {
      console.warn(`Port ${port} is busy; trying ${port + 1}`);
      server.close(() => startServer(port + 1));
    } else {
      console.error('Server startup error:', error);
      process.exit(1);
    }
  });
}

startServer(PORT);
