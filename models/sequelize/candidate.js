const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const Candidate = sequelize.define(
    'Candidate',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      userId: { type: DataTypes.UUID, allowNull: false },
      name: { type: DataTypes.STRING },
      email: { type: DataTypes.STRING },
      phone: { type: DataTypes.STRING },
      source: { type: DataTypes.STRING },        // linkedin | naukri | pdf | docx
      sourceUrl: { type: DataTypes.STRING(1024) },
      jobDescriptionId: { type: DataTypes.UUID, allowNull: true },
      resumeId: { type: DataTypes.UUID, allowNull: true },
      parsedData: {
        type: DataTypes.JSON,
        get() {
          const v = this.getDataValue('parsedData');
          if (typeof v === 'string') { try { return JSON.parse(v); } catch (_) { return v; } }
          return v;
        },
      },
      dedupeHash: { type: DataTypes.STRING },
    },
    { tableName: 'Candidates', timestamps: true, indexes: [{ unique: true, fields: ['dedupeHash'] }] }
  );
  return Candidate;
};
