// A missing COMPANY name must never hard-fail JD validation. In many real
// JDs the company appears only in a logo image (not extractable text), so
// the validator reports it missing. Demote that specific issue to a
// recommendation; other critical gaps (title/skills/requirements) still block.
// Extracted out of server.js's POST /api/validate-jd handler so this rule is
// unit-testable without a live call to the AI validation service.
const isCompanyIssue = (s) => typeof s === 'string' && /company/i.test(s);

function relaxMissingCompanyValidation(validation, detailedReport) {
  if (!validation) return { validation, detailedReport, relaxed: false };

  let relaxedCompany = false;

  if (Array.isArray(validation.missingCriticalFields)) {
    const before = validation.missingCriticalFields.length;
    validation.missingCriticalFields = validation.missingCriticalFields.filter(f => f !== 'company');
    relaxedCompany = relaxedCompany || validation.missingCriticalFields.length < before;
  }
  if (Array.isArray(validation.errors)) {
    const companyErrors = validation.errors.filter(isCompanyIssue);
    if (companyErrors.length) {
      relaxedCompany = true;
      validation.errors = validation.errors.filter(e => !isCompanyIssue(e));
      validation.warnings = [...(validation.warnings || []), ...companyErrors];
    }
  }

  if (!relaxedCompany) return { validation, detailedReport, relaxed: false };

  if (Array.isArray(validation.missingRecommendedFields) && !validation.missingRecommendedFields.includes('company')) {
    validation.missingRecommendedFields.push('company');
  }
  // Valid again once no critical errors remain.
  const noCriticalLeft = (validation.missingCriticalFields?.length || 0) === 0 && (validation.errors?.length || 0) === 0;
  if (noCriticalLeft) validation.isValid = true;
  // Undo the score penalty the validator applied for the missing company.
  if (typeof validation.suitabilityScore === 'number') {
    validation.suitabilityScore = Math.min(100, validation.suitabilityScore + 20);
  }
  // Keep the human-readable report consistent with the relaxed result.
  let updatedReport = detailedReport;
  if (validation.isValid && typeof detailedReport === 'string') {
    updatedReport = detailedReport
      .replace(/Validity:\s*INVALID/gi, 'Validity: VALID')
      .replace(/^INVALID\s*$/m, 'VALID')
      .replace(/^\s*-\s*Company name is missing\s*$/gim, '')
      .replace(/Critical Errors:\s*\n(\s*\n)?/gi, (m) => (/-/.test(m) ? m : 'Critical Errors:\n  - None\n'));
  }

  return { validation, detailedReport: updatedReport, relaxed: true };
}

module.exports = { relaxMissingCompanyValidation };
