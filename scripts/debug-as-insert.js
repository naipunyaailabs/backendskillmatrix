require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const { sequelize } = require('../config/database');
const SqlModels = require('../models/sequelize');

async function test() {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  await sequelize.authenticate();
  const mongoDb = mongoose.connection.client.db('test');

  function toId(val) {
  if (!val) return null;
  const s = typeof val === 'string' ? val : val.toString();
  if (s.length >= 36) return s.substring(0, 36);
  const cleaned = s.replace(/-/g, '');
  const padded = cleaned.padEnd(32, '0');
  return `${padded.slice(0,8)}-${padded.slice(8,12)}-${padded.slice(12,16)}-${padded.slice(16,20)}-${padded.slice(20,32)}`;
}

  // Get one assessment session and try to insert it
  const doc = await mongoDb.collection('assessmentsessions').findOne({});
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

  console.log('Transformed id:', transformed.id);
  console.log('userId:', transformed.userId);
  console.log('resumeId:', transformed.resumeId);
  console.log('jobDescriptionId:', transformed.jobDescriptionId);

  // Verify references exist
  const user = await SqlModels.User.findByPk(transformed.userId);
  console.log('User exists:', !!user);

  const resume = transformed.resumeId ? await SqlModels.Resume.findByPk(transformed.resumeId) : null;
  console.log('Resume exists:', !!resume);

  const jd = transformed.jobDescriptionId ? await SqlModels.JobDescription.findByPk(transformed.jobDescriptionId) : null;
  console.log('JD exists:', !!jd);

  if (!resume || !jd || !user) {
    console.error('Missing parent reference, cannot insert');
    await mongoose.disconnect();
    await sequelize.close();
    return;
  }

  try {
    await SqlModels.AssessmentSession.create(transformed);
    console.log('SUCCESS');
  } catch (err) {
    console.error('FAILED:', err.message);
    if (err.parent) console.error('SQL Error:', err.parent.message);
    if (err.errors) err.errors.forEach(e => console.error('  Validation:', e.message, 'at', e.path));
  }

  await mongoose.disconnect();
  await sequelize.close();
}
test().catch(e => { console.error(e.stack); process.exit(1); });
