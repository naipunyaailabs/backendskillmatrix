const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const VoiceAnswer = sequelize.define(
    'VoiceAnswer',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      questionId: { type: DataTypes.STRING, allowNull: false },
      question: { type: DataTypes.STRING, allowNull: false },
      audioPath: { type: DataTypes.STRING },
      durationSec: { type: DataTypes.FLOAT },
      answered: { type: DataTypes.BOOLEAN, defaultValue: false },
      skipReason: { type: DataTypes.STRING },
      valid: { type: DataTypes.BOOLEAN, defaultValue: false },
      transcriptionPath: { type: DataTypes.STRING },
      answer: { type: DataTypes.TEXT },
      audioAnalysis: { type: DataTypes.JSON },
      textEvaluation: { type: DataTypes.JSON },
      processingStatus: {
        type: DataTypes.ENUM('pending', 'processing', 'completed', 'failed', 'skipped'),
        defaultValue: 'pending',
      },
      assessmentSessionId: { type: DataTypes.UUID, allowNull: false },
      createdAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
    },
    { tableName: 'VoiceAnswers', timestamps: true }
  );
  return VoiceAnswer;
};
