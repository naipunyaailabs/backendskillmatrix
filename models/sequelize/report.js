const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const Report = sequelize.define(
    'Report',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      assessmentSessionId: { type: DataTypes.UUID, allowNull: false },
      s3Key: { type: DataTypes.STRING, allowNull: false },
      filename: { type: DataTypes.STRING, allowNull: false },
      generatedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
      userId: { type: DataTypes.UUID, allowNull: false },
    },
    { tableName: 'Reports', timestamps: true }
  );
  return Report;
};
