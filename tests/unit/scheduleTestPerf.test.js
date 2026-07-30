const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

// Regression harness for the two perf fixes in scheduledTestController.scheduleTest:
//   1. resume + job-description lookups run in PARALLEL, not one after another
//   2. the HTTP response does not wait on the confirmation email's SMTP round-trip
//
// Real measurements before this fix (live server, real DB + real SMTP):
//   POST /api/schedule-test (pre-generated questions, no LLM call) -> 4.3s total
//   isolated transporter.sendMail() call                            -> 2.3s
// The remaining ~2s came from two sequential Resume/JobDescription lookups
// where the code has no reason not to run them concurrently.

const db = { scheduledTests: [], sessions: [] };
let resumeDelayMs = 0;
let jdDelayMs = 0;
let sendMailDelayMs = 0;
let sendMailCalls = 0;

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

const fakeModels = {
  Resume: {
    findByPk: async (id) => { await delay(resumeDelayMs); return { id, s3Key: 'r.pdf', filename: 'r.pdf' }; },
  },
  JobDescription: {
    findByPk: async (id) => { await delay(jdDelayMs); return { id, s3Key: 'j.pdf', filename: 'j.pdf' }; },
  },
  ScheduledTest: {
    create: async (data) => {
      const row = { id: `st-${db.scheduledTests.length + 1}`, ...data, save: async function () {} };
      db.scheduledTests.push(row);
      return row;
    },
  },
  AssessmentSession: {
    findByPk: async () => null,
    create: async (data) => {
      const row = { id: `sess-${db.sessions.length + 1}`, ...data, save: async function () {} };
      db.sessions.push(row);
      return row;
    },
  },
  TestResult: {}, VoiceAnswer: {}, Recording: {},
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request.endsWith('models/sequelize') || request === '../models/sequelize') return fakeModels;
  if (request.endsWith('utils/hash') || request === '../utils/hash') return { calculateHash: (b) => 'hash-' + b.toString() };
  if (request.endsWith('utils/storage') || request === '../utils/storage') {
    return { uploadToS3: async () => {}, storageService: { getSignedViewUrl: async (k) => `https://x/${k}` } };
  }
  if (request.endsWith('utils/email') || request === '../utils/email') {
    return {
      transporter: {
        sendMail: async (...args) => { sendMailCalls++; await delay(sendMailDelayMs); return { messageId: 'stub' }; },
      },
    };
  }
  if (request === './interviewController' || request.endsWith('controllers/interviewController')) {
    return { ensureInterviewForScheduledTest: async () => {} };
  }
  return origLoad(request, parent, isMain);
};
const controller = require('../../controllers/scheduledTestController');
Module._load = origLoad;

const mkReq = (overrides = {}) => ({
  files: {},
  user: { id: 'user-1' },
  body: {
    candidateName: 'Perf Probe',
    candidateEmail: 'probe@example.com',
    scheduledDateTime: new Date(Date.now() + 3600 * 1000).toISOString(),
    interviewMode: JSON.stringify({ mcq: true, aiBot: false }),
    expiryHours: '48',
    mcqCount: '10',
    difficulty: 'medium',
    questions: JSON.stringify(Array.from({ length: 10 }, (_, i) => ({ question: `Q${i}`, options: ['A', 'B'], correctAnswer: 'A' }))),
    resumeId: 'resume-1',
    jobDescriptionId: 'jd-1',
    ...overrides,
  },
});
const mkRes = () => {
  const captured = { status: 200, body: null, resolved: false };
  return {
    captured,
    status(code) { captured.status = code; return this; },
    json(payload) { captured.body = payload; captured.resolved = true; return this; },
  };
};

test.beforeEach(() => {
  db.scheduledTests.length = 0;
  db.sessions.length = 0;
  resumeDelayMs = 0;
  jdDelayMs = 0;
  sendMailDelayMs = 0;
  sendMailCalls = 0;
});

test('resume and job-description lookups run in parallel, not one after another', async () => {
  resumeDelayMs = 150;
  jdDelayMs = 150;

  const t0 = Date.now();
  await controller.scheduleTest(mkReq(), mkRes());
  const elapsed = Date.now() - t0;

  // Sequential would be >= 300ms; parallel should land near 150-200ms.
  assert.ok(elapsed < 280, `expected parallel lookups (~150ms), took ${elapsed}ms — looks sequential`);
});

test('the HTTP response does not wait for the confirmation email to send', async () => {
  sendMailDelayMs = 2000; // mirrors the real ~2.3s SMTP round-trip measured live

  const t0 = Date.now();
  const res = mkRes();
  await controller.scheduleTest(mkReq(), res);
  const elapsed = Date.now() - t0;

  assert.ok(res.captured.resolved, 'response must be sent');
  assert.equal(res.captured.status, 201);
  assert.ok(elapsed < 500, `response took ${elapsed}ms — still blocking on the 2s email send`);

  // Drain this test's own fire-and-forget email before the next test starts —
  // otherwise it resolves mid-way through a later test (which resets the shared
  // fake's delay/call-count) and that test sees a phantom extra send.
  await delay(sendMailDelayMs + 100);
});

test('the email is still actually sent, just not on the request\'s critical path', async () => {
  sendMailDelayMs = 50;
  await controller.scheduleTest(mkReq(), mkRes());
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(sendMailCalls, 1, 'the confirmation email must still go out');
});

test('a slow email send never surfaces as a failed scheduling request', async () => {
  sendMailDelayMs = 2000;
  const res = mkRes();
  await controller.scheduleTest(mkReq(), res);
  assert.equal(res.captured.status, 201);
  assert.equal(res.captured.body?.success, true);
});

test('pre-generated questions still skip LLM regeneration (no behavior regression)', async () => {
  const res = mkRes();
  await controller.scheduleTest(mkReq(), res);
  assert.equal(res.captured.body?.data?.processing?.questionsGenerated, true);
  assert.equal(db.sessions[0]?.questions?.length, 10);
});
