-- ============================================================
-- SkillMatrix schema for Azure SQL (MSSQL)
-- Executed by scripts/sync-sql.js. UUID PKs are CHAR(36) to
-- match Sequelize's UUID type. JSON columns are NVARCHAR(MAX).
-- ============================================================

-- ---------- DROP (children first) ----------
IF OBJECT_ID('[OfferLetters]', 'U') IS NOT NULL DROP TABLE [OfferLetters];
IF OBJECT_ID('[ApiResponses]', 'U') IS NOT NULL DROP TABLE [ApiResponses];
IF OBJECT_ID('[DocumentCollections]', 'U') IS NOT NULL DROP TABLE [DocumentCollections];
IF OBJECT_ID('[MergedDocuments]', 'U') IS NOT NULL DROP TABLE [MergedDocuments];
IF OBJECT_ID('[OfferTemplates]', 'U') IS NOT NULL DROP TABLE [OfferTemplates];
IF OBJECT_ID('[Interviews]', 'U') IS NOT NULL DROP TABLE [Interviews];
IF OBJECT_ID('[CandidateDecisions]', 'U') IS NOT NULL DROP TABLE [CandidateDecisions];
IF OBJECT_ID('[JobPostings]', 'U') IS NOT NULL DROP TABLE [JobPostings];
IF OBJECT_ID('[ScheduledTests]', 'U') IS NOT NULL DROP TABLE [ScheduledTests];
IF OBJECT_ID('[TestResults]', 'U') IS NOT NULL DROP TABLE [TestResults];
IF OBJECT_ID('[Reports]', 'U') IS NOT NULL DROP TABLE [Reports];
IF OBJECT_ID('[VoiceAnswers]', 'U') IS NOT NULL DROP TABLE [VoiceAnswers];
IF OBJECT_ID('[Recordings]', 'U') IS NOT NULL DROP TABLE [Recordings];
IF OBJECT_ID('[AssessmentSessions]', 'U') IS NOT NULL DROP TABLE [AssessmentSessions];
IF OBJECT_ID('[Applications]', 'U') IS NOT NULL DROP TABLE [Applications];
IF OBJECT_ID('[JobPosts]', 'U') IS NOT NULL DROP TABLE [JobPosts];
IF OBJECT_ID('[JobDescriptions]', 'U') IS NOT NULL DROP TABLE [JobDescriptions];
IF OBJECT_ID('[Resumes]', 'U') IS NOT NULL DROP TABLE [Resumes];
IF OBJECT_ID('[Letterheads]', 'U') IS NOT NULL DROP TABLE [Letterheads];
IF OBJECT_ID('[PasswordResetTokens]', 'U') IS NOT NULL DROP TABLE [PasswordResetTokens];
IF OBJECT_ID('[JobPosters]', 'U') IS NOT NULL DROP TABLE [JobPosters];
IF OBJECT_ID('[Users]', 'U') IS NOT NULL DROP TABLE [Users];

-- ---------- CREATE ----------
CREATE TABLE [Users] (
  [id] CHAR(36) NOT NULL,
  [fullName] NVARCHAR(255) NOT NULL,
  [email] NVARCHAR(255) NOT NULL,
  [password] NVARCHAR(255) NOT NULL,
  [mobileNumber] NVARCHAR(255) NOT NULL,
  [companyName] NVARCHAR(255) NOT NULL,
  [designation] NVARCHAR(255) NOT NULL,
  [isEmailVerified] BIT NOT NULL DEFAULT 0,
  [isAdmin] BIT NOT NULL DEFAULT 0,
  [isApproved] BIT NOT NULL DEFAULT 0,
  [subscriptionPlan] VARCHAR(20) NOT NULL DEFAULT 'trial',
  [subscriptionStartedAt] DATETIMEOFFSET,
  [subscriptionExpiresAt] DATETIMEOFFSET,
  [subscriptionIsActive] BIT NOT NULL DEFAULT 1,
  [subscriptionLimitsJdUploads] INTEGER,
  [subscriptionLimitsResumeUploads] INTEGER,
  [subscriptionLimitsAssessments] INTEGER,
  [usageJdUploads] INTEGER NOT NULL DEFAULT 0,
  [usageResumeUploads] INTEGER NOT NULL DEFAULT 0,
  [usageAssessments] INTEGER NOT NULL DEFAULT 0,
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_Users] PRIMARY KEY ([id]),
  CONSTRAINT [UQ_Users_email] UNIQUE ([email]),
  CONSTRAINT [CK_Users_plan] CHECK ([subscriptionPlan] IN ('trial','free','paid','admin'))
);

