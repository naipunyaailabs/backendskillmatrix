const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const JobPost = sequelize.define(
    'JobPost',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      title: { type: DataTypes.STRING },
      companyName: { type: DataTypes.STRING },
      location: { type: DataTypes.STRING },
      experience: { type: DataTypes.STRING },
      jobType: { type: DataTypes.STRING },
      department: { type: DataTypes.STRING },
      skillsRequired: { type: DataTypes.JSON },
      salaryRange: { type: DataTypes.STRING },
      jobDescriptionFile: { type: DataTypes.STRING },
      descriptionText: { type: DataTypes.TEXT },
      publicId: { type: DataTypes.STRING },
      postedById: { type: DataTypes.UUID },
      createdAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
    },
    { tableName: 'JobPosts', timestamps: true, indexes: [{ unique: true, fields: ['publicId'] }] }
  );
  return JobPost;
};
