const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const Resume = sequelize.define(
    'Resume',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      title: { type: DataTypes.STRING },
      s3Key: { type: DataTypes.STRING, allowNull: false },
      filename: { type: DataTypes.STRING, allowNull: false },
      uploadedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
      userId: { type: DataTypes.UUID, allowNull: false },
      hash: { type: DataTypes.STRING },
    },
    { tableName: 'Resumes', timestamps: true, indexes: [{ unique: true, fields: ['hash'] }] }
  );
  return Resume;
};
