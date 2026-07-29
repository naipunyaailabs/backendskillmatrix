const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mergeCaptureCandidates } = require('../../utils/mergeCaptureCandidates');

const capture = (over = {}) => ({
  id: 'c1',
  name: 'Asha Menon',
  email: null,
  phone: null,
  source: 'linkedin',
  sourceUrl: 'https://linkedin.com/in/asha',
  jobDescriptionId: 'jd-1',
  resumeId: null,
  matchStatus: 'skipped',
  matchError: null,
  parsedData: { skills: ['Python', 'Airflow'] },
  createdAt: new Date('2026-07-01'),
  ...over,
});

// The whole point of this feature: LinkedIn scrapes usually have no email, and
// the other three sources drop emailless rows outright. That guard would make
// captures invisible — the exact bug this closes.
test('a capture with no email is still included', () => {
  const rows = mergeCaptureCandidates([capture()], new Set(), new Map());
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, 'extension');
});

test('two different emailless captures produce two rows, not one collapsed row', () => {
  const rows = mergeCaptureCandidates(
    [capture({ id: 'c1', name: 'Asha' }), capture({ id: 'c2', name: 'Ravi' })],
    new Set(),
    new Map()
  );

  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].id, rows[1].id);
});

// A matched capture already reaches the UI through the ApiResponse source.
// Excluded explicitly rather than relying on the email dedupe, because a
// synthesized-resume match frequently extracts no email to dedupe on.
test('an already-matched capture is excluded to avoid a duplicate row', () => {
  const rows = mergeCaptureCandidates([capture({ matchStatus: 'matched' })], new Set(), new Map());
  assert.deepEqual(rows, []);
});

test('pending, failed and skipped captures are all shown', () => {
  const rows = mergeCaptureCandidates(
    [capture({ id: 'a', matchStatus: 'pending' }), capture({ id: 'b', matchStatus: 'failed' }), capture({ id: 'c', matchStatus: 'skipped' })],
    new Set(),
    new Map()
  );
  assert.deepEqual(rows.map((r) => r.matchStatus).sort(), ['failed', 'pending', 'skipped']);
});

test('a capture whose email already appeared in another source is skipped', () => {
  const seen = new Set(['asha@example.com']);
  const rows = mergeCaptureCandidates([capture({ email: 'Asha@Example.com' })], seen, new Map());
  assert.deepEqual(rows, [], 'email comparison must be case-insensitive');
});

test('two captures sharing an email yield one row', () => {
  const rows = mergeCaptureCandidates(
    [capture({ id: 'a', email: 'x@y.com' }), capture({ id: 'b', email: 'x@y.com' })],
    new Set(),
    new Map()
  );
  assert.equal(rows.length, 1);
});

test('skills are carried through so the existing skills filter works on captures', () => {
  const [row] = mergeCaptureCandidates([capture()], new Set(), new Map());
  assert.deepEqual(row.matchingResult[0]['Resume Data'].skills, ['Python', 'Airflow']);
});

test('skills given as a comma string are normalised to an array', () => {
  const [row] = mergeCaptureCandidates([capture({ parsedData: { skills: 'Go, Rust' } })], new Set(), new Map());
  assert.deepEqual(row.matchingResult[0]['Resume Data'].skills, ['Go', 'Rust']);
});

test('match state and capture provenance are exposed to the UI', () => {
  const [row] = mergeCaptureCandidates([capture({ matchStatus: 'failed', matchError: 'boom' })], new Set(), new Map());

  assert.equal(row.matchStatus, 'failed');
  assert.equal(row.matchError, 'boom');
  assert.equal(row.captureSource, 'linkedin');
  assert.equal(row.sourceUrl, 'https://linkedin.com/in/asha');
  assert.equal(row.candidateId, 'c1');
});

test('the job description is resolved to its metadata when known', () => {
  const jdMap = new Map([['jd-1', { id: 'jd-1', title: 'Data Engineer', filename: 'de.pdf' }]]);
  const [row] = mergeCaptureCandidates([capture()], new Set(), jdMap);
  assert.equal(row.jobDescriptionId.title, 'Data Engineer');
});

test('an unknown job description does not break the row', () => {
  const [row] = mergeCaptureCandidates([capture({ jobDescriptionId: 'missing' })], new Set(), new Map());
  assert.ok(row, 'row still produced');
});

test('a capture with no job attached still renders', () => {
  const [row] = mergeCaptureCandidates([capture({ jobDescriptionId: null })], new Set(), new Map());
  assert.equal(row.jobDescriptionId, null);
});

test('an unmatched capture reports no score rather than a misleading zero', () => {
  const [row] = mergeCaptureCandidates([capture()], new Set(), new Map());
  assert.equal(row.matchingResult[0]['Resume Data']['Matching Percentage'], null);
});

test('the seen-set is updated so later sources do not re-add the same person', () => {
  const seen = new Set();
  mergeCaptureCandidates([capture({ email: 'new@x.com' })], seen, new Map());
  assert.ok(seen.has('new@x.com'));
});

test('an empty input yields an empty list', () => {
  assert.deepEqual(mergeCaptureCandidates([], new Set(), new Map()), []);
  assert.deepEqual(mergeCaptureCandidates(null, new Set(), new Map()), []);
});