CREATE TABLE [JobPosters] (
  [id] CHAR(36) NOT NULL,
  [name] NVARCHAR(255),
  [email] NVARCHAR(255) NOT NULL,
  [password] NVARCHAR(255) NOT NULL,
  [isVerified] BIT NOT NULL DEFAULT 0,
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_JobPosters] PRIMARY KEY ([id]),
  CONSTRAINT [UQ_JobPosters_email] UNIQUE ([email])
);

CREATE TABLE [Resumes] (
  [id] CHAR(36) NOT NULL,
  [title] NVARCHAR(255),
  [s3Key] NVARCHAR(255) NOT NULL,
  [filename] NVARCHAR(255) NOT NULL,
  [uploadedAt] DATETIMEOFFSET,
  [userId] CHAR(36) NOT NULL,
  [hash] NVARCHAR(255),
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_Resumes] PRIMARY KEY ([id]),
  CONSTRAINT [UQ_Resumes_hash] UNIQUE ([hash])
);

CREATE TABLE [JobDescriptions] (
  [id] CHAR(36) NOT NULL,
  [title] NVARCHAR(255),
  [s3Key] NVARCHAR(255) NOT NULL,
  [filename] NVARCHAR(255) NOT NULL,
  [uploadedAt] DATETIMEOFFSET,
  [hash] NVARCHAR(255),
  [userId] CHAR(36) NOT NULL,
  [companyName] NVARCHAR(255),
  [location] NVARCHAR(255),
  [experience] NVARCHAR(255),
  [employmentType] NVARCHAR(255),
  [department] NVARCHAR(255),
  [skillsRequired] NVARCHAR(MAX),
  [descriptionText] NVARCHAR(MAX),
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_JobDescriptions] PRIMARY KEY ([id]),
  CONSTRAINT [UQ_JobDescriptions_hash] UNIQUE ([hash])
);

CREATE TABLE [JobPosts] (
  [id] CHAR(36) NOT NULL,
  [title] NVARCHAR(255),
  [companyName] NVARCHAR(255),
  [location] NVARCHAR(255),
  [experience] NVARCHAR(255),
  [jobType] NVARCHAR(255),
  [department] NVARCHAR(255),
  [skillsRequired] NVARCHAR(MAX),
  [salaryRange] NVARCHAR(255),
  [jobDescriptionFile] NVARCHAR(255),
  [descriptionText] NVARCHAR(MAX),
  [publicId] NVARCHAR(255),
  [postedById] CHAR(36),
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_JobPosts] PRIMARY KEY ([id]),
  CONSTRAINT [UQ_JobPosts_publicId] UNIQUE ([publicId])
);

CREATE TABLE [Applications] (
  [id] CHAR(36) NOT NULL,
  [jobId] CHAR(36) NOT NULL,
  [candidateName] NVARCHAR(255) NOT NULL,
  [candidateEmail] NVARCHAR(255) NOT NULL,
  [candidatePhone] NVARCHAR(255),
  [resumeFile] NVARCHAR(255),
  [appliedAt] DATETIMEOFFSET,
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_Applications] PRIMARY KEY ([id])
);

