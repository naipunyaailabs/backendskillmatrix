const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

// runCandidateMatch drives the background match for a captured profile. Every
// dependency is injected, so this exercises the real state machine with no DB,
// no storage and no matching service.

const fakeModels = { Candidate: {}, Resume: {}, JobDescription: {}, ApiResponse: {} };
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request.endsWith('models/sequelize') || request === '../models/sequelize') return fakeModels;
  if (request === 'axios') return { post: async () => ({ data: {} }) };
  if (request.endsWith('utils/storage') || request === '../utils/storage') {
    return { storageService: {}, getS3ReadStream: async () => ({ stream: null }), streamToBuffer: async () => Buffer.from('') };
  }
  if (request.includes('sendConsentMail')) return async () => {};
  return origLoad(request, parent, isMain);
};
const { runCandidateMatch } = require('../../services/matchService');
Module._load = origLoad;

// --- fixtures ---
let candidate;
const saved = () => candidate; // updates mutate in place

const mkCandidate = (over = {}) => ({
  id: 'cand-1',
  userId: 'user-1',
  name: 'Asha Menon',
  source: 'linkedin',
  matchStatus: 'pending',
  jobDescriptionId: 'jd-1',
  resumeId: null,
  parsedData: { name: 'Asha Menon', skills: ['Python'] },
  async update(patch) { Object.assign(this, patch); return this; },
  ...over,
});

const baseDeps = () => ({
  Candidate: { findByPk: async () => candidate },
  JobDescription: { findOne: async ({ where }) => (where.id === 'jd-1' && where.userId === 'user-1' ? { id: 'jd-1', s3Key: 'jd/1.pdf', filename: 'jd.pdf' } : null) },
  Resume: { findByPk: async () => ({ id: 'res-1', s3Key: 'r/1.pdf', filename: 'cv.pdf', hash: 'stored-hash' }) },
  readFile: async () => Buffer.from('%PDF'),
  toText: () => 'ASHA MENON\nSKILLS\nPython',
  toPdf: async () => Buffer.from('%PDF-synth'),
  hash: () => 'text-hash',
  match: async () => ({ result: { resumeId: 'res-9', apiResponse: { id: 'api-9' }, reused: false }, failure: null }),
});

beforeEach(() => { candidate = mkCandidate(); });

// --- happy paths ---

test('a scraped profile is matched and marked matched', async () => {
  const out = await runCandidateMatch('cand-1', baseDeps());

  assert.equal(out.ok, true);
  assert.equal(saved().matchStatus, 'matched');
  assert.equal(saved().apiResponseId, 'api-9');
  assert.ok(saved().matchedAt instanceof Date);
  assert.equal(saved().matchError, null);
});

test('a reused ApiResponse still counts as matched — the candidate is scored either way', async () => {
  const deps = { ...baseDeps(), match: async () => ({ result: { resumeId: 'res-9', apiResponse: { id: 'api-old' }, reused: true }, failure: null }) };
  const out = await runCandidateMatch('cand-1', deps);

  assert.equal(out.ok, true);
  assert.equal(out.reused, true);
  assert.equal(saved().matchStatus, 'matched');
});

test('a scraped profile is matched with a hash of its TEXT, not the synthesized PDF bytes', async () => {
  let seenHash = null;
  const deps = {
    ...baseDeps(),
    match: async ({ resume }) => { seenHash = resume.hash; return { result: { apiResponse: { id: 'a' } }, failure: null }; },
  };
  await runCandidateMatch('cand-1', deps);

  // pdfkit stamps a creation date, so hashing the bytes would mint a new Resume
  // row on every retry and defeat dedupe.
  assert.equal(seenHash, 'text-hash');
});

test('a file-drop capture uses its stored resume rather than synthesizing one', async () => {
  candidate = mkCandidate({ resumeId: 'res-1' });
  let usedFilename = null;
  const deps = {
    ...baseDeps(),
    toPdf: async () => { throw new Error('must not synthesize when a real resume exists'); },
    match: async ({ resume }) => { usedFilename = resume.filename; return { result: { apiResponse: { id: 'a' } }, failure: null }; },
  };

  const out = await runCandidateMatch('cand-1', deps);
  assert.equal(out.ok, true);
  assert.equal(usedFilename, 'cv.pdf');
});

// --- guards ---

test('a candidate that is not pending is left alone', async () => {
  candidate = mkCandidate({ matchStatus: 'matched' });
  const out = await runCandidateMatch('cand-1', baseDeps());

  assert.equal(out.ok, false);
  assert.match(out.reason, /not pending/);
  assert.equal(saved().matchStatus, 'matched', 'must not be disturbed');
});

test('a missing candidate is reported, not thrown', async () => {
  const out = await runCandidateMatch('nope', { ...baseDeps(), Candidate: { findByPk: async () => null } });
  assert.equal(out.ok, false);
  assert.match(out.reason, /not found/);
});

test("another recruiter's job description is refused and the match fails", async () => {
  candidate = mkCandidate({ userId: 'someone-else' });
  const out = await runCandidateMatch('cand-1', baseDeps());

  assert.equal(out.ok, false);
  assert.equal(saved().matchStatus, 'failed');
  assert.match(saved().matchError, /job description not found/);
});

test('a capture with no job description fails cleanly', async () => {
  candidate = mkCandidate({ jobDescriptionId: null });
  const out = await runCandidateMatch('cand-1', baseDeps());

  assert.equal(out.ok, false);
  assert.equal(saved().matchStatus, 'failed');
});

test('an empty profile fails rather than sending an empty document to the matcher', async () => {
  const deps = { ...baseDeps(), toText: () => '' };
  const out = await runCandidateMatch('cand-1', deps);

  assert.equal(out.ok, false);
  assert.equal(saved().matchStatus, 'failed');
  assert.match(saved().matchError, /no usable content/);
});

test('a matcher failure is recorded with its reason', async () => {
  const deps = { ...baseDeps(), match: async () => ({ result: null, failure: { reason: 'matcher exploded' } }) };
  const out = await runCandidateMatch('cand-1', deps);

  assert.equal(out.ok, false);
  assert.equal(saved().matchStatus, 'failed');
  assert.match(saved().matchError, /matcher exploded/);
});

test('a thrown error never escapes — it runs inside setImmediate', async () => {
  const deps = { ...baseDeps(), readFile: async () => { throw new Error('storage down'); } };

  // The assertion is that this resolves rather than rejecting.
  const out = await runCandidateMatch('cand-1', deps);
  assert.equal(out.ok, false);
  assert.equal(saved().matchStatus, 'failed');
  assert.match(saved().matchError, /storage down/);
});

test('an oversized error message is truncated before it reaches the column', async () => {
  const deps = { ...baseDeps(), readFile: async () => { throw new Error('x'.repeat(5000)); } };
  await runCandidateMatch('cand-1', deps);

  assert.ok(saved().matchError.length <= 1000, `matchError is ${saved().matchError.length} chars`);
});
