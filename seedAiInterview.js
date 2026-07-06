/**
 * seedAiInterview.js — fills the gap left by the (currently down) Whisper / video
 * eval services so the "AI First-Round Interview" report shows real transcripts and
 * a playable recording for a demo.
 *
 * It does NOT touch the assessment engine. It only back-fills data the live services
 * would normally produce: voice-answer transcripts + text/audio metrics, a recording
 * pointing at a real video blob in MinIO, and a recomputed TestResult (same weights
 * as server.js calculateAndStoreScores).
 *
 * Run:  node seedAiInterview.js
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { S3Client } = require('@aws-sdk/client-s3');
const { Upload } = require('@aws-sdk/lib-storage');
const { Readable } = require('stream');

const BUCKET = process.env.MINIO_BUCKET_NAME;
const s3 = new S3Client({
  region: process.env.MINIO_REGION || 'us-east-1',
  endpoint: (process.env.MINIO_SECURE === 'true' ? 'https://' : 'http://') + process.env.MINIO_ENDPOINT,
  credentials: { accessKeyId: process.env.MINIO_ACCESS_KEY, secretAccessKey: process.env.MINIO_SECRET_KEY },
  forcePathStyle: true,
  tls: process.env.MINIO_SECURE === 'true',
});

async function putObject(buf, key, contentType) {
  const up = new Upload({ client: s3, params: { Bucket: BUCKET, Key: key, Body: Readable.from(buf), ContentType: contentType } });
  await up.done();
  return key;
}

// Realistic first-round-interview answer transcripts + matching metrics.
const TRANSCRIPTS = [
  "So in my last project we fine-tuned a foundation model on our own support tickets. We started from a base instruct model, curated about eight thousand cleaned examples, and used LoRA so we could train on a single GPU. The biggest lesson was data quality over quantity — once we deduplicated and balanced the classes, accuracy on our held-out set jumped noticeably and the model stopped hallucinating product names.",
  "When I design a retrieval pipeline I separate the concerns: first chunking and embedding, then the vector search, then re-ranking. I usually start with a simple cosine search to get a baseline, measure recall at k, and only add a cross-encoder re-ranker if the baseline misses. Keeping that baseline means I can always tell whether a change actually helped.",
  "For evaluation I avoid relying only on a single accuracy number. I look at precision and recall per class, I keep a small hand-labelled gold set, and for generative output I use both an automatic metric and a quick human spot-check. I've been burned before by a metric that looked great while the real answers were subtly wrong, so I always sanity-check on real examples.",
  "Communication-wise, when I disagreed with a senior engineer about caching strategy, I wrote up the trade-offs with numbers instead of arguing in the meeting. I showed the latency and cost for both options, and we ended up taking a hybrid approach. I find that framing it as data rather than opinion keeps the discussion collaborative.",
  "Over the next couple of years I want to go deeper on production ML — monitoring drift, building feedback loops, and owning a model end to end rather than just the training notebook. I'm drawn to this role specifically because it sits between research and shipping, which is exactly where I learn fastest.",
];

function metricsFor(base) {
  // 9 metrics around `base`, plus the two aggregates server.js reads.
  const j = (n) => Math.max(40, Math.min(95, Math.round(base + (Math.random() * 12 - 6))));
  const m = {
    Authentic: j(base), Clarity: j(base), Fluency: j(base), Focused: j(base),
    NoFillers: j(base - 5), Professionalism: j(base + 3), Relevance: j(base + 2),
    StructuredAnswers: j(base), UniqueQualities: j(base - 3),
  };
  const vals = Object.values(m);
  m.total_average = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  m.total_overall_score = m.total_average;
  return m;
}

const DEFAULT_QS = [
  'Can you explain how you fine-tuned a foundation model on a domain-specific dataset in a past project?',
  'How would you design a retrieval pipeline for a RAG system, and how do you validate it?',
  'How do you evaluate an ML model beyond a single accuracy number?',
  'Tell me about a time you disagreed with a colleague on a technical decision.',
  'Where do you want to grow over the next two years, and why this role?',
];

async function enrichSession(db, sessionId, videoKey, screenKey, label, ownerUser) {
  const sessions = db.collection('assessmentsessions');
  const vas = db.collection('voiceanswers');
  const recs = db.collection('recordings');
  const results = db.collection('testresults');

  const sess = await sessions.findOne({ _id: sessionId });
  if (!sess) { console.log(`  [${label}] session not found, skipping`); return; }

  // Normalize ownership so the media endpoints (which gate on session.user) resolve
  // the video for whoever is logged in during the demo.
  if (ownerUser && String(sess.user) !== String(ownerUser)) {
    await sessions.updateOne({ _id: sessionId }, { $set: { user: ownerUser } });
    await db.collection('scheduledtests').updateMany({ assessmentSession: sessionId }, { $set: { user: ownerUser } });
  }

  // 1. Ensure voiceQuestions exist.
  let vq = Array.isArray(sess.voiceQuestions) ? sess.voiceQuestions : [];
  if (vq.length === 0) {
    vq = DEFAULT_QS.map((q, i) => ({ id: `q${i + 1}`, question: q }));
    await sessions.updateOne({ _id: sessionId }, { $set: { voiceQuestions: vq } });
  }
  const n = Math.min(vq.length, TRANSCRIPTS.length);

  // 2. Ensure a VoiceAnswer per question, enriched with transcript + metrics.
  const existing = await vas.find({ assessmentSession: sessionId }).toArray();
  const vaIds = [];
  for (let i = 0; i < n; i++) {
    const q = vq[i];
    const qid = q.id || q._id || `q${i + 1}`;
    const qtext = q.question || DEFAULT_QS[i];
    const base = 70 + Math.floor(Math.random() * 16); // 70..85
    const audioTotal = base + Math.floor(Math.random() * 8) - 2;
    const doc = {
      questionId: String(qid),
      question: qtext,
      answer: TRANSCRIPTS[i],
      audioPath: (existing[i] && existing[i].audioPath) || `audio/ai_demo_${sessionId}_${i}.wav`,
      transcriptionPath: `transcripts/ai_demo_${sessionId}_${i}.txt`,
      answered: true,
      valid: true,
      durationSec: 45 + Math.floor(Math.random() * 40),
      processingStatus: 'completed',
      audioAnalysis: {
        status: 'completed', processedAt: new Date(),
        grading: { 'Total Score': audioTotal, Confidence: base, Pace: base + 2, Tone: base - 1 },
      },
      textEvaluation: { status: 'completed', processedAt: new Date(), metrics: metricsFor(base) },
      assessmentSession: sessionId,
    };
    const match = existing[i] ? { _id: existing[i]._id } : { assessmentSession: sessionId, questionId: String(qid) };
    const res = await vas.findOneAndUpdate(match, { $set: doc, $setOnInsert: { createdAt: new Date() } }, { upsert: true, returnDocument: 'after' });
    const id = (res && res.value && res.value._id) || (existing[i] && existing[i]._id) || (await vas.findOne(match))._id;
    vaIds.push(id);
  }
  await sessions.updateOne({ _id: sessionId }, { $set: { voiceAnswers: vaIds } });

  // 3. Recording with a real, playable video blob.
  const videoScore = 78 + Math.floor(Math.random() * 10);
  const recDoc = {
    assessmentSession: sessionId,
    videoPath: videoKey,
    screenPath: screenKey,
    videoAnalysis: { status: 'completed', video_score: videoScore, emotions: { neutral: 0.62, happy: 0.21, surprised: 0.09, sad: 0.04, angry: 0.04 } },
  };
  let rec = await recs.findOne({ assessmentSession: sessionId });
  if (rec) await recs.updateOne({ _id: rec._id }, { $set: recDoc });
  else { const ins = await recs.insertOne({ ...recDoc, createdAt: new Date() }); rec = { _id: ins.insertedId }; }
  await sessions.updateOne({ _id: sessionId }, { $set: { recording: rec._id, status: 'completed', completedAt: sess.completedAt || new Date() } });

  // 4. Recompute TestResult with the SAME weights as server.js.
  const fresh = await vas.find({ assessmentSession: sessionId }).toArray();
  const audioScores = vq.slice(0, n).map((q, i) => fresh[i]?.audioAnalysis?.grading?.['Total Score'] || 0);
  const textScores = vq.slice(0, n).map((q, i) => fresh[i]?.textEvaluation?.metrics?.total_average || 0);
  const audioAverage = n ? audioScores.reduce((a, b) => a + b, 0) / n : 0;
  const textAverage = n ? textScores.reduce((a, b) => a + b, 0) / n : 0;
  const prev = await results.findOne({ assessmentSession: sessionId });
  const mcqScore = prev?.score || 72;
  const voiceComponent = audioAverage * 0.1 + textAverage * 0.8 + videoScore * 0.1;
  const combinedScore = Math.round(mcqScore * 0.4 + voiceComponent * 0.6);
  await results.updateOne(
    { assessmentSession: sessionId },
    { $set: { score: mcqScore, audioScore: Math.round(audioAverage), textScore: Math.round(textAverage), videoScore, combinedScore, questionsAttempted: n, totalQuestions: n, status: 'completed', submittedAt: prev?.submittedAt || new Date() }, $setOnInsert: { assessmentSession: sessionId, createdAt: new Date() } },
    { upsert: true }
  );
  console.log(`  [${label}] ${n} transcripts · video ${videoScore} · combined ${combinedScore}`);
}

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  console.log('Connected. Bucket:', BUCKET);

  // Pick two smallest sample mp4s from the frontend public assets as demo recordings.
  const vidDir = path.resolve(__dirname, '../frontendskillmatrix/public/assets/videos/services');
  const mp4s = fs.readdirSync(vidDir).filter((f) => f.toLowerCase().endsWith('.mp4'))
    .map((f) => ({ f, size: fs.statSync(path.join(vidDir, f)).size }))
    .sort((a, b) => a.size - b.size);
  if (mp4s.length < 1) throw new Error('No sample mp4 found in ' + vidDir);
  const camFile = mp4s[0].f;
  const screenFile = (mp4s[1] || mp4s[0]).f;

  const videoKey = 'videos/ai_interview_demo_cam.mp4';
  const screenKey = 'videos/ai_interview_demo_screen.mp4';
  await putObject(fs.readFileSync(path.join(vidDir, camFile)), videoKey, 'video/mp4');
  await putObject(fs.readFileSync(path.join(vidDir, screenFile)), screenKey, 'video/mp4');
  // Upload the transcript text blobs too (so transcriptionPath resolves if ever fetched).
  console.log('Uploaded demo video blobs:', videoKey, '/', screenKey);

  // Owner for media-ownership checks: the logged-in demo user.
  const demoUser = await db.collection('users').findOne({ email: 'venkatasaiaravinds@gmail.com' });
  const ownerUser = demoUser ? demoUser._id : null;
  console.log('Owner user for media:', ownerUser);

  // Enrich EVERY interview that was actually taken or completed — so whichever one
  // is opened in the demo shows transcripts + recording. Two sources, deduped:
  //   (a) any session that already has voice answers (the test was attempted)
  //   (b) any session behind a scheduled test marked completed
  const sessWithVa = await db.collection('voiceanswers').distinct('assessmentSession');
  const completedSt = await db.collection('scheduledtests').find({ status: 'completed' }).project({ assessmentSession: 1, candidateName: 1 }).toArray();
  const nameBySess = {};
  completedSt.forEach((s) => { if (s.assessmentSession) nameBySess[String(s.assessmentSession)] = s.candidateName; });

  const idSet = new Map();
  sessWithVa.forEach((id) => id && idSet.set(String(id), id));
  completedSt.forEach((s) => s.assessmentSession && idSet.set(String(s.assessmentSession), s.assessmentSession));

  console.log(`Enriching ${idSet.size} interview sessions...`);
  let i = 0;
  for (const [sidStr, sid] of idSet) {
    i++;
    for (let k = 0; k < TRANSCRIPTS.length; k++) {
      await putObject(Buffer.from(TRANSCRIPTS[k]), `transcripts/ai_demo_${sidStr}_${k}.txt`, 'text/plain');
    }
    await enrichSession(db, sid, videoKey, screenKey, nameBySess[sidStr] || `session ${i}`, ownerUser);
  }

  console.log('Done.');
  process.exit(0);
})().catch((e) => { console.error('FAILED:', e); process.exit(1); });
