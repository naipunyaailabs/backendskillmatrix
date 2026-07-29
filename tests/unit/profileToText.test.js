const { test } = require('node:test');
const assert = require('node:assert/strict');
const { profileToText, MAX_CHARS } = require('../../utils/profileToText');

const full = {
  name: 'Asha Menon',
  email: 'asha@example.com',
  phone: '+91 98765 43210',
  location: 'Bengaluru',
  headline: 'Senior Data Engineer',
  totalExperienceYears: 7,
  skills: ['Python', 'Airflow', 'Snowflake'],
  experience: [
    { title: 'Senior Data Engineer', company: 'Acme Corp', duration: '2021 - Present', description: 'Built the ingestion platform.' },
    { title: 'Data Engineer', company: 'Globex', duration: '2018 - 2021', description: 'ETL pipelines.' },
  ],
  education: ['B.Tech, NIT Trichy'],
  source: 'linkedin',
};

test('a full profile carries every field a matcher needs', () => {
  const text = profileToText(full);

  for (const needle of ['Asha Menon', 'asha@example.com', 'Senior Data Engineer', 'Python', 'Airflow', 'Snowflake', 'Acme Corp', 'Globex', 'NIT Trichy']) {
    assert.ok(text.includes(needle), `missing "${needle}"`);
  }
});

test('sections appear in a stable order', () => {
  const text = profileToText(full);
  const at = (s) => text.indexOf(s);

  assert.ok(at('Asha Menon') < at('Python'), 'name precedes skills');
  assert.ok(at('Python') < at('Acme Corp'), 'skills precede experience');
  assert.ok(at('Acme Corp') < at('NIT Trichy'), 'experience precedes education');
});

test('skills given as a comma string produce the same output as an array', () => {
  const asArray = profileToText({ ...full, skills: ['Python', 'Airflow', 'Snowflake'] });
  const asString = profileToText({ ...full, skills: 'Python, Airflow, Snowflake' });
  assert.equal(asString, asArray);
});

test('a sparse profile never emits undefined, null or [object Object]', () => {
  const text = profileToText({ name: 'Solo' });

  assert.ok(text.includes('Solo'));
  for (const junk of ['undefined', 'null', '[object Object]']) {
    assert.ok(!text.includes(junk), `leaked "${junk}"`);
  }
});

test('empty sections leave no dangling heading', () => {
  const text = profileToText({ name: 'Solo', skills: [], experience: [], education: [] });
  assert.ok(!/SKILLS\s*$/im.test(text), 'empty SKILLS heading emitted');
  assert.ok(!/EXPERIENCE\s*$/im.test(text), 'empty EXPERIENCE heading emitted');
});

test('missing or non-object input yields an empty string, so the caller can mark it failed', () => {
  assert.equal(profileToText(null), '');
  assert.equal(profileToText(undefined), '');
  assert.equal(profileToText('a string'), '');
  assert.equal(profileToText({}), '');
});

test('experience entries that are bare strings still render', () => {
  const text = profileToText({ name: 'A', experience: ['Engineer at Acme, 2 years'] });
  assert.ok(text.includes('Engineer at Acme'));
});

test('an experience entry missing a description still shows title, company and duration', () => {
  const text = profileToText({ name: 'A', experience: [{ title: 'Dev', company: 'Acme', duration: '2 yrs' }] });
  assert.ok(text.includes('Dev'));
  assert.ok(text.includes('Acme'));
  assert.ok(text.includes('2 yrs'));
});

// Naukri's scraper sets rawText to the ENTIRE page body. Dumped verbatim it
// swamps the actual profile signal and tanks the match score.
test('naukri rawText is excluded — it is the whole page, not the profile', () => {
  const noise = 'NAUKRI_CHROME_NAV_JUNK '.repeat(200);
  const text = profileToText({ ...full, source: 'naukri', rawText: noise });

  assert.ok(!text.includes('NAUKRI_CHROME_NAV_JUNK'), 'page chrome must not reach the matcher');
  assert.ok(text.includes('Asha Menon'), 'the real profile survives');
});

test('rawText from other sources is kept but bounded', () => {
  const text = profileToText({ ...full, source: 'linkedin', rawText: 'GENUINE_SUMMARY_TEXT' });
  assert.ok(text.includes('GENUINE_SUMMARY_TEXT'));
});

test('output is capped so one giant profile cannot blow up the request', () => {
  const text = profileToText({ ...full, source: 'linkedin', rawText: 'x'.repeat(MAX_CHARS * 3) });
  assert.ok(text.length <= MAX_CHARS, `expected <= ${MAX_CHARS}, got ${text.length}`);
});

// Load-bearing: runCandidateMatch hashes this output for dedupe. Any instability
// (a timestamp, a Set iteration order) creates a new Resume row on every retry.
test('output is deterministic — same input, byte-identical result', () => {
  assert.equal(profileToText(full), profileToText(full));
  assert.equal(profileToText({ ...full }), profileToText({ ...full }));
});
