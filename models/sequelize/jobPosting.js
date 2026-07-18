const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const JobPosting = sequelize.define(
    'JobPosting',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      userId: { type: DataTypes.UUID, allowNull: false },
      jobDescriptionId: { type: DataTypes.UUID },
      title: { type: DataTypes.STRING, allowNull: false },
      companyName: { type: DataTypes.STRING },
      location: { type: DataTypes.STRING },
      experience: { type: DataTypes.STRING },
      jobType: { type: DataTypes.STRING },
      department: { type: DataTypes.STRING },
      skillsRequired: { type: DataTypes.JSON },
      salaryRange: { type: DataTypes.STRING },
      descriptionText: { type: DataTypes.TEXT },
      channels: { type: DataTypes.JSON },
      publicId: { type: DataTypes.STRING },
      jobPostId: { type: DataTypes.UUID },
    },
    { tableName: 'JobPostings', timestamps: true }
  );
  return JobPosting;
};
