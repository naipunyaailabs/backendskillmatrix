/**
 * Migrate data from MongoDB to Azure SQL (Sequelize).
 *
 * Run: node scripts/migrate-from-mongo.js
 *
 * Reads MONGO_URI from .env. Connects to MongoDB, reads all collections
 * from the `test` database, transforms documents, and bulk-inserts into
 * Azure SQL via Sequelize models.
 *
 * Mapping rules:
 *   - _id (ObjectId) -> id (CHAR(36))  padded to 36 chars as
 *     xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx + '00000000'
 *   - Nested subdocs flattened:  user.subscription.plan -> subscriptionPlan
 *   - ObjectId refs -> string
 *   - Arrays of primitives / sub-objects -> JSON.stringify
 *   - __v, deletedAt (soft-delete timestamp) dropped
 */

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const { sequelize } = require('../config/database');
const SqlModels = require('../models/sequelize');
const { Op } = require('sequelize');

// ---- helpers ----
const MONGO_URI = process.env.MONGO_URI || 'mongodb://docapture:docaptureai@69.62.83.244:27017/';
const MONGO_DB = 'test';

/** Convert a MongoDB ObjectId / string to a 36-char UUID-like string */
function toId(val) {
  if (!val) return null;
  const s = typeof val === 'string' ? val : val.toString();
  if (s.length >= 36) return s.substring(0, 36);
  const cleaned = s.replace(/-/g, '');
  // format as xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
  const padded = cleaned.padEnd(32, '0');
  return `${padded.slice(0,8)}-${padded.slice(8,12)}-${padded.slice(12,16)}-${padded.slice(16,20)}-${padded.slice(20,32)}`;
}

/** Convert an ObjectId ref field to id string */
function refId(val) {
  if (!val) return null;
  return toId(val);
}

/** Pick only the fields that exist on the Sequelize model */
function pickModelFields(model, doc) {
  const attrs = Object.keys(model.rawAttributes);
  const result = {};
  for (const key of attrs) {
    if (key in doc) {
      result[key] = doc[key] !== undefined ? doc[key] : null;
    }
  }
  return result;
}

// ---- per-model transformations ----

