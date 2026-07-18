const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseJdMeta } = require('../../utils/jdMeta');

test('parses key:value header fields', () => {
  const jd = [
    'Job Title: Senior Backend Engineer',
    'Company: Acme Corp',
    'Location: Remote',
    'Employment Type: Full-time',
    'Department: Engineering',
    'Experience Required: 5+ years',
  ].join('\n');
  const meta = parseJdMeta(jd);
  assert.equal(meta.jobTitle, 'Senior Backend Engineer');
  assert.equal(meta.companyName, 'Acme Corp');
  assert.equal(meta.location, 'Remote');
  assert.equal(meta.employmentType, 'Full-time');
  assert.equal(meta.department, 'Engineering');
  assert.equal(meta.experience, '5+ years');
});

test('skills filter (EXACT): keeps len 3-50, rejects pure numbers, requires a letter', () => {
  const jd = [
    'Required Skills:',
    '- Node.js',
    '- 5', // pure number, rejected
    '- 3+', // pure number w/ plus, rejected
    '- Go', // len 2, rejected (< 3)
    '- SQL',
    '- ' + 'x'.repeat(51), // len 51, rejected (> 50)
    '- AWS – cloud infrastructure experience', // trailing description stripped
  ].join('\n');
  const meta = parseJdMeta(jd);
  assert.deepEqual(meta.skillsRequired, ['Node.js', 'SQL', 'AWS']);
});

test('skills list is capped at 12', () => {
  const skillLines = Array.from({ length: 20 }, (_, i) => `- Skill${i}`).join('\n');
  const jd = `Key Skills:\n${skillLines}`;
  const meta = parseJdMeta(jd);
  assert.equal(meta.skillsRequired.length, 12);
});

test('a new capitalized non-sentence heading ends the skills block', () => {
  const jd = [
    'Technical Skills:',
    '- Python',
    '- Django',
    'Benefits',
    '- Health insurance', // should NOT be captured as a skill (block already closed)
  ].join('\n');
  const meta = parseJdMeta(jd);
  assert.deepEqual(meta.skillsRequired, ['Python', 'Django']);
});

test('markdown bold/heading markers are stripped before parsing', () => {
  const jd = '**Job Title:** Staff Engineer\n# Company: Acme';
  const meta = parseJdMeta(jd);
  assert.equal(meta.jobTitle, 'Staff Engineer');
  assert.equal(meta.companyName, 'Acme');
});

test('empty/missing input yields empty metadata, not a throw', () => {
  const meta = parseJdMeta('');
  assert.deepEqual(meta.skillsRequired, []);
  assert.equal(meta.jobTitle, '');
});
