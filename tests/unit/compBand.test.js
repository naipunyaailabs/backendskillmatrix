const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateBand, checkSalaryAgainstBand } = require('../../utils/compBand');

// --- band definition ---
test('a band with a min below its max is valid', () => {
  assert.equal(validateBand({ min: 800000, max: 1200000 }).ok, true);
});

test('a band with no values at all is valid — comp bands are optional', () => {
  assert.deepEqual(validateBand({}), { ok: true, value: null });
  assert.deepEqual(validateBand(null), { ok: true, value: null });
});

test('an inverted band is rejected', () => {
  const out = validateBand({ min: 1200000, max: 800000 });
  assert.equal(out.ok, false);
  assert.match(out.error, /minimum/i);
});

test('a negative salary band is rejected', () => {
  assert.equal(validateBand({ min: -1, max: 100 }).ok, false);
});

test('a non-numeric band value is rejected rather than coerced to zero', () => {
  assert.equal(validateBand({ min: 'abc', max: 100 }).ok, false);
});

test('a blank band field means unset, and must never become a floor of zero', () => {
  const out = validateBand({ min: '', max: 100 });
  assert.equal(out.ok, true);
  assert.equal(out.value.min, null, 'blank must not be read as 0, which would pass every salary');
  assert.equal(out.value.max, 100);
});

test('numeric strings from a form are accepted and normalised', () => {
  const out = validateBand({ min: '800000', max: '1200000' });
  assert.equal(out.ok, true);
  assert.deepEqual(out.value, { min: 800000, max: 1200000 });
});

test('a half-open band is allowed — a floor with no ceiling is meaningful', () => {
  assert.deepEqual(validateBand({ min: 800000 }).value, { min: 800000, max: null });
  assert.deepEqual(validateBand({ max: 1200000 }).value, { min: null, max: 1200000 });
});

// --- offer checked against the band ---
const band = { min: 800000, max: 1200000 };

test('a salary inside the band passes cleanly', () => {
  assert.deepEqual(checkSalaryAgainstBand(1000000, band), { status: 'within', message: null });
});

test('the band edges are inclusive', () => {
  assert.equal(checkSalaryAgainstBand(800000, band).status, 'within');
  assert.equal(checkSalaryAgainstBand(1200000, band).status, 'within');
});

test('a salary above the band is flagged as needing approval, not blocked', () => {
  const out = checkSalaryAgainstBand(1500000, band);
  assert.equal(out.status, 'above');
  assert.match(out.message, /above/i);
});

test('a salary below the band is flagged too', () => {
  const out = checkSalaryAgainstBand(500000, band);
  assert.equal(out.status, 'below');
  assert.match(out.message, /below/i);
});

test('with no band defined nothing is flagged', () => {
  assert.equal(checkSalaryAgainstBand(9999999, null).status, 'no-band');
  assert.equal(checkSalaryAgainstBand(9999999, {}).status, 'no-band');
});

test('a half-open band only constrains the side it defines', () => {
  assert.equal(checkSalaryAgainstBand(9999999, { min: 800000, max: null }).status, 'within');
  assert.equal(checkSalaryAgainstBand(1, { min: 800000, max: null }).status, 'below');
});

test('an unparseable salary is reported rather than silently passing', () => {
  assert.equal(checkSalaryAgainstBand('not a number', band).status, 'unknown');
  assert.equal(checkSalaryAgainstBand(null, band).status, 'unknown');
});

test('a salary written with separators is understood', () => {
  assert.equal(checkSalaryAgainstBand('10,00,000', band).status, 'within');
  assert.equal(checkSalaryAgainstBand('₹ 1000000', band).status, 'within');
});
