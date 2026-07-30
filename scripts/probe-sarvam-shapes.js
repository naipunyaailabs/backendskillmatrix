// Experiment: find (a) the STT message envelope Sarvam actually accepts, and
// (b) whether TTS honours speech_sample_rate. Read-only probe, no app changes.
//   node scripts/probe-sarvam-shapes.js
require('dotenv').config();
const WebSocket = require('ws');

const KEY = process.env.SARVAM_API_KEY;
const BASE = process.env.SARVAM_WS_BASE || 'wss://api.sarvam.ai';
const STT_MODEL = process.env.SARVAM_STT_MODEL || 'saaras:v3';
const STT_LANG = process.env.SARVAM_STT_LANGUAGE || 'en-IN';
const TTS_MODEL = process.env.SARVAM_TTS_MODEL || 'bulbul:v3';
const TTS_SPEAKER = process.env.SARVAM_TTS_SPEAKER || 'priya';
const TTS_LANG = process.env.SARVAM_TTS_LANGUAGE || 'en-IN';

// 1s of speech-like audio (sweep) so VAD/ASR has something to chew on.
function pcm16(sr = 16000, secs = 1) {
  const n = Math.floor(sr * secs);
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const f = 180 + 120 * Math.sin((2 * Math.PI * 3 * i) / sr);
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * f * i) / sr) * 9000), i * 2);
  }
  return buf;
}

const SHAPES = {
  'A current: {type:audio, data:{audio,encoding,sample_rate}}': (b64, sr) => ({
    type: 'audio', data: { audio: b64, encoding: 'audio/wav', sample_rate: sr },
  }),
  'B top-level audio object: {audio:{data,encoding,sample_rate}}': (b64, sr) => ({
    audio: { data: b64, encoding: 'audio/wav', sample_rate: sr },
  }),
  'C nested: {type:audio, data:{audio:{data,encoding,sample_rate}}}': (b64, sr) => ({
    type: 'audio', data: { audio: { data: b64, encoding: 'audio/wav', sample_rate: sr } },
  }),
  'D top-level data key: {audio:{data}, ...}': (b64) => ({ audio: { data: b64 } }),
};

function sttShape(label, build) {
  return new Promise((resolve) => {
    const url = `${BASE}/speech-to-text/ws?${new URLSearchParams({ model: STT_MODEL, language_code: STT_LANG })}`;
    const ws = new WebSocket(url, { headers: { 'api-subscription-key': KEY } });
    const seen = [];
    let settled = false;
    const done = (verdict) => {
      if (settled) return;
      settled = true;
      console.log(`  ${verdict}  ${label}`);
      seen.slice(0, 3).forEach((s) => console.log(`        ${s}`));
      try { ws.close(); } catch {}
      resolve();
    };

    ws.on('open', () => {
      const sr = 16000;
      ws.send(JSON.stringify(build(pcm16(sr, 1).toString('base64'), sr)));
    });
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { seen.push('non-JSON frame'); return; }
      const s = JSON.stringify(m, (k, v) => (typeof v === 'string' && v.length > 60 ? `${v.slice(0, 30)}…` : v));
      seen.push(s);
      if (m?.type === 'error' || m?.data?.message?.includes?.('Invalid')) done('REJECTED');
      else done('ACCEPTED');
    });
    ws.on('error', (e) => { seen.push('ws error: ' + e.message); done('WS-ERROR '); });
    ws.on('close', (code, reason) => {
      seen.push(`closed code=${code} reason=${reason?.toString() || '(none)'}`);
      done('CLOSED   ');
    });
    setTimeout(() => done('TIMEOUT  '), 9000);
  });
}

function ttsAtRate(rate) {
  return new Promise((resolve) => {
    const url = `${BASE}/text-to-speech/ws?model=${encodeURIComponent(TTS_MODEL)}&send_completion_event=true`;
    const ws = new WebSocket(url, { headers: { 'api-subscription-key': KEY } });
    let bytes = 0;
    let contentType = null;
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'config', data: { target_language_code: TTS_LANG, speaker: TTS_SPEAKER, speech_sample_rate: rate, output_audio_codec: 'linear16', enable_preprocessing: true } }));
      ws.send(JSON.stringify({ type: 'text', data: { text: 'Testing one two three four five.' } }));
      ws.send(JSON.stringify({ type: 'flush' }));
    });
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      const b64 = m?.data?.audio || m?.audio;
      if (b64) { bytes += Buffer.from(b64, 'base64').length; contentType = m?.data?.content_type || contentType; }
      if (m?.data?.event_type === 'final' || ['complete', 'completion', 'done', 'flush_complete'].includes(m?.type)) {
        try { ws.close(); } catch {}
      }
    });
    ws.on('error', () => resolve({ rate, bytes: 0, contentType: 'error' }));
    ws.on('close', () => resolve({ rate, bytes, contentType }));
    setTimeout(() => { try { ws.close(); } catch {} }, 20000);
  });
}

(async () => {
  if (!KEY) { console.error('SARVAM_API_KEY not set'); process.exit(1); }

  console.log(`\n=== STT envelope shapes (model=${STT_MODEL}) ===`);
  for (const [label, build] of Object.entries(SHAPES)) await sttShape(label, build);

  console.log(`\n=== TTS: does it honour speech_sample_rate? (model=${TTS_MODEL}) ===`);
  const a = await ttsAtRate(16000);
  const b = await ttsAtRate(24000);
  console.log(`  16000 Hz -> ${a.bytes} bytes  content_type=${a.contentType}`);
  console.log(`  24000 Hz -> ${b.bytes} bytes  content_type=${b.contentType}`);
  if (a.bytes && b.bytes) {
    const ratio = b.bytes / a.bytes;
    console.log(`  ratio = ${ratio.toFixed(2)}  (expect ~1.5 if honoured, ~1.0 if ignored)`);
    console.log(`  VERDICT: ${ratio > 1.25 ? 'HONOURS the requested rate' : 'IGNORES it — fixed output rate'}`);
    if (ratio <= 1.25) console.log(`  implied true rate: ~${Math.round(a.bytes / 2 / 2.2)} Hz (assuming ~2.2s of speech)`);
  }
  process.exit(0);
})();
