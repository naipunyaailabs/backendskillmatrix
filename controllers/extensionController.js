const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { User, JobDescription, Resume, Candidate } = require('../models/sequelize');
const { calculateHash } = require('../utils/hash');
const { storageService } = require('../utils/storage');
const { candidateDedupeHash, validateIngestPayload } = require('../utils/candidateIngest');

const JWT_SECRET = process.env.JWT_SECRET;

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
      });
      return res.status(200).json({ candidate: existing, updated: true });
    }

    const candidate = await Candidate.create({
      userId: req.user.id,
      name: parsedData.name || '', email: parsedData.email || '', phone: parsedData.phone || '',
      source, sourceUrl, jobDescriptionId, resumeId, parsedData, dedupeHash,
    });
    res.status(200).json({ candidate, updated: false });
  } catch (error) {
    console.error('[extension] ingest error:', error.message);
    res.status(500).json({ error: 'Failed to ingest candidate', details: process.env.NODE_ENV === 'development' ? error.message : undefined });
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
