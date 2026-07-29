const { sequelize } = require('../../config/database');

const User = require('./user')(sequelize);
const Resume = require('./resume')(sequelize);
const JobDescription = require('./jobDescription')(sequelize);
const ApiResponse = require('./apiResponse')(sequelize);
const Application = require('./application')(sequelize);
const AssessmentSession = require('./assessmentSession')(sequelize);
const CandidateDecision = require('./candidateDecision')(sequelize);
const DocumentCollection = require('./documentCollection')(sequelize);
const Interview = require('./interview')(sequelize);
const InterviewBotSession = require('./interviewBotSession')(sequelize);
const InterviewTurn = require('./interviewTurn')(sequelize);
const JobPost = require('./jobPost')(sequelize);
const JobPoster = require('./jobPoster')(sequelize);
const JobPosting = require('./jobPosting')(sequelize);
const Letterhead = require('./letterhead')(sequelize);
const MergedDocument = require('./mergedDocument')(sequelize);
const OfferLetter = require('./offerLetter')(sequelize);
const OfferFollowUp = require('./offerFollowUp')(sequelize);
const ManagerReview = require('./managerReview')(sequelize);
const BackgroundCheck = require('./backgroundCheck')(sequelize);
const OfferTemplate = require('./offerTemplate')(sequelize);
const PasswordResetToken = require('./passwordResetToken')(sequelize);
const Recording = require('./recording')(sequelize);
const Report = require('./report')(sequelize);
const ScheduledTest = require('./scheduledTest')(sequelize);
const TestResult = require('./testResult')(sequelize);
const VoiceAnswer = require('./voiceAnswer')(sequelize);
const Candidate = require('./candidate')(sequelize);
const CandidateIdentity = require('./candidateIdentity')(sequelize);

// ---- User (parent of most entities) ----
User.hasMany(Resume, { foreignKey: 'userId' });
User.hasMany(JobDescription, { foreignKey: 'userId' });
User.hasMany(ApiResponse, { foreignKey: 'userId' });
User.hasMany(Report, { foreignKey: 'userId' });
User.hasMany(ScheduledTest, { foreignKey: 'userId' });
User.hasMany(TestResult, { foreignKey: 'userId' });
User.hasMany(AssessmentSession, { foreignKey: 'userId' });
User.hasMany(JobPosting, { foreignKey: 'userId' });
User.hasMany(Letterhead, { foreignKey: 'companyId' });
User.hasMany(OfferLetter, { foreignKey: 'companyId' });
User.hasMany(OfferTemplate, { foreignKey: 'userId' });
User.hasMany(DocumentCollection, { foreignKey: 'requestedById', as: 'requestedDocumentCollections' });
User.hasMany(DocumentCollection, { foreignKey: 'verifiedById', as: 'verifiedDocumentCollections' });
User.hasMany(DocumentCollection, { foreignKey: 'rejectedById', as: 'rejectedDocumentCollections' });
User.hasMany(Interview, { foreignKey: 'scheduledById', as: 'scheduledInterviews' });
User.hasMany(CandidateDecision, { foreignKey: 'decidedById', as: 'decidedCandidateDecisions' });
User.hasMany(Candidate, { foreignKey: 'userId' });
Candidate.belongsTo(User, { foreignKey: 'userId' });

// ---- Resume ----
Resume.belongsTo(User, { foreignKey: 'userId' });
Resume.hasMany(ApiResponse, { foreignKey: 'resumeId' });
Resume.hasMany(ScheduledTest, { foreignKey: 'resumeId' });
Resume.hasMany(AssessmentSession, { foreignKey: 'resumeId' });
Resume.hasMany(MergedDocument, { foreignKey: 'resumeId' });
ApiResponse.belongsTo(Resume, { foreignKey: 'resumeId' });
ScheduledTest.belongsTo(Resume, { foreignKey: 'resumeId' });

