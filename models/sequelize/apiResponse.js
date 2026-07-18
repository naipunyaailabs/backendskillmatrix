const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const ApiResponse = sequelize.define(
    'ApiResponse',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      resumeId: { type: DataTypes.UUID, allowNull: false },
      jobDescriptionId: { type: DataTypes.UUID, allowNull: false },
      userId: { type: DataTypes.UUID, allowNull: false },
      matchingResult: { type: DataTypes.JSON },
      candidateConsent: { type: DataTypes.JSON },
      hash: { type: DataTypes.STRING },
    },
    { tableName: 'ApiResponses', timestamps: true, indexes: [{ unique: true, fields: ['hash'] }] }
  );
  return ApiResponse;
};
