const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const OfferLetter = sequelize.define(
    'OfferLetter',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      // ref 'Candidate' (no Candidate model) -> plain UUID
      candidateId: { type: DataTypes.UUID },
      assessmentSessionId: { type: DataTypes.UUID },
      companyId: { type: DataTypes.UUID },
      letterheadId: { type: DataTypes.UUID },
      s3Key: { type: DataTypes.STRING, allowNull: false },
      filename: { type: DataTypes.STRING, allowNull: false },
      fileSize: { type: DataTypes.INTEGER },
      candidateName: { type: DataTypes.STRING, allowNull: false },
      candidateEmail: { type: DataTypes.STRING, allowNull: false },
      position: { type: DataTypes.STRING, allowNull: false },
      salary: { type: DataTypes.STRING },
      startDate: { type: DataTypes.DATE },
      offerDetails: { type: DataTypes.JSON },
      generatedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
      // sentAt starts the +48h acceptance-chaser clock; acceptedAt starts the
      // +7d / +14d resignation-document clocks. See utils/followUpRules.js.
      sentAt: { type: DataTypes.DATE },
      acceptedAt: { type: DataTypes.DATE },
      // Token-gated, time-bounded acceptance link the candidate opens from the
      // offer email — mirrors the Interview roomToken/roomExpiresAt pattern.
      //
      // NOT `unique: true`: SQL Server treats NULLs as equal for UNIQUE, so a
      // plain unique constraint cannot be added to a table that already has more
      // than one row without a token. Uniqueness is enforced by a FILTERED unique
      // index (WHERE acceptanceToken IS NOT NULL) created in
      // scripts/sync-offer-followup-tables.js.
      acceptanceToken: { type: DataTypes.STRING },
      acceptanceTokenExpiresAt: { type: DataTypes.DATE },
      declinedAt: { type: DataTypes.DATE },
      declineReason: { type: DataTypes.TEXT },
      status: {
        // 'deleted' backs the soft-delete in industrialOfferLetterService; it was
        // being written without being a permitted value.
        type: DataTypes.ENUM('draft', 'generated', 'sent', 'accepted', 'rejected', 'declined', 'deleted'),
        defaultValue: 'draft',
      },
      signed: { type: DataTypes.BOOLEAN, defaultValue: false },
      signedAt: { type: DataTypes.DATE },
    },
    { tableName: 'OfferLetters', timestamps: true }
  );
  return OfferLetter;
};
