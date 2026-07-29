const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const FormData = require('form-data');
const { User, JobDescription, Resume, Candidate } = require('../models/sequelize');
const { calculateHash } = require('../utils/hash');
const { storageService } = require('../utils/storage');
const { candidateDedupeHash, validateIngestPayload } = require('../utils/candidateIngest');

const JWT_SECRET = process.env.JWT_SECRET;

// Kicks off the background match after the response has already been sent.
// Errors are swallowed here on purpose: runCandidateMatch records its own
// failure on the candidate row, and an unhandled rejection inside setImmediate
// would take the process down.
function dispatchMatch(candidate, matchStatus) {
  if (matchStatus !== 'pending') return;
  setImmediate(() => {
    const { runCandidateMatch } = require('../services/matchService');
    runCandidateMatch(candidate.id).catch((e) =>
      console.error('[extension] background match failed:', e?.message || e)
    );
  });
}

// The resume-extraction service (skillmatrix-apis) lives on the same origin as the
// matching service. Reuse RESUME_JD_MATCHING's origin so no new env var is needed.
function apisExtractUrl() {
  try {
    return `${new URL(process.env.RESUME_JD_MATCHING).origin}/extract-resume`;
  } catch (_) {
    return 'http://localhost:3001/extract-resume';
  }
}

exports.login = async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ message: 'Email and password are required.' });
    const user = await User.findOne({ where: { email } });
    if (!user) return res.status(400).json({ message: 'Invalid email or password.' });
    const ok = await bcrypt.compare(password, user.password);
    if (!ok) return res.status(400).json({ message: 'Invalid email or password.' });
    if (!user.isAdmin) {
      if (!user.isEmailVerified) {
        return res.status(400).json({ message: 'Please verify your email first.' });
      }
      if (!user.isApproved) {
        return res.status(400).json({ message: 'Your account is pending admin approval.' });
      }
      if (user.subscriptionPlan === 'trial' && user.subscriptionExpiresAt && new Date() > user.subscriptionExpiresAt) {
        return res.status(400).json({ message: 'Trial expired. Contact admin.' });
      }
    }
    const token = jwt.sign({ id: user.id, isAdmin: user.isAdmin, email: user.email }, JWT_SECRET, { expiresIn: '1h' });
    res.status(200).json({
      token,
      user: { id: user.id, email: user.email, fullName: user.fullName, isAdmin: user.isAdmin },
    });
  } catch (error) {
    console.error('[extension] login error:', error.message);
    res.status(500).json({ message: 'Server error.' });
  }
};

exports.listJobs = async (req, res) => {
  try {
    const jds = await JobDescription.findAll({
      where: { userId: req.user.id },
      order: [['uploadedAt', 'DESC']],
      attributes: ['id', 'title'],
    });
    res.status(200).json(jds.map((jd) => ({ id: jd.id, title: jd.title })));
  } catch (error) {
    console.error('[extension] listJobs error:', error.message);
    res.status(500).json({ error: 'Failed to fetch jobs' });
  }
};

