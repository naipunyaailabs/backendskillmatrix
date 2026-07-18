const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const JobPoster = sequelize.define(
    'JobPoster',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      name: { type: DataTypes.STRING },
      email: { type: DataTypes.STRING, allowNull: false, unique: true },
      password: { type: DataTypes.STRING, allowNull: false },
      isVerified: { type: DataTypes.BOOLEAN, defaultValue: false },
    },
    { tableName: 'JobPosters', timestamps: true }
  );
  return JobPoster;
};
