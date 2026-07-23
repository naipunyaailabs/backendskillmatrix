const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resumeDataToParsedData } = require('../src/lib/normalize.js');

test('maps resumeExtractor output to the parsedData shape', () => {
  const resumeData = {
    name: 'Asha Rao', email: 'asha@x.com', phone: '9876543210',
    skills: ['Python', 'SQL'],
    experience: [{ role: 'Data Analyst', company: 'Acme', duration: '2020 - 2023', responsibilities: ['Built dashboards'] }],
    education: ['B.Tech, CSE, 2019'],
    totalIndustrialExperienceYears: 3,
  };
  const p = resumeDataToParsedData(resumeData, { source: 'pdf' });
  assert.equal(p.name, 'Asha Rao');
  assert.equal(p.source, 'pdf');
  assert.equal(p.totalExperienceYears, 3);
  assert.deepEqual(p.skills, ['Python', 'SQL']);
  assert.equal(p.experience[0].company, 'Acme');
  assert.equal(p.experience[0].title, 'Data Analyst');
  assert.equal(p.experience[0].description, 'Built dashboards');
  assert.equal(p.education[0].institution, 'B.Tech, CSE, 2019');
  assert.equal(p.headline, 'Data Analyst'); // first experience title
});

test('tolerates missing/partial fields without throwing', () => {
  const p = resumeDataToParsedData({}, {});
  assert.equal(p.name, '');
  assert.deepEqual(p.skills, []);
  assert.deepEqual(p.experience, []);
  assert.equal(p.source, 'pdf');
});
