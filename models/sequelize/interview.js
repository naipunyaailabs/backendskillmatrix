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
        // In-app AI interview ('SkillMatrix AI') is the only mode written now.
        // Legacy external-meeting values are kept in the ENUM so historical rows
        // still read back, but scheduling never writes them again.
        type: DataTypes.ENUM('SkillMatrix AI', 'Google Meet', 'Microsoft Teams', 'Zoom', 'Google Calendar'),
        allowNull: false,
        defaultValue: 'SkillMatrix AI',
      },
      // Full in-app interview room URL the candidate opens (replaces the old
      // external meeting link).
      meetingLink: { type: DataTypes.STRING },
      // Token-gated, time-bounded access to the in-app room — mirrors the
      // ScheduledTest token/link + validation pattern.
      roomToken: { type: DataTypes.STRING, unique: true },
      roomExpiresAt: { type: DataTypes.DATE },
      activatedAt: { type: DataTypes.DATE },
      status: {
        type: DataTypes.ENUM('not-scheduled', 'scheduled', 'active', 'completed', 'expired', 'cancelled'),
        defaultValue: 'not-scheduled',
      },
      feedback: { type: DataTypes.TEXT },
      feedbackSummary: { type: DataTypes.TEXT },
      rating: { type: DataTypes.INTEGER },
      scheduledById: { type: DataTypes.UUID, allowNull: false },
      // AI interview bot linkage. botSessionId points at the active/last
      // InterviewBotSession; recordingId reuses the existing Recording store
      // rather than duplicating audio/video storage.
      botSessionId: { type: DataTypes.UUID },
      recordingId: { type: DataTypes.UUID },
      fullTranscript: { type: DataTypes.TEXT },
    },
    { tableName: 'Interviews', timestamps: true }
  );
  return Interview;
};
