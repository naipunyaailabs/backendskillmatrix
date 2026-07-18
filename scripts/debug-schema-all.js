require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { sequelize } = require('../config/database');

async function test() {
  await sequelize.authenticate();
  const tables = [
    'Users','Resumes','JobDescriptions','AssessmentSessions','VoiceAnswers','Recordings',
    'ApiResponses','TestResults','Reports','ScheduledTests','Interviews','CandidateDecisions',
    'JobPosters','JobPosts','Applications','JobPostings','OfferLetters','Letterheads',
    'MergedDocuments','DocumentCollections','DocumentTemplates','OfferTemplates',
    'PasswordResetTokens'
  ];
  for (const t of tables) {
    const [cols] = await sequelize.query(`
      SELECT COLUMN_NAME, IS_NULLABLE, DATA_TYPE
      FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = '${t}'
      ORDER BY ORDINAL_POSITION
    `);
    if (cols.length > 0) {
      console.log(`\n${t}:`);
      cols.forEach(c => console.log(`  ${c.COLUMN_NAME} (${c.DATA_TYPE}, nullable=${c.IS_NULLABLE})`));
    }
  }
  await sequelize.close();
}
test().catch(e => { console.error(e.stack); process.exit(1); });
