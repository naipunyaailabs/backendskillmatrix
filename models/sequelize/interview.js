const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const Interview = sequelize.define(
    'Interview',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      scheduledTestId: { type: DataTypes.UUID, allowNull: false },
      candidateName: { type: DataTypes.STRING, allowNull: false },
      candidateEmail: { type: DataTypes.STRING, allowNull: false },
      jobTitle: { type: DataTypes.STRING, allowNull: false },
      interviewDateTime: { type: DataTypes.DATE, allowNull: false },
      interviewPlatform: {
        type: DataTypes.ENUM('Google Meet', 'Microsoft Teams', 'Zoom', 'Google Calendar'),
        allowNull: false,
      },
      meetingLink: { type: DataTypes.STRING },
      status: {
        type: DataTypes.ENUM('not-scheduled', 'scheduled', 'completed', 'cancelled'),
        defaultValue: 'not-scheduled',
      },
      feedback: { type: DataTypes.TEXT },
      feedbackSummary: { type: DataTypes.TEXT },
      rating: { type: DataTypes.INTEGER },
      scheduledById: { type: DataTypes.UUID, allowNull: false },
    },
    { tableName: 'Interviews', timestamps: true }
  );
  return Interview;
};
