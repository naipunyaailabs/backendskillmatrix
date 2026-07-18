require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const { sequelize } = require('../config/database');
const SqlModels = require('../models/sequelize');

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

  // Check what rows exist
  const [u] = await sequelize.query('SELECT COUNT(*) as c FROM Users');
  console.log('Users:', u[0].c);
  const [r] = await sequelize.query('SELECT COUNT(*) as c FROM Resumes');
  console.log('Resumes:', r[0].c);
  const [j] = await sequelize.query('SELECT COUNT(*) as c FROM JobDescriptions');
  console.log('JobDescriptions:', j[0].c);

  // Check a specific resume from assessment session
  const resumeId = toId('6a3e5533497fd766e5277cf8');
  const jdId = toId('6a3e5523497fd766e5277cef');
  const userId = toId('6a3e228e5c9fcbf32009d252');

  console.log('\nresumeId:', resumeId);
  const rFound = await SqlModels.Resume.findByPk(resumeId);
  console.log('Resume found:', !!rFound);

  console.log('jdId:', jdId);
  const jdFound = await SqlModels.JobDescription.findByPk(jdId);
  console.log('JD found:', !!jdFound);

  console.log('userId:', userId);
  const uFound = await SqlModels.User.findByPk(userId);
  console.log('User found:', !!uFound);

  // Try to insert
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  const mongoDb = mongoose.connection.client.db('test');
  const doc = await mongoDb.collection('assessmentsessions').findOne({ _id: require('mongodb').ObjectId.createFromHexString('6a3e5665497fd766e5277d22') });

  console.log('\nTest doc:');
  console.log('  userId:', doc.user ? doc.user.toString() : null);
  console.log('  resumeId:', doc.resumeId ? doc.resumeId.toString() : null);
  console.log('  jobDescriptionId:', doc.jobDescriptionId ? doc.jobDescriptionId.toString() : null);
  console.log('  recording:', doc.recording ? doc.recording.toString() : null);
  console.log('  testResult:', doc.testResult ? doc.testResult.toString() : null);

  const transformed = {
    id: toId(doc._id),
    candidateEmail: doc.candidateEmail || '',
    jobTitle: doc.jobTitle || '',
    testLink: doc.testLink || '',
    recordingId: doc.recording ? toId(doc.recording) : null,
    testResultId: doc.testResult ? toId(doc.testResult) : null,
    resumeId: doc.resumeId ? toId(doc.resumeId) : null,
    jobDescriptionId: doc.jobDescriptionId ? toId(doc.jobDescriptionId) : null,
    questions: doc.questions ? JSON.stringify(doc.questions) : null,
    voiceQuestions: doc.voiceQuestions ? JSON.stringify(doc.voiceQuestions) : null,
    currentPhase: doc.currentPhase || 'mcq',
    startedAt: doc.startedAt || doc.createdAt || new Date(),
    completedAt: doc.completedAt || null,
    status: doc.status || 'pending',
    userId: doc.user ? toId(doc.user) : null,
    reportStatus: doc.reportStatus || 'pending',
    reportGeneratedAt: doc.reportGeneratedAt || null,
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };

  try {
    await SqlModels.AssessmentSession.create(transformed);
    console.log('SUCCESS - AssessmentSession inserted!');
  } catch (err) {
    console.error('FAILED:', err.message);
    if (err.parent) console.error('SQL Error:', err.parent.message);
    if (err.errors) err.errors.forEach(e => console.error('  Validation:', e.message, 'at', e.path));
  }

  await mongoose.disconnect();
  await sequelize.close();
}
test().catch(e => { console.error(e.stack); process.exit(1); });
