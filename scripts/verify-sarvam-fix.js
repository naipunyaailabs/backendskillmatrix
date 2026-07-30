// End-to-end verification of the STT/TTS fix using the REAL service classes
// (not a hand-rolled probe). Synthesizes known speech with SarvamTts, feeds it
// through SarvamStt, and asserts the transcript + VAD events arrive.
//   node scripts/verify-sarvam-fix.js
require('dotenv').config();
const { SarvamStt } = require('../services/sarvamSttService');
const { SarvamTts } = require('../services/sarvamTtsService');

const SPOKEN = 'I led the migration of our payments platform to microservices.';
const SR = 16000;

function synthesize() {
  return new Promise((resolve, reject) => {
    const tts = new SarvamTts({ sampleRate: SR });
    const chunks = [];
    let doneFired = false;

    tts.on('audio', (buf) => chunks.push(buf));
    tts.on('done', () => {
      doneFired = true;
      tts.close();
      resolve({ pcm: Buffer.concat(chunks), doneFired });
    });
    tts.on('error', reject);
    tts.connect().then(() => tts.speak(SPOKEN)).catch(reject);

    // If 'done' never fires this resolves late and reports it — that was the bug.
    setTimeout(() => {
      if (!doneFired) { tts.close(); resolve({ pcm: Buffer.concat(chunks), doneFired: false }); }
    }, 20000);
  });
}

function transcribe(pcm) {
  return new Promise((resolve, reject) => {
    const stt = new SarvamStt({ sampleRate: SR });
    const got = { starts: 0, ends: 0, finals: [], partials: [], closeInfo: null };

    stt.on('speech-start', () => { got.starts++; });
    stt.on('speech-end', () => { got.ends++; });
    stt.on('final', ({ text }) => got.finals.push(text));
    stt.on('partial', ({ text }) => got.partials.push(text));
    stt.on('close', (info) => { got.closeInfo = info; });
    stt.on('error', (e) => console.error('  stt error:', e.message));

    stt.connect().then(async () => {
      const withSilence = Buffer.concat([pcm, Buffer.alloc(SR * 2 * 2.5)]);
      const slice = SR * 2 * 0.2;
      for (let off = 0; off < withSilence.length; off += slice) {
        stt.sendAudio(withSilence.subarray(off, Math.min(off + slice, withSilence.length)));
        await new Promise((r) => setTimeout(r, 60));
      }
      setTimeout(() => { stt.close(); resolve(got); }, 8000);
    }).catch(reject);
  });
}

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

(async () => {
  console.log('=== VERIFYING SARVAM FIX (real service classes) ===\n');
  console.log(`spoken: "${SPOKEN}"`);

  console.log('\n[1/2] TTS synthesize…');
  const { pcm, doneFired } = await synthesize();
  console.log(`  audio: ${pcm.length} bytes (${(pcm.length / 2 / SR).toFixed(2)}s)`);
  console.log(`  'done' event fired: ${doneFired ? 'YES' : 'NO — utterance would stall on the 25s guard'}`);

  if (!pcm.length) { console.error('\n❌ TTS produced no audio'); process.exit(1); }

  console.log('\n[2/2] STT transcribe…');
  const got = await transcribe(pcm);
  console.log(`  START_SPEECH events: ${got.starts}`);
  console.log(`  END_SPEECH events  : ${got.ends}`);
  console.log(`  transcripts        : ${got.finals.length}`);
  got.finals.forEach((t) => console.log(`    "${t}"`));

  const heard = norm(got.finals.join(' '));
  const said = norm(SPOKEN);
  const words = said.split(' ');
  const hits = words.filter((w) => heard.includes(w)).length;
  const accuracy = words.length ? hits / words.length : 0;

  console.log('\n================ RESULT ================');
  const checks = [
    ["TTS 'done' fires (no 25s stall)", doneFired],
    ['STT emits START_SPEECH (barge-in works)', got.starts > 0],
    ['STT emits END_SPEECH (turn can complete)', got.ends > 0],
    ['STT returns a transcript (captions render)', got.finals.length > 0],
    [`transcript matches spoken text (${Math.round(accuracy * 100)}% of words)`, accuracy >= 0.7],
  ];
  checks.forEach(([label, ok]) => console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}`));

  const failed = checks.filter(([, ok]) => !ok).length;
  console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('verification threw:', e.message); process.exit(1); });
