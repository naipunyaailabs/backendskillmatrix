// Diagnose SMTP deliverability. Usage: node emailTest.js recipient@example.com
require('dotenv').config();
const nodemailer = require('nodemailer');

const to = process.argv[2] || process.env.ADMIN_EMAIL;

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT),
  secure: true,
  tls: { rejectUnauthorized: false },
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  logger: true,
  debug: true,
});

(async () => {
  console.log('SMTP:', process.env.SMTP_HOST + ':' + process.env.SMTP_PORT, 'user:', process.env.SMTP_USER);
  try {
    const ok = await transporter.verify();
    console.log('verify():', ok);
  } catch (e) {
    console.error('verify FAILED:', e.message);
  }

  try {
    const r = await transporter.sendMail({
      from: `"SkillMatrix Test" <${process.env.EMAIL_USER}>`,
      to,
      subject: 'SkillMatrix SMTP deliverability test',
      text: 'If you received this, SMTP delivery works. Time: ' + new Date().toISOString(),
    });
    console.log('--- RESULT ---');
    console.log('messageId:', r.messageId);
    console.log('accepted :', r.accepted);
    console.log('rejected :', r.rejected);
    console.log('response :', r.response);
    console.log('envelope :', JSON.stringify(r.envelope));
  } catch (e) {
    console.error('sendMail FAILED:', e.message);
  }
  process.exit(0);
})();
