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
const JobPost = require('./jobPost')(sequelize);
const JobPoster = require('./jobPoster')(sequelize);
const JobPosting = require('./jobPosting')(sequelize);
const Letterhead = require('./letterhead')(sequelize);
const MergedDocument = require('./mergedDocument')(sequelize);
const OfferLetter = require('./offerLetter')(sequelize);
const OfferTemplate = require('./offerTemplate')(sequelize);
const PasswordResetToken = require('./passwordResetToken')(sequelize);
const Recording = require('./recording')(sequelize);
const Report = require('./report')(sequelize);
const ScheduledTest = require('./scheduledTest')(sequelize);
const TestResult = require('./testResult')(sequelize);
const VoiceAnswer = require('./voiceAnswer')(sequelize);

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

module.exports = {
  sequelize,
  User,
  Resume,
  JobDescription,
  ApiResponse,
  Application,
  AssessmentSession,
  CandidateDecision,
  DocumentCollection,
  Interview,
  JobPost,
  JobPoster,
  JobPosting,
  Letterhead,
  MergedDocument,
  OfferLetter,
  OfferTemplate,
  PasswordResetToken,
  Recording,
  Report,
  ScheduledTest,
  TestResult,
  VoiceAnswer,
};
