const { DataTypes } = require('sequelize');

// One background-verification case for one candidate (client items 14 and 18).
//
// SkillMatrix does not perform the check — an external vendor or the internal HR
// team does. This tracks the case so that (a) the recruiter can see where it
// stands, and (b) completion can automatically intimate both the candidate and
// the recruiter. State transitions are enforced by utils/bgvRules.js.
module.exports = (sequelize) => {
  const BackgroundCheck = sequelize.define(
    'BackgroundCheck',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },

      assessmentSessionId: { type: DataTypes.UUID },
      offerLetterId: { type: DataTypes.UUID },

      candidateName: { type: DataTypes.STRING },
      candidateEmail: { type: DataTypes.STRING, allowNull: false },
      jobTitle: { type: DataTypes.STRING },

      // Who is running it. vendorName is free text because this differs per
      // client and no integration is assumed.
      vendorName: { type: DataTypes.STRING },
      vendorReference: { type: DataTypes.STRING },
      vendorEmail: { type: DataTypes.STRING },

      status: {
        type: DataTypes.ENUM('pending', 'in-progress', 'completed', 'failed', 'cancelled'),
        allowNull: false,
        defaultValue: 'pending',
      },
      outcome: { type: DataTypes.ENUM('clear', 'discrepancy', 'insufficient-data') },
      notes: { type: DataTypes.TEXT },

      initiatedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },
      startedAt: { type: DataTypes.DATE },
      completedAt: { type: DataTypes.DATE },

      // Set once the completion intimation has gone out, so a status re-post
      // from a vendor can never email the candidate twice.
      intimationSentAt: { type: DataTypes.DATE },

      requestedById: { type: DataTypes.UUID, allowNull: false },
    },
    { tableName: 'BackgroundChecks', timestamps: true }
  );
  return BackgroundCheck;
};
