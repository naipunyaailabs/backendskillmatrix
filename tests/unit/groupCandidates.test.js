// backendskillmatrix/tests/unit/groupCandidates.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { groupPipelineRows } = require('../../utils/groupCandidates');

const resolve = new Map([
  ['bommaredyyogesh@gmail.com', { canonicalId: 'c1', displayName: 'Bommareddy Yogesh Reddy' }],
  ['bommareddyyogesh@gmail.com', { canonicalId: 'c1', displayName: 'Bommareddy Yogesh Reddy' }],
]);

test('folds all attempts into one row: latest status, best score', () => {
  const rows = [
    { id: 'r1', email: 'bommaredyyogesh@gmail.com', name: 'x', jobTitle: 'AI Intern', stage: 'scheduled', status: 'active', score: null, scheduledAt: '2026-07-27T09:00:00Z', decidedAt: null, tatDays: null },
    { id: 'r2', email: 'bommareddyyogesh@gmail.com', name: 'x', jobTitle: 'AI Intern', stage: 'interviewed', status: 'interviewed', score: 100, scheduledAt: '2026-07-27T08:00:00Z', decidedAt: null, tatDays: null },
    { id: 'r3', email: 'bommareddyyogesh@gmail.com', name: 'x', jobTitle: 'AI Intern', stage: 'interviewed', status: 'interviewed', score: 0, scheduledAt: '2026-07-27T07:00:00Z', decidedAt: null, tatDays: null },
  ];
  const g = groupPipelineRows(rows, resolve);
  assert.equal(g.length, 1);
  assert.equal(g[0].id, 'c1');
  assert.equal(g[0].name, 'Bommareddy Yogesh Reddy');
  assert.equal(g[0].attemptCount, 3);
  assert.equal(g[0].status, 'active');   // r1 is most recent (09:00)
  assert.equal(g[0].score, 100);         // best across attempts
});

test('rows with no identity match fall back to their own email as id', () => {
  const g = groupPipelineRows(
    [{ id: 'r9', email: 'solo@x.com', name: 'Solo', jobTitle: 'Dev', stage: 'scheduled', status: 'active', score: null, scheduledAt: '2026-07-27T00:00:00Z', decidedAt: null, tatDays: null }],
    new Map(),
  );
  assert.equal(g.length, 1);
  assert.equal(g[0].attemptCount, 1);
});
