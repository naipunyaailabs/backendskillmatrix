// Dump the EXACT raw JSON of every STT frame so the parser in
// services/sarvamSttService.js can be matched to reality (not guessed).
//   node scripts/probe-sarvam-shapes2.js
require('dotenv').config();
const WebSocket = require('ws');

const KEY = process.env.SARVAM_API_KEY;
const BASE = process.env.SARVAM_WS_BASE || 'wss://api.sarvam.ai';
const SR = 16000;

function synth(text) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${BASE}/text-to-speech/ws?model=${encodeURIComponent(process.env.SARVAM_TTS_MODEL || 'bulbul:v3')}&send_completion_event=true`, { headers: { 'api-subscription-key': KEY } });
    const chunks = [];
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'config', data: { target_language_code: 'en-IN', speaker: process.env.SARVAM_TTS_SPEAKER || 'priya', speech_sample_rate: SR, output_audio_codec: 'linear16', enable_preprocessing: true } }));
      ws.send(JSON.stringify({ type: 'text', data: { text } }));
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
  const speech = await synth('Tell me about your recent project.');
  const pcm = Buffer.concat([speech, Buffer.alloc(SR * 2 * 2.5)]);

  const url = `${BASE}/speech-to-text/ws?${new URLSearchParams({ model: 'saarika:v2.5', language_code: 'en-IN', vad_signals: 'true' })}`;
  const ws = new WebSocket(url, { headers: { 'api-subscription-key': KEY } });

  ws.on('open', async () => {
    const sliceBytes = SR * 2 * 0.2;
    for (let off = 0; off < pcm.length; off += sliceBytes) {
      ws.send(JSON.stringify({ audio: { data: pcm.subarray(off, off + sliceBytes).toString('base64'), encoding: 'audio/wav', sample_rate: SR } }));
      await new Promise((r) => setTimeout(r, 60));
    }
    setTimeout(() => { try { ws.close(); } catch {} }, 9000);
  });

  ws.on('message', (raw) => {
    // Full raw frame — this is the contract the parser must match.
    console.log('RAW:', raw.toString().slice(0, 400));
  });
  ws.on('close', () => process.exit(0));
  ws.on('error', (e) => { console.log('WS-ERROR', e.message); process.exit(1); });
})();
