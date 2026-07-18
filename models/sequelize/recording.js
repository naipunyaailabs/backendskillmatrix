const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const Recording = sequelize.define(
    'Recording',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      filename: { type: DataTypes.STRING },
      videoPath: { type: DataTypes.STRING },
      screenPath: { type: DataTypes.STRING },
      assessmentSessionId: { type: DataTypes.UUID, allowNull: false },
      videoAnalysis: { type: DataTypes.JSON },
    },
    { tableName: 'Recordings', timestamps: true }
  );
  return Recording;
};
