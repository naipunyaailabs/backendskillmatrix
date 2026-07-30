const crypto = require('crypto');

// Candidate identity check for the assessment link (a link is a bearer
// token — whoever holds it can open it, so nothing before this proved the
// person taking the test is the person it was scheduled for). A 6-digit
// code emailed to the candidate's registered address is the minimum bar:
// it doesn't stop someone with access to that inbox, but it stops a plain
// link-forward, which is the failure mode this was built for.

const OTP_LENGTH = 6;
const OTP_TTL_MINUTES = 10;

function generateOtp() {
  // Avoid a leading zero looking "off" to a candidate reading it off an
  // email — a plain random 6-digit number in [100000, 999999].
  const code = crypto.randomInt(100000, 1000000).toString();
  return code;
}

function hashOtp(code) {
  return crypto.createHash('sha256').update(String(code)).digest('hex');
}

function otpExpiryFrom(now = new Date()) {
  return new Date(now.getTime() + OTP_TTL_MINUTES * 60 * 1000);
}

// Single check covering every failure mode explicitly, so the caller never
// has to reconstruct "why" from a bare boolean.
function verifyOtp({ submittedCode, storedHash, expiresAt, now = new Date() } = {}) {
  if (!storedHash || !expiresAt) return { ok: false, error: 'No verification code was requested for this session.' };
  if (new Date(now) > new Date(expiresAt)) return { ok: false, error: 'This code has expired. Request a new one.' };
  if (!submittedCode || hashOtp(submittedCode) !== storedHash) return { ok: false, error: 'Incorrect code. Please try again.' };
  return { ok: true, error: null };
}

module.exports = { generateOtp, hashOtp, otpExpiryFrom, verifyOtp, OTP_LENGTH, OTP_TTL_MINUTES };
