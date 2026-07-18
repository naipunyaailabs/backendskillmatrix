const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const OfferTemplate = sequelize.define(
    'OfferTemplate',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      userId: { type: DataTypes.UUID, allowNull: false },
      name: { type: DataTypes.STRING, allowNull: false },
      data: { type: DataTypes.JSON, defaultValue: {} },
    },
    { tableName: 'OfferTemplates', timestamps: true }
  );
  return OfferTemplate;
};
