const { test } = require('node:test');
const assert = require('node:assert/strict');
const { candidateDedupeHash, validateIngestPayload } = require('../../utils/candidateIngest');

test('dedupeHash is stable for the same identity, ignoring email case/whitespace', () => {
  const a = candidateDedupeHash('u1', { email: 'Jane@Foo.com ' });
  const b = candidateDedupeHash('u1', { email: 'jane@foo.com' });
  assert.equal(a, b);
  assert.match(a, /^[0-9a-f]{64}$/);
});

test('dedupeHash differs across users and across identities', () => {
  assert.notEqual(candidateDedupeHash('u1', { email: 'a@b.com' }), candidateDedupeHash('u2', { email: 'a@b.com' }));
  assert.notEqual(candidateDedupeHash('u1', { email: 'a@b.com' }), candidateDedupeHash('u1', { email: 'c@d.com' }));
});

test('dedupeHash falls back email -> phone -> sourceUrl -> name', () => {
  const byPhone = candidateDedupeHash('u1', { phone: '(98) 765-43210' });
  const byPhone2 = candidateDedupeHash('u1', { phone: '9876543210' });
  assert.equal(byPhone, byPhone2);
  assert.doesNotThrow(() => candidateDedupeHash('u1', { name: 'Only Name' }));
});

test('dedupeHash throws when no identifier is present', () => {
  assert.throws(() => candidateDedupeHash('u1', {}), /no identifier/);
});

test('validateIngestPayload rejects an unknown source', () => {
  const r = validateIngestPayload({ source: 'twitter', parsedData: { name: 'X' } });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /source/i.test(e)));
});

test('validateIngestPayload rejects parsedData with neither name nor email', () => {
  const r = validateIngestPayload({ source: 'pdf', parsedData: { phone: '123' } });
  assert.equal(r.ok, false);
});

test('validateIngestPayload accepts a good payload and coerces skills to an array', () => {
  const r = validateIngestPayload({
    source: 'linkedin',
    sourceUrl: 'https://www.linkedin.com/in/jane',
    jobDescriptionId: '  ',
    parsedData: { name: 'Jane', email: 'jane@foo.com', skills: 'React, Node' },
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.value.parsedData.skills, ['React', 'Node']);
  assert.equal(r.value.jobDescriptionId, null); // whitespace-only dropped
  assert.equal(r.value.source, 'linkedin');
});
