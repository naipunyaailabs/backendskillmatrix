// Compensation band for a role, and the check an offer is measured against
// (client item 13: "Offer Generation from AI keeping in view Compensation
// Parameters").
//
// Deliberately advisory, not blocking: an out-of-band offer is a legitimate
// business decision that needs visibility and approval, not a hard refusal from
// the tool. The offer endpoints surface `status` so the UI can warn and the
// approval step has something to record.

// Salaries arrive from forms as "12,00,000", "₹1200000" or 1200000.
function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const stripped = value.replace(/[^\d.]/g, '');
  if (!stripped) return null;
  const n = Number(stripped);
  return Number.isFinite(n) ? n : null;
}

// A band is optional. When present, each supplied bound must be a sane number
// and min must not exceed max.
function validateBand(band) {
  if (!band || (band.min === undefined && band.max === undefined)) return { ok: true, value: null };

  const has = (v) => v !== undefined && v !== null && v !== '';
  const min = has(band.min) ? toNumber(band.min) : null;
  const max = has(band.max) ? toNumber(band.max) : null;

  if (has(band.min) && min === null) return { ok: false, error: 'Band minimum must be a number.' };
  if (has(band.max) && max === null) return { ok: false, error: 'Band maximum must be a number.' };
  if (min !== null && min < 0) return { ok: false, error: 'Band minimum cannot be negative.' };
  if (max !== null && max < 0) return { ok: false, error: 'Band maximum cannot be negative.' };
  if (min !== null && max !== null && min > max) {
    return { ok: false, error: 'Band minimum cannot be greater than the maximum.' };
  }
  if (min === null && max === null) return { ok: true, value: null };

  return { ok: true, value: { min, max } };
}

const fmt = (n) => n.toLocaleString('en-IN');

// Returns where `salary` sits relative to `band`:
//   within | above | below | no-band | unknown
function checkSalaryAgainstBand(salary, band) {
  const min = band && band.min !== undefined ? band.min : null;
  const max = band && band.max !== undefined ? band.max : null;
  if (min === null && max === null) return { status: 'no-band', message: null };

  const amount = toNumber(salary);
  if (amount === null) {
    return { status: 'unknown', message: 'Could not read the offered salary to check it against the band.' };
  }

  if (min !== null && amount < min) {
    return { status: 'below', message: `Offered salary is below the band for this role (${fmt(min)} minimum).` };
  }
  if (max !== null && amount > max) {
    return { status: 'above', message: `Offered salary is above the band for this role (${fmt(max)} maximum). This needs approval.` };
  }

  return { status: 'within', message: null };
}

module.exports = { validateBand, checkSalaryAgainstBand, toNumber };
