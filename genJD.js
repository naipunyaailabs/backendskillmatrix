// Generate a complete JD PDF that passes the validator (all required fields).
// Usage: node genJD.js
const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');

const out = path.join(__dirname, '..', 'sample-data', 'jd', 'Complete_Senior_Frontend_Developer_JD.pdf');
const doc = new PDFDocument({ margin: 50 });
doc.pipe(fs.createWriteStream(out));

const h = (t) => doc.moveDown(0.6).fontSize(13).fillColor('#111').text(t, { underline: true }).moveDown(0.3).fontSize(11).fillColor('#333');
const p = (t) => doc.fontSize(11).fillColor('#333').text(t).moveDown(0.15);

doc.fontSize(20).fillColor('#000').text('Senior Frontend Developer', { align: 'left' });
doc.moveDown(0.3);
doc.fontSize(11).fillColor('#333');
p('Company: Cognitbotz Solutions Pvt. Ltd.');
p('Location: Hyderabad, Telangana, India (Hybrid)');
p('Employment Type: Full-Time');
p('Department: Engineering / Product');
p('Experience Required: 4-6 years of professional frontend development experience');
p('Industry / Domain Experience: SaaS, Enterprise Web Applications, HR Tech');

h('Job Summary');
p('We are seeking an experienced Senior Frontend Developer to design, build, and maintain high-quality, responsive web applications. You will own the frontend architecture, mentor junior engineers, and collaborate closely with product, design, and backend teams to deliver an excellent user experience.');

h('Key Responsibilities');
p('- Build and maintain scalable, responsive UIs using React and modern JavaScript.');
p('- Translate Figma designs into pixel-perfect, accessible components.');
p('- Optimize application performance, bundle size, and rendering.');
p('- Integrate REST APIs and handle authentication, state management, and caching.');
p('- Write unit and integration tests; participate in code reviews.');
p('- Mentor junior developers and uphold frontend best practices.');

h('Required Skills');
p('- Strong proficiency in JavaScript (ES6+), HTML5, and CSS3.');
p('- 4+ years hands-on experience with React.js and its ecosystem.');
p('- Experience with Redux/Context, React Router, and hooks.');
p('- Proficiency with Tailwind CSS or styled-components.');
p('- Familiarity with Vite/Webpack, REST APIs, and Git.');
p('- Understanding of responsive design, accessibility (WCAG), and cross-browser compatibility.');

h('Preferred / Nice to Have');
p('- Experience with TypeScript, Next.js, and testing libraries (Jest, RTL).');
p('- Exposure to CI/CD pipelines and Docker.');
p('- Prior experience in HR Tech or SaaS products.');

h('Education');
p('Bachelor’s degree in Computer Science, Engineering, or a related field (or equivalent practical experience).');

doc.end();
console.log('Wrote:', out);
