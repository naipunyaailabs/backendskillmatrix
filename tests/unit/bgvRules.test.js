const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateTransition, validateCompletion, BGV_STATUSES, BGV_OUTCOMES } = require('../../utils/bgvRules');

test('a new check moves from pending into in-progress', () => {
  assert.equal(validateTransition('pending', 'in-progress').ok, true);
});

test('a check in progress can complete, fail, or be cancelled', () => {
  for (const next of ['completed', 'failed', 'cancelled']) {
    assert.equal(validateTransition('in-progress', next).ok, true, next);
  }
});

test('a completed check is terminal — it cannot be reopened', () => {
  for (const next of BGV_STATUSES) {
    if (next === 'completed') continue;
    const out = validateTransition('completed', next);
    assert.equal(out.ok, false, `completed -> ${next} should be refused`);
  }
});

test('a cancelled check is terminal', () => {
  assert.equal(validateTransition('cancelled', 'in-progress').ok, false);
});

test('a check cannot skip straight from pending to completed', () => {
  const out = validateTransition('pending', 'completed');
  assert.equal(out.ok, false);
  assert.match(out.error, /in-progress/i);
});

test('an unknown status is rejected rather than silently stored', () => {
  assert.equal(validateTransition('pending', 'banana').ok, false);
  assert.equal(validateTransition('banana', 'completed').ok, false);
});

test('re-declaring the same status is a no-op, not an error', () => {
  const out = validateTransition('in-progress', 'in-progress');
  assert.equal(out.ok, true);
  assert.equal(out.noop, true);
});

// Completion is what triggers the candidate + recruiter intimation, so it must
// carry a verdict — "completed" with no outcome tells nobody anything.
test('completing a check requires an outcome', () => {
  const out = validateCompletion({ outcome: null });
  assert.equal(out.ok, false);
  assert.match(out.error, /outcome/i);
});

test('every documented outcome value is recognised', () => {
  // Notes supplied throughout: non-clear outcomes require them (see below), so
  // this asserts the outcome vocabulary only, not the notes rule.
  for (const outcome of BGV_OUTCOMES) {
    assert.equal(validateCompletion({ outcome, notes: 'detail' }).ok, true, outcome);
  }
});

test('an invented outcome is rejected', () => {
  assert.equal(validateCompletion({ outcome: 'probably-fine' }).ok, false);
});

test('a discrepancy outcome must explain itself', () => {
  assert.equal(validateCompletion({ outcome: 'discrepancy' }).ok, false);
  assert.equal(validateCompletion({ outcome: 'discrepancy', notes: 'Dates differ' }).ok, true);
});

test('a clear outcome needs no notes', () => {
  assert.equal(validateCompletion({ outcome: 'clear' }).ok, true);
});