CREATE TABLE [AssessmentSessions] (
  [id] CHAR(36) NOT NULL,
  [candidateEmail] NVARCHAR(255) NOT NULL,
  [jobTitle] NVARCHAR(255) NOT NULL,
  [testLink] NVARCHAR(255) NOT NULL,
  [recordingId] CHAR(36),
  [testResultId] CHAR(36),
  [resumeId] CHAR(36),
  [jobDescriptionId] CHAR(36),
  [questions] NVARCHAR(MAX),
  [voiceQuestions] NVARCHAR(MAX),
  [currentPhase] VARCHAR(20) NOT NULL DEFAULT 'mcq',
  [startedAt] DATETIMEOFFSET,
  [completedAt] DATETIMEOFFSET,
  [status] VARCHAR(20) NOT NULL DEFAULT 'pending',
  [userId] CHAR(36) NOT NULL,
  [reportStatus] VARCHAR(20) NOT NULL DEFAULT 'pending',
  [reportGeneratedAt] DATETIMEOFFSET,
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_AssessmentSessions] PRIMARY KEY ([id]),
  CONSTRAINT [CK_AS_currentPhase] CHECK ([currentPhase] IN ('mcq','voice','completed')),
  CONSTRAINT [CK_AS_status] CHECK ([status] IN ('pending','in-progress','completed')),
  CONSTRAINT [CK_AS_reportStatus] CHECK ([reportStatus] IN ('pending','processing','completed','failed'))
);

CREATE TABLE [VoiceAnswers] (
  [id] CHAR(36) NOT NULL,
  [questionId] NVARCHAR(255) NOT NULL,
  [question] NVARCHAR(255) NOT NULL,
  [audioPath] NVARCHAR(255),
  [durationSec] FLOAT,
  [answered] BIT NOT NULL DEFAULT 0,
  [skipReason] NVARCHAR(255),
  [valid] BIT NOT NULL DEFAULT 0,
  [transcriptionPath] NVARCHAR(255),
  [answer] NVARCHAR(MAX),
  [audioAnalysis] NVARCHAR(MAX),
  [textEvaluation] NVARCHAR(MAX),
  [processingStatus] VARCHAR(20) NOT NULL DEFAULT 'pending',
  [assessmentSessionId] CHAR(36) NOT NULL,
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_VoiceAnswers] PRIMARY KEY ([id]),
  CONSTRAINT [CK_VA_processingStatus] CHECK ([processingStatus] IN ('pending','processing','completed','failed','skipped'))
);

CREATE TABLE [Recordings] (
  [id] CHAR(36) NOT NULL,
  [filename] NVARCHAR(255),
  [videoPath] NVARCHAR(255),
  [screenPath] NVARCHAR(255),
  [assessmentSessionId] CHAR(36) NOT NULL,
  [videoAnalysis] NVARCHAR(MAX),
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_Recordings] PRIMARY KEY ([id])
);

CREATE TABLE [Reports] (
  [id] CHAR(36) NOT NULL,
  [assessmentSessionId] CHAR(36) NOT NULL,
  [s3Key] NVARCHAR(255) NOT NULL,
  [filename] NVARCHAR(255) NOT NULL,
  [generatedAt] DATETIMEOFFSET,
  [userId] CHAR(36) NOT NULL,
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_Reports] PRIMARY KEY ([id])
);

CREATE TABLE [TestResults] (
  [id] CHAR(36) NOT NULL,
  [candidateEmail] NVARCHAR(255) NOT NULL,
  [jobTitle] NVARCHAR(255) NOT NULL,
  [score] FLOAT NOT NULL,
  [audioScore] FLOAT,
  [textScore] FLOAT,
  [videoScore] FLOAT,
  [combinedScore] FLOAT,
  [assessmentSessionId] CHAR(36) NOT NULL,
  [submittedAt] DATETIMEOFFSET,
  [status] VARCHAR(20) NOT NULL DEFAULT 'pending',
  [userId] CHAR(36),
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_TestResults] PRIMARY KEY ([id]),
  CONSTRAINT [CK_TR_status] CHECK ([status] IN ('pending','completed','expired'))
);