// ---- JobDescription ----
JobDescription.belongsTo(User, { foreignKey: 'userId' });
JobDescription.hasMany(ApiResponse, { foreignKey: 'jobDescriptionId' });
JobDescription.hasMany(ScheduledTest, { foreignKey: 'jobDescriptionId' });
JobDescription.hasMany(JobPosting, { foreignKey: 'jobDescriptionId' });
JobDescription.hasMany(AssessmentSession, { foreignKey: 'jobDescriptionId' });
ApiResponse.belongsTo(JobDescription, { foreignKey: 'jobDescriptionId' });
ScheduledTest.belongsTo(JobDescription, { foreignKey: 'jobDescriptionId' });
JobPosting.belongsTo(JobDescription, { foreignKey: 'jobDescriptionId' });

// ---- ApiResponse ----
ApiResponse.belongsTo(User, { foreignKey: 'userId' });

// ---- AssessmentSession ----
AssessmentSession.belongsTo(User, { foreignKey: 'userId' });
AssessmentSession.hasMany(VoiceAnswer, { foreignKey: 'assessmentSessionId', as: 'voiceAnswers' });
AssessmentSession.hasMany(Recording, { foreignKey: 'assessmentSessionId' });
AssessmentSession.hasMany(Report, { foreignKey: 'assessmentSessionId' });
AssessmentSession.hasMany(TestResult, { foreignKey: 'assessmentSessionId' });
AssessmentSession.hasMany(CandidateDecision, { foreignKey: 'assessmentSessionId', as: 'assessmentSessionCandidateDecisions' });
AssessmentSession.hasMany(OfferLetter, { foreignKey: 'assessmentSessionId', as: 'assessmentSessionOfferLetters' });
AssessmentSession.hasMany(DocumentCollection, { foreignKey: 'candidateId', as: 'candidateDocumentCollections' });
AssessmentSession.hasMany(DocumentCollection, { foreignKey: 'assessmentSessionId', as: 'assessmentSessionDocumentCollections' });
AssessmentSession.hasMany(ScheduledTest, { foreignKey: 'assessmentSessionId', as: 'assessmentSessionScheduledTests' });
AssessmentSession.belongsTo(Recording, { foreignKey: 'recordingId', as: 'recording' });
AssessmentSession.belongsTo(TestResult, { foreignKey: 'testResultId', as: 'testResult' });
AssessmentSession.belongsTo(Resume, { foreignKey: 'resumeId' });
AssessmentSession.belongsTo(JobDescription, { foreignKey: 'jobDescriptionId' });
AssessmentSession.hasMany(MergedDocument, { foreignKey: 'assessmentSessionId' });
VoiceAnswer.belongsTo(AssessmentSession, { foreignKey: 'assessmentSessionId' });
Recording.belongsTo(AssessmentSession, { foreignKey: 'assessmentSessionId' });
Report.belongsTo(AssessmentSession, { foreignKey: 'assessmentSessionId' });
TestResult.belongsTo(AssessmentSession, { foreignKey: 'assessmentSessionId' });
CandidateDecision.belongsTo(AssessmentSession, { foreignKey: 'assessmentSessionId', as: 'assessmentSession' });
OfferLetter.belongsTo(AssessmentSession, { foreignKey: 'assessmentSessionId', as: 'assessmentSession' });
DocumentCollection.belongsTo(AssessmentSession, { foreignKey: 'candidateId', as: 'candidate' });
DocumentCollection.belongsTo(AssessmentSession, { foreignKey: 'assessmentSessionId', as: 'assessmentSession' });
ScheduledTest.belongsTo(AssessmentSession, { foreignKey: 'assessmentSessionId', as: 'assessmentSession' });

// ---- ScheduledTest ----
ScheduledTest.belongsTo(User, { foreignKey: 'userId' });
ScheduledTest.hasOne(Interview, { foreignKey: 'scheduledTestId' });
ScheduledTest.hasMany(CandidateDecision, { foreignKey: 'scheduledTestId', as: 'scheduledTestCandidateDecisions' });
Interview.belongsTo(ScheduledTest, { foreignKey: 'scheduledTestId' });
CandidateDecision.belongsTo(ScheduledTest, { foreignKey: 'scheduledTestId', as: 'scheduledTest' });

// ---- Interview ----
Interview.belongsTo(User, { foreignKey: 'scheduledById', as: 'scheduledBy' });
Interview.hasMany(CandidateDecision, { foreignKey: 'interviewId', as: 'interviewCandidateDecisions' });
CandidateDecision.belongsTo(Interview, { foreignKey: 'interviewId', as: 'interview' });

