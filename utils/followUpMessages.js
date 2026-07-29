// Email bodies for the post-offer follow-up cadence. Kept free of I/O so the
// wording — which is contractual, the client specified exactly what each chaser
// must request — can be asserted in unit tests.

const {
  OFFER_ACCEPTANCE_REMINDER,
  RESIGNATION_PROOF_REQUEST,
  RESIGNATION_ACCEPTANCE_REQUEST,
} = require('./followUpRules');

const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function shell({ heading, greeting, body, cta, companyName, hrEmail }) {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111827;">
      <h2 style="color: #2563eb; margin-top: 0;">${esc(heading)}</h2>
      <p>${esc(greeting)}</p>
      ${body}
      ${cta || ''}
      <p style="margin-top: 24px;">If you have already sent this, please ignore this reminder.</p>
      <p style="margin-top: 24px;">Best regards,<br/>HR Team${companyName ? `<br/>${esc(companyName)}` : ''}</p>
      ${hrEmail ? `<p style="color:#6b7280; font-size:12px;">Questions? Reach us at ${esc(hrEmail)}</p>` : ''}
    </div>
  `;
}

function button(url, label) {
  if (!url) return '';
  return `
      <div style="text-align:center; margin: 24px 0;">
        <a href="${esc(url)}" style="background-color:#2563eb; color:#ffffff; padding:12px 24px;
           text-decoration:none; border-radius:6px; display:inline-block; font-weight:bold;">${esc(label)}</a>
      </div>`;
}

const BUILDERS = {
  // +48h from send, only while the offer is still unaccepted.
  [OFFER_ACCEPTANCE_REMINDER]: (c) => ({
    subject: `Action needed: your offer for ${c.position}`,
    html: shell({
      ...c,
      heading: 'Awaiting your response to our offer',
      greeting: `Dear ${c.candidateName || 'Candidate'},`,
      body: `<p>We recently sent you an offer for the <strong>${esc(c.position)}</strong> role${
        c.companyName ? ` at <strong>${esc(c.companyName)}</strong>` : ''
      }. We have not yet received your acceptance or acknowledgement.</p>
      <p>Please confirm your decision using the link below so we can proceed with the next steps.</p>`,
      cta: button(c.acceptanceUrl, 'Accept or decline the offer'),
    }),
  }),

  // +7d from acceptance.
  [RESIGNATION_PROOF_REQUEST]: (c) => ({
    subject: `Resignation proof required — ${c.position}`,
    html: shell({
      ...c,
      heading: 'Please share your proof of resignation',
      greeting: `Dear ${c.candidateName || 'Candidate'},`,
      body: `<p>Thank you for accepting our offer for the <strong>${esc(c.position)}</strong> role.</p>
      <p>As the next step in your onboarding, please submit proof that you have resigned from your current organisation. Any one of the following is acceptable:</p>
      <ul>
        <li>A copy of your resignation letter</li>
        <li>A system-generated screenshot of the submitted resignation</li>
        <li>Any other documentary proof of resignation</li>
      </ul>
      <p>Kindly reply to this email with the document attached.</p>`,
    }),
  }),

  // +14d from acceptance.
  [RESIGNATION_ACCEPTANCE_REQUEST]: (c) => ({
    subject: `Resignation acceptance copy required — ${c.position}`,
    html: shell({
      ...c,
      heading: 'Please share your resignation acceptance copy',
      greeting: `Dear ${c.candidateName || 'Candidate'},`,
      body: `<p>Further to your acceptance of our offer for the <strong>${esc(c.position)}</strong> role, we now require the
      <strong>resignation acceptance copy</strong> issued by your current employer, confirming they have formally accepted your resignation.</p>
      <p>Please submit this to HR at your earliest convenience so we can confirm your joining date.</p>`,
    }),
  }),
};

function buildFollowUpMessage(type, context = {}) {
  const builder = BUILDERS[type];
  if (!builder) throw new Error(`Unknown follow-up type: ${type}`);
  return builder(context);
}

module.exports = { buildFollowUpMessage };