CREATE TABLE [ScheduledTests] (
  [id] CHAR(36) NOT NULL,
  [candidateName] NVARCHAR(255) NOT NULL,
  [candidateEmail] NVARCHAR(255) NOT NULL,
  [scheduledDateTime] DATETIMEOFFSET NOT NULL,
  [expiresAt] DATETIMEOFFSET NOT NULL,
  [resumeId] CHAR(36) NOT NULL,
  [jobDescriptionId] CHAR(36) NOT NULL,
  [testLink] NVARCHAR(255) NOT NULL,
  [token] NVARCHAR(255) NOT NULL,
  [status] VARCHAR(20) NOT NULL DEFAULT 'scheduled',
  [userId] CHAR(36) NOT NULL,
  [assessmentSessionId] CHAR(36),
  [questionsGenerated] BIT NOT NULL DEFAULT 0,
  [reminderSent] BIT NOT NULL DEFAULT 0,
  [activatedAt] DATETIMEOFFSET,
  [completedAt] DATETIMEOFFSET,
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_ScheduledTests] PRIMARY KEY ([id]),
  CONSTRAINT [UQ_ScheduledTests_testLink] UNIQUE ([testLink]),
  CONSTRAINT [UQ_ScheduledTests_token] UNIQUE ([token]),
  CONSTRAINT [CK_ST_status] CHECK ([status] IN ('scheduled','active','completed','expired','cancelled'))
);

CREATE TABLE [Interviews] (
  [id] CHAR(36) NOT NULL,
  [scheduledTestId] CHAR(36) NOT NULL,
  [candidateName] NVARCHAR(255) NOT NULL,
  [candidateEmail] NVARCHAR(255) NOT NULL,
  [jobTitle] NVARCHAR(255) NOT NULL,
  [interviewDateTime] DATETIMEOFFSET NOT NULL,
  [interviewPlatform] VARCHAR(40) NOT NULL,
  [meetingLink] NVARCHAR(255),
  [status] VARCHAR(20) NOT NULL DEFAULT 'not-scheduled',
  [feedback] NVARCHAR(MAX),
  [feedbackSummary] NVARCHAR(MAX),
  [rating] INTEGER,
  [scheduledById] CHAR(36) NOT NULL,
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_Interviews] PRIMARY KEY ([id]),
  CONSTRAINT [CK_Int_platform] CHECK ([interviewPlatform] IN ('Google Meet','Microsoft Teams','Zoom','Google Calendar')),
  CONSTRAINT [CK_Int_status] CHECK ([status] IN ('not-scheduled','scheduled','completed','cancelled'))
);

CREATE TABLE [CandidateDecisions] (
  [id] CHAR(36) NOT NULL,
  [candidateId] CHAR(36),
  [assessmentSessionId] CHAR(36),
  [scheduledTestId] CHAR(36),
  [interviewId] CHAR(36),
  [decision] VARCHAR(20) NOT NULL,
  [rejectionReason] VARCHAR(40),
  [customRejectionReason] NVARCHAR(255),
  [rejectionFeedback] NVARCHAR(255),
  [offerDetails] NVARCHAR(MAX),
  [interviewFeedback] NVARCHAR(MAX),
  [offerLetterGenerated] BIT NOT NULL DEFAULT 0,
  [rejectionLetterGenerated] BIT NOT NULL DEFAULT 0,
  [offerLetterUrl] NVARCHAR(255),
  [rejectionLetterUrl] NVARCHAR(255),
  [emailSent] BIT NOT NULL DEFAULT 0,
  [emailSentAt] DATETIMEOFFSET,
  [decidedById] CHAR(36) NOT NULL,
  [decidedAt] DATETIMEOFFSET,
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_CandidateDecisions] PRIMARY KEY ([id]),
  CONSTRAINT [CK_CD_decision] CHECK ([decision] IN ('selected','rejected','pending')),
  CONSTRAINT [CK_CD_rejectionReason] CHECK ([rejectionReason] IN ('requirements-not-matching','location-not-suitable','resume-referred-other-roles','custom'))
);