// ---- Interview bot session / turns (in-app AI voice interview) ----
Interview.hasMany(InterviewBotSession, { foreignKey: 'interviewId', as: 'botSessions' });
InterviewBotSession.belongsTo(Interview, { foreignKey: 'interviewId', as: 'interview' });
Interview.belongsTo(InterviewBotSession, { foreignKey: 'botSessionId', as: 'botSession' });
InterviewBotSession.hasMany(InterviewTurn, { foreignKey: 'interviewBotSessionId', as: 'turns' });
InterviewTurn.belongsTo(InterviewBotSession, { foreignKey: 'interviewBotSessionId', as: 'botSession' });

// ---- JobPoster / JobPost / Application ----
JobPoster.hasMany(JobPost, { foreignKey: 'postedById' });
JobPost.belongsTo(JobPoster, { foreignKey: 'postedById' });
JobPost.hasMany(Application, { foreignKey: 'jobId' });
Application.belongsTo(JobPost, { foreignKey: 'jobId' });

// ---- JobPosting ----
JobPosting.belongsTo(User, { foreignKey: 'userId' });
JobPosting.belongsTo(JobPost, { foreignKey: 'jobPostId' });
JobPost.hasMany(JobPosting, { foreignKey: 'jobPostId' });

// ---- Letterhead / OfferLetter ----
Letterhead.belongsTo(User, { foreignKey: 'companyId' });
Letterhead.hasMany(OfferLetter, { foreignKey: 'letterheadId' });
OfferLetter.belongsTo(User, { foreignKey: 'companyId' });
OfferLetter.belongsTo(Letterhead, { foreignKey: 'letterheadId' });

// ---- OfferFollowUp (post-offer email cadence ledger) ----
OfferLetter.hasMany(OfferFollowUp, { foreignKey: 'offerLetterId', as: 'followUps' });
OfferFollowUp.belongsTo(OfferLetter, { foreignKey: 'offerLetterId' });

// ---- ManagerReview (hiring-manager scorecard) ----
User.hasMany(ManagerReview, { foreignKey: 'requestedById', as: 'requestedManagerReviews' });
ManagerReview.belongsTo(User, { foreignKey: 'requestedById', as: 'requestedBy' });
AssessmentSession.hasMany(ManagerReview, { foreignKey: 'assessmentSessionId', as: 'managerReviews' });
ManagerReview.belongsTo(AssessmentSession, { foreignKey: 'assessmentSessionId', as: 'assessmentSession' });
JobDescription.hasMany(ManagerReview, { foreignKey: 'jobDescriptionId' });
ManagerReview.belongsTo(JobDescription, { foreignKey: 'jobDescriptionId' });

// ---- BackgroundCheck (BGV case tracking) ----
User.hasMany(BackgroundCheck, { foreignKey: 'requestedById', as: 'requestedBackgroundChecks' });
BackgroundCheck.belongsTo(User, { foreignKey: 'requestedById', as: 'requestedBy' });
AssessmentSession.hasMany(BackgroundCheck, { foreignKey: 'assessmentSessionId', as: 'backgroundChecks' });
BackgroundCheck.belongsTo(AssessmentSession, { foreignKey: 'assessmentSessionId', as: 'assessmentSession' });
// NO ACTION, not the Sequelize default CASCADE: OfferLetters already cascades
// from both AssessmentSessions and Users, so a cascading FK here gives SQL Server
// multiple cascade paths to the same table and it refuses to create the FK.
OfferLetter.hasMany(BackgroundCheck, { foreignKey: 'offerLetterId', as: 'backgroundChecks', onDelete: 'NO ACTION' });
BackgroundCheck.belongsTo(OfferLetter, { foreignKey: 'offerLetterId', onDelete: 'NO ACTION' });

// ---- OfferTemplate ----
OfferTemplate.belongsTo(User, { foreignKey: 'userId' });

// ---- DocumentCollection (User FKs) ----
DocumentCollection.belongsTo(User, { foreignKey: 'requestedById', as: 'requestedBy' });
DocumentCollection.belongsTo(User, { foreignKey: 'verifiedById', as: 'verifiedBy' });
DocumentCollection.belongsTo(User, { foreignKey: 'rejectedById', as: 'rejectedBy' });

