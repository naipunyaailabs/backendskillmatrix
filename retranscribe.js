/**
 * retranscribe.js — runs the candidate's REAL recorded audio through Whisper
 * (now that the TLS bypass is in place) and writes the actual spoken text into
 * each VoiceAnswer.answer, replacing any seeded/placeholder transcript so the
 * transcript matches what you hear in the audio player.
 *
 * Usage:
 *   node retranscribe.js <scheduledTestId | assessmentSessionId>
 *   node retranscribe.js --all        # every voice answer that has an audio blob
 */
require('dotenv').config();
const mongoose = require('mongoose');
const axios = require('axios');
const https = require('https');
const FormData = require('form-data');
const { S3Client, GetObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');
const { Upload } = require('@aws-sdk/lib-storage');
const { Readable } = require('stream');

const BUCKET = process.env.MINIO_BUCKET_NAME;
const s3 = new S3Client({
  region: process.env.MINIO_REGION || 'us-east-1',
  endpoint: (process.env.MINIO_SECURE === 'true' ? 'https://' : 'http://') + process.env.MINIO_ENDPOINT,
  credentials: { accessKeyId: process.env.MINIO_ACCESS_KEY, secretAccessKey: process.env.MINIO_SECRET_KEY },
  forcePathStyle: true,
});
const insecure = new https.Agent({ rejectUnauthorized: false });

const stream2buf = (s) => new Promise((res, rej) => { const c = []; s.on('data', d => c.push(d)); s.on('end', () => res(Buffer.concat(c))); s.on('error', rej); });

async function blobExists(key) {
  try { await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key })); return true; } catch { return false; }
}
async function download(key) {
  const o = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  return stream2buf(o.Body);
}
async function putText(buf, key) {
  await new Upload({ client: s3, params: { Bucket: BUCKET, Key: key, Body: Readable.from(buf), ContentType: 'text/plain' } }).done();
}

function cleanText(t) {
  return String(t || '').replace(/\s+/g, ' ').trim();
}

async function transcribe(buf, id) {
  const form = new FormData();
  form.append('audio', buf, { filename: `answer_${id}.wav`, contentType: 'audio/wav' });
  const r = await axios.post(`${process.env.WHISPER_API_URL.replace(/\/$/, '')}/transcribe`, form, {
    headers: form.getHeaders(), httpsAgent: insecure, timeout: Number(process.env.WHISPER_TIMEOUT) || 120000,
    maxContentLength: Infinity, maxBodyLength: Infinity,
  });
  if (!r.data || typeof r.data.text !== 'string') throw new Error('bad whisper response');
  return cleanText(r.data.text);
}

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  const arg = process.argv[2];
  if (!arg) { console.error('pass a scheduledTestId / sessionId, or --all'); process.exit(1); }

  let sessionIds = [];
  if (arg === '--all') {
    sessionIds = await db.collection('voiceanswers').distinct('assessmentSession');
  } else {
    const oid = new mongoose.Types.ObjectId(arg);
    const st = await db.collection('scheduledtests').findOne({ _id: oid });
    sessionIds = [st ? st.assessmentSession : oid];
  }

  let ok = 0, silent = 0, fail = 0, skip = 0;
  for (const sid of sessionIds) {
    const vas = await db.collection('voiceanswers').find({ assessmentSession: sid }).toArray();
    for (const va of vas) {
      if (!va.audioPath || !(await blobExists(va.audioPath))) { skip++; continue; }
      try {
        const buf = await download(va.audioPath);
        const text = await transcribe(buf, va._id);
        if (!text) {
          await db.collection('voiceanswers').updateOne({ _id: va._id }, { $set: { answer: '[SILENT_AUDIO]', processingStatus: 'completed' } });
          silent++; continue;
        }
        const tkey = `transcripts/${va._id}.txt`;
        await putText(Buffer.from(text), tkey);
        await db.collection('voiceanswers').updateOne({ _id: va._id },
          { $set: { answer: text, transcriptionPath: tkey, processingStatus: 'completed', valid: true } });
        console.log(`✓ ${va._id}: ${text.slice(0, 70)}${text.length > 70 ? '…' : ''}`);
        ok++;
      } catch (e) {
        console.log(`✗ ${va._id}: ${e.message}`);
        fail++;
      }
    }
  }
  console.log(`\nDone. transcribed=${ok} silent=${silent} failed=${fail} skipped(no audio)=${skip}`);
  process.exit(0);
})().catch((e) => { console.error('FATAL:', e.message); process.exit(1); });