CREATE TABLE [DocumentCollections] (
  [id] CHAR(36) NOT NULL,
  [candidateId] CHAR(36),
  [assessmentSessionId] CHAR(36),
  [requestedById] CHAR(36) NOT NULL,
  [documentTypes] NVARCHAR(MAX),
  [customMessage] NVARCHAR(MAX),
  [template] VARCHAR(20) NOT NULL DEFAULT 'standard',
  [status] VARCHAR(20) NOT NULL DEFAULT 'requested',
  [documents] NVARCHAR(MAX),
  [requestedAt] DATETIMEOFFSET,
  [uploadedAt] DATETIMEOFFSET,
  [verifiedAt] DATETIMEOFFSET,
  [verifiedById] CHAR(36),
  [verificationNotes] NVARCHAR(MAX),
  [rejectedAt] DATETIMEOFFSET,
  [rejectedById] CHAR(36),
  [rejectionReason] NVARCHAR(MAX),
  [candidateName] NVARCHAR(255),
  [candidateEmail] NVARCHAR(255),
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_DocumentCollections] PRIMARY KEY ([id]),
  CONSTRAINT [CK_DC_template] CHECK ([template] IN ('standard','formal','friendly')),
  CONSTRAINT [CK_DC_status] CHECK ([status] IN ('requested','uploaded','verified','rejected'))
);

CREATE TABLE [JobPostings] (
  [id] CHAR(36) NOT NULL,
  [userId] CHAR(36) NOT NULL,
  [jobDescriptionId] CHAR(36),
  [title] NVARCHAR(255) NOT NULL,
  [companyName] NVARCHAR(255),
  [location] NVARCHAR(255),
  [experience] NVARCHAR(255),
  [jobType] NVARCHAR(255),
  [department] NVARCHAR(255),
  [skillsRequired] NVARCHAR(MAX),
  [salaryRange] NVARCHAR(255),
  [descriptionText] NVARCHAR(MAX),
  [channels] NVARCHAR(MAX),
  [publicId] NVARCHAR(255),
  [jobPostId] CHAR(36),
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_JobPostings] PRIMARY KEY ([id])
);

CREATE TABLE [MergedDocuments] (
  [id] CHAR(36) NOT NULL,
  [assessmentSessionId] CHAR(36) NOT NULL,
  [resumeId] CHAR(36) NOT NULL,
  [reportId] CHAR(36) NOT NULL,
  [s3Key] NVARCHAR(255) NOT NULL,
  [filename] NVARCHAR(255) NOT NULL,
  [fileSize] INTEGER,
  [generatedAt] DATETIMEOFFSET,
  [userId] CHAR(36) NOT NULL,
  [candidateEmail] NVARCHAR(255) NOT NULL,
  [jobTitle] NVARCHAR(255),
  [status] VARCHAR(20) NOT NULL DEFAULT 'generating',
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_MergedDocuments] PRIMARY KEY ([id]),
  CONSTRAINT [CK_MD_status] CHECK ([status] IN ('generating','completed','failed'))
);

CREATE TABLE [OfferTemplates] (
  [id] CHAR(36) NOT NULL,
  [userId] CHAR(36) NOT NULL,
  [name] NVARCHAR(255) NOT NULL,
  [data] NVARCHAR(MAX) DEFAULT '{}',
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_OfferTemplates] PRIMARY KEY ([id])
);

