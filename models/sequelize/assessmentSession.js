const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const AssessmentSession = sequelize.define(
    'AssessmentSession',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      candidateEmail: { type: DataTypes.STRING, allowNull: false },
      jobTitle: { type: DataTypes.STRING, allowNull: false },
      testLink: { type: DataTypes.STRING, allowNull: false },
      recordingId: { type: DataTypes.UUID },
      testResultId: { type: DataTypes.UUID },
      resumeId: { type: DataTypes.UUID },
      jobDescriptionId: { type: DataTypes.UUID },
      questions: { type: DataTypes.JSON },
      voiceQuestions: { type: DataTypes.JSON },
      currentPhase: {
        type: DataTypes.ENUM('mcq', 'voice', 'completed'),
        defaultValue: 'mcq',
      },
      startedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
      completedAt: { type: DataTypes.DATE },
      status: {
        type: DataTypes.ENUM('pending', 'in-progress', 'completed'),
        defaultValue: 'pending',
      },
      userId: { type: DataTypes.UUID, allowNull: false },
      reportStatus: {
        type: DataTypes.ENUM('pending', 'processing', 'completed', 'failed'),
        defaultValue: 'pending',
      },
      reportGeneratedAt: { type: DataTypes.DATE },
    },
    { tableName: 'AssessmentSessions', timestamps: true }
  );
  return AssessmentSession;
};
