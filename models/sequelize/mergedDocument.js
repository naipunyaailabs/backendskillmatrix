const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const MergedDocument = sequelize.define(
    'MergedDocument',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      assessmentSessionId: { type: DataTypes.UUID, allowNull: false },
      resumeId: { type: DataTypes.UUID, allowNull: false },
      reportId: { type: DataTypes.UUID, allowNull: false },
      s3Key: { type: DataTypes.STRING, allowNull: false },
      filename: { type: DataTypes.STRING, allowNull: false },
      fileSize: { type: DataTypes.INTEGER },
      generatedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
      userId: { type: DataTypes.UUID, allowNull: false },
      candidateEmail: { type: DataTypes.STRING, allowNull: false },
      jobTitle: { type: DataTypes.STRING },
      status: {
        type: DataTypes.ENUM('generating', 'completed', 'failed'),
        defaultValue: 'generating',
      },
    },
    { tableName: 'MergedDocuments', timestamps: true }
  );
  return MergedDocument;
};
