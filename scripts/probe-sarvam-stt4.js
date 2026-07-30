// Final hypothesis test: envelope {audio:{data,encoding,sample_rate}} +
// vad_signals=true + trailing silence should yield START_SPEECH, END_SPEECH and
// a real transcript.
//   node scripts/probe-sarvam-stt4.js
require('dotenv').config();
const WebSocket = require('ws');

const KEY = process.env.SARVAM_API_KEY;
const BASE = process.env.SARVAM_WS_BASE || 'wss://api.sarvam.ai';
const TTS_MODEL = process.env.SARVAM_TTS_MODEL || 'bulbul:v3';
const TTS_SPEAKER = process.env.SARVAM_TTS_SPEAKER || 'priya';
const SR = 16000;
const SPOKEN = 'My name is Aravind and I have five years of experience in software engineering.';

function synth() {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${BASE}/text-to-speech/ws?model=${encodeURIComponent(TTS_MODEL)}&send_completion_event=true`, { headers: { 'api-subscription-key': KEY } });
    const chunks = [];
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'config', data: { target_language_code: 'en-IN', speaker: TTS_SPEAKER, speech_sample_rate: SR, output_audio_codec: 'linear16', enable_preprocessing: true } }));
      ws.send(JSON.stringify({ type: 'text', data: { text: SPOKEN } }));
      ws.send(JSON.stringify({ type: 'flush' }));
    });
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      const b64 = m?.data?.audio || m?.audio;
      if (b64) chunks.push(Buffer.from(b64, 'base64'));
      if (m?.data?.event_type === 'final') { try { ws.close(); } catch {} }
    });
    ws.on('close', () => resolve(Buffer.concat(chunks)));
    ws.on('error', () => resolve(Buffer.alloc(0)));
    setTimeout(() => { try { ws.close(); } catch {} }, 25000);
  });
}

(async () => {
  if (!KEY) { console.error('SARVAM_API_KEY not set'); process.exit(1); }
  const speech = await synth();
  console.log(`reference: ${(speech.length / 2 / SR).toFixed(2)}s of speech`);
  console.log(`spoken   : "${SPOKEN}"\n`);

  // 2.5s of digital silence appended so VAD sees the utterance end.
  const silence = Buffer.alloc(SR * 2 * 2.5);
  const pcm = Buffer.concat([speech, silence]);

  const url = `${BASE}/speech-to-text/ws?${new URLSearchParams({ model: 'saarika:v2.5', language_code: 'en-IN', vad_signals: 'true' })}`;
  const ws = new WebSocket(url, { headers: { 'api-subscription-key': KEY } });
  const transcripts = [];

  ws.on('open', async () => {
    console.log('streaming speech + 2.5s trailing silence…\n');
    const sliceBytes = SR * 2 * 0.2;
    for (let off = 0; off < pcm.length; off += sliceBytes) {
      const slice = pcm.subarray(off, Math.min(off + sliceBytes, pcm.length));
      ws.send(JSON.stringify({ audio: { data: slice.toString('base64'), encoding: 'audio/wav', sample_rate: SR } }));
      await new Promise((r) => setTimeout(r, 60));
    }
    setTimeout(() => { try { ws.close(); } catch {} }, 10000);
  });

  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    if (m?.type === 'error' || m?.data?.message) { console.log(`ERROR: ${m?.data?.message}`); return; }
    const sig = m?.data?.signal_type || m?.signal_type;
    const t = m?.data?.transcript ?? m?.transcript;
    if (sig) console.log(`SIGNAL     ${sig}`);
    else if (t) { transcripts.push(t); console.log(`TRANSCRIPT "${t}"`); }
    else console.log(`MSG        ${JSON.stringify(m).slice(0, 220)}`);
  });
  ws.on('close', () => {
    console.log('\n================ RESULT ================');
    if (transcripts.length) {
      console.log('TRANSCRIBED:', transcripts.join(' '));
      console.log('\n✅ STT WORKS with: {audio:{data,encoding,sample_rate}} + vad_signals=true');
    } else {
      console.log('❌ still no transcript');
    }
    process.exit(0);
  });
  ws.on('error', (e) => { console.log('WS-ERROR', e.message); process.exit(1); });
})();
