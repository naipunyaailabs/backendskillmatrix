const { test } = require('node:test');
const assert = require('node:assert');
const { buildValidationData } = require('../../controllers/assessmentValidationPayload');

const session = { id: 9, candidateEmail: 'c@d.com', jobTitle: 'Dev', testLink: 'x', status: 'pending', currentPhase: 'mcq', questions: [{ q: 1 }], voiceQuestions: [] };

test('aiBot true with roomToken when interview exists and scheduled test has aiBot', () => {
  const scheduledTest = { interviewMode: { mcq: true, aiBot: true } };
  const interview = { roomToken: 'room-123' };
  const data = buildValidationData(session, scheduledTest, interview);
  assert.strictEqual(data.aiBot, true);
  assert.strictEqual(data.interviewRoomToken, 'room-123');
  assert.strictEqual(data.sessionId, 9);
  assert.deepStrictEqual(data.questions, [{ q: 1 }]);
});

test('aiBot false and null token when scheduled test is mcq-only', () => {
  const scheduledTest = { interviewMode: { mcq: true, aiBot: false } };
  const data = buildValidationData(session, scheduledTest, null);
  assert.strictEqual(data.aiBot, false);
  assert.strictEqual(data.interviewRoomToken, null);
});

test('handles a missing scheduled test (standalone session)', () => {
  const data = buildValidationData(session, null, null);
  assert.strictEqual(data.aiBot, false);
  assert.strictEqual(data.interviewRoomToken, null);
});
