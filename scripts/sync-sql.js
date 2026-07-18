require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { sequelize } = require('../config/database');

(async () => {
  try {
    const sqlPath = path.join(__dirname, 'schema.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    // Split into individual statements (naive split on ';' is fine for this DDL).
    const statements = sql
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    console.log(`Applying schema (${statements.length} statements) to Azure SQL...`);
    for (const stmt of statements) {
      await sequelize.query(stmt);
    }
    console.log('✅ Schema applied');

    const [tables] = await sequelize.query(
      "SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME"
    );
    console.log(`Tables now in DB: ${tables.length}`);
    tables.forEach((t) => console.log('   -', t.TABLE_NAME));

    process.exit(0);
  } catch (err) {
    console.error('❌ Schema apply failed:');
    console.error('   ', err.message);
    if (err.original) console.error('   original:', err.original.message);
    process.exit(1);
  }
})();
