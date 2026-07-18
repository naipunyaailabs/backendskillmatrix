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
      status: {
        type: DataTypes.ENUM('draft', 'generated', 'sent', 'accepted', 'rejected'),
        defaultValue: 'draft',
      },
      signed: { type: DataTypes.BOOLEAN, defaultValue: false },
      signedAt: { type: DataTypes.DATE },
    },
    { tableName: 'OfferLetters', timestamps: true }
  );
  return OfferLetter;
};
