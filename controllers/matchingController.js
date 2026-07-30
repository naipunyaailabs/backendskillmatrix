const { Op } = require('sequelize');
const { Resume, JobDescription, ApiResponse, AssessmentSession, TestResult, ScheduledTest, JobPoster, JobPost, Application, Candidate } = require('../models/sequelize');
const { mergeCaptureCandidates } = require('../utils/mergeCaptureCandidates');
const { handleAutomaticJobPosting, postExternalChannels } = require('../services/externalJobPostingService');
const { resolveForUser } = require('../services/identityService');
const matchService = require('../services/matchService');

// axios/FormData/calculateHash/storageService/sendConsentMail moved with the
// matching pipeline into services/matchService.js.

function setSocketIO(socketIO) {
  // The pipeline (and its emitter) now live in matchService; this export stays
  // the single place callers configure the socket.
  matchService.setSocketIO(socketIO);
}

exports.submit = async (req, res, next) => {
  let duplicateCount = 0;
  try {
    const { files } = req;
    if (!files || !files.resumes || !files.job_description) {
      return res.status(400).json({ error: 'Resumes and job descriptions are required.' });
    }

    const results = [];
    const failures = [];

    // The pipeline itself lives in services/matchService.js so extension
    // captures run the identical path. This controller is now just the HTTP
    // adapter: multer shapes in, legacy response shape out.
    for (const jobDescription of files.job_description) {
      const batch = await matchService.runMatchBatch({
        userId: req.user.id,
        resumes: files.resumes.map((r) => ({ buffer: r.buffer, filename: r.originalname })),
        jd: { buffer: jobDescription.buffer, filename: jobDescription.originalname },
      });

      for (const r of batch.results) {
        if (r.reused) duplicateCount++;
        results.push({
          resumeId: r.resumeId,
          jobDescriptionId: r.jobDescriptionId,
          matchingResult: r.matchingResult,
        });
      }
      // The legacy response keys this `resume`, not `filename`.
      for (const f of batch.failures) {
        failures.push({ resume: f.filename, reason: f.reason });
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
    // candidateConsent is a JSON-string column with a parse-on-read getter (see
    // models/sequelize/apiResponse.js) — Sequelize can't push a nested-object
    // where clause into SQL against it (throws "unknown operator"), so filter
    // in JS after fetching, same as candidateFiltering does for its own JSON
    // fields above.
    const allResponses = await ApiResponse.findAll({ order: [['createdAt', 'DESC']] });
    const sharedResponses = allResponses.filter(r => r.candidateConsent?.allowedToShare === true);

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

    // Fourth source: profiles captured from LinkedIn/Naukri by the browser
    // extension. Only unmatched ones — matched captures already arrive above
    // through ApiResponse with a real score. See utils/mergeCaptureCandidates.js.
    let captureCandidates = [];
    try {
      const captures = await Candidate.findAll({
        where: { userId: req.user.id },
        order: [['createdAt', 'DESC']],
      });
      captureCandidates = mergeCaptureCandidates(captures.map((c) => c.get({ plain: true })), seenEmails, jdMetaMap);
    } catch (e) {
      // A capture-table problem must not take down the whole candidate list.
      console.error('Capture source failed:', e?.message || e);
    }

    const allCandidates = [...enrichedResponses, ...scheduledCandidates, ...applicationCandidates, ...captureCandidates];
    const identityMap = await resolveForUser(req.user.id).catch(() => new Map());
    allCandidates.forEach((c) => {
      const email = (c.matchingResult?.[0]?.["Resume Data"]?.email || '').toLowerCase();
      // Emailless captures need their own identity, or they would all collapse
      // onto the shared `email:` key.
      c.canonicalId = identityMap.get(email)?.canonicalId
        || (email ? `email:${email}` : `capture:${c.candidateId || c.id}`);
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

// Dedicated lean endpoint for the "Quick Schedule from an existing candidate"
// dropdown in ScheduleTestForm.jsx. That dropdown used to call
// candidateFiltering (built for the full All Candidates table) purely to read
// name/email/jobTitle/resumeId/jobDescriptionId — 4.2-8.2s and ~213KB measured
// live for a handful of fields. This touches ONLY ApiResponse plus one batched
// Resume/JobDescription filename lookup — no TestResult/AssessmentSession
// whole-table scans, no ScheduledTest/Application/Candidate merge.
exports.quickScheduleCandidates = async (req, res, next) => {
  try {
    const responses = await ApiResponse.findAll({
      where: { userId: req.user.id },
      attributes: ['id', 'resumeId', 'jobDescriptionId', 'matchingResult'],
      order: [['createdAt', 'DESC']],
    });

    const resumeIds = [...new Set(responses.map((r) => r.resumeId).filter(Boolean))];
    const jdIds = [...new Set(responses.map((r) => r.jobDescriptionId).filter(Boolean))];

    const [resumeDocs, jdDocs] = await Promise.all([
      resumeIds.length ? Resume.findAll({ where: { id: { [Op.in]: resumeIds } }, attributes: ['id', 'filename'] }) : [],
      jdIds.length ? JobDescription.findAll({ where: { id: { [Op.in]: jdIds } }, attributes: ['id', 'filename'] }) : [],
    ]);
    const resumeFilenameMap = new Map(resumeDocs.map((r) => [r.id, r.filename]));
    const jdFilenameMap = new Map(jdDocs.map((jd) => [jd.id, jd.filename]));

    const seen = new Set();
    const candidates = [];
    for (const r of responses) {
      const rd = r.matchingResult?.[0]?.['Resume Data'] || {};
      const email = (rd.email || '').trim();
      if (!email || !r.resumeId || !r.jobDescriptionId) continue;
      if (seen.has(email)) continue;
      seen.add(email);

      candidates.push({
        key: r.id,
        name: rd.name || email,
        email,
        jobTitle: rd['Job Title'] || '',
        resumeId: r.resumeId,
        jobDescriptionId: r.jobDescriptionId,
        resumeFilename: resumeFilenameMap.get(r.resumeId) || null,
        jdFilename: jdFilenameMap.get(r.jobDescriptionId) || null,
      });
    }

    res.status(200).json(candidates);
  } catch (error) {
    console.error('Error fetching quick-schedule candidates:', error.message);
    res.status(500).json({ error: 'Failed to fetch candidates for quick schedule' });
  }
};

module.exports.setSocketIO = setSocketIO;
