// backendskillmatrix/extension/tests/naukri.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { parseNaukriProfile } = require('../src/lib/naukri.js');

const FIXTURE = `
<div class="naukri-profile">
  <div class="profile-name">Priya Sharma</div>
  <div class="profile-headline">QA Automation Lead</div>
  <div class="profile-loc">Hyderabad</div>
  <a class="profile-email" href="mailto:priya@x.com">priya@x.com</a>
  <span class="profile-phone">+91 98765 43210</span>
  <div class="key-skills"><span class="chip">Selenium</span><span class="chip">Java</span><span class="chip">TestNG</span></div>
  <div class="experience-block">
    <div class="exp-row"><span class="designation">QA Lead</span><span class="org">Infotech</span><span class="dur">2019 - Present</span></div>
  </div>
</div>`;

test('parseNaukriProfile extracts name, contact, skills, experience', () => {
  const doc = new JSDOM(FIXTURE).window.document;
  const p = parseNaukriProfile(doc, { url: 'https://www.naukri.com/profile/priya' });
  assert.equal(p.source, 'naukri');
  assert.equal(p.name, 'Priya Sharma');
  assert.equal(p.headline, 'QA Automation Lead');
  assert.equal(p.location, 'Hyderabad');
  assert.equal(p.email, 'priya@x.com');
  assert.equal(p.phone, '+91 98765 43210');
  assert.deepEqual(p.skills, ['Selenium', 'Java', 'TestNG']);
  assert.equal(p.experience[0].title, 'QA Lead');
  assert.equal(p.experience[0].company, 'Infotech');
});

test('parseNaukriProfile returns a valid shape on an empty document', () => {
  const doc = new JSDOM('<div></div>').window.document;
  const p = parseNaukriProfile(doc, {});
  assert.equal(p.name, '');
  assert.deepEqual(p.skills, []);
  assert.equal(p.source, 'naukri');
});