exports.ingest = async (req, res) => {
  try {
    // Body arrives either as JSON (scrape path) or multipart (file path).
    // For multipart, parsedData is a JSON string field and the file is `resume`.
    let body = req.body || {};
    if (typeof body.parsedData === 'string') {
      try { body.parsedData = JSON.parse(body.parsedData); } catch (_) { /* leave as-is; validation will reject */ }
    }

    const check = validateIngestPayload(body);
    if (!check.ok) return res.status(400).json({ errors: check.errors });
    const { source, sourceUrl, jobDescriptionId, parsedData } = check.value;

    // Ownership-check the JD BEFORE storing anything. Previously this id was
    // written through unchecked — harmless while nothing read it, but a real
    // authz hole now that it drives a background match against that JD.
    // Deliberately checked ahead of the upload below, so a rejected ingest
    // cannot leave an orphaned blob behind.
    if (jobDescriptionId) {
      const ownedJd = await JobDescription.findOne({
        where: { id: jobDescriptionId, userId: req.user.id },
        attributes: ['id'],
      });
      // Same message whether the JD is absent or belongs to someone else, so
      // this endpoint cannot be used to probe for valid ids.
      if (!ownedJd) return res.status(400).json({ errors: ['jobDescriptionId not found'] });
    }

    // A capture with a job attached is queued for matching; without one there is
    // nothing to match against.
    const matchStatus = jobDescriptionId ? 'pending' : 'skipped';

    // Optional resume file -> store in blob storage + Resume row (mirrors matchingController).
    let resumeId = null;
    if (req.file && req.file.buffer) {
      const resumeHash = calculateHash(req.file.buffer);
      let resumeDoc = await Resume.findOne({ where: { hash: resumeHash } });
      if (!resumeDoc) {
        const key = `resumes/${Date.now()}_${req.file.originalname}`;
        await storageService.upload(key, req.file.buffer, req.file.mimetype || 'application/pdf');
        resumeDoc = await Resume.create({
          title: req.file.originalname, s3Key: key, filename: req.file.originalname,
          hash: resumeHash, userId: req.user.id,
        });
      }
      resumeId = resumeDoc.id;
    }

    const dedupeHash = candidateDedupeHash(req.user.id, {
      email: parsedData.email, phone: parsedData.phone, sourceUrl, name: parsedData.name,
    });

    const existing = await Candidate.findOne({ where: { dedupeHash } });
    if (existing) {
      await existing.update({
        name: parsedData.name || existing.name,
        email: parsedData.email || existing.email,
        phone: parsedData.phone || existing.phone,
        source, sourceUrl, jobDescriptionId, parsedData,
        resumeId: resumeId || existing.resumeId,
        // Reset the match state: re-capturing against a new JD must re-run,
        // otherwise a stale 'matched' row keeps an outdated score forever.
        matchStatus,
        matchError: null,
        apiResponseId: null,
        matchedAt: null,
      });
      res.status(200).json({ candidate: existing, updated: true });
      return dispatchMatch(existing, matchStatus);
    }

    const candidate = await Candidate.create({
      userId: req.user.id,
      name: parsedData.name || '', email: parsedData.email || '', phone: parsedData.phone || '',
      source, sourceUrl, jobDescriptionId, resumeId, parsedData, dedupeHash,
      matchStatus,
    });
    // Respond first — matching takes a matching-service round trip.
    res.status(200).json({ candidate, updated: false });
    return dispatchMatch(candidate, matchStatus);
  } catch (error) {
    console.error('[extension] ingest error:', error.message);
    res.status(500).json({ error: 'Failed to ingest candidate', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
  }
};

// POST /api/extension/candidates/:id/match  (Bearer, from the extension)
// POST /api/captures/:id/match              (cookie, from the web app)
//
// Serves both "attach a job to a capture I saved earlier" and "retry this
// failed match". Mounted twice because authenticateJWT is cookie-only while the
// extension is Bearer-only — see routes/extensionRoutes.js and matchingRoutes.js.
exports.matchCandidate = async (req, res) => {
  try {
    const candidate = await Candidate.findOne({ where: { id: req.params.id, userId: req.user.id } });
    if (!candidate) return res.status(404).json({ error: 'Candidate not found' });

    const jobDescriptionId = req.body?.jobDescriptionId || candidate.jobDescriptionId;
    if (!jobDescriptionId) {
      return res.status(400).json({ errors: ['jobDescriptionId is required to match this candidate'] });
    }

    const ownedJd = await JobDescription.findOne({
      where: { id: jobDescriptionId, userId: req.user.id },
      attributes: ['id'],
    });
    // Same wording as ingest, so neither endpoint can be used to probe for ids.
    if (!ownedJd) return res.status(400).json({ errors: ['jobDescriptionId not found'] });

    await candidate.update({
      jobDescriptionId,
      matchStatus: 'pending',
      matchError: null,
      apiResponseId: null,
      matchedAt: null,
    });

    res.status(202).json({ matchStatus: 'pending', candidateId: candidate.id });
    return dispatchMatch(candidate, 'pending');
  } catch (error) {
    console.error('[extension] matchCandidate error:', error.message);
    return res.status(500).json({ error: 'Failed to queue the match' });
  }
};

exports.listCandidates = async (req, res) => {
  try {
    const rows = await Candidate.findAll({
      where: { userId: req.user.id },
      order: [['createdAt', 'DESC']],
      attributes: ['id', 'name', 'email', 'source', 'jobDescriptionId', 'createdAt'],
    });
    res.status(200).json(rows);
  } catch (error) {
    console.error('[extension] listCandidates error:', error.message);
    res.status(500).json({ error: 'Failed to fetch candidates' });
  }
};

// Proxy a dropped resume file to the skillmatrix-apis extraction endpoint, so the
// extension can use a single API base URL (the backend) for both ingest and
// extraction rather than reaching the apis service cross-origin itself.
exports.resumeExtractProxy = async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ success: false, error: 'No resume file provided' });
    }
    const fd = new FormData();
    fd.append('resume', req.file.buffer, req.file.originalname || 'resume.pdf');
    const r = await axios.post(apisExtractUrl(), fd, { headers: fd.getHeaders(), timeout: 120000 });
    res.status(200).json(r.data);
  } catch (error) {
    const detail = error.response?.data?.error || error.message;
    console.error('[extension] resumeExtractProxy error:', detail);
    res.status(502).json({ success: false, error: 'Resume extraction failed', details: process.env.NODE_ENV === 'development' ? detail : undefined });
  }
};
