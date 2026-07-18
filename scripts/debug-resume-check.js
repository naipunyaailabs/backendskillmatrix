require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { sequelize } = require('../config/database');

async function test() {
  await sequelize.authenticate();
  
  // Check FK constraints on Resumes
  const [fkRows] = await sequelize.query(`
    SELECT fk.name AS FK_name, COL_NAME(fkc.parent_object_id, fkc.parent_column_id) AS column_name,
           OBJECT_NAME(fk.referenced_object_id) AS referenced_table
    FROM sys.foreign_keys fk
    INNER JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
    WHERE OBJECT_NAME(fk.parent_object_id) = 'Resumes'
  `);
  console.log('FKs on Resumes:', JSON.stringify(fkRows, null, 2));
  
  // Check if the specific resume ID exists
  const [r] = await sequelize.query("SELECT id FROM Resumes WHERE id = '6a3e5533-497f-d766-e527-7cf800000000'");
  console.log('\nTarget Resume:', r.length > 0 ? 'EXISTS' : 'MISSING');
  
  // List some resume IDs
  const [resumes] = await sequelize.query('SELECT id FROM Resumes');
  console.log('\nTotal Resumes in DB:', resumes.length);
  resumes.slice(0, 10).forEach(r => console.log('  ', r.id));
  
  await sequelize.close();
}
test().catch(e => { console.error(e.stack); process.exit(1); });
