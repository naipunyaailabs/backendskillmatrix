const { test } = require('node:test');
const assert = require('node:assert/strict');
const { extractBearerToken } = require('../../middleware/extensionAuth');

test('extractBearerToken pulls the token out of a Bearer header', () => {
  assert.equal(extractBearerToken('Bearer abc.def.ghi'), 'abc.def.ghi');
});

test('extractBearerToken is case-insensitive on the scheme', () => {
  assert.equal(extractBearerToken('bearer xyz'), 'xyz');
});

test('extractBearerToken returns null for missing or malformed headers', () => {
  assert.equal(extractBearerToken(undefined), null);
  assert.equal(extractBearerToken(''), null);
  assert.equal(extractBearerToken('Basic abc'), null);
  assert.equal(extractBearerToken('Bearer'), null);
});
