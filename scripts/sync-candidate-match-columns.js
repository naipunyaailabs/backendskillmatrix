// Adds the match-tracking columns to the Candidates table:
//   node scripts/sync-candidate-match-columns.js
//
// Idempotent — safe to re-run, and safe after a partial failure. Shares its DDL
// with the cold-boot path in routes/extensionRoutes.js, so there is exactly one
// definition of the table shape.
require('dotenv').config();
const { sequelize } = require('../models/sequelize');
const { ensureCandidatesTable } = require('../utils/ensureCandidatesTable');

async function main() {
  await sequelize.authenticate();
  console.log('Connected. Ensuring Candidates table + match columns...');

  await ensureCandidatesTable(sequelize);

  const [cols] = await sequelize.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_NAME = 'Candidates'
       AND COLUMN_NAME IN ('matchStatus','matchError','apiResponseId','matchedAt')`
  );
  console.log(`  ✓ match columns present: ${cols.map((c) => c.COLUMN_NAME).sort().join(', ') || '(none)'}`);

  const [[counts]] = await sequelize.query(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN matchStatus IS NULL THEN 1 ELSE 0 END) AS unset FROM Candidates`
  );
  console.log(`  ✓ candidates: ${counts.total} total, ${counts.unset || 0} without a matchStatus`);

  await sequelize.close();
  console.log('Done.');
}

if (require.main === module) {
  main().catch((err) => {
    console.error('❌ sync failed:', err.message || '(empty message — typical of tedious/MSSQL)');
    if (err.original) console.error('   original:', err.original.message);
    process.exit(1);
  });
}

module.exports = { main };
