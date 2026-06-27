/**
 * Seed realistic interconnected mock data into the DB.
 * - Tagged with { _seed: true } on every document for easy cleanup.
 * - Tied to the user given by SEED_EMAIL (default venkatasaiaravinds@gmail.com).
 * - Uploads sample PDFs to MinIO so "view resume / JD" works.
 *
 * Usage:
 *   node seedMockData.js                 # insert
 *   node seedMockData.js --clean         # remove all _seed:true docs
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { v4: uuidv4 } = require('uuid');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');

const SEED_EMAIL = process.env.SEED_EMAIL || 'venkatasaiaravinds@gmail.com';
const CLEAN = process.argv.includes('--clean');

const MINIO_SECURE = process.env.MINIO_SECURE === 'true' || process.env.MINIO_SECURE === 'True';
const s3 = new S3Client({
  region: process.env.MINIO_REGION || 'us-east-1',
  endpoint: `${MINIO_SECURE ? 'https' : 'http'}://${process.env.MINIO_ENDPOINT}`,
  credentials: { accessKeyId: process.env.MINIO_ACCESS_KEY, secretAccessKey: process.env.MINIO_SECRET_KEY },
  forcePathStyle: true,
});
const BUCKET = process.env.MINIO_BUCKET_NAME;

const SEED_COLLECTIONS = [
  'resumes', 'jobdescriptions', 'apiresponses', 'assessmentsessions', 'testresults',
  'scheduledtests', 'interviews', 'candidatedecisions', 'documentcollections',
  'jobposters', 'jobposts', 'applications', 'reports',
];

const oid = () => new mongoose.Types.ObjectId();
const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);
const daysAhead = (n) => new Date(Date.now() + n * 24 * 60 * 60 * 1000);

async function uploadSample(localPath, key) {
  try {
    const Body = fs.readFileSync(localPath);
    await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body, ContentType: 'application/pdf' }));
    return true;
  } catch (e) {
    console.warn(`  (skip upload ${key}: ${e.message})`);
    return false;
  }
}

async function clean(db) {
  console.log('Cleaning previously seeded data...');
  for (const c of SEED_COLLECTIONS) {
    const r = await db.collection(c).deleteMany({ _seed: true });
    if (r.deletedCount) console.log(`  - ${c}: removed ${r.deletedCount}`);
  }
  console.log('Clean complete.');
}

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection;

  if (CLEAN) { await clean(db); await mongoose.disconnect(); return; }

  // wipe prior seed first so re-runs stay idempotent
  await clean(db);

  const user = await db.collection('users').findOne({ email: SEED_EMAIL });
  if (!user) { console.error(`No user with email ${SEED_EMAIL}`); process.exit(1); }
  const USER_ID = user._id;
  console.log(`Seeding for user: ${SEED_EMAIL} (${USER_ID})`);

  // ---- Upload sample PDFs (best-effort) ----
  const sampleDir = path.join(__dirname, '..', 'sample-data');
  const resumePdfs = ['resumes/SWAPNAJA_DATA ENGINEER_Resume.pdf', 'resumes/Sunny Kumar_Data Engineer_4_years_Resume.pdf', 'resumes/ShariefResume_updated.pdf', 'resumes/Jaswanth_4+ UIpath.pdf'];
  const jdPdfs = ['jd/Complete_Senior_Frontend_Developer_JD.pdf', 'jd/AI_ML_Intern_Job_Description.pdf', 'jd/Frontend_Developer_Job_Description.pdf'];
  const resumeKeys = [];
  const jdKeys = [];
  console.log('Uploading sample files to MinIO...');
  for (let i = 0; i < resumePdfs.length; i++) {
    const key = `resumes/seed_${Date.now()}_${i}.pdf`;
    await uploadSample(path.join(sampleDir, resumePdfs[i]), key);
    resumeKeys.push(key);
  }
  for (let i = 0; i < jdPdfs.length; i++) {
    const key = `job_descriptions/seed_${Date.now()}_${i}.pdf`;
    await uploadSample(path.join(sampleDir, jdPdfs[i]), key);
    jdKeys.push(key);
  }
  const rKey = (i) => resumeKeys[i % resumeKeys.length];
  const jKey = (i) => jdKeys[i % jdKeys.length];

  // ---- Shared Job Descriptions ----
  const jdDefs = [
    { title: 'Senior Frontend Developer', skills: ['React', 'TypeScript', 'Tailwind', 'Redux'] },
    { title: 'Data Engineer', skills: ['Python', 'Spark', 'Azure', 'SQL', 'Airflow'] },
    { title: 'AI/ML Engineer', skills: ['Python', 'PyTorch', 'NLP', 'LLMs', 'MLOps'] },
  ];
  const jdDocs = jdDefs.map((jd, i) => ({
    _id: oid(), _seed: true, title: jd.title, s3Key: jKey(i),
    filename: `${jd.title.replace(/\s+/g, '_')}.pdf`, hash: uuidv4(),
    uploadedAt: daysAgo(20 - i), user: USER_ID,
  }));
  await db.collection('jobdescriptions').insertMany(jdDocs);

  // ---- Candidate dataset ----
  const candidates = [
    { name: 'Aarav Sharma',  email: 'aarav.sharma@example.com',  phone: '9876500001', jd: 0, match: 88, exp: 5, consent: true,  completed: true,  scores: { mcq: 84, audio: 78, text: 86, video: 72 }, decision: 'selected' },
    { name: 'Priya Nair',    email: 'priya.nair@example.com',    phone: '9876500002', jd: 1, match: 76, exp: 4, consent: true,  completed: true,  scores: { mcq: 72, audio: 70, text: 74, video: 68 }, decision: 'pending' },
    { name: 'Rohan Mehta',   email: 'rohan.mehta@example.com',   phone: '9876500003', jd: 2, match: 91, exp: 6, consent: true,  completed: true,  scores: { mcq: 90, audio: 85, text: 92, video: 80 }, decision: 'selected' },
    { name: 'Sneha Reddy',   email: 'sneha.reddy@example.com',   phone: '9876500004', jd: 0, match: 64, exp: 3, consent: false, completed: true,  scores: { mcq: 58, audio: 60, text: 62, video: 55 }, decision: 'rejected' },
    { name: 'Vikram Singh',  email: 'vikram.singh@example.com',  phone: '9876500005', jd: 1, match: 82, exp: 5, consent: true,  completed: false, scheduled: true },
    { name: 'Ananya Iyer',   email: 'ananya.iyer@example.com',   phone: '9876500006', jd: 2, match: 70, exp: 2, consent: false, completed: false, scheduled: true },
    { name: 'Karthik Rao',   email: 'karthik.rao@example.com',   phone: '9876500007', jd: 0, match: 58, exp: 2, consent: false, completed: false },
    { name: 'Meera Joshi',   email: 'meera.joshi@example.com',   phone: '9876500008', jd: 1, match: 79, exp: 4, consent: true,  completed: false },
  ];

  const resumeDocs = [], apiDocs = [], sessionDocs = [], resultDocs = [],
        schedDocs = [], interviewDocs = [], decisionDocs = [], reportDocs = [], docCollDocs = [];

  candidates.forEach((c, i) => {
    const jd = jdDocs[c.jd];
    const skills = jdDefs[c.jd].skills;
    const matched = skills.slice(0, Math.max(1, Math.round(skills.length * c.match / 100)));
    const unmatched = skills.filter(s => !matched.includes(s));

    const resumeId = oid();
    resumeDocs.push({
      _id: resumeId, _seed: true, title: `${c.name} Resume`, s3Key: rKey(i),
      filename: `${c.name.replace(/\s+/g, '_')}_Resume.pdf`, hash: uuidv4(),
      uploadedAt: daysAgo(18 - i), user: USER_ID,
    });

    apiDocs.push({
      _id: oid(), _seed: true, resumeId, jobDescriptionId: jd._id, hash: uuidv4(),
      createdAt: daysAgo(17 - i), user: USER_ID,
      candidateConsent: { allowedToShare: !!c.consent, message: c.consent ? 'Happy to be shared' : '', respondedAt: c.consent ? daysAgo(10) : null },
      matchingResult: [{
        Id: uuidv4(),
        'Resume Data': {
          name: c.name, email: c.email, mobile_number: c.phone, 'Job Title': jd.title,
          'Matching Percentage': String(c.match), experience: c.exp, skills,
          degree: 'B.Tech', designation: jd.title, college_name: 'Indian Institute of Technology',
          company_names: ['TechNova', 'DataWorks'], no_of_pages: 2,
          total_experience: [{ role: jd.title, company: 'TechNova', duration: `${2025 - c.exp} - Present` }],
        },
        Analysis: {
          'Matching Score': c.match,
          'Matched Skills': matched, 'Unmatched Skills': unmatched,
          'Matched Skills Percentage': Math.round(matched.length / skills.length * 100),
          'Unmatched Skills Percentage': Math.round(unmatched.length / skills.length * 100),
          Strengths: [`Strong ${matched[0]} experience`, 'Good communication'],
          Recommendations: c.match >= 75 ? ['Strong fit — proceed to interview'] : ['Average fit — review closely'],
          'Required Industrial Experience': '3+ years', 'Candidate Industrial Experience': `${c.exp} years`,
          'Required Domain Experience': '2+ years', 'Candidate Domain Experience': `${Math.max(1, c.exp - 1)} years`,
          'Experience Threshold Compliance': c.exp >= 3 ? 'Compliant' : 'Below threshold',
          'Recent Experience Relevance': c.match >= 70 ? 'Highly relevant' : 'Moderately relevant',
          'Analysis Summary': `${c.name} is a ${c.match}% match for the ${jd.title} role with ${c.exp} years of experience.`,
        },
      }],
    });

    const needSession = c.completed || c.scheduled;
    let sessionId = null;
    if (needSession) {
      sessionId = oid();
      sessionDocs.push({
        _id: sessionId, _seed: true, candidateEmail: c.email, jobTitle: jd.title,
        testLink: `${process.env.FRONTEND_URL}/assessment/${uuidv4()}`,
        resumeId, jobDescriptionId: jd._id,
        questions: [], voiceQuestions: [],
        currentPhase: c.completed ? 'completed' : 'mcq',
        startedAt: daysAgo(c.completed ? 8 - i : 0),
        completedAt: c.completed ? daysAgo(8 - i) : undefined,
        status: c.completed ? 'completed' : 'pending',
        user: USER_ID,
        reportStatus: c.completed ? 'completed' : 'pending',
        reportGeneratedAt: c.completed ? daysAgo(8 - i) : undefined,
      });
    }

    if (c.completed) {
      const s = c.scores;
      const voice = s.audio * 0.1 + s.text * 0.8 + s.video * 0.1;
      const combined = Math.round(s.mcq * 0.4 + voice * 0.6);
      const resultId = oid();
      resultDocs.push({
        _id: resultId, _seed: true, candidateEmail: c.email, jobTitle: jd.title,
        score: s.mcq, audioScore: s.audio, textScore: s.text, videoScore: s.video, combinedScore: combined,
        assessmentSession: sessionId, submittedAt: daysAgo(8 - i), status: 'completed', user: USER_ID,
      });
      // link testResult on session
      sessionDocs.find(x => x._id.equals(sessionId)).testResult = resultId;
    }

    if (needSession) {
      const schedId = oid();
      const schedTime = c.completed ? daysAgo(8 - i) : daysAhead(2 + i);
      schedDocs.push({
        _id: schedId, _seed: true, candidateName: c.name, candidateEmail: c.email,
        scheduledDateTime: schedTime, expiresAt: new Date(schedTime.getTime() + 2 * 86400000),
        resumeId, jobDescriptionId: jd._id,
        testLink: `${process.env.FRONTEND_URL}/assessment/${uuidv4()}`, token: uuidv4(),
        status: c.completed ? 'completed' : 'scheduled', user: USER_ID,
        assessmentSession: sessionId, questionsGenerated: true,
        completedAt: c.completed ? daysAgo(8 - i) : undefined,
      });

      // interviews + decisions for completed candidates
      if (c.completed && c.decision) {
        const interviewId = oid();
        interviewDocs.push({
          _id: interviewId, _seed: true, scheduledTest: schedId,
          candidateName: c.name, candidateEmail: c.email, jobTitle: jd.title,
          interviewDateTime: daysAgo(5 - i), interviewPlatform: 'Google Meet',
          meetingLink: 'https://meet.google.com/abc-defg-hij',
          status: c.decision === 'pending' ? 'scheduled' : 'completed',
          feedback: c.decision === 'rejected' ? 'Skills below requirement' : 'Strong technical round',
          rating: c.decision === 'selected' ? 5 : c.decision === 'rejected' ? 2 : 4,
          scheduledBy: USER_ID,
        });
        decisionDocs.push({
          _id: oid(), _seed: true, assessmentSessionId: sessionId, scheduledTest: schedId, interview: interviewId,
          decision: c.decision,
          rejectionReason: c.decision === 'rejected' ? 'requirements-not-matching' : undefined,
          rejectionFeedback: c.decision === 'rejected' ? 'Candidate did not meet core skill requirements.' : undefined,
          offerDetails: c.decision === 'selected' ? { position: jd.title, salary: '18 LPA', startDate: daysAhead(20), benefits: 'Health + ESOP', notes: 'Welcome aboard' } : undefined,
          interviewFeedback: { rating: c.decision === 'selected' ? 5 : 3, feedback: 'See interview notes', recommendation: c.decision === 'selected' ? 'proceed' : c.decision === 'rejected' ? 'reject' : 'pending' },
          decidedBy: USER_ID, decidedAt: daysAgo(4 - i),
        });

        // document collection for selected candidates
        if (c.decision === 'selected') {
          docCollDocs.push({
            _id: oid(), _seed: true, candidateId: sessionId, assessmentSessionId: sessionId,
            requestedBy: USER_ID, candidateName: c.name, candidateEmail: c.email,
            documentTypes: ['aadhaar', 'pan-card', 'educational-certificates', 'bank-details'],
            customMessage: 'Please upload the onboarding documents.', template: 'standard',
            status: i % 2 === 0 ? 'uploaded' : 'requested',
            documents: i % 2 === 0 ? [{ name: 'aadhaar.pdf', s3Key: rKey(i), type: 'application/pdf', size: 120000, uploadedAt: daysAgo(2) }] : [],
            requestedAt: daysAgo(3), createdAt: daysAgo(3), updatedAt: daysAgo(2),
          });
        }
      }
    }
  });

  // ---- Job portal (poster shares the HR user's email so applicants merge into All Applicants) ----
  const posterId = oid();
  await db.collection('jobposters').insertOne({
    _id: posterId, _seed: true, name: user.fullName || 'HR', email: SEED_EMAIL,
    password: '$2b$10$seedplaceholderseedplaceholderseedplaceholderse', isVerified: true,
    createdAt: daysAgo(15), updatedAt: daysAgo(15),
  });
  const jobPosts = [
    { _id: oid(), title: 'Frontend Developer', companyName: 'Cognitbotz', location: 'Hyderabad', experience: '3-5 yrs', jobType: 'Full-Time', department: 'Engineering', skillsRequired: ['React', 'JavaScript', 'CSS'], salaryRange: '12-18 LPA' },
    { _id: oid(), title: 'Data Engineer', companyName: 'Cognitbotz', location: 'Bangalore', experience: '4-6 yrs', jobType: 'Full-Time', department: 'Data', skillsRequired: ['Python', 'Spark', 'Azure'], salaryRange: '15-22 LPA' },
  ].map(j => ({ ...j, _seed: true, descriptionText: `${j.title} at ${j.companyName}`, publicId: uuidv4(), applications: [], createdAt: daysAgo(14), postedBy: posterId }));
  await db.collection('jobposts').insertMany(jobPosts);

  const applicants = [
    { name: 'Devang Patel',  email: 'devang.patel@example.com',  phone: '9876511001', job: 0 },
    { name: 'Ishita Gupta',  email: 'ishita.gupta@example.com',  phone: '9876511002', job: 0 },
    { name: 'Nikhil Verma',  email: 'nikhil.verma@example.com',  phone: '9876511003', job: 1 },
    { name: 'Tara Krishnan', email: 'tara.krishnan@example.com', phone: '9876511004', job: 1 },
    { name: 'Arjun Desai',   email: 'arjun.desai@example.com',   phone: '9876511005', job: 0 },
  ];
  const appDocs = applicants.map((a, i) => ({
    _id: oid(), _seed: true, jobId: jobPosts[a.job]._id, candidateName: a.name,
    candidateEmail: a.email, candidatePhone: a.phone, resumeFile: rKey(i), appliedAt: daysAgo(7 - i),
  }));
  await db.collection('applications').insertMany(appDocs);

  // ---- Insert the rest ----
  await db.collection('resumes').insertMany(resumeDocs);
  await db.collection('apiresponses').insertMany(apiDocs);
  if (sessionDocs.length) await db.collection('assessmentsessions').insertMany(sessionDocs);
  if (resultDocs.length) await db.collection('testresults').insertMany(resultDocs);
  if (schedDocs.length) await db.collection('scheduledtests').insertMany(schedDocs);
  if (interviewDocs.length) await db.collection('interviews').insertMany(interviewDocs);
  if (decisionDocs.length) await db.collection('candidatedecisions').insertMany(decisionDocs);
  if (docCollDocs.length) await db.collection('documentcollections').insertMany(docCollDocs);

  console.log('\nSeed summary:');
  console.log(`  jobdescriptions: ${jdDocs.length}`);
  console.log(`  resumes:         ${resumeDocs.length}`);
  console.log(`  apiresponses:    ${apiDocs.length}  (consented: ${apiDocs.filter(a => a.candidateConsent.allowedToShare).length})`);
  console.log(`  assessmentsessions: ${sessionDocs.length}  (completed: ${resultDocs.length})`);
  console.log(`  testresults:     ${resultDocs.length}`);
  console.log(`  scheduledtests:  ${schedDocs.length}`);
  console.log(`  interviews:      ${interviewDocs.length}`);
  console.log(`  candidatedecisions: ${decisionDocs.length}`);
  console.log(`  documentcollections: ${docCollDocs.length}`);
  console.log(`  jobposters: 1 | jobposts: ${jobPosts.length} | applications: ${appDocs.length}`);
  console.log('\nDone. Refresh the dashboard. Clean up later with: node seedMockData.js --clean');

  await mongoose.disconnect();
})().catch(e => { console.error('Seed failed:', e); process.exit(1); });
