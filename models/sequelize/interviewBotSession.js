const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const InterviewBotSession = sequelize.define(
    'InterviewBotSession',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      interviewId: { type: DataTypes.UUID, allowNull: false },
      status: {
        type: DataTypes.ENUM('pending', 'joining', 'in-progress', 'completed', 'failed', 'cancelled'),
        defaultValue: 'pending',
      },
      // The in-app bot always runs a live, adaptive interview.
      botMode: {
        type: DataTypes.ENUM('live-adaptive', 'post-hoc-recorded'),
        defaultValue: 'live-adaptive',
      },
      joinedAt: { type: DataTypes.DATE },
      endedAt: { type: DataTypes.DATE },
      // In-app session correlation ids (replace the old Graph Calling API ids):
      //   socketSessionId — the socket.io connection driving this interview
      //   sttSessionId    — the Sarvam streaming-STT session, for reconciliation
      socketSessionId: { type: DataTypes.STRING },
      sttSessionId: { type: DataTypes.STRING },
      errorDetail: { type: DataTypes.TEXT },
      // Turn counter, last-question id, etc. Enables resume after an orchestrator
      // crash mid-call. MSSQL/Sequelize does not auto-parse JSON on read, so the
      // getter mirrors the pattern in assessmentSession.js or reads return a raw string.
      sessionState: {
        type: DataTypes.JSON,
        get() {
          const raw = this.getDataValue('sessionState');
          if (raw && typeof raw === 'object') return raw;
          if (typeof raw === 'string') {
            try { return JSON.parse(raw); } catch { return {}; }
          }
          return raw || {};
        },
      },
    },
    { tableName: 'InterviewBotSessions', timestamps: true }
  );
  return InterviewBotSession;
};
