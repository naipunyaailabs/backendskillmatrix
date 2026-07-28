const axios = require('axios');
const FormData = require('form-data');
const { Op } = require('sequelize');
const { Resume, JobDescription, ApiResponse, AssessmentSession, TestResult, ScheduledTest, JobPoster, JobPost, Application } = require('../models/sequelize');
const { calculateHash } = require('../utils/hash');
const { storageService } = require('../utils/storage');
const { handleAutomaticJobPosting, postExternalChannels } = require('../services/externalJobPostingService');
const sendConsentEmail = require('../services/sendConsentMail');
const { resolveForUser } = require('../services/identityService');

let io;

function setSocketIO(socketIO) {
  io = socketIO;
}

const emitApiResponseUpdate = (newResponse) => {
  if (io) io.emit('apiResponseUpdated', newResponse);
};

exports.submit = async (req, res, next) => {
  let duplicateCount = 0;
  try {
    const { files } = req;
    if (!files || !files.resumes || !files.job_description) {
      return res.status(400).json({ error: 'Resumes and job descriptions are required.' });
    }

    const results = [];
    const failures = [];

    for (const jobDescription of files.job_description) {
      const jdHash = calculateHash(jobDescription.buffer);
      let jobDescDoc = await JobDescription.findOne({ where: { hash: jdHash } });
      if (!jobDescDoc) {
        const jdKey = `job_descriptions/${Date.now()}_${jobDescription.originalname}`;
        await storageService.upload(jdKey, jobDescription.buffer, 'application/pdf');
        jobDescDoc = await JobDescription.create({ title: jobDescription.originalname, s3Key: jdKey, filename: jobDescription.originalname, hash: jdHash, userId: req.user.id });
      }

      // Resolve/store every resume first, and filter out ones already matched
      // against this JD, so the matching service only sees genuinely new work.
      const pending = [];
      for (const resume of files.resumes) {
        const resumeHash = calculateHash(resume.buffer);
        let resumeDoc = await Resume.findOne({ where: { hash: resumeHash } });
        if (!resumeDoc) {
          const resumeKey = `resumes/${Date.now()}_${resume.originalname}`;
          await storageService.upload(resumeKey, resume.buffer, 'application/pdf');
          resumeDoc = await Resume.create({ title: resume.originalname, s3Key: resumeKey, filename: resume.originalname, hash: resumeHash, userId: req.user.id });
        }

        const existingResponse = await ApiResponse.findOne({ where: { hash: `${resumeHash}-${jdHash}` } });
        if (existingResponse) {
          duplicateCount++;
          results.push({ resumeId: resumeDoc.id, jobDescriptionId: jobDescDoc.id, matchingResult: existingResponse.matchingResult });
          continue;
        }

        pending.push({ resume, resumeHash, resumeDoc });
      }

      if (pending.length === 0) continue;

      // One request for the whole batch. Sending one resume per request made the
      // matching service re-extract the job description every single time - the
      // dominant cost of a multi-resume submission.
      const postMatch = async (entries) => {
        const fd = new FormData();
        for (const { resume } of entries) {
          fd.append('resumes', resume.buffer, resume.originalname);
        }
        fd.append('job_description', jobDescription.buffer, jobDescription.originalname);
        const r = await axios.post(process.env.RESUME_JD_MATCHING, fd, { headers: fd.getHeaders(), timeout: 300000 });
        return r.data;
      };

      // matchedByIndex[i] holds the match payload for pending[i].
      const matchedByIndex = new Array(pending.length).fill(null);
      const errorByIndex = new Array(pending.length).fill(null);

      try {
        const d = await postMatch(pending);
        const batch = d?.['POST Response'] || [];
        for (const entry of batch) {
          const i = typeof entry.resumeIndex === 'number' ? entry.resumeIndex : batch.indexOf(entry);
          if (i >= 0 && i < pending.length) matchedByIndex[i] = [entry];
        }
        for (const e of (d?.errors || [])) {
          if (typeof e.resumeIndex === 'number') errorByIndex[e.resumeIndex] = e.error;
        }
      } catch (e) {
        const reason = e.response?.data?.errors?.[0]?.error || e.response?.data?.error || e.message;
        for (let i = 0; i < pending.length; i++) errorByIndex[i] = reason;
      }

      // OCR fallback, only for resumes whose failure looks like unreadable text.
      const isTextExtractionError = (msg) => {
        if (!msg || typeof msg !== 'string') return false;
        const triggers = ['no text', 'text extraction', 'empty pdf', 'unable to read', 'cannot extract', 'no content', 'blank page', 'text not found', 'could not extract', 'failed to process'];
        return triggers.some(t => msg.toLowerCase().includes(t));
      };

      for (let i = 0; i < pending.length; i++) {
        if (matchedByIndex[i] || !isTextExtractionError(errorByIndex[i])) continue;
        try {
          const { ocrPdfToText, buildTextPdf } = require('../services/ocrService');
          const ocrText = await ocrPdfToText(pending[i].resume.buffer);
          if (ocrText && ocrText.length > 50) {
            const textPdf = await buildTextPdf(ocrText, pending[i].resume.originalname);
            const retry = await postMatch([
              { resume: { buffer: textPdf, originalname: pending[i].resume.originalname } },
            ]);
            const first = retry?.['POST Response']?.[0];
            if (first) {
              matchedByIndex[i] = [first];
              errorByIndex[i] = null;
            }
          }
        } catch (ocrErr) {
          console.error('OCR fallback failed:', ocrErr.message);
        }
      }

      for (let i = 0; i < pending.length; i++) {
        const { resume, resumeHash, resumeDoc } = pending[i];
        const matchPayload = matchedByIndex[i];

        if (matchPayload) {
          const savedResponse = await ApiResponse.create({
            resumeId: resumeDoc.id, jobDescriptionId: jobDescDoc.id,
            matchingResult: matchPayload, hash: `${resumeHash}-${jdHash}`,
            userId: req.user.id
          });

          const extractedEmail = matchPayload?.[0]?.["Resume Data"]?.email;
          if (extractedEmail) {
            // Fire-and-forget: an SMTP round-trip per candidate inside the
            // request path added seconds to every submission.
            setImmediate(() => {
              sendConsentEmail(extractedEmail, savedResponse.id)
                .catch((err) => console.error('Consent email failed:', err.message));
            });
          }
          emitApiResponseUpdate(savedResponse);
          results.push({ resumeId: resumeDoc.id, jobDescriptionId: jobDescDoc.id, matchingResult: matchPayload });
        } else {
          failures.push({ resume: resume.originalname, reason: errorByIndex[i] || 'Matching failed' });
        }
      }
    }

    // AI matching is unlimited — usage counters are no longer tracked/enforced here.

    if (files.job_description && files.job_description.length > 0) {
      const jobDescriptionFile = files.job_description[0];
      setImmediate(async () => {
        try {
          const jobPostResult = await handleAutomaticJobPosting(jobDescriptionFile.buffer, jobDescriptionFile.originalname, req.user.email);
          if (jobPostResult.success) console.log('Automatic job post created:', jobPostResult.publicUrl);
        } catch (error) {
          console.error('Error in automatic job posting:', error.message);
        }
      });
    }

    res.status(200).json({ message: 'Files processed and stored successfully.', results, duplicateCount, failures });
  } catch (error) {
    console.error('Upload Error:', error.message);
    res.status(500).json({ error: 'File processing failed', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
};

exports.recommendations = async (req, res, next) => {
  try {
    // TODO: SEQUELIZE - candidateConsent is a JSON column. MSSQL nested JSON filtering may
    // require raw SQL (JSON_VALUE). The object-form where below may not be honored by the
    // dialect; verify against the configured database.
    const query = { candidateConsent: { allowedToShare: true } };
    const sharedResponses = await ApiResponse.findAll({ where: query, order: [['createdAt', 'DESC']] });

    const testScores = await TestResult.findAll();
    const sessions = await AssessmentSession.findAll();

    const enrichedResponses = sharedResponses.map(candidate => {
      const email = candidate.matchingResult?.[0]?.["Resume Data"]?.email;
      const testScore = testScores.find(ts => ts.candidateEmail === email);
      const session = sessions.find(s => s.candidateEmail === email);
      return { ...candidate.get({ plain: true }), testScore: testScore || null, assessmentSession: session || null };
    });

    res.status(200).json(enrichedResponses);
  } catch (error) {
    console.error('Error fetching recommended candidates:', error.message);
    res.status(500).json({ error: 'Failed to fetch recommended candidates.' });
  }
};

exports.candidateFiltering = async (req, res, next) => {
  try {
    const responses = await ApiResponse.findAll({ where: { userId: req.user.id }, order: [['createdAt', 'DESC']] });

    const testScores = await TestResult.findAll();
    const sessions = await AssessmentSession.findAll();

    // Batch-fetch Resume and JobDescription metadata (filename) so the Quick
    // Schedule dropdown can display which stored documents will be reused —
    // avoids N+1 queries by collecting all IDs first, then a single Op.in query.
    const resumeIds = [...new Set(responses.map(r => r.resumeId).filter(Boolean))];
    const jdIds = [...new Set(responses.map(r => r.jobDescriptionId).filter(Boolean))];

    const [resumeDocs, jdDocs] = await Promise.all([
      resumeIds.length
        ? Resume.findAll({ where: { id: { [Op.in]: resumeIds } }, attributes: ['id', 'filename', 'title'] })
        : [],
      jdIds.length
        ? JobDescription.findAll({ where: { id: { [Op.in]: jdIds } }, attributes: ['id', 'filename', 'title'] })
        : [],
    ]);

    const resumeMetaMap = new Map(resumeDocs.map(r => [r.id, { id: r.id, filename: r.filename, title: r.title }]));
    const jdMetaMap = new Map(jdDocs.map(jd => [jd.id, { id: jd.id, filename: jd.filename, title: jd.title }]));

    const enrichedResponses = responses.map(candidate => {
      const plain = candidate.get({ plain: true });
      const email = plain.matchingResult?.[0]?.["Resume Data"]?.email;
      const testScore = testScores.find(ts => ts.candidateEmail === email);
      const session = sessions.find(s => s.candidateEmail === email);
      // Replace raw UUIDs with enriched objects so the frontend can read
      // resumeId.filename and jobDescriptionId.filename directly.
      return {
        ...plain,
        source: 'match',
        testScore: testScore || null,
        assessmentSession: session || null,
        resumeId: resumeMetaMap.get(plain.resumeId) || plain.resumeId,
        jobDescriptionId: jdMetaMap.get(plain.jobDescriptionId) || plain.jobDescriptionId,
      };
    });

    const seenEmails = new Set(
      enrichedResponses.map(c => (c.matchingResult?.[0]?.["Resume Data"]?.email || '').toLowerCase()).filter(Boolean)
    );

    const jobDescriptions = await JobDescription.findAll();
    const jdMap = new Map(jobDescriptions.map(jd => [jd.id, jd]));

    const makeCandidate = (idPrefix, doc, { name, email, phone, jobTitle, resumeId, jobDescriptionId, createdAt, source }) => ({
      id: `${idPrefix}_${doc.id}`, source, createdAt: createdAt || doc.createdAt || new Date(),
      resumeId: resumeId || null, jobDescriptionId: jobDescriptionId || (jobTitle ? { title: jobTitle } : null),
      matchingResult: [{"Resume Data": { name: name || email, email, mobile_number: phone || '', "Job Title": jobTitle || 'N/A', "Matching Percentage": 0, skills: [] }, Analysis: {}}],
      testScore: testScores.find(ts => ts.candidateEmail === email) || null,
      assessmentSession: sessions.find(s => s.candidateEmail === email) || null,
    });

    const scheduledTests = await ScheduledTest.findAll({ where: { userId: req.user.id }, order: [['createdAt', 'DESC']] });

    // For scheduled-test candidates also enrich resume/JD metadata so they show
    // filenames in the dropdown just like ApiResponse-sourced candidates.
    const stResumeIds = [...new Set(scheduledTests.map(st => st.resumeId).filter(Boolean))];
    const stJdIds = [...new Set(scheduledTests.map(st => st.jobDescriptionId).filter(Boolean))];
    const newResumeIds = stResumeIds.filter(id => !resumeMetaMap.has(id));
    const newJdIds = stJdIds.filter(id => !jdMetaMap.has(id));

    if (newResumeIds.length || newJdIds.length) {
      const [stResumes, stJds] = await Promise.all([
        newResumeIds.length ? Resume.findAll({ where: { id: { [Op.in]: newResumeIds } }, attributes: ['id', 'filename', 'title'] }) : [],
        newJdIds.length ? JobDescription.findAll({ where: { id: { [Op.in]: newJdIds } }, attributes: ['id', 'filename', 'title'] }) : [],
      ]);
      stResumes.forEach(r => resumeMetaMap.set(r.id, { id: r.id, filename: r.filename, title: r.title }));
      stJds.forEach(jd => jdMetaMap.set(jd.id, { id: jd.id, filename: jd.filename, title: jd.title }));
    }

    const scheduledCandidates = [];
    for (const st of scheduledTests) {
      const email = (st.candidateEmail || '').toLowerCase();
      if (!email || seenEmails.has(email)) continue;
      seenEmails.add(email);
      const jd = jdMap.get(st.jobDescriptionId);
      const enrichedResumeId = resumeMetaMap.get(st.resumeId) || st.resumeId || null;
      const enrichedJdId = jdMetaMap.get(st.jobDescriptionId) || st.jobDescriptionId || null;
      scheduledCandidates.push(makeCandidate('st', st, {
        name: st.candidateName, email: st.candidateEmail, jobTitle: jd ? jd.title : undefined,
        resumeId: enrichedResumeId,
        jobDescriptionId: enrichedJdId,
        createdAt: st.createdAt, source: 'scheduled-test',
      }));
    }

    // Job-portal applicants: candidates who applied to a JobPost posted by this
    // user (matched via JobPoster.email === req.user.email). These come in through
    // the public application flow and have no ApiResponse match, so without this
    // step they show in the recruiter dashboard but never in All Candidates.
    const applicationCandidates = [];
    const poster = await JobPoster.findOne({ where: { email: req.user.email } });
    if (poster) {
      const jobs = await JobPost.findAll({ where: { postedById: poster.id } });
      const jobMap = jobs.reduce((m, j) => { m[String(j.id)] = j; return m; }, {});
      const applications = await Application.findAll({ where: { jobId: jobs.map(j => j.id) }, order: [['appliedAt', 'DESC']] });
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

    const allCandidates = [...enrichedResponses, ...scheduledCandidates, ...applicationCandidates];
    const identityMap = await resolveForUser(req.user.id).catch(() => new Map());
    allCandidates.forEach((c) => {
      const email = (c.matchingResult?.[0]?.["Resume Data"]?.email || '').toLowerCase();
      c.canonicalId = identityMap.get(email)?.canonicalId || `email:${email}`;
    });
    res.status(200).json(allCandidates);
  } catch (error) {
    console.error('Candidate filtering error:', error.message);
    res.status(500).json({ error: 'Failed to fetch candidate filtering data.' });
  }
};

exports.segmentedCandidates = async (req, res, next) => {
  try {
    const now = new Date();
    const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    const responses = await ApiResponse.findAll({ where: { userId: req.user.id }, order: [['createdAt', 'DESC']] });

    const testScores = await TestResult.findAll();
    const sessions = await AssessmentSession.findAll();

    const enrichedResponses = responses.map(candidate => {
      const email = candidate.matchingResult?.[0]?.["Resume Data"]?.email;
      return { ...candidate.get({ plain: true }), testScore: testScores.find(ts => ts.candidateEmail === email) || null, assessmentSession: sessions.find(s => s.candidateEmail === email) || null };
    });

    const recent = enrichedResponses.filter(c => new Date(c.createdAt) >= oneWeekAgo);
    const history = enrichedResponses.filter(c => new Date(c.createdAt) < oneWeekAgo);

    res.status(200).json({ recent, history });
  } catch (error) {
    console.error('Error fetching segmented candidates:', error.message);
    res.status(500).json({ error: 'Failed to fetch segmented candidates.' });
  }
};

exports.consent = async (req, res, next) => {
  const { apiResponseId } = req.params;
  const { allow } = req.query;

  try {
    if (allow !== 'true') return res.status(400).send('Invalid or missing consent flag.');

    const [updatedCount] = await ApiResponse.update(
      { candidateConsent: { allowedToShare: true, respondedAt: new Date() } },
      { where: { id: apiResponseId } }
    );

    if (!updatedCount) return res.status(404).send('Consent not found');

    try {
      const updated = await ApiResponse.findByPk(apiResponseId);
      const plain = updated ? updated.get({ plain: true }) : null;
      // populate resumeId/jobDescriptionId titles (Mongoose populate equivalent)
      if (plain && plain.resumeId) {
        const resume = await Resume.findByPk(plain.resumeId, { attributes: ['id', 'title', 'filename'] });
        if (resume) plain.resumeId = resume.get({ plain: true });
      }
      if (plain && plain.jobDescriptionId) {
        const jd = await JobDescription.findByPk(plain.jobDescriptionId, { attributes: ['id', 'title', 'filename'] });
        if (jd) plain.jobDescriptionId = jd.get({ plain: true });
      }
      if (io) io.emit('apiResponseUpdated', plain);
    } catch (emitErr) {
      console.error('Error emitting apiResponseUpdated after consent:', emitErr);
    }

    res.send(`
      <html><head><title>Consent Submitted</title>
      <style>body{font-family:'Segoe UI',sans-serif;background:linear-gradient(135deg,#4f46e5,#6ee7b7);color:#fff;height:100vh;margin:0;display:flex;align-items:center;justify-content:center;}.card{background:rgba(255,255,255,0.1);border-radius:16px;padding:30px 40px;text-align:center;max-width:500px;}h1{font-size:2.5rem;}.checkmark{font-size:4rem;color:#10b981;}</style></head>
      <body><div class="card"><div class="checkmark">&#10003;</div><h1>Thank You!</h1><p>Your consent has been recorded successfully.</p></div></body></html>
    `);
  } catch (error) {
    console.error('Consent update error:', error);
    res.status(500).send('Server error while updating consent.');
  }
};

module.exports.setSocketIO = setSocketIO;
