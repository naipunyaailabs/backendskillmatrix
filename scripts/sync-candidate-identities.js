// backendskillmatrix/scripts/sync-candidate-identities.js
require('dotenv').config();
const { sequelize, CandidateIdentity } = require('../models/sequelize');

(async () => {
  try {
    await sequelize.authenticate();
    await CandidateIdentity.sync(); // CREATE TABLE IF NOT EXISTS for this model only
    console.log('CandidateIdentities table ready');
  } catch (e) {
    console.error('sync failed:', e.message);
    process.exitCode = 1;
  } finally {
    await sequelize.close();
  }
})();
