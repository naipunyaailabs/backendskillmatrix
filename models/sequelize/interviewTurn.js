const { DataTypes } = require('sequelize');

// One question/answer exchange in a bot-run interview. Mirrors voiceAnswer.js
// (question / audio paths / transcript / evaluation / processingStatus) so the
// report layer can render bot turns the same way it renders voice answers.
module.exports = (sequelize) => {
  const InterviewTurn = sequelize.define(
    'InterviewTurn',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      interviewBotSessionId: { type: DataTypes.UUID, allowNull: false },
      turnIndex: { type: DataTypes.INTEGER, allowNull: false },
      question: { type: DataTypes.TEXT, allowNull: false },
      isFollowUp: { type: DataTypes.BOOLEAN, defaultValue: false },
      questionAudioPath: { type: DataTypes.STRING },
      candidateAudioPath: { type: DataTypes.STRING },
      transcript: { type: DataTypes.TEXT },
      // Per-turn rubric scores from skillmatrix-apis /interview/evaluate-turn.
      // JSON getter required for MSSQL (see assessmentSession.js).
      evaluation: {
        type: DataTypes.JSON,
        get() {
          const raw = this.getDataValue('evaluation');
          if (raw && typeof raw === 'object') return raw;
          if (typeof raw === 'string') {
            try { return JSON.parse(raw); } catch { return null; }
          }
          return raw || null;
        },
      },
      processingStatus: {
        type: DataTypes.ENUM('pending', 'processing', 'completed', 'failed', 'skipped'),
        defaultValue: 'pending',
      },
    },
    { tableName: 'InterviewTurns', timestamps: true }
  );
  return InterviewTurn;
};
