require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://docapture:docaptureai@69.62.83.244:27017/';

function toId(val) {
  if (!val) return null;
  const s = typeof val === 'string' ? val : val.toString();
  if (s.length >= 36) return s.substring(0, 36);
  const cleaned = s.replace(/-/g, '');
  const padded = cleaned.padEnd(32, '0');
  return `${padded.slice(0,8)}-${padded.slice(8,12)}-${padded.slice(12,16)}-${padded.slice(16,20)}-${padded.slice(20,32)}`;
}

async function main() {
  await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  const mongoDb = mongoose.connection.client.db('test');
  const collections = await mongoDb.listCollections().toArray();

  // Get ALL JDs
  const jds = await mongoDb.collection('jobdescriptions').find({}).toArray();
  const jdIds = new Set(jds.map(j => j._id.toString()));
  console.log(`JobDescriptions in Mongo: ${jds.length}`);
  for (const j of jds) {
    console.log(`  ${j._id} -> ${toId(j._id)}  user=${j.user} title=${j.title}`);
  }

  // Get ALL assessment sessions
  const sessions = await mongoDb.collection('assessmentsessions').find({}).toArray();
  console.log(`\nAssessmentSessions in Mongo: ${sessions.length}`);
  let jdRefOk = 0;
  let jdRefBad = 0;
  for (const s of sessions) {
    const ref = s.jobDescriptionId ? s.jobDescriptionId.toString() : 'null';
    const exists = jdIds.has(ref);
    console.log(`  ${s._id} jdRef=${ref} (${exists ? 'EXISTS' : 'MISSING'}) user=${s.user} email=${s.candidateEmail || '?'}`);
    if (exists) jdRefOk++;
    else jdRefBad++;
  }
  console.log(`\nJD refs OK: ${jdRefOk}, MISSING: ${jdRefBad}`);

  // Count all collections
  console.log(`\n=== ALL COLLECTION COUNTS ===`);
  for (const c of collections) {
    const count = await mongoDb.collection(c.name).countDocuments();
    console.log(`  ${c.name}: ${count}`);
  }

  await mongoose.disconnect();
}
main().catch(e => { console.error(e); process.exit(1); });
