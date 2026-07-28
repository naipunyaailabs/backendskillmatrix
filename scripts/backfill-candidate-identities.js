// backendskillmatrix/scripts/backfill-candidate-identities.js
require('dotenv').config();
const { Op } = require('sequelize');
const {
  sequelize, User, ScheduledTest, Application, ApiResponse, JobPoster, JobPost,
} = require('../models/sequelize');
const { upsertIdentities } = require('../services/identityService');

// Collect every (email, name) leaf a user can see, from all pipeline sources.
async function leavesForUser(user) {
  const leaves = [];
  const sts = await ScheduledTest.findAll({ where: { userId: user.id } });
  sts.forEach((s) => leaves.push({ email: s.candidateEmail, name: s.candidateName, activity: 2 }));

  const ars = await ApiResponse.findAll({ where: { userId: user.id } });
  ars.forEach((a) => {
    const rd = (Array.isArray(a.matchingResult) ? a.matchingResult[0] : a.matchingResult)?.['Resume Data'] || {};
    if (rd.email) leaves.push({ email: rd.email, name: rd.name, activity: 1 });
  });

  const poster = await JobPoster.findOne({ where: { email: user.email } });
  if (poster) {
    const jobs = await JobPost.findAll({ where: { postedById: poster.id } });
    if (jobs.length) {
      const apps = await Application.findAll({ where: { jobId: { [Op.in]: jobs.map((j) => j.id) } } });
      apps.forEach((ap) => leaves.push({ email: ap.candidateEmail, name: ap.candidateName, activity: 1 }));
    }
  }
  return leaves.filter((l) => l.email && String(l.email).includes('@'));
}

(async () => {
  try {
    await sequelize.authenticate();
    const users = await User.findAll({ attributes: ['id', 'email'] });
    for (const u of users) {
      const leaves = await leavesForUser(u);
      if (!leaves.length) continue;
      await upsertIdentities(u.id, leaves);
      console.log(`user ${u.email}: ${leaves.length} leaves resolved`);
    }
    console.log('backfill complete');
  } catch (e) {
    console.error('backfill failed:', e.message);
    process.exitCode = 1;
  } finally {
    await sequelize.close();
  }
})();
