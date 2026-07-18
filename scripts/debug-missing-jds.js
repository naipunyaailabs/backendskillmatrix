require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const { sequelize } = require('../config/database');

function toId(val) {
  if (!val) return null;
  const s = typeof val === 'string' ? val : val.toString();
  if (s.length >= 36) return s.substring(0, 36);
  const cleaned = s.replace(/-/g, '');
  const padded = cleaned.padEnd(32, '0');
  return `${padded.slice(0,8)}-${padded.slice(8,12)}-${padded.slice(12,16)}-${padded.slice(16,20)}-${padded.slice(20,32)}`;
}

async function test() {
  await sequelize.authenticate();
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  const mongoDb = mongoose.connection.client.db('test');
  
  const docs = await mongoDb.collection('jobdescriptions').find({}).toArray();
  console.log('Total JDs in MongoDB:', docs.length);

  // Get existing JD IDs in SQL
  const [existingJDs] = await sequelize.query('SELECT id FROM JobDescriptions');
  const existingSet = new Set(existingJDs.map(j => j.id));

  let missing = 0;
  for (const doc of docs) {
    const jdId = toId(doc._id);
    if (!existingSet.has(jdId)) {
      missing++;
      console.log(`\nMissing JD ${jdId}:`);
      console.log('  _id:', doc._id.toString());
      console.log('  title:', doc.title);
      console.log('  s3Key:', doc.s3Key);
      console.log('  filename:', doc.filename);
      console.log('  user:', doc.user ? doc.user.toString() : 'null');
      console.log('  description length:', doc.description ? doc.description.length : 0);
    }
  }
  console.log(`\nTotal missing: ${missing} / ${docs.length}`);

  await mongoose.disconnect();
  await sequelize.close();
}
test().catch(e => { console.error(e.stack); process.exit(1); });
