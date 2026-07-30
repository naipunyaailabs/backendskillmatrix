// Experiment 3: is the silence caused by the wrong MODEL/ENDPOINT pairing?
// saaras = speech translation, saarika = ASR. Also tests vad_signals and an
// explicit end-of-stream frame.
//   node scripts/probe-sarvam-stt3.js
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

function attempt({ label, path, params, endFrame }, pcm) {
  return new Promise((resolve) => {
    const url = `${BASE}${path}?${new URLSearchParams(params)}`;
    const ws = new WebSocket(url, { headers: { 'api-subscription-key': KEY } });
    const events = [];
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      console.log(`\n--- ${label}`);
      console.log(`    ${url.replace(/api-subscription-key=[^&]*/, '')}`);
      if (!events.length) console.log('    (silent — accepted but no transcript)');
      events.slice(0, 10).forEach((e) => console.log(`    ${e}`));
      try { ws.close(); } catch {}
      resolve();
    };

    ws.on('open', async () => {
      const sliceBytes = SR * 2 * 0.2;
      for (let off = 0; off < pcm.length; off += sliceBytes) {
        const slice = pcm.subarray(off, Math.min(off + sliceBytes, pcm.length));
        ws.send(JSON.stringify({ audio: { data: slice.toString('base64'), encoding: 'audio/wav', sample_rate: SR } }));
        await new Promise((r) => setTimeout(r, 60));
      }
      if (endFrame) ws.send(JSON.stringify(endFrame));
      setTimeout(finish, 7000);
    });
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      if (m?.type === 'error' || m?.data?.message) { events.push(`ERROR: ${m?.data?.message}`); return; }
      const t = m?.data?.transcript ?? m?.transcript;
      const sig = m?.data?.signal_type || m?.signal_type;
      if (sig) events.push(`SIGNAL ${sig}`);
      else if (t !== undefined && t !== '') events.push(`TRANSCRIPT "${t}"`);
      else events.push(`MSG ${JSON.stringify(m).slice(0, 220)}`);
    });
    ws.on('error', (e) => { events.push(`WS-ERROR ${e.message}`); finish(); });
    ws.on('close', (c, r) => { events.push(`CLOSE ${c} ${r?.toString() || ''}`); finish(); });
    setTimeout(finish, 30000);
  });
}

(async () => {
  if (!KEY) { console.error('SARVAM_API_KEY not set'); process.exit(1); }
  const pcm = await synth();
  console.log(`reference audio: ${pcm.length} bytes (${(pcm.length / 2 / SR).toFixed(2)}s)`);
  console.log(`spoken: "${SPOKEN}"`);
  if (!pcm.length) process.exit(1);

  const cases = [
    { label: 'A /speech-to-text + saarika:v2.5', path: '/speech-to-text/ws', params: { model: 'saarika:v2.5', language_code: 'en-IN' } },
    { label: 'B /speech-to-text + saarika:v2.5 + vad_signals', path: '/speech-to-text/ws', params: { model: 'saarika:v2.5', language_code: 'en-IN', vad_signals: 'true' } },
    { label: 'C /speech-to-text + saaras:v3 + vad_signals', path: '/speech-to-text/ws', params: { model: 'saaras:v3', language_code: 'en-IN', vad_signals: 'true' } },
    { label: 'D /speech-to-text-translate + saaras:v3', path: '/speech-to-text-translate/ws', params: { model: 'saaras:v3' } },
    { label: 'E saarika + explicit end-of-stream frame', path: '/speech-to-text/ws', params: { model: 'saarika:v2.5', language_code: 'en-IN' }, endFrame: { event: 'stop' } },
  ];

  for (const c of cases) await attempt(c, pcm);
  process.exit(0);
})();
