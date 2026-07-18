const { test } = require('node:test');
const assert = require('node:assert/strict');
const { computeCombinedScore } = require('../../utils/scoring');

test('combined score uses the exact spec weights (mcq 0.40, voice 0.60 = audio 0.10 + text 0.80 + video 0.10)', () => {
  const voiceQuestions = [{ id: 'q1' }, { id: 'q2' }];
  const answers = [
    { questionId: 'q1', audioAnalysis: { grading: { 'Total Score': 80 } }, textEvaluation: { metrics: { total_average: 90 } } },
    { questionId: 'q2', audioAnalysis: { grading: { 'Total Score': 60 } }, textEvaluation: { metrics: { total_average: 70 } } },
  ];
  const result = computeCombinedScore({ voiceQuestions, answers, videoScore: 50, mcqScore: 100 });

  assert.equal(result.audioAverage, 70); // (80+60)/2
  assert.equal(result.textAverage, 80); // (90+70)/2
  // voiceComponent = 70*0.1 + 80*0.8 + 50*0.1 = 7 + 64 + 5 = 76
  // combinedScore = round(100*0.4 + 76*0.6) = round(40 + 45.6) = round(85.6) = 86
  assert.equal(result.combinedScore, 86);
});

test('zero voice questions guards against divide-by-zero (all voice components 0)', () => {
  const result = computeCombinedScore({ voiceQuestions: [], answers: [], videoScore: 0, mcqScore: 100 });
  assert.equal(result.audioAverage, 0);
  assert.equal(result.textAverage, 0);
  // combinedScore = round(100*0.4 + 0*0.6) = 40
  assert.equal(result.combinedScore, 40);
});

test('missing/skipped answers score as 0, not excluded from the average', () => {
  const voiceQuestions = [{ id: 'q1' }, { id: 'q2' }];
  const answers = [
    { questionId: 'q1', audioAnalysis: { grading: { 'Total Score': 100 } }, textEvaluation: { metrics: { total_average: 100 } } },
    // q2 has no matching answer at all (skipped)
  ];
  const result = computeCombinedScore({ voiceQuestions, answers, videoScore: 0, mcqScore: 0 });
  assert.equal(result.audioAverage, 50); // (100+0)/2
  assert.equal(result.textAverage, 50);
});

test('non-finite inputs are coerced to 0 (NaN guard before persisting)', () => {
  const result = computeCombinedScore({
    voiceQuestions: [], answers: [], videoScore: NaN, mcqScore: undefined,
  });
  assert.equal(result.videoScore, 0);
  assert.equal(Number.isFinite(result.combinedScore), true);
});

test('mcqScore defaults to 0 when absent, matching the spec', () => {
  const result = computeCombinedScore({ voiceQuestions: [], answers: [], videoScore: 100 });
  // voiceComponent = 0*0.1 + 0*0.8 + 100*0.1 = 10; combinedScore = round(0*0.4 + 10*0.6) = 6
  assert.equal(result.combinedScore, 6);
});
