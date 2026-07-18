require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const { sequelize } = require('../config/database');
const SqlModels = require('../models/sequelize');

async function test() {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  await sequelize.authenticate();

  const mongoDb = mongoose.connection.client.db('test');

  // Check the FK constraints on AssessmentSessions table
  const [fkRows] = await sequelize.query(`
    SELECT 
      fk.name AS FK_name,
      OBJECT_NAME(fk.parent_object_id) AS table_name,
      COL_NAME(fkc.parent_object_id, fkc.parent_column_id) AS column_name,
      OBJECT_NAME(fk.referenced_object_id) AS referenced_table,
      COL_NAME(fkc.referenced_object_id, fkc.referenced_column_id) AS referenced_column
    FROM sys.foreign_keys fk
    INNER JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
    WHERE OBJECT_NAME(fk.parent_object_id) = 'AssessmentSessions'
    ORDER BY fk.name
  `);
  console.log('FK constraints on AssessmentSessions:');
  fkRows.forEach(r => console.log(`  ${r.FK_name}: ${r.table_name}.${r.column_name} → ${r.referenced_table}.${r.referenced_column}`));

  // Check AssessmentSessions columns
  const [colRows] = await sequelize.query(`
    SELECT COLUMN_NAME, IS_NULLABLE, DATA_TYPE
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_NAME = 'AssessmentSessions'
    ORDER BY ORDINAL_POSITION
  `);
  console.log('\nAssessmentSessions columns:');
  colRows.forEach(r => console.log(`  ${r.COLUMN_NAME} (${r.DATA_TYPE}, nullable=${r.IS_NULLABLE})`));

  // Read 1 doc and try to insert it
  const doc = await mongoDb.collection('assessmentsessions').findOne({});
  console.log('\n--- First doc ---');
  console.log('_id:', doc._id.toString());
  console.log('user:', doc.user ? doc.user.toString() : 'MISSING');
  console.log('resumeId:', doc.resumeId ? doc.resumeId.toString() : 'null');
  console.log('jobDescriptionId:', doc.jobDescriptionId ? doc.jobDescriptionId.toString() : 'null');

  // Check that the referenced user exists
  const userId = doc.user ? doc.user.toString() : null;
  if (userId) {
    const cleaned = userId.replace(/-/g, '');
    const padded = cleaned.padEnd(32, '0');
    const formattedId = `${padded.slice(0,8)}-${padded.slice(8,12)}-${padded.slice(12,16)}-${padded.slice(16,20)}-${padded.slice(20,32)}`;
    console.log('\nFormatted userId:', formattedId);
    const user = await SqlModels.User.findByPk(formattedId);
    console.log('User exists:', !!user);
  }

  // Check a resume reference
  if (doc.resumeId) {
    const cleaned = doc.resumeId.toString().replace(/-/g, '');
    const padded = cleaned.padEnd(32, '0');
    const formattedId = `${padded.slice(0,8)}-${padded.slice(8,12)}-${padded.slice(12,16)}-${padded.slice(16,20)}-${padded.slice(20,32)}`;
    console.log('\nFormatted resumeId:', formattedId);
    const resume = await SqlModels.Resume.findByPk(formattedId);
    console.log('Resume exists:', !!resume);
  }

  // Try inserting just this one doc
  const { toId } = require('./migrate-from-mongo');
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
  console.log('\nTransformed:', JSON.stringify(transformed, null, 2));

  try {
    await SqlModels.AssessmentSession.create(transformed);
    console.log('INSERT succeeded!');
  } catch (err) {
    console.error('INSERT failed:', err.message);
    if (err.parent) console.error('SQL Error:', err.parent.message);
  }

  await mongoose.disconnect();
  await sequelize.close();
}
test().catch(e => { console.error(e); process.exit(1); });
