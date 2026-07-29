const { DataTypes } = require('sequelize');

// Ledger of post-offer follow-up emails that have actually been dispatched.
//
// Deliberately NOT a queue of future work: utils/followUpRules.js computes what
// is due from the offer's own timestamps, and this table records what has
// already gone out so the sweeper does not repeat itself. Consequences:
//   - changing the cadence takes effect immediately, with no backfill
//   - a sweeper outage self-heals (overdue items simply come back due)
//   - rows with status 'failed' are NOT counted as completed, so they retry
module.exports = (sequelize) => {
  const OfferFollowUp = sequelize.define(
    'OfferFollowUp',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      offerLetterId: { type: DataTypes.UUID, allowNull: false },
      // Matches the constants exported by utils/followUpRules.js.
      type: {
        type: DataTypes.ENUM(
          'offer-acceptance-reminder',
          'resignation-proof-request',
          'resignation-acceptance-request'
        ),
        allowNull: false,
      },
      // When the rule said this was due, kept for audit — may be well before
      // sentAt if the sweeper was catching up.
      dueAt: { type: DataTypes.DATE, allowNull: false },
      sentAt: { type: DataTypes.DATE },
      status: {
        type: DataTypes.ENUM('sent', 'failed'),
        allowNull: false,
        defaultValue: 'sent',
      },
      attempts: { type: DataTypes.INTEGER, defaultValue: 1 },
      lastError: { type: DataTypes.TEXT },
      recipientEmail: { type: DataTypes.STRING },
    },
    { tableName: 'OfferFollowUps', timestamps: true }
  );
  return OfferFollowUp;
};
