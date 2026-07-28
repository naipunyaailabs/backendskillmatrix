// backendskillmatrix/models/sequelize/candidateIdentity.js
const { DataTypes } = require('sequelize');

module.exports = (sequelize) => sequelize.define('CandidateIdentity', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  userId: { type: DataTypes.UUID, allowNull: false },
  normalizedEmail: { type: DataTypes.STRING, allowNull: false },
  rawEmail: { type: DataTypes.STRING },
  displayName: { type: DataTypes.STRING },
  canonicalId: { type: DataTypes.UUID, allowNull: false },
  mergeType: { type: DataTypes.ENUM('auto', 'manual'), defaultValue: 'auto' },
  confidence: { type: DataTypes.FLOAT, defaultValue: 1 },
  pinned: { type: DataTypes.BOOLEAN, defaultValue: false },
}, {
  tableName: 'CandidateIdentities',
  timestamps: true,
  indexes: [
    { unique: true, fields: ['userId', 'normalizedEmail'] },
    { fields: ['userId', 'canonicalId'] },
  ],
});
