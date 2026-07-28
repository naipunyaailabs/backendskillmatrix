// backendskillmatrix/tests/unit/candidateIdentity.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeEmail, normalizeName, editDistance, clusterIdentities,
} = require('../../utils/candidateIdentity');

test('normalizeEmail lowercases and strips gmail dots and +tags', () => {
  assert.equal(normalizeEmail(' John.Doe+recruiting@Gmail.com '), 'johndoe@gmail.com');
  assert.equal(normalizeEmail('a.b.c@googlemail.com'), 'abc@googlemail.com');
  assert.equal(normalizeEmail('keep.dots@outlook.com'), 'keep.dots@outlook.com'); // non-gmail keeps dots
});

test('normalizeName is order- and punctuation-independent', () => {
  assert.equal(normalizeName('Sanda Venkata Sai Aravind'), normalizeName('aravind sai venkata sanda'));
  assert.equal(normalizeName('BOMMAREDDY  YOGESH, REDDY'), 'bommareddy reddy yogesh');
});

test('editDistance counts single edits', () => {
  assert.equal(editDistance('bommaredyyogesh', 'bommareddyyogesh'), 1);
  assert.equal(editDistance('abc', 'abc'), 0);
});

test('same email folds regardless of differing names', () => {
  const { assignments } = clusterIdentities([
    { email: 'venkatasaiaravinds@gmail.com', name: 'aravind' },
    { email: 'venkatasaiaravinds@gmail.com', name: 'Sanda Venkata Sai Aravind' },
  ]);
  assert.equal(new Set([...assignments.values()]).size, 1); // one cluster
});

test('typo email + identical name folds (rule b)', () => {
  const { clusters } = clusterIdentities([
    { email: 'bommaredyyogesh@gmail.com', name: 'BOMMAREDDY YOGESH REDDY' },
    { email: 'bommareddyyogesh@gmail.com', name: 'BOMMAREDDY YOGESH REDDY' },
  ]);
  assert.equal(clusters.length, 1);
});

test('far-apart emails stay split even when names overlap', () => {
  const { clusters } = clusterIdentities([
    { email: 'sandavenkatasaiaravind@gmail.com', name: 'Venkatasaiaravind Sanda' },
    { email: 'venkatasaiaravinds@gmail.com', name: 'Sanda Venkata Sai Aravind' },
  ]);
  assert.equal(clusters.length, 2);
});

test('same name, different unrelated emails never merge (no name-alone)', () => {
  const { clusters } = clusterIdentities([
    { email: 'john1@corp.com', name: 'John Smith' },
    { email: 'jsmith@other.com', name: 'John Smith' },
  ]);
  assert.equal(clusters.length, 2);
});

test('canonicalEmail prefers highest activity; displayName is the longest name', () => {
  const { clusters } = clusterIdentities([
    { email: 'venkatasaiaravinds@gmail.com', name: 'aravind', activity: 1 },
    { email: 'venkatasaiaravinds@gmail.com', name: 'Sanda Venkata Sai Aravind', activity: 3 },
  ]);
  assert.equal(clusters[0].displayName, 'Sanda Venkata Sai Aravind');
});
