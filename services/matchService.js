const axios = require('axios');
const FormData = require('form-data');
const { Resume, JobDescription, ApiResponse } = require('../models/sequelize');
const { calculateHash } = require('../utils/hash');
const { storageService, getS3ReadStream, streamToBuffer } = require('../utils/storage');

// There is no storageService.getBuffer — reading a stored file means opening a
// read stream and draining it. Same pattern as mergedPDFService.downloadPDFFromS3.
async function readStoredFile(s3Key) {
  const { stream } = await getS3ReadStream(s3Key);
  return streamToBuffer(stream);
}
const sendConsentEmail = require('./sendConsentMail');

// The resume↔JD matching pipeline, extracted out of matchingController.submit so
// that bulk upload and extension captures run the SAME code path — OCR fallback,
// hash dedupe, consent email and the socket emit all apply to both, instead of
// being duplicated or drifting.
//
// runMatchBatch is the primary entry point: sending one resume per request made
// the matching service re-extract the job description every single time, which
// is the dominant cost of a multi-resume submission. Callers with a single
// resume should still go through runMatch, which is a batch of one.

let io;
function setSocketIO(socketIO) { io = socketIO; }
const emitApiResponseUpdate = (newResponse) => { if (io) io.emit('apiResponseUpdated', newResponse); };

// Only retry via OCR when the failure looks like unreadable text — a generic
// server error must not trigger an expensive OCR pass.
const isTextExtractionError = (msg) => {
  if (!msg || typeof msg !== 'string') return false;
  const triggers = ['no text', 'text extraction', 'empty pdf', 'unable to read', 'cannot extract', 'no content', 'blank page', 'text not found', 'could not extract', 'failed to process'];
  return triggers.some((t) => msg.toLowerCase().includes(t));
};

async function resolveJobDescription({ jd, userId }) {
  const jdHash = calculateHash(jd.buffer);
  let jobDescDoc = await JobDescription.findOne({ where: { hash: jdHash } });
  if (!jobDescDoc) {
    const jdKey = `job_descriptions/${Date.now()}_${jd.filename}`;
    await storageService.upload(jdKey, jd.buffer, 'application/pdf');
    jobDescDoc = await JobDescription.create({
      title: jd.filename, s3Key: jdKey, filename: jd.filename, hash: jdHash, userId,
    });
  }
  return { jobDescDoc, jdHash };
}

async function resolveResume({ resume, userId }) {
  // `hash` may be supplied by the caller. Synthesized profile PDFs embed a
  // creation date, so hashing their bytes would produce a new Resume row on
  // every re-match and defeat dedupe entirely — callers pass a stable hash of
  // the source text instead.
  const resumeHash = resume.hash || calculateHash(resume.buffer);
  let resumeDoc = await Resume.findOne({ where: { hash: resumeHash } });
  if (!resumeDoc) {
    const resumeKey = `resumes/${Date.now()}_${resume.filename}`;
    await storageService.upload(resumeKey, resume.buffer, 'application/pdf');
    resumeDoc = await Resume.create({
      title: resume.filename, s3Key: resumeKey, filename: resume.filename, hash: resumeHash, userId,
    });
  }
  return { resumeDoc, resumeHash };
}

function postMatch(entries, jd) {
  const fd = new FormData();
  for (const { resume } of entries) fd.append('resumes', resume.buffer, resume.filename);
  fd.append('job_description', jd.buffer, jd.filename);
  return axios
    .post(process.env.RESUME_JD_MATCHING, fd, { headers: fd.getHeaders(), timeout: 300000 })
    .then((r) => r.data);
}

