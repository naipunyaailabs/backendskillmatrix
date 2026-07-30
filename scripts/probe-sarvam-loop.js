// Closed-loop proof: synthesize known speech with Sarvam TTS (which works),
// then feed that exact audio into Sarvam STT using the candidate envelope.
// If the transcript comes back matching the spoken text, the envelope is correct.
//   node scripts/probe-sarvam-loop.js
require('dotenv').config();
const WebSocket = require('ws');

const KEY = process.env.SARVAM_API_KEY;
const BASE = process.env.SARVAM_WS_BASE || 'wss://api.sarvam.ai';
const TTS_MODEL = process.env.SARVAM_TTS_MODEL || 'bulbul:v3';
const TTS_SPEAKER = process.env.SARVAM_TTS_SPEAKER || 'priya';
const TTS_LANG = process.env.SARVAM_TTS_LANGUAGE || 'en-IN';
const STT_MODEL = process.env.SARVAM_STT_MODEL || 'saaras:v3';
const STT_LANG = process.env.SARVAM_STT_LANGUAGE || 'en-IN';

const SPOKEN = 'My name is Aravind and I have five years of experience in software engineering.';
const SR = 16000; // STT wants 16 kHz, and TTS honours the requested rate.

function synth() {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${BASE}/text-to-speech/ws?model=${encodeURIComponent(TTS_MODEL)}&send_completion_event=true`, {
      headers: { 'api-subscription-key': KEY },
    });
    const chunks = [];
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'config', data: { target_language_code: TTS_LANG, speaker: TTS_SPEAKER, speech_sample_rate: SR, output_audio_codec: 'linear16', enable_preprocessing: true } }));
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

// Streams `pcm` in ~200ms slices, mimicking how the live orchestrator feeds mic audio.
function transcribe(label, buildFrame, pcm) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${BASE}/speech-to-text/ws?${new URLSearchParams({ model: STT_MODEL, language_code: STT_LANG })}`, {
      headers: { 'api-subscription-key': KEY },
    });
    const events = [];
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      console.log(`\n--- ${label}`);
      if (!events.length) console.log('    (no frames received)');
      events.slice(0, 8).forEach((e) => console.log(`    ${e}`));
      try { ws.close(); } catch {}
      resolve(events.join(' '));
    };

    ws.on('open', async () => {
      const sliceBytes = SR * 2 * 0.2; // 200ms
      for (let off = 0; off < pcm.length; off += sliceBytes) {
        const slice = pcm.subarray(off, Math.min(off + sliceBytes, pcm.length));
        ws.send(JSON.stringify(buildFrame(slice.toString('base64'))));
        await new Promise((r) => setTimeout(r, 60));
      }
      // Give the server a moment to emit finals.
      setTimeout(finish, 6000);
    });
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m?.type === 'error' || m?.data?.message) { events.push(`ERROR: ${m?.data?.message}`); return; }
      const t = m?.data?.transcript ?? m?.transcript;
      const sig = m?.data?.signal_type || m?.signal_type;
      if (sig) events.push(`SIGNAL ${sig}`);
      else if (t !== undefined) events.push(`TRANSCRIPT "${t}"`);
      else events.push(`MSG ${JSON.stringify(m).slice(0, 200)}`);
    });
    ws.on('error', (e) => { events.push(`WS-ERROR ${e.message}`); finish(); });
    ws.on('close', (c) => { events.push(`CLOSE ${c}`); finish(); });
    setTimeout(finish, 30000);
  });
}

(async () => {
  if (!KEY) { console.error('SARVAM_API_KEY not set'); process.exit(1); }

  console.log(`Synthesizing reference speech at ${SR} Hz…`);
  console.log(`  spoken: "${SPOKEN}"`);
  const pcm = await synth();
  console.log(`  got ${pcm.length} bytes (${(pcm.length / 2 / SR).toFixed(2)}s)\n`);
  if (!pcm.length) { console.error('TTS produced nothing — aborting'); process.exit(1); }

  console.log('=== Feeding that audio into STT ===');
  await transcribe(
    'CURRENT code shape: {type:audio, data:{audio:<b64 string>}}',
    (b64) => ({ type: 'audio', data: { audio: b64, encoding: 'audio/wav', sample_rate: SR } }),
    pcm
  );
  await transcribe(
    'CANDIDATE shape: {audio:{data:<b64>, encoding, sample_rate}}',
    (b64) => ({ audio: { data: b64, encoding: 'audio/wav', sample_rate: SR } }),
    pcm
  );
  process.exit(0);
})();
