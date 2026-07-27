const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const ScheduledTest = sequelize.define(
    'ScheduledTest',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      candidateName: { type: DataTypes.STRING, allowNull: false },
      candidateEmail: { type: DataTypes.STRING, allowNull: false },
      scheduledDateTime: { type: DataTypes.DATE, allowNull: false },
      expiresAt: { type: DataTypes.DATE, allowNull: false },
      resumeId: { type: DataTypes.UUID, allowNull: false },
      jobDescriptionId: { type: DataTypes.UUID, allowNull: false },
      testLink: { type: DataTypes.STRING, allowNull: false },
      token: { type: DataTypes.STRING, allowNull: false },
      status: {
        type: DataTypes.ENUM('scheduled', 'active', 'completed', 'expired', 'cancelled'),
        defaultValue: 'scheduled',
      },
      userId: { type: DataTypes.UUID, allowNull: false },
      assessmentSessionId: { type: DataTypes.UUID },
      questionsGenerated: { type: DataTypes.BOOLEAN, defaultValue: false },
      reminderSent: { type: DataTypes.BOOLEAN, defaultValue: false },
      activatedAt: { type: DataTypes.DATE },
      completedAt: { type: DataTypes.DATE },
      // Interview mode flags: { mcq: true, aiBot: false }
      interviewMode: { type: DataTypes.JSON, defaultValue: { mcq: true, aiBot: false } },
      // How long (hours) the link stays valid after scheduledDateTime. Default 48h.
      expiryHours: { type: DataTypes.INTEGER, defaultValue: 48 },
    },
    {
      tableName: 'ScheduledTests',
      timestamps: true,
      indexes: [
        { unique: true, fields: ['testLink'] },
        { unique: true, fields: ['token'] },
        { fields: ['scheduledDateTime', 'status'] },
        { fields: ['expiresAt', 'status'] },
        { fields: ['userId', 'status'] },
      ],
    }
  );
  return ScheduledTest;
};
