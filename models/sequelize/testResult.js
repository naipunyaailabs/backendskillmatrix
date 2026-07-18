const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const TestResult = sequelize.define(
    'TestResult',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      candidateEmail: { type: DataTypes.STRING, allowNull: false },
      jobTitle: { type: DataTypes.STRING, allowNull: false },
      score: { type: DataTypes.FLOAT, allowNull: false },
      audioScore: { type: DataTypes.FLOAT },
      textScore: { type: DataTypes.FLOAT },
      videoScore: { type: DataTypes.FLOAT },
      combinedScore: { type: DataTypes.FLOAT },
      assessmentSessionId: { type: DataTypes.UUID, allowNull: false },
      submittedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
      status: {
        type: DataTypes.ENUM('pending', 'completed', 'expired'),
        defaultValue: 'pending',
      },
      userId: { type: DataTypes.UUID },
    },
    { tableName: 'TestResults', timestamps: true }
  );
  return TestResult;
};
