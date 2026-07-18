require('dotenv').config();
const { sequelize, User } = require('../models/sequelize');

(async () => {
  try {
    await sequelize.authenticate();
    const total = await User.count();
    const admin = await User.findOne({ where: { email: 'admin@skillmatrixai.com' } });
    console.log('Total users:', total);
    console.log('Admin found:', !!admin);
    if (admin) {
      console.log('  isAdmin:', admin.isAdmin, '| plan:', admin.subscriptionPlan, '| emailVerified:', admin.isEmailVerified);
    }
    await sequelize.close();
    process.exit(0);
  } catch (err) {
    console.error('❌ verify failed:', err.message);
    if (err.original) console.error('   original:', err.original.message);
    process.exit(1);
  }
})();
