const { test } = require('node:test');
const assert = require('node:assert/strict');
const { relaxMissingCompanyValidation } = require('../../utils/jdValidationRelax');

test('demotes a missing-company critical field to a recommendation, not a hard failure', () => {
  const validation = {
    isValid: false,
    missingCriticalFields: ['company', 'skills'],
    errors: [],
    warnings: [],
    missingRecommendedFields: [],
    suitabilityScore: 60,
  };
  const { relaxed } = relaxMissingCompanyValidation(validation, undefined);

  assert.equal(relaxed, true);
  assert.deepEqual(validation.missingCriticalFields, ['skills']); // company removed
  assert.ok(validation.missingRecommendedFields.includes('company'));
  // other critical gaps still block -> isValid stays false
  assert.equal(validation.isValid, false);
});

test('flips isValid back to true once company was the only critical issue', () => {
  const validation = {
    isValid: false,
    missingCriticalFields: ['company'],
    errors: [],
    warnings: [],
    missingRecommendedFields: [],
    suitabilityScore: 70,
  };
  relaxMissingCompanyValidation(validation, 'Validity: INVALID\nCritical Errors:\n  - Company name is missing\n');

  assert.equal(validation.isValid, true);
  assert.equal(validation.suitabilityScore, 90); // +20 penalty undone
});

test('suitabilityScore bump is capped at 100', () => {
  const validation = {
    isValid: false, missingCriticalFields: ['company'], errors: [], warnings: [], suitabilityScore: 95,
  };
  relaxMissingCompanyValidation(validation, undefined);
  assert.equal(validation.suitabilityScore, 100);
});

test('non-company errors are left alone and still block validity', () => {
  const validation = {
    isValid: false,
    missingCriticalFields: ['company'],
    errors: ['Job title is required'],
    warnings: [],
  };
  const { relaxed } = relaxMissingCompanyValidation(validation, undefined);

  assert.equal(relaxed, true); // company was still relaxed
  assert.deepEqual(validation.errors, ['Job title is required']); // untouched
  assert.equal(validation.isValid, false); // still invalid due to the other error
});

test('company-mentioning error text is moved from errors to warnings', () => {
  const validation = {
    isValid: false,
    missingCriticalFields: [],
    errors: ['Company name could not be extracted'],
    warnings: ['Minor formatting issue'],
  };
  relaxMissingCompanyValidation(validation, undefined);

  assert.deepEqual(validation.errors, []);
  assert.deepEqual(validation.warnings, ['Minor formatting issue', 'Company name could not be extracted']);
});

test('no-op when nothing company-related is missing', () => {
  const validation = { isValid: true, missingCriticalFields: [], errors: [], warnings: [] };
  const { relaxed } = relaxMissingCompanyValidation(validation, 'Validity: VALID');
  assert.equal(relaxed, false);
});

test('detailedReport text is rewritten to match the relaxed result', () => {
  const validation = { isValid: false, missingCriticalFields: ['company'], errors: [], warnings: [] };
  const { detailedReport } = relaxMissingCompanyValidation(
    validation,
    'Validity: INVALID\nCritical Errors:\n  - Company name is missing\n'
  );
  assert.match(detailedReport, /Validity: VALID/);
  assert.doesNotMatch(detailedReport, /Company name is missing/);
});
