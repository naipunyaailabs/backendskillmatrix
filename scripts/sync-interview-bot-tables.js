// Creates / updates the in-app AI interview tables. The app never calls
// sequelize.sync(), so run this once after deploying the interview models:
//   node scripts/sync-interview-bot-tables.js
//
// Uses { alter: true } so re-running also adds new columns without dropping data:
//   Interview           → roomToken, roomExpiresAt, activatedAt, 'SkillMatrix AI'
//                         platform value, 'active'/'expired' status values
//   InterviewBotSession  → socketSessionId, sttSessionId (replaced Graph callId/
//                         meetingSessionId), botMode default 'live-adaptive'
//
// NOTE (MSSQL): Sequelize implements ENUM as a CHECK constraint on the tedious
// dialect. `alter: true` does not always rewrite an existing CHECK constraint, so
// after running this verify that Interviews.interviewPlatform accepts
// 'SkillMatrix AI' and Interviews.status accepts 'active'/'expired' — if not,
// drop/recreate the CHECK constraint manually.
require('dotenv').config();
const {
  sequelize,
  Interview,
  InterviewBotSession,
  InterviewTurn,
} = require('../models/sequelize');

(async () => {
  try {
    await sequelize.authenticate();
    console.log('Connected. Syncing interview tables...');

    await InterviewBotSession.sync({ alter: true });
    console.log('  ✓ InterviewBotSessions');

    await InterviewTurn.sync({ alter: true });
    console.log('  ✓ InterviewTurns');

    // Adds the room-link + status columns to the existing Interviews table.
    await Interview.sync({ alter: true });
    console.log('  ✓ Interviews (room-link + status columns)');

    await sequelize.close();
    console.log('Done.');
    process.exit(0);
  } catch (err) {
    console.error('❌ sync failed:', err.message);
    if (err.original) console.error('   original:', err.original.message);
    process.exit(1);
  }
})();
