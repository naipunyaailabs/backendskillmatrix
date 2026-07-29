const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveManagerRecipient, validateNotifyThreshold } = require('../../utils/managerRouting');

test('an explicit manager on the request wins over the one stored on the JD', () => {
  const out = resolveManagerRecipient({
    explicitEmail: 'override@corp.com',
    explicitName: 'Override Person',
    jobDescription: { hiringManagerEmail: 'default@corp.com', hiringManagerName: 'Default Person' },
  });

  assert.deepEqual(out, { ok: true, email: 'override@corp.com', name: 'Override Person' });
});

test('with no override, the JD hiring manager is used', () => {
  const out = resolveManagerRecipient({
    jobDescription: { hiringManagerEmail: 'default@corp.com', hiringManagerName: 'Default Person' },
  });

  assert.deepEqual(out, { ok: true, email: 'default@corp.com', name: 'Default Person' });
});

test('no manager anywhere is a clear error, not a silent send to nobody', () => {
  const out = resolveManagerRecipient({ jobDescription: { hiringManagerEmail: null } });

  assert.equal(out.ok, false);
  assert.match(out.error, /hiring manager/i);
});

test('a missing job description entirely still errors cleanly', () => {
  assert.equal(resolveManagerRecipient({}).ok, false);
  assert.equal(resolveManagerRecipient({ jobDescription: null }).ok, false);
});

test('a blank or whitespace-only email does not count as a manager', () => {
  assert.equal(resolveManagerRecipient({ explicitEmail: '   ' , jobDescription: null }).ok, false);
  assert.equal(resolveManagerRecipient({ jobDescription: { hiringManagerEmail: '' } }).ok, false);
});

test('an obviously malformed email is rejected before we try to send to it', () => {
  const out = resolveManagerRecipient({ explicitEmail: 'not-an-email', jobDescription: null });
  assert.equal(out.ok, false);
  assert.match(out.error, /valid email/i);
});

test('the email is trimmed and lowercased so duplicates do not diverge', () => {
  const out = resolveManagerRecipient({ explicitEmail: '  Manager@Corp.COM  ', jobDescription: null });
  assert.equal(out.email, 'manager@corp.com');
});

test('a missing name falls back to null rather than the string "undefined"', () => {
  const out = resolveManagerRecipient({ explicitEmail: 'm@corp.com', jobDescription: null });
  assert.equal(out.name, null);
});

// managerNotifyThreshold gates the Phase 2 auto-notify. Null means "never".
test('a null threshold is valid and means never auto-notify', () => {
  assert.deepEqual(validateNotifyThreshold(null), { ok: true, value: null });
  assert.deepEqual(validateNotifyThreshold(undefined), { ok: true, value: null });
  assert.deepEqual(validateNotifyThreshold(''), { ok: true, value: null });
});

test('a threshold inside the 1-10 interview scale is accepted', () => {
  assert.deepEqual(validateNotifyThreshold(7), { ok: true, value: 7 });
  assert.deepEqual(validateNotifyThreshold('7'), { ok: true, value: 7 });
  assert.deepEqual(validateNotifyThreshold(1), { ok: true, value: 1 });
  assert.deepEqual(validateNotifyThreshold(10), { ok: true, value: 10 });
});

test('a threshold outside the interview scale is rejected', () => {
  assert.equal(validateNotifyThreshold(0).ok, false);
  assert.equal(validateNotifyThreshold(11).ok, false);
  assert.equal(validateNotifyThreshold(6.5).ok, false);
  assert.equal(validateNotifyThreshold('abc').ok, false);
});
