// backendskillmatrix/extension/tests/linkedin.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { parseLinkedInProfile, extractContactInfo } = require('../src/lib/linkedin.js');

const FIXTURE = `
<main>
  <section class="pv-top-card">
    <h1>Ravi Kumar</h1>
    <div class="text-body-medium">Senior Backend Engineer at Acme</div>
    <span class="text-body-small pv-location">Bengaluru, India</span>
  </section>
  <section id="experience">
    <ul>
      <li class="experience-item">
        <span class="exp-title">Senior Backend Engineer</span>
        <span class="exp-company">Acme</span>
        <span class="exp-dates">Jan 2021 - Present</span>
      </li>
      <li class="experience-item">
        <span class="exp-title">Backend Engineer</span>
        <span class="exp-company">Globex</span>
        <span class="exp-dates">2018 - 2021</span>
      </li>
    </ul>
  </section>
  <section id="skills">
    <ul>
      <li class="skill-item">Node.js</li>
      <li class="skill-item">PostgreSQL</li>
      <li class="skill-item">AWS</li>
    </ul>
  </section>
</main>`;

test('parseLinkedInProfile extracts name, headline, location, experience, skills', () => {
  const doc = new JSDOM(FIXTURE).window.document;
  const p = parseLinkedInProfile(doc, { url: 'https://www.linkedin.com/in/ravi' });
  assert.equal(p.source, 'linkedin');
  assert.equal(p.sourceUrl, 'https://www.linkedin.com/in/ravi');
  assert.equal(p.name, 'Ravi Kumar');
  assert.equal(p.headline, 'Senior Backend Engineer at Acme');
  assert.equal(p.location, 'Bengaluru, India');
  assert.equal(p.experience.length, 2);
  assert.equal(p.experience[0].title, 'Senior Backend Engineer');
  assert.equal(p.experience[0].company, 'Acme');
  assert.deepEqual(p.skills, ['Node.js', 'PostgreSQL', 'AWS']);
});

const HASHED_CLASS_FIXTURE = `
<main>
  <div>
    <h2>Nehal Singh</h2>
    <span>She/Her</span>
    <span>· 1st</span>
    <div>Intern @RAC-DRDO | AIML & DSA Enthusiast</div>
    <div>Bennett University</div>
    <div>New Delhi, Delhi, India</div>
    <a>Contact info</a>
  </div>
  <h2>Highlights</h2>
  <div>some highlight</div>
  <h2>Activity</h2>
  <div>some activity</div>
  <h2>Experience</h2>
  <div>
    <div>Software Engineering Intern @ RAC-DRDO</div>
    <div>Jun 2025 - Aug 2025</div>
  </div>
  <h2>Education</h2>
  <div>Bennett University</div>
  <h2>Skills (3)</h2>
  <div>
    <div>Python</div>
    <div>Machine Learning</div>
    <div>DSA</div>
  </div>
  <h2>Interests</h2>
</main>`;

test('parseLinkedInProfile falls back to heading-position extraction when classes are hashed', () => {
  const doc = new JSDOM(HASHED_CLASS_FIXTURE).window.document;
  const p = parseLinkedInProfile(doc, { url: 'https://www.linkedin.com/in/nehal' });
  assert.equal(p.name, 'Nehal Singh');
  assert.equal(p.headline, 'Intern @RAC-DRDO | AIML & DSA Enthusiast');
  assert.equal(p.location, 'New Delhi, Delhi, India');
  assert.equal(p.experience.length, 2);
  assert.equal(p.experience[0].title, 'Software Engineering Intern @ RAC-DRDO');
  assert.deepEqual(p.skills, ['Python', 'Machine Learning', 'DSA']);
});

const SKILLS_DETAIL_FIXTURE = `
<main>
  <h2>Nehal Singh</h2>
  <h2>Skills (3)</h2>
  <div>
    <div>Natural Language Processing (NLP)</div>
    <div>AI Career Guidance & Resume Analyzer</div>
    <button>Endorse</button>
    <div>React.js</div>
    <div>AI Career Guidance & Resume Analyzer</div>
    <button>Endorse</button>
    <div>Python</div>
    <button>Endorse</button>
  </div>
  <h2>Interests</h2>
</main>`;

test('parseLinkedInProfile excludes project/company associations from skills on the details page', () => {
  const doc = new JSDOM(SKILLS_DETAIL_FIXTURE).window.document;
  const p = parseLinkedInProfile(doc, {});
  assert.deepEqual(p.skills, ['Natural Language Processing (NLP)', 'React.js', 'Python']);
});

const CONTACT_INFO_FIXTURE = `
<main>
  <div>
    <h2>Contact info</h2>
    <div>
      <a href="#">Vanamala's profile</a>
      <div>linkedin.com/in/vanamala-jayasurya-5b1138324</div>
    </div>
    <div>
      <span>Phone</span>
      <span>9948876071 (Home)</span>
    </div>
    <div>
      <span>Email</span>
      <span>vanamalajayasurya210@gmail.com</span>
    </div>
    <div>
      <span>Birthday</span>
      <span>January 21</span>
    </div>
  </div>
</main>`;

test('extractContactInfo reads email and phone from the Contact info overlay', () => {
  const doc = new JSDOM(CONTACT_INFO_FIXTURE).window.document;
  const contact = extractContactInfo(doc);
  assert.equal(contact.email, 'vanamalajayasurya210@gmail.com');
  assert.equal(contact.phone, '9948876071');
});

test('extractContactInfo returns blanks when no Contact info heading is present', () => {
  const doc = new JSDOM('<main></main>').window.document;
  const contact = extractContactInfo(doc);
  assert.equal(contact.email, '');
  assert.equal(contact.phone, '');
});

test('parseLinkedInProfile returns a valid shape even on an empty document', () => {
  const doc = new JSDOM('<main></main>').window.document;
  const p = parseLinkedInProfile(doc, {});
  assert.equal(p.name, '');
  assert.deepEqual(p.experience, []);
  assert.deepEqual(p.skills, []);
  assert.equal(p.source, 'linkedin');
  assert.equal(p.sourceUrl, '');
});
