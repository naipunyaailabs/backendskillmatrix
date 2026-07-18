const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const Application = sequelize.define(
    'Application',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      jobId: { type: DataTypes.UUID, allowNull: false },
      candidateName: { type: DataTypes.STRING, allowNull: false },
      candidateEmail: { type: DataTypes.STRING, allowNull: false },
      candidatePhone: { type: DataTypes.STRING },
      resumeFile: { type: DataTypes.STRING },
      appliedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
    },
    { tableName: 'Applications', timestamps: true }
  );
  return Application;
};
