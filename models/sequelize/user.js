const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const User = sequelize.define(
    'User',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      fullName: { type: DataTypes.STRING, allowNull: false },
      email: { type: DataTypes.STRING, allowNull: false },
      password: { type: DataTypes.STRING, allowNull: false },
      mobileNumber: { type: DataTypes.STRING, allowNull: false },
      companyName: { type: DataTypes.STRING, allowNull: false },
      designation: { type: DataTypes.STRING, allowNull: false },
      isEmailVerified: { type: DataTypes.BOOLEAN, defaultValue: false },
      isAdmin: { type: DataTypes.BOOLEAN, defaultValue: false },
      isApproved: { type: DataTypes.BOOLEAN, defaultValue: false },
      // subscription (flattened from nested Mongoose subdoc)
      subscriptionPlan: {
        type: DataTypes.ENUM('trial', 'free', 'paid', 'admin'),
        defaultValue: 'trial',
        allowNull: false,
      },
      subscriptionStartedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
      subscriptionExpiresAt: { type: DataTypes.DATE },
      subscriptionIsActive: { type: DataTypes.BOOLEAN, defaultValue: true },
      subscriptionLimitsJdUploads: { type: DataTypes.INTEGER },
      subscriptionLimitsResumeUploads: { type: DataTypes.INTEGER },
      subscriptionLimitsAssessments: { type: DataTypes.INTEGER },
      // usage (flattened from nested Mongoose subdoc)
      usageJdUploads: { type: DataTypes.INTEGER, defaultValue: 0 },
      usageResumeUploads: { type: DataTypes.INTEGER, defaultValue: 0 },
      usageAssessments: { type: DataTypes.INTEGER, defaultValue: 0 },
    },
    { tableName: 'Users', timestamps: true, indexes: [{ unique: true, fields: ['email'] }] }
  );
  return User;
};
