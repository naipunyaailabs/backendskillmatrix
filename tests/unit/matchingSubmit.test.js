const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

// Regression harness for matchingController.submit — the production resume/JD
// matching path. Written BEFORE extracting services/matchService.js, and must
// keep passing with ZERO edits after the extraction. If a test here needs
// changing, the refactor is not behaviour-preserving.
//
// Everything external is stubbed: no DB, no HTTP, no storage, no SMTP.

const db = { resumes: [], jds: [], apiResponses: [] };
const axiosCalls = [];
const uploads = [];
const consentEmails = [];
let axiosImpl;
let ocrImpl;
let buildTextPdfImpl;

const mkModel = (bucket, prefix) => ({
  findOne: async ({ where }) => bucket.find((r) => Object.entries(where).every(([k, v]) => r[k] === v)) || null,
  create: async (data) => {
    const row = { id: `${prefix}${bucket.length + 1}`, ...data };
    bucket.push(row);
    return row;
  },
});

const fakeModels = {
  Resume: mkModel(db.resumes, 'resume-'),
  JobDescription: mkModel(db.jds, 'jd-'),
  ApiResponse: mkModel(db.apiResponses, 'api-'),
  AssessmentSession: {}, TestResult: {}, ScheduledTest: {},
  JobPoster: {}, JobPost: {}, Application: {},
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request.endsWith('models/sequelize') || request === '../models/sequelize') return fakeModels;
  if (request === 'axios') return { post: async (...a) => { axiosCalls.push(a); return axiosImpl(...a); } };
  if (request.endsWith('utils/storage') || request === '../utils/storage') {
    return { storageService: { upload: async (key) => { uploads.push(key); } } };
  }
  if (request.includes('sendConsentMail')) return async (email, id) => { consentEmails.push({ email, id }); };
  if (request.includes('externalJobPostingService')) {
    return { handleAutomaticJobPosting: async () => ({ success: false }), postExternalChannels: async () => [] };
  }
  if (request.includes('identityService')) return { resolveForUser: async () => null };
  if (request.includes('ocrService')) {
    return { ocrPdfToText: async (...a) => ocrImpl(...a), buildTextPdf: async (...a) => buildTextPdfImpl(...a) };
  }
  return origLoad(request, parent, isMain);
};
const controller = require('../../controllers/matchingController');
// Module._load stays patched on purpose: submit() lazily requires
// '../services/ocrService' INSIDE the OCR-fallback loop, i.e. at call time.
// Restoring the loader here would let that lazy require pull in the real OCR
// service mid-test. Anything unmatched still falls through to origLoad.

// --- helpers ---
const file = (name, body) => ({ buffer: Buffer.from(body || name), originalname: name });
const mkReq = (resumes, jds) => ({
  files: { resumes, job_description: jds },
  user: { id: 'user-1', email: 'hr@example.com' },
});
const mkRes = () => {
  const captured = { status: 200, body: null };
  return {
    captured,
    status(code) { captured.status = code; return this; },
    json(payload) { captured.body = payload; return this; },
  };
};
const matchEntry = (i, email) => ({ resumeIndex: i, 'Resume Data': email ? { email } : {} });
const flush = () => new Promise((r) => setImmediate(r));

beforeEach(() => {
  db.resumes.length = 0; db.jds.length = 0; db.apiResponses.length = 0;
  axiosCalls.length = 0; uploads.length = 0; consentEmails.length = 0;
  axiosImpl = async () => ({ data: { 'POST Response': [] } });
  ocrImpl = async () => '';
  buildTextPdfImpl = async () => Buffer.from('%PDF-ocr');
});

// --- contract ---

test('rejects a submission missing resumes or a job description', async () => {
  for (const req of [{ files: {} }, { files: { resumes: [file('a.pdf')] } }, { files: { job_description: [file('jd.pdf')] } }]) {
    const res = mkRes();
    await controller.submit(req, res);
    assert.equal(res.captured.status, 400);
  }
});

test('returns the documented response shape', async () => {
  axiosImpl = async () => ({ data: { 'POST Response': [matchEntry(0)] } });
  const res = mkRes();
  await controller.submit(mkReq([file('a.pdf')], [file('jd.pdf')]), res);

  const body = res.captured.body;
  assert.deepEqual(Object.keys(body).sort(), ['duplicateCount', 'failures', 'message', 'results'].sort());
  assert.deepEqual(Object.keys(body.results[0]).sort(), ['jobDescriptionId', 'matchingResult', 'resumeId'].sort());
});

// --- the batching guarantee (the expensive thing this design protects) ---

test('three resumes against one JD make exactly ONE call to the matching service', async () => {
  axiosImpl = async () => ({ data: { 'POST Response': [matchEntry(0), matchEntry(1), matchEntry(2)] } });
  const res = mkRes();

  await controller.submit(mkReq([file('a.pdf'), file('b.pdf'), file('c.pdf')], [file('jd.pdf')]), res);

  assert.equal(axiosCalls.length, 1, 'batching must not regress into per-resume requests');
  assert.equal(res.captured.body.results.length, 3);
  assert.equal(db.apiResponses.length, 3);
});

test('two JDs times two resumes makes one call per JD, and four results', async () => {
  axiosImpl = async () => ({ data: { 'POST Response': [matchEntry(0), matchEntry(1)] } });
  const res = mkRes();

  await controller.submit(mkReq([file('a.pdf'), file('b.pdf')], [file('jd1.pdf'), file('jd2.pdf')]), res);

  assert.equal(axiosCalls.length, 2);
  assert.equal(res.captured.body.results.length, 4);
});

