const { User: SqlUser } = require('../models/sequelize');

const checkSubscription = async (req, res, next) => {
  try {
    const user = await SqlUser.findByPk(req.user.id);

    if (user.isAdmin) return next();

    if (!user.subscriptionIsActive) {
      return res.status(403).json({
        message: 'Subscription inactive. Please contact admin.'
      });
    }

    if (user.subscriptionExpiresAt && new Date() > user.subscriptionExpiresAt) {
      if (user.subscriptionPlan === 'paid') {
        await downgradeToTrial(user.id);
      }
      return res.status(403).json({
        message: 'Subscription expired. Please renew your plan.'
      });
    }

    next();
  } catch (error) {
    console.error('Subscription check error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

const LIMIT_COLUMN = {
  jdUploads: 'subscriptionLimitsJdUploads',
  resumeUploads: 'subscriptionLimitsResumeUploads',
  assessments: 'subscriptionLimitsAssessments'
};

const USAGE_COLUMN = {
  jdUploads: 'usageJdUploads',
  resumeUploads: 'usageResumeUploads',
  assessments: 'usageAssessments'
};

const checkUsageLimits = (type) => async (req, res, next) => {
  try {
    const user = await SqlUser.findByPk(req.user.id);

    if (user.isAdmin) return next();

    if (!user.subscriptionIsActive) {
      return res.status(403).json({
        message: 'Subscription inactive. Please contact admin.'
      });
    }

    if (user.subscriptionExpiresAt && new Date() > user.subscriptionExpiresAt) {
      return res.status(403).json({
        message: 'Subscription expired. Please renew your plan.'
      });
    }

    const limitCol = LIMIT_COLUMN[type];
    const usageCol = USAGE_COLUMN[type];

    // Paid plans with no explicit limits are treated as unlimited.
    if (user.subscriptionPlan === 'paid' && user[limitCol] == null) {
      return next();
    }

    if (user[limitCol] != null && user[usageCol] >= user[limitCol]) {
      return res.status(403).json({
        message: `You've reached your ${type} limit for your current plan.`
      });
    }

    next();
  } catch (error) {
    console.error('Usage limit check error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};

async function downgradeToTrial(userId) {
  const now = new Date();
  await SqlUser.update(
    {
      subscriptionPlan: 'trial',
      subscriptionStartedAt: now,
      subscriptionExpiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
      subscriptionIsActive: true,
      subscriptionLimitsJdUploads: 1,
      subscriptionLimitsResumeUploads: 5,
      subscriptionLimitsAssessments: 1,
      usageJdUploads: 0,
      usageResumeUploads: 0,
      usageAssessments: 0
    },
    { where: { id: userId } }
  );
}

const getTrialLimit = (type) => {
  const trialLimits = {
    jdUploads: 1,
    resumeUploads: 10,
    assessments: 1
  };
  return trialLimits[type] || 0;
};

module.exports = { checkSubscription, checkUsageLimits, downgradeToTrial, getTrialLimit };
