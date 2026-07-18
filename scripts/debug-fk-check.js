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

  // Get a sample assessment session and check all FK references
  const doc = await mongoDb.collection('assessmentsessions').findOne({});
  console.log('AssessmentSession _id:', doc._id.toString());
  console.log('  user:', doc.user ? doc.user.toString() : 'null');
  console.log('  resumeId:', doc.resumeId ? doc.resumeId.toString() : 'null');
  console.log('  jobDescriptionId:', doc.jobDescriptionId ? doc.jobDescriptionId.toString() : 'null');

  const userId = toId(doc.user);
  const resumeId = doc.resumeId ? toId(doc.resumeId) : 'null';
  const jdId = doc.jobDescriptionId ? toId(doc.jobDescriptionId) : 'null';
  
  console.log('\nComputed IDs:');
  console.log('  userId:', userId);
  console.log('  resumeId:', resumeId);
  console.log('  jdId:', jdId);

  // Check if they exist
  const [u] = await sequelize.query(`SELECT COUNT(*) as c FROM Users WHERE id='${userId}'`);
  console.log('  User exists:', u[0].c > 0);
  const [r] = await sequelize.query(`SELECT COUNT(*) as c FROM Resumes WHERE id='${resumeId}'`);
  console.log('  Resume exists:', r[0].c > 0);
  const [j] = await sequelize.query(`SELECT COUNT(*) as c FROM JobDescriptions WHERE id='${jdId}'`);
  console.log('  JD exists:', j[0].c > 0);

  // List all JDs in DB
  const [jds] = await sequelize.query('SELECT id FROM JobDescriptions');
  console.log('\nAll JDs in DB:', jds.length);
  const jdSet = new Set(jds.map(x => x.id));

  // Check ALL assessment sessions for missing references
  const allDocs = await mongoDb.collection('assessmentsessions').find({}).toArray();
  console.log('\nTotal assessment sessions:', allDocs.length);
  let missingResume = 0, missingJD = 0, missingUser = 0;
  for (const a of allDocs) {
    if (a.resumeId) {
      const rid = toId(a.resumeId);
      if (!jdSet.has(rid) && !a.resumeId.equals) {}
      // Check correctly
      const [rr] = await sequelize.query(`SELECT COUNT(*) as c FROM Resumes WHERE id='${rid}'`); 
      if (rr[0].c === 0) missingResume++;
    }
    if (a.jobDescriptionId) {
      const jid = toId(a.jobDescriptionId);
      const [jj] = await sequelize.query(`SELECT COUNT(*) as c FROM JobDescriptions WHERE id='${jid}'`);
      if (jj[0].c === 0) missingJD++;
    }
    if (a.user) {
      const uid = toId(a.user);
      const [uu] = await sequelize.query(`SELECT COUNT(*) as c FROM Users WHERE id='${uid}'`);
      if (uu[0].c === 0) missingUser++;
    }
  }
  console.log('Missing resume refs:', missingResume);
  console.log('Missing JD refs:', missingJD);
  console.log('Missing user refs:', missingUser);

  await mongoose.disconnect();
  await sequelize.close();
}
test().catch(e => { console.error(e.stack); process.exit(1); });
