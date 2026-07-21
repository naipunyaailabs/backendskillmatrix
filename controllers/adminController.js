const { User } = require('../models/sequelize');
const { transporter } = require('../utils/email');
const { toUserView, toUserViews } = require('../utils/userView');

exports.listUsers = async (req, res, next) => {
  try {
    const users = await User.findAll({ attributes: { exclude: ['password'] } });
    res.status(200).json({ users: toUserViews(users) });
  } catch (error) {
    console.error('Admin list users error:', error);
    res.status(500).json({ message: 'Server error.' });
  }
};

exports.dashboard = async (req, res, next) => {
  try {
    const users = await User.findAll({ attributes: { exclude: ['password'] } });
    const pendingUsers = await User.findAll({
      where: {
        isEmailVerified: true,
        isApproved: false,
        isAdmin: false
      },
      attributes: { exclude: ['password'] }
    });

    const stats = {
      totalUsers: users.length,
      pendingApproval: pendingUsers.length,
      activeUsers: users.filter(u => u.isApproved).length,
      adminUsers: users.filter(u => u.isAdmin).length
    };

    res.status(200).json({
      success: true,
      users: toUserViews(users),
      pendingUsers: toUserViews(pendingUsers),
      stats,
    });
  } catch (error) {
    console.error('Admin dashboard error:', error);
    res.status(500).json({ success: false, message: 'Failed to load admin dashboard data' });
  }
};

exports.pendingUsers = async (req, res, next) => {
  try {
    const users = await User.findAll({
      where: {
        isEmailVerified: true,
        isApproved: false,
        isAdmin: false
      },
      attributes: { exclude: ['password'] }
    });
    res.status(200).json(toUserViews(users));
  } catch (error) {
    console.error('Pending users error:', error);
    res.status(500).json({ message: 'Failed to fetch pending users.' });
  }
};

exports.approveUser = async (req, res, next) => {
  try {
    const setFields = {
      isApproved: true,
      subscriptionStartedAt: new Date(),
      subscriptionExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
    };

    await User.update(setFields, { where: { id: req.params.userId } });
    const user = await User.findByPk(req.params.userId, { attributes: { exclude: ['password'] } });

    if (!user) return res.status(404).json({ message: 'User not found.' });

    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: user.email,
      subject: 'Your Account Has Been Approved - SkillMatrix AI',
      html: `
        <p>Dear ${user.fullName},</p>
        <p>Your account has been approved by the admin team. You can now login and start using SkillMatrix AI.</p>
        <p>You have a 1-day trial period. After that, please contact the admin to extend your access.</p>
        <a href="${process.env.FRONTEND_URL}/login">Login Now</a>
        <p>Thank you for choosing SkillMatrix AI!</p>
      `
    });

    res.status(200).json({
      message: 'User approved successfully.',
      user: { id: user.id, email: user.email, fullName: user.fullName }
    });
  } catch (error) {
    console.error('Approval error:', error);
    res.status(500).json({ message: 'Failed to approve user.' });
  }
};

exports.getUserById = async (req, res, next) => {
  try {
    const user = await User.findByPk(req.params.id, { attributes: { exclude: ['password'] } });
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    res.status(200).json({ success: true, user: toUserView(user) });
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({ success: false, message: 'Failed to get user' });
  }
};

exports.updateUser = async (req, res, next) => {
  const { userId } = req.params;
  const { fullName, email, mobileNumber, companyName, designation, trialEnd } = req.body;

  try {
    const user = await User.findByPk(userId);
    if (!user) return res.status(404).json({ message: 'User not found.' });

    if (fullName) user.fullName = fullName;
    if (email) user.email = email;
    if (mobileNumber) user.mobileNumber = mobileNumber;
    if (companyName) user.companyName = companyName;
    if (designation) user.designation = designation;
    // trialEnd had no column in SQL; mapped to subscriptionExpiresAt as the trial expiry.
    // isUnlimited field removed: no corresponding flat column exists in the User model.
    if (trialEnd) user.subscriptionExpiresAt = trialEnd;

    await user.save();
    res.status(200).json({ message: 'User updated successfully.', user: toUserView(user) });
  } catch (error) {
    console.error('Update user error:', error);
    res.status(500).json({ message: 'Server error.' });
  }
};

exports.deleteUser = async (req, res, next) => {
  const { userId } = req.params;

  try {
    const user = await User.findByPk(userId);
    if (!user) return res.status(404).json({ message: 'User not found.' });
    await user.destroy();
    res.status(200).json({ message: 'User deleted successfully.' });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({ message: 'Server error.' });
  }
};

exports.extendTrial = async (req, res, next) => {
  const { userId } = req.params;
  const { days } = req.body;

  try {
    const user = await User.findByPk(userId);
    if (!user) return res.status(404).json({ message: 'User not found.' });

    const newExpiry = new Date(user.subscriptionExpiresAt);
    newExpiry.setDate(newExpiry.getDate() + days);
    user.subscriptionExpiresAt = newExpiry;

    await user.save();
    res.status(200).json({ message: 'Trial extended successfully.', user: toUserView(user) });
  } catch (error) {
    console.error('Extend trial error:', error);
    res.status(500).json({ message: 'Server error.' });
  }
};

exports.updateSubscription = async (req, res, next) => {
  try {
    const { plan, months } = req.body;
    const userId = req.params.userId;
    const now = new Date();

    const updateData = {
      subscriptionPlan: plan,
      subscriptionStartedAt: now,
      subscriptionIsActive: true,
      usageJdUploads: 0,
      usageResumeUploads: 0,
      usageAssessments: 0
    };

    switch (plan) {
      case 'trial':
        updateData.subscriptionExpiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
        updateData.subscriptionLimitsJdUploads = 1;
        updateData.subscriptionLimitsResumeUploads = 5;
        updateData.subscriptionLimitsAssessments = 1;
        break;
      case 'free':
        updateData.subscriptionExpiresAt = null;
        updateData.subscriptionLimitsJdUploads = 10;
        updateData.subscriptionLimitsResumeUploads = 50;
        updateData.subscriptionLimitsAssessments = 5;
        break;
      case 'paid':
        if (!months) return res.status(400).json({ error: 'Months required' });
        updateData.subscriptionExpiresAt = new Date(now.getTime() + months * 30 * 24 * 60 * 60 * 1000);
        // paid plan intentionally leaves subscriptionLimits* unset (null),
        // replicating the original Mongoose $unset of subscription.limits.
        break;
    }

    await User.update(updateData, { where: { id: userId } });
    const user = await User.findByPk(userId, { attributes: { exclude: ['password'] } });

    res.status(200).json({ success: true, user: toUserView(user) });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to update subscription', error: error.message });
  }
};
