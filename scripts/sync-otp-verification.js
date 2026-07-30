// Adds the candidate-identity-verification columns to AssessmentSessions.
// The app never calls sequelize.sync(), so run this once after deploying:
//   node scripts/sync-otp-verification.js
//
// Idempotent: safe to re-run. All three columns are nullable with no unique
// constraint, so this is a plain ALTER TABLE ADD — none of the MSSQL
// nullable-unique or ENUM-check problems that other sync scripts work around
// apply here.
require('dotenv').config();
const { sequelize } = require('../models/sequelize');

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

async function main() {
  console.log('Syncing OTP verification columns...');
  await addColumn('AssessmentSessions', 'otpCode', 'NVARCHAR(255) NULL');
  await addColumn('AssessmentSessions', 'otpExpiresAt', 'DATETIME2 NULL');
  await addColumn('AssessmentSessions', 'otpVerifiedAt', 'DATETIME2 NULL');
  console.log('Done.');
  process.exit(0);
}

main().catch((err) => {
  console.error('OTP column sync failed:', err);
  process.exit(1);
});
