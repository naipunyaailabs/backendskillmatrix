const { DataTypes } = require('sequelize');

// A hiring/line manager's review of one candidate for one role.
//
// The manager has no SkillMatrix account: they receive an emailed link carrying
// reviewToken and submit the scorecard from a public page. All authorisation is
// in utils/managerReview.js (unit tested), mirroring the Interview roomToken and
// OfferLetter acceptanceToken patterns already used for candidate-facing pages.
module.exports = (sequelize) => {
  const ManagerReview = sequelize.define(
    'ManagerReview',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },

      // What is being reviewed. assessmentSessionId is the spine the rest of the
      // app hangs candidate data off, so it is the primary link.
      assessmentSessionId: { type: DataTypes.UUID },
      interviewId: { type: DataTypes.UUID },
      jobDescriptionId: { type: DataTypes.UUID },

      candidateName: { type: DataTypes.STRING },
      candidateEmail: { type: DataTypes.STRING },
      jobTitle: { type: DataTypes.STRING },

      // Who was asked. Denormalised so the review survives the JD changing hands.
      managerName: { type: DataTypes.STRING },
      managerEmail: { type: DataTypes.STRING, allowNull: false },

      // Recruiter who requested it, for ownership scoping in the dashboard.
      requestedById: { type: DataTypes.UUID, allowNull: false },
      requestedAt: { type: DataTypes.DATE, defaultValue: DataTypes.NOW },

      // See offerLetter.js: uniqueness comes from a filtered unique index, not a
      // plain UNIQUE constraint, because SQL Server treats NULLs as equal.
      reviewToken: { type: DataTypes.STRING },
      reviewTokenExpiresAt: { type: DataTypes.DATE },

      status: {
        type: DataTypes.ENUM('pending', 'submitted', 'cancelled'),
        defaultValue: 'pending',
      },

      // The scorecard. score is the client's 1-10 scale (1 lowest, 10 highest) —
      // enforced by validateScorecard() in utils/managerReview.js.
      score: { type: DataTypes.INTEGER },
      recommendation: { type: DataTypes.ENUM('proceed', 'hold', 'reject') },
      comments: { type: DataTypes.TEXT },
      submittedAt: { type: DataTypes.DATE },

      // What triggered the request: 'auto' when the AI interview rating cleared
      // the configured threshold, 'manual' when a recruiter sent it.
      trigger: { type: DataTypes.ENUM('auto', 'manual'), defaultValue: 'manual' },
      triggeringScore: { type: DataTypes.INTEGER },
    },
    { tableName: 'ManagerReviews', timestamps: true }
  );
  return ManagerReview;
};
