require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { sequelize } = require('../config/database');

async function test() {
  await sequelize.authenticate();

  // Check Resumes columns
  const [colRows] = await sequelize.query(`
    SELECT COLUMN_NAME, IS_NULLABLE, DATA_TYPE, COLUMN_DEFAULT
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_NAME = 'Resumes'
    ORDER BY ORDINAL_POSITION
  `);
  console.log('Resumes columns:');
  colRows.forEach(r => console.log(`  ${r.COLUMN_NAME} (${r.DATA_TYPE}, nullable=${r.IS_NULLABLE}, default=${r.COLUMN_DEFAULT})`));

  // Check Resumes model
  console.log('\n---');
  const SqlModels = require('../models/sequelize');
  console.log('Resume model attributes:');
  const attrs = SqlModels.Resume.rawAttributes;
  Object.keys(attrs).forEach(k => {
    const a = attrs[k];
    console.log(`  ${k}: type=${a.type.key}, allowNull=${a.allowNull}, defaultValue=${a.defaultValue}, field=${a.field}`);
  });

  await sequelize.close();
}
test().catch(e => { console.error(e.stack); process.exit(1); });
