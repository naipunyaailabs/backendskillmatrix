// Creates / updates the post-offer follow-up + manager-review schema.
// The app never calls sequelize.sync(), so run this once after deploying:
//   node scripts/sync-offer-followup-tables.js
//
// Idempotent: safe to re-run, and safe to re-run after a partial failure.
//
// WHY NOT Model.sync({ alter: true }) FOR EXISTING TABLES
// Two Sequelize/MSSQL problems make it unusable here, both hit in practice:
//
//  1. Nullable UNIQUE columns. Sequelize emits `ADD [col] NVARCHAR(255) NULL
//     UNIQUE`. SQL Server treats NULLs as equal for uniqueness, so that fails on
//     any table already holding >1 row (OfferLetters had 4). Fixed with a
//     FILTERED unique index (WHERE col IS NOT NULL), which is the semantics we
//     actually want: unlimited token-less rows, every issued token unique.
//
//  2. ENUM changes. Sequelize emits
//       ALTER TABLE x ALTER COLUMN y VARCHAR(255) CHECK (y IN (...))
//     which is not valid T-SQL at all — `ALTER COLUMN` cannot carry a CHECK.
//     The constraint has to be dropped and recreated as a separate statement.
//
// So: explicit SQL for changes to existing tables, sync() only for brand-new
// tables (where Sequelize emits CREATE TABLE, which is fine).
require('dotenv').config();
const { sequelize, OfferFollowUp, ManagerReview, MergedDocument, BackgroundCheck } = require('../models/sequelize');

async function addColumn(table, column, definition) {
  await sequelize.query(`
    IF NOT EXISTS (
      SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_NAME = '${table}' AND COLUMN_NAME = '${column}'
    )
      ALTER TABLE [${table}] ADD [${column}] ${definition};
  `);
  console.log(`  ✓ ${table}.${column}`);
}

// Drops any existing CHECK on `column` and recreates it with `values`.
async function replaceCheckConstraint(table, column, values) {
  const [existing] = await sequelize.query(`
    SELECT cc.name
    FROM sys.check_constraints cc
    JOIN sys.columns c ON c.object_id = cc.parent_object_id AND c.column_id = cc.parent_column_id
    WHERE cc.parent_object_id = OBJECT_ID('${table}') AND c.name = '${column}'
  `);

  for (const row of existing) {
    await sequelize.query(`ALTER TABLE [${table}] DROP CONSTRAINT [${row.name}]`);
    console.log(`  · dropped old constraint ${row.name}`);
  }

  const list = values.map((v) => `'${v}'`).join(', ');
  const name = `CK_${table}_${column}`;
  await sequelize.query(`ALTER TABLE [${table}] ADD CONSTRAINT ${name} CHECK ([${column}] IN (${list}))`);
  console.log(`  ✓ ${name} (${values.length} values)`);
}

async function ensureFilteredUniqueIndex(table, column) {
  const name = `UX_${table}_${column}`;
  await sequelize.query(`
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = '${name}' AND object_id = OBJECT_ID('${table}'))
      CREATE UNIQUE INDEX ${name} ON [${table}]([${column}]) WHERE [${column}] IS NOT NULL;
  `);
  console.log(`  ✓ ${name} (filtered unique)`);
}

(async () => {
  try {
    await sequelize.authenticate();
    console.log('Connected. Applying offer follow-up + manager review schema...\n');

    console.log('OfferLetters — post-offer cadence clocks + acceptance link:');
    await addColumn('OfferLetters', 'sentAt', 'DATETIMEOFFSET NULL');
    await addColumn('OfferLetters', 'acceptedAt', 'DATETIMEOFFSET NULL');
    await addColumn('OfferLetters', 'acceptanceToken', 'NVARCHAR(255) NULL');
    await addColumn('OfferLetters', 'acceptanceTokenExpiresAt', 'DATETIMEOFFSET NULL');
    await addColumn('OfferLetters', 'declinedAt', 'DATETIMEOFFSET NULL');
    await addColumn('OfferLetters', 'declineReason', 'NVARCHAR(MAX) NULL');
    await replaceCheckConstraint('OfferLetters', 'status', [
      'draft', 'generated', 'sent', 'accepted', 'rejected', 'declined', 'deleted',
    ]);
    await ensureFilteredUniqueIndex('OfferLetters', 'acceptanceToken');

    console.log('\nJobDescriptions — hiring manager routing:');
    await addColumn('JobDescriptions', 'hiringManagerName', 'NVARCHAR(255) NULL');
    await addColumn('JobDescriptions', 'hiringManagerEmail', 'NVARCHAR(255) NULL');
    await addColumn('JobDescriptions', 'managerNotifyThreshold', 'INT NULL');

    console.log('\nJobDescriptions — KPI/KRA + compensation band:');
    await addColumn('JobDescriptions', 'kpiKra', 'NVARCHAR(MAX) NULL');
    await addColumn('JobDescriptions', 'kpiKraGeneratedAt', 'DATETIMEOFFSET NULL');
    await addColumn('JobDescriptions', 'salaryBandMin', 'DECIMAL(14,2) NULL');
    await addColumn('JobDescriptions', 'salaryBandMax', 'DECIMAL(14,2) NULL');

    console.log('\nNew tables:');
    await OfferFollowUp.sync();
    console.log('  ✓ OfferFollowUps');
    await ManagerReview.sync();
    console.log('  ✓ ManagerReviews');
    await ensureFilteredUniqueIndex('ManagerReviews', 'reviewToken');

    // The candidate pack (CV + JD + assessment report) emailed to hiring
    // managers is stored here. The model existed but the table was never
    // created, so generateMergedPDF failed with "Invalid object name".
    await MergedDocument.sync();
    console.log('  ✓ MergedDocuments');

    await BackgroundCheck.sync();
    console.log('  ✓ BackgroundChecks');

    await sequelize.close();
    console.log('\nDone.');
    process.exit(0);
  } catch (err) {
    console.error('\n❌ sync failed:', err.message || '(empty message — typical of tedious/MSSQL)');
    if (err.sql) console.error('   sql:', err.sql);
    if (err.original) console.error('   original:', err.original.message);
    process.exit(1);
  }
})();
