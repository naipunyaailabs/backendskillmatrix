// Generates playable .wav samples across TTS configs so the mispronunciation
// can be judged by ear instead of guessed at.
//   node scripts/tts-samples.js
// Output: scripts/tts-samples/*.wav
require('dotenv').config();
const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');

const KEY = process.env.SARVAM_API_KEY;
const BASE = process.env.SARVAM_WS_BASE || 'wss://api.sarvam.ai';
const MODEL = process.env.SARVAM_TTS_MODEL || 'bulbul:v3';
const LANG = process.env.SARVAM_TTS_LANGUAGE || 'en-IN';
const SR = 22050;

// Deliberately loaded with the things TTS usually gets wrong: acronyms, mixed
// case tech terms, digits, and an Indian name.
const TEXT = 'Hi Aravind, tell me about your experience with REST APIs, SQL databases, and CI/CD pipelines over the last 5 years at Cognitbotz.';

// Sarvam returns raw PCM; wrap it so the file is double-clickable.
function toWav(pcm, sampleRate) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);        // PCM
  header.writeUInt16LE(1, 22);        // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function synth({ speaker, preprocessing }) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${BASE}/text-to-speech/ws?model=${encodeURIComponent(MODEL)}&send_completion_event=true`, {
      headers: { 'api-subscription-key': KEY },
    });
    const chunks = [];
    let err = null;
    ws.on('open', () => {
      ws.send(JSON.stringify({
        type: 'config',
        data: {
          target_language_code: LANG,
          speaker,
          speech_sample_rate: SR,
          output_audio_codec: 'linear16',
          enable_preprocessing: preprocessing,
        },
      }));
      ws.send(JSON.stringify({ type: 'text', data: { text: TEXT } }));
      ws.send(JSON.stringify({ type: 'flush' }));
    });
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m?.type === 'error' || m?.data?.message) { err = m?.data?.message; try { ws.close(); } catch {} return; }
      const b64 = m?.data?.audio || m?.audio;
      if (b64) chunks.push(Buffer.from(b64, 'base64'));
      if (m?.data?.event_type === 'final') { try { ws.close(); } catch {} }
    });
    ws.on('error', (e) => { err = e.message; resolve({ pcm: Buffer.alloc(0), err }); });
    ws.on('close', () => resolve({ pcm: Buffer.concat(chunks), err }));
    setTimeout(() => { try { ws.close(); } catch {} }, 25000);
  });
}

(async () => {
  if (!KEY) { console.error('SARVAM_API_KEY not set'); process.exit(1); }
  const outDir = path.join(__dirname, 'tts-samples');
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`model: ${MODEL}   language: ${LANG}   rate: ${SR} Hz`);
  console.log(`text : "${TEXT}"\n`);

  // Valid for bulbul:v3 (the API rejects v2 speakers such as anushka/manisha).
  const speakers = ['priya', 'neha', 'pooja', 'shruti', 'aditya', 'rahul'];
  const combos = [];
  for (const speaker of speakers) for (const preprocessing of [true, false]) combos.push({ speaker, preprocessing });

  for (const c of combos) {
    const { pcm, err } = await synth(c);
    const name = `${c.speaker}_preprocessing-${c.preprocessing ? 'on' : 'off'}.wav`;
    if (err || !pcm.length) {
      console.log(`  SKIP  ${name.padEnd(38)} ${err || 'no audio'}`);
      continue;
    }
    fs.writeFileSync(path.join(outDir, name), toWav(pcm, SR));
    console.log(`  OK    ${name.padEnd(38)} ${(pcm.length / 2 / SR).toFixed(2)}s`);
  }

  console.log(`\nSamples written to: ${outDir}`);
  console.log('Current live config is: priya + preprocessing-on');
  console.log('Play them and tell me which sounds right — that identifies the setting to change.');
  process.exit(0);
})();
