const axios = require('axios');
const FormData = require('form-data');
const { ScheduledTest, Resume, JobDescription } = require('../models/sequelize');
const { storageService } = require('../utils/storage');

// ---------------------------------------------------------------------------
// Resolves the structured job-description + resume context the adaptive engine
// needs to ground its questions. Best-effort: it fetches the candidate's resume
// and JD from storage and extracts them via skillmatrix-apis. If extraction is
// unavailable it falls back to a minimal context (job title + candidate name) —
// the engine tolerates sparse context, so the interview still runs, just less
// grounded.
//
// ⚠ VERIFY (Phase 0): confirm the /extract-resume and /extract-jd response
// wrapper shapes; `normalize*` below is defensive but should be checked live.
// ---------------------------------------------------------------------------

const AI_BASE = () => process.env.AI_SERVICE_BASE_URL || 'http://localhost:3001';

async function resolveContext(interview) {
  const minimal = {
    jobDescription: { title: interview.jobTitle || 'the role', skills: [], requirements: [], responsibilities: [] },
    resume: { name: interview.candidateName || 'the candidate', skills: [], experience: [], education: [], certifications: [] },
  };

  try {
    const st = interview.scheduledTestId
      ? await ScheduledTest.findByPk(interview.scheduledTestId)
      : null;
    if (!st) return minimal;

    const [resumeDoc, jdDoc] = await Promise.all([
      st.resumeId ? Resume.findByPk(st.resumeId) : null,
      st.jobDescriptionId ? JobDescription.findByPk(st.jobDescriptionId) : null,
    ]);

    const [resume, jobDescription] = await Promise.all([
      resumeDoc ? extractResume(resumeDoc).catch((e) => { console.error('[Interview] resume extract failed:', e?.message); return null; }) : null,
      jdDoc ? extractJd(jdDoc).catch((e) => { console.error('[Interview] jd extract failed:', e?.message); return null; }) : null,
    ]);

    return {
      jobDescription: jobDescription || { ...minimal.jobDescription, title: jdDoc?.title || minimal.jobDescription.title },
      resume: resume || { ...minimal.resume, name: resumeDoc?.name || minimal.resume.name },
    };
  } catch (err) {
    console.error('[Interview] resolveContext failed, using minimal context:', err?.message || err);
    return minimal;
  }
}

async function extractResume(resumeDoc) {
  const url = await storageService.getSignedViewUrl(resumeDoc.s3Key);
  const resp = await axios.get(url, { responseType: 'arraybuffer' });
  const form = new FormData();
  form.append('resume', Buffer.from(resp.data), resumeDoc.filename || 'resume.pdf');
  const out = await axios.post(`${AI_BASE()}/extract-resume`, form, { headers: form.getHeaders(), timeout: 60000 });
  return normalize(out.data, ['Resume Data', 'resumeData']);
}

async function extractJd(jdDoc) {
  const url = await storageService.getSignedViewUrl(jdDoc.s3Key);
  const resp = await axios.get(url, { responseType: 'arraybuffer' });
  const form = new FormData();
  form.append('jobDescription', Buffer.from(resp.data), jdDoc.filename || 'jd.pdf');
  const out = await axios.post(`${AI_BASE()}/extract-jd`, form, { headers: form.getHeaders(), timeout: 60000 });
  return normalize(out.data, ['JD Data', 'jdData', 'jobDescription']);
}

// Extract endpoints may return the payload directly or wrapped under a key.
function normalize(data, wrapperKeys = []) {
  if (!data || typeof data !== 'object') return null;
  if (data.data && typeof data.data === 'object') return data.data;
  for (const k of wrapperKeys) {
    if (data[k] && typeof data[k] === 'object') return data[k];
  }
  return data;
}

module.exports = { resolveContext };
