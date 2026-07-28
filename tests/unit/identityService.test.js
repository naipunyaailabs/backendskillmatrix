// backendskillmatrix/tests/unit/identityService.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildIdentityRows } = require('../../services/identityService');

test('buildIdentityRows gives every member the same canonicalId per cluster', () => {
  let n = 0;
  const makeId = () => `id-${++n}`;
  const clusters = [
    { canonicalEmail: 'a@x.com', displayName: 'A', members: ['a@x.com', 'a2@x.com'] },
    { canonicalEmail: 'b@y.com', displayName: 'B', members: ['b@y.com'] },
  ];
  const rows = buildIdentityRows('u1', clusters, makeId);
  const byEmail = Object.fromEntries(rows.map((r) => [r.rawEmail, r.canonicalId]));
  assert.equal(byEmail['a@x.com'], byEmail['a2@x.com']);
  assert.notEqual(byEmail['a@x.com'], byEmail['b@y.com']);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.userId === 'u1'));
});
