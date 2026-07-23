const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const ApiResponse = sequelize.define(
    'ApiResponse',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      resumeId: { type: DataTypes.UUID, allowNull: false },
      jobDescriptionId: { type: DataTypes.UUID, allowNull: false },
      userId: { type: DataTypes.UUID, allowNull: false },
      // On MSSQL/tedious, Sequelize's JSON type persists a string and does NOT
      // parse it back on read, so consumers received raw JSON strings (breaking
      // `matchingResult[0]["Resume Data"]` → all-N/A in the results table).
      // Parse-on-read here so every reader gets a real object/array. Writes are
      // unchanged (Sequelize already stringifies valid JSON on the way in).
      matchingResult: {
        type: DataTypes.JSON,
        get() {
          const v = this.getDataValue('matchingResult');
          if (typeof v === 'string') { try { return JSON.parse(v); } catch (_) { return v; } }
          return v;
        },
      },
      candidateConsent: {
        type: DataTypes.JSON,
        get() {
          const v = this.getDataValue('candidateConsent');
          if (typeof v === 'string') { try { return JSON.parse(v); } catch (_) { return v; } }
          return v;
        },
      },
      hash: { type: DataTypes.STRING },
    },
    { tableName: 'ApiResponses', timestamps: true, indexes: [{ unique: true, fields: ['hash'] }] }
  );
  return ApiResponse;
};
