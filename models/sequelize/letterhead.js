const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const Letterhead = sequelize.define(
    'Letterhead',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      companyId: { type: DataTypes.UUID, allowNull: false },
      fileName: { type: DataTypes.STRING, allowNull: false },
      originalName: { type: DataTypes.STRING, allowNull: false },
      s3Key: { type: DataTypes.STRING, allowNull: false },
      fileSize: { type: DataTypes.INTEGER, allowNull: false },
      uploadedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
      isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
    },
    { tableName: 'Letterheads', timestamps: true }
  );
  return Letterhead;
};
