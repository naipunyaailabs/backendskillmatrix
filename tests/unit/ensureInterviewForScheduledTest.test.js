const { test } = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// Stub the sequelize models so the controller can be required without a DB.
const created = [];
const fakeInterviewStore = { rows: [] };
const fakeModels = {
  Interview: {
    findOne: async ({ where }) => fakeInterviewStore.rows.find(r => r.scheduledTestId === where.scheduledTestId) || null,
    create: async (data) => { const row = { id: fakeInterviewStore.rows.length + 1, ...data }; fakeInterviewStore.rows.push(row); created.push(row); return row; },
  },
  ScheduledTest: {}, InterviewBotSession: {}, InterviewTurn: {},
};

// Intercept requires the controller makes.
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request.endsWith('models/sequelize') || request === '../models/sequelize') return fakeModels;
  if (request.endsWith('utils/email') || request === '../utils/email') return { transporter: {} };
  if (request.includes('interviewEmailService')) return { sendAiInterviewInvite: async () => {} };
  return origLoad(request, parent, isMain);
};

const interviewController = require('../../controllers/interviewController');
Module._load = origLoad;

test('creates an Interview row for a scheduled test when none exists', async () => {
  const scheduledTest = { id: 42, candidateName: 'A', candidateEmail: 'a@b.com', jobTitle: 'Dev', scheduledDateTime: new Date() };
  const iv = await interviewController.ensureInterviewForScheduledTest(scheduledTest, 7);
  assert.strictEqual(iv.scheduledTestId, 42);
  assert.ok(iv.roomToken, 'roomToken generated');
  assert.strictEqual(iv.status, 'scheduled');
});

test('is idempotent — returns the existing row on a second call', async () => {
  const scheduledTest = { id: 42, candidateName: 'A', candidateEmail: 'a@b.com', jobTitle: 'Dev', scheduledDateTime: new Date() };
  const first = await interviewController.ensureInterviewForScheduledTest(scheduledTest, 7);
  const second = await interviewController.ensureInterviewForScheduledTest(scheduledTest, 7);
  assert.strictEqual(first.roomToken, second.roomToken);
});
