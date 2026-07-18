const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calculateHash } = require('../../utils/hash');

test('same bytes always produce the same hash (dedup relies on this)', () => {
  const buf = Buffer.from('resume contents here');
  assert.equal(calculateHash(buf), calculateHash(Buffer.from('resume contents here')));
});

test('different bytes produce different hashes', () => {
  assert.notEqual(calculateHash(Buffer.from('a')), calculateHash(Buffer.from('b')));
});

test('hash is a 64-char lowercase hex string (sha256)', () => {
  const hash = calculateHash(Buffer.from('anything'));
  assert.match(hash, /^[0-9a-f]{64}$/);
});
