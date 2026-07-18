require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { sequelize } = require('../config/database');

async function test() {
  await sequelize.authenticate();
  
  // Check MergedDocuments table
  const [tables] = await sequelize.query(`
    SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'MergedDocuments'
  `);
  console.log('MergedDocuments table exists:', tables.length > 0);
  
  if (tables.length > 0) {
    const [cols] = await sequelize.query(`
      SELECT COLUMN_NAME, IS_NULLABLE, DATA_TYPE
      FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = 'MergedDocuments'
      ORDER BY ORDINAL_POSITION
    `);
    console.log('MergedDocuments columns:');
    cols.forEach(c => console.log(`  ${c.COLUMN_NAME} (${c.DATA_TYPE}, nullable=${c.IS_NULLABLE})`));
  }
  
  // Also check the OfferTemplates table (DCL/DDL may have it)
  const [ot] = await sequelize.query(`
    SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME = 'DocumentTemplates'
  `);
  console.log('\nDocumentTemplates table exists:', ot.length > 0);
  
  await sequelize.close();
}
test().catch(e => { console.error(e.stack); process.exit(1); });
