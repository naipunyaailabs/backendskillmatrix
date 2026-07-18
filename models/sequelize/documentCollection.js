const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const DocumentCollection = sequelize.define(
    'DocumentCollection',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      // schema declares candidateId ref 'AssessmentSession'
      candidateId: { type: DataTypes.UUID },
      assessmentSessionId: { type: DataTypes.UUID },
      requestedById: { type: DataTypes.UUID, allowNull: false },
      documentTypes: { type: DataTypes.JSON },
      customMessage: { type: DataTypes.TEXT },
      template: {
        type: DataTypes.ENUM('standard', 'formal', 'friendly'),
        defaultValue: 'standard',
      },
      status: {
        type: DataTypes.ENUM('requested', 'uploaded', 'verified', 'rejected'),
        defaultValue: 'requested',
      },
      documents: { type: DataTypes.JSON },
      requestedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
      uploadedAt: { type: DataTypes.DATE },
      verifiedAt: { type: DataTypes.DATE },
      verifiedById: { type: DataTypes.UUID },
      verificationNotes: { type: DataTypes.TEXT },
      rejectedAt: { type: DataTypes.DATE },
      rejectedById: { type: DataTypes.UUID },
      rejectionReason: { type: DataTypes.TEXT },
      candidateName: { type: DataTypes.STRING },
      candidateEmail: { type: DataTypes.STRING },
    },
    { tableName: 'DocumentCollections', timestamps: true }
  );
  return DocumentCollection;
};
