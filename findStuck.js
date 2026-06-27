require('dotenv').config();
const mongoose = require('mongoose');
(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const Sessions = mongoose.connection.collection('assessmentsessions');
  const Results = mongoose.connection.collection('testresults');
  const rows = await Sessions.find({}).sort({ _id: -1 }).limit(6).toArray();
  for (const s of rows) {
    const tr = await Results.findOne({ assessmentSession: s._id });
    console.log({
      sessionId: s._id.toString(),
      user: s.user?.toString(),
      candidate: s.candidateEmail,
      status: s.status,
      reportStatus: s.reportStatus,
      mcq: tr?.score, combined: tr?.combinedScore,
    });
  }
  await mongoose.disconnect();
})().catch(e => { console.error(e.message); process.exit(1); });