// --- dedupe ---

test('an already-matched resume/JD pair is reused without calling the matcher', async () => {
  const { calculateHash } = require('../../utils/hash');
  const resume = file('a.pdf');
  const jd = file('jd.pdf');
  const priorResult = [{ cached: true }];
  db.apiResponses.push({
    id: 'api-prior',
    hash: `${calculateHash(resume.buffer)}-${calculateHash(jd.buffer)}`,
    matchingResult: priorResult,
  });

  const res = mkRes();
  await controller.submit(mkReq([resume], [jd]), res);

  assert.equal(axiosCalls.length, 0, 'a cached pair must not hit the matching service');
  assert.equal(res.captured.body.duplicateCount, 1);
  assert.deepEqual(res.captured.body.results[0].matchingResult, priorResult);
});

// --- index mapping ---

test('out-of-order resumeIndex still maps each match to the right resume', async () => {
  axiosImpl = async () => ({ data: { 'POST Response': [matchEntry(2), matchEntry(0), matchEntry(1)] } });
  const res = mkRes();

  await controller.submit(mkReq([file('a.pdf'), file('b.pdf'), file('c.pdf')], [file('jd.pdf')]), res);

  // Each stored ApiResponse must carry the payload whose resumeIndex matches its slot.
  const byResume = Object.fromEntries(db.apiResponses.map((r) => [r.resumeId, r.matchingResult[0].resumeIndex]));
  assert.deepEqual(byResume, { 'resume-1': 0, 'resume-2': 1, 'resume-3': 2 });
});

// --- OCR fallback ---

test('OCR fires for a text-extraction failure and produces a match on retry', async () => {
  let call = 0;
  axiosImpl = async () => {
    call += 1;
    if (call === 1) return { data: { 'POST Response': [], errors: [{ resumeIndex: 0, error: 'could not extract text' }] } };
    return { data: { 'POST Response': [matchEntry(0)] } };
  };
  ocrImpl = async () => 'x'.repeat(120);

  const res = mkRes();
  await controller.submit(mkReq([file('a.pdf')], [file('jd.pdf')]), res);

  assert.equal(axiosCalls.length, 2, 'a retry call is expected after OCR');
  assert.equal(res.captured.body.results.length, 1);
  assert.equal(res.captured.body.failures.length, 0);
});

test('OCR does NOT fire for an unrelated error, which is reported as a failure', async () => {
  let ocrCalled = false;
  ocrImpl = async () => { ocrCalled = true; return 'x'.repeat(120); };
  axiosImpl = async () => ({ data: { 'POST Response': [], errors: [{ resumeIndex: 0, error: 'server exploded' }] } });

  const res = mkRes();
  await controller.submit(mkReq([file('a.pdf')], [file('jd.pdf')]), res);

  assert.equal(ocrCalled, false, 'OCR is only for unreadable text, not for arbitrary errors');
  assert.deepEqual(res.captured.body.failures, [{ resume: 'a.pdf', reason: 'server exploded' }]);
});

test('OCR returning too little text leaves the resume as a failure', async () => {
  ocrImpl = async () => 'tiny';
  axiosImpl = async () => ({ data: { 'POST Response': [], errors: [{ resumeIndex: 0, error: 'no text found' }] } });

  const res = mkRes();
  await controller.submit(mkReq([file('a.pdf')], [file('jd.pdf')]), res);

  assert.equal(axiosCalls.length, 1, 'no retry when OCR yields nothing usable');
  assert.equal(res.captured.body.failures.length, 1);
});

// --- consent email ---

test('a consent email is sent only when the matcher extracted an email', async () => {
  axiosImpl = async () => ({ data: { 'POST Response': [matchEntry(0, 'cand@example.com')] } });
  const res = mkRes();
  await controller.submit(mkReq([file('a.pdf')], [file('jd.pdf')]), res);
  await flush();

  assert.equal(consentEmails.length, 1);
  assert.equal(consentEmails[0].email, 'cand@example.com');
});

test('no consent email when the matcher extracted none', async () => {
  axiosImpl = async () => ({ data: { 'POST Response': [matchEntry(0)] } });
  const res = mkRes();
  await controller.submit(mkReq([file('a.pdf')], [file('jd.pdf')]), res);
  await flush();

  assert.equal(consentEmails.length, 0);
});

// --- total failure ---

test('a matching-service outage fails every resume but still returns 200', async () => {
  axiosImpl = async () => { throw new Error('connect ECONNREFUSED'); };
  const res = mkRes();

  await controller.submit(mkReq([file('a.pdf'), file('b.pdf')], [file('jd.pdf')]), res);

  assert.equal(res.captured.status, 200);
  assert.equal(res.captured.body.results.length, 0);
  assert.equal(res.captured.body.failures.length, 2);
  assert.ok(res.captured.body.failures.every((f) => /ECONNREFUSED/.test(f.reason)));
});

// --- storage ---

test('a new resume and JD are uploaded once each; a repeat submission re-uses them', async () => {
  axiosImpl = async () => ({ data: { 'POST Response': [matchEntry(0)] } });

  await controller.submit(mkReq([file('a.pdf')], [file('jd.pdf')]), mkRes());
  assert.equal(uploads.length, 2, 'one resume + one JD uploaded');

  uploads.length = 0;
  await controller.submit(mkReq([file('a.pdf')], [file('jd.pdf')]), mkRes());
  assert.equal(uploads.length, 0, 'identical files must not be re-uploaded');
});
