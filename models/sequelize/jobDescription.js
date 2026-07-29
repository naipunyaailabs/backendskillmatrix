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
      // Hiring/line manager for this role. They are not SkillMatrix users — the
      // candidate assessment pack is emailed to them and they score it from a
      // token-gated page (see models/sequelize/managerReview.js).
      hiringManagerName: { type: DataTypes.STRING },
      hiringManagerEmail: { type: DataTypes.STRING },
      // Minimum AI interview rating (1-10) that auto-notifies the manager.
      // Null means "never auto-notify for this role".
      managerNotifyThreshold: { type: DataTypes.INTEGER },
      // KPI/KRA derived from this JD, needed at the offer-approval stage
      // (client item 3). Stored as [{ kra, kpis: [] }] — see utils/kpiParser.js.
      // MSSQL/Sequelize does not auto-parse JSON on read, hence the getter.
      kpiKra: {
        type: DataTypes.JSON,
        get() {
          const raw = this.getDataValue('kpiKra');
          if (raw && typeof raw === 'object') return raw;
          if (typeof raw === 'string') {
            try { return JSON.parse(raw); } catch { return []; }
          }
          return raw || [];
        },
      },
      kpiKraGeneratedAt: { type: DataTypes.DATE },
      // Compensation band for the role (client item 13). Advisory: an offer
      // outside it is flagged for approval, not blocked. See utils/compBand.js.
      salaryBandMin: { type: DataTypes.DECIMAL(14, 2) },
      salaryBandMax: { type: DataTypes.DECIMAL(14, 2) },
    },
    { tableName: 'JobDescriptions', timestamps: true, indexes: [{ unique: true, fields: ['hash'] }] }
  );
  return JobDescription;
};