CREATE TABLE [Letterheads] (
  [id] CHAR(36) NOT NULL,
  [companyId] CHAR(36) NOT NULL,
  [fileName] NVARCHAR(255) NOT NULL,
  [originalName] NVARCHAR(255) NOT NULL,
  [s3Key] NVARCHAR(255) NOT NULL,
  [fileSize] INTEGER NOT NULL,
  [uploadedAt] DATETIMEOFFSET,
  [isActive] BIT NOT NULL DEFAULT 1,
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_Letterheads] PRIMARY KEY ([id])
);

CREATE TABLE [OfferLetters] (
  [id] CHAR(36) NOT NULL,
  [candidateId] CHAR(36),
  [assessmentSessionId] CHAR(36),
  [companyId] CHAR(36),
  [letterheadId] CHAR(36),
  [s3Key] NVARCHAR(255) NOT NULL,
  [filename] NVARCHAR(255) NOT NULL,
  [fileSize] INTEGER,
  [candidateName] NVARCHAR(255) NOT NULL,
  [candidateEmail] NVARCHAR(255) NOT NULL,
  [position] NVARCHAR(255) NOT NULL,
  [salary] NVARCHAR(255),
  [startDate] DATETIMEOFFSET,
  [offerDetails] NVARCHAR(MAX),
  [generatedAt] DATETIMEOFFSET,
  [status] VARCHAR(20) NOT NULL DEFAULT 'draft',
  [signed] BIT NOT NULL DEFAULT 0,
  [signedAt] DATETIMEOFFSET,
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_OfferLetters] PRIMARY KEY ([id]),
  CONSTRAINT [CK_OL_status] CHECK ([status] IN ('draft','generated','sent','accepted','rejected'))
);

CREATE TABLE [ApiResponses] (
  [id] CHAR(36) NOT NULL,
  [resumeId] CHAR(36) NOT NULL,
  [jobDescriptionId] CHAR(36) NOT NULL,
  [userId] CHAR(36) NOT NULL,
  [matchingResult] NVARCHAR(MAX),
  [candidateConsent] NVARCHAR(MAX),
  [hash] NVARCHAR(255),
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_ApiResponses] PRIMARY KEY ([id]),
  CONSTRAINT [UQ_ApiResponses_hash] UNIQUE ([hash])
);

CREATE TABLE [PasswordResetTokens] (
  [id] CHAR(36) NOT NULL,
  [email] NVARCHAR(255) NOT NULL,
  [token] NVARCHAR(255) NOT NULL,
  [expiresAt] DATETIMEOFFSET,
  [createdAt] DATETIMEOFFSET NOT NULL,
  [updatedAt] DATETIMEOFFSET NOT NULL,
  CONSTRAINT [PK_PasswordResetTokens] PRIMARY KEY ([id]),
  CONSTRAINT [UQ_PasswordResetTokens_token] UNIQUE ([token])
);

