const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ensureCandidatesTable } = require('../../utils/ensureCandidatesTable');

const fakeSequelize = () => {
  const calls = [];
  return { calls, query: async (sql) => { calls.push(sql); } };
};

test('the table is created before any column is altered onto it', async () => {
  const db = fakeSequelize();
  await ensureCandidatesTable(db);

  const createAt = db.calls.findIndex((s) => /CREATE TABLE/i.test(s));
  const firstAlterAt = db.calls.findIndex((s) => /ALTER TABLE/i.test(s));

  assert.ok(createAt >= 0, 'CREATE TABLE must be issued');
  assert.ok(firstAlterAt > createAt, 'an ALTER must never race ahead of the CREATE');
});

test('every new column is added and each guards itself', async () => {
  const db = fakeSequelize();
  await ensureCandidatesTable(db);

  for (const col of ['matchStatus', 'matchError', 'apiResponseId', 'matchedAt']) {
    const stmt = db.calls.find((s) => /ALTER TABLE/i.test(s) && s.includes(col));
    assert.ok(stmt, `no ALTER for ${col}`);
    assert.match(stmt, new RegExp(`COL_LENGTH\\('Candidates','${col}'\\) IS NULL`), `${col} is not guarded`);
  }
});

// Sequelize emits invalid `ALTER COLUMN ... CHECK(...)` on MSSQL — already hit
// twice on this project. The allowed set lives in JS instead.
test('no CHECK constraint is ever emitted', async () => {
  const db = fakeSequelize();
  await ensureCandidatesTable(db);
  assert.ok(!db.calls.some((s) => /CHECK\s*\(/i.test(s)), 'CHECK constraints break on this dialect');
});

test('pre-existing rows are backfilled, and only the unset ones', async () => {
  const db = fakeSequelize();
  await ensureCandidatesTable(db);

  const backfill = db.calls.find((s) => /UPDATE Candidates/i.test(s));
  assert.ok(backfill, 'existing captures need a matchStatus');
  assert.match(backfill, /'skipped'/, 'a capture that was never matched is skipped, not pending');
  assert.match(backfill, /WHERE matchStatus IS NULL/i, 'must not overwrite real statuses');
});

test('running it twice issues the identical statements — it is idempotent', async () => {
  const a = fakeSequelize();
  const b = fakeSequelize();
  await ensureCandidatesTable(a);
  await ensureCandidatesTable(b);
  assert.deepEqual(a.calls, b.calls);
});

test('the create statement is itself guarded so an existing table is left alone', async () => {
  const db = fakeSequelize();
  await ensureCandidatesTable(db);
  const create = db.calls.find((s) => /CREATE TABLE/i.test(s));
  assert.match(create, /IF OBJECT_ID\('Candidates', ?'U'\) IS NULL/i);
});

test('a failing statement rejects rather than silently continuing', async () => {
  const db = { query: async () => { throw new Error('permission denied'); } };
  await assert.rejects(() => ensureCandidatesTable(db), /permission denied/);
});
