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
      // Match state for a captured profile. Plain STRING, not ENUM: Sequelize
      // emits invalid `ALTER COLUMN ... CHECK(...)` on MSSQL. The allowed set is
      // MATCH_STATUSES in utils/ensureCandidatesTable.js.
      //   skipped — no job attached, nothing to match against
      //   pending — queued, a background match is running
      //   matched — scored; apiResponseId points at the result
      //   failed  — see matchError
      matchStatus: { type: DataTypes.STRING(16), defaultValue: 'skipped' },
      matchError: { type: DataTypes.STRING(1024) },
      // Plain UUID, deliberately not an association: ApiResponses is already
      // reachable from Users and a second cascade path is rejected by SQL Server.
      apiResponseId: { type: DataTypes.UUID, allowNull: true },
      matchedAt: { type: DataTypes.DATE },
    },
    { tableName: 'Candidates', timestamps: true, indexes: [{ unique: true, fields: ['dedupeHash'] }] }
  );
  return Candidate;
};
