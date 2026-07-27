// Live probe for the Sarvam streaming WebSocket APIs. Run this once during
// testing to confirm the real message/event shapes, then adjust the parsers in
// services/sarvamSttService.js and services/sarvamTtsService.js if they differ.
//
//   node scripts/probe-sarvam.js
//
// Requires SARVAM_API_KEY in .env. It sends ONE short TTS request (tiny cost) and
// opens an STT socket, logging every inbound frame (audio payloads truncated).
// Writes the concatenated TTS audio to scripts/sarvam-tts-probe.raw so you can
// confirm the sample rate / encoding.
require('dotenv').config();
const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');

const KEY = process.env.SARVAM_API_KEY;
const BASE = process.env.SARVAM_WS_BASE || 'wss://api.sarvam.ai';
const TTS_MODEL = process.env.SARVAM_TTS_MODEL || 'bulbul:v2';
const TTS_SPEAKER = process.env.SARVAM_TTS_SPEAKER || 'anushka';
const TTS_LANG = process.env.SARVAM_TTS_LANGUAGE || 'en-IN';
const STT_MODEL = process.env.SARVAM_STT_MODEL || 'saarika:v2.5';
const STT_LANG = process.env.SARVAM_STT_LANGUAGE || 'en-IN';

if (!KEY) { console.error('❌ SARVAM_API_KEY not set in .env'); process.exit(1); }

const short = (obj) => {
  try {
    return JSON.stringify(obj, (k, v) => (typeof v === 'string' && v.length > 80 ? `${v.slice(0, 40)}…(${v.length} chars)` : v));
  } catch { return String(obj); }
};

function probeTts() {
  return new Promise((resolve) => {
    const url = `${BASE}/text-to-speech/ws?model=${encodeURIComponent(TTS_MODEL)}&send_completion_event=true`;
    console.log(`\n=== TTS PROBE → ${url} ===`);
    const ws = new WebSocket(url, { headers: { 'api-subscription-key': KEY } });
    const audioChunks = [];

    ws.on('open', () => {
      console.log('[TTS] open — sending config + text');
      ws.send(JSON.stringify({ type: 'config', data: { target_language_code: TTS_LANG, speaker: TTS_SPEAKER, speech_sample_rate: 22050, output_audio_codec: 'linear16', enable_preprocessing: true } }));
      ws.send(JSON.stringify({ type: 'text', data: { text: 'Hello, this is a Sarvam text to speech probe.' } }));
      ws.send(JSON.stringify({ type: 'flush' }));
    });
    ws.on('message', (raw) => {
      let msg; try { msg = JSON.parse(raw.toString()); } catch { console.log('[TTS] non-JSON frame, bytes:', raw.length); return; }
      console.log('[TTS] msg keys:', Object.keys(msg), '→', short(msg));
      const b64 = msg?.data?.audio || msg?.audio;
      if (b64) audioChunks.push(Buffer.from(b64, 'base64'));
      const t = msg?.type || msg?.event;
      if (t === 'complete' || t === 'completion' || t === 'done' || t === 'flush_complete') { console.log('[TTS] completion event:', t); ws.close(); }
    });
    ws.on('error', (e) => { console.error('[TTS] error:', e.message); resolve(); });
    ws.on('close', () => {
      if (audioChunks.length) {
        const out = path.join(__dirname, 'sarvam-tts-probe.raw');
        fs.writeFileSync(out, Buffer.concat(audioChunks));
        console.log(`[TTS] wrote ${audioChunks.length} audio chunks → ${out} (inspect sample rate/encoding)`);
      } else {
        console.log('[TTS] no audio received');
      }
      resolve();
    });
    setTimeout(() => { try { ws.close(); } catch {} }, 15000);
  });
}

function probeStt() {
  return new Promise((resolve) => {
    const params = new URLSearchParams({ model: STT_MODEL, language_code: STT_LANG });
    const url = `${BASE}/speech-to-text/ws?${params.toString()}`;
    console.log(`\n=== STT PROBE → ${url} ===`);
    const ws = new WebSocket(url, { headers: { 'api-subscription-key': KEY } });

    ws.on('open', () => {
      console.log('[STT] open — sending 0.5s of 440Hz tone as 16k PCM16');
      // Generate a short tone so we can see how the server frames data/events.
      const sr = 16000, secs = 0.5;
      const pcm = Buffer.alloc(sr * secs * 2);
      for (let i = 0; i < sr * secs; i++) pcm.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / sr) * 8000), i * 2);
      ws.send(JSON.stringify({ type: 'audio', data: { audio: pcm.toString('base64'), encoding: 'audio/wav', sample_rate: sr } }));
    });
    ws.on('message', (raw) => {
      let msg; try { msg = JSON.parse(raw.toString()); } catch { console.log('[STT] non-JSON frame, bytes:', raw.length); return; }
      console.log('[STT] msg keys:', Object.keys(msg), '→', short(msg));
    });
    ws.on('error', (e) => { console.error('[STT] error:', e.message); resolve(); });
    ws.on('close', () => { console.log('[STT] closed'); resolve(); });
    setTimeout(() => { try { ws.close(); } catch {} }, 8000);
  });
}

(async () => {
  await probeTts();
  await probeStt();
  console.log('\nDone. Compare the logged keys/events with the parsers in services/sarvam*Service.js.');
  process.exit(0);
})();
