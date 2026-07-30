const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

// The Quick Schedule dropdown in ScheduleTestForm.jsx used to call
// GET /api/candidate-filtering to populate a simple name/email/job-title list.
// That endpoint merges 4 candidate sources for the whole account and does two
// UNSCOPED whole-table queries (TestResult.findAll(), AssessmentSession.findAll()
// with no `where` at all) to enrich a table this dropdown never renders.
// Measured live: 4.2-8.2s per call, 213KB payload, for a dropdown that needs
// three fields per row.
//
// quickScheduleCandidates must touch ONLY ApiResponse (+ a batched Resume/JD
// filename lookup) and must never call TestResult, AssessmentSession,
// ScheduledTest, Application or Candidate — touching any of those would mean
// the heavy merge crept back in.

const touched = new Set();
const track = (name, impl) => (...args) => { touched.add(name); return impl(...args); };

let apiResponses = [];
let resumeDocs = [];
let jdDocs = [];

const fakeModels = {
  ApiResponse: {
    findAll: track('ApiResponse', async ({ where }) => apiResponses.filter((r) => r.userId === where.userId)),
  },
  Resume: {
    findAll: track('Resume', async () => resumeDocs),
  },
  JobDescription: {
    findAll: track('JobDescription', async () => jdDocs),
  },
  TestResult: { findAll: track('TestResult', async () => []) },
  AssessmentSession: { findAll: track('AssessmentSession', async () => []) },
  ScheduledTest: { findAll: track('ScheduledTest', async () => []) },
  Application: { findAll: track('Application', async () => []) },
  Candidate: { findAll: track('Candidate', async () => []) },
  JobPoster: {}, JobPost: {},
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request.endsWith('models/sequelize') || request === '../models/sequelize') return fakeModels;
  if (request.includes('externalJobPostingService')) return { handleAutomaticJobPosting: async () => ({ success: false }), postExternalChannels: async () => [] };
  if (request.includes('identityService')) return { resolveForUser: async () => new Map() };
  if (request.includes('mergeCaptureCandidates')) return { mergeCaptureCandidates: () => [] };
  if (request.endsWith('services/matchService') || request === '../services/matchService') return { runMatchBatch: async () => ({}), setSocketIO: () => {} };
  return origLoad(request, parent, isMain);
};
const controller = require('../../controllers/matchingController');
Module._load = origLoad;

const row = (over = {}) => ({
  id: `ar-${Math.random().toString(36).slice(2, 7)}`,
  userId: 'user-1',
  resumeId: 'resume-1',
  jobDescriptionId: 'jd-1',
  matchingResult: [{ 'Resume Data': { name: 'Asha Menon', email: 'asha@example.com', 'Job Title': 'Data Engineer' } }],
  ...over,
});

const mkReq = () => ({ user: { id: 'user-1' } });
const mkRes = () => {
  const captured = { status: 200, body: null };
  return { captured, status(c) { captured.status = c; return this; }, json(b) { captured.body = b; return this; } };
};

test.beforeEach(() => {
  touched.clear();
  apiResponses = [];
  resumeDocs = [];
  jdDocs = [];
});

test('never touches TestResult, AssessmentSession, ScheduledTest, Application or Candidate', async () => {
  apiResponses = [row()];
  resumeDocs = [{ id: 'resume-1', filename: 'cv.pdf', title: 'CV' }];
  jdDocs = [{ id: 'jd-1', filename: 'jd.pdf', title: 'JD' }];

  await controller.quickScheduleCandidates(mkReq(), mkRes());

  for (const heavy of ['TestResult', 'AssessmentSession', 'ScheduledTest', 'Application', 'Candidate']) {
    assert.ok(!touched.has(heavy), `must not query ${heavy} — that is the heavy-merge regression this endpoint exists to avoid`);
  }
  assert.ok(touched.has('ApiResponse'));
});

test('only the requesting user\'s matches are considered', async () => {
  apiResponses = [row({ userId: 'someone-else' })];
  const res = mkRes();
  await controller.quickScheduleCandidates(mkReq(), res);
  assert.deepEqual(res.captured.body, []);
});

test('a match with no extracted email is excluded — nothing to prefill', async () => {
  apiResponses = [row({ matchingResult: [{ 'Resume Data': { name: 'No Email' } }] })];
  const res = mkRes();
  await controller.quickScheduleCandidates(mkReq(), res);
  assert.deepEqual(res.captured.body, []);
});

test('resume and JD filenames are attached from the batched lookup', async () => {
  apiResponses = [row()];
  resumeDocs = [{ id: 'resume-1', filename: 'cv.pdf', title: 'CV' }];
  jdDocs = [{ id: 'jd-1', filename: 'jd.pdf', title: 'JD' }];

  const res = mkRes();
  await controller.quickScheduleCandidates(mkReq(), res);

  assert.equal(res.captured.body.length, 1);
  assert.equal(res.captured.body[0].resumeFilename, 'cv.pdf');
  assert.equal(res.captured.body[0].jdFilename, 'jd.pdf');
  assert.equal(res.captured.body[0].email, 'asha@example.com');
});

test('duplicate matches for the same candidate collapse to one row', async () => {
  apiResponses = [row(), row({ id: 'ar-2' })];
  const res = mkRes();
  await controller.quickScheduleCandidates(mkReq(), res);
  assert.equal(res.captured.body.length, 1);
});

test('the payload carries only the fields the dropdown needs — no matchingResult, skills, or Analysis blobs', async () => {
  apiResponses = [row()];
  const res = mkRes();
  await controller.quickScheduleCandidates(mkReq(), res);

  const keys = Object.keys(res.captured.body[0]).sort();
  assert.deepEqual(keys, ['email', 'jdFilename', 'jobDescriptionId', 'jobTitle', 'key', 'name', 'resumeFilename', 'resumeId'].sort());
});
