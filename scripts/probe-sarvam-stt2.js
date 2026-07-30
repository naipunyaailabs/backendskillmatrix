// Experiment 2: full STT error text + does the socket need a config/start
// handshake before audio (like TTS does)?
//   node scripts/probe-sarvam-stt2.js
require('dotenv').config();
const WebSocket = require('ws');

const KEY = process.env.SARVAM_API_KEY;
const BASE = process.env.SARVAM_WS_BASE || 'wss://api.sarvam.ai';
const MODEL = process.env.SARVAM_STT_MODEL || 'saaras:v3';
const LANG = process.env.SARVAM_STT_LANGUAGE || 'en-IN';

function pcm16(sr = 16000, secs = 1) {
  const n = Math.floor(sr * secs);
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 300 * i) / sr) * 9000), i * 2);
  return buf;
}

// Each trial: [label, frames to send in order]
function trials() {
  const sr = 16000;
  const b64 = pcm16(sr, 1).toString('base64');
  return [
    ['1 audio only, data.audio string', [{ type: 'audio', data: { audio: b64, encoding: 'audio/wav', sample_rate: sr } }]],
    ['2 config first, then audio', [
      { type: 'config', data: { language_code: LANG, model: MODEL, sample_rate: sr, encoding: 'audio/wav' } },
      { type: 'audio', data: { audio: b64, encoding: 'audio/wav', sample_rate: sr } },
    ]],
    ['3 start first, then audio', [
      { type: 'start', data: { language_code: LANG, sample_rate: sr } },
      { type: 'audio', data: { audio: b64, encoding: 'audio/wav', sample_rate: sr } },
    ]],
    ['4 top-level audio object (shape B) + flush', [
      { audio: { data: b64, encoding: 'audio/wav', sample_rate: sr } },
      { type: 'flush' },
    ]],
    ['5 audio as {data,...} under data', [
      { type: 'audio', data: { data: b64, encoding: 'audio/wav', sample_rate: sr } },
    ]],
    ['6 raw binary frame (no JSON)', ['__BINARY__']],
  ];
}

function run(label, frames) {
  return new Promise((resolve) => {
    const url = `${BASE}/speech-to-text/ws?${new URLSearchParams({ model: MODEL, language_code: LANG })}`;
    const ws = new WebSocket(url, { headers: { 'api-subscription-key': KEY } });
    const log = [];
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      console.log(`\n--- ${label}`);
      log.forEach((l) => console.log(`    ${l}`));
      try { ws.close(); } catch {}
      resolve();
    };

    ws.on('open', () => {
      for (const f of frames) {
        if (f === '__BINARY__') ws.send(pcm16(16000, 1));
        else ws.send(JSON.stringify(f));
      }
    });
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { log.push(`non-JSON frame (${raw.length}b)`); return; }
      // Print error text in FULL — truncation hid the useful part last time.
      if (m?.type === 'error' || m?.data?.message) log.push(`ERROR: ${m?.data?.message || JSON.stringify(m)}`);
      else log.push(`MSG: ${JSON.stringify(m).slice(0, 300)}`);
    });
    ws.on('error', (e) => { log.push(`WS-ERROR: ${e.message}`); finish(); });
    ws.on('close', (code, reason) => {
      log.push(`CLOSE code=${code} reason=${reason?.toString() || '(none)'}`);
      finish();
    });
    setTimeout(finish, 8000);
  });
}

(async () => {
  if (!KEY) { console.error('SARVAM_API_KEY not set'); process.exit(1); }
  console.log(`STT protocol probe — model=${MODEL} lang=${LANG}`);
  for (const [label, frames] of trials()) await run(label, frames);
  process.exit(0);
})();