-- ---------- FOREIGN KEYS ----------
ALTER TABLE [Resumes] ADD CONSTRAINT [FK_Resumes_User] FOREIGN KEY ([userId]) REFERENCES [Users]([id]);
ALTER TABLE [JobDescriptions] ADD CONSTRAINT [FK_JobDescriptions_User] FOREIGN KEY ([userId]) REFERENCES [Users]([id]);
ALTER TABLE [JobPosts] ADD CONSTRAINT [FK_JobPosts_JobPoster] FOREIGN KEY ([postedById]) REFERENCES [JobPosters]([id]);
ALTER TABLE [Applications] ADD CONSTRAINT [FK_Applications_JobPost] FOREIGN KEY ([jobId]) REFERENCES [JobPosts]([id]);
ALTER TABLE [AssessmentSessions] ADD CONSTRAINT [FK_AS_User] FOREIGN KEY ([userId]) REFERENCES [Users]([id]);
ALTER TABLE [AssessmentSessions] ADD CONSTRAINT [FK_AS_Resume] FOREIGN KEY ([resumeId]) REFERENCES [Resumes]([id]);
ALTER TABLE [AssessmentSessions] ADD CONSTRAINT [FK_AS_JobDescription] FOREIGN KEY ([jobDescriptionId]) REFERENCES [JobDescriptions]([id]);
ALTER TABLE [AssessmentSessions] ADD CONSTRAINT [FK_AS_Recording] FOREIGN KEY ([recordingId]) REFERENCES [Recordings]([id]);
ALTER TABLE [AssessmentSessions] ADD CONSTRAINT [FK_AS_TestResult] FOREIGN KEY ([testResultId]) REFERENCES [TestResults]([id]);
ALTER TABLE [VoiceAnswers] ADD CONSTRAINT [FK_VA_AssessmentSession] FOREIGN KEY ([assessmentSessionId]) REFERENCES [AssessmentSessions]([id]);
ALTER TABLE [Recordings] ADD CONSTRAINT [FK_Recordings_AssessmentSession] FOREIGN KEY ([assessmentSessionId]) REFERENCES [AssessmentSessions]([id]);
ALTER TABLE [Reports] ADD CONSTRAINT [FK_Reports_AssessmentSession] FOREIGN KEY ([assessmentSessionId]) REFERENCES [AssessmentSessions]([id]);
ALTER TABLE [Reports] ADD CONSTRAINT [FK_Reports_User] FOREIGN KEY ([userId]) REFERENCES [Users]([id]);
ALTER TABLE [TestResults] ADD CONSTRAINT [FK_TR_AssessmentSession] FOREIGN KEY ([assessmentSessionId]) REFERENCES [AssessmentSessions]([id]);
ALTER TABLE [TestResults] ADD CONSTRAINT [FK_TR_User] FOREIGN KEY ([userId]) REFERENCES [Users]([id]);
ALTER TABLE [ScheduledTests] ADD CONSTRAINT [FK_ST_Resume] FOREIGN KEY ([resumeId]) REFERENCES [Resumes]([id]);
ALTER TABLE [ScheduledTests] ADD CONSTRAINT [FK_ST_JobDescription] FOREIGN KEY ([jobDescriptionId]) REFERENCES [JobDescriptions]([id]);
ALTER TABLE [ScheduledTests] ADD CONSTRAINT [FK_ST_User] FOREIGN KEY ([userId]) REFERENCES [Users]([id]);
ALTER TABLE [ScheduledTests] ADD CONSTRAINT [FK_ST_AssessmentSession] FOREIGN KEY ([assessmentSessionId]) REFERENCES [AssessmentSessions]([id]);
ALTER TABLE [Interviews] ADD CONSTRAINT [FK_Interviews_ScheduledTest] FOREIGN KEY ([scheduledTestId]) REFERENCES [ScheduledTests]([id]);
ALTER TABLE [Interviews] ADD CONSTRAINT [FK_Interviews_User] FOREIGN KEY ([scheduledById]) REFERENCES [Users]([id]);
ALTER TABLE [CandidateDecisions] ADD CONSTRAINT [FK_CD_AssessmentSession] FOREIGN KEY ([assessmentSessionId]) REFERENCES [AssessmentSessions]([id]);
ALTER TABLE [CandidateDecisions] ADD CONSTRAINT [FK_CD_ScheduledTest] FOREIGN KEY ([scheduledTestId]) REFERENCES [ScheduledTests]([id]);
ALTER TABLE [CandidateDecisions] ADD CONSTRAINT [FK_CD_Interview] FOREIGN KEY ([interviewId]) REFERENCES [Interviews]([id]);
ALTER TABLE [CandidateDecisions] ADD CONSTRAINT [FK_CD_User] FOREIGN KEY ([decidedById]) REFERENCES [Users]([id]);
-- ALTER TABLE [DocumentCollections] ADD CONSTRAINT [FK_DC_AssessmentSession_candidate] FOREIGN KEY ([candidateId]) REFERENCES [AssessmentSessions]([id]);
ALTER TABLE [DocumentCollections] ADD CONSTRAINT [FK_DC_AssessmentSession] FOREIGN KEY ([assessmentSessionId]) REFERENCES [AssessmentSessions]([id]);
ALTER TABLE [DocumentCollections] ADD CONSTRAINT [FK_DC_User_requested] FOREIGN KEY ([requestedById]) REFERENCES [Users]([id]);
ALTER TABLE [DocumentCollections] ADD CONSTRAINT [FK_DC_User_verified] FOREIGN KEY ([verifiedById]) REFERENCES [Users]([id]);
ALTER TABLE [DocumentCollections] ADD CONSTRAINT [FK_DC_User_rejected] FOREIGN KEY ([rejectedById]) REFERENCES [Users]([id]);
ALTER TABLE [JobPostings] ADD CONSTRAINT [FK_JobPostings_User] FOREIGN KEY ([userId]) REFERENCES [Users]([id]);
ALTER TABLE [JobPostings] ADD CONSTRAINT [FK_JobPostings_JobDescription] FOREIGN KEY ([jobDescriptionId]) REFERENCES [JobDescriptions]([id]);
ALTER TABLE [JobPostings] ADD CONSTRAINT [FK_JobPostings_JobPost] FOREIGN KEY ([jobPostId]) REFERENCES [JobPosts]([id]);
ALTER TABLE [MergedDocuments] ADD CONSTRAINT [FK_MD_AssessmentSession] FOREIGN KEY ([assessmentSessionId]) REFERENCES [AssessmentSessions]([id]);
ALTER TABLE [MergedDocuments] ADD CONSTRAINT [FK_MD_Resume] FOREIGN KEY ([resumeId]) REFERENCES [Resumes]([id]);
ALTER TABLE [MergedDocuments] ADD CONSTRAINT [FK_MD_Report] FOREIGN KEY ([reportId]) REFERENCES [Reports]([id]);
ALTER TABLE [MergedDocuments] ADD CONSTRAINT [FK_MD_User] FOREIGN KEY ([userId]) REFERENCES [Users]([id]);
ALTER TABLE [OfferTemplates] ADD CONSTRAINT [FK_OT_User] FOREIGN KEY ([userId]) REFERENCES [Users]([id]);
ALTER TABLE [Letterheads] ADD CONSTRAINT [FK_Letterheads_User] FOREIGN KEY ([companyId]) REFERENCES [Users]([id]);
ALTER TABLE [OfferLetters] ADD CONSTRAINT [FK_OL_AssessmentSession] FOREIGN KEY ([assessmentSessionId]) REFERENCES [AssessmentSessions]([id]);
ALTER TABLE [OfferLetters] ADD CONSTRAINT [FK_OL_User] FOREIGN KEY ([companyId]) REFERENCES [Users]([id]);
ALTER TABLE [OfferLetters] ADD CONSTRAINT [FK_OL_Letterhead] FOREIGN KEY ([letterheadId]) REFERENCES [Letterheads]([id]);
ALTER TABLE [ApiResponses] ADD CONSTRAINT [FK_ApiResponses_Resume] FOREIGN KEY ([resumeId]) REFERENCES [Resumes]([id]);
ALTER TABLE [ApiResponses] ADD CONSTRAINT [FK_ApiResponses_JobDescription] FOREIGN KEY ([jobDescriptionId]) REFERENCES [JobDescriptions]([id]);
ALTER TABLE [ApiResponses] ADD CONSTRAINT [FK_ApiResponses_User] FOREIGN KEY ([userId]) REFERENCES [Users]([id]);

-- ---------- COMPOSITE INDEXES ----------
CREATE INDEX [IX_ScheduledTests_scheduledDateTime_status] ON [ScheduledTests] ([scheduledDateTime], [status]);
CREATE INDEX [IX_ScheduledTests_expiresAt_status] ON [ScheduledTests] ([expiresAt], [status]);
CREATE INDEX [IX_ScheduledTests_userId_status] ON [ScheduledTests] ([userId], [status]);
