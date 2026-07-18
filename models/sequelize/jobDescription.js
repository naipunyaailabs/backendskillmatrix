const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const JobDescription = sequelize.define(
    'JobDescription',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      title: { type: DataTypes.STRING },
      s3Key: { type: DataTypes.STRING, allowNull: false },
      filename: { type: DataTypes.STRING, allowNull: false },
      uploadedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
      hash: { type: DataTypes.STRING },
      userId: { type: DataTypes.UUID, allowNull: false },
      companyName: { type: DataTypes.STRING },
      location: { type: DataTypes.STRING },
      experience: { type: DataTypes.STRING },
      employmentType: { type: DataTypes.STRING },
      department: { type: DataTypes.STRING },
      skillsRequired: { type: DataTypes.JSON },
      descriptionText: { type: DataTypes.TEXT },
    },
    { tableName: 'JobDescriptions', timestamps: true, indexes: [{ unique: true, fields: ['hash'] }] }
  );
  return JobDescription;
};
