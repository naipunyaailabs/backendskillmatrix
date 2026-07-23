// backendskillmatrix/extension/tests/linkedin.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { parseLinkedInProfile } = require('../src/lib/linkedin.js');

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

test('parseLinkedInProfile returns a valid shape even on an empty document', () => {
  const doc = new JSDOM('<main></main>').window.document;
  const p = parseLinkedInProfile(doc, {});
  assert.equal(p.name, '');
  assert.deepEqual(p.experience, []);
  assert.deepEqual(p.skills, []);
  assert.equal(p.source, 'linkedin');
  assert.equal(p.sourceUrl, '');
});
