require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { sequelize } = require('../config/database');
const SqlModels = require('../models/sequelize');

async function test() {
  await sequelize.authenticate();
  
  // Check JD records
  const jds = await SqlModels.JobDescription.findAll({ attributes: ['id', 'title'], limit: 20 });
  console.log('JD count:', jds.length);
  jds.forEach(j => console.log('  ', j.id));

  // Check which JDs failed the toId mapping
  const targetId = '6a3e5523-497f-d766-e527-7cef00000000';
  const found = await SqlModels.JobDescription.findByPk(targetId);
  console.log('\nTarget JD', targetId, 'found:', !!found);
  
  // Check if a similar ID exists
  const [similar] = await sequelize.query("SELECT id FROM JobDescriptions WHERE id LIKE '6a3e5523%'");
  console.log('Similar JDs:', similar.length);
  similar.forEach(s => console.log('  ', s.id));

  await sequelize.close();
}
test().catch(e => { console.error(e.stack); process.exit(1); });
