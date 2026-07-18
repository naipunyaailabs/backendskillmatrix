const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const CandidateDecision = sequelize.define(
    'CandidateDecision',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      // ref 'Candidate' (no Candidate model exists) -> plain UUID
      candidateId: { type: DataTypes.UUID },
      assessmentSessionId: { type: DataTypes.UUID },
      scheduledTestId: { type: DataTypes.UUID },
      interviewId: { type: DataTypes.UUID },
      decision: {
        type: DataTypes.ENUM('selected', 'rejected', 'pending'),
        allowNull: false,
      },
      rejectionReason: {
        type: DataTypes.ENUM(
          'requirements-not-matching',
          'location-not-suitable',
          'resume-referred-other-roles',
          'custom'
        ),
      },
      customRejectionReason: { type: DataTypes.STRING },
      rejectionFeedback: { type: DataTypes.STRING },
      offerDetails: { type: DataTypes.JSON },
      interviewFeedback: { type: DataTypes.JSON },
      offerLetterGenerated: { type: DataTypes.BOOLEAN, defaultValue: false },
      rejectionLetterGenerated: { type: DataTypes.BOOLEAN, defaultValue: false },
      offerLetterUrl: { type: DataTypes.STRING },
      rejectionLetterUrl: { type: DataTypes.STRING },
      emailSent: { type: DataTypes.BOOLEAN, defaultValue: false },
      emailSentAt: { type: DataTypes.DATE },
      decidedById: { type: DataTypes.UUID, allowNull: false },
      decidedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
    },
    { tableName: 'CandidateDecisions', timestamps: true }
  );
  return CandidateDecision;
};
