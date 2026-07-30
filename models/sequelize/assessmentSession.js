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
      // NOTE: Sequelize's mssql dialect stores DataTypes.JSON as raw NVARCHAR(MAX)
      // and does NOT auto-parse it back into an object/array on read (unlike the
      // postgres/mysql dialects). Without these accessors, a fresh fetch from the
      // DB returns the JSON-encoded string instead of an array, silently breaking
      // any .map/.find/.length call on session.questions.
      questions: {
        type: DataTypes.JSON,
        get() {
          const raw = this.getDataValue('questions');
          if (Array.isArray(raw)) return raw;
          if (typeof raw === 'string') {
            try { const parsed = JSON.parse(raw); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
          }
          return raw || [];
        },
      },
      voiceQuestions: {
        type: DataTypes.JSON,
        get() {
          const raw = this.getDataValue('voiceQuestions');
          if (Array.isArray(raw)) return raw;
          if (typeof raw === 'string') {
            try { const parsed = JSON.parse(raw); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
          }
          return raw || [];
        },
      },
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
      // Candidate identity check (email OTP) before assessment content is
      // released. otpCode is a sha256 hash, never the plain code. Verifying
      // clears otpCode/otpExpiresAt (single-use) and sets otpVerifiedAt,
      // which is what gates access to questions/interviewRoomToken.
      otpCode: { type: DataTypes.STRING },
      otpExpiresAt: { type: DataTypes.DATE },
      otpVerifiedAt: { type: DataTypes.DATE },
    },
    { tableName: 'AssessmentSessions', timestamps: true }
  );
  return AssessmentSession;
};
