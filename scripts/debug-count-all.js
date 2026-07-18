require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { sequelize } = require('../config/database');

async function test() {
  await sequelize.authenticate();
  const tables = [
    'Users','JobPosters','Resumes','JobDescriptions','JobPosts',
    'AssessmentSessions','Letterheads','Applications',
    'VoiceAnswers','Recordings','ApiResponses','ScheduledTests','TestResults',
    'Interviews','Reports','CandidateDecisions','JobPostings',
    'OfferLetters','DocumentCollections','PasswordResetTokens'
  ];
  for (const t of tables) {
    try {
      const [r] = await sequelize.query(`SELECT COUNT(*) as c FROM "${t}"`);
      console.log(`${t}: ${r[0].c}`);
    } catch(e) {
      console.log(`${t}: ERROR - ${e.message?.substring(0,50)}`);
    }
  }
  await sequelize.close();
}
test().catch(e => console.error(e));