function transformUser(doc) {
  const id = toId(doc._id);
  return {
    id,
    fullName: doc.fullName || '',
    email: doc.email || '',
    password: doc.password || '',
    mobileNumber: doc.mobileNumber || '',
    companyName: doc.companyName || '',
    designation: doc.designation || '',
    isEmailVerified: doc.isEmailVerified || false,
    isAdmin: doc.isAdmin || false,
    isApproved: doc.isApproved || false,
    subscriptionPlan: doc.subscription?.plan || 'trial',
    subscriptionStartedAt: doc.subscription?.startedAt || doc.createdAt || new Date(),
    subscriptionExpiresAt: doc.subscription?.expiresAt || null,
    subscriptionIsActive: doc.subscription?.isActive !== false,
    subscriptionLimitsJdUploads: doc.subscription?.limits?.jdUploads ?? null,
    subscriptionLimitsResumeUploads: doc.subscription?.limits?.resumeUploads ?? null,
    subscriptionLimitsAssessments: doc.subscription?.limits?.assessments ?? null,
    usageJdUploads: doc.usage?.jdUploads || 0,
    usageResumeUploads: doc.usage?.resumeUploads || 0,
    usageAssessments: doc.usage?.assessments || 0,
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformAssessmentSession(doc) {
  return {
    id: toId(doc._id),
    candidateEmail: doc.candidateEmail || '',
    jobTitle: doc.jobTitle || '',
    testLink: doc.testLink || '',
    // recordingId and testResultId omitted to avoid circular FK dependency
    // (Recordings/TestResults FK back to AssessmentSessions via assessmentSessionId).
    // A second pass after Recordings & TestResults are inserted will set these.
    // recordingId: refId(doc.recording),
    // testResultId: refId(doc.testResult),
    resumeId: refId(doc.resumeId),
    jobDescriptionId: refId(doc.jobDescriptionId),
    questions: doc.questions ? JSON.stringify(doc.questions) : null,
    voiceQuestions: doc.voiceQuestions ? JSON.stringify(doc.voiceQuestions) : null,
    currentPhase: doc.currentPhase || 'mcq',
    startedAt: doc.startedAt || doc.createdAt || new Date(),
    completedAt: doc.completedAt || null,
    status: doc.status || 'pending',
    userId: refId(doc.user),
    reportStatus: doc.reportStatus || 'pending',
    reportGeneratedAt: doc.reportGeneratedAt || null,
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformVoiceAnswer(doc) {
  return {
    id: toId(doc._id),
    assessmentSessionId: refId(doc.assessmentSession),
    questionId: doc.questionId || '',
    question: doc.question || '',
    audioPath: doc.audioPath || null,
    durationSec: doc.durationSec || null,
    answered: doc.answered || false,
    skipReason: doc.skipReason || null,
    valid: doc.valid || false,
    transcriptionPath: doc.transcriptionPath || null,
    answer: doc.answer || null,
    audioAnalysis: doc.audioAnalysis ? JSON.stringify(doc.audioAnalysis) : null,
    textEvaluation: doc.textEvaluation ? JSON.stringify(doc.textEvaluation) : null,
    processingStatus: doc.processingStatus || 'pending',
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformRecording(doc) {
  return {
    id: toId(doc._id),
    assessmentSessionId: refId(doc.assessmentSession),
    filename: doc.filename || null,
    videoPath: doc.videoKey || doc.videoPath || null,
    screenPath: doc.screenKey || doc.screenPath || null,
    videoAnalysis: doc.videoAnalysis ? JSON.stringify(doc.videoAnalysis) : null,
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformResume(doc) {
  return {
    id: toId(doc._id),
    userId: refId(doc.user),
    title: doc.title || null,
    s3Key: doc.s3Key || '',
    filename: doc.filename || '',
    uploadedAt: doc.uploadedAt || doc.createdAt || new Date(),
    hash: doc.hash || null,
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformJobDescription(doc) {
  return {
    id: toId(doc._id),
    userId: refId(doc.user),
    title: doc.title || null,
    s3Key: doc.s3Key || '',
    filename: doc.filename || '',
    uploadedAt: doc.uploadedAt || doc.createdAt || new Date(),
    hash: doc.hash || null,
    companyName: doc.company || null,
    location: doc.location || null,
    experience: doc.experience || null,
    employmentType: doc.employmentType || null,
    department: doc.department || null,
    skillsRequired: doc.skillsRequired ? JSON.stringify(doc.skillsRequired) : null,
    descriptionText: doc.description || doc.descriptionText || null,
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformApiResponse(doc) {
  return {
    id: toId(doc._id),
    resumeId: refId(doc.resumeId),
    jobDescriptionId: refId(doc.jobDescriptionId),
    userId: refId(doc.user),
    matchingResult: doc.responseData ? JSON.stringify(doc.responseData) : null,
    candidateConsent: doc.consentGiven != null ? (doc.consentGiven ? 'yes' : 'no') : null,
    hash: doc.hash || null,
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformTestResult(doc) {
  return {
    id: toId(doc._id),
    assessmentSessionId: refId(doc.assessmentSession),
    userId: refId(doc.user),
    candidateEmail: doc.candidateEmail || '',
    jobTitle: doc.jobTitle || '',
    score: doc.mcqScore ?? doc.overallScore ?? 0,
    audioScore: doc.audioScore ?? null,
    textScore: doc.mcqScore ?? null,
    videoScore: doc.videoScore ?? null,
    combinedScore: doc.overallScore ?? null,
    submittedAt: doc.evaluatedAt || doc.submittedAt || null,
    status: doc.status || 'pending',
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformReport(doc) {
  return {
    id: toId(doc._id),
    assessmentSessionId: refId(doc.assessmentSession),
    userId: refId(doc.user),
    s3Key: doc.s3Key || '',
    filename: doc.filename || '',
    status: doc.status || 'completed',
    generatedAt: doc.generatedAt || doc.createdAt || new Date(),
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformScheduledTest(doc) {
  return {
    id: toId(doc._id),
    userId: refId(doc.user),
    resumeId: refId(doc.resumeId),
    jobDescriptionId: refId(doc.jobDescriptionId),
    assessmentSessionId: refId(doc.assessmentSession),
    candidateName: doc.candidateName || '',
    candidateEmail: doc.candidateEmail || '',
    scheduledDateTime: doc.scheduledAt || doc.scheduledDateTime || doc.createdAt || new Date(),
    expiresAt: doc.expiredAt || doc.expiresAt || null,
    testLink: doc.testLink || '',
    token: doc.token || '',
    status: doc.status || 'pending',
    questionsGenerated: doc.questionsGenerated || false,
    reminderSent: doc.reminderSent || false,
    activatedAt: doc.activatedAt || null,
    completedAt: doc.completedAt || null,
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformInterview(doc) {
  return {
    id: toId(doc._id),
    scheduledTestId: refId(doc.scheduledTest),
    scheduledById: refId(doc.scheduledBy),
    candidateName: doc.candidateName || '',
    candidateEmail: doc.candidateEmail || '',
    jobTitle: doc.jobTitle || '',
    interviewDateTime: doc.interviewDate || doc.interviewDateTime || null,
    interviewPlatform: doc.interviewPlatform || 'online',
    meetingLink: doc.interviewUrl || doc.meetingLink || null,
    status: doc.status || 'scheduled',
    feedback: doc.feedback ? JSON.stringify(doc.feedback) : null,
    feedbackSummary: doc.feedbackSummary || null,
    rating: doc.rating ?? null,
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformCandidateDecision(doc) {
  return {
    id: toId(doc._id),
    candidateId: refId(doc.candidateId || doc.user),
    assessmentSessionId: refId(doc.assessmentSession),
    scheduledTestId: refId(doc.scheduledTest),
    interviewId: refId(doc.interview),
    decidedById: refId(doc.decidedBy),
    decision: doc.decision || 'pending',
    rejectionReason: doc.rejectionReason || null,
    customRejectionReason: doc.customRejectionReason || null,
    rejectionFeedback: doc.rejectionFeedback || null,
    offerDetails: doc.offerDetails ? JSON.stringify(doc.offerDetails) : null,
    interviewFeedback: doc.feedback ? JSON.stringify(doc.feedback) : null,
    offerLetterGenerated: doc.offerLetterGenerated || false,
    rejectionLetterGenerated: doc.rejectionLetterGenerated || false,
    offerLetterUrl: doc.offerLetterUrl || null,
    rejectionLetterUrl: doc.rejectionLetterUrl || null,
    emailSent: doc.emailSent || false,
    emailSentAt: doc.emailSentAt || null,
    decidedAt: doc.decidedAt || null,
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformJobPoster(doc) {
  return {
    id: toId(doc._id),
    name: doc.name || null,
    email: doc.email || '',
    password: doc.password || '',
    isVerified: doc.isVerified || false,
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformJobPost(doc) {
  return {
    id: toId(doc._id),
    postedById: refId(doc.postedBy),
    title: doc.title || null,
    companyName: doc.companyName || doc.company || null,
    location: doc.location || null,
    experience: doc.experience || null,
    jobType: doc.employmentType || doc.jobType || null,
    department: doc.department || null,
    skillsRequired: doc.skills ? JSON.stringify(doc.skills) : null,
    salaryRange: doc.salaryRange || null,
    jobDescriptionFile: doc.jobDescriptionFile || null,
    descriptionText: doc.description || doc.descriptionText || null,
    publicId: doc.publicId || null,
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformApplication(doc) {
  return {
    id: toId(doc._id),
    jobId: refId(doc.jobId),
    candidateName: doc.name || doc.candidateName || '',
    candidateEmail: doc.email || doc.candidateEmail || '',
    candidatePhone: doc.phone || doc.candidatePhone || null,
    resumeFile: doc.resumeS3Key || doc.resumeFile || null,
    appliedAt: doc.appliedAt || doc.createdAt || new Date(),
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformJobPosting(doc) {
  return {
    id: toId(doc._id),
    userId: refId(doc.user),
    jobDescriptionId: refId(doc.jobDescriptionId),
    title: doc.title || '',
    companyName: doc.company || doc.companyName || '',
    location: doc.location || null,
    experience: doc.experience || null,
    jobType: doc.employmentType || doc.jobType || null,
    department: doc.department || null,
    skillsRequired: doc.skills ? JSON.stringify(doc.skills) : null,
    salaryRange: doc.salaryRange || null,
    descriptionText: doc.description || doc.descriptionText || '',
    channels: doc.externalUrls ? JSON.stringify(doc.externalUrls) : null,
    publicId: doc.publicId || null,
    jobPostId: refId(doc.jobPostId),
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformOfferLetter(doc) {
  return {
    id: toId(doc._id),
    candidateId: refId(doc.candidateId || doc.user),
    assessmentSessionId: refId(doc.assessmentSession),
    companyId: refId(doc.company),
    letterheadId: refId(doc.letterheadId),
    s3Key: doc.s3Key || '',
    filename: doc.filename || '',
    fileSize: doc.fileSize || null,
    candidateName: doc.candidateName || '',
    candidateEmail: doc.candidateEmail || '',
    position: doc.position || doc.jobTitle || '',
    salary: doc.salary || null,
    startDate: doc.startDate || null,
    offerDetails: doc.content || doc.offerDetails || null,
    generatedAt: doc.sentAt || doc.generatedAt || null,
    status: doc.status || 'draft',
    signed: doc.signed || false,
    signedAt: doc.signedAt || null,
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformLetterhead(doc) {
  return {
    id: toId(doc._id),
    companyId: refId(doc.companyId || doc.user),
    fileName: doc.fileName || doc.originalName || '',
    originalName: doc.originalName || '',
    s3Key: doc.s3Key || '',
    fileSize: doc.fileSize || 0,
    uploadedAt: doc.uploadedAt || doc.createdAt || new Date(),
    isActive: doc.isActive || false,
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformMergedDocument(doc) {
  return {
    id: toId(doc._id),
    assessmentSessionId: refId(doc.assessmentSession),
    resumeId: refId(doc.resumeId),
    reportId: refId(doc.reportId),
    userId: refId(doc.user),
    s3Key: doc.s3Key || '',
    filename: doc.filename || '',
    fileSize: doc.fileSize || null,
    generatedAt: doc.generatedAt || null,
    candidateEmail: doc.candidateEmail || '',
    jobTitle: doc.jobTitle || '',
    status: doc.status || 'completed',
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformDocumentCollection(doc) {
  return {
    id: toId(doc._id),
    candidateId: refId(doc.candidateId || doc.user),
    assessmentSessionId: refId(doc.assessmentSession),
    requestedById: refId(doc.requestedBy),
    documentTypes: doc.documentTypes ? JSON.stringify(doc.documentTypes) : null,
    customMessage: doc.notes || doc.customMessage || null,
    template: doc.template || 'standard',
    status: doc.status || 'pending',
    documents: doc.documents ? JSON.stringify(doc.documents) : null,
    requestedAt: doc.requestedAt || doc.createdAt || new Date(),
    uploadedAt: doc.uploadedAt || null,
    verifiedAt: doc.verifiedAt || null,
    verifiedById: refId(doc.verifiedBy),
    verificationNotes: doc.verificationNotes || null,
    rejectedAt: doc.rejectedAt || null,
    rejectedById: refId(doc.rejectedBy),
    rejectionReason: doc.rejectionReason || null,
    candidateName: doc.candidateName || null,
    candidateEmail: doc.candidateEmail || '',
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformDocumentTemplate(doc) {
  return {
    id: toId(doc._id),
    userId: refId(doc.user),
    name: doc.name || '',
    type: doc.type || '',
    content: doc.content || null,
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformOfferTemplate(doc) {
  return {
    id: toId(doc._id),
    userId: refId(doc.user),
    name: doc.name || '',
    data: doc.data ? JSON.stringify(doc.data) : null,
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

function transformPasswordResetToken(doc) {
  return {
    id: toId(doc._id),
    email: doc.email || '',
    token: doc.token || '',
    expiresAt: doc.expiresAt || new Date(Date.now() + 15 * 60 * 1000),
    createdAt: doc.createdAt || new Date(),
    updatedAt: doc.updatedAt || new Date(),
  };
}

// ---- migration config ----
// Ordered respecting FK dependencies: parents before children.
// "documenttemplates" and "offertemplates" have no Sequelize model yet — skip.
const COLLECTIONS = [
  // Level 0: no FK dependencies
  { name: 'users',          model: SqlModels.User,          fn: transformUser },
  { name: 'jobposters',     model: SqlModels.JobPoster,     fn: transformJobPoster },
  { name: 'passwordresettokens', model: SqlModels.PasswordResetToken, fn: transformPasswordResetToken },

  // Level 1: depend on Level 0
  { name: 'resumes',        model: SqlModels.Resume,        fn: transformResume,
    fkCheck: { userId: 'Users' } },
  { name: 'jobdescriptions',model: SqlModels.JobDescription, fn: transformJobDescription,
    fkCheck: { userId: 'Users' } },
  { name: 'jobposts',       model: SqlModels.JobPost,       fn: transformJobPost },

  // Level 2: depend on Level 0-1
  { name: 'assessmentsessions', model: SqlModels.AssessmentSession, fn: transformAssessmentSession,
    fkCheck: { userId: 'Users', resumeId: 'Resumes', jobDescriptionId: 'JobDescriptions' } },
  { name: 'letterheads',    model: SqlModels.Letterhead,    fn: transformLetterhead,
    fkCheck: { companyId: 'Users' } },
  { name: 'applications',   model: SqlModels.Application,   fn: transformApplication },

  // Level 3: depend on Level 0-2
  { name: 'voiceanswers',   model: SqlModels.VoiceAnswer,   fn: transformVoiceAnswer,
    fkCheck: { assessmentSessionId: 'AssessmentSessions' } },
  { name: 'recordings',     model: SqlModels.Recording,     fn: transformRecording,
    fkCheck: { assessmentSessionId: 'AssessmentSessions' } },
  { name: 'apiresponses',   model: SqlModels.ApiResponse,   fn: transformApiResponse,
    fkCheck: { resumeId: 'Resumes', jobDescriptionId: 'JobDescriptions', userId: 'Users' } },
  { name: 'scheduledtests', model: SqlModels.ScheduledTest,  fn: transformScheduledTest,
    fkCheck: { userId: 'Users', resumeId: 'Resumes', jobDescriptionId: 'JobDescriptions',
               assessmentSessionId: 'AssessmentSessions' } },
  { name: 'testresults',    model: SqlModels.TestResult,    fn: transformTestResult,
    fkCheck: { assessmentSessionId: 'AssessmentSessions', userId: 'Users' } },

  // Level 4: depend on Level 0-3
  { name: 'interviews',     model: SqlModels.Interview,     fn: transformInterview,
    fkCheck: { scheduledTestId: 'ScheduledTests', scheduledById: 'Users' } },
  { name: 'reports',        model: SqlModels.Report,        fn: transformReport,
    fkCheck: { assessmentSessionId: 'AssessmentSessions', userId: 'Users' } },

  // Level 5: depend on Level 0-4
  { name: 'candidatedecisions', model: SqlModels.CandidateDecision, fn: transformCandidateDecision,
    fkCheck: { scheduledTestId: 'ScheduledTests', decidedById: 'Users' } },
  { name: 'jobpostings',    model: SqlModels.JobPosting,    fn: transformJobPosting,
    fkCheck: { userId: 'Users', jobDescriptionId: 'JobDescriptions' } },
  { name: 'offerletters',   model: SqlModels.OfferLetter,   fn: transformOfferLetter,
    fkCheck: { companyId: 'Users' } },

  // Level 6: depend on Level 0-5
  { name: 'documentcollections', model: SqlModels.DocumentCollection, fn: transformDocumentCollection,
    fkCheck: { requestedById: 'Users' } },
];

// ---- main migration ----
async function migrate() {
  console.log('Connecting to MongoDB...');
  await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  console.log('MongoDB connected');

  console.log('Connecting to Azure SQL...');
  await sequelize.authenticate();
  console.log('Azure SQL connected');

  const mongoDb = mongoose.connection.client.db(MONGO_DB);

  let totalInserted = 0;
  let totalErrors = 0;

  // ---- Step 1: Delete existing data in REVERSE FK order ----
  const REVERSE = [...COLLECTIONS].reverse();
  for (const coll of REVERSE) {
    try {
      await coll.model.destroy({ where: {}, truncate: false });
      console.log(`  Cleared ${coll.model.tableName}`);
    } catch (err) {
      console.error(`  Failed to clear ${coll.model.tableName}: ${err.message}`);
    }
  }

  // ---- Step 2: Insert in FK order (batch with individual fallback) ----
  // Track existing FK IDs for reference validation
  const existingIds = {};

  for (const coll of COLLECTIONS) {
    const docs = await mongoDb.collection(coll.name).find({}).toArray();
    if (docs.length === 0) {
      console.log(`[${coll.name}] 0 docs — skipping`);
      continue;
    }

    const transformed = docs.map(d => coll.fn(d));
    const tableName = coll.model.tableName || coll.name;
    let success = 0;
    let failedTotal = 0;

    // Pre-skip records that reference missing FK parents
    const fkRefs = coll.fkCheck || null;
    const filtered = fkRefs
      ? transformed.filter(rec => {
          for (const key of Object.keys(fkRefs)) {
            if (rec[key] && !existingIds[fkRefs[key]]?.has(rec[key])) {
              console.error(`[${coll.name}] ${rec.id}: skipped (FK ${key}=${rec[key]} not in ${fkRefs[key]})`);
              return false;
            }
          }
          return true;
        })
      : transformed;
    const skippedCount = docs.length - filtered.length;

    const BATCH = 25;
    for (let i = 0; i < filtered.length; i += BATCH) {
      const batch = filtered.slice(i, i + BATCH);
      try {
        await coll.model.bulkCreate(batch, { validate: true, ignoreDuplicates: false });
        success += batch.length;
      } catch (bulkErr) {
        for (const rec of batch) {
          try {
            await coll.model.create(rec, { validate: true });
            success++;
          } catch (indErr) {
            failedTotal++;
            const id = rec.id || 'unknown';
            if (indErr.parent) {
              console.error(`[${coll.name}] ${id}: ${indErr.parent.message?.substring(0, 200)}`);
            } else if (indErr.errors && indErr.errors.length) {
              console.error(`[${coll.name}] ${id}: ${indErr.errors[0].message} (${indErr.errors[0].path})`);
            } else {
              console.error(`[${coll.name}] ${id}: ${indErr.message?.substring(0, 200)}`);
            }
          }
        }
      }
    }

    // After insert, fetch all IDs for FK validation of child tables
    const allRows = await coll.model.findAll({ attributes: ['id'], raw: true });
    existingIds[tableName] = new Set(allRows.map(r => r.id));

    if (failedTotal === 0 && skippedCount === 0) {
      console.log(`[${coll.name}] ${success} rows → ${tableName}`);
    } else if (failedTotal > 0) {
      console.log(`[${coll.name}] ${success} OK, ${failedTotal} FAILED${skippedCount > 0 ? `, ${skippedCount} SKIPPED` : ''} → ${tableName}`);
      if (success === 0) totalErrors++;
    } else if (skippedCount > 0) {
      console.log(`[${coll.name}] ${success} rows (${skippedCount} skipped FK refs) → ${tableName}`);
    }
    totalInserted += success;
  }

  console.log(`\n=== Migration complete ===`);
  console.log(`Inserted: ${totalInserted} rows across ${COLLECTIONS.length - totalErrors} tables`);
  if (totalErrors) console.log(`Errors:   ${totalErrors} tables`);

  await mongoose.disconnect();
  await sequelize.close();
}

migrate().catch(err => {
  console.error('Migration failed:', err);
  process.exit(1);
});