// Matches every resume in `resumes` against a single `jd`.
// Returns { jobDescriptionId, results: [{resumeId, jobDescriptionId, apiResponse,
// matchingResult, reused}], failures: [{filename, reason}] }.
async function runMatchBatch({ userId, resumes = [], jd }) {
  const results = [];
  const failures = [];

  const { jobDescDoc, jdHash } = await resolveJobDescription({ jd, userId });

  // Store every resume first and drop the ones already matched against this JD,
  // so the matching service only sees genuinely new work.
  const pending = [];
  for (const resume of resumes) {
    const { resumeDoc, resumeHash } = await resolveResume({ resume, userId });

    const existingResponse = await ApiResponse.findOne({ where: { hash: `${resumeHash}-${jdHash}` } });
    if (existingResponse) {
      results.push({
        resumeId: resumeDoc.id,
        jobDescriptionId: jobDescDoc.id,
        apiResponse: existingResponse,
        matchingResult: existingResponse.matchingResult,
        reused: true,
      });
      continue;
    }

    pending.push({ resume, resumeHash, resumeDoc });
  }

  if (pending.length === 0) return { jobDescriptionId: jobDescDoc.id, results, failures };

  const matchedByIndex = new Array(pending.length).fill(null);
  const errorByIndex = new Array(pending.length).fill(null);

  try {
    const d = await postMatch(pending, jd);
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
  for (let i = 0; i < pending.length; i++) {
    if (matchedByIndex[i] || !isTextExtractionError(errorByIndex[i])) continue;
    try {
      const { ocrPdfToText, buildTextPdf } = require('./ocrService');
      const ocrText = await ocrPdfToText(pending[i].resume.buffer);
      if (ocrText && ocrText.length > 50) {
        const textPdf = await buildTextPdf(ocrText, pending[i].resume.filename);
        const retry = await postMatch(
          [{ resume: { buffer: textPdf, filename: pending[i].resume.filename } }],
          jd
        );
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

    if (!matchPayload) {
      failures.push({ filename: resume.filename, reason: errorByIndex[i] || 'Matching failed' });
      continue;
    }

    const savedResponse = await ApiResponse.create({
      resumeId: resumeDoc.id,
      jobDescriptionId: jobDescDoc.id,
      matchingResult: matchPayload,
      hash: `${resumeHash}-${jdHash}`,
      userId,
    });

    const extractedEmail = matchPayload?.[0]?.['Resume Data']?.email;
    if (extractedEmail) {
      // Fire-and-forget: an SMTP round-trip per candidate inside the request
      // path added seconds to every submission.
      setImmediate(() => {
        sendConsentEmail(extractedEmail, savedResponse.id)
          .catch((err) => console.error('Consent email failed:', err.message));
      });
    }

    emitApiResponseUpdate(savedResponse);
    results.push({
      resumeId: resumeDoc.id,
      jobDescriptionId: jobDescDoc.id,
      apiResponse: savedResponse,
      matchingResult: matchPayload,
      reused: false,
    });
  }

  return { jobDescriptionId: jobDescDoc.id, results, failures };
}

// Single resume against a single JD — a batch of one.
async function runMatch({ userId, resume, jd }) {
  const { jobDescriptionId, results, failures } = await runMatchBatch({ userId, resumes: [resume], jd });
  return { jobDescriptionId, result: results[0] || null, failure: failures[0] || null };
}

// Matches one captured candidate (from the browser extension) against the job
// description attached to it.
//
// Scraped profiles have no resume file, so their "resume" is synthesized from
// the captured fields via profileToText + buildTextPdf. The hash passed down is
// of the TEXT, not the PDF bytes: pdfkit stamps a creation date, so hashing the
// bytes would mint a new Resume row on every retry and defeat dedupe.
//
// Never rejects. It runs inside setImmediate, where an unhandled rejection takes
// the process down.
async function runCandidateMatch(candidateId, deps = {}) {
  const {
    Candidate = require('../models/sequelize').Candidate,
    JobDescription: JD = JobDescription,
    Resume: Res = Resume,
    readFile = readStoredFile,
    match = runMatch,
    toText = require('../utils/profileToText').profileToText,
    toPdf = null,
    hash = calculateHash,
  } = deps;

  let candidate = null;
  try {
    candidate = await Candidate.findByPk(candidateId);
    if (!candidate) return { ok: false, reason: 'candidate not found' };
    if (candidate.matchStatus !== 'pending') return { ok: false, reason: `not pending (${candidate.matchStatus})` };

    // Ownership is re-checked here, not just at ingest: the JD could have been
    // deleted or reassigned between capture and this background run.
    const jd = candidate.jobDescriptionId
      ? await JD.findOne({ where: { id: candidate.jobDescriptionId, userId: candidate.userId } })
      : null;
    if (!jd) {
      await candidate.update({ matchStatus: 'failed', matchError: 'job description not found' });
      return { ok: false, reason: 'job description not found' };
    }

    const jdBuffer = await readFile(jd.s3Key);

    let resume;
    if (candidate.resumeId) {
      const resumeDoc = await Res.findByPk(candidate.resumeId);
      if (!resumeDoc) throw new Error('stored resume row is missing');
      resume = {
        buffer: await readFile(resumeDoc.s3Key),
        filename: resumeDoc.filename || 'resume.pdf',
        hash: resumeDoc.hash,
      };
    } else {
      const text = toText(candidate.parsedData);
      if (!text) throw new Error('captured profile has no usable content');
      const buildTextPdf = toPdf || require('./ocrService').buildTextPdf;
      const slug = String(candidate.name || 'candidate').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
      resume = {
        buffer: await buildTextPdf(text, `${slug}.pdf`),
        filename: `${slug}-${candidate.source || 'capture'}.pdf`,
        hash: hash(Buffer.from(text)),
      };
    }

    const { result, failure } = await match({ userId: candidate.userId, resume, jd: { buffer: jdBuffer, filename: jd.filename || 'jd.pdf' } });

    if (!result) {
      await candidate.update({
        matchStatus: 'failed',
        matchError: String(failure?.reason || 'matching failed').slice(0, 1000),
      });
      return { ok: false, reason: failure?.reason || 'matching failed' };
    }

    // A reused ApiResponse is a success — the candidate is scored either way.
    await candidate.update({
      matchStatus: 'matched',
      matchError: null,
      apiResponseId: result.apiResponse?.id || null,
      matchedAt: new Date(),
      resumeId: candidate.resumeId || result.resumeId || null,
    });
    return { ok: true, reused: !!result.reused, apiResponseId: result.apiResponse?.id || null };
  } catch (err) {
    const reason = String(err?.message || err).slice(0, 1000);
    console.error(`[MATCH] candidate ${candidateId} failed:`, reason);
    try {
      if (candidate) await candidate.update({ matchStatus: 'failed', matchError: reason });
    } catch (e) {
      console.error('[MATCH] could not record failure:', e?.message || e);
    }
    return { ok: false, reason };
  }
}

module.exports = { runMatchBatch, runMatch, runCandidateMatch, setSocketIO, isTextExtractionError };
