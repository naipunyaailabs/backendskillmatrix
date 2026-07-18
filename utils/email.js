const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: process.env.SMTP_PORT,
  secure: true,
  tls: {
    rejectUnauthorized: false
  },
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

async function sendReportEmail(userEmail, reportUrl, candidateEmail, jobTitle) {
  const mailOptions = {
    from: `"SkillMatrix Reports" <${process.env.EMAIL_USER}>`,
    to: userEmail,
    subject: `Assessment Report for ${candidateEmail} - ${jobTitle}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #2563eb;">Assessment Report Ready</h2>
        <p>The assessment report for candidate <strong>${candidateEmail}</strong> is now available.</p>
        <p>Position: <strong>${jobTitle}</strong></p>
        
        <div style="text-align: center; margin: 20px 0;">
          <a href="${reportUrl}" 
             style="background-color: #2563eb; color: white; padding: 10px 20px; 
                    text-decoration: none; border-radius: 5px; display: inline-block;">
            Download Full Report
          </a>
        </div>
        
        <p style="color: #6b7280; font-size: 12px;">
          This report contains confidential assessment data. Please handle appropriately.
        </p>
      </div>
    `
  };

  await transporter.sendMail(mailOptions);
}

module.exports = { transporter, sendReportEmail };
