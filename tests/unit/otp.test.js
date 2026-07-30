const { test } = require('node:test');
const assert = require('node:assert');
const { generateOtp, hashOtp, otpExpiryFrom, verifyOtp } = require('../../utils/otp');

test('generateOtp always returns a 6-digit numeric string', () => {
  for (let i = 0; i < 50; i++) {
    const code = generateOtp();
    assert.match(code, /^\d{6}$/);
  }
});

test('otpExpiryFrom sets expiry 10 minutes ahead', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const expiry = otpExpiryFrom(now);
  assert.strictEqual(expiry.getTime() - now.getTime(), 10 * 60 * 1000);
});

test('verifyOtp accepts the correct code before expiry', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const result = verifyOtp({
    submittedCode: '123456',
    storedHash: hashOtp('123456'),
    expiresAt: otpExpiryFrom(now),
    now,
  });
  assert.strictEqual(result.ok, true);
});

test('verifyOtp rejects a wrong code', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const result = verifyOtp({
    submittedCode: '000000',
    storedHash: hashOtp('123456'),
    expiresAt: otpExpiryFrom(now),
    now,
  });
  assert.strictEqual(result.ok, false);
  assert.match(result.error, /incorrect/i);
});

test('verifyOtp rejects an expired code even if correct', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const expiresAt = otpExpiryFrom(new Date(now.getTime() - 11 * 60 * 1000));
  const result = verifyOtp({
    submittedCode: '123456',
    storedHash: hashOtp('123456'),
    expiresAt,
    now,
  });
  assert.strictEqual(result.ok, false);
  assert.match(result.error, /expired/i);
});

test('verifyOtp rejects when no code was ever requested', () => {
  const result = verifyOtp({ submittedCode: '123456', storedHash: null, expiresAt: null });
  assert.strictEqual(result.ok, false);
  assert.match(result.error, /no verification code/i);
});