// ---- CandidateDecision (User FK) ----
CandidateDecision.belongsTo(User, { foreignKey: 'decidedById', as: 'decidedBy' });

// ---- MergedDocument ----
MergedDocument.belongsTo(AssessmentSession, { foreignKey: 'assessmentSessionId' });
MergedDocument.belongsTo(Resume, { foreignKey: 'resumeId' });
MergedDocument.belongsTo(Report, { foreignKey: 'reportId' });
MergedDocument.belongsTo(User, { foreignKey: 'userId' });

// ---- Report / TestResult (User FK) ----
Report.belongsTo(User, { foreignKey: 'userId' });
Report.hasMany(MergedDocument, { foreignKey: 'reportId' });
TestResult.belongsTo(User, { foreignKey: 'userId' });

// ---------------------------------------------------------------------------
// MSSQL JSON parse-on-read (global, all models).
// On the tedious/mssql dialect Sequelize's DataTypes.JSON persists a string and
// does NOT parse it back on read, so every JSON column (matchingResult,
// skillsRequired, voiceQuestions, questions, channels, documents, videoAnalysis,
// offerDetails, ...) came back as a raw string — breaking `x[0]`, `.map`,
// `.length`, `.slice().map()` all over the app. Parse them once here so every
// find returns real objects/arrays. Writes are unchanged.
// ---------------------------------------------------------------------------
function parseJsonAttributes(instance) {
  if (!instance || typeof instance !== 'object') return;
  const attrs = instance.constructor && instance.constructor.rawAttributes;
  if (!attrs) return; // raw:true rows / plain objects are skipped
  for (const key of Object.keys(attrs)) {
    const type = attrs[key].type;
    const name = type && (type.key || (type.constructor && type.constructor.key) ||
      (typeof type.toString === 'function' && type.toString()));
    if (typeof name !== 'string' || !name.toUpperCase().includes('JSON')) continue;
    const raw = typeof instance.getDataValue === 'function' ? instance.getDataValue(key) : instance[key];
    if (typeof raw !== 'string') continue;
    try {
      const parsed = JSON.parse(raw);
      if (typeof instance.setDataValue === 'function') instance.setDataValue(key, parsed);
      else instance[key] = parsed;
    } catch (_) { /* not valid JSON — leave as-is */ }
  }
  // Eager-loaded associations (includes) carry their own instances — parse them too.
  const bag = instance.dataValues || instance;
  for (const v of Object.values(bag)) {
    if (Array.isArray(v)) v.forEach(parseJsonAttributes);
    else if (v && typeof v === 'object' && v.constructor && v.constructor.rawAttributes) parseJsonAttributes(v);
  }
}

sequelize.addHook('afterFind', (result) => {
  if (!result) return;
  if (Array.isArray(result)) result.forEach(parseJsonAttributes);
  else parseJsonAttributes(result);
});

// create()/update()/save() return an instance whose JSON columns can still be
// raw strings (afterFind doesn't fire for writes) — e.g. POST /api/job-postings
// returned `channels` as a string, crashing the client with `list.find is not a
// function`. Parse on the write path too so every returned instance is normalized.
const parseOne = (instance) => parseJsonAttributes(instance);
sequelize.addHook('afterCreate', parseOne);
sequelize.addHook('afterUpdate', parseOne);
sequelize.addHook('afterSave', parseOne);
sequelize.addHook('afterUpsert', (result) => {
  if (Array.isArray(result)) result.forEach(parseJsonAttributes);
  else parseJsonAttributes(result);
});

module.exports = {
  sequelize,
  User,
  Resume,
  JobDescription,
  ApiResponse,
  Application,
  AssessmentSession,
  Candidate,
  CandidateIdentity,
  CandidateDecision,
  DocumentCollection,
  Interview,
  InterviewBotSession,
  InterviewTurn,
  JobPost,
  JobPoster,
  JobPosting,
  Letterhead,
  MergedDocument,
  OfferLetter,
  OfferFollowUp,
  OfferTemplate,
  ManagerReview,
  BackgroundCheck,
  PasswordResetToken,
  Recording,
  Report,
  ScheduledTest,
  TestResult,
  VoiceAnswer,
};
