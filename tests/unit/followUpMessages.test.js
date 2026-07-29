const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildFollowUpMessage } = require('../../utils/followUpMessages');
const {
  OFFER_ACCEPTANCE_REMINDER,
  RESIGNATION_PROOF_REQUEST,
  RESIGNATION_ACCEPTANCE_REQUEST,
} = require('../../utils/followUpRules');

const ctx = {
  candidateName: 'Asha Menon',
  position: 'Senior Data Engineer',
  companyName: 'Cognitbotz',
  acceptanceUrl: 'https://app.example.com/offer/respond/tok-123',
  hrEmail: 'hr@cognitbotz.com',
};

test('the 48-hour chaser asks the candidate to accept and links to the acceptance page', () => {
  const msg = buildFollowUpMessage(OFFER_ACCEPTANCE_REMINDER, ctx);

  assert.match(msg.subject, /offer/i);
  assert.ok(msg.html.includes(ctx.acceptanceUrl), 'must link to the acceptance page');
  assert.match(msg.html, /accept/i);
});

test('the 7-day chaser asks for proof of resignation, per the client spec', () => {
  const msg = buildFollowUpMessage(RESIGNATION_PROOF_REQUEST, ctx);

  assert.match(msg.subject, /resignation/i);
  // Client specified: resignation copy / system-generated screenshot / proof.
  assert.match(msg.html, /resignation/i);
  assert.match(msg.html, /screenshot|proof/i);
});

test('the 14-day chaser asks specifically for the resignation ACCEPTANCE copy', () => {
  const msg = buildFollowUpMessage(RESIGNATION_ACCEPTANCE_REQUEST, ctx);

  assert.match(msg.subject, /resignation acceptance/i);
  assert.match(msg.html, /acceptance/i);
});

test('the 7-day and 14-day chasers are distinguishable, not the same email twice', () => {
  const proof = buildFollowUpMessage(RESIGNATION_PROOF_REQUEST, ctx);
  const acceptance = buildFollowUpMessage(RESIGNATION_ACCEPTANCE_REQUEST, ctx);

  assert.notEqual(proof.subject, acceptance.subject);
  assert.notEqual(proof.html, acceptance.html);
});

test('every message addresses the candidate by name and names the role', () => {
  for (const type of [OFFER_ACCEPTANCE_REMINDER, RESIGNATION_PROOF_REQUEST, RESIGNATION_ACCEPTANCE_REQUEST]) {
    const msg = buildFollowUpMessage(type, ctx);
    assert.ok(msg.html.includes('Asha Menon'), `${type} should greet the candidate`);
    assert.ok(msg.html.includes('Senior Data Engineer'), `${type} should name the role`);
  }
});

test('an unknown follow-up type is a programming error, not a silent empty email', () => {
  assert.throws(() => buildFollowUpMessage('not-a-real-type', ctx), /unknown follow-up type/i);
});

test('a missing candidate name degrades to a neutral greeting rather than printing undefined', () => {
  const msg = buildFollowUpMessage(OFFER_ACCEPTANCE_REMINDER, { ...ctx, candidateName: null });

  assert.ok(!msg.html.includes('undefined'));
  assert.ok(!msg.html.includes('null'));
});
