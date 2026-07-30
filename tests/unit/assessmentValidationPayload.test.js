const { test } = require('node:test');
const assert = require('node:assert');
const { buildValidationData } = require('../../controllers/assessmentValidationPayload');

const session = { id: 9, candidateEmail: 'c@d.com', jobTitle: 'Dev', testLink: 'x', status: 'pending', currentPhase: 'mcq', questions: [{ q: 1 }], voiceQuestions: [] };

test('aiBot true with roomToken when interview exists, scheduled test has aiBot, and OTP is verified', () => {
  const scheduledTest = { interviewMode: { mcq: true, aiBot: true } };
  const interview = { roomToken: 'room-123' };
  const data = buildValidationData(session, scheduledTest, interview, true);
  assert.strictEqual(data.aiBot, true);
  assert.strictEqual(data.interviewRoomToken, 'room-123');
  assert.strictEqual(data.sessionId, 9);
  assert.deepStrictEqual(data.questions, [{ q: 1 }]);
});

test('aiBot false and null token when scheduled test is mcq-only', () => {
  const scheduledTest = { interviewMode: { mcq: true, aiBot: false } };
  const data = buildValidationData(session, scheduledTest, null, true);
  assert.strictEqual(data.aiBot, false);
  assert.strictEqual(data.interviewRoomToken, null);
});

test('handles a missing scheduled test (standalone session)', () => {
  const data = buildValidationData(session, null, null, true);
  assert.strictEqual(data.aiBot, false);
  assert.strictEqual(data.interviewRoomToken, null);
});

test('withholds questions/voiceQuestions/interviewRoomToken when OTP is not verified, even with an aiBot interview available', () => {
  const scheduledTest = { interviewMode: { mcq: true, aiBot: true } };
  const interview = { roomToken: 'room-123' };
  const data = buildValidationData(session, scheduledTest, interview, false);
  assert.deepStrictEqual(data.questions, []);
  assert.deepStrictEqual(data.voiceQuestions, []);
  assert.strictEqual(data.interviewRoomToken, null);
  assert.strictEqual(data.otpVerified, false);
  // aiBot itself is not sensitive — it only tells the frontend which UI branch to prepare.
  assert.strictEqual(data.aiBot, true);
});

test('otpVerified defaults to false (secure by default) when the caller omits it', () => {
  const data = buildValidationData(session, null, null);
  assert.strictEqual(data.otpVerified, false);
  assert.deepStrictEqual(data.questions, []);
});
